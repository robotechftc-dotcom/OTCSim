/**
 * OTC (Online Tech Challenge) — TOURNAMENT RULES. Pure, DOM-free, no clock, no I/O.
 *
 * Shared by the game server (which owns and persists each tournament as ONE JSON document,
 * `server/otc.ts`) and the client (which only reads it). Every change is a function here that
 * mutates the document, so the server runs it inside one row-locked transaction and
 * `scripts/otcsmoke.ts` drives it with no database. Who MAY call which function (Robotech
 * admin, operator, referee, team) is decided by the server; this module only knows the rules.
 *
 * Follows the FTC 2026-27 Competition Manual (docs/otc.md):
 *  - REGISTRATION: a team account applies; the event's operator approves or rejects, and a
 *    rejected team may fix and apply again. Robotech may also add a team directly (national).
 *  - QUALIFICATIONS (13.6): 2v2, random alliances, the same count per team, SURROGATE fills
 *    that count for nothing. The referee confirms every result.
 *  - NO-SHOW (owner ruling): 0 RP, 0 match points, 0 in every tiebreaker, and the match still
 *    counts in the team's average.
 *  - CARDS (10.6.1): a YELLOW is carried into later matches; a second YELLOW becomes a RED;
 *    a RED disqualifies. In quals a DQ hits only that team (T601) and its match contributes 0 to
 *    every sort criterion (13.6.3). Yellows clear at the end of quals. In playoffs cards go to
 *    the whole alliance and a DQ alliance loses (T705).
 *  - RANKING (Table 13-1): RS (average RP) · average alliance points without fouls · average
 *    TIPS · average AUTO points · random. RP: WIN 3, TIE 1, + SWARM, POLLINATOR 1 and 2.
 */

export type OtcStatus = 'setup' | 'quals' | 'selection' | 'playoffs' | 'done';
export type OtcKind = 'regional' | 'nacional';
export type OtcStage = 'qual' | 'playoff';
export type OtcSlotKind = 'upper' | 'lower' | 'final';
/** scheduled → (room finishes) review → (referee confirms) done */
export type OtcMatchStatus = 'scheduled' | 'review' | 'done';
export type OtcSide = 'red' | 'blue';
export type OtcCard = 'yellow' | 'red';
export type OtcRegStatus = 'pending' | 'approved' | 'rejected';

export interface OtcPerson {
  userId: string;
  name: string;
}

export interface OtcTeam {
  number: number;
  name: string;
  /** the team account that plays this team's matches */
  userId: string;
}

export interface OtcRegistration {
  userId: string;
  number: number;
  name: string;
  status: OtcRegStatus;
  /** the operator's words when rejecting */
  reason?: string;
  at: string;
}

export interface OtcSideResult {
  /** alliance total, fouls awarded to it included (what the scoreboard shows) */
  score: number;
  /** alliance points WITHOUT fouls — tiebreaker 2 */
  noFoul: number;
  /** HIVE TIPS — tiebreaker 3 */
  tips: number;
  /** AUTO points — tiebreaker 4 */
  auto: number;
  /** SWARM + POLLINATOR 1 + POLLINATOR 2, 0..3 */
  bonusRp: number;
}

export interface OtcCardEntry {
  team: number;
  card: OtcCard;
}

export interface OtcResult {
  red: OtcSideResult;
  blue: OtcSideResult;
  /** scheduled teams whose robot never entered the match */
  noShow: number[];
  cards: OtcCardEntry[];
  /** who was in the room (display names) */
  players?: { side: OtcSide; name: string }[];
  /** typed in by a referee instead of coming from the simulator */
  manual?: boolean;
  /** things the referee should look at, in words */
  flags?: string[];
  at: string;
  /** the referee who confirmed it */
  confirmedBy?: string;
}

export interface OtcMatch {
  /** Q1, Q2 … / SF1-1 … / F-1 … */
  id: string;
  stage: OtcStage;
  number: number;
  red: number[];
  blue: number[];
  /** teams whose result in this match does not count for them */
  surrogates: number[];
  /** playoffs: the bracket match number of Tables 13-3..13-6 (M1, M2, …) */
  slot?: number;
  /** playoffs: the alliance seeds, red first */
  seeds?: [number, number];
  /** the server room this match is played in (internal: teams join by account, not by code) */
  code: string;
  status: OtcMatchStatus;
  result?: OtcResult;
}

export interface OtcTournament {
  v: 2;
  id: string;
  name: string;
  kind: OtcKind;
  /**
   * OFFICIAL (`true`) or FRIENDLY (absent/`false`). Absent on every document written before
   * official tournaments existed, so those read as friendlies. An account plays at most ONE
   * official REGIONAL per season (server/otc.ts); friendlies and the Nacional do not count.
   * The best 10% of each official regional (at most 4) qualify for the season's official Nacional.
   */
  official?: boolean;
  /** e.g. "2026-27": the season the one-official-regional rule and the Nacional are keyed by */
  season: string;
  /**
   * A REGIONAL's state (UF, e.g. 'SE'): only team accounts of that state enter it, and only
   * operators of that state run it (src/net/otcStates.ts). Absent on a regional written before
   * states existed: open to every state ("sem estado"). Always absent/null on the Nacional.
   */
  state?: string | null;
  status: OtcStatus;
  registrationOpen: boolean;
  matchesPerTeam: number;
  /** alliances in the playoffs — Table 13-2, fixed when alliance selection starts (0 before) */
  playoffAlliances: number;
  operators: OtcPerson[];
  referees: OtcPerson[];
  registrations: OtcRegistration[];
  teams: OtcTeam[];
  matches: OtcMatch[];
  /** seed order; each alliance is [captain, pick] (a pick may be missing: 13.7.1) */
  alliances: number[][];
  /** the live alliance selection, while it runs (and kept afterwards as the record) */
  selection: OtcSelection | null;
  /** an OFFICIAL tournament's final classification, written when it ends (`syncFinal`) */
  final?: OtcFinal;
  createdAt: string;
}

export interface OtcStanding {
  rank: number;
  number: number;
  name: string;
  /** the team account (stripped from what non-staff read) */
  userId: string;
}

