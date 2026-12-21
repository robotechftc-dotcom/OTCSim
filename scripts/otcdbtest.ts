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
import { invitable, type OtcNacionalView, type OtcSummary, type OtcView } from '../src/net/otcTournament';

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
  const users = ['robotech', 'op', 'ref', 'stranger', ...Array.from({ length: 8 }, (_, i) => `team${i}`), ...Array.from({ length: 5 }, (_, i) => `q${i}`)];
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

  /** a tournament as Robotech reads it, through the HTTP handler */
  const getAdmin = async (path: string): Promise<any> => {
    let out: any = null;
    otc.setOtcCallerForTest(() => as('robotech'));
    await otc.handleOtcApi({ method: 'GET', headers: {} } as unknown as IncomingMessage, new URL(`http://x${path}`), (_c, b) => (out = b), async () => '');
    otc.setOtcCallerForTest(null);
    return out;
  };
  const getDoc = (tid: string): Promise<any> => getAdmin(`/api/otc/${tid}`);
  const getAdminNacional = (season: string): Promise<any> => getAdmin(`/api/otc/nacional/${season}`);

  // ---- creation is Robotech's ----
  check('create: an operator cannot create', (await err('op', { op: 'create', name: 'X' })).includes('permissão'));
  const v0 = (await ok('robotech', { op: 'create', name: 'Regional Sergipe', type: 'regional-oficial', season: '2026-27', operators: ['@op'] })) as OtcView;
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

  check('create: type regional-oficial is official', v0.tournament.official === true && v0.tournament.kind === 'regional');

  // ONE OFFICIAL regional per season; friendlies and other seasons are free
  const other = (await ok('robotech', { op: 'create', name: 'Regional Bahia', type: 'regional-oficial', season: '2026-27', operators: ['op'] })) as OtcView;
  await ok('op', { op: 'setRegistration', id: other.tournament.id, open: true });
  const second = await err('team0', { op: 'register', id: other.tournament.id });
  check('season: a second official regional is refused', second.includes('regional oficial') && second.includes('Regional Sergipe'), second);
  // the same TEAM NUMBER through another account is refused too
  await ok('stranger', { op: 'setTeam', number: 26900, name: 'Equipe 0 (outra conta)' });
  check('season: the same team number via another account is refused', (await err('stranger', { op: 'register', id: other.tournament.id })).includes('regional oficial'));
  await ok('stranger', { op: 'setTeam', number: 31337, name: 'Avulsa' });
  // the operator approving cannot slip a second official in either (checked again on approve)
  await db.query(`update otc_tournaments set doc = jsonb_set(doc, '{registrations}', $2::jsonb) where id = $1`, [
    other.tournament.id,
    JSON.stringify([{ userId: 'team1', number: 26901, name: 'Equipe 1', status: 'pending', at: 'x' }]),
  ]);
  check('season: approve re-checks the limit', (await err('op', { op: 'approve', id: other.tournament.id, userId: 'team1' })).includes('regional oficial'));
  check('season: Robotech adding directly re-checks the limit', (await err('robotech', { op: 'addTeam', id: other.tournament.id, username: 'team2', number: 26902, name: 'Equipe 2' })).includes('regional oficial'));
  const friendly = (await ok('robotech', { op: 'create', name: 'Amistoso Bahia', type: 'regional-amistoso', season: '2026-27', operators: ['op'] })) as OtcView;
  check('create: type regional-amistoso is a friendly', friendly.tournament.official === false);
  await ok('op', { op: 'setRegistration', id: friendly.tournament.id, open: true });
  check('season: a friendly is free', !!(await ok('team0', { op: 'register', id: friendly.tournament.id })));
  const legacy = (await ok('robotech', { op: 'create', name: 'Cliente antigo', kind: 'regional', season: '2026-27', operators: ['op'] })) as OtcView;
  check('create: an older client (kind only) makes a friendly', legacy.tournament.official === false);
  const nextSeason = (await ok('robotech', { op: 'create', name: 'Regional 2027', type: 'regional-oficial', season: '2027-28', operators: ['op'] })) as OtcView;
  await ok('op', { op: 'setRegistration', id: nextSeason.tournament.id, open: true });
  check('season: another season is free', !!(await ok('team0', { op: 'register', id: nextSeason.tournament.id })));
  // an existing document (no `official` field) is a friendly and does not count
  await db.query(`update otc_tournaments set doc = doc - 'official' where id = $1`, [other.tournament.id]);
  check('season: a pre-existing tournament reads as a friendly (no limit)', !!(await ok('team0', { op: 'register', id: other.tournament.id })));
  await ok('team0', { op: 'withdraw', id: other.tournament.id });

  const nac = (await ok('robotech', { op: 'create', name: 'Nacional', type: 'nacional-oficial', season: '2026-27' })) as OtcView;
  check('create: nacional-oficial', nac.tournament.kind === 'nacional' && nac.tournament.official === true);
  check('nacional: only Robotech adds teams', (await err('op', { op: 'addTeam', id: nac.tournament.id, username: 'team0', number: 26900 })).includes('permissão'));
  const nv = (await ok('robotech', { op: 'addTeam', id: nac.tournament.id, username: '@team0', number: 26900, name: 'Equipe 0' })) as OtcView;
  check('nacional: added directly (the Nacional does not count in the limit)', nv.tournament.teams.length === 1);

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


  // ---- an official regional to the end ⇒ final classification ⇒ the Nacional's 10% -------
  {
    const rv = (await ok('robotech', { op: 'create', name: 'Regional Final', type: 'regional-oficial', season: '2028-29', operators: ['op'] })) as OtcView;
    const rid = rv.tournament.id;
    const season = rv.tournament.season;
    const nacR = (await ok('robotech', { op: 'create', name: 'Nacional 28', type: 'nacional-oficial', season })) as OtcView;
    await ok('op', { op: 'setRegistration', id: rid, open: true });
    for (let i = 0; i < 4; i++) {
      await ok(`q${i}`, { op: 'setTeam', number: 5000 + i, name: `Q ${i}` });
      await ok(`q${i}`, { op: 'register', id: rid });
      await ok('op', { op: 'approve', id: rid, userId: `q${i}` });
    }
    let w = (await ok('op', { op: 'generate', id: rid })) as OtcView;
    for (const m of w.tournament.matches) w = (await ok('op', { op: 'confirm', id: rid, match: m.id, red: { score: 50 }, blue: { score: 10 } })) as OtcView;
    w = (await ok('op', { op: 'selStart', id: rid })) as OtcView;
    while (w.tournament.status === 'selection') {
      const s = w.tournament.selection!;
      await ok('op', { op: 'selInvite', id: rid, team: invitable(s)[0] });
      w = (await ok('op', { op: 'selRespond', id: rid, accept: true })) as OtcView;
    }
    for (let i = 0; i < 6 && w.tournament.status === 'playoffs'; i++) {
      for (const m of w.tournament.matches.filter((x) => x.stage === 'playoff' && x.status === 'scheduled')) {
        w = (await ok('op', { op: 'confirm', id: rid, match: m.id, red: { score: 50 }, blue: { score: 10 } })) as OtcView;
      }
    }
    check('official: the regional ended', w.tournament.status === 'done', w.tournament.status);
    const fin = w.tournament.final;
    check('official: final classification saved in the document', fin?.standings.length === 4 && fin.standings[0].number === w.podium!.champion[0], fin);
    const champ = `q${fin!.standings[0].number - 5000}`;
    const runner = `q${fin!.standings[1].number - 5000}`;

    // the tournament list shows it, without account ids
    let list: any = null;
    await otc.handleOtcApi(req(), new URL('http://x/api/otc'), (_c, b) => (list = b), async () => '');
    const sum = (list.tournaments as OtcSummary[]).find((x) => x.id === rid)!;
    check('results: the list carries the final classification', sum.official === true && sum.final?.standings.length === 4);
    check('results: no account ids in the list', !JSON.stringify(sum).includes('"userId"'));

    // hidden: no date set yet
    const nacOf = async (who: string | null): Promise<OtcNacionalView & { mine: boolean | null }> => {
      let out: any = null;
      otc.setOtcCallerForTest(() => (who ? as(who) : null));
      await otc.handleOtcApi(req(), new URL(`http://x/api/otc/nacional/${season}`), (_c, b) => (out = b), async () => '');
      otc.setOtcCallerForTest(null);
      return out;
    };
    let pubN = await nacOf(null);
    check('nacional: 4 teams ⇒ 1 place', pubN.regionals[0]?.slots === 1, pubN.regionals);
    check('nacional: hidden from the public while no date is set', pubN.qualifiers === null && !pubN.revealed);
    check('nacional: hidden from the qualified team itself', (await nacOf(champ)).qualifiers === null && (await nacOf(champ)).mine === null);
    const listN = (list.nacional as OtcNacionalView[]).find((x) => x.season === season)!;
    check('nacional: the list endpoint hides it too', !!listN && listN.qualifiers === null);
    const adm = await nacOf('robotech');
    check('nacional: Robotech always sees it', adm.qualifiers?.length === 1 && adm.qualifiers[0].userId === champ, adm.qualifiers);
    check('nacional: a team cannot set the date', (await err('op', { op: 'setReveal', season, revealAt: '2020-01-01T00:00:00Z' })).includes('permissão'));
    check('nacional: registering before the reveal is refused, no hint', (await err(champ, { op: 'register', id: nacR.tournament.id })).includes('ainda não foram revelados'));
    check('nacional: Robotech cannot bulk-add before the reveal', (await err('robotech', { op: 'addQualifiers', id: nacR.tournament.id })).includes('revelada'));

    // a future date: still hidden, the date is public
    const future = new Date(Date.now() + 86_400_000).toISOString();
    await ok('robotech', { op: 'setReveal', season, revealAt: future });
    pubN = await nacOf(null);
    check('nacional: a future date keeps it hidden, the date is shown', pubN.qualifiers === null && pubN.revealAt === future);
    const notYet = await err(champ, { op: 'register', id: nacR.tournament.id });
    check('nacional: the refusal names the date', notYet.includes('serão revelados em'), notYet);
    check('nacional: a non-qualified team gets the SAME answer before the reveal', (await err(runner, { op: 'register', id: nacR.tournament.id })) === notYet);

    // the date passes
    await ok('robotech', { op: 'setReveal', season, revealAt: new Date(Date.now() - 1000).toISOString() });
    pubN = await nacOf(null);
    check('nacional: visible after the reveal', pubN.revealed && pubN.qualifiers?.length === 1 && pubN.qualifiers[0].number === fin!.standings[0].number);
    check('nacional: no account ids for the public', pubN.qualifiers!.every((x) => x.userId === ''));
    check('nacional: the team learns it qualified', (await nacOf(champ)).mine === true && (await nacOf(runner)).mine === false);
    check('nacional: a team that did not qualify is refused', (await err(runner, { op: 'register', id: nacR.tournament.id })).includes('classificadas'));
    const reg = (await ok(champ, { op: 'register', id: nacR.tournament.id })) as OtcView;
    check('nacional: a qualified team enters, approved at once', reg.me?.team?.userId === champ && reg.tournament.teams.length === 1);
    const bulk = (await ok('robotech', { op: 'addQualifiers', id: nacR.tournament.id })) as OtcView;
    check('nacional: bulk add is idempotent', bulk.tournament.teams.length === 1);

    // clearing the date hides it again
    await ok('robotech', { op: 'setReveal', season, revealAt: '' });
    check('nacional: clearing the date hides it again', (await nacOf(null)).qualifiers === null);
  }

  // ---- the state operator's panel (0904) ----
  {
    check('panel: an invalid state is refused', (await err('robotech', { op: 'addRosterOperator', username: '@op', state: 'XX' })).includes('Estado'));
    let rs = (await ok('robotech', { op: 'addRosterOperator', username: '@op', state: 'se' })).operators as { userId: string; state: string | null }[];
    check('panel: roster keeps the state, as a UF', rs.find((x) => x.userId === 'op')?.state === 'SE', rs);
    rs = (await ok('robotech', { op: 'addRosterOperator', username: '@op' })).operators as { userId: string; state: string | null }[];
    check('panel: re-adding without a state keeps it', rs.find((x) => x.userId === 'op')?.state === 'SE', rs);
    rs = (await ok('robotech', { op: 'setRosterState', userId: 'op', state: 'SE' })).operators as { userId: string; state: string | null }[];
    check('panel: setRosterState', rs.find((x) => x.userId === 'op')?.state === 'SE');
    check('panel: only Robotech sets a state', (await err('op', { op: 'setRosterState', userId: 'op', state: 'SP' })).includes('permissão'));

    const getAs = async (who: string | null, path: string): Promise<{ code: number; body: any }> => {
      let code = 0;
      let body: any = null;
      otc.setOtcCallerForTest(() => (who ? as(who) : null));
      await otc.handleOtcApi(req(), new URL(`http://x${path}`), (c, b) => ((code = c), (body = b)), async () => '');
      otc.setOtcCallerForTest(null);
      return { code, body };
    };
    check('panel: the list tells a roster operator', (await getAs('op', '/api/otc')).body.me.panel?.state === 'SE');
    check('panel: the list tells a stranger nothing', (await getAs('stranger', '/api/otc')).body.me.panel === null);
    check('panel: a stranger is refused', (await getAs('stranger', '/api/otc/painel')).code === 403);
    check('panel: signed out is refused', (await getAs(null, '/api/otc/painel')).code === 403);
    const mine = await getAs('op', '/api/otc/painel');
    check('panel: the operator opens it, titled by her state', mine.code === 200 && mine.body.me.state === 'SE', mine.code);
    const opIds = (await db.query<{ id: string }>(`select id from otc_tournaments where doc->'operators' @> '[{"userId":"op"}]'`)).rows.map((r) => r.id).sort();
    check('panel: it covers exactly the tournaments she operates', mine.body.panel.tournaments.map((t: any) => t.id).sort().join() === opIds.join() && opIds.includes(id), opIds);
    check('panel: the teams that took part', mine.body.panel.teams.length > 0 && mine.body.panel.registrations.length >= mine.body.panel.teams.length);
    const all = await getAs('robotech', '/api/otc/painel');
    check('panel: Robotech sees every tournament', all.code === 200 && all.body.panel.tournaments.length >= mine.body.panel.tournaments.length);

    check('announce: a stranger is refused', (await err('stranger', { op: 'announce', message: 'oi' })).includes('permissão'));
    check('announce: an empty message is refused', (await err('op', { op: 'announce', message: '  ' })).includes('Escreva'));
    const other = (await ok('robotech', { op: 'create', name: 'De outra', season: '2026-27', operators: ['@ref'] })) as OtcView;
    check('announce: not to a tournament she does not operate', (await err('op', { op: 'announce', tournamentId: other.tournament.id, message: 'oi' })).includes('permissão'));
    await ok('robotech', { op: 'delete', id: other.tournament.id });
    const sent = await ok('op', { op: 'announce', tournamentId: id, message: 'Reunião técnica às 19h.' });
    const teamsN = mine.body.panel.registrations.filter((r: any) => r.tournamentId === id && r.status !== 'rejected').length;
    check('announce: one notice per team account', sent.announcements[0]?.recipients === teamsN, { sent: sent.announcements[0], teamsN });
    const nrows = await db.query<{ n: number }>("select count(*)::int as n from player_notices where kind = 'otc.announce' and message = 'Reunião técnica às 19h.'");
    check('announce: delivered to the inbox', nrows.rows[0].n === teamsN);
    check('announce: the history names the tournament', sent.announcements[0]?.tournamentName === 'Regional Sergipe');
    check('announce: Robotech sees it too', (await getAs('robotech', '/api/otc/painel')).body.announcements.length === 1);
    check('announce: another operator does not', (await getAs('ref', '/api/otc/painel')).code === 403);
  }

  // ---- what the public page gives away, the trail, and the locked bracket ----
  {
    const getAs = async (who: string | null, path: string): Promise<{ code: number; body: any }> => {
      let code = 0;
      let body: any = null;
      otc.setOtcCallerForTest(() => (who ? as(who) : null));
      await otc.handleOtcApi(req(), new URL(`http://x${path}`), (c, b) => ((code = c), (body = b)), async () => '');
      otc.setOtcCallerForTest(null);
      return { code, body };
    };
    const post = async (who: string, body: Record<string, unknown>): Promise<{ code: number; body: any }> => {
      let code = 0;
      let out: any = null;
      otc.setOtcCallerForTest(() => as(who));
      await otc.handleOtcApi({ method: 'POST', headers: {} } as unknown as IncomingMessage, new URL('http://x/api/otc/act'), (c, b) => ((code = c), (out = b)), async () => JSON.stringify(body));
      otc.setOtcCallerForTest(null);
      return { code, body: out };
    };
    const seenBy = (await getAs(null, `/api/otc/${id}`)).body.tournament;
    check('view: public sees who operates and referees by name, never by account id',
      seenBy.operators[0].name === '@op' && [...seenBy.operators, ...seenBy.referees].every((p: any) => p.userId === ''), [seenBy.operators, seenBy.referees]);
    check('view: the operator still gets the ids', (await getAs('op', `/api/otc/${id}`)).body.tournament.referees[0].userId === 'ref');

    // authorization is per tournament: `ref` runs nothing in the friendly
    for (const op of ['setRegistration', 'approve', 'reject', 'removeTeam', 'generate', 'options', 'setReferees', 'selStart', 'selUndo', 'selAbsent', 'start', 'confirm', 'replay']) {
      check(`authz: ${op} on another tournament is refused`, (await err('ref', { op, id: friendly.tournament.id, match: 'Q1' })).includes('permissão'));
    }
    check('authz: a referee is not an operator', (await err('ref', { op: 'setReferees', id, usernames: '' })).includes('permissão'));

    // the trail
    const hist = await getAs('op', `/api/otc/${id}/historico`);
    const rowsOf = (op: string) => hist.body.rows.filter((r: any) => r.op === op);
    check('audit: the operator reads the trail, a referee and the public do not',
      hist.code === 200 && (await getAs('ref', `/api/otc/${id}/historico`)).code === 403 && (await getAs(null, `/api/otc/${id}/historico`)).code === 403);
    check('audit: approvals name who and whom', rowsOf('approve').length === 8 && rowsOf('approve').every((r: any) => r.actor === '@op' && r.role === 'operadora' && r.detail.after.status === 'approved'), rowsOf('approve')[0]);
    check('audit: the room result and the referee are separate rows', rowsOf('roomResult')[0]?.role === 'sala' && rowsOf('confirm').some((r: any) => r.role === 'arbitro' && r.actor === '@ref'));
    check('audit: a replay keeps the score it threw away', rowsOf('replay')[0]?.detail.before.red.score === 80 && rowsOf('replay')[0]?.detail.after.status === 'scheduled', rowsOf('replay')[0]);
    const before = (await db.query<{ n: number }>('select count(*)::int as n from otc_audit')).rows[0].n;
    await err('ref', { op: 'confirm', id, match: 'Q1', red: { score: -5 } });
    await err('stranger', { op: 'confirm', id, match: 'Q1' });
    check('audit: a refused operation leaves no row', (await db.query<{ n: number }>('select count(*)::int as n from otc_audit')).rows[0].n === before);

    // the selection froze the ranking
    check('locked: no qualification replay once the selection started', (await err('ref', { op: 'replay', id, match: q1.id })).includes('já começou'));

    // the door a suspended account meets, and it is per account
    await db.query("update profiles set suspended_until = now() + interval '1 day' where user_id = 'ref'");
    check('suspended: refused', (await post('ref', { op: 'confirm', id, match: q1.id })).code === 403);
    await db.query("update profiles set suspended_until = null where user_id = 'ref'");
    check('suspended: lifted', (await post('ref', { op: 'confirm', id, match: q1.id })).code === 200);
    let last = 0;
    for (let i = 0; i < 121; i++) last = (await post('stranger', { op: 'here', id })).code;
    check('rate: one account is held to a pace, others are not', last === 429 && (await post('team0', { op: 'here', id })).code === 200, last);

    // an inbox and a public result never carry the token's name (it can be an e-mail)
    await otc.otcActForTest({ userId: 'op', name: 'op@example.com', admin: false }, { op: 'announce', tournamentId: id, message: 'Sem e-mail' });
    const data = await db.query<{ data: any }>("select data from player_notices where message = 'Sem e-mail' limit 1");
    check('announce: signed with the profile name', data.rows[0].data.from === 'op', data.rows[0]);
    let refusal = '';
    for (let i = 0; i < 25 && !refusal; i++) refusal = await err('op', { op: 'announce', tournamentId: id, message: `n${i}` });
    check('announce: an operator is held to a number per hour', refusal.includes('última hora'), refusal);
  }

  // ---- a playoff correction may not rewrite a bracket already played; own-match rulings ----
  {
    const season = '2030-31';
    const b = (await ok('robotech', { op: 'create', name: 'Chave de 4', type: 'regional-oficial', season, operators: ['op'] })) as OtcView;
    const bid = b.tournament.id;
    await ok('op', { op: 'setRegistration', id: bid, open: true });
    for (let i = 0; i < 12; i++) {
      await db.query('insert into profiles (user_id, handle, username) values ($1, $2, $3)', [`b${i}`, `Piloto ${i}`, `b${i}`]);
      await ok(`b${i}`, { op: 'setTeam', number: 7000 + i, name: `B ${i}` });
      await ok(`b${i}`, { op: 'register', id: bid });
      await ok('op', { op: 'approve', id: bid, userId: `b${i}` });
    }
    await ok('op', { op: 'setReferees', id: bid, usernames: '@b0 @ref' });
    let w = (await ok('op', { op: 'generate', id: bid })) as OtcView;
    const own = w.tournament.matches.find((m) => [...m.red, ...m.blue].includes(7000))!;
    const notOwn = w.tournament.matches.find((m) => ![...m.red, ...m.blue].includes(7000))!;
    const score = { red: { score: 50 }, blue: { score: 10 } };
    check('referee: not their own match in an official tournament', (await err('b0', { op: 'confirm', id: bid, match: own.id, ...score })).includes('própria equipe'));
    check('referee: any other match is fine', !!(await ok('b0', { op: 'confirm', id: bid, match: notOwn.id, ...score })));
    // one room result, so the document holds the pilots' names
    const c1 = own.code.toLowerCase();
    await otc.otcOnMatchEnd(c1, {
      game: 'biobuzz', config: { kind: 'versus', game: 'biobuzz' }, ranked: false, replay: {},
      result: { score: { red: 50, blue: 10 }, foulPoints: { red: 0, blue: 0 }, hash: 0, ticks: 0 },
      participants: [...own.red, ...own.blue].map((n) => ({ userId: `b${n - 7000}`, handle: `Piloto ${n - 7000}`, alliance: own.red.includes(n) ? 'red' : 'blue' })),
    } as unknown as MatchOutcome);
    for (const m of w.tournament.matches) w = (await ok('op', { op: 'confirm', id: bid, match: m.id, ...score })) as OtcView;
    w = (await ok('op', { op: 'selStart', id: bid })) as OtcView;
    while (w.tournament.status === 'selection') {
      await ok('op', { op: 'selInvite', id: bid, team: invitable(w.tournament.selection!)[0] });
      w = (await ok('op', { op: 'selRespond', id: bid, accept: true })) as OtcView;
    }
    check('bracket: 4 alliances', w.tournament.playoffAlliances === 4);
    const flip = { red: { score: 10 }, blue: { score: 50 } };
    await ok('ref', { op: 'confirm', id: bid, match: 'M1', ...score });
    w = (await ok('ref', { op: 'confirm', id: bid, match: 'M2', ...score })) as OtcView;
    check('bracket: a flip is allowed while nothing after it was played', !!(await ok('ref', { op: 'confirm', id: bid, match: 'M1', ...flip })));
    w = (await ok('ref', { op: 'confirm', id: bid, match: 'M1', ...score })) as OtcView;
    await ok('ref', { op: 'confirm', id: bid, match: 'M4', ...score });
    check('bracket: a flip under a played match is refused', (await err('ref', { op: 'confirm', id: bid, match: 'M1', ...flip })).includes('partidas seguintes'));
    check('bracket: a correction that keeps the winner is fine', !!(await ok('ref', { op: 'confirm', id: bid, match: 'M1', red: { score: 60 }, blue: { score: 10 } })));
    for (let i = 0; i < 8 && w.tournament.status !== 'done'; i++) {
      w = (await getDoc(bid)) as OtcView;
      for (const m of w.tournament.matches.filter((x) => x.status === 'scheduled')) w = (await ok('ref', { op: 'confirm', id: bid, match: m.id, ...score })) as OtcView;
    }
    check('bracket: it ends', w.tournament.status === 'done', w.tournament.status);

    // ---- account deletion takes the person out and leaves the official result ----
    const repo = await import('../server/db/repo');
    w = (await getDoc(bid)) as OtcView; // as Robotech: a referee's view has no account ids
    const champ = w.tournament.final!.standings[0];
    const uid = champ.userId;
    const ex = (await repo.exportAccount(uid))!;
    const mineT = ex.otc.tournaments.find((t) => t.id === bid) as any;
    check('export: the tournament entry, its place, and nobody else', mineT?.team.number === champ.number && mineT.finalRank === 1 && !JSON.stringify(ex.otc).match(/"b\d+"/), ex.otc);
    const setup = (await ok('robotech', { op: 'create', name: 'Aberto', season, operators: ['op'] })) as OtcView;
    await ok('op', { op: 'setRegistration', id: setup.tournament.id, open: true });
    await ok(uid, { op: 'register', id: setup.tournament.id });
    await ok('op', { op: 'setReferees', id: setup.tournament.id, usernames: `@${uid}` });
    const strip = (t: any) => t.matches.map((m: any) => [m.id, m.red, m.blue, m.result?.red.score, m.result?.blue.score]);
    await repo.deleteAccount(uid);
    // a second one, so two erased accounts are told apart
    const uid2 = w.tournament.final!.standings[1].userId;
    await repo.deleteAccount(uid2);
    const raw = (await db.query<{ doc: any }>('select doc from otc_tournaments where id = $1', [bid])).rows[0].doc;
    const nick = `Piloto ${uid.slice(1)}`;
    const text = JSON.stringify(raw);
    check('delete account: no id or pilot name left in the finished tournament', !text.includes(`"${uid}"`) && !text.includes(`"${nick}"`));
    check('delete account: matches, scores and standings are untouched',
      JSON.stringify(strip(raw)) === JSON.stringify(strip(w.tournament)) &&
        raw.final.standings.map((s: any) => s.number).join() === w.tournament.final!.standings.map((s) => s.number).join());
    check('delete account: the team reads as its number', raw.final.standings[0].name === `Equipe ${champ.number}`);
    check('delete account: two erased accounts stay distinct', raw.final.standings[0].userId !== raw.final.standings[1].userId);
    const s2 = (await db.query<{ doc: any }>('select doc from otc_tournaments where id = $1', [setup.tournament.id])).rows[0].doc;
    check('delete account: an entry in an open tournament leaves', s2.registrations.length === 0 && s2.referees.length === 0);
    const leftA = await db.query<{ n: number }>(`select count(*)::int as n from otc_audit where actor_id = $1 or target = $1 or strpos(detail::text, '"' || $1 || '"') > 0`, [uid]);
    check('delete account: the trail keeps the rows without the id', leftA.rows[0].n === 0);
    check('delete account: the Nacional still counts both places', ((await getAdminNacional(season)).qualifiers ?? []).length === 2);
    // a referee who leaves takes their name off the results they confirmed
    await repo.deleteAccount('ref');
    const raw2 = (await db.query<{ doc: any }>('select doc from otc_tournaments where id = $1', [bid])).rows[0].doc;
    check('delete account: confirmations stay, unsigned', raw2.matches.some((m: any) => m.result.confirmedBy === 'Conta apagada') && !raw2.matches.some((m: any) => m.result.confirmedBy === 'ref'));
  }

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
