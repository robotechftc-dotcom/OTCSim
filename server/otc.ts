/**
 * OTC (Online Tech Challenge) tournaments — the server half. Fork-only (docs/otc.md).
 *
 * The rules live in `src/net/otcTournament.ts` (pure, `npm run test:otc`). This file is the
 * plumbing and the PERMISSIONS around them:
 *
 *   Robotech (admin)  — `ADMIN_USER_IDS`: creates and deletes tournaments, names each one's
 *                       operators, adds teams directly (the national), and can do everything
 *                       below on any tournament.
 *   operator          — named per tournament: registrations, referees, format, schedule.
 *   referee           — named per tournament by its operator (the operator is a referee too):
 *                       starts, aborts, confirms and replays matches.
 *   team              — one account per team (its number from creation, its name the account's @username): applies, plays.
 *
 * REGIONALS BY STATE (0908, src/net/otcStates.ts): Robotech gives each regional a state and
 * each roster operator a list of states; a team account (`profiles.state`) enters only the
 * regionals of its state, and an operator is named only to regionals of hers.
 *
 * Storage: one JSON document per tournament (0900), changed only under a row lock; the room
 * codes it minted in `otc_codes`; the account's team is `profiles.team_number` + `handle` (0905).
 *
 * The ROOM side: a match is played in a server room whose code only the server hands out.
 * `otcAdmission` decides who may sit in it (the four scheduled team accounts, each on its own
 * alliance), and `otcOnMatchEnd` files what the room produced for the referee to confirm. The
 * room itself refuses bots, refuses a player's own START, and is started by a referee through
 * `OtcRoomControl` (server/index.ts wires it).
 */
import { randomInt } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { dbEnabled, q, tx } from './db/pool';
import { isErasedId } from './db/otcPrivacy';
import { addNotices, ensureProfile, getProfile, getProfileByUsername, getSuspension } from './db/repo';
import { verifyAuthToken } from './auth';
import { ADMIN_IDS } from './staff';
import { generateRoomCode } from '../src/net/roomCode';
import {
  OtcError,
  addTeamDirect,
  approve,
  bracketOf,
  confirmResult,
  findByCode,
  generateQuals,
  isOfficial,
  nacionalViewOf,
  syncFinal,
  type OtcNacionalView,
  type OtcQualifier,
  newTournament,
  recordRoomResult,
  register,
  reject,
  removeTeam,
  replayMatch,
  currentCaptain,
  selAbsent,
  selInvite,
  selRespond,
  selUndo,
  setOptions,
  setPeople,
  setRegistrationOpen,
  startSelection,
  summaryOf,
  teamOfUser,
  viewOf,
  winnerOf,
  withdraw,
  type OtcMatch,
  type OtcMe,
  type OtcPerson,
  type OtcSideResult,
  type OtcTournament,
  type OtcView,
} from '../src/net/otcTournament';
import { cleanAnnouncement, cleanUf, operatorPanel, type OtcAnnouncement, type OtcPanelResponse } from '../src/net/otcPanel';
import { cleanUfList, operatorStateRefusal, teamStateRefusal, tournamentState } from '../src/net/otcStates';
import type { Alliance } from '../src/types';
import type { MatchOutcome } from './room';

// ---------------------------------------------------------------------------------------
// the room bridge (server/index.ts registers it)
// ---------------------------------------------------------------------------------------

export interface OtcPresence {
  userId: string;
  name: string;
  alliance: Alliance;
  connected: boolean;
}

export interface OtcRoomState {
  /** 'lobby' while waiting, 'playing' while the match runs, 'done' on the results screen */
  phase: 'lobby' | 'playing' | 'done';
  players: OtcPresence[];
  /** seconds left on the match clock while playing */
  timeLeft?: number;
}

export interface OtcRoomControl {
  state(): OtcRoomState;
  /** referee START; null when started, else the reason in words. A room on a worker thread
   *  answers later (server/roomHost.ts), so callers await both of these. */
  start(): string | null | Promise<string | null>;
  /** referee ABORT / back to the lobby for a replay; nothing is filed */
  reset(): string | null | Promise<string | null>;
}

/** what a room enforces for a tournament match */
export interface OtcRoomPolicy {
  /** userId → the alliance that account must play on */
  roster: Record<string, Alliance>;
}

let roomAccess: (code: string) => OtcRoomControl | null = () => null;
export function setOtcRoomAccess(fn: (code: string) => OtcRoomControl | null): void {
  roomAccess = fn;
}

// ---------------------------------------------------------------------------------------
// storage
// ---------------------------------------------------------------------------------------

const TID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function newTournamentId(): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += TID_ALPHABET[Math.floor(Math.random() * TID_ALPHABET.length)];
  return s;
}

const isUniqueViolation = (e: unknown): boolean =>
  !!e && typeof e === 'object' && (e as { code?: unknown }).code === '23505';

type Query = Parameters<Parameters<typeof tx>[0]>[0];

/** who is changing a tournament and what goes in its audit trail (0911) */
interface Change {
  /** null: a match room filing its own result */
  by: Caller | null;
  op: string;
  /** the power required, checked again under the row lock (it may have been taken away since) */
  need?: 'admin' | 'operator' | 'referee';
  /** what it is done to: a match id, an account id, a team number */
  target?: string | number | null;
  /** the part of the document this operation is about, read before and after it */
  snap?: (t: OtcTournament) => unknown;
}

const roleOf = (t: OtcTournament | null, c: Caller | null): string => {
  if (!c) return 'sala';
  if (c.admin) return 'robotech';
  if (t && isOperator(t, c)) return 'operadora';
  return t && isReferee(t, c) ? 'arbitro' : 'equipe';
};

/** one audit row, in the caller's transaction: no change without its row, no row without its change */
async function audit(
  query: Query,
  e: { tid: string | null; by: Caller | null; role: string; op: string; target?: string | number | null; detail?: unknown },
): Promise<void> {
  await query(
    'insert into otc_audit (tournament_id, actor_id, actor_role, op, target, detail) values ($1, $2, $3, $4, $5, $6::jsonb)',
    [
      e.tid,
      e.by?.userId ?? 'sala',
      e.role,
      e.op,
      e.target === undefined || e.target === null ? null : String(e.target).slice(0, 80),
      JSON.stringify(e.detail ?? {}),
    ],
  );
}

/**
 * Change one tournament atomically: lock its row, check the caller's power, run `fn` on the
 * document, record every room code `fn` minted, write it back and log it. A code collision
 * rolls everything back and retries.
 */
async function mutate(
  id: string,
  how: Change,
  fn: (t: OtcTournament, newCode: () => string) => void,
  /** runs first, in the same transaction (the one-official-regional check takes its lock here) */
  pre?: (query: Query, t: OtcTournament) => Promise<void>,
): Promise<OtcTournament> {
  for (let attempt = 0; ; attempt++) {
    try {
      const done = await tx(async (query) => {
        const rows = await query<{ doc: OtcTournament }>('select doc from otc_tournaments where id = $1 for update', [id]);
        if (!rows.length) throw new OtcError('Torneio não encontrado.');
        const t = rows[0].doc;
        if (how.need === 'admin' && !how.by?.admin) deny();
        if (how.need === 'operator' && !isOperator(t, how.by)) deny();
        if (how.need === 'referee' && !isReferee(t, how.by)) deny();
        const role = roleOf(t, how.by);
        // serialized now: `fn` changes the document in place
        const before = how.snap ? JSON.stringify(how.snap(t) ?? null) : null;
        if (pre) await pre(query, t);
        const minted: string[] = [];
        fn(t, () => {
          const c = generateRoomCode();
          minted.push(c);
          return c;
        });
        // an official tournament that just ended records its final classification
        syncFinal(t, new Date().toISOString());
        for (const c of minted) await query('insert into otc_codes (code, tournament_id) values ($1, $2)', [c, id]);
        await query('update otc_tournaments set doc = $2, updated_at = now() where id = $1', [id, JSON.stringify(t)]);
        const detail = before === null ? {} : { before: JSON.parse(before) as unknown, after: how.snap!(t) ?? null };
        await audit(query, { tid: id, by: how.by, role, op: how.op, target: how.target, detail });
        return t;
      });
      forget(id);
      return done;
    } catch (e) {
      if (isUniqueViolation(e) && attempt < 4) continue;
      throw e;
    }
  }
}

