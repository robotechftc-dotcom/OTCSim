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
export type OtcStage = 'qual' | 'sf1' | 'sf2' | 'final';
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
  /** e.g. "2026-27"; a team plays one regional per season */
  season: string;
  status: OtcStatus;
  registrationOpen: boolean;
  matchesPerTeam: number;
  playoffAlliances: 2 | 4;
  bestOf: 1 | 3;
  operators: OtcPerson[];
  referees: OtcPerson[];
  registrations: OtcRegistration[];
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
  opts: { kind?: unknown; season?: unknown; matchesPerTeam?: number; playoffAlliances?: number; bestOf?: number },
  nowIso: string,
): OtcTournament {
  const t: OtcTournament = {
    v: 2,
    id,
    name: '',
    kind: opts.kind === 'nacional' ? 'nacional' : 'regional',
    season: cleanSeason(opts.season ?? '2026-27'),
    status: 'setup',
    registrationOpen: false,
    matchesPerTeam: 5,
    playoffAlliances: 4,
    bestOf: 1,
    operators: [],
    referees: [],
    registrations: [],
    teams: [],
    matches: [],
    alliances: [],
    createdAt: nowIso,
  };
  setOptions(t, { name, matchesPerTeam: opts.matchesPerTeam, playoffAlliances: opts.playoffAlliances, bestOf: opts.bestOf });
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
  const touchesFormat = opts.playoffAlliances !== undefined || opts.bestOf !== undefined;
  if (touchesFormat && (t.status === 'playoffs' || t.status === 'done')) {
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
  if (m.stage !== 'qual' && m.status !== 'done' && seriesDecidedWithout(t, m)) fail('A série dessa partida já foi decidida.');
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
  if (m.stage !== 'qual' && m.status === 'done' && laterSeriesStarted(t, m)) {
    fail('A fase seguinte já começou; refaça as partidas dela primeiro.');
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
// alliances + playoffs (single elimination for now; double elimination is phase 2)
// ---------------------------------------------------------------------------------------

export function setAlliances(t: OtcTournament, alliances: unknown, newCode: () => string): void {
  if (t.status !== 'selection') fail('A seleção de alianças só acontece depois das classificatórias.');
  if (!Array.isArray(alliances) || alliances.length !== t.playoffAlliances) fail(`Informe ${t.playoffAlliances} alianças.`);
  const seen = new Set<number>();
  t.alliances = (alliances as unknown[]).map((a, i) => {
    if (!Array.isArray(a) || a.length !== 2) fail(`Aliança ${i + 1}: capitã e escolhida.`);
    return (a as unknown[]).map((x) => {
      const n = Math.trunc(Number(x));
      if (!t.teams.some((tm) => tm.number === n)) fail(`Aliança ${i + 1}: a equipe ${String(x)} não está no torneio.`);
      if (seen.has(n)) fail(`A equipe ${n} está em duas alianças.`);
      seen.add(n);
      return n;
    });
  });
  t.status = 'playoffs';
  advance(t, newCode);
}

const SERIES_OF: Record<Exclude<OtcStage, 'qual'>, string> = { sf1: 'SF1', sf2: 'SF2', final: 'F' };

function seriesSeeds(t: OtcTournament, stage: Exclude<OtcStage, 'qual'>): [number, number] | null {
  if (t.playoffAlliances === 2) return stage === 'final' ? [1, 2] : null;
  if (stage === 'sf1') return [1, 4];
  if (stage === 'sf2') return [2, 3];
  const a = seriesWinner(t, 'sf1');
  const b = seriesWinner(t, 'sf2');
  if (!a || !b) return null;
  return a < b ? [a, b] : [b, a];
}

function seriesWins(t: OtcTournament, stage: OtcStage, skip?: OtcMatch): { red: number; blue: number } {
  const fx = effects(t);
  const w = { red: 0, blue: 0 };
  for (const m of t.matches) {
    if (m === skip || m.stage !== stage || m.status !== 'done' || !m.result) continue;
    const x = winnerWith(fx, m);
    if (x !== 'tie') w[x]++;
  }
  return w;
}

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
  const w = seriesWins(t, m.stage, m);
  return w.red >= need || w.blue >= need;
}

function laterSeriesStarted(t: OtcTournament, m: OtcMatch): boolean {
  return (m.stage === 'sf1' || m.stage === 'sf2') && t.matches.some((x) => x.stage === 'final');
}

function pruneUnneeded(t: OtcTournament): void {
  t.matches = t.matches.filter((m) => {
    if (m.stage === 'qual' || m.status !== 'scheduled') return true;
    const stage = m.stage as Exclude<OtcStage, 'qual'>;
    if (!seriesSeeds(t, stage)) return false;
    return seriesWinner(t, stage) === null;
  });
}

/** move the event forward: quals → selection; open the next playoff match; finish */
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
    if (inSeries.some((m) => m.status !== 'done')) continue;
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

export function podium(t: OtcTournament): { champion: number[]; finalist: number[] } | null {
  const w = seriesWinner(t, 'final');
  const l = seriesLoser(t, 'final');
  if (w === null || l === null) return null;
  return { champion: t.alliances[w - 1], finalist: t.alliances[l - 1] };
}

export function teamName(t: OtcTournament, n: number): string {
  return t.teams.find((x) => x.number === n)?.name ?? `Equipe ${n}`;
}

// ---------------------------------------------------------------------------------------
// what clients read
// ---------------------------------------------------------------------------------------

export interface OtcSummary {
  id: string;
  name: string;
  kind: OtcKind;
  season: string;
  status: OtcStatus;
  registrationOpen: boolean;
  teams: number;
  createdAt: string;
}

export const summaryOf = (t: OtcTournament): OtcSummary => ({
  id: t.id,
  name: t.name,
  kind: t.kind,
  season: t.season,
  status: t.status,
  registrationOpen: t.registrationOpen,
  teams: t.teams.length,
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
}

export interface OtcView {
  tournament: OtcTournament;
  rankings: OtcRankRow[];
  podium: { champion: number[]; finalist: number[] } | null;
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
      };
  return { tournament: pub, rankings: rankings(t), podium: podium(t), winners, me };
}