export interface OtcFinal {
  /** when the tournament ended (kept while the standings do not change) */
  at: string;
  standings: OtcStanding[];
}

/**
 * LIVE ALLIANCE SELECTION (13.7.1). One round: in alliance order, the captain invites one
 * team; the invited team accepts or declines. The captain whose turn it is is always the
 * HIGHEST-RANKED team not yet on an alliance and not absent — so when a captain picks a lower
 * captain, the ones below move up by themselves, and a team that declined can still be a
 * captain (it just cannot be picked). A team marked ABSENT (no representative, T701) is out.
 * Nothing waits on a clock: if the awaited team drops, the page says so, and the operator can
 * wait, answer for it (logged), mark it absent, or undo a mistaken step.
 */
export interface OtcSelection {
  /** alliances to form (Table 13-2) */
  count: number;
  /** qualification ranking at the start, best first */
  order: number[];
  /** alliances formed so far, in order */
  formed: number[][];
  declined: number[];
  absent: number[];
  /** the pending invitation, if any */
  invite: { team: number } | null;
  /** what happened, newest last, in words */
  log: string[];
  /** previous states for the operator's UNDO (newest last) */
  history: string[];
  done: boolean;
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
  avgNoFoul: number;
  avgTips: number;
  avgAuto: number;
  noShows: number;
  dqs: number;
  /** carries a YELLOW right now (quals) */
  yellow: boolean;
}

export class OtcError extends Error {}

const fail = (msg: string): never => {
  throw new OtcError(msg);
};

export const OTC_MAX_TEAMS = 64;
export const OTC_MAX_MATCHES_PER_TEAM = 12;
export const OTC_NAME_MAX = 40;
export const OTC_REASON_MAX = 200;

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


const cleanSeason = (s: unknown): string => {
  const v = String(s ?? '').trim();
  return /^\d{4}-\d{2}$/.test(v) ? v : fail('Temporada no formato 2026-27.');
};

const teamNumber = (raw: unknown): number => {
  const n = Math.trunc(Number(raw));
  if (!(n >= 1 && n <= 999999)) fail(`Número de equipe inválido: ${String(raw)}`);
  return n;
};

// ---------------------------------------------------------------------------------------
// creation + options
// ---------------------------------------------------------------------------------------

export function newTournament(
  id: string,
  name: string,
  opts: { kind?: unknown; official?: unknown; season?: unknown; matchesPerTeam?: number },
  nowIso: string,
): OtcTournament {
  const kind: OtcKind = opts.kind === 'nacional' ? 'nacional' : 'regional';
  const t: OtcTournament = {
    v: 2,
    id,
    name: '',
    kind,
    // the Nacional is always official; a regional is official only when asked for
    official: kind === 'nacional' || opts.official === true,
    season: cleanSeason(opts.season ?? '2026-27'),
    status: 'setup',
    registrationOpen: false,
    matchesPerTeam: 5,
    playoffAlliances: 0,
    operators: [],
    referees: [],
    registrations: [],
    teams: [],
    matches: [],
    alliances: [],
    selection: null,
    createdAt: nowIso,
  };
  setOptions(t, { name, matchesPerTeam: opts.matchesPerTeam });
  return t;
}

export function setOptions(t: OtcTournament, opts: { name?: string; matchesPerTeam?: number }): void {
  if (opts.name !== undefined) {
    const n = cleanName(opts.name);
    if (!n) fail('Dê um nome ao torneio.');
    t.name = n;
  }
  if (opts.matchesPerTeam !== undefined) {
    if (t.status !== 'setup') fail('O número de partidas só muda antes de gerar a tabela.');
    const m = Math.trunc(Number(opts.matchesPerTeam));
    if (!(m >= 1 && m <= OTC_MAX_MATCHES_PER_TEAM)) fail(`Partidas por equipe: de 1 a ${OTC_MAX_MATCHES_PER_TEAM}.`);
    t.matchesPerTeam = m;
  }
}

export function setPeople(t: OtcTournament, which: 'operators' | 'referees', people: OtcPerson[]): void {
  const seen = new Set<string>();
  t[which] = people.filter((p) => p.userId && !seen.has(p.userId) && (seen.add(p.userId), true)).slice(0, 20);
}

// ---------------------------------------------------------------------------------------
// registration
// ---------------------------------------------------------------------------------------

export function setRegistrationOpen(t: OtcTournament, open: boolean): void {
  if (open && t.status !== 'setup') fail('As inscrições só abrem antes de gerar a tabela.');
  t.registrationOpen = open;
}

/**
 * A team account applies (or re-applies after a rejection, possibly with a corrected number
 * or name). The one-regional-per-season rule needs the other tournaments and is the server's.
 */
export function register(t: OtcTournament, userId: string, team: { number: unknown; name: unknown }, nowIso: string): void {
  if (t.status !== 'setup' || !t.registrationOpen) fail('As inscrições deste torneio não estão abertas.');
  const number = teamNumber(team.number);
  const name = cleanName(team.name) || `Equipe ${number}`;
  const clash = t.registrations.find((r) => r.number === number && r.userId !== userId && r.status !== 'rejected');
  if (clash) fail(`A equipe ${number} já está inscrita por outra conta. Fale com a operadora.`);
  const mine = t.registrations.find((r) => r.userId === userId);
  if (mine?.status === 'approved') fail('Sua equipe já está aprovada neste torneio.');
  if (mine) {
    Object.assign(mine, { number, name, status: 'pending' as const, at: nowIso });
    delete mine.reason;
  } else {
    if (t.registrations.length >= OTC_MAX_TEAMS * 3) fail('Este torneio recebeu inscrições demais.');
    t.registrations.push({ userId, number, name, status: 'pending', at: nowIso });
  }
}

/** a team withdraws its application (or its place) before the schedule exists */
export function withdraw(t: OtcTournament, userId: string): void {
  if (t.status !== 'setup') fail('Depois do sorteio, só a operadora tira uma equipe.');
  t.registrations = t.registrations.filter((r) => r.userId !== userId);
  t.teams = t.teams.filter((x) => x.userId !== userId);
}