async function getTournament(id: string): Promise<OtcTournament | null> {
  const rows = await q<{ doc: OtcTournament }>('select doc from otc_tournaments where id = $1', [id]);
  const t = rows[0]?.doc ?? null;
  return t && t.v === 2 ? t : null;
}

async function allTournaments(): Promise<OtcTournament[]> {
  const rows = await q<{ doc: OtcTournament }>('select doc from otc_tournaments order by created_at desc limit 300');
  return rows.map((r) => r.doc).filter((t) => t.v === 2);
}

/**
 * THE PUBLIC PAGES' READS, held for a moment. An open tournament page asks every 5 s and the list
 * every 15 s, signed in or not, and each answer reads whole documents: with a school or two
 * watching, that is hundreds of identical reads a second. One read serves everyone who asks within
 * the window. Any write through `mutate` drops it, so a change shows at once; operations never use
 * it (they read the row itself). The documents are shared between requests: READ ONLY.
 */
const READ_MS = 2_000;
const docReads = new Map<string, { at: number; doc: Promise<OtcTournament | null> }>();
let listRead: { at: number; docs: Promise<OtcTournament[]> } | null = null;

function forget(id: string): void {
  docReads.delete(id);
  listRead = null;
}

function readTournament(id: string): Promise<OtcTournament | null> {
  const now = Date.now();
  const hit = docReads.get(id);
  if (hit && now - hit.at < READ_MS) return hit.doc;
  if (docReads.size >= 200) docReads.clear(); // made-up ids must not grow it
  const doc = getTournament(id);
  const entry = { at: now, doc };
  docReads.set(id, entry);
  doc.catch(() => docReads.get(id) === entry && docReads.delete(id));
  return doc;
}

function readAll(): Promise<OtcTournament[]> {
  const now = Date.now();
  if (listRead && now - listRead.at < READ_MS) return listRead.docs;
  const entry = { at: now, docs: allTournaments() };
  listRead = entry;
  entry.docs.catch(() => {
    if (listRead === entry) listRead = null;
  });
  return entry.docs;
}

// ---------------------------------------------------------------------------------------
// official tournaments: one official REGIONAL per account per season, and the Nacional
// ---------------------------------------------------------------------------------------

/**
 * ONE OFFICIAL REGIONAL PER SEASON (owner, 2026-12-19). The season is the tournament
 * document's own `season` ("2026-27"), set when Robotech creates it: that is what a regional
 * belongs to, and it is not the game's season registry (`src/seasons.ts`) nor a ranked period.
 * Friendlies do not count, and neither does the Nacional (a team that qualifies in its
 * regional must be able to play it). Counts an account's live application (pending or
 * approved) or place in another official regional of the same season, by ACCOUNT and by TEAM
 * NUMBER (one team cannot enter twice through two accounts).
 *
 * Runs inside the writing transaction, under a transaction-level advisory lock on the season,
 * so two applications racing into two different regionals cannot both pass.
 */
async function assertNoOtherOfficial(
  query: Query,
  t: OtcTournament,
  userId: string,
  number: number,
): Promise<void> {
  if (t.kind !== 'regional' || !isOfficial(t)) return;
  await query('select pg_advisory_xact_lock(hashtext($1))', [`otc-official:${t.season}`]);
  const rows = await query<{ doc: OtcTournament }>(
    `select doc from otc_tournaments
      where id <> $1 and doc->>'kind' = 'regional' and (doc->>'official')::boolean is true and doc->>'season' = $2`,
    [t.id, t.season],
  );
  for (const { doc: o } of rows) {
    const inReg = o.registrations.some((r) => r.status !== 'rejected' && (r.userId === userId || r.number === number));
    const inTeams = o.teams.some((x) => x.userId === userId || x.number === number);
    if (inReg || inTeams) {
      throw new OtcError(
        `A equipe ${number} já está no regional oficial "${o.name}" da temporada ${t.season}. ` +
          'Cada equipe disputa um só regional oficial por temporada (amistosos não contam).',
      );
    }
  }
}

/**
 * REGIONALS BY STATE (owner, 2026-12-20): a regional with a state admits only team accounts of
 * that state (`profiles.state`, 0906). Read inside the writing transaction, like the official
 * limit above, so a regional whose state Robotech just changed is judged by the new one. The
 * Nacional and a regional with no state (written before this) are open to every state.
 */
async function assertTeamState(
  query: Query,
  t: OtcTournament,
  userId: string,
  who: 'self' | { number: number; name: string },
): Promise<void> {
  if (!tournamentState(t)) return;
  const rows = await query<{ state: string | null }>('select state from profiles where user_id = $1', [userId]);
  const refusal = teamStateRefusal(t, rows[0]?.state ?? null, who);
  if (refusal) throw new OtcError(refusal);
}

/** the account's state (`profiles.state`, 0906), or null */
async function accountState(userId: string): Promise<string | null> {
  const rows = await q<{ state: string | null }>('select state from profiles where user_id = $1', [userId]);
  return cleanUf(rows[0]?.state ?? null);
}

/**
 * Each operator's states, the UNION of her roster entries across organizers (0908). An account
 * on no roster, or whose entries have no state, maps to [] = not restricted.
 */
async function operatorStates(ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const rows = await q<{ operator_id: string; states: string[] | null }>(
    'select operator_id, states from otc_operator_roster where operator_id = any($1)',
    [ids],
  );
  for (const r of rows) {
    const cur = out.get(r.operator_id) ?? [];
    out.set(r.operator_id, cleanUfList([...cur, ...(r.states ?? [])]) ?? cur);
  }
  return out;
}

/** refuse naming an operator to a regional outside her states */
async function assertOperatorStates(t: Pick<OtcTournament, 'kind' | 'state'>, people: OtcPerson[]): Promise<void> {
  if (!tournamentState(t)) return;
  const states = await operatorStates(people.map((p) => p.userId));
  for (const p of people) {
    const refusal = operatorStateRefusal(t, { name: p.name, states: states.get(p.userId) ?? [] });
    if (refusal) throw new OtcError(refusal);
  }
}

/** a regional's state from a request: null for "none sent" (an older client), else a valid UF or an error */
function regionalStateOf(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const uf = cleanUf(raw);
  if (!uf) throw new OtcError('Estado do regional inválido.');
  return uf;
}

async function revealAtOf(season: string): Promise<string | null> {
  const rows = await q<{ reveal_at: Date | string }>('select reveal_at from otc_nacional_reveal where season = $1', [season]);
  if (!rows[0]) return null;
  const v = rows[0].reveal_at;
  return (v instanceof Date ? v : new Date(v)).toISOString();
}

const stripIds = (qs: OtcQualifier[] | null): OtcQualifier[] | null => (qs ? qs.map((x) => ({ ...x, userId: '' })) : null);

