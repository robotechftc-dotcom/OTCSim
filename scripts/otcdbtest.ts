/**
 * OTC tournaments against a REAL Postgres (PGlite, in memory) — `npm run test:otc` runs this
 * after `scripts/otcsmoke.ts`. Exercises the migrations, the permissions of every operation,
 * the row-locked `mutate`, room admission, the end-of-match hook and the referee's room
 * controls (through a fake room), exactly as the server calls them.
 */
import { PGlite } from '@electric-sql/pglite';
import type { IncomingMessage } from 'node:http';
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
  process.env.ADMIN_USER_IDS = 'robotech';
  const db = new PGlite();
  await db.waitReady;
  setPoolForTests(adapt(db));
  const { migrate } = await import('../server/db/migrate');
  const otc = await import('../server/otc');
  await migrate();

  // accounts: Robotech, an operator, a referee, a stranger and eight teams
  const users = ['robotech', 'op', 'ref', 'stranger', ...Array.from({ length: 8 }, (_, i) => `team${i}`)];
  for (const u of users) await db.query('insert into profiles (user_id, handle, username) values ($1, $2, $3)', [u, u, u]);
  const as = (userId: string) => ({ userId, name: userId, admin: userId === 'robotech' });
  const ok = async (who: string, body: Record<string, unknown>): Promise<any> => otc.otcActForTest(as(who), body);
  const err = async (who: string, body: Record<string, unknown>): Promise<string> => {
    try {
      await otc.otcActForTest(as(who), body);
      return '';
    } catch (e) {
      return String((e as Error).message);
    }
  };

  // ---- creation is Robotech's ----
  check('create: an operator cannot create', (await err('op', { op: 'create', name: 'X' })).includes('permissão'));
  const v0 = (await ok('robotech', { op: 'create', name: 'Regional Sergipe', season: '2026-27', operators: ['@op'] })) as OtcView;
  const id = v0.tournament.id;
  check('create: operator named by @username', v0.tournament.operators[0]?.userId === 'op');
  check('create: unknown username is an error', (await err('robotech', { op: 'setOperators', id, usernames: ['ninguem'] })).includes('@ninguem'));

  // ---- the organizer's operator roster (0902) ----
  check('roster: an operator cannot read it', (await err('op', { op: 'operatorRoster' })).includes('permissão'));
  check('roster: starts empty', ((await ok('robotech', { op: 'operatorRoster' })).operators as unknown[]).length === 0);
  check('roster: unknown username is an error', (await err('robotech', { op: 'addRosterOperator', username: '@ninguem' })).includes('@ninguem'));
  await ok('robotech', { op: 'addRosterOperator', username: '@op' });
  await ok('robotech', { op: 'addRosterOperator', username: 'ref' });
  let roster = (await ok('robotech', { op: 'addRosterOperator', username: 'op' })).operators as { userId: string; name: string }[];
  check('roster: add is idempotent, oldest first, named by @username', roster.map((p) => p.name).join() === '@op,@ref', roster);
  const vr = (await ok('robotech', { op: 'create', name: 'Pela lista', season: '2025-26', operatorIds: ['op', 'ref'], operators: '@op @ref' })) as OtcView;
  check('roster: create picks operators by account id', vr.tournament.operators.map((p) => p.userId).join() === 'op,ref', vr.tournament.operators);
  check('roster: an unknown picked id is an error', (await err('robotech', { op: 'create', name: 'X', operatorIds: ['sumiu'] })).includes('não existe'));
  const vs = (await ok('robotech', { op: 'setOperators', id: vr.tournament.id, userIds: ['ref'] })) as OtcView;
  check('roster: setOperators by account id', vs.tournament.operators.map((p) => p.userId).join() === 'ref');
  roster = (await ok('robotech', { op: 'removeRosterOperator', userId: 'ref' })).operators as { userId: string; name: string }[];
  check('roster: remove', roster.map((p) => p.userId).join() === 'op', roster);
  await ok('robotech', { op: 'delete', id: vr.tournament.id });

  // ---- operator ----
  check('operator: a stranger cannot open registration', (await err('stranger', { op: 'setRegistration', id, open: true })).includes('permissão'));
  await ok('op', { op: 'setRegistration', id, open: true });
  await ok('op', { op: 'setReferees', id, usernames: '@ref' });
  await ok('op', { op: 'options', id, matchesPerTeam: 2 });

  // ---- teams ----
  check('team: must say which team it is first', (await err('team0', { op: 'register', id })).includes('equipe'));
  for (let i = 0; i < 8; i++) {
    await ok(`team${i}`, { op: 'setTeam', number: 26900 + i, name: `Equipe ${i}` });
    await ok(`team${i}`, { op: 'register', id });
  }
  let v = (await ok('op', { op: 'reject', id, userId: 'team7', reason: 'número errado' })) as OtcView;
  check('reject: with a reason', v.tournament.registrations.find((r) => r.userId === 'team7')?.reason === 'número errado');
  await ok('team7', { op: 'register', id });
  for (let i = 0; i < 8; i++) v = (await ok('op', { op: 'approve', id, userId: `team${i}` })) as OtcView;
  check('approve: 8 teams', v.tournament.teams.length === 8);

  // one regional per season
  const other = (await ok('robotech', { op: 'create', name: 'Regional Bahia', season: '2026-27', operators: ['op'] })) as OtcView;
  await ok('op', { op: 'setRegistration', id: other.tournament.id, open: true });
  check('season: a second regional is refused', (await err('team0', { op: 'register', id: other.tournament.id })).includes('já está inscrita'));
  const nac = (await ok('robotech', { op: 'create', name: 'Nacional', kind: 'nacional', season: '2026-27' })) as OtcView;
  check('nacional: only Robotech adds teams', (await err('op', { op: 'addTeam', id: nac.tournament.id, username: 'team0', number: 26900 })).includes('permissão'));
  const nv = (await ok('robotech', { op: 'addTeam', id: nac.tournament.id, username: '@team0', number: 26900, name: 'Equipe 0' })) as OtcView;
  check('nacional: added directly', nv.tournament.teams.length === 1);

  // ---- views hide private data ----
  const req = (auth?: string) => ({ method: 'GET', headers: auth ? { authorization: auth } : {} }) as unknown as IncomingMessage;
  let pub: any = null;
  await otc.handleOtcApi(req(), new URL(`http://x/api/otc/${id}`), (_c, b) => (pub = b), async () => '');
  check('view: public sees no account ids or registrations', pub.tournament.teams.every((t: { userId: string }) => t.userId === '') && pub.tournament.registrations.length === 0, pub.tournament.registrations);

  // ---- schedule + rooms ----
  v = (await ok('op', { op: 'generate', id })) as OtcView;
  const q1 = v.tournament.matches[0];
  check('generate: 4 matches, registration closed', v.tournament.matches.length === 4 && !v.tournament.registrationOpen);
  const accountOf = (n: number) => `team${n - 26900}`;
  const redUser = accountOf(q1.red[0]);
  const outsider = ['team0', 'team1', 'team2', 'team3', 'team4', 'team5', 'team6', 'team7'].find(
    (u) => ![...q1.red, ...q1.blue].map(accountOf).includes(u),
  )!;
  const code = q1.code.toLowerCase(); // the join path lowercases room codes
  const a1 = await otc.otcAdmission(code, redUser);
  check('admission: a scheduled team gets its alliance', !!a1 && a1.ok && a1.policy.roster[redUser] === 'red', a1);
  const a2 = await otc.otcAdmission(code, outsider);
  check('admission: another team is refused', !!a2 && !a2.ok, a2);
  const a3 = await otc.otcAdmission(code, null);
  check('admission: signed out is refused', !!a3 && !a3.ok);
  check('admission: a normal room code is not ours', (await otc.otcAdmission('zzzzzz', redUser)) === null);

  // referee controls through a fake room
  const calls: string[] = [];
  otc.setOtcRoomAccess((c) =>
    c.toUpperCase() === q1.code.toUpperCase()
      ? { state: () => ({ phase: 'lobby', players: [] }), start: () => (calls.push('start'), null), reset: () => (calls.push('reset'), null) }
      : null,
  );
  check('referee: a team cannot start', (await err(redUser, { op: 'start', id, match: q1.id })).includes('permissão'));
  await ok('ref', { op: 'start', id, match: q1.id });
  check('referee: start reaches the room', calls.includes('start'));
  check('referee: a match with no room yet says so', (await err('ref', { op: 'start', id, match: v.tournament.matches[1].id })).includes('Ninguém'));

  // the room finishes with one red team missing
  const present = [q1.red[1], ...q1.blue].map(accountOf);
  const outcome = {
    game: 'biobuzz',
    config: { kind: 'versus', game: 'biobuzz' },
    ranked: false,
    result: { score: { red: 80, blue: 40 }, foulPoints: { red: 5, blue: 0 }, hash: 0, ticks: 0 },
    replay: {},
    participants: present.map((u, i) => ({ userId: u, handle: u, alliance: i === 0 ? 'red' : 'blue' })),
    otcStats: { red: { bonusRp: 1, noFoul: 75, tips: 3, auto: 23 }, blue: { bonusRp: 0, noFoul: 40, tips: 1, auto: 3 } },
  } as unknown as MatchOutcome;
  await otc.otcOnMatchEnd(code, outcome);
  v = (await ok('ref', { op: 'confirm', id, match: q1.id, cards: [{ team: q1.blue[0], card: 'yellow' }] })) as OtcView;
  const m1 = v.tournament.matches[0];
  check('hook: no-show detected from who was in the room', m1.result?.noShow.join() === String(q1.red[0]), m1.result);
  check('hook: tiebreak numbers carried', m1.result?.red.noFoul === 75 && m1.result?.red.auto === 23 && m1.result?.red.tips === 3);
  check('confirm: done, confirmed by the referee', m1.status === 'done' && m1.result?.confirmedBy === 'ref');
  const nsRow = v.rankings.find((r) => r.number === q1.red[0])!;
  check('ranking: no-show has 0 RP and counts', nsRow.rp === 0 && nsRow.played === 1 && nsRow.noShows === 1, nsRow);
  check('ranking: yellow carried', v.rankings.find((r) => r.number === q1.blue[0])?.yellow === true);
  check('admission: a played match refuses new seats', !((await otc.otcAdmission(code, redUser)) as { ok: boolean }).ok);

  // replay resets the same room
  v = (await ok('ref', { op: 'replay', id, match: q1.id })) as OtcView;
  check('replay: scheduled again, room reset', v.tournament.matches[0].status === 'scheduled' && calls.includes('reset'));

  // the live view is referee-only
  let live: any = null;
  let liveCode = 0;
  await otc.handleOtcApi(req(), new URL(`http://x/api/otc/${id}/live`), (c, b) => ((liveCode = c), (live = b)), async () => '');
  check('live: the public cannot see rooms', liveCode === 403, live);

  // ---- finish quals by hand, then the live selection's permissions ----
  for (const m of v.tournament.matches) {
    v = (await ok('ref', { op: 'confirm', id, match: m.id, red: { score: 50 }, blue: { score: 10 } })) as OtcView;
  }
  check('quals: all confirmed ⇒ selection', v.tournament.status === 'selection', v.tournament.status);
  check('selection: a team cannot open it', (await err('team0', { op: 'selStart', id })).includes('permissão'));
  v = (await ok('op', { op: 'selStart', id })) as OtcView;
  const sel = v.tournament.selection!;
  check('selection: 8 teams ⇒ 2 alliances (Table 13-2)', sel.count === 2);
  const cap = accountOf(sel.order[0]);
  const target = sel.order[3];
  const notCap = accountOf(sel.order[1]);
  check('selection: only the captain invites', (await err(notCap, { op: 'selInvite', id, team: target })).includes('permissão'));
  await ok(cap, { op: 'selInvite', id, team: target });
  check('selection: only the invited team answers', (await err(cap, { op: 'selRespond', id, accept: true })).includes('permissão'));
  // presence ping
  const here = (await ok(accountOf(target), { op: 'here', id })) as { online: number[] };
  check('presence: a team page counts as online', here.online.includes(target));
  v = (await ok(accountOf(target), { op: 'selRespond', id, accept: true })) as OtcView;
  check('selection: accepted ⇒ A1 formed', v.tournament.selection!.formed[0].join() === [sel.order[0], target].join());
  // the operator answers for a team that dropped, and can undo
  const s2 = v.tournament.selection!;
  const cap2 = s2.order.find((n) => !s2.formed.flat().includes(n))!;
  v = (await ok('op', { op: 'selInvite', id, team: s2.order.find((n) => n !== cap2 && !s2.formed.flat().includes(n)) })) as OtcView;
  check('selection: the operator invites for the captain (logged)', v.tournament.selection!.log.at(-1)!.includes('operadora'));
  v = (await ok('op', { op: 'selUndo', id })) as OtcView;
  check('selection: undo', v.tournament.selection!.invite === null);
  v = (await ok('op', { op: 'selInvite', id, team: s2.order.find((n) => n !== cap2 && !s2.formed.flat().includes(n)) })) as OtcView;
  v = (await ok('op', { op: 'selRespond', id, accept: true })) as OtcView;
  check('selection: done ⇒ playoffs, finals open', v.tournament.status === 'playoffs' && v.tournament.matches.some((m) => m.id === 'M1' && m.status === 'scheduled'));
  const fin = v.tournament.matches.find((m) => m.id === 'M1')!;
  const finUser = accountOf(fin.blue[0]);
  const fa = await otc.otcAdmission(fin.code.toLowerCase(), finUser);
  check('admission: a playoff match seats its alliance', !!fa && fa.ok && fa.policy.roster[finUser] === 'blue', fa);

  // ---- deleting ----
  check('delete: only Robotech', (await err('op', { op: 'delete', id })).includes('permissão'));
  await ok('robotech', { op: 'delete', id });
  const left = await db.query<{ n: number }>('select count(*)::int as n from otc_codes where tournament_id = $1', [id]);
  check('delete: codes cascade', left.rows[0].n === 0);

  console.log(`otcdbtest: ${checks - failures}/${checks} passed`);
  if (failures) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
