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
 *   team              — one account per team: says which team it is, applies, plays.
 *
 * Storage: one JSON document per tournament (0900), changed only under a row lock; the room
 * codes it minted in `otc_codes`; the account → team claim in `otc_team_accounts` (0901).
 *
 * The ROOM side: a match is played in a server room whose code only the server hands out.
 * `otcAdmission` decides who may sit in it (the four scheduled team accounts, each on its own
 * alliance), and `otcOnMatchEnd` files what the room produced for the referee to confirm. The
 * room itself refuses bots, refuses a player's own START, and is started by a referee through
 * `OtcRoomControl` (server/index.ts wires it).
 */
import type { IncomingMessage } from 'node:http';
import { dbEnabled, q, tx } from './db/pool';
import { ensureProfile, getProfile, getProfileByUsername } from './db/repo';
import { verifyAuthToken } from './auth';
import { ADMIN_IDS } from './staff';
import { generateRoomCode } from '../src/net/roomCode';
import {
  OtcError,
  addTeamDirect,
  approve,
  confirmResult,
  findByCode,
  generateQuals,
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
  withdraw,
  type OtcMe,
  type OtcPerson,
  type OtcSideResult,
  type OtcTournament,
} from '../src/net/otcTournament';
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
  /** referee START; null when started, else the reason in words */
  start(): string | null;
  /** referee ABORT / back to the lobby for a replay; nothing is filed */
  reset(): string | null;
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

/**
 * Change one tournament atomically: lock its row, run `fn` on the document, record every room
 * code `fn` minted, write it back. A code collision rolls everything back and retries.
 */
async function mutate(id: string, fn: (t: OtcTournament, newCode: () => string) => void): Promise<OtcTournament> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await tx(async (query) => {
        const rows = await query<{ doc: OtcTournament }>('select doc from otc_tournaments where id = $1 for update', [id]);
        if (!rows.length) throw new OtcError('Torneio não encontrado.');
        const t = rows[0].doc;
        const minted: string[] = [];
        fn(t, () => {
          const c = generateRoomCode();
          minted.push(c);
          return c;
        });
        for (const c of minted) await query('insert into otc_codes (code, tournament_id) values ($1, $2)', [c, id]);
        await query('update otc_tournaments set doc = $2, updated_at = now() where id = $1', [id, JSON.stringify(t)]);
        return t;
      });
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

async function tournamentOfCode(code: string): Promise<OtcTournament | null> {
  const rows = await q<{ tournament_id: string }>('select tournament_id from otc_codes where code = $1', [code.toUpperCase()]);
  return rows.length ? getTournament(rows[0].tournament_id) : null;
}

export interface OtcAccountTeam {
  number: number;
  name: string;
}

