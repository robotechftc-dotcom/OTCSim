/**
 * OTC (Online Tech Challenge) — TOURNAMENT LOGIC. Pure, DOM-free, no clock, no I/O.
 *
 * Shared by the game server (which owns and persists a tournament as ONE JSON document per
 * event, `server/otc.ts`) and the client (which only reads it). Everything that changes a
 * tournament is a function here taking the document and returning nothing but mutating it,
 * so the server can run it inside one row-locked transaction and `scripts/otcsmoke.ts` can
 * drive it with no database at all.
 *
 * The format follows the FTC event shape the OTC uses (docs/otc.md):
 *  - QUALIFICATIONS: 2v2 matches, alliances drawn at random, every team plays the same number
 *    of matches; teams that fill an incomplete last round play as SURROGATES (the result does
 *    not count for them, as in FTC).
 *  - RANKING (BIOBUZZ manual, Table 10-2/10-3): WIN 3 RP, TIE 1, plus SWARM, POLLINATOR 1 and
 *    POLLINATOR 2. Ranking score = average RP; ties broken by average alliance score, then
 *    highest score, then team number.
 *  - ALLIANCE SELECTION: the organizer enters the alliances (captain + pick) after quals.
 *  - PLAYOFFS: 2 alliances (final only) or 4 (semifinals 1v4 and 2v3, then the final),
 *    best of 1 or best of 3. A tie does not count as a win: another match is scheduled.
 *  - The winner of the final is the CHAMPION alliance, the loser the FINALIST — the two that
 *    go to the OTC national.
 */

export type OtcStatus = 'setup' | 'quals' | 'selection' | 'playoffs' | 'done';
export type OtcStage = 'qual' | 'sf1' | 'sf2' | 'final';
export type OtcMatchStatus = 'scheduled' | 'review' | 'done';
export type OtcSide = 'red' | 'blue';

export interface OtcTeam {
  number: number;
  name: string;
}

export interface OtcSideResult {
  score: number;
  /** BONUS ranking points earned (SWARM + POLLINATOR 1 + POLLINATOR 2), 0..3 */
  bonusRp: number;
}

export interface OtcResult {
  red: OtcSideResult;
  blue: OtcSideResult;
  /** who was actually in the room when it ended (display names), for the organizer's check */
  players?: { side: OtcSide; name: string }[];
  /** a bot was seated at some point */
  bots?: boolean;
  /** typed in by the organizer instead of coming from the simulator */
  manual?: boolean;
  /** why it needs review, in words (empty when it went straight to done) */
  flags?: string[];
  /** ISO time it was recorded */
  at: string;
}

export interface OtcMatch {
  /** stable id: Q1, Q2 … / SF1-1, SF1-2 … / F-1 … */
  id: string;
  stage: OtcStage;
  /** order within its stage (quals) or series (playoffs), from 1 */
  number: number;
  red: number[];
  blue: number[];
  /** teams in this match whose result does not count for them */
  surrogates: number[];
  /** the room code the four drivers join */
  code: string;
  status: OtcMatchStatus;
  result?: OtcResult;
}

export interface OtcTournament {
  v: 1;
  id: string;
  name: string;
  status: OtcStatus;
  matchesPerTeam: number;
  playoffAlliances: 2 | 4;
  bestOf: 1 | 3;
  teams: OtcTeam[];
  matches: OtcMatch[];
  /** seed order; each alliance is [captain, pick] */
  alliances: number[][];
  createdAt: string;
}

export interface OtcRankRow {
  rank: number;
  number: number;
  name: string;
  played: number;
  wins: number;
  losses: number;
  ties: number;
  rp: number;
  /** ranking score = average RP */
  rs: number;
  avgScore: number;
  maxScore: number;
}

export class OtcError extends Error {}

const fail = (msg: string): never => {
  throw new OtcError(msg);
};

export const OTC_MAX_TEAMS = 64;
export const OTC_MAX_MATCHES_PER_TEAM = 12;
export const OTC_NAME_MAX = 40;

/** a small seeded PRNG (mulberry32); the schedule is reproducible from its seed */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rand: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const cleanName = (s: unknown): string =>
  String(s ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, OTC_NAME_MAX);

