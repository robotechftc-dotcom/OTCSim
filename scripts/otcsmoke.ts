/**
 * OTC tournament logic — headless checks (`npm run test:otc`). No database, no sockets:
 * drives `src/net/otcTournament.ts` the way the server does.
 */
import {
  OtcError,
  addTeams,
  acceptResult,
  generateQuals,
  matchRp,
  newTournament,
  podium,
  rankings,
  recordResult,
  setAlliances,
  setManualResult,
  voidMatch,
  type OtcResult,
  type OtcTournament,
} from '../src/net/otcTournament';

let failures = 0;
let checks = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}`);
  }
}
function throws(name: string, fn: () => void): void {
  try {
    fn();
    check(name, false, 'did not throw');
  } catch (e) {
    check(name, e instanceof OtcError, String(e));
  }
}

let codeN = 0;
const newCode = (): string => `C${++codeN}`;
const NOW = '2027-01-10T12:00:00.000Z';
const res = (red: number, blue: number, rbonus = 0, bbonus = 0, flags?: string[]): OtcResult => ({
  red: { score: red, bonusRp: rbonus },
  blue: { score: blue, bonusRp: bbonus },
  flags,
  at: NOW,
});
const make = (n: number, mpt: number, alliances: 2 | 4 = 4, bestOf: 1 | 3 = 1): OtcTournament => {
  const t = newTournament('t1', 'Regional Teste', { matchesPerTeam: mpt, playoffAlliances: alliances, bestOf }, NOW);
  addTeams(
    t,
    Array.from({ length: n }, (_, i) => ({ number: 1000 + i, name: `Time ${i}` })),
  );
  return t;
};

// ---- schedule shape, many sizes ------------------------------------------------------
{
  for (const n of [4, 5, 6, 7, 8, 9, 10, 13, 16, 24]) {
    for (const m of [1, 3, 5, 6]) {
      const t = make(n, m);
      generateQuals(t, 1234 + n * 7 + m, newCode);
      const tag = `quals n=${n} m=${m}`;
      check(`${tag}: status quals`, t.status === 'quals');
      check(`${tag}: match count`, t.matches.length === Math.ceil((n * m) / 4), t.matches.length);
      const counted = new Map<number, number>();
      let ok4 = true;
      for (const x of t.matches) {
        const all = [...x.red, ...x.blue];
        if (new Set(all).size !== 4) ok4 = false;
        for (const team of all) if (!x.surrogates.includes(team)) counted.set(team, (counted.get(team) ?? 0) + 1);
      }
      check(`${tag}: 4 distinct teams per match`, ok4);
      check(
        `${tag}: every team plays exactly m counted matches`,
        t.teams.every((tm) => counted.get(tm.number) === m),
        [...counted.entries()],
      );
      const sur = t.matches.reduce((s, x) => s + x.surrogates.length, 0);
      check(`${tag}: surrogate slots fill the last match`, sur === (4 - ((n * m) % 4)) % 4, sur);
      check(`${tag}: codes unique`, new Set(t.matches.map((x) => x.code)).size === t.matches.length);
    }
  }
}

// ---- guards -----------------------------------------------------------------------------
{
  const t = make(3, 5);
  throws('quals: refuses fewer than 4 teams', () => generateQuals(t, 1, newCode));
  const u = make(6, 2);
  generateQuals(u, 1, newCode);
  throws('teams: no adding after the draw', () => addTeams(u, [{ number: 1, name: 'x' }]));
  throws('quals: no second draw', () => generateQuals(u, 2, newCode));
  throws('alliances: not before quals end', () => setAlliances(u, [[1000, 1001], [1002, 1003]], newCode));
}

// ---- RP --------------------------------------------------------------------------------
{
  check('rp: win 3 + bonus', matchRp(res(50, 40, 2, 1), 'red') === 5);
  check('rp: loss 0 + bonus', matchRp(res(50, 40, 2, 1), 'blue') === 1);
  check('rp: tie 1 each', matchRp(res(40, 40), 'red') === 1 && matchRp(res(40, 40), 'blue') === 1);
}

// ---- full event: 8 teams, 4 alliances, bo1 ---------------------------------------------
{
  const t = make(8, 4, 4, 1);
  generateQuals(t, 99, newCode);
  // red always wins quals by its first team's number parity, to make a deterministic ranking
  for (const m of t.matches) {
    const r = recordResult(t, m.code, res(100 + m.red[0] - 1000, 50, 1, 0), newCode);
    check(`event: ${m.id} filed`, r?.id === m.id);
  }
  check('event: quals done ⇒ selection', t.status === 'selection', t.status);
  check('event: a second result for the same room is ignored', recordResult(t, t.matches[0].code, res(1, 2), newCode) === null);
  const rk = rankings(t);
  check('event: ranking covers every team', rk.length === 8);
  check('event: ranks are 1..8', rk.map((r) => r.rank).join() === '1,2,3,4,5,6,7,8');
  check(
    'event: sorted by RS',
    rk.every((r, i) => i === 0 || rk[i - 1].rs >= r.rs),
  );
  const seeds = rk.map((r) => r.number);
  throws('alliances: wrong count', () => setAlliances(t, [[seeds[0], seeds[1]]], newCode));
  throws('alliances: team twice', () =>
    setAlliances(t, [[seeds[0], seeds[1]], [seeds[0], seeds[2]], [seeds[3], seeds[4]], [seeds[5], seeds[6]]], newCode),
  );
  throws('alliances: unknown team', () =>
    setAlliances(t, [[seeds[0], 1], [seeds[2], seeds[3]], [seeds[4], seeds[5]], [seeds[6], seeds[7]]], newCode),
  );
  const al = [
    [seeds[0], seeds[7]],
    [seeds[1], seeds[6]],
    [seeds[2], seeds[5]],
    [seeds[3], seeds[4]],
  ];
  setAlliances(t, al, newCode);
  check('playoffs: status', t.status === 'playoffs');
  const sf1 = t.matches.find((m) => m.id === 'SF1-1');
  const sf2 = t.matches.find((m) => m.id === 'SF2-1');
  check('playoffs: SF1 is A1 v A4', !!sf1 && sf1.red.join() === al[0].join() && sf1.blue.join() === al[3].join());
  check('playoffs: SF2 is A2 v A3', !!sf2 && sf2.red.join() === al[1].join() && sf2.blue.join() === al[2].join());
  check('playoffs: no final yet', !t.matches.some((m) => m.stage === 'final'));
  // SF1: a tie ⇒ replay
  recordResult(t, sf1!.code, res(30, 30), newCode);
  check('playoffs: tie schedules SF1-2', t.matches.some((m) => m.id === 'SF1-2' && m.status === 'scheduled'));
  recordResult(t, t.matches.find((m) => m.id === 'SF1-2')!.code, res(20, 60), newCode); // A4 upsets
  recordResult(t, sf2!.code, res(70, 10), newCode); // A2 wins
  const fin = t.matches.find((m) => m.id === 'F-1');
  check('playoffs: final A2 (red, better seed) v A4', !!fin && fin.red.join() === al[1].join() && fin.blue.join() === al[3].join());
  // held for review, then accepted
  recordResult(t, fin!.code, res(80, 90, 0, 0, ['faltou um jogador']), newCode);
  check('final: flagged result waits for review', fin!.status === 'review' && t.status === 'playoffs');
  acceptResult(t, 'F-1', newCode);
  check('final: done ⇒ event done', t.status === 'done', t.status);
  const p = podium(t);
  check('podium: champion A4', p?.champion.join() === al[3].join());
  check('podium: finalist A2', p?.finalist.join() === al[1].join());
  // void the final and replay it
  voidMatch(t, 'F-1', newCode);
  check('void: event reopens', t.status === 'playoffs' && podium(t) === null);
  check('void: fresh room code', fin!.code !== '' && fin!.status === 'scheduled');
  throws('void: semifinal locked while the final exists', () => voidMatch(t, 'SF2-1', newCode));
  setManualResult(t, 'F-1', { score: 100 }, { score: 0 }, NOW, newCode);
  check('manual: A2 champion', podium(t)?.champion.join() === al[1].join());
}

// ---- 2 alliances, best of 3 -------------------------------------------------------------
{
  const t = make(4, 1, 2, 3);
  generateQuals(t, 5, newCode);
  for (const m of t.matches) recordResult(t, m.code, res(10, 20), newCode);
  check('bo3: selection', t.status === 'selection');
  setAlliances(t, [[1000, 1001], [1002, 1003]], newCode);
  const open = (): string => t.matches.find((m) => m.stage === 'final' && m.status === 'scheduled')!.code;
  recordResult(t, open(), res(10, 5), newCode);
  check('bo3: F-2 opens after 1-0', t.matches.some((m) => m.id === 'F-2'));
  recordResult(t, open(), res(1, 5), newCode);
  recordResult(t, open(), res(9, 5), newCode);
  check('bo3: 2-1 ends it', t.status === 'done' && t.matches.filter((m) => m.stage === 'final').length === 3);
  check('bo3: champion is alliance 1', podium(t)?.champion.join() === '1000,1001');
}

// ---- surrogates do not count -------------------------------------------------------------
{
  const t = make(5, 1, 2, 1); // 5 slots ⇒ 2 matches, 3 surrogate slots
  generateQuals(t, 77, newCode);
  for (const m of t.matches) recordResult(t, m.code, res(10, 0), newCode);
  const rk = rankings(t);
  check('surrogate: every team counted once', rk.every((r) => r.played === 1), rk);
}

console.log(`otcsmoke: ${checks - failures}/${checks} passed`);
if (failures) process.exit(1);