/**
 * One season's Nacional for this caller. Before Robotech's reveal date the qualifier list is
 * NOT sent to anyone but Robotech; account ids are never sent to anyone but Robotech. `mine` says
 * whether the caller's account qualified, and is just as hidden.
 */
async function nacionalFor(
  season: string,
  c: Caller | null,
  all?: OtcTournament[],
): Promise<OtcNacionalView & { mine: boolean | null }> {
  const list = all ?? (await readAll());
  const v = nacionalViewOf(season, list, await revealAtOf(season), Date.now(), !!c?.admin);
  const mine = v.qualifiers && c ? v.qualifiers.some((x) => x.userId === c.userId) : null;
  return { ...v, qualifiers: c?.admin ? v.qualifiers : stripIds(v.qualifiers), mine };
}

/** seasons with an official tournament or a reveal date, newest first */
async function nacionalSeasons(all: OtcTournament[]): Promise<string[]> {
  const set = new Set(all.filter(isOfficial).map((t) => t.season));
  for (const r of await q<{ season: string }>('select season from otc_nacional_reveal')) set.add(r.season);
  return [...set].sort().reverse();
}

async function tournamentOfCode(code: string): Promise<OtcTournament | null> {
  const rows = await q<{ tournament_id: string }>('select tournament_id from otc_codes where code = $1', [code.toUpperCase()]);
  return rows.length ? getTournament(rows[0].tournament_id) : null;
}

export interface OtcAccountTeam {
  number: number;
  name: string;
}

/**
 * THE ACCOUNT IS THE TEAM (0905, owner 2026-12-19): the number is the one the account was given
 * at creation (`profiles.team_number`, 00001…99999 in creation order) and the name is the
 * USERNAME the account chose at its first sign-in (`UsernameGate`), falling back to the display
 * name for a legacy account that has none yet. Nothing a client sends here changes either. `otc_team_accounts` (0901) is no longer
 * read; tournaments already copy number + name into each registration.
 */
async function accountTeam(userId: string): Promise<OtcAccountTeam | null> {
  const rows = await q<{ number: number | null; name: string }>('select team_number as number, coalesce(username, handle) as name from profiles where user_id = $1', [userId]);
  const r = rows[0];
  return r && typeof r.number === 'number' && r.number > 0 ? { number: r.number, name: r.name.slice(0, 40) } : null;
}

// ---------------------------------------------------------------------------------------
// presence: which teams have the tournament page open (alliance selection)
// ---------------------------------------------------------------------------------------

/** a team page pings every few seconds; seen within this window = online */
const ONLINE_MS = 20_000;
const seen = new Map<string, Map<number, number>>();

function markSeen(tid: string, team: number): void {
  let m = seen.get(tid);
  if (!m) seen.set(tid, (m = new Map()));
  m.set(team, Date.now());
}