// ---------------------------------------------------------------------------------------
// creation + teams
// ---------------------------------------------------------------------------------------

export function newTournament(
  id: string,
  name: string,
  opts: { matchesPerTeam?: number; playoffAlliances?: number; bestOf?: number },
  nowIso: string,
): OtcTournament {
  const n = cleanName(name);
  if (!n) fail('Dê um nome ao torneio.');
  const t: OtcTournament = {
    v: 1,
    id,
    name: n,
    status: 'setup',
    matchesPerTeam: 5,
    playoffAlliances: 4,
    bestOf: 1,
    teams: [],
    matches: [],
    alliances: [],
    createdAt: nowIso,
  };
  setOptions(t, opts);
  return t;
}

export function setOptions(
  t: OtcTournament,
  opts: { name?: string; matchesPerTeam?: number; playoffAlliances?: number; bestOf?: number },
): void {
  if (opts.name !== undefined) {
    const n = cleanName(opts.name);
    if (!n) fail('Dê um nome ao torneio.');
    t.name = n;
  }
  const touchesFormat =
    opts.matchesPerTeam !== undefined || opts.playoffAlliances !== undefined || opts.bestOf !== undefined;
  if (touchesFormat && t.status !== 'setup' && t.status !== 'quals' && t.status !== 'selection') {
    fail('O formato não pode mudar depois que as eliminatórias começaram.');
  }
  if (opts.matchesPerTeam !== undefined) {
    if (t.status !== 'setup') fail('O número de partidas só muda antes de gerar a tabela.');
    const m = Math.trunc(Number(opts.matchesPerTeam));
    if (!(m >= 1 && m <= OTC_MAX_MATCHES_PER_TEAM)) fail(`Partidas por equipe: de 1 a ${OTC_MAX_MATCHES_PER_TEAM}.`);
    t.matchesPerTeam = m;
  }
  if (opts.playoffAlliances !== undefined) {
    const p = Number(opts.playoffAlliances);
    if (p !== 2 && p !== 4) fail('Alianças nas eliminatórias: 2 ou 4.');
    t.playoffAlliances = p as 2 | 4;
  }
  if (opts.bestOf !== undefined) {
    const b = Number(opts.bestOf);
    if (b !== 1 && b !== 3) fail('Séries: melhor de 1 ou melhor de 3.');
    t.bestOf = b as 1 | 3;
  }
}

export function addTeams(t: OtcTournament, teams: { number: unknown; name: unknown }[]): void {
  if (t.status !== 'setup') fail('Equipes só podem ser adicionadas antes de gerar a tabela.');
  for (const raw of teams) {
    const number = Math.trunc(Number(raw.number));
    if (!(number >= 1 && number <= 999999)) fail(`Número de equipe inválido: ${String(raw.number)}`);
    const name = cleanName(raw.name) || `Equipe ${number}`;
    const existing = t.teams.find((x) => x.number === number);
    if (existing) existing.name = name;
    else t.teams.push({ number, name });
  }
  if (t.teams.length > OTC_MAX_TEAMS) fail(`No máximo ${OTC_MAX_TEAMS} equipes por torneio.`);
  t.teams.sort((a, b) => a.number - b.number);
}

export function removeTeam(t: OtcTournament, number: number): void {
  if (t.status !== 'setup') fail('Equipes só podem ser removidas antes de gerar a tabela.');
  t.teams = t.teams.filter((x) => x.number !== number);
}

// ---------------------------------------------------------------------------------------
// qualification schedule
// ---------------------------------------------------------------------------------------