async function accountTeam(userId: string): Promise<OtcAccountTeam | null> {
  const rows = await q<{ number: number; name: string }>('select number, name from otc_team_accounts where user_id = $1', [userId]);
  return rows[0] ? { number: rows[0].number, name: rows[0].name } : null;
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

function meOf(t: OtcTournament, c: Caller | null): OtcMe {
  return {
    signedIn: !!c,
    admin: !!c?.admin,
    operator: isOperator(t, c),
    referee: isReferee(t, c),
    team: c ? (teamOfUser(t, c.userId) ?? null) : null,
    registration: c ? (t.registrations.find((r) => r.userId === c.userId) ?? null) : null,
  };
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

/** the organizer's registered operators (0902), oldest first */
async function operatorRoster(ownerId: string): Promise<OtcPerson[]> {
  const rows = await q<{ user_id: string; username: string | null; handle: string }>(
    `select p.user_id, p.username, p.handle
       from otc_operator_roster r join profiles p on p.user_id = r.operator_id
      where r.owner_id = $1
      order by r.added_at, p.user_id
      limit 100`,
    [ownerId],
  );
  return rows.map(personOfRow);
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
    const t = await mutate(t0.id, (doc) => {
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

async function act(c: Caller, body: Body): Promise<unknown> {
  const op = String(body.op ?? '');
  const id = String(body.id ?? '');
  const match = String(body.match ?? '');
  const now = (): string => new Date().toISOString();

  // ---- the account itself ----
  if (op === 'setTeam') {
    const number = Math.trunc(Number(body.number));
    const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!(number >= 1 && number <= 999999)) throw new OtcError('Número de equipe inválido.');
    if (!name) throw new OtcError('Informe o nome da equipe.');
    await ensureProfile(c.userId, c.name);
    await q(
      `insert into otc_team_accounts (user_id, number, name) values ($1, $2, $3)
       on conflict (user_id) do update set number = excluded.number, name = excluded.name, updated_at = now()`,
      [c.userId, number, name],
    );
    return { team: { number, name } };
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
    await ensureProfile(c.userId, c.name);
    await q(
      'insert into otc_operator_roster (owner_id, operator_id) values ($1, $2) on conflict (owner_id, operator_id) do nothing',
      [c.userId, p.userId],
    );
    return { operators: await operatorRoster(c.userId) };
  }
  if (op === 'removeRosterOperator') {
    if (!c.admin) deny();
    await q('delete from otc_operator_roster where owner_id = $1 and operator_id = $2', [c.userId, String(body.userId ?? '')]);
    return { operators: await operatorRoster(c.userId) };
  }
  if (op === 'create') {
    if (!c.admin) deny();
    for (let attempt = 0; ; attempt++) {
      const t = newTournament(
        newTournamentId(),
        String(body.name ?? ''),
        {
          kind: body.kind,
          season: body.season,
          matchesPerTeam: body.matchesPerTeam as number | undefined,
        },
        now(),
      );
      if (body.operatorIds !== undefined || body.operators !== undefined) {
        setPeople(t, 'operators', await operatorsFrom(body.operatorIds, body.operators));
      }
      try {
        await q('insert into otc_tournaments (id, doc) values ($1, $2)', [t.id, JSON.stringify(t)]);
        return viewOf(t, meOf(t, c));
      } catch (e) {
        if (isUniqueViolation(e) && attempt < 4) continue;
        throw e;
      }
    }
  }

  const t0 = await getTournament(id);
  if (!t0) throw new OtcError('Torneio não encontrado.');
  const view = (t: OtcTournament): unknown => ({ ...viewOf(t, meOf(t, c)), online: onlineTeams(t.id) });
  const myTeam = teamOfUser(t0, c.userId)?.number ?? null;

  switch (op) {
    case 'delete':
      if (!c.admin) deny();
      await q('delete from otc_tournaments where id = $1', [id]);
      return { ok: true };
    case 'setOperators': {
      if (!c.admin) deny();
      const people = await operatorsFrom(body.userIds, body.usernames);
      return view(await mutate(id, (t) => setPeople(t, 'operators', people)));
    }
    case 'addTeam': {
      if (!c.admin) deny();
      const [p] = await peopleOf([body.username]);
      return view(await mutate(id, (t) => addTeamDirect(t, p.userId, { number: body.number, name: body.name }, now())));
    }

    // ---- the operator (or Robotech) ----
    case 'options':
      if (!isOperator(t0, c)) deny();
      return view(
        await mutate(id, (t) =>
          setOptions(t, {
            name: c.admin ? (body.name as string | undefined) : undefined,
            matchesPerTeam: body.matchesPerTeam as number | undefined,
          }),
        ),
      );
    case 'setReferees': {
      if (!isOperator(t0, c)) deny();
      const people = await peopleOf(body.usernames);
      return view(await mutate(id, (t) => setPeople(t, 'referees', people)));
    }
    case 'setRegistration':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, (t) => setRegistrationOpen(t, body.open === true)));
    case 'approve':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, (t) => approve(t, String(body.userId ?? ''))));
    case 'reject':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, (t) => reject(t, String(body.userId ?? ''), body.reason)));
    case 'removeTeam':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, (t) => removeTeam(t, Number(body.number))));
    case 'generate':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, (t, nc) => generateQuals(t, Math.floor(Math.random() * 2 ** 31), nc)));

    // ---- live alliance selection ----
    case 'here':
      // a team page is open: counts as "present" for the selection screen
      if (myTeam !== null) markSeen(id, myTeam);
      return { online: onlineTeams(id) };
    case 'selStart':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, (t) => startSelection(t)));
    case 'selInvite':
      // permission checked again INSIDE the lock: the captain may have changed since t0 was read
      return view(
        await mutate(id, (t) => {
          const asCaptain = !!t.selection && myTeam !== null && currentCaptain(t.selection) === myTeam;
          if (!asCaptain && !isOperator(t, c)) deny();
          selInvite(t, body.team, asCaptain ? '' : 'pela operadora');
        }),
      );
    case 'selRespond':
      return view(
        await mutate(id, (t, nc) => {
          const asInvited = !!t.selection?.invite && myTeam !== null && t.selection.invite.team === myTeam;
          if (!asInvited && !isOperator(t, c)) deny();
          selRespond(t, body.accept === true, asInvited ? '' : 'pela operadora', nc);
        }),
      );
    case 'selAbsent':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, (t, nc) => selAbsent(t, body.team, nc)));
    case 'selUndo':
      if (!isOperator(t0, c)) deny();
      return view(await mutate(id, (t) => selUndo(t)));

    // ---- the referee (or operator, or Robotech) ----
    case 'start':
    case 'abort': {
      if (!isReferee(t0, c)) deny();
      const m = t0.matches.find((x) => x.id === match);
      if (!m) throw new OtcError(`Partida ${match} não existe.`);
      if (op === 'start' && m.status !== 'scheduled') throw new OtcError(`A partida ${m.id} já foi jogada.`);
      const room = roomAccess(m.code);
      if (!room) throw new OtcError('Ninguém entrou na sala dessa partida ainda.');
      const err = op === 'start' ? room.start() : room.reset();
      if (err) throw new OtcError(err);
      return { ok: true };
    }
    case 'confirm': {
      if (!isReferee(t0, c)) deny();
      const by = (await getProfile(c.userId).catch(() => null))?.handle ?? c.name;
      return view(
        await mutate(id, (t, nc) =>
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
          ),
        ),
      );
    }
    case 'replay': {
      if (!isReferee(t0, c)) deny();
      const t = await mutate(id, (doc, nc) => replayMatch(doc, match, nc));
      const m = t.matches.find((x) => x.id === match);
      if (m) roomAccess(m.code)?.reset();
      return view(t);
    }

    // ---- a team account ----
    case 'register': {
      const mine = await accountTeam(c.userId);
      if (!mine) throw new OtcError('Primeiro diga qual equipe esta conta representa (número e nome).');
      if (t0.kind === 'regional') {
        // one regional per season, by account and by team number
        for (const o of await allTournaments()) {
          if (o.id === t0.id || o.kind !== 'regional' || o.season !== t0.season) continue;
          const hit = o.registrations.find(
            (r) => r.status !== 'rejected' && (r.userId === c.userId || r.number === mine.number),
          );
          if (hit) throw new OtcError(`A equipe ${mine.number} já está inscrita no regional "${o.name}" desta temporada.`);
        }
      }
      return view(await mutate(id, (t) => register(t, c.userId, mine, now())));
    }
    case 'withdraw':
      return view(await mutate(id, (t) => withdraw(t, c.userId)));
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