function onlineTeams(tid: string): number[] {
  const m = seen.get(tid);
  if (!m) return [];
  const now = Date.now();
  const out: number[] = [];
  for (const [team, at] of m) {
    if (now - at <= ONLINE_MS) out.push(team);
    else m.delete(team);
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// who is asking
// ---------------------------------------------------------------------------------------

interface Caller {
  userId: string;
  name: string;
  admin: boolean;
}

/** TEST SEAM: who is asking, decided by a test harness instead of a token (never set in production) */
let callerOverride: ((req: IncomingMessage) => Caller | null) | null = null;
export function setOtcCallerForTest(fn: ((req: IncomingMessage) => Caller | null) | null): void {
  callerOverride = fn;
}

async function callerOf(req: IncomingMessage): Promise<Caller | null> {
  if (callerOverride) return callerOverride(req);
  const auth = req.headers['authorization'];
  const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : undefined;
  if (!token) return null;
  const u = await verifyAuthToken(token).catch(() => null);
  if (!u) return null;
  return { userId: u.userId, name: u.handle || 'Conta', admin: ADMIN_IDS.has(u.userId) };
}

const isOperator = (t: OtcTournament, c: Caller | null): boolean =>
  !!c && (c.admin || t.operators.some((p) => p.userId === c.userId));
const isReferee = (t: OtcTournament, c: Caller | null): boolean =>
  isOperator(t, c) || (!!c && t.referees.some((p) => p.userId === c.userId));

function meOf(t: OtcTournament, c: Caller | null, state?: string | null): OtcMe {
  return {
    signedIn: !!c,
    admin: !!c?.admin,
    operator: isOperator(t, c),
    referee: isReferee(t, c),
    team: c ? (teamOfUser(t, c.userId) ?? null) : null,
    registration: c ? (t.registrations.find((r) => r.userId === c.userId) ?? null) : null,
    state: state ?? null,
  };
}

/**
 * What this caller reads of one tournament. `viewOf` already strips the teams' and applicants'
 * account ids; the operators' and referees' go here, for the same reason: a visitor needs the
 * names, and an account id is nobody else's business.
 */
function viewFor(t: OtcTournament, c: Caller | null, state: string | null): OtcView {
  const v = viewOf(t, meOf(t, c, state));
  if (isOperator(t, c)) return v;
  const noIds = (ps: OtcPerson[]): OtcPerson[] => ps.map((p) => ({ ...p, userId: '' }));
  return { ...v, tournament: { ...v.tournament, operators: noIds(t.operators), referees: noIds(t.referees) } };
}

/**
 * The name other people see for this caller. Never the token's: a token with no name carries the
 * account's E-MAIL there (server/auth.ts), and this ends up in public results and in inboxes.
 */
async function publicName(c: Caller, fallback: string): Promise<string> {
  const p = await getProfile(c.userId).catch(() => null);
  const name = p?.handle && !p.handle.includes('@') ? p.handle : p?.username ? `@${p.username}` : '';
  return name || fallback;
}

/** a match's result as the audit trail keeps it: the numbers, no names */
const matchSnap =
  (id: string) =>
  (t: OtcTournament): unknown => {
    const m = t.matches.find((x) => x.id === id);
    if (!m) return null;
    const r = m.result;
    return { status: m.status, ...(r ? { red: r.red, blue: r.blue, noShow: r.noShow, cards: r.cards, manual: !!r.manual } : {}) };
  };
const regSnap =
  (userId: string) =>
  (t: OtcTournament): unknown => {
    const r = t.registrations.find((x) => x.userId === userId);
    return r ? { number: r.number, status: r.status } : null;
  };
const stageSnap = (t: OtcTournament): unknown => ({ status: t.status, teams: t.teams.length, matches: t.matches.length });
const selSnap = (t: OtcTournament): unknown =>
  t.selection && { formed: t.selection.formed, declined: t.selection.declined, absent: t.selection.absent, invite: t.selection.invite?.team ?? null };

/**
 * Does every PLAYED playoff match still have the alliances the bracket puts in it? A correction
 * that flips an earlier winner would leave later results standing between alliances that should
 * never have met, and an official champion decided by them.
 */
function bracketHolds(t: OtcTournament): boolean {
  const out = new Map<number, { W: number; L: number }>();
  const played = t.matches.filter((m) => m.stage === 'playoff' && m.seeds && m.slot !== undefined && m.status !== 'scheduled');
  for (const m of played) {
    const w = winnerOf(t, m);
    if (w !== 'red' && w !== 'blue') continue;
    const [r, b] = m.seeds!;
    out.set(m.slot!, w === 'red' ? { W: r, L: b } : { W: b, L: r });
  }
  const seedOf = (src: string): number | undefined =>
    src[0] === 'A' ? Number(src.slice(1)) : out.get(Number(src.slice(1)))?.[src[0] as 'W' | 'L'];
  const defs = new Map(bracketOf(t).map((d) => [d.n, d]));
  return played.every((m) => {
    const d = defs.get(m.slot!);
    return !!d && seedOf(d.red) === m.seeds![0] && seedOf(d.blue) === m.seeds![1];
  });
}

/** in an OFFICIAL tournament a referee does not rule on their own team's match (the operator does) */
function assertNotOwnMatch(t: OtcTournament, m: OtcMatch | undefined, c: Caller): void {
  if (!m || !isOfficial(t) || isOperator(t, c)) return;
  const mine = teamOfUser(t, c.userId)?.number;
  if (mine !== undefined && (m.red.includes(mine) || m.blue.includes(mine))) {
    throw new OtcError('Em torneio oficial, o árbitro não decide a partida da própria equipe. Peça à operadora ou a outro árbitro.');
  }
}

const deny = (): never => {
  throw new OtcError('Sua conta não tem permissão para isso neste torneio.');
};

/** "@username" or "username" → a person, or an error naming who was not found */
async function peopleOf(raw: unknown): Promise<OtcPerson[]> {
  const names = (Array.isArray(raw) ? raw : String(raw ?? '').split(/[\s,;]+/))
    .map((s) => String(s).trim().replace(/^@/, '').toLowerCase())
    .filter(Boolean)
    .slice(0, 20);
  const out: OtcPerson[] = [];
  for (const n of names) {
    const p = await getProfileByUsername(n);
    if (!p) throw new OtcError(`Não existe conta com o usuário @${n}.`);
    out.push({ userId: p.userId, name: p.username ? `@${p.username}` : p.handle });
  }
  return out;
}

const personOfRow = (r: { user_id: string; username: string | null; handle: string }): OtcPerson => ({
  userId: r.user_id,
  name: r.username ? `@${r.username}` : r.handle,
});

/** account ids (picked from a roster) → people, in the order given; an unknown id is an error */
async function peopleByIds(raw: unknown): Promise<OtcPerson[]> {
  const ids = [...new Set((Array.isArray(raw) ? raw : []).map((s) => String(s).trim()).filter(Boolean))].slice(0, 20);
  if (!ids.length) return [];
  const rows = await q<{ user_id: string; username: string | null; handle: string }>(
    'select user_id, username, handle from profiles where user_id = any($1)',
    [ids],
  );
  const by = new Map(rows.map((r) => [r.user_id, personOfRow(r)]));
  return ids.map((id) => {
    const p = by.get(id);
    if (!p) throw new OtcError('Uma das operadoras escolhidas não existe mais. Atualize a página.');
    return p;
  });
}

/**
 * A roster operator: the account and the states she runs (0908; [] = none set). `state` is the
 * first of them, for an older client that shows one (0904).
 */
type RosterOperator = OtcPerson & { state: string | null; states: string[] };

/** the organizer's registered operators (0902), oldest first */
async function operatorRoster(ownerId: string): Promise<RosterOperator[]> {
  const rows = await q<{ user_id: string; username: string | null; handle: string; states: string[] | null }>(
    `select p.user_id, p.username, p.handle, r.states
       from otc_operator_roster r join profiles p on p.user_id = r.operator_id
      where r.owner_id = $1
      order by r.added_at, p.user_id
      limit 100`,
    [ownerId],
  );
  return rows.map((r) => {
    const states = cleanUfList(r.states ?? []) ?? [];
    return { ...personOfRow(r), state: states[0] ?? null, states };
  });
}

/** write one roster entry's states (and the 0904 `state` column, as the first of them) */
async function setRosterStates(c: Caller, op: string, operatorId: string, states: string[]): Promise<void> {
  await tx(async (query) => {
    await query('update otc_operator_roster set states = $3, state = $4 where owner_id = $1 and operator_id = $2', [
      c.userId,
      operatorId,
      states,
      states[0] ?? null,
    ]);
    await audit(query, { tid: null, by: c, role: 'robotech', op, target: operatorId, detail: { states } });
  });
}

/**
 * Is this account a STATE OPERATOR (on any organizer's roster), and which states? The union of
 * her entries (0908), in BR_STATES order; `state` is the first, for an older client. Null when
 * it is on no roster.
 */
async function stateOperatorOf(userId: string): Promise<PanelAccess | null> {
  const rows = await q<{ states: string[] | null }>('select states from otc_operator_roster where operator_id = $1', [userId]);
  if (!rows.length) return null;
  const states = cleanUfList(rows.flatMap((r) => r.states ?? [])) ?? [];
  return { state: states[0] ?? null, states };
}

type PanelAccess = { state: string | null; states: string[] };

/** who may open the state panel: Robotech, or an operator on a roster */
async function panelAccess(c: Caller | null): Promise<PanelAccess | null> {
  if (!c) return null;
  const s = await stateOperatorOf(c.userId);
  if (s) return s;
  return c.admin ? { state: null, states: [] } : null;
}

/** the tournaments the panel covers: the ones this account operates; every one for Robotech */
async function panelTournaments(c: Caller): Promise<OtcTournament[]> {
  const all = await allTournaments();
  return c.admin ? all : all.filter((t) => t.operators.some((p) => p.userId === c.userId));
}

async function announcementsOf(c: Caller): Promise<OtcAnnouncement[]> {
  const rows = await q<{
    id: string;
    tournament_id: string | null;
    tournament_name: string | null;
    author: string | null;
    message: string;
    recipients: number;
    created_at: string | Date;
  }>(
    `select a.id::text as id, a.tournament_id, a.tournament_name,
            coalesce('@' || p.username, p.handle) as author, a.message, a.recipients, a.created_at
       from otc_announcements a left join profiles p on p.user_id = a.author_id
      where $2::boolean or a.author_id = $1
      order by a.created_at desc, a.id desc
      limit 50`,
    [c.userId, c.admin],
  );
  return rows.map((r) => ({
    id: r.id,
    tournamentId: r.tournament_id,
    tournamentName: r.tournament_name,
    author: r.author ?? 'Conta',
    message: r.message,
    recipients: Number(r.recipients),
    at: new Date(r.created_at).toISOString(),
  }));
}

async function panelOf(c: Caller, access: PanelAccess): Promise<OtcPanelResponse> {
  return {
    me: { name: c.name, admin: c.admin, state: access.state, states: access.states },
    panel: operatorPanel(await panelTournaments(c)),
    announcements: await announcementsOf(c),
  };
}

/**
 * Who operates: the picked account ids when the client sent them (the roster picker), else the
 * typed @usernames (older clients, and the tournaments made before the roster existed).
 */
const operatorsFrom = (ids: unknown, usernames: unknown): Promise<OtcPerson[]> =>
  Array.isArray(ids) ? peopleByIds(ids) : peopleOf(usernames);

// ---------------------------------------------------------------------------------------
// rooms
// ---------------------------------------------------------------------------------------

/**
 * May this account sit in room `code`? `null` when the code is not a tournament room (the
 * ordinary custom-room rules apply). Otherwise the verdict, and for an allowed seat the policy
 * the room enforces: every scheduled team account on its own alliance.
 */
export async function otcAdmission(
  code: string,
  userId: string | null,
): Promise<null | { ok: false; message: string } | { ok: true; policy: OtcRoomPolicy }> {
  if (!dbEnabled) return null;
  const t = await tournamentOfCode(code);
  if (!t) return null;
  const m = findByCode(t, code);
  if (!m) return null;
  if (m.status !== 'scheduled') return { ok: false, message: `A partida ${m.id} já foi jogada.` };
  const roster: Record<string, Alliance> = {};
  for (const side of ['red', 'blue'] as const) {
    for (const n of m[side]) {
      const team = t.teams.find((x) => x.number === n);
      if (team?.userId) roster[team.userId] = side;
    }
  }
  if (!userId) return { ok: false, message: 'Entre na conta da sua equipe para jogar esta partida.' };
  if (!roster[userId]) {
    return { ok: false, message: `A partida ${m.id} é das equipes ${[...m.red, ...m.blue].join(', ')}. Só elas entram como pilotos.` };
  }
  return { ok: true, policy: { roster } };
}

/**
 * A room finished a match. If it is a tournament match, file what it produced for the referee.
 * Never throws into the caller (the room's own persistence runs regardless).
 */
export async function otcOnMatchEnd(code: string, o: MatchOutcome): Promise<void> {
  if (!dbEnabled) return;
  try {
    const t0 = await tournamentOfCode(code);
    if (!t0) return;
    const flags: string[] = [];
    if ((o.game ?? 'decode') !== 'biobuzz') flags.push(`Jogo errado na sala (${o.game ?? 'decode'}).`);
    if (o.bots) flags.push('Um bot jogou nessa sala.');
    const present = new Set(o.participants.map((p) => p.userId).filter(Boolean) as string[]);
    const stat = (a: Alliance): OtcSideResult => ({
      score: o.result.score[a],
      noFoul: o.otcStats?.[a].noFoul ?? o.result.score[a],
      tips: o.otcStats?.[a].tips ?? 0,
      auto: o.otcStats?.[a].auto ?? 0,
      bonusRp: o.otcStats?.[a].bonusRp ?? 0,
    });
    const mid = findByCode(t0, code)?.id ?? '';
    const t = await mutate(t0.id, { by: null, op: 'roomResult', target: mid, snap: matchSnap(mid) }, (doc) => {
      const m = findByCode(doc, code);
      if (!m) return;
      const noShow = [...m.red, ...m.blue].filter((n) => {
        const team = doc.teams.find((x) => x.number === n);
        return !team || !present.has(team.userId);
      });
      recordRoomResult(doc, code, {
        red: stat('red'),
        blue: stat('blue'),
        noShow,
        players: o.participants.map((p) => ({ side: p.alliance, name: (p.handle ?? '').slice(0, 40) })),
        flags,
        at: new Date().toISOString(),
      });
    });
    const m = findByCode(t, code);
    console.log(`[otc] ${t.id} ${m?.id ?? '?'} (${code}): ${o.result.score.red}-${o.result.score.blue} → ${m?.status ?? 'ignored'}`);
  } catch (e) {
    console.error('[otc] could not file result for room', code, e);
  }
}

// ---------------------------------------------------------------------------------------
// operations
// ---------------------------------------------------------------------------------------

type Body = Record<string, unknown>;

/** announcements one operator may send per hour (each one lands in every team's inbox) */
const ANNOUNCE_PER_HOUR = 20;

async function act(c: Caller, body: Body): Promise<unknown> {
  const op = String(body.op ?? '');
  const id = String(body.id ?? '');
  const match = String(body.match ?? '');
  const now = (): string => new Date().toISOString();

  // ---- the account itself ----
  if (op === 'setTeam') {
    // KEPT for an older client, which still shows the "Minha equipe" form: the number and the
    // name it sends are IGNORED (the account is the team, see `accountTeam`), and the answer is
    // the team the account really is, so the form shows the truth after Salvar.
    await ensureProfile(c.userId, c.name);
    return { team: await accountTeam(c.userId) };
  }

  // ---- Robotech only ----
  // the organizer's operator roster: registered once, picked from when creating a tournament
  if (op === 'operatorRoster') {
    if (!c.admin) deny();
    return { operators: await operatorRoster(c.userId) };
  }
  if (op === 'addRosterOperator') {
    if (!c.admin) deny();
    const [p] = await peopleOf([body.username]);
    if (!p) throw new OtcError('Informe o @usuário da operadora.');
    // states are optional here (an older client sends none, or one `state`); an invalid one is
    // an error. Re-adding with none keeps what she had.
    let states: string[] | null = null;
    if (Array.isArray(body.states)) {
      states = cleanUfList(body.states);
      if (!states) throw new OtcError('Estado inválido.');
    } else if (body.state !== undefined && body.state !== '' && body.state !== null) {
      const uf = cleanUf(body.state);
      if (!uf) throw new OtcError('Estado inválido.');
      states = [uf];
    }
    await ensureProfile(c.userId, c.name);
    await tx(async (query) => {
      await query(
        `insert into otc_operator_roster (owner_id, operator_id, state, states) values ($1, $2, $3, coalesce($4::text[], '{}'))
         on conflict (owner_id, operator_id) do update
           set states = coalesce($4::text[], otc_operator_roster.states),
               state = coalesce($3, otc_operator_roster.state)`,
        [c.userId, p.userId, states?.[0] ?? null, states?.length ? states : null],
      );
      await audit(query, { tid: null, by: c, role: 'robotech', op, target: p.userId, detail: { states } });
    });
    return { operators: await operatorRoster(c.userId) };
  }
  if (op === 'setRosterStates') {
    // Robotech assigns an operator's states (0908); [] clears them
    if (!c.admin) deny();
    const states = cleanUfList(body.states);
    if (!states) throw new OtcError('Estado inválido.');
    await setRosterStates(c, op, String(body.userId ?? ''), states);
    return { operators: await operatorRoster(c.userId) };
  }
  if (op === 'setRosterState') {
    // KEPT for an older client, which shows one state: it replaces the whole list with it
    if (!c.admin) deny();
    const state = body.state === '' || body.state === null || body.state === undefined ? null : cleanUf(body.state);
    if (body.state !== '' && body.state !== null && body.state !== undefined && !state) throw new OtcError('Estado inválido.');
    await setRosterStates(c, op, String(body.userId ?? ''), state ? [state] : []);
    return { operators: await operatorRoster(c.userId) };
  }

  // ---- the state panel ----
  if (op === 'announce') {
    const access = await panelAccess(c);
    if (!access) return deny();
    const message = cleanAnnouncement(body.message);
    if (!message) throw new OtcError('Escreva o comunicado.');
    const mine = await panelTournaments(c);
    const tid = typeof body.tournamentId === 'string' && body.tournamentId ? body.tournamentId : null;
    const targets = tid ? mine.filter((t) => t.id === tid) : mine;
    if (tid && !targets.length) deny();
    // every team account with a live place or application in the targets, once
    const to = new Set<string>();
    for (const t of targets) for (const r of t.registrations) if (r.status !== 'rejected' && r.userId) to.add(r.userId);
    if (!to.size) throw new OtcError('Nenhuma equipe inscrita para receber este comunicado.');
    const tname = tid ? targets[0].name : null;
    await ensureProfile(c.userId, c.name);
    if (!c.admin) {
      const [{ n }] = await q<{ n: number }>(
        "select count(*)::int as n from otc_announcements where author_id = $1 and created_at > now() - interval '1 hour'",
        [c.userId],
      );
      if (n >= ANNOUNCE_PER_HOUR) throw new OtcError('Muitos comunicados na última hora. Espere um pouco para mandar outro.');
    }
    const from = await publicName(c, 'Organização');
    await tx(async (query) => {
      const sent = await addNotices(
        [...to].map((userId) => ({ userId, kind: 'otc.announce', data: { tournament: tname, from }, message })),
        query,
      );
      await query(
        'insert into otc_announcements (author_id, tournament_id, tournament_name, message, recipients) values ($1, $2, $3, $4, $5)',
        [c.userId, tid, tname, message, sent],
      );
      await audit(query, { tid, by: c, role: c.admin ? 'robotech' : 'operadora', op, detail: { recipients: sent } });
    });
    return panelOf(c, access);
  }
  if (op === 'removeRosterOperator') {
    if (!c.admin) deny();
    const target = String(body.userId ?? '');
    await tx(async (query) => {
      await query('delete from otc_operator_roster where owner_id = $1 and operator_id = $2', [c.userId, target]);
      await audit(query, { tid: null, by: c, role: 'robotech', op, target });
    });
    return { operators: await operatorRoster(c.userId) };
  }
  if (op === 'create') {
    if (!c.admin) deny();
    for (let attempt = 0; ; attempt++) {
      const t = newTournament(
        newTournamentId(),
        String(body.name ?? ''),
        {
          // `type` (this client): 'regional-amistoso' | 'regional-oficial' | 'nacional-oficial'.
          // An older client sends only `kind`: a regional is then a friendly.
          kind: typeof body.type === 'string' ? (body.type.startsWith('nacional') ? 'nacional' : 'regional') : body.kind,
          official: body.type === 'regional-oficial' || body.official === true,
          season: body.season,
          matchesPerTeam: body.matchesPerTeam as number | undefined,
        },
        now(),
      );
      // a regional's state (this client always sends one; an older client none: open to all)
      if (t.kind === 'regional') t.state = regionalStateOf(body.state);
      if (body.operatorIds !== undefined || body.operators !== undefined) {
        const people = await operatorsFrom(body.operatorIds, body.operators);
        await assertOperatorStates(t, people);
        setPeople(t, 'operators', people);
      }
      try {
        await tx(async (query) => {
          await query('insert into otc_tournaments (id, doc) values ($1, $2)', [t.id, JSON.stringify(t)]);
          await audit(query, {
            tid: t.id, by: c, role: 'robotech', op,
            detail: { name: t.name, kind: t.kind, official: isOfficial(t), season: t.season, state: t.state ?? null, operators: t.operators.map((x) => x.userId) },
          });
        });
        forget(t.id);
        return viewFor(t, c, await accountState(c.userId));
      } catch (e) {
        if (isUniqueViolation(e) && attempt < 4) continue;
        throw e;
      }
    }
  }

  if (op === 'setReveal') {
    // Robotech sets (or clears) when a season's Nacional qualifier list becomes public
    if (!c.admin) deny();
    const season = String(body.season ?? '').trim();
    if (!/^\d{4}-\d{2}$/.test(season)) throw new OtcError('Temporada no formato 2026-27.');
    const raw = String(body.revealAt ?? '').trim();
    const ms = raw ? Date.parse(raw) : null;
    if (ms !== null && !Number.isFinite(ms)) throw new OtcError('Data de revelação inválida.');
    const old = await revealAtOf(season);
    await tx(async (query) => {
      if (ms === null) await query('delete from otc_nacional_reveal where season = $1', [season]);
      else await query(
        `insert into otc_nacional_reveal (season, reveal_at, set_by) values ($1, $2, $3)
         on conflict (season) do update set reveal_at = excluded.reveal_at, set_by = excluded.set_by, updated_at = now()`,
        [season, new Date(ms).toISOString(), c.userId],
      );
      await audit(query, {
        tid: null, by: c, role: 'robotech', op, target: season,
        detail: { before: old, after: ms === null ? null : new Date(ms).toISOString() },
      });
    });
    return nacionalFor(season, c);
  }

  const t0 = await getTournament(id);
  if (!t0) throw new OtcError('Torneio não encontrado.');
  const myState = await accountState(c.userId);
  const view = (t: OtcTournament): unknown => ({ ...viewFor(t, c, myState), online: onlineTeams(t.id) });
  const myTeam = teamOfUser(t0, c.userId)?.number ?? null;

  switch (op) {
    case 'delete':
      if (!c.admin) deny();
      await tx(async (query) => {
        await query('delete from otc_tournaments where id = $1', [id]);
        await audit(query, { tid: id, by: c, role: 'robotech', op, detail: { name: t0.name, official: isOfficial(t0), season: t0.season, stage: stageSnap(t0) } });
      });
      forget(id);
      return { ok: true };
    case 'setOperators': {
      if (!c.admin) deny();
      const people = await operatorsFrom(body.userIds, body.usernames);
      await assertOperatorStates(t0, people);
      return view(await mutate(id, { by: c, op, need: 'admin', snap: (t) => t.operators.map((x) => x.userId) }, (t) => setPeople(t, 'operators', people)));
    }
    case 'setState': {
      // Robotech sets (or changes) a REGIONAL's state. Teams already in stay (staff can remove
      // them); every registration, approval and direct entry from now on is judged by the new one.
      if (!c.admin) deny();
      if (t0.kind !== 'regional') throw new OtcError('O Nacional é aberto a todos os estados.');
      const uf = regionalStateOf(body.state);
      if (!uf) throw new OtcError('Escolha o estado do regional.');
      await assertOperatorStates({ kind: t0.kind, state: uf }, t0.operators);
      return view(
        await mutate(id, { by: c, op, need: 'admin', target: uf, snap: (t) => t.state ?? null }, (t) => {
          t.state = uf;
        }),
      );
    }
    case 'addTeam': {
      if (!c.admin) deny();
      const [p] = await peopleOf([body.username]);
      if (!p) throw new OtcError('Informe o @usuário da equipe.');
      // the team is the ACCOUNT's (number from creation, name = its @username); a number or
      // name an older client still sends is ignored
      const team = await accountTeam(p.userId);
      if (!team) throw new OtcError('Essa conta ainda não tem número de equipe.');
      return view(
        await mutate(
          id,
          { by: c, op, need: 'admin', target: p.userId, snap: regSnap(p.userId) },
          (t) => addTeamDirect(t, p.userId, team, now()),
          async (query, t) => {
            await assertTeamState(query, t, p.userId, team);
            await assertNoOtherOfficial(query, t, p.userId, team.number);
          },
        ),
      );
    }
    case 'addQualifiers': {
      // the official Nacional: every qualified team enters at once, after the reveal
      if (!c.admin) deny();
      if (t0.kind !== 'nacional' || !isOfficial(t0)) throw new OtcError('Só o Nacional oficial recebe os classificados.');
      const nv = await nacionalFor(t0.season, null);
      if (!nv.revealed) throw new OtcError('A lista de classificados ainda não foi revelada. Defina a data de revelação primeiro.');
      const qs = nacionalViewOf(t0.season, await allTournaments(), nv.revealAt, Date.now(), true).qualifiers ?? [];
      return view(
        await mutate(id, { by: c, op, need: 'admin', snap: (t) => t.teams.map((x) => x.number) }, (t) => {
          for (const x of qs) {
            if (isErasedId(x.userId)) continue; // the account is gone: nobody could play it
            if (t.teams.some((y) => y.userId === x.userId || y.number === x.number)) continue;
            addTeamDirect(t, x.userId, { number: x.number, name: x.name }, now());
          }
        }),
      );
    }

    // ---- the operator (or Robotech) ----
    case 'options':
      if (!isOperator(t0, c)) deny();
      return view(
        await mutate(id, { by: c, op, need: 'operator', snap: (t) => ({ name: t.name, matchesPerTeam: t.matchesPerTeam }) }, (t) =>
          setOptions(t, {
            name: c.admin ? (body.name as string | undefined) : undefined,
            matchesPerTeam: body.matchesPerTeam as number | undefined,
          }),
        ),
      );
    case 'setReferees': {
      if (!isOperator(t0, c)) deny();
      const people = await peopleOf(body.usernames);
      return view(await mutate(id, { by: c, op, need: 'operator', snap: (t) => t.referees.map((x) => x.userId) }, (t) => setPeople(t, 'referees', people)));
    }
    case 'setRegistration':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, { by: c, op, need: 'operator', snap: (t) => t.registrationOpen }, (t) => setRegistrationOpen(t, body.open === true)));
    case 'approve': {
      if (!isOperator(t0, c)) deny();
      const uid = String(body.userId ?? '');
      return view(
        await mutate(
          id,
          { by: c, op, need: 'operator', target: uid, snap: regSnap(uid) },
          (t) => approve(t, uid),
          async (query, t) => {
            const r = t.registrations.find((x) => x.userId === uid);
            if (r) {
              await assertTeamState(query, t, uid, { number: r.number, name: r.name });
              await assertNoOtherOfficial(query, t, uid, r.number);
            }
          },
        ),
      );
    }
    case 'reject':
      if (!isOperator(t0, c)) deny();
      return view(
        await mutate(
          id,
          { by: c, op, need: 'operator', target: String(body.userId ?? ''), snap: regSnap(String(body.userId ?? '')) },
          (t) => reject(t, String(body.userId ?? ''), body.reason),
        ),
      );
    case 'removeTeam':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, { by: c, op, need: 'operator', target: Number(body.number), snap: stageSnap }, (t) => removeTeam(t, Number(body.number))));
    case 'generate':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, { by: c, op, need: 'operator', snap: stageSnap }, (t, nc) => generateQuals(t, randomInt(2 ** 31), nc)));

    // ---- live alliance selection ----
    case 'here':
      // a team page is open: counts as "present" for the selection screen
      if (myTeam !== null) markSeen(id, myTeam);
      return { online: onlineTeams(id) };
    case 'selStart':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, { by: c, op, need: 'operator', snap: stageSnap }, (t) => startSelection(t)));
    case 'selInvite':
      // permission checked again INSIDE the lock: the captain may have changed since t0 was read
      return view(
        await mutate(id, { by: c, op, target: Number(body.team), snap: selSnap }, (t) => {
          const asCaptain = !!t.selection && myTeam !== null && currentCaptain(t.selection) === myTeam;
          if (!asCaptain && !isOperator(t, c)) deny();
          selInvite(t, body.team, asCaptain ? '' : 'pela operadora');
        }),
      );
    case 'selRespond':
      return view(
        await mutate(id, { by: c, op, target: body.accept === true ? 'aceita' : 'recusa', snap: selSnap }, (t, nc) => {
          const asInvited = !!t.selection?.invite && myTeam !== null && t.selection.invite.team === myTeam;
          if (!asInvited && !isOperator(t, c)) deny();
          selRespond(t, body.accept === true, asInvited ? '' : 'pela operadora', nc);
        }),
      );
    case 'selAbsent':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, { by: c, op, need: 'operator', target: Number(body.team), snap: selSnap }, (t, nc) => selAbsent(t, body.team, nc)));
    case 'selUndo':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, { by: c, op, need: 'operator', snap: selSnap }, (t) => selUndo(t)));

    // ---- the referee (or operator, or Robotech) ----
    case 'start':
    case 'abort': {
      if (!isReferee(t0, c)) deny();
      const m = t0.matches.find((x) => x.id === match);
      if (!m) throw new OtcError(`Partida ${match} não existe.`);
      if (op === 'start' && m.status !== 'scheduled') throw new OtcError(`A partida ${m.id} já foi jogada.`);
      // aborting throws a running result away, which is a ruling; starting decides nothing
      if (op === 'abort') assertNotOwnMatch(t0, m, c);
      const room = roomAccess(m.code);
      if (!room) throw new OtcError('Ninguém entrou na sala dessa partida ainda.');
      const err = await (op === 'start' ? room.start() : room.reset());
      if (err) throw new OtcError(err);
      // the room is not a transaction: it has already obeyed, so this row is written after it
      // (and a failure here must not tell the referee to press again)
      await audit(q, { tid: id, by: c, role: roleOf(t0, c), op, target: m.id }).catch((e: unknown) =>
        console.error('[otc] could not log', op, m.id, e),
      );
      return { ok: true };
    }
    case 'confirm': {
      if (!isReferee(t0, c)) deny();
      const by = await publicName(c, 'Arbitragem');
      return view(
        await mutate(id, { by: c, op, need: 'referee', target: match, snap: matchSnap(match) }, (t, nc) => {
          assertNotOwnMatch(t, t.matches.find((x) => x.id === match), c);
          const held = bracketHolds(t);
          confirmResult(
            t,
            match,
            {
              red: body.red as Partial<OtcSideResult> | undefined,
              blue: body.blue as Partial<OtcSideResult> | undefined,
              noShow: body.noShow,
              cards: body.cards,
            },
            by,
            now(),
            nc,
          );
          if (held && !bracketHolds(t)) {
            throw new OtcError('Essa correção muda quem venceu, e as partidas seguintes da chave já foram jogadas. Mande repetir essas primeiro.');
          }
        }),
      );
    }
    case 'replay': {
      if (!isReferee(t0, c)) deny();
      const t = await mutate(id, { by: c, op, need: 'referee', target: match, snap: matchSnap(match) }, (doc, nc) => {
        const m = doc.matches.find((x) => x.id === match);
        assertNotOwnMatch(doc, m, c);
        // the selection froze the ranking: a qualification match replayed now would leave the
        // captains in an order the results no longer give
        if (m?.stage === 'qual' && doc.selection) {
          throw new OtcError('A seleção de alianças já começou: as classificatórias não podem mais ser repetidas. Corrija o placar, se preciso.');
        }
        replayMatch(doc, match, nc);
      });
      const m = t.matches.find((x) => x.id === match);
      if (m) await roomAccess(m.code)?.reset();
      return view(t);
    }

    // ---- a team account ----
    case 'register': {
      await ensureProfile(c.userId, c.name);
      const mine = await accountTeam(c.userId);
      if (!mine) throw new OtcError('Esta conta ainda não tem número de equipe.');
      if (t0.kind === 'nacional' && isOfficial(t0)) {
        // the official Nacional: qualified teams only, auto-approved, and only after the reveal
        // (before it, every account gets the same answer, so a refusal reveals nothing)
        const nv = await nacionalFor(t0.season, c);
        if (!nv.revealed) {
          throw new OtcError(
            nv.revealAt
              ? `Os classificados para o Nacional serão revelados em ${new Date(nv.revealAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'long', timeStyle: 'short' })} (horário de Brasília).`
              : 'Os classificados para o Nacional ainda não foram revelados.',
          );
        }
        if (!nv.mine) {
          throw new OtcError('O Nacional oficial é das equipes classificadas nos regionais oficiais (as 10% melhores de cada um, no máximo 4).');
        }
        // a guaranteed place: enters approved, as the team that qualified, with no need for the
        // registration to be open (only before the schedule exists, like any direct entry)
        const q = nacionalViewOf(t0.season, await allTournaments(), nv.revealAt, Date.now(), true).qualifiers?.find(
          (x) => x.userId === c.userId,
        );
        if (!q) throw new OtcError('O Nacional oficial é das equipes classificadas nos regionais oficiais (as 10% melhores de cada um, no máximo 4).');
        return view(await mutate(id, { by: c, op, target: c.userId, snap: regSnap(c.userId) }, (t) => addTeamDirect(t, c.userId, { number: q.number, name: q.name }, now())));
      }
      // the regional's state (0906), then one OFFICIAL regional per season (friendlies are
      // free), both checked inside the transaction (the official one under the season lock)
      return view(
        await mutate(
          id,
          { by: c, op, target: c.userId, snap: regSnap(c.userId) },
          (t) => register(t, c.userId, mine, now()),
          async (query, t) => {
            await assertTeamState(query, t, c.userId, 'self');
            await assertNoOtherOfficial(query, t, c.userId, mine.number);
          },
        ),
      );
    }
    case 'withdraw':
      return view(await mutate(id, { by: c, op, target: c.userId, snap: regSnap(c.userId) }, (t) => withdraw(t, c.userId)));
    default:
      throw new OtcError('Operação desconhecida.');
  }
}