/** cost of a candidate schedule: repeated partners/opponents and back-to-back matches */
function scheduleCost(groups: number[][]): number {
  let cost = 0;
  const partner = new Map<string, number>();
  const opp = new Map<string, number>();
  const key = (a: number, b: number): string => (a < b ? `${a}-${b}` : `${b}-${a}`);
  let prev = new Set<number>();
  for (const g of groups) {
    const [r1, r2, b1, b2] = g;
    for (const [a, b] of [
      [r1, r2],
      [b1, b2],
    ]) {
      const k = key(a, b);
      const n = (partner.get(k) ?? 0) + 1;
      partner.set(k, n);
      if (n > 1) cost += 10;
    }
    for (const a of [r1, r2]) {
      for (const b of [b1, b2]) {
        const k = key(a, b);
        const n = (opp.get(k) ?? 0) + 1;
        opp.set(k, n);
        if (n > 1) cost += 3;
      }
    }
    for (const x of g) if (prev.has(x)) cost += 1;
    prev = new Set(g);
  }
  return cost;
}

/**
 * Build one candidate: M shuffled rounds of every team, padded to a multiple of 4 with
 * surrogate appearances, cut into groups of 4 with no team twice in a group. Returns null if
 * the cut could not be repaired (the caller just tries another seed).
 */
function candidate(
  teams: number[],
  m: number,
  rand: () => number,
): { groups: number[][]; surrogate: boolean[][] } | null {
  const seq: { team: number; sur: boolean }[] = [];
  for (let r = 0; r < m; r++) for (const x of shuffle(teams, rand)) seq.push({ team: x, sur: false });
  const pad = (4 - (seq.length % 4)) % 4;
  if (pad) {
    const lastGroupStart = seq.length - (seq.length % 4);
    const inLast = new Set(seq.slice(lastGroupStart).map((s) => s.team));
    const pool = shuffle(
      teams.filter((x) => !inLast.has(x)),
      rand,
    );
    if (pool.length < pad) return null;
    for (let i = 0; i < pad; i++) seq.push({ team: pool[i], sur: true });
  }
  const groups: { team: number; sur: boolean }[][] = [];
  for (let i = 0; i < seq.length; i += 4) groups.push(seq.slice(i, i + 4));
  // repair duplicates inside a group by swapping with a later group
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    for (let i = 0; i < 4; i++) {
      const dup = g.findIndex((s, j) => j !== i && s.team === g[i].team);
      if (dup < 0) continue;
      let fixed = false;
      for (let gj = 0; gj < groups.length && !fixed; gj++) {
        if (gj === gi) continue;
        const h = groups[gj];
        for (let k = 0; k < 4 && !fixed; k++) {
          const cand = h[k];
          if (g.some((s) => s.team === cand.team)) continue;
          if (h.some((s, idx) => idx !== k && s.team === g[i].team)) continue;
          [g[i], h[k]] = [h[k], g[i]];
          fixed = true;
        }
      }
      if (!fixed) return null;
    }
  }
  return { groups: groups.map((g) => g.map((s) => s.team)), surrogate: groups.map((g) => g.map((s) => s.sur)) };
}

/**
 * Draw the qualification matches. `newCode` mints a room code (the server's generator, which
 * also guarantees it is unused); `seed` makes the draw reproducible. Tries many candidates and
 * keeps the one with the fewest repeated partners/opponents and back-to-back matches.
 */
export function generateQuals(t: OtcTournament, seed: number, newCode: () => string): void {
  if (t.status !== 'setup') fail('A tabela já foi gerada.');
  if (t.teams.length < 4) fail('São precisas pelo menos 4 equipes.');
  const numbers = t.teams.map((x) => x.number);
  const rand = rng(seed);
  let best: { groups: number[][]; surrogate: boolean[][] } | null = null;
  let bestCost = Infinity;
  for (let attempt = 0; attempt < 400; attempt++) {
    const c = candidate(numbers, t.matchesPerTeam, rand);
    if (!c) continue;
    const cost = scheduleCost(c.groups);
    if (cost < bestCost) {
      best = c;
      bestCost = cost;
      if (cost === 0) break;
    }
  }
  if (!best) fail('Não consegui sortear a tabela; tente de novo.');
  const b = best as { groups: number[][]; surrogate: boolean[][] };
  t.matches = b.groups.map((g, i) => ({
    id: `Q${i + 1}`,
    stage: 'qual' as const,
    number: i + 1,
    red: [g[0], g[1]],
    blue: [g[2], g[3]],
    surrogates: g.filter((_, k) => b.surrogate[i][k]),
    code: newCode(),
    status: 'scheduled' as const,
  }));
  t.status = 'quals';
}