/**
 * `/api/otc…` routes. Returns false when the path is not ours.
 *   GET  /api/otc              → { tournaments, me: { signedIn, admin, team } }
 *   GET  /api/otc/<id>         → OtcView (with `me`; staff see registrations and account ids)
 *   GET  /api/otc/<id>/live    → referee: { [matchId]: OtcRoomState }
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
      const list = (await allTournaments()).map(summaryOf);
      json(200, { tournaments: list, me: { signedIn: !!c, admin: !!c?.admin, team: c ? await accountTeam(c.userId) : null } });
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
      json(200, await act(c, body));
      return true;
    }
    const m = p.match(/^\/api\/otc\/([a-z0-9]{4,16})(\/live|\/play)?$/);
    if (req.method === 'GET' && m) {
      const t = await getTournament(m[1]);
      if (!t) {
        json(404, { error: 'Torneio não encontrado.' });
        return true;
      }
      if (m[2] === '/live') {
        if (!isReferee(t, c)) json(403, { error: 'Só a arbitragem vê as salas.' });
        else json(200, liveOf(t));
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
      json(200, { ...viewOf(t, meOf(t, c)), online: onlineTeams(t.id) });
      return true;
    }
    json(404, { error: 'unknown endpoint' });
  } catch (e) {
    if (e instanceof OtcError) json(400, { error: e.message });
    else throw e;
  }
  return true;
}