/** the referee's live view: who is in each open match's room */
function liveOf(t: OtcTournament): Record<string, OtcRoomState> {
  const out: Record<string, OtcRoomState> = {};
  for (const m of t.matches) {
    if (m.status !== 'scheduled') continue;
    const r = roomAccess(m.code);
    if (r) out[m.id] = r.state();
  }
  return out;
}

/** TEST SEAM (scripts/otcdbtest.ts): run an operation as a given caller, no token involved */
export function otcActForTest(caller: { userId: string; name: string; admin: boolean }, body: Record<string, unknown>): Promise<unknown> {
  return act(caller, body);
}

// ---------------------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------------------

type Json = (code: number, body: unknown) => void;

/** writes per ACCOUNT per minute (a school shares one address): far above a busy operator's clicks */
const ACT_PER_MIN = 120;
const actRate = new Map<string, { n: number; until: number }>();
function actRateOk(userId: string): boolean {
  const now = Date.now();
  if (actRate.size > 2000) for (const [k, v] of actRate) if (v.until <= now) actRate.delete(k);
  const r = actRate.get(userId);
  if (!r || r.until <= now) {
    actRate.set(userId, { n: 1, until: now + 60_000 });
    return true;
  }
  return ++r.n <= ACT_PER_MIN;
}