// ---------------------------------------------------------------------------------------
// results + ranking
// ---------------------------------------------------------------------------------------

export function winnerOf(r: OtcResult): OtcSide | 'tie' {
  if (r.red.score > r.blue.score) return 'red';
  if (r.blue.score > r.red.score) return 'blue';
  return 'tie';
}

/** the RP one alliance earned in a match: WIN 3, TIE 1, plus its bonus RPs */
export function matchRp(r: OtcResult, side: OtcSide): number {
  const w = winnerOf(r);
  const base = w === side ? 3 : w === 'tie' ? 1 : 0;
  return base + Math.max(0, Math.min(3, r[side].bonusRp));
}

export function rankings(t: OtcTournament): OtcRankRow[] {
  const rows = new Map<number, OtcRankRow & { scoreSum: number }>();
  for (const team of t.teams) {
    rows.set(team.number, {
      rank: 0,
      number: team.number,
      name: team.name,
      played: 0,
      wins: 0,
      losses: 0,
      ties: 0,
      rp: 0,
      rs: 0,
      avgScore: 0,
      maxScore: 0,
      scoreSum: 0,
    });
  }
  for (const m of t.matches) {
    if (m.stage !== 'qual' || m.status !== 'done' || !m.result) continue;
    const w = winnerOf(m.result);
    for (const side of ['red', 'blue'] as const) {
      for (const n of m[side]) {
        if (m.surrogates.includes(n)) continue;
        const row = rows.get(n);
        if (!row) continue;
        const sc = m.result[side].score;
        row.played++;
        row.rp += matchRp(m.result, side);
        row.scoreSum += sc;
        row.maxScore = Math.max(row.maxScore, sc);
        if (w === 'tie') row.ties++;
        else if (w === side) row.wins++;
        else row.losses++;
      }
    }
  }
  const list = [...rows.values()].map((r) => ({
    ...r,
    rs: r.played ? r.rp / r.played : 0,
    avgScore: r.played ? r.scoreSum / r.played : 0,
  }));
  list.sort(
    (a, b) => b.rs - a.rs || b.avgScore - a.avgScore || b.maxScore - a.maxScore || a.number - b.number,
  );
  return list.map(({ scoreSum: _s, ...r }, i) => ({ ...r, rank: i + 1 }));
}

export function findByCode(t: OtcTournament, code: string): OtcMatch | undefined {
  return t.matches.find((m) => m.code === code);
}

/**
 * The simulator finished a match in room `code`. Returns the match it was filed under, or
 * null when the code is not an open match of this tournament (already done, or replaced).
 */
export function recordResult(
  t: OtcTournament,
  code: string,
  res: OtcResult,
  newCode: () => string,
): OtcMatch | null {
  const m = findByCode(t, code);
  if (!m || m.status !== 'scheduled') return null;
  m.result = res;
  m.status = res.flags && res.flags.length ? 'review' : 'done';
  advance(t, newCode);
  return m;
}

function matchById(t: OtcTournament, id: string): OtcMatch {
  const m = t.matches.find((x) => x.id === id);
  if (!m) fail(`Partida ${id} não existe.`);
  return m as OtcMatch;
}

/** organizer: accept a result that was held for review */
export function acceptResult(t: OtcTournament, id: string, newCode: () => string): void {
  const m = matchById(t, id);
  if (m.status !== 'review' || !m.result) fail('Essa partida não está em revisão.');
  m.status = 'done';
  advance(t, newCode);
}

/** organizer: type a result in (overrides whatever the simulator reported) */
export function setManualResult(
  t: OtcTournament,
  id: string,
  red: { score: unknown; bonusRp?: unknown },
  blue: { score: unknown; bonusRp?: unknown },
  nowIso: string,
  newCode: () => string,
): void {
  const m = matchById(t, id);
  if (m.stage !== 'qual' && seriesDecidedWithout(t, m)) fail('A série dessa partida já foi decidida por outras partidas.');
  const side = (s: { score: unknown; bonusRp?: unknown }): OtcSideResult => {
    const score = Math.trunc(Number(s.score));
    const bonusRp = Math.trunc(Number(s.bonusRp ?? 0));
    if (!(score >= 0 && score <= 9999)) fail('Placar inválido.');
    if (!(bonusRp >= 0 && bonusRp <= 3)) fail('RP bônus: de 0 a 3.');
    return { score, bonusRp };
  };
  m.result = { red: side(red), blue: side(blue), manual: true, at: nowIso, players: m.result?.players };
  m.status = 'done';
  advance(t, newCode);
}

