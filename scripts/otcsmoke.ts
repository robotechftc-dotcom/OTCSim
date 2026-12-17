/**
 * OTC tournament rules — headless checks (`npm run test:otc`). No database, no sockets:
 * drives `src/net/otcTournament.ts` the way the server does.
 */
import {
  OtcError,
  addTeamDirect,
  approve,
  confirmResult,
  generateQuals,
  matchRp,
  newTournament,
  podium,
  rankings,
  recordRoomResult,
  register,
  reject,
  replayMatch,
  setAlliances,
  setRegistrationOpen,
  viewOf,
  winnerOf,
  withdraw,
  type OtcResult,
  type OtcSideResult,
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
const side = (score: number, extra: Partial<OtcSideResult> = {}): OtcSideResult => ({
  score,
  noFoul: score,
  tips: 0,
  auto: 0,
  bonusRp: 0,
  ...extra,
});
const room = (red: OtcSideResult, blue: OtcSideResult, noShow: number[] = []): Omit<OtcResult, 'cards' | 'confirmedBy'> => ({
  red,
  blue,
  noShow,
  at: NOW,
});
/** the room reports, then the referee confirms as-is (plus cards / no-shows if given) */
const play = (
  t: OtcTournament,
  id: string,
  red: OtcSideResult,
  blue: OtcSideResult,
  extra: { noShow?: number[]; cards?: { team: number; card: 'yellow' | 'red' }[] } = {},
): void => {
  const m = t.matches.find((x) => x.id === id)!;
  recordRoomResult(t, m.code, room(red, blue, extra.noShow ?? []));
  confirmResult(t, id, { cards: extra.cards }, 'ref', NOW, newCode);
};
const make = (n: number, mpt: number, alliances: 2 | 4 = 4, bestOf: 1 | 3 = 1): OtcTournament => {
  const t = newTournament('t1', 'Regional Teste', { matchesPerTeam: mpt, playoffAlliances: alliances, bestOf }, NOW);
  setRegistrationOpen(t, true);
  for (let i = 0; i < n; i++) {
    register(t, `u${i}`, { number: 1000 + i, name: `Time ${i}` }, NOW);
    approve(t, `u${i}`);
  }
  return t;
};

// ---- registration ----------------------------------------------------------------------
{
  const t = newTournament('r1', 'Regional', { season: '2026-27' }, NOW);
  throws('reg: closed until the operator opens it', () => register(t, 'a', { number: 26914, name: 'Robotech' }, NOW));
  setRegistrationOpen(t, true);
  register(t, 'a', { number: 26914, name: 'Robotech' }, NOW);
  check('reg: pending', t.registrations[0].status === 'pending' && t.teams.length === 0);
  throws('reg: the same number from another account is refused', () => register(t, 'b', { number: 26914, name: 'Fake' }, NOW));
  reject(t, 'a', 'Número errado');
  check('reg: rejected with a reason', t.registrations[0].status === 'rejected' && t.registrations[0].reason === 'Número errado');
  register(t, 'a', { number: 26915, name: 'Robotech' }, NOW);
  check('reg: a rejected team can fix and re-apply', t.registrations[0].status === 'pending' && t.registrations[0].number === 26915 && !t.registrations[0].reason);
  approve(t, 'a');
  check('reg: approved ⇒ in the team list', t.teams.length === 1 && t.teams[0].userId === 'a');
  throws('reg: approved team cannot re-apply', () => register(t, 'a', { number: 26915, name: 'x' }, NOW));
  reject(t, 'a', '');
  check('reg: rejecting an approved team removes it', t.teams.length === 0);
  register(t, 'a', { number: 26915, name: 'Robotech' }, NOW);
  approve(t, 'a');
  withdraw(t, 'a');
  check('reg: withdraw removes everything', t.teams.length === 0 && t.registrations.length === 0);
  addTeamDirect(t, 'n1', { number: 1, name: 'Nac' }, NOW);
  check('reg: Robotech adds directly, already approved', t.teams.length === 1 && t.registrations[0].status === 'approved');
  const pub = viewOf(t);
  check('view: public view hides account ids', pub.tournament.teams.every((x) => x.userId === '') && pub.tournament.registrations.length === 0);
}

// ---- schedule shape, many sizes ------------------------------------------------------
{
  for (const n of [4, 5, 6, 7, 8, 9, 10, 13, 16, 24]) {
    for (const m of [1, 3, 5, 6]) {
      const t = make(n, m);
      generateQuals(t, 1234 + n * 7 + m, newCode);
      const tag = `quals n=${n} m=${m}`;
      check(`${tag}: status quals, registration closed`, t.status === 'quals' && !t.registrationOpen);
      check(`${tag}: match count`, t.matches.length === Math.ceil((n * m) / 4), t.matches.length);
      const counted = new Map<number, number>();
      let ok4 = true;
      for (const x of t.matches) {
        const all = [...x.red, ...x.blue];
        if (new Set(all).size !== 4) ok4 = false;
        for (const team of all) if (!x.surrogates.includes(team)) counted.set(team, (counted.get(team) ?? 0) + 1);
      }
      check(`${tag}: 4 distinct teams per match`, ok4);
      check(`${tag}: every team plays exactly m counted matches`, t.teams.every((tm) => counted.get(tm.number) === m));
      const sur = t.matches.reduce((s, x) => s + x.surrogates.length, 0);
      check(`${tag}: surrogate slots fill the last match`, sur === (4 - ((n * m) % 4)) % 4, sur);
    }
  }
}

// ---- referee flow ----------------------------------------------------------------------
{
  const t = make(4, 1);
  generateQuals(t, 3, newCode);
  const m = t.matches[0];
  recordRoomResult(t, m.code.toLowerCase(), room(side(50), side(40)));
  check('referee: a room result waits for confirmation', m.status === 'review');
  check('referee: unconfirmed results do not rank', rankings(t).every((r) => r.played === 0));
  check('referee: a second room result is ignored', recordRoomResult(t, m.code, room(side(1), side(2))) === null);
  confirmResult(t, m.id, { red: { score: 55 } }, 'ref', NOW, newCode);
  check('referee: confirm with a correction', m.status === 'done' && m.result!.red.score === 55 && m.result!.confirmedBy === 'ref');
  check('referee: noFoul never above the score', m.result!.red.noFoul <= m.result!.red.score);
  replayMatch(t, m.id, newCode);
  check('replay: back to scheduled, same room', m.status === 'scheduled' && !m.result && t.status === 'quals');
  confirmResult(t, m.id, { red: { score: 10 }, blue: { score: 20 } }, 'ref', NOW, newCode);
  check('manual: a typed-in result is done and marked manual', m.status === 'done' && m.result!.manual === true);
  throws('manual: needs both scores', () => {
    replayMatch(t, m.id, newCode);
    confirmResult(t, m.id, { red: { score: 10 } }, 'ref', NOW, newCode);
  });
}

// ---- RP, no-show, cards, tiebreakers ---------------------------------------------------
{
  check('rp: win 3 + bonus', matchRp({ ...room(side(50, { bonusRp: 2 }), side(40, { bonusRp: 1 })), cards: [] }, 'red') === 5);
  check('rp: loss 0 + bonus', matchRp({ ...room(side(50, { bonusRp: 2 }), side(40, { bonusRp: 1 })), cards: [] }, 'blue') === 1);
  check('rp: tie 1', matchRp({ ...room(side(40), side(40)), cards: [] }, 'red') === 1);

  const t = make(4, 3);
  generateQuals(t, 11, newCode);
  const [q1, q2, q3] = t.matches;
  const ns = q1.red[0];
  play(t, 'Q1', side(100, { tips: 4, auto: 20, bonusRp: 1 }), side(10), { noShow: [ns] });
  const rk1 = rankings(t);
  const nsRow = rk1.find((r) => r.number === ns)!;
  const partner = rk1.find((r) => r.number === q1.red[1])!;
  check('no-show: 0 RP and 0 tiebreakers, still counted as played', nsRow.rp === 0 && nsRow.played === 1 && nsRow.avgNoFoul === 0 && nsRow.noShows === 1, nsRow);
  check('no-show: the partner keeps the win and the bonus', partner.rp === 4 && partner.avgNoFoul === 100 && partner.avgTips === 4 && partner.avgAuto === 20, partner);

  // two yellows on one team across matches ⇒ red ⇒ DQ in the second
  const y = q2.red[0];
  play(t, 'Q2', side(30), side(20), { cards: [{ team: y, card: 'yellow' }] });
  let row = rankings(t).find((r) => r.number === y)!;
  check('card: a first yellow does nothing but is carried', row.dqs === 0 && row.yellow, row);
  const q3side = q3.red.includes(y) ? 'red' : q3.blue.includes(y) ? 'blue' : null;
  if (q3side) {
    play(t, 'Q3', side(60), side(50), { cards: [{ team: y, card: 'yellow' }] });
    row = rankings(t).find((r) => r.number === y)!;
    check('card: a second yellow is a red ⇒ DQ, 0 in that match', row.dqs === 1, row);
  } else {
    play(t, 'Q3', side(60), side(50), { cards: [{ team: q3.red[0], card: 'red' }] });
    row = rankings(t).find((r) => r.number === q3.red[0])!;
    check('card: a red ⇒ DQ, 0 in that match', row.dqs === 1, row);
  }
  check('quals done ⇒ selection', t.status === 'selection');
  check('cards: yellows clear when quals end', rankings(t).every((r) => !r.yellow));
  const rk = rankings(t);
  check('ranking: sorted by RS, then avg points without fouls', rk.every((r, i) => i === 0 || rk[i - 1].rs > r.rs || (rk[i - 1].rs === r.rs && rk[i - 1].avgNoFoul >= r.avgNoFoul)), rk);
}

// ---- tiebreak order: RS, noFoul, tips, auto ---------------------------------------------
{
  const t = make(4, 1);
  generateQuals(t, 21, newCode);
  play(t, 'Q1', side(50, { noFoul: 40, tips: 2, auto: 10 }), side(50, { noFoul: 40, tips: 2, auto: 15 }));
  const rk = rankings(t);
  check('tiebreak: equal RS + points + tips ⇒ higher AUTO first', rk[0].avgAuto === 15 && rk[1].avgAuto === 15, rk);
}

// ---- playoffs: a DQ alliance loses; ties replay ----------------------------------------
{
  const t = make(4, 1, 2, 1);
  generateQuals(t, 5, newCode);
  for (const m of t.matches) play(t, m.id, side(10), side(20));
  setAlliances(t, [[1000, 1001], [1002, 1003]], newCode);
  play(t, 'F-1', side(30), side(30));
  check('playoffs: a tie opens another match', t.matches.some((m) => m.id === 'F-2' && m.status === 'scheduled'));
  play(t, 'F-2', side(90), side(10), { cards: [{ team: 1000, card: 'red' }] });
  const f2 = t.matches.find((m) => m.id === 'F-2')!;
  check('playoffs: a red card loses the match for the whole alliance', winnerOf(t, f2) === 'blue');
  check('playoffs: event done, alliance 2 champion', t.status === 'done' && podium(t)?.champion.join() === '1002,1003', podium(t));
}

// ---- surrogates do not count -------------------------------------------------------------
{
  const t = make(5, 1, 2, 1);
  generateQuals(t, 77, newCode);
  for (const m of t.matches) play(t, m.id, side(10), side(0));
  check('surrogate: every team counted once', rankings(t).every((r) => r.played === 1));
}

console.log(`otcsmoke: ${checks - failures}/${checks} passed`);
if (failures) process.exit(1);