/** the audit trail of one tournament, 200 rows a page, people by their current name */
async function historyOf(tid: string, before: number): Promise<unknown[]> {
  const rows = await q<{ id: string; at: string | Date; op: string; role: string; actor: string | null; target: string | null; detail: unknown }>(
    `select a.id::text as id, a.at, a.op, a.actor_role as role, coalesce('@' || p.username, p.handle) as actor,
            coalesce('@' || pt.username, pt.handle, a.target) as target, a.detail
       from otc_audit a
       left join profiles p on p.user_id = a.actor_id
       left join profiles pt on pt.user_id = a.target
      where a.tournament_id = $1 and ($2::bigint is null or a.id < $2::bigint)
      order by a.id desc
      limit 200`,
    [tid, Number.isSafeInteger(before) && before > 0 ? before : null],
  );
  return rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
}

/**
 * `/api/otc…` routes. Returns false when the path is not ours.
 *   GET  /api/otc              → { tournaments, me: { signedIn, admin, team }, nacional: per season }
 *   GET  /api/otc/painel       → the state panel (OtcPanelResponse): roster operators and Robotech
 *   GET  /api/otc/nacional/<season> → OtcNacionalView (+ `mine`); the list only after the reveal
 *   GET  /api/otc/<id>         → OtcView (with `me`; staff see registrations and account ids)
 *   GET  /api/otc/<id>/live    → referee: { [matchId]: OtcRoomState }
 *   GET  /api/otc/<id>/historico → operator: the audit trail, newest first (?antes=<id> pages back)
 *   GET  /api/otc/<id>/play    → team: the room code of the team's next open match
 *   POST /api/otc/act          → { op, … } (Authorization: Bearer)
 */
