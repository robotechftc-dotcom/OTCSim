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
  allianceCountFor,
  currentCaptain,
  invitable,
  selAbsent,
  selInvite,
  selRespond,
  selUndo,
  setRegistrationOpen,
  startSelection,
  viewOf,
  winnerOf,
  withdraw,
  finalStandings,
  nacionalSlots,
  nacionalViewOf,
  regionalQualifiers,
  summaryOf,
  syncFinal,
  type OtcResult,
  type OtcSideResult,
  type OtcTournament,
} from '../src/net/otcTournament';
import { cleanAnnouncement, cleanUf, operatorPanel, panelCounts, panelReport, toCsv, weeklyRegistrations } from '../src/net/otcPanel';
import { noticeView } from '../src/notices';
import { cleanUfList, inMyState, operatorStateRefusal, stateLabel, teamStateRefusal, tournamentState } from '../src/net/otcStates';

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
const make = (n: number, mpt: number): OtcTournament => {
  const t = newTournament('t1', 'Regional Teste', { matchesPerTeam: mpt }, NOW);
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

// ---- Table 13-2 -------------------------------------------------------------------------
{
  const cases: [number, number][] = [[4, 2], [10, 2], [11, 4], [20, 4], [21, 6], [40, 6], [41, 8], [64, 8]];
  for (const [teams, want] of cases) check(`13-2: ${teams} teams ⇒ ${want} alliances`, allianceCountFor(teams) === want);
}

/** an event of `n` teams with all quals confirmed (red always wins: a deterministic ranking) */
const toSelection = (n: number): OtcTournament => {
  const t = make(n, 1);
  generateQuals(t, 9, newCode);
  for (const m of t.matches) play(t, m.id, side(100), side(10));
  return t;
};

// ---- live alliance selection -------------------------------------------------------------
{
  const t = toSelection(12);
  check('selection: quals done ⇒ selection', t.status === 'selection');
  throws('selection: nothing before it starts', () => selInvite(t, 1000, ''));
  startSelection(t);
  const s = t.selection!;
  check('selection: 12 teams ⇒ 4 alliances', s.count === 4 && t.playoffAlliances === 4);
  const [r1, r2, r3, r4, r5, r6] = s.order;
  check('selection: the top seed captains first', currentCaptain(s) === r1);
  throws('selection: a captain cannot invite itself', () => selInvite(t, r1, ''));
  // A1 invites the 2nd seed (a would-be captain): everyone below moves up
  selInvite(t, r2, '');
  throws('selection: one invitation at a time', () => selInvite(t, r3, ''));
  selRespond(t, true, '', newCode);
  check('selection: A1 = 1st + 2nd', s.formed[0].join() === [r1, r2].join());
  check('selection: the 3rd seed is now the A2 captain', currentCaptain(s) === r3);
  // A2 invites r4, who declines; r4 can no longer be picked but may captain later
  selInvite(t, r4, '');
  selRespond(t, false, '', newCode);
  check('selection: a decline leaves the captain to invite again', currentCaptain(s) === r3 && s.invite === null);
  throws('selection: a team that declined cannot be picked', () => selInvite(t, r4, ''));
  // undo the decline
  selUndo(t);
  check('undo: the invitation is back', s.invite?.team === r4 && !s.declined.includes(r4));
  selRespond(t, false, 'operadora', newCode);
  selInvite(t, r5, '');
  selRespond(t, true, '', newCode);
  check('selection: A2 = 3rd + 5th', s.formed[1].join() === [r3, r5].join());
  check('selection: the team that declined captains A3', currentCaptain(s) === r4);
  // the A3 captain is gone: marked absent (T701) ⇒ the next team captains
  selAbsent(t, r4, newCode);
  check('absent: out, the next best team captains', currentCaptain(s) === r6 && !invitable(s).includes(r4));
  selInvite(t, s.order[7], '');
  selRespond(t, true, '', newCode);
  const cap4 = currentCaptain(s)!;
  selInvite(t, invitable(s)[0], '');
  selRespond(t, true, '', newCode);
  check('selection: 4 alliances ⇒ playoffs open', t.status === 'playoffs' && s.done && t.alliances.length === 4, s.formed);
  check('selection: A4 captained by the best team left', t.alliances[3][0] === cap4);
  const m1 = t.matches.find((m) => m.id === 'M1')!;
  const m2 = t.matches.find((m) => m.id === 'M2')!;
  check('bracket 4: M1 = A1 (red) v A4', m1.red.join() === t.alliances[0].join() && m1.blue.join() === t.alliances[3].join() && m1.seeds!.join() === '1,4');
  check('bracket 4: M2 = A2 v A3', m2.seeds!.join() === '2,3');
  check('bracket 4: only round 1 is open', t.matches.filter((m) => m.stage === 'playoff').length === 2);
}

// ---- incomplete alliances when nobody is left ----------------------------------------------
{
  const t = toSelection(4);
  startSelection(t);
  const s = t.selection!;
  const [a, b, c, d] = s.order;
  selInvite(t, c, '');
  selRespond(t, false, '', newCode);
  selInvite(t, d, '');
  selRespond(t, false, '', newCode);
  selInvite(t, b, '');
  selRespond(t, false, '', newCode);
  check('incomplete: a captain with nobody to invite goes alone', s.formed[0]?.join() === String(a), s.formed);
  check('incomplete: the next captain is the 2nd seed, and nobody is invitable', t.status === 'playoffs' && t.alliances.length === 2, t.alliances);
}

/** play every open playoff match, choosing the winner by seed with `pick(red, blue)` */
const runBracket = (t: OtcTournament, pick: (r: number, b: number) => 'red' | 'blue' | 'tie', limit = 40): number => {
  let played = 0;
  for (let i = 0; i < limit && t.status === 'playoffs'; i++) {
    const open = t.matches.filter((m) => m.stage === 'playoff' && m.status === 'scheduled');
    if (!open.length) break;
    for (const m of open) {
      const w = pick(m.seeds![0], m.seeds![1]);
      play(t, m.id, side(w === 'red' ? 50 : w === 'tie' ? 30 : 10), side(w === 'blue' ? 50 : w === 'tie' ? 30 : 10));
      played++;
    }
  }
  return played;
};

const withAlliances = (k: number): OtcTournament => {
  const t = toSelection(k === 2 ? 4 : k === 4 ? 12 : k === 6 ? 24 : 48);
  startSelection(t);
  while (t.status === 'selection') {
    const s = t.selection!;
    selInvite(t, invitable(s)[invitable(s).length - 1], '');
    selRespond(t, true, '', newCode);
  }
  return t;
};

// ---- 4 alliances: the upper winner takes the final ⇒ no second final ----------------------
{
  const t = withAlliances(4);
  const n = runBracket(t, (r, b) => (r < b ? 'red' : 'blue')); // better seed always wins
  check('4: better seeds win ⇒ 6 matches, no M7', n === 6 && !t.matches.some((m) => m.slot === 7), n);
  const p = podium(t)!;
  check('4: A1 champion, A2 finalist', t.status === 'done' && p.seeds.join() === '1,2', p);
  const m5 = t.matches.find((m) => m.id === 'M5')!;
  check('4: M5 = L4 (red) v W3', m5.seeds!.join() === '2,3', m5.seeds);
}
// ---- 4 alliances: the lower winner takes M6 ⇒ M7 decides ---------------------------------
{
  const t = withAlliances(4);
  // A1 wins the upper bracket; then loses M6 to the lower winner; then wins M7
  let finals = 0;
  runBracket(t, (r, b) => {
    if (r === 1 || b === 1) {
      const m6done = t.matches.some((m) => m.slot === 6 && m.status === 'done');
      if (!m6done && t.matches.some((m) => m.slot === 6 && m.status === 'scheduled')) {
        finals++;
        return r === 1 ? 'blue' : 'red';
      }
      return r === 1 ? 'red' : 'blue';
    }
    return r < b ? 'red' : 'blue';
  });
  check('4: lower winner takes M6 ⇒ M7 played', t.matches.some((m) => m.id === 'M7' && m.status === 'done') && finals === 1);
  check('4: M7 winner is champion (A1)', podium(t)?.seeds[0] === 1, podium(t));
}
// ---- a tie replays the same bracket match ------------------------------------------------
{
  const t = withAlliances(4);
  let tied = false;
  runBracket(t, (r, b) => {
    if (!tied && r === 1) {
      tied = true;
      return 'tie';
    }
    return r < b ? 'red' : 'blue';
  });
  check('tie: M1 replayed as M1-R2', t.matches.some((m) => m.id === 'M1-R2'), t.matches.map((m) => m.id));
  check('tie: the bracket still finishes', t.status === 'done');
}
// ---- red card in playoffs loses the match for the alliance --------------------------------
{
  const t = withAlliances(4);
  const m1 = t.matches.find((m) => m.id === 'M1')!;
  play(t, 'M1', side(90), side(10), { cards: [{ team: m1.red[0], card: 'red' }] });
  check('card: A1 out-scores A4 but is disqualified ⇒ A4 wins M1', winnerOf(t, m1) === 'blue');
  check('card: A1 drops to the lower bracket (M3)', t.matches.some((m) => m.slot === 3) || !t.matches.some((m) => m.slot === 4));
}
// ---- 6 and 8 alliances, many random brackets: shape invariants ---------------------------
{
  for (const k of [6, 8]) {
    for (let seed = 1; seed <= 25; seed++) {
      const t = withAlliances(k);
      let x = seed * 7919;
      const rnd = (): number => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
      runBracket(t, () => (rnd() < 0.5 ? 'red' : 'blue'), 80);
      const tag = `${k} alliances #${seed}`;
      check(`${tag}: finishes`, t.status === 'done');
      const played = t.matches.filter((m) => m.stage === 'playoff' && m.status === 'done');
      check(`${tag}: ${2 * k - 2} or ${2 * k - 1} matches`, played.length === 2 * k - 2 || played.length === 2 * k - 1, played.length);
      const losses = new Map<number, number>();
      for (const m of played) {
        const w = winnerOf(t, m);
        const loser = w === 'red' ? m.seeds![1] : m.seeds![0];
        losses.set(loser, (losses.get(loser) ?? 0) + 1);
      }
      const p = podium(t)!;
      check(`${tag}: everyone but the champion has 2 losses`, [...Array(k).keys()].map((i) => i + 1).filter((a) => a !== p.seeds[0]).every((a) => losses.get(a) === 2), [...losses]);
      check(`${tag}: the champion lost at most once`, (losses.get(p.seeds[0]) ?? 0) <= 1);
      check(`${tag}: no alliance plays itself`, played.every((m) => m.seeds![0] !== m.seeds![1]));
    }
  }
}
// ---- 2 alliances: first to 2 wins --------------------------------------------------------
{
  const t = withAlliances(2);
  let i = 0;
  runBracket(t, () => (i++ === 0 ? 'blue' : 'red'));
  check('2: three finals, A1 wins 2-1', t.status === 'done' && podium(t)?.seeds.join() === '1,2' && t.matches.filter((m) => m.stage === 'playoff').length === 3);
  const u = withAlliances(2);
  runBracket(u, () => 'red');
  check('2: 2-0 needs only two finals', u.status === 'done' && u.matches.filter((m) => m.stage === 'playoff').length === 2);
}

// ---- surrogates do not count -------------------------------------------------------------
{
  const t = make(5, 1);
  generateQuals(t, 77, newCode);
  for (const m of t.matches) play(t, m.id, side(10), side(0));
  check('surrogate: every team counted once', rankings(t).every((r) => r.played === 1));
}


// ---- official tournaments: type, final classification, the Nacional's 10% -----------------
{
  const old = newTournament('o0', 'Antigo', {}, NOW);
  check('official: a regional is a friendly by default', old.official === false && summaryOf(old).official === false);
  const legacy = { ...old } as OtcTournament;
  delete legacy.official;
  check('official: a document without the field reads as a friendly', summaryOf(legacy).official === false);
  check('official: an official regional on request', newTournament('o1', 'Oficial', { official: true }, NOW).official === true);
  check('official: the Nacional is always official', newTournament('o2', 'Nacional', { kind: 'nacional' }, NOW).official === true);

  // 10%, rounded UP, at least one, at most four
  const slots = [0, 1, 4, 9, 10, 11, 20, 21, 30, 31, 40, 41, 64, 500].map(nacionalSlots);
  check('nacional: 10% rounded up, min 1, max 4', slots.join() === '0,1,1,1,1,2,2,3,3,4,4,4,4,4', slots);

  // a 12-team official regional played to the end
  const t = withAlliances(4); // 12 teams
  t.official = true;
  runBracket(t, (r, b) => (r < b ? 'red' : 'blue'));
  const st = finalStandings(t)!;
  const p = podium(t)!;
  check('final: champion alliance first, then the finalist', st.slice(0, 4).map((x) => x.number).join() === [...p.champion, ...p.finalist].join(), st.slice(0, 4));
  check('final: every team once', st.length === 12 && new Set(st.map((x) => x.number)).size === 12);
  syncFinal(t, NOW);
  check('final: written when an official tournament ends', t.final?.standings.length === 12 && t.final.at === NOW);
  syncFinal(t, '2099-01-01T00:00:00.000Z');
  check('final: unchanged standings keep their date', t.final?.at === NOW);
  const q = regionalQualifiers(t);
  check('nacional: 12 teams ⇒ 2 qualify, the champions', q.length === 2 && q.map((x) => x.number).join() === p.champion.join(), q);
  check('view: the public final carries no account ids', viewOf(t).tournament.final!.standings.every((x) => x.userId === ''));
  check('summary: the final carries no account ids', !JSON.stringify(summaryOf(t).final).includes('"userId"'));

  // a friendly that ends has no final classification and sends nobody
  const f = withAlliances(2);
  runBracket(f, () => 'red');
  syncFinal(f, NOW);
  check('friendly: no final classification, no qualifiers', !f.final && regionalQualifiers(f).length === 0);

  // reopened by a replay ⇒ the final goes away
  const last = t.matches.filter((m) => m.stage === 'playoff' && m.status === 'done').at(-1)!;
  replayMatch(t, last.id, newCode);
  syncFinal(t, NOW);
  check('final: a replay that reopens the event removes it', t.status === 'playoffs' && !t.final);
  runBracket(t, (r, b) => (r < b ? 'red' : 'blue'));
  syncFinal(t, NOW);

  // the season view hides the list until the reveal, unless the caller may see it
  const before = nacionalViewOf(t.season, [t, f], '2027-02-01T00:00:00.000Z', Date.parse(NOW), false);
  check('nacional: hidden before the reveal', before.qualifiers === null && !before.revealed);
  check('nacional: counts the official regional only', before.regionals.length === 1 && before.regionals[0].slots === 2);
  const noDate = nacionalViewOf(t.season, [t], null, Date.parse(NOW), false);
  check('nacional: hidden while no date is set', noDate.qualifiers === null && !noDate.revealed);
  const admin = nacionalViewOf(t.season, [t], '2027-02-01T00:00:00.000Z', Date.parse(NOW), true);
  check('nacional: Robotech sees it before the reveal', admin.qualifiers?.length === 2);
  const after = nacionalViewOf(t.season, [t], '2027-01-01T00:00:00.000Z', Date.parse(NOW), false);
  check('nacional: visible after the reveal', after.revealed && after.qualifiers?.length === 2);
  check('nacional: another season sees nothing', nacionalViewOf('2027-28', [t], null, Date.parse(NOW), true).regionals.length === 0);
}

// ---- the state operator's panel ---------------------------------------------------------
{
  check('panel: UF cleaned', cleanUf(' se ') === 'SE' && cleanUf('XX') === null && cleanUf('') === null);
  check('panel: announcement trimmed and capped', cleanAnnouncement('  oi\u0007\n  ') === 'oi' && cleanAnnouncement('x'.repeat(900)).length === 500);

  // two tournaments: team 1000 plays both under two names, one rejected application, one pending
  const a = make(4, 1);
  generateQuals(a, 7, newCode);
  for (const m of a.matches) play(a, m.id, side(50), side(20));
  a.matches[0].result!.players = [
    { side: 'red', name: 'ana' },
    { side: 'blue', name: 'bia' },
  ];
  const b = newTournament('t2', 'Regional Dois', {}, '2027-01-11T00:00:00.000Z');
  setRegistrationOpen(b, true);
  register(b, 'u0', { number: 1000, name: 'Time Zero Novo' }, '2027-01-11T00:00:00.000Z');
  approve(b, 'u0');
  register(b, 'x', { number: 77, name: 'Recusada' }, NOW);
  reject(b, 'x', 'Número errado');
  register(b, 'y', { number: 78, name: 'Pendente' }, '2027-01-12T00:00:00.000Z');

  const p = operatorPanel([a, b]);
  check('panel: one row per tournament', p.tournaments.length === 2 && p.tournaments[1].pending === 1 && p.tournaments[0].matchesDone === a.matches.length);
  check('panel: teams merge across tournaments by number', p.teams.length === 4 && p.teams.find((x) => x.number === 1000)!.entries.length === 2);
  check('panel: a team is named by its latest entry', p.teams.find((x) => x.number === 1000)!.name === 'Time Zero Novo');
  check('panel: only approved places are teams', !p.teams.some((x) => x.number === 77 || x.number === 78));
  const t0 = p.teams.find((x) => x.number === 1000)!;
  check('panel: record and best rank carry over', t0.played === 1 && t0.best !== null && t0.entries[1].rank === null);
  check('panel: registrations newest first', p.registrations[0].number === 78 && p.registrations.every((r, i, xs) => i === 0 || xs[i - 1].at >= r.at));
  check('panel: open only before the schedule', p.registrations.filter((r) => r.tournamentId === 't1').every((r) => !r.open));
  check('panel: results from the ranking once a match counted', p.results.length === 1 && !p.results[0].final && p.results[0].rows.length === 4);
  check('panel: competitors are the drivers who played', p.competitors === 2);
  const c = panelCounts(p);
  check('panel: counts (distinct live teams, approved, pending)', c.teams === 5 && c.approved === 5 && c.pending === 1, c);

  const now = Date.parse('2027-01-12T12:00:00.000Z');
  const wk = weeklyRegistrations(p.registrations, now);
  check('panel: weekly chart, 8 weeks, oldest first', wk.length === 8 && wk[0].start < wk[7].start);
  check('panel: every application lands in a week', wk.reduce((n, w) => n + w.count, 0) === p.registrations.length && wk[7].count === p.registrations.length);
  check('panel: older than the window is left out', weeklyRegistrations([{ at: '2026-01-01T00:00:00.000Z' }], now).every((w) => w.count === 0));

  check('report: semicolon CSV, quoted when needed', toCsv([['a;b', 'c"d', 1]]) === '"a;b";"c""d";1\r\n');
  check('report: a formula is neutralised', toCsv([['=HYPERLINK(1)']]).startsWith("'="));
  const teamsCsv = panelReport(p, 'equipes').trim().split('\r\n');
  check('report: equipes has a header and one row per team', teamsCsv.length === 5 && teamsCsv[0].startsWith('Número;Equipe'));
  check('report: inscrições carries the reason', panelReport(p, 'inscricoes').includes('Recusada;Número errado'));

  const nv = noticeView({ kind: 'otc.announce', game: null, data: { tournament: 'Regional Dois', from: '@op' } });
  check('notice: an announcement is worded', nv?.title === 'Comunicado: Regional Dois' && nv.meta === 'Torneio OTC · @op');
}

// ---- regionals by state (0908, src/net/otcStates.ts) ----
{
  check('states: a list is validated, deduped, in BR_STATES order', JSON.stringify(cleanUfList(['se', 'AL', 'SE'])) === '["AL","SE"]');
  check('states: one bad UF refuses the whole list', cleanUfList(['SE', 'XX']) === null);
  check('states: a non-array is the empty list', JSON.stringify(cleanUfList(undefined)) === '[]');
  check('states: label', stateLabel('SE') === 'Sergipe (SE)' && stateLabel(null) === null);
  const reg = { kind: 'regional' as const, state: 'SE' };
  const legacy = { kind: 'regional' as const };
  const nac = { kind: 'nacional' as const, state: 'SE' };
  check('states: a regional is restricted to its UF', tournamentState(reg) === 'SE');
  check('states: a legacy regional (no state) is open', tournamentState(legacy) === null && teamStateRefusal(legacy, null, 'self') === null);
  check('states: the Nacional is open whatever its document says', tournamentState(nac) === null && teamStateRefusal(nac, 'AL', 'self') === null);
  check('states: same state enters', teamStateRefusal(reg, 'se', 'self') === null);
  const other = teamStateRefusal(reg, 'AL', 'self');
  check('states: another state is refused, naming both', !!other && other.includes('Sergipe (SE)') && other.includes('Alagoas (AL)'), other);
  const none = teamStateRefusal(reg, null, 'self');
  check('states: no account state is refused, asking to choose it', !!none && none.includes('Escolha o estado'), none);
  const staff = teamStateRefusal(reg, 'AL', { number: 42, name: 'Abelhas' });
  check('states: staff wording names the team', !!staff && staff.startsWith('A equipe 42 (Abelhas) é de Alagoas'), staff);
  check('states: an operator without states is not restricted', operatorStateRefusal(reg, { name: '@op', states: [] }) === null);
  check('states: an operator of the state passes', operatorStateRefusal(reg, { name: '@op', states: ['AL', 'SE'] }) === null);
  const opRef = operatorStateRefusal(reg, { name: '@op', states: ['AL'] });
  check('states: an operator of another state is refused', !!opRef && opRef.startsWith('@op opera Alagoas'), opRef);
  check('states: operators are free on the Nacional', operatorStateRefusal(nac, { name: '@op', states: ['AL'] }) === null);
  check('states: "Meu estado" keeps mine, open regionals and the Nacional', inMyState(reg, 'SE') && inMyState(legacy, 'SE') && inMyState(nac, 'AL') && !inMyState(reg, 'AL'));
  check('states: with no account state the filter keeps everything', inMyState(reg, null));
  const t = newTournament('st1', 'Regional', { kind: 'regional' }, '2026-12-20T00:00:00.000Z');
  check('states: a new document has no state until the server sets one', t.state === undefined);
  t.state = 'SE';
  check('states: the summary carries a regional\'s state', summaryOf(t).state === 'SE');
  const n = newTournament('st2', 'Nacional', { kind: 'nacional' }, '2026-12-20T00:00:00.000Z');
  n.state = 'SE';
  check('states: the summary never gives the Nacional one', summaryOf(n).state === null);
}

console.log(`otcsmoke: ${checks - failures}/${checks} passed`);
if (failures) process.exit(1);