export function approve(t: OtcTournament, userId: string): void {
  if (t.status !== 'setup') fail('A tabela já foi gerada.');
  const r = t.registrations.find((x) => x.userId === userId);
  if (!r) fail('Inscrição não encontrada.');
  const reg = r as OtcRegistration;
  if (t.teams.some((x) => x.number === reg.number && x.userId !== userId)) fail(`Já existe uma equipe ${reg.number} aprovada.`);
  if (t.teams.length >= OTC_MAX_TEAMS && !t.teams.some((x) => x.userId === userId)) fail(`No máximo ${OTC_MAX_TEAMS} equipes.`);
  reg.status = 'approved';
  delete reg.reason;
  t.teams = t.teams.filter((x) => x.userId !== userId);
  t.teams.push({ number: reg.number, name: reg.name, userId });
  t.teams.sort((a, b) => a.number - b.number);
}

export function reject(t: OtcTournament, userId: string, reason: unknown): void {
  if (t.status !== 'setup') fail('A tabela já foi gerada.');
  const r = t.registrations.find((x) => x.userId === userId);
  if (!r) fail('Inscrição não encontrada.');
  const reg = r as OtcRegistration;
  reg.status = 'rejected';
  const why = String(reason ?? '').replace(/\s+/g, ' ').trim().slice(0, OTC_REASON_MAX);
  if (why) reg.reason = why;
  else delete reg.reason;
  t.teams = t.teams.filter((x) => x.userId !== userId);
}

/** Robotech adds a team directly (the national), already approved */
export function addTeamDirect(t: OtcTournament, userId: string, team: { number: unknown; name: unknown }, nowIso: string): void {
  if (t.status !== 'setup') fail('Equipes só entram antes de gerar a tabela.');
  const number = teamNumber(team.number);
  const name = cleanName(team.name) || `Equipe ${number}`;
  t.registrations = t.registrations.filter((r) => r.userId !== userId);
  t.registrations.push({ userId, number, name, status: 'pending', at: nowIso });
  approve(t, userId);
}

export function removeTeam(t: OtcTournament, number: number): void {
  if (t.status !== 'setup') fail('Equipes só podem ser removidas antes de gerar a tabela.');
  const team = t.teams.find((x) => x.number === number);
  t.teams = t.teams.filter((x) => x.number !== number);
  if (team) t.registrations = t.registrations.filter((r) => r.userId !== team.userId);
}

export const teamOfUser = (t: OtcTournament, userId: string): OtcTeam | undefined => t.teams.find((x) => x.userId === userId);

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
  t.registrationOpen = false;
}

// ---------------------------------------------------------------------------------------
// results + ranking
// ---------------------------------------------------------------------------------------
// results, cards and the referee
// ---------------------------------------------------------------------------------------

export function findByCode(t: OtcTournament, code: string): OtcMatch | undefined {
  const c = code.toUpperCase();
  return t.matches.find((m) => m.code.toUpperCase() === c);
}

function matchById(t: OtcTournament, id: string): OtcMatch {
  const m = t.matches.find((x) => x.id === id);
  if (!m) fail(`Partida ${id} não existe.`);
  return m as OtcMatch;
}

export const teamsOf = (m: OtcMatch): number[] => [...m.red, ...m.blue];
export const sideOf = (m: OtcMatch, team: number): OtcSide | null =>
  m.red.includes(team) ? 'red' : m.blue.includes(team) ? 'blue' : null;

/**
 * The room finished. The result waits for the referee (status `review`); nothing counts until
 * it is confirmed. Returns the match, or null when the room is not an open match of this event.
 */
export function recordRoomResult(t: OtcTournament, code: string, res: Omit<OtcResult, 'cards' | 'confirmedBy'>): OtcMatch | null {
  const m = findByCode(t, code);
  if (!m || m.status !== 'scheduled') return null;
  const teams = teamsOf(m);
  m.result = { ...res, noShow: res.noShow.filter((n) => teams.includes(n)), cards: [] };
  m.status = 'review';
  return m;
}

export interface OtcConfirmInput {
  red?: Partial<OtcSideResult>;
  blue?: Partial<OtcSideResult>;
  noShow?: unknown;
  cards?: unknown;
}

function cleanSide(base: OtcSideResult | undefined, patch: Partial<OtcSideResult> | undefined): OtcSideResult {
  const num = (v: unknown, fallback: number, max: number, label: string): number => {
    if (v === undefined || v === null || v === '') return fallback;
    const n = Math.trunc(Number(v));
    if (!(n >= 0 && n <= max)) fail(`${label} inválido.`);
    return n;
  };
  const b = base ?? { score: NaN, noFoul: NaN, tips: 0, auto: 0, bonusRp: 0 };
  const out = {
    score: num(patch?.score, b.score, 9999, 'Placar'),
    noFoul: num(patch?.noFoul, b.noFoul, 9999, 'Pontos sem faltas'),
    tips: num(patch?.tips, b.tips, 99, 'TIPS'),
    auto: num(patch?.auto, b.auto, 9999, 'Pontos de AUTO'),
    bonusRp: num(patch?.bonusRp, b.bonusRp, 3, 'RP bônus'),
  };
  if (Number.isNaN(out.score)) fail('Informe o placar das duas alianças.');
  if (Number.isNaN(out.noFoul)) out.noFoul = out.score;
  if (out.noFoul > out.score) out.noFoul = out.score;
  return out;
}

/**
 * The referee confirms a match: the simulator's numbers, optionally corrected, plus no-shows
 * and cards. Also the path for a result typed in by hand (a match with no room result).
 * Editing an already confirmed match is allowed (the ranking is recomputed from scratch).
 */