export async function handleOtcApi(
  req: IncomingMessage,
  url: URL,
  json: Json,
  readBody: (req: IncomingMessage) => Promise<string>,
): Promise<boolean> {
  const p = url.pathname;
  if (p !== '/api/otc' && !p.startsWith('/api/otc/')) return false;
  if (!dbEnabled) {
    json(503, { error: 'Os torneios precisam do banco de dados (DATABASE_URL), que não está configurado.', code: 'otc_off' });
    return true;
  }
  try {
    const c = await callerOf(req);
    if (req.method === 'GET' && p === '/api/otc') {
      const all = await readAll();
      const nacional = [];
      for (const s of await nacionalSeasons(all)) nacional.push(await nacionalFor(s, c, all));
      json(200, {
        tournaments: all.map(summaryOf),
        me: {
          signedIn: !!c,
          admin: !!c?.admin,
          team: c ? await accountTeam(c.userId) : null,
          panel: await panelAccess(c),
          state: c ? await accountState(c.userId) : null,
        },
        nacional,
      });
      return true;
    }
    if (req.method === 'GET' && p === '/api/otc/painel') {
      const access = await panelAccess(c);
      if (!c || !access) json(403, { error: 'Este painel é das operadoras estaduais.' });
      else json(200, await panelOf(c, access));
      return true;
    }
    const nm = p.match(/^\/api\/otc\/nacional\/(\d{4}-\d{2})$/);
    if (req.method === 'GET' && nm) {
      json(200, await nacionalFor(nm[1], c));
      return true;
    }
    if (req.method === 'POST' && p === '/api/otc/act') {
      if (!c) {
        json(401, { error: 'Entre na sua conta para fazer isso.' });
        return true;
      }
      let body: Body;
      try {
        const raw = JSON.parse(await readBody(req)) as unknown;
        body = raw && typeof raw === 'object' ? (raw as Body) : {};
      } catch {
        json(400, { error: 'Pedido inválido.' });
        return true;
      }
      if (!actRateOk(c.userId)) {
        json(429, { error: 'Muitas operações seguidas. Espere alguns segundos.' });
        return true;
      }
      // the same door the rooms have (0043): a suspended account neither enters a tournament nor
      // runs one. Leaving stays open, and Robotech cannot be locked out of its own events
      if (!c.admin && body.op !== 'withdraw' && body.op !== 'here' && (await getSuspension(c.userId)).until) {
        json(403, { error: 'Sua conta está suspensa e não pode agir em torneios.' });
        return true;
      }
      json(200, await act(c, body));
      return true;
    }
    const m = p.match(/^\/api\/otc\/([a-z0-9]{4,16})(\/live|\/play|\/historico)?$/);
    if (req.method === 'GET' && m) {
      const t = await readTournament(m[1]);
      if (!t) {
        json(404, { error: 'Torneio não encontrado.' });
        return true;
      }
      if (m[2] === '/live') {
        if (!isReferee(t, c)) json(403, { error: 'Só a arbitragem vê as salas.' });
        else json(200, liveOf(t));
        return true;
      }
      if (m[2] === '/historico') {
        if (!isOperator(t, c)) json(403, { error: 'Só a operadora do torneio vê o histórico.' });
        else json(200, { rows: await historyOf(t.id, Number(url.searchParams.get('antes'))) });
        return true;
      }
      if (m[2] === '/play') {
        const team = c ? teamOfUser(t, c.userId) : undefined;
        const next = team
          ? t.matches.find((x) => x.status === 'scheduled' && (x.red.includes(team.number) || x.blue.includes(team.number)))
          : undefined;
        if (!team) json(403, { error: 'Esta conta não é de uma equipe deste torneio.' });
        else if (!next) json(404, { error: 'Sua equipe não tem partida aberta agora.' });
        else json(200, { match: next.id, code: next.code, side: next.red.includes(team.number) ? 'red' : 'blue' });
        return true;
      }
      json(200, { ...viewFor(t, c, c ? await accountState(c.userId) : null), online: onlineTeams(t.id) });
      return true;
    }
    json(404, { error: 'unknown endpoint' });
  } catch (e) {
    if (e instanceof OtcError) json(400, { error: e.message });
    else throw e;
  }
  return true;
}