/** organizer: throw a result away and replay the match in a fresh room */
export function voidMatch(t: OtcTournament, id: string, newCode: () => string): void {
  const m = matchById(t, id);
  if (m.stage !== 'qual' && m.status === 'done' && laterSeriesStarted(t, m)) {
    fail('A fase seguinte já começou; anule as partidas dela primeiro.');
  }
  delete m.result;
  m.status = 'scheduled';
  m.code = newCode();
  if (t.status === 'selection' && m.stage === 'qual') t.status = 'quals';
  if (t.status === 'done') t.status = 'playoffs';
  // a playoff match that was only scheduled because of a decided series may now be extra
  advance(t, newCode);
}

// ---------------------------------------------------------------------------------------
// alliance selection + playoffs
// ---------------------------------------------------------------------------------------

export function setAlliances(t: OtcTournament, alliances: unknown, newCode: () => string): void {
  if (t.status !== 'selection') fail('A seleção de alianças só acontece depois das classificatórias.');
  if (!Array.isArray(alliances) || alliances.length !== t.playoffAlliances) {
    fail(`Informe ${t.playoffAlliances} alianças.`);
  }
  const seen = new Set<number>();
  const clean = (alliances as unknown[]).map((a, i) => {
    if (!Array.isArray(a) || a.length !== 2) fail(`Aliança ${i + 1}: capitã e escolhida.`);
    return (a as unknown[]).map((x) => {
      const n = Math.trunc(Number(x));
      if (!t.teams.some((tm) => tm.number === n)) fail(`Aliança ${i + 1}: a equipe ${String(x)} não está no torneio.`);
      if (seen.has(n)) fail(`A equipe ${n} está em duas alianças.`);
      seen.add(n);
      return n;
    });
  });
  t.alliances = clean;
  t.status = 'playoffs';
  advance(t, newCode);
}

const SERIES_OF: Record<Exclude<OtcStage, 'qual'>, string> = { sf1: 'SF1', sf2: 'SF2', final: 'F' };

/** the two alliance SEEDS (1-based) in a series, red first; null while not yet known */
function seriesSeeds(t: OtcTournament, stage: Exclude<OtcStage, 'qual'>): [number, number] | null {
  if (t.playoffAlliances === 2) return stage === 'final' ? [1, 2] : null;
  if (stage === 'sf1') return [1, 4];
  if (stage === 'sf2') return [2, 3];
  const a = seriesWinner(t, 'sf1');
  const b = seriesWinner(t, 'sf2');
  if (!a || !b) return null;
  return a < b ? [a, b] : [b, a];
}

/** wins per side in a series (done matches only; ties count for nobody) */
function seriesWins(t: OtcTournament, stage: OtcStage): { red: number; blue: number } {
  const w = { red: 0, blue: 0 };
  for (const m of t.matches) {
    if (m.stage !== stage || m.status !== 'done' || !m.result) continue;
    const x = winnerOf(m.result);
    if (x !== 'tie') w[x]++;
  }
  return w;
}

/** the winning SEED of a series, or null while undecided */
export function seriesWinner(t: OtcTournament, stage: Exclude<OtcStage, 'qual'>): number | null {
  const seeds = seriesSeeds(t, stage);
  if (!seeds) return null;
  const need = Math.ceil(t.bestOf / 2);
  const w = seriesWins(t, stage);
  if (w.red >= need) return seeds[0];
  if (w.blue >= need) return seeds[1];
  return null;
}