export function confirmResult(
  t: OtcTournament,
  id: string,
  input: OtcConfirmInput,
  by: string,
  nowIso: string,
  newCode: () => string,
): void {
  const m = matchById(t, id);
  if (m.stage === 'playoff' && m.status !== 'done' && slotDecidedWithout(t, m)) fail('Essa partida da chave já foi decidida.');
  const teams = teamsOf(m);
  const list = (v: unknown): number[] =>
    Array.isArray(v) ? [...new Set(v.map((x) => Math.trunc(Number(x))))].filter((n) => teams.includes(n)) : [];
  const cards: OtcCardEntry[] = Array.isArray(input.cards)
    ? (input.cards as { team?: unknown; card?: unknown }[])
        .map((c) => ({ team: Math.trunc(Number(c?.team)), card: c?.card === 'red' ? ('red' as const) : ('yellow' as const) }))
        .filter((c) => teams.includes(c.team))
        .slice(0, 8)
    : (m.result?.cards ?? []);
  const prev = m.result;
  m.result = {
    red: cleanSide(prev?.red, input.red),
    blue: cleanSide(prev?.blue, input.blue),
    noShow: input.noShow !== undefined ? list(input.noShow) : (prev?.noShow ?? []),
    cards,
    players: prev?.players,
    flags: prev?.flags,
    manual: prev ? prev.manual || !!(input.red || input.blue) : true,
    at: prev?.at ?? nowIso,
    confirmedBy: by,
  };
  m.status = 'done';
  advance(t, newCode);
}

/** the referee throws a result away; the same room plays the match again */
export function replayMatch(t: OtcTournament, id: string, newCode: () => string): void {
  const m = matchById(t, id);
  if (m.stage === 'playoff' && m.status === 'done' && dependentsStarted(t, m)) {
    fail('As partidas seguintes da chave já começaram; refaça essas primeiro.');
  }
  delete m.result;
  m.status = 'scheduled';
  if (t.status === 'selection' && m.stage === 'qual') t.status = 'quals';
  if (t.status === 'done') t.status = 'playoffs';
  advance(t, newCode);
}

/**
 * CARDS, applied in match order (10.6.1). Quals: per TEAM; a yellow is carried, a second one
 * is a red, a red disqualifies, every card leaves a yellow carried; all of it clears when quals
 * end. Playoffs: per ALLIANCE (the seed), same rules, and a disqualified alliance loses.
 */
interface Effects {
  /** quals: teams disqualified in each match */
  dqTeams: Map<string, Set<number>>;
  /** playoffs: alliances disqualified in each match */
  dqSides: Map<string, { red: boolean; blue: boolean }>;
  /** quals: teams carrying a yellow now */
  carry: Set<number>;
}

function allianceOfTeam(t: OtcTournament, team: number): number {
  return t.alliances.findIndex((a) => a.includes(team));
}

function effects(t: OtcTournament): Effects {
  const dqTeams = new Map<string, Set<number>>();
  const dqSides = new Map<string, { red: boolean; blue: boolean }>();
  const carry = new Set<number>();
  const quals = t.matches.filter((m) => m.stage === 'qual' && m.status === 'done' && m.result).sort((a, b) => a.number - b.number);
  for (const m of quals) {
    const dq = new Set<number>();
    for (const c of m.result!.cards) {
      if (c.card === 'red' || carry.has(c.team)) dq.add(c.team);
      carry.add(c.team);
    }
    dqTeams.set(m.id, dq);
  }
  const acarry = new Set<number>();
  for (const m of t.matches) {
    if (m.stage === 'qual' || m.status !== 'done' || !m.result) continue;
    const side = { red: false, blue: false };
    for (const c of m.result.cards) {
      const s = sideOf(m, c.team);
      const a = allianceOfTeam(t, c.team);
      if (!s) continue;
      if (c.card === 'red' || acarry.has(a)) side[s] = true;
      acarry.add(a);
    }
    dqSides.set(m.id, side);
  }
  return { dqTeams, dqSides, carry: t.status === 'quals' ? carry : new Set() };
}

/** the score winner, before cards */
export function scoreWinner(r: OtcResult): OtcSide | 'tie' {
  if (r.red.score > r.blue.score) return 'red';
  if (r.blue.score > r.red.score) return 'blue';
  return 'tie';
}

/** who won a confirmed match, cards included (a disqualified playoff alliance loses) */
function winnerWith(fx: Effects, m: OtcMatch): OtcSide | 'tie' {
  const r = m.result as OtcResult;
  if (m.stage !== 'qual') {
    const d = fx.dqSides.get(m.id);
    if (d?.red && d.blue) return 'tie';
    if (d?.red) return 'blue';
    if (d?.blue) return 'red';
  }
  return scoreWinner(r);
}

export function winnerOf(t: OtcTournament, m: OtcMatch): OtcSide | 'tie' | null {
  if (m.status !== 'done' || !m.result) return null;
  return winnerWith(effects(t), m);
}

/** RP for one alliance: WIN 3, TIE 1, plus its bonus RPs (before any no-show/DQ zeroing) */
export function matchRp(r: OtcResult, side: OtcSide): number {
  const w = scoreWinner(r);
  const base = w === side ? 3 : w === 'tie' ? 1 : 0;
  return base + Math.max(0, Math.min(3, r[side].bonusRp));
}

