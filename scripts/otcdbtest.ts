/**
 * OTC tournaments against a REAL Postgres (PGlite, in memory) — `npm run test:otc`
 * runs this after `scripts/otcsmoke.ts`. Exercises the migration, the row-locked
 * `mutate`, the HTTP surface and the end-of-match hook exactly as the server calls them.
 */
import { PGlite } from '@electric-sql/pglite';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { setPoolForTests, type DbPool } from '../server/db/pool';
import type { MatchOutcome } from '../server/room';
import type { OtcView } from '../src/net/otcTournament';

let failures = 0;
let checks = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}`);
  }
}

function adapt(db: PGlite): DbPool {
  const query = async (text: string, params: unknown[] = []) => {
    if (params.length === 0) {
      const res = await db.exec(text);
      return { rows: (res[res.length - 1]?.rows ?? []) as never[] };
    }
    return (await db.query(text, params)) as { rows: never[] };
  };
  return {
    query: query as DbPool['query'],
    connect: async () => ({ query: query as DbPool['query'], release: () => {} }),
  };
}

async function main(): Promise<void> {
  process.env.OTC_ADMIN_KEY = 'segredo-de-teste';
  const db = new PGlite();
  await db.waitReady;
  setPoolForTests(adapt(db));
  const { migrate } = await import('../server/db/migrate');
  const otc = await import('../server/otc');
  await migrate();

  /** call the HTTP handler the way server/api.ts does */
  const call = async (method: string, path: string, body?: unknown): Promise<{ code: number; body: any }> => {
    let out = { code: 0, body: null as unknown };
    const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)]) as unknown as IncomingMessage;
    (req as { method?: string }).method = method;
    const readBody = async (r: IncomingMessage): Promise<string> => {
      let s = '';
      for await (const chunk of r as unknown as AsyncIterable<Buffer | string>) s += chunk.toString();
      return s;
    };
    const handled = await otc.handleOtcApi(req, new URL(path, 'http://x'), (code, b) => (out = { code, body: b }), readBody);
    check(`http ${method} ${path}: handled`, handled);
    return out as { code: number; body: any };
  };
  const admin = (op: string, extra: Record<string, unknown> = {}) =>
    call('POST', '/api/otc/admin', { key: 'segredo-de-teste', op, ...extra });

  check('http: other paths are not ours', !(await otc.handleOtcApi({} as IncomingMessage, new URL('http://x/api/elo'), () => {}, async () => '')));

  const bad = await call('POST', '/api/otc/admin', { key: 'errada', op: 'check' });
  check('admin: wrong key refused', bad.code === 403, bad);
  check('admin: right key accepted', (await admin('check')).code === 200);

  const created = await admin('create', { name: 'Regional Sergipe', matchesPerTeam: 2, playoffAlliances: 2, bestOf: 1 });
  check('create: 200', created.code === 200, created);
  const id = (created.body as OtcView).tournament.id;
  const list = await call('GET', '/api/otc');
  check('list: shows it', list.body.tournaments.some((t: { id: string }) => t.id === id), list.body);

  const teams = Array.from({ length: 6 }, (_, i) => ({ number: 26900 + i, name: `Equipe ${i}` }));
  check('teams: added', (await admin('addTeams', { id, teams })).body.tournament.teams.length === 6);
  const gen = await admin('generate', { id });
  check('generate: 3 matches for 6 teams × 2', gen.body.tournament.matches.length === 3, gen.body);
  const codes = (await db.query<{ n: number }>('select count(*)::int as n from otc_codes where tournament_id = $1', [id])).rows[0].n;
  check('generate: every room code is recorded', codes === 3, codes);
  const err = await admin('generate', { id });
  check('generate: a second draw is a 400 with a sentence', err.code === 400 && typeof err.body.error === 'string', err);

  // a room ends: the hook files it
  const view = (await call('GET', `/api/otc/${id}`)).body as OtcView;
  const outcome = (code: string, red: number, blue: number, players = 4, bots = false): MatchOutcome =>
    ({
      game: 'biobuzz',
      config: { kind: 'versus', game: 'biobuzz' },
      ranked: false,
      bots,
      result: { score: { red, blue }, foulPoints: { red: 0, blue: 0 }, hash: 0, ticks: 0 },
      replay: {} as never,
      participants: Array.from({ length: players }, (_, i) => ({
        clientId: `c${i}`,
        handle: `piloto${i}`,
        alliance: i < 2 ? 'red' : 'blue',
        drivetrain: 'mecanum',
        score: 0,
        spec: {} as never,
        assists: {} as never,
      })),
      otcBonusRp: { red: 2, blue: 0 },
    }) as unknown as MatchOutcome;

  const [m1, m2, m3] = view.tournament.matches;
  await otc.otcOnMatchEnd(m1.code, outcome(m1.code, 80, 40));
  await otc.otcOnMatchEnd(m2.code, outcome(m2.code, 10, 90, 3));
  await otc.otcOnMatchEnd('ZZZZZZ', outcome('ZZZZZZ', 1, 2)); // not a tournament room
  let v = (await call('GET', `/api/otc/${id}`)).body as OtcView;
  const f1 = v.tournament.matches.find((m) => m.id === m1.id)!;
  const f2 = v.tournament.matches.find((m) => m.id === m2.id)!;
  check('hook: clean match is done', f1.status === 'done' && f1.result?.red.score === 80, f1);
  check('hook: bonus RP carried', f1.result?.red.bonusRp === 2);
  check('hook: 3 drivers ⇒ review with a reason', f2.status === 'review' && (f2.result?.flags?.length ?? 0) > 0, f2);
  const top = v.rankings[0];
  check('ranking: winner of Q1 with bonus has RS 5', top.rs === 5, v.rankings);

  check('accept: 200', (await admin('accept', { id, match: m2.id })).code === 200);
  await otc.otcOnMatchEnd(m3.code, outcome(m3.code, 50, 50, 4, true));
  v = (await call('GET', `/api/otc/${id}`)).body;
  check('hook: bot ⇒ review', v.tournament.matches.find((m) => m.id === m3.id)!.status === 'review');
  const voided = await admin('void', { id, match: m3.id });
  const m3b = (voided.body as OtcView).tournament.matches.find((m) => m.id === m3.id)!;
  check('void: new code, scheduled', m3b.code !== m3.code && m3b.status === 'scheduled', m3b);
  await otc.otcOnMatchEnd(m3.code, outcome(m3.code, 99, 0));
  v = (await call('GET', `/api/otc/${id}`)).body;
  check('void: the OLD room can no longer file', v.tournament.matches.find((m) => m.id === m3.id)!.status === 'scheduled');
  await otc.otcOnMatchEnd(m3b.code, outcome(m3b.code, 60, 61));
  v = (await call('GET', `/api/otc/${id}`)).body;
  check('quals done ⇒ selection', v.tournament.status === 'selection', v.tournament.status);

  const seeds = v.rankings.map((r) => r.number);
  const al = await admin('alliances', { id, alliances: [[seeds[0], seeds[1]], [seeds[2], seeds[3]]] });
  check('alliances: 200', al.code === 200, al.body);
  const fin = (al.body as OtcView).tournament.matches.find((m) => m.id === 'F-1')!;
  check('final: opened with a room code', !!fin && /^[A-Z0-9]{6}$/.test(fin.code), fin);
  await otc.otcOnMatchEnd(fin.code, outcome(fin.code, 30, 70));
  v = (await call('GET', `/api/otc/${id}`)).body;
  check('final: event done', v.tournament.status === 'done');
  check('podium: champion is alliance 2', v.podium?.champion.join() === [seeds[2], seeds[3]].join(), v.podium);

  check('delete: 200', (await admin('delete', { id })).code === 200);
  check('delete: codes cascade', (await db.query<{ n: number }>('select count(*)::int as n from otc_codes')).rows[0].n === 0);
  check('get: 404 after delete', (await call('GET', `/api/otc/${id}`)).code === 404);

  console.log(`otcdbtest: ${checks - failures}/${checks} passed`);
  if (failures) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