export function seriesLoser(t: OtcTournament, stage: Exclude<OtcStage, 'qual'>): number | null {
  const seeds = seriesSeeds(t, stage);
  const w = seriesWinner(t, stage);
  if (!seeds || w === null) return null;
  return w === seeds[0] ? seeds[1] : seeds[0];
}

function seriesDecidedWithout(t: OtcTournament, m: OtcMatch): boolean {
  if (m.stage === 'qual') return false;
  const need = Math.ceil(t.bestOf / 2);
  const w = { red: 0, blue: 0 };
  for (const x of t.matches) {
    if (x === m || x.stage !== m.stage || x.status !== 'done' || !x.result) continue;
    const r = winnerOf(x.result);
    if (r !== 'tie') w[r]++;
  }
  return w.red >= need || w.blue >= need;
}

function laterSeriesStarted(t: OtcTournament, m: OtcMatch): boolean {
  return (m.stage === 'sf1' || m.stage === 'sf2') && t.matches.some((x) => x.stage === 'final');
}

/** drop SCHEDULED playoff matches that are no longer needed (their series is decided, or the
 *  series itself can no longer be formed after a void) */
function pruneUnneeded(t: OtcTournament): void {
  t.matches = t.matches.filter((m) => {
    if (m.stage === 'qual' || m.status !== 'scheduled') return true;
    const stage = m.stage as Exclude<OtcStage, 'qual'>;
    if (!seriesSeeds(t, stage)) return false;
    return seriesWinner(t, stage) === null;
  });
}

/**
 * Move the event forward after anything changed: quals → selection when every qual match is
 * done; in playoffs, open the next match of every undecided series, open the final once both
 * semifinals are decided, and finish the event when the final is.
 */
export function advance(t: OtcTournament, newCode: () => string): void {
  if (t.status === 'quals') {
    const quals = t.matches.filter((m) => m.stage === 'qual');
    if (quals.length && quals.every((m) => m.status === 'done')) t.status = 'selection';
    return;
  }
  if (t.status !== 'playoffs') return;
  pruneUnneeded(t);
  const stages: Exclude<OtcStage, 'qual'>[] = t.playoffAlliances === 4 ? ['sf1', 'sf2', 'final'] : ['final'];
  for (const stage of stages) {
    const seeds = seriesSeeds(t, stage);
    if (!seeds || seriesWinner(t, stage) !== null) continue;
    const inSeries = t.matches.filter((m) => m.stage === stage);
    if (inSeries.some((m) => m.status !== 'done')) continue; // one open match at a time
    const [rs, bs] = seeds;
    const n = inSeries.length + 1;
    t.matches.push({
      id: `${SERIES_OF[stage]}-${n}`,
      stage,
      number: n,
      red: t.alliances[rs - 1].slice(),
      blue: t.alliances[bs - 1].slice(),
      surrogates: [],
      code: newCode(),
      status: 'scheduled',
    });
  }
  if (seriesWinner(t, 'final') !== null) t.status = 'done';
}

/** the champion and finalist alliances (team numbers), once the final is decided */
export function podium(t: OtcTournament): { champion: number[]; finalist: number[] } | null {
  const w = seriesWinner(t, 'final');
  const l = seriesLoser(t, 'final');
  if (w === null || l === null) return null;
  return { champion: t.alliances[w - 1], finalist: t.alliances[l - 1] };
}

export function teamName(t: OtcTournament, n: number): string {
  return t.teams.find((x) => x.number === n)?.name ?? `Equipe ${n}`;
}

/** the summary row a tournament list shows */
export interface OtcSummary {
  id: string;
  name: string;
  status: OtcStatus;
  teams: number;
  createdAt: string;
}

export const summaryOf = (t: OtcTournament): OtcSummary => ({
  id: t.id,
  name: t.name,
  status: t.status,
  teams: t.teams.length,
  createdAt: t.createdAt,
});

/** what the public page reads: the document plus the derived tables */
export interface OtcView {
  tournament: OtcTournament;
  rankings: OtcRankRow[];
  podium: { champion: number[]; finalist: number[] } | null;
}

export const viewOf = (t: OtcTournament): OtcView => ({ tournament: t, rankings: rankings(t), podium: podium(t) });