/** a stable pseudo-random number per team, the last tiebreaker (13.6.3, "random sort") */
function coin(t: OtcTournament, n: number): number {
  let h = 2166136261;
  for (const ch of `${t.id}:${n}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) / 4294967296;
}

export function rankings(t: OtcTournament): OtcRankRow[] {
  const fx = effects(t);
  type Acc = OtcRankRow & { nf: number; tp: number; au: number };
  const rows = new Map<number, Acc>();
  for (const team of t.teams) {
    rows.set(team.number, {
      rank: 0, number: team.number, name: team.name, played: 0, wins: 0, losses: 0, ties: 0, rp: 0, rs: 0,
      avgNoFoul: 0, avgTips: 0, avgAuto: 0, noShows: 0, dqs: 0, yellow: fx.carry.has(team.number), nf: 0, tp: 0, au: 0,
    });
  }
  for (const m of t.matches) {
    if (m.stage !== 'qual' || m.status !== 'done' || !m.result) continue;
    const r = m.result;
    const w = scoreWinner(r);
    const dq = fx.dqTeams.get(m.id) ?? new Set<number>();
    for (const side of ['red', 'blue'] as const) {
      for (const n of m[side]) {
        if (m.surrogates.includes(n)) continue;
        const row = rows.get(n);
        if (!row) continue;
        row.played++;
        if (r.noShow.includes(n) || dq.has(n)) {
          // 0 RP, 0 points, 0 in every tiebreaker — and it still counts in the average
          if (r.noShow.includes(n)) row.noShows++;
          else row.dqs++;
          row.losses++;
          continue;
        }
        row.rp += matchRp(r, side);
        row.nf += r[side].noFoul;
        row.tp += r[side].tips;
        row.au += r[side].auto;
        if (w === 'tie') row.ties++;
        else if (w === side) row.wins++;
        else row.losses++;
      }
    }
  }
  const list = [...rows.values()].map((r) => {
    const d = r.played || 1;
    return { ...r, rs: r.played ? r.rp / d : 0, avgNoFoul: r.nf / d, avgTips: r.tp / d, avgAuto: r.au / d };
  });
  list.sort(
    (a, b) =>
      b.rs - a.rs ||
      b.avgNoFoul - a.avgNoFoul ||
      b.avgTips - a.avgTips ||
      b.avgAuto - a.avgAuto ||
      coin(t, a.number) - coin(t, b.number),
  );
  return list.map(({ nf: _a, tp: _b, au: _c, ...r }, i) => ({ ...r, rank: i + 1 }));
}

// ---------------------------------------------------------------------------------------
// alliance selection (13.7.1) — live, one round, 2 teams per alliance
// ---------------------------------------------------------------------------------------

/** Table 13-2: playoff alliances by the number of teams in the qualification schedule */
export function allianceCountFor(teams: number): number {
  if (teams <= 3) return 0;
  if (teams <= 10) return 2;
  if (teams <= 20) return 4;
  if (teams <= 40) return 6;
  return 8;
}

const selOf = (t: OtcTournament): OtcSelection => {
  if (!t.selection || t.status !== 'selection') fail('A seleção de alianças não está acontecendo.');
  return t.selection as OtcSelection;
};

const allied = (s: OtcSelection): Set<number> => new Set(s.formed.flat());

/** the team whose turn it is to invite: the best-ranked team not on an alliance and not absent */
export function currentCaptain(s: OtcSelection): number | null {
  if (s.done) return null;
  const used = allied(s);
  return s.order.find((n) => !used.has(n) && !s.absent.includes(n)) ?? null;
}

/** who the current captain may invite: not on an alliance, not absent, never declined, not itself */
export function invitable(s: OtcSelection): number[] {
  const cap = currentCaptain(s);
  const used = allied(s);
  return s.order.filter((n) => n !== cap && !used.has(n) && !s.absent.includes(n) && !s.declined.includes(n));
}

function snapshot(s: OtcSelection): void {
  const { history: _h, ...rest } = s;
  s.history.push(JSON.stringify(rest));
  if (s.history.length > 60) s.history.shift();
}

export function startSelection(t: OtcTournament): void {
  if (t.status !== 'selection') fail('A seleção começa quando todas as classificatórias estiverem confirmadas.');
  if (t.selection && !t.selection.done) fail('A seleção já começou.');
  const count = allianceCountFor(t.teams.length);
  if (count < 2) fail('Equipes de menos para as eliminatórias.');
  t.playoffAlliances = count;
  t.selection = {
    count,
    order: rankings(t).map((r) => r.number),
    formed: [],
    declined: [],
    absent: [],
    invite: null,
    log: [`Seleção aberta: ${count} alianças.`],
    history: [],
    done: false,
  };
}

/** close the current alliance (with or without a pick) and move on; finish when all are formed */
function closeAlliance(t: OtcTournament, s: OtcSelection, members: number[], newCode: () => string): void {
  s.formed.push(members);
  s.invite = null;
  if (s.formed.length >= s.count || currentCaptain(s) === null) finishSelection(t, s, newCode);
  else autoClose(t, s, newCode);
}

/** a captain with nobody left to invite forms an incomplete alliance (13.7.1) */
function autoClose(t: OtcTournament, s: OtcSelection, newCode: () => string): void {
  const cap = currentCaptain(s);
  if (cap !== null && invitable(s).length === 0) {
    s.log.push(`A${s.formed.length + 1}: ${cap} fica sem parceira (não há equipes disponíveis).`);
    closeAlliance(t, s, [cap], newCode);
  }
}

function finishSelection(t: OtcTournament, s: OtcSelection, newCode: () => string): void {
  s.done = true;
  s.invite = null;
  t.alliances = s.formed.map((a) => a.slice());
  t.playoffAlliances = t.alliances.length;
  s.log.push('Seleção encerrada. Começam as eliminatórias.');
  t.status = 'playoffs';
  advance(t, newCode);
}

/** the current captain (or the operator for it) invites `team` */
export function selInvite(t: OtcTournament, team: unknown, by: string): void {
  const s = selOf(t);
  if (s.invite) fail('Já existe um convite esperando resposta.');
  const n = Math.trunc(Number(team));
  if (!invitable(s).includes(n)) fail(`A equipe ${String(team)} não pode ser convidada agora.`);
  snapshot(s);
  s.invite = { team: n };
  s.log.push(`A${s.formed.length + 1}: ${currentCaptain(s)} convida ${n}${by ? ` (${by})` : ''}.`);
}

/** the invited team (or the operator for it) answers */
export function selRespond(t: OtcTournament, accept: boolean, by: string, newCode: () => string): void {
  const s = selOf(t);
  const inv = s.invite;
  if (!inv) return fail('Não há convite esperando resposta.');
  const cap = currentCaptain(s) as number;
  const n = inv.team;
  snapshot(s);
  if (accept) {
    s.log.push(`${n} aceita${by ? ` (${by})` : ''}: A${s.formed.length + 1} = ${cap} + ${n}.`);
    closeAlliance(t, s, [cap, n], newCode);
  } else {
    s.declined.push(n);
    s.invite = null;
    s.log.push(`${n} recusa${by ? ` (${by})` : ''}; não pode mais ser escolhida.`);
    autoClose(t, s, newCode);
  }
}

/** T701: a team with no representative is out of the playoffs (operator) */
export function selAbsent(t: OtcTournament, team: unknown, newCode: () => string): void {
  const s = selOf(t);
  const n = Math.trunc(Number(team));
  if (!s.order.includes(n) || allied(s).has(n)) fail(`A equipe ${String(team)} não pode ser marcada ausente agora.`);
  if (s.absent.includes(n)) return;
  snapshot(s);
  s.absent.push(n);
  if (s.invite?.team === n || currentCaptain({ ...s, absent: s.absent.slice(0, -1) }) === n) s.invite = null;
  s.log.push(`${n} marcada ausente: fica fora das eliminatórias.`);
  if (currentCaptain(s) === null) finishSelection(t, s, newCode);
  else autoClose(t, s, newCode);
}

/** the operator undoes the last step */
export function selUndo(t: OtcTournament): void {
  const s = selOf(t);
  const prev = s.history.pop();
  if (!prev) fail('Não há o que desfazer.');
  const old = JSON.parse(prev as string) as Omit<OtcSelection, 'history'>;
  Object.assign(s, old, { history: s.history });
  s.log.push('Último passo desfeito pela operadora.');
}

/** the team awaited right now (the captain to invite, or the invited team to answer) */
export function awaitedTeam(s: OtcSelection | null): number | null {
  if (!s || s.done) return null;
  return s.invite ? s.invite.team : currentCaptain(s);
}

// ---------------------------------------------------------------------------------------
// playoffs — double elimination, Tables 13-3..13-6
// ---------------------------------------------------------------------------------------

export interface OtcSlotDef {
  n: number;
  kind: OtcSlotKind;
  round: number;
  /** 'A3' = alliance 3, 'W2' = winner of M2, 'L2' = loser of M2 */
  red: string;
  blue: string;
}

const S = (n: number, kind: OtcSlotKind, round: number, red: string, blue: string): OtcSlotDef => ({ n, kind, round, red, blue });

/** the bracket of the manual (the "X vs. Y" of the tables is blue vs. red) */
export const OTC_BRACKETS: Record<number, OtcSlotDef[]> = {
  4: [
    S(1, 'upper', 1, 'A1', 'A4'),
    S(2, 'upper', 1, 'A2', 'A3'),
    S(3, 'lower', 2, 'L1', 'L2'),
    S(4, 'upper', 2, 'W1', 'W2'),
    S(5, 'lower', 3, 'L4', 'W3'),
    S(6, 'final', 4, 'W4', 'W5'),
  ],
  6: [
    S(1, 'upper', 1, 'A4', 'A5'),
    S(2, 'upper', 1, 'A3', 'A6'),
    S(3, 'upper', 2, 'A1', 'W1'),
    S(4, 'upper', 2, 'A2', 'W2'),
    S(5, 'lower', 3, 'L3', 'L2'),
    S(6, 'lower', 3, 'L4', 'L1'),
    S(7, 'upper', 4, 'W3', 'W4'),
    S(8, 'lower', 4, 'W6', 'W5'),
    S(9, 'lower', 5, 'L7', 'W8'),
    S(10, 'final', 6, 'W7', 'W9'),
  ],
  8: [
    S(1, 'upper', 1, 'A1', 'A8'),
    S(2, 'upper', 1, 'A4', 'A5'),
    S(3, 'upper', 1, 'A2', 'A7'),
    S(4, 'upper', 1, 'A3', 'A6'),
    S(5, 'lower', 2, 'L1', 'L2'),
    S(6, 'lower', 2, 'L3', 'L4'),
    S(7, 'upper', 3, 'W1', 'W2'),
    S(8, 'upper', 3, 'W3', 'W4'),
    S(9, 'lower', 4, 'L7', 'W6'),
    S(10, 'lower', 4, 'L8', 'W5'),
    S(11, 'upper', 5, 'W7', 'W8'),
    S(12, 'lower', 5, 'W10', 'W9'),
    S(13, 'lower', 6, 'L11', 'W12'),
    S(14, 'final', 7, 'W11', 'W13'),
  ],
};

/**
 * The slots of this event's bracket. Two alliances (Table 13-3) play finals only, up to three,
 * first to 2 wins. Otherwise the table's slots plus the final "if required": the upper-bracket
 * winner has no loss, so if the lower-bracket winner takes the final, one more decides it.
 */
export function bracketOf(t: OtcTournament): OtcSlotDef[] {
  const n = t.playoffAlliances;
  if (n === 2) return [S(1, 'final', 1, 'A1', 'A2'), S(2, 'final', 1, 'A1', 'A2'), S(3, 'final', 1, 'A1', 'A2')];
  const defs = OTC_BRACKETS[n];
  if (!defs) return [];
  const last = defs[defs.length - 1];
  return [...defs, S(last.n + 1, 'final', last.round, last.red, last.blue)];
}

interface SlotOutcome {
  winner: number;
  loser: number;
}

/** every decided slot's winner and loser (seeds), cards included */
function slotOutcomes(t: OtcTournament, fx: Effects): Map<number, SlotOutcome> {
  const out = new Map<number, SlotOutcome>();
  for (const m of t.matches) {
    if (m.stage !== 'playoff' || m.status !== 'done' || !m.result || !m.seeds || m.slot === undefined) continue;
    const w = winnerWith(fx, m);
    if (w === 'tie') continue;
    const [r, b] = m.seeds;
    out.set(m.slot, w === 'red' ? { winner: r, loser: b } : { winner: b, loser: r });
  }
  return out;
}

function resolve(src: string, out: Map<number, SlotOutcome>): number | null {
  const k = src[0];
  const v = Number(src.slice(1));
  if (k === 'A') return v;
  const o = out.get(v);
  if (!o) return null;
  return k === 'W' ? o.winner : o.loser;
}

/** which slots a given slot's result feeds */
function dependents(t: OtcTournament, slot: number): number[] {
  return bracketOf(t)
    .filter((d) => [d.red, d.blue].some((s) => (s[0] === 'W' || s[0] === 'L') && Number(s.slice(1)) === slot))
    .map((d) => d.n);
}

/** the finals: is slot `n` needed at all, given the earlier finals? */
function finalNeeded(t: OtcTournament, d: OtcSlotDef, out: Map<number, SlotOutcome>): boolean {
  const defs = bracketOf(t);
  const finals = defs.filter((x) => x.kind === 'final');
  const i = finals.findIndex((x) => x.n === d.n);
  if (i <= 0) return true;
  if (t.playoffAlliances === 2) {
    // first to 2 wins
    const wins = new Map<number, number>();
    for (const f of finals.slice(0, i)) {
      const o = out.get(f.n);
      if (!o) return false;
      wins.set(o.winner, (wins.get(o.winner) ?? 0) + 1);
    }
    return ![...wins.values()].some((w) => w >= 2);
  }
  // the "if required" final: only when the lower-bracket winner (blue) took the first one
  const first = out.get(finals[0].n);
  const red = resolve(finals[0].red, out);
  return !!first && first.winner !== red;
}

function slotDecidedWithout(t: OtcTournament, m: OtcMatch): boolean {
  const fx = effects(t);
  return t.matches.some(
    (x) => x !== m && x.stage === 'playoff' && x.slot === m.slot && x.status === 'done' && x.result && winnerWith(fx, x) !== 'tie',
  );
}

function dependentsStarted(t: OtcTournament, m: OtcMatch): boolean {
  if (m.slot === undefined) return false;
  const deps = new Set(dependents(t, m.slot));
  const defs = bracketOf(t);
  const finals = defs.filter((d) => d.kind === 'final').map((d) => d.n);
  if (finals.includes(m.slot)) for (const f of finals) if (f > m.slot) deps.add(f);
  return t.matches.some((x) => x.stage === 'playoff' && x.slot !== undefined && deps.has(x.slot));
}

/** move the event forward: quals → selection; open every playoff match that can be played; finish */
export function advance(t: OtcTournament, newCode: () => string): void {
  if (t.status === 'quals') {
    const quals = t.matches.filter((m) => m.stage === 'qual');
    if (quals.length && quals.every((m) => m.status === 'done')) t.status = 'selection';
    return;
  }
  if (t.status !== 'playoffs' && t.status !== 'done') return;
  const fx = effects(t);
  const out = slotOutcomes(t, fx);
  const defs = bracketOf(t);
  // drop open matches that are no longer needed (a void or a correction upstream)
  t.matches = t.matches.filter((m) => {
    if (m.stage !== 'playoff' || m.status !== 'scheduled' || m.slot === undefined) return true;
    const d = defs.find((x) => x.n === m.slot);
    if (!d || out.has(d.n)) return false;
    const r = resolve(d.red, out);
    const b = resolve(d.blue, out);
    if (r === null || b === null || !m.seeds || m.seeds[0] !== r || m.seeds[1] !== b) return false;
    return d.kind !== 'final' || finalNeeded(t, d, out);
  });
  for (const d of defs) {
    if (out.has(d.n)) continue;
    const r = resolve(d.red, out);
    const b = resolve(d.blue, out);
    if (r === null || b === null) continue;
    if (d.kind === 'final' && !finalNeeded(t, d, out)) continue;
    const inSlot = t.matches.filter((m) => m.stage === 'playoff' && m.slot === d.n);
    if (inSlot.some((m) => m.status !== 'done')) continue; // one open match per slot
    const k = inSlot.length + 1;
    t.matches.push({
      id: k === 1 ? `M${d.n}` : `M${d.n}-R${k}`,
      stage: 'playoff',
      number: d.n * 100 + k,
      slot: d.n,
      seeds: [r, b],
      red: (t.alliances[r - 1] ?? []).slice(),
      blue: (t.alliances[b - 1] ?? []).slice(),
      surrogates: [],
      code: newCode(),
      status: 'scheduled',
    });
  }
  t.status = podium(t) ? 'done' : 'playoffs';
}

/** the champion and finalist alliances, once the finals are decided */
export function podium(t: OtcTournament): { champion: number[]; finalist: number[]; seeds: [number, number] } | null {
  if (!t.alliances.length) return null;
  const fx = effects(t);
  const out = slotOutcomes(t, fx);
  const finals = bracketOf(t).filter((d) => d.kind === 'final');
  let decider: SlotOutcome | null = null;
  if (t.playoffAlliances === 2) {
    const wins = new Map<number, number>();
    for (const f of finals) {
      const o = out.get(f.n);
      if (!o) break;
      wins.set(o.winner, (wins.get(o.winner) ?? 0) + 1);
      if ((wins.get(o.winner) ?? 0) >= 2) {
        decider = o;
        break;
      }
    }
  } else {
    const first = out.get(finals[0]?.n ?? -1);
    if (first) {
      const red = resolve(finals[0].red, out);
      if (first.winner === red) decider = first;
      else decider = out.get(finals[1].n) ?? null;
    }
  }
  if (!decider) return null;
  return {
    champion: t.alliances[decider.winner - 1],
    finalist: t.alliances[decider.loser - 1],
    seeds: [decider.winner, decider.loser],
  };
}

export function teamName(t: OtcTournament, n: number): string {
  return t.teams.find((x) => x.number === n)?.name ?? `Equipe ${n}`;
}

// ---------------------------------------------------------------------------------------
// official tournaments: final classification + the Nacional
// ---------------------------------------------------------------------------------------

export const isOfficial = (t: Pick<OtcTournament, 'official'>): boolean => t.official === true;

/**
 * The FINAL CLASSIFICATION of a finished tournament: the champion alliance (captain, then its
 * pick), the finalist alliance, then every other team in QUALIFICATION ranking order. Null
 * while the tournament has not ended.
 */
export function finalStandings(t: OtcTournament): OtcStanding[] | null {
  if (t.status !== 'done') return null;
  const p = podium(t);
  if (!p) return null;
  const order: number[] = [];
  for (const n of [...p.champion, ...p.finalist, ...rankings(t).map((r) => r.number)]) if (!order.includes(n)) order.push(n);
  return order
    .map((n) => t.teams.find((x) => x.number === n))
    .filter((x): x is OtcTeam => !!x)
    .map((x, i) => ({ rank: i + 1, number: x.number, name: x.name, userId: x.userId }));
}

/**
 * Keep `t.final` true to the document: an OFFICIAL tournament that ended gets its final
 * classification (written once, re-written only if a referee's correction changes it); one
 * reopened by a replay loses it. The server calls this after every change.
 */
export function syncFinal(t: OtcTournament, nowIso: string): void {
  const st = isOfficial(t) ? finalStandings(t) : null;
  if (!st) {
    delete t.final;
    return;
  }
  const same = t.final && JSON.stringify(t.final.standings) === JSON.stringify(st);
  if (!same) t.final = { at: nowIso, standings: st };
}

/**
 * Places in the official Nacional a regional of `teams` teams earns: the best 10%, ROUNDED UP,
 * never fewer than one (owner, 2026-12-19) and never more than `NACIONAL_MAX_SLOTS` (owner,
 * 2026-12-21). 1–10 teams → 1, 11–20 → 2, 21–30 → 3, 31+ → 4; 0 → 0.
 */
export const NACIONAL_MAX_SLOTS = 4;
export function nacionalSlots(teams: number): number {
  if (teams <= 0) return 0;
  return Math.min(NACIONAL_MAX_SLOTS, Math.max(1, Math.ceil(teams / 10)));
}

export interface OtcQualifier extends OtcStanding {
  /** the regional it qualified from */
  from: { id: string; name: string };
}

/** the teams an OFFICIAL, FINISHED regional sends to the Nacional (none otherwise) */
export function regionalQualifiers(t: OtcTournament): OtcQualifier[] {
  if (t.kind !== 'regional' || !isOfficial(t) || !t.final) return [];
  const n = nacionalSlots(t.final.standings.length);
  return t.final.standings.slice(0, n).map((s) => ({ ...s, from: { id: t.id, name: t.name } }));
}

/** a season's Nacional, as the tournament list shows it */
export interface OtcNacionalView {
  season: string;
  /** ISO time Robotech set for the reveal, or null (hidden until a date is set) */
  revealAt: string | null;
  revealed: boolean;
  /** the official regionals of the season and how many places each gives */
  regionals: { id: string; name: string; teams: number; slots: number; done: boolean }[];
  /** null while hidden from this caller (before the reveal, for everyone but Robotech) */
  qualifiers: OtcQualifier[] | null;
}

/** what one season's Nacional looks like; `canSee` = revealed, or the caller is Robotech */
export function nacionalViewOf(
  season: string,
  tournaments: OtcTournament[],
  revealAt: string | null,
  nowMs: number,
  canSee: boolean,
): OtcNacionalView {
  const regs = tournaments.filter((t) => t.season === season && t.kind === 'regional' && isOfficial(t));
  const revealed = !!revealAt && Date.parse(revealAt) <= nowMs;
  const seen = new Set<string>();
  const qualifiers: OtcQualifier[] = [];
  for (const t of regs) {
    for (const q of regionalQualifiers(t)) {
      if (seen.has(q.userId)) continue;
      seen.add(q.userId);
      qualifiers.push(q);
    }
  }
  return {
    season,
    revealAt,
    revealed,
    regionals: regs.map((t) => ({
      id: t.id,
      name: t.name,
      teams: t.teams.length,
      slots: nacionalSlots(t.teams.length),
      done: !!t.final,
    })),
    qualifiers: revealed || canSee ? qualifiers : null,
  };
}

// ---------------------------------------------------------------------------------------
// what clients read
// ---------------------------------------------------------------------------------------

export interface OtcSummary {
  id: string;
  name: string;
  kind: OtcKind;
  /** absent from an older server: a friendly */
  official?: boolean;
  season: string;
  /** a regional's state (UF); null/absent = open to every state (and from an older server) */
  state?: string | null;
  status: OtcStatus;
  registrationOpen: boolean;
  teams: number;
  /** an official tournament's final classification, once it ended (no account ids) */
  final?: { at: string; standings: { rank: number; number: number; name: string }[] };
  createdAt: string;
}

export const summaryOf = (t: OtcTournament): OtcSummary => ({
  id: t.id,
  name: t.name,
  kind: t.kind,
  official: isOfficial(t),
  season: t.season,
  state: t.kind === 'regional' ? (t.state ?? null) : null,
  status: t.status,
  registrationOpen: t.registrationOpen,
  teams: t.teams.length,
  ...(t.final ? { final: { at: t.final.at, standings: t.final.standings.map(({ userId: _u, ...r }) => r) } } : {}),
  createdAt: t.createdAt,
});

/** the caller's powers on one tournament (decided by the server) */
export interface OtcMe {
  signedIn: boolean;
  admin: boolean;
  operator: boolean;
  referee: boolean;
  /** this account's team in this tournament, if approved */
  team: OtcTeam | null;
  /** this account's application, if any */
  registration: OtcRegistration | null;
  /** this account's state (`profiles.state`, a UF; null = not chosen); absent from an older server */
  state?: string | null;
}

export interface OtcView {
  tournament: OtcTournament;
  rankings: OtcRankRow[];
  podium: { champion: number[]; finalist: number[]; seeds: [number, number] } | null;
  /** the playoff bracket (empty before the selection) */
  bracket: OtcSlotDef[];
  /** teams with the tournament page open right now (alliance selection) */
  online?: number[];
  /** effective winner per confirmed match id (cards included) */
  winners: Record<string, OtcSide | 'tie'>;
  me?: OtcMe;
}

/**
 * The public document. Registrations other than the caller's are reduced to what a public
 * page needs (no user ids, no rejection reasons); staff get them whole.
 */
export function viewOf(t: OtcTournament, me?: OtcMe): OtcView {
  const fx = effects(t);
  const winners: Record<string, OtcSide | 'tie'> = {};
  for (const m of t.matches) if (m.status === 'done' && m.result) winners[m.id] = winnerWith(fx, m);
  const staff = !!me && (me.admin || me.operator);
  const pub: OtcTournament = staff
    ? t
    : {
        ...t,
        registrations: t.registrations.filter((r) => r.userId === (me && me.registration?.userId)),
        teams: t.teams.map((x) => ({ ...x, userId: '' })),
        ...(t.final ? { final: { ...t.final, standings: t.final.standings.map((x) => ({ ...x, userId: '' })) } } : {}),
      };
  if (!staff && pub.selection) pub.selection = { ...pub.selection, history: [] };
  return { tournament: pub, rankings: rankings(t), podium: podium(t), bracket: bracketOf(t), winners, me };
}
