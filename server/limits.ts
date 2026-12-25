import type { IncomingMessage, ServerResponse } from 'node:http';
import { isGameId } from '../src/games/types';
import type { ClientMsg, QueueMode, RoomConfig } from '../src/net/protocol';

/**
 * ABUSE LIMITS AND SHAPE CHECKS FOR THE GAME SOCKET — the pure half, so `scripts/wssecsmoke.ts`
 * can pin every rule without booting a server. `server/index.ts` applies them.
 *
 * ⚠️ A SCHOOL IS ONE IP. Dozens of players sit behind one NAT address, so anything keyed by
 * address here is a runaway guard far above a full classroom; the tight limits are per SOCKET
 * and per ACCOUNT.
 */

// ---- who is on the other end ------------------------------------------------------------

/** loopback, private and link-local ranges: our own proxy or Docker's gateway, never a player */
export function isPrivateAddress(ip: string): boolean {
  if (/^(127\.|10\.|192\.168\.|169\.254\.)/.test(ip)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  const v6 = ip.toLowerCase();
  return v6 === '::1' || /^f[cd][0-9a-f]{2}:/.test(v6) || /^fe[89ab][0-9a-f]:/.test(v6);
}

/** one bucket per IPv4 address, or per IPv6 /64 (one household or school, whatever the suffix) */
function addressKey(ip: string): string | null {
  const v = ip.trim().replace(/^::ffff:(?=\d+\.)/i, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return v;
  if (!/^[0-9a-f:]+$/i.test(v) || !v.includes(':')) return null;
  const [head, tail] = v.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return full.slice(0, 4).map((h) => h.replace(/^0+(?=.)/, '')).join(':');
}

/**
 * The bucket this connection counts against, or null for "cannot tell", which is never limited.
 *
 * `X-Forwarded-For` is believed ONLY when the peer is private, i.e. our own Caddy: a client that
 * reaches the port directly could write anything there. The LAST entry is the one our proxy
 * wrote; everything before it came from the client. With no usable header behind a proxy the
 * answer is null: counting the proxy itself would put every player in one bucket.
 */
export function clientKey(remote: string | undefined, forwarded: string | string[] | undefined): string | null {
  const peer = (remote ?? '').replace(/^::ffff:(?=\d+\.)/i, '');
  if (!peer) return null;
  if (!isPrivateAddress(peer)) return addressKey(peer);
  const raw = Array.isArray(forwarded) ? forwarded.join(',') : (forwarded ?? '');
  const last = raw.split(',').pop()?.trim() ?? '';
  if (!last) return null;
  const bare = last.replace(/^::ffff:(?=\d+\.)/i, '');
  return isPrivateAddress(bare) ? null : addressKey(bare);
}

export const clientKeyOf = (req: IncomingMessage): string | null =>
  clientKey(req.socket?.remoteAddress, req.headers['x-forwarded-for']);

/**
 * May a page on this origin open a game socket? An empty list (the default) allows everything:
 * accounts travel in the message body and never in a cookie, so another site cannot ride a
 * player's session, and the list is only useful to stop somebody else's page using this server.
 * A connection with no Origin is not a browser and could claim any origin, so it passes.
 */
export function originAllowed(origin: string | undefined, allowed: readonly string[]): boolean {
  return allowed.length === 0 || !origin || allowed.includes(origin.toLowerCase());
}

export const parseOrigins = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, '').toLowerCase())
    .filter(Boolean);

/**
 * WHICH PAGES MAY READ THE HTTP API. No credential is a cookie, so `*` never let another site act
 * as a player; this stops somebody else's page from reading the API through its visitors.
 * Built in, so a deploy that sets no variable is still closed; `ALLOWED_ORIGINS` adds to it.
 */
const SITE_ORIGINS = new Set([
  'https://onlinetechchallenge.com.br',
  'https://www.onlinetechchallenge.com.br',
  'https://otcsim.vercel.app',
  'https://otc-site-mu.vercel.app',
]);

/** the origin to echo in `access-control-allow-origin`, or null for a page that may not read us */
export function corsOrigin(origin: string | undefined, extra: readonly string[] = []): string | null {
  if (!origin) return null;
  const o = origin.toLowerCase();
  if (SITE_ORIGINS.has(o) || extra.includes(o)) return origin;
  // this project's own Vercel deployments, and the Discord activity's proxy
  if (/^https:\/\/otcsim-[a-z0-9-]+-robo-tech5\.vercel\.app$/.test(o) || /^https:\/\/[a-z0-9-]+\.discordsays\.com$/.test(o)) return origin;
  // development, and a page served by a LAN host: no public site can have such an address
  const m = /^https?:\/\/(\[[0-9a-f:]+\]|[a-z0-9.-]+)(:\d+)?$/.exec(o);
  const host = m ? m[1].replace(/^\[|\]$/g, '') : '';
  if (host === 'localhost' || host === '::1' || (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) && isPrivateAddress(host))) return origin;
  return null;
}

/**
 * Apply `corsOrigin` to every answer that says `access-control-allow-origin: *`, in the one place
 * all of them pass through, so a route added later is covered without anyone remembering to.
 * `vary: origin` because logos are cached for a year and must not be reused for another page.
 */
export function restrictCors(req: IncomingMessage, res: ServerResponse, extra: readonly string[]): void {
  const allow = corsOrigin(req.headers.origin, extra);
  const write = res.writeHead.bind(res) as (...a: unknown[]) => ServerResponse;
  res.writeHead = ((...args: unknown[]) => {
    const at = args.findIndex((x) => typeof x === 'object' && x !== null && !Array.isArray(x));
    const head = at < 0 ? null : (args[at] as Record<string, unknown>);
    if (head && head['access-control-allow-origin'] === '*') {
      const next: Record<string, unknown> = { ...head, vary: 'origin' };
      if (allow) next['access-control-allow-origin'] = allow;
      else delete next['access-control-allow-origin'];
      args[at] = next;
    }
    return write(...args);
  }) as typeof res.writeHead;
}

/** a non-negative integer from the environment; `0` means "no limit", nonsense means the default */
export function envLimit(raw: string | undefined, dflt: number): number {
  if (raw === undefined || raw.trim() === '') return dflt;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return dflt;
  return Math.floor(n) || Infinity;
}

// ---- how many, how fast -----------------------------------------------------------------

/** live connections per key. `take` refuses at the cap; every take that succeeded needs a `give`. */
export class KeyedCount {
  private readonly n = new Map<string, number>();
  constructor(private readonly cap: number) {}
  full(key: string | null): boolean {
    return key !== null && (this.n.get(key) ?? 0) >= this.cap;
  }
  take(key: string | null): void {
    if (key !== null) this.n.set(key, (this.n.get(key) ?? 0) + 1);
  }
  give(key: string | null): void {
    if (key === null) return;
    const left = (this.n.get(key) ?? 1) - 1;
    if (left > 0) this.n.set(key, left);
    else this.n.delete(key);
  }
  get size(): number {
    return this.n.size;
  }
}

const ACCOUNT_WINDOW_MS = 60_000;
const accountRate = new Map<string, { n: number; until: number }>();

/** a player's logo and state requests: a person changes these a few times, a loop never stops */
export const LOGO_WRITES = 20;
export const STATE_WRITES = 20;
export const TOO_FAST = 'Muitas ações seguidas. Espere um minuto e tente de novo.';

/** at most `max` a minute per account and per bucket (or per address hash, for a public route) */
export function uploadRateOk(bucket: string, userId: string, max: number): boolean {
  const key = `${bucket}:${userId}`;
  const now = Date.now();
  // Sweep on the way past, so an idle server does not keep a map of everyone who ever posted.
  // UNCONDITIONAL, and that is the point: gating the sweep on `size > 1000` made the map grow
  // to 1000 before anything was ever collected, and 1001 DISTINCT accounts inside one window is
  // exactly the case where no entry is expired yet and the sweep frees nothing anyway. Sweeping
  // every call keeps the map to "accounts seen in the last minute", which is small enough that
  // the O(n) walk is cheaper than the branch was worth.
  for (const [k, v] of accountRate) if (v.until <= now) accountRate.delete(k);
  const hit = accountRate.get(key);
  if (!hit || hit.until <= now) {
    accountRate.set(key, { n: 1, until: now + ACCOUNT_WINDOW_MS });
    return true;
  }
  hit.n++;
  return hit.n <= max;
}

/** a token bucket: `burst` at once, then `perSec` sustained */
export class Budget {
  private tokens: number;
  private at: number;
  constructor(
    private readonly burst: number,
    private readonly perSec: number,
    now: number,
  ) {
    this.tokens = burst;
    this.at = now;
  }
  spend(now: number): boolean {
    this.tokens = Math.min(this.burst, this.tokens + (Math.max(0, now - this.at) / 1000) * this.perSec);
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens--;
    return true;
  }
}

/**
 * The messages that cost far more than their parse, each with its own budget per socket. The
 * global 240/s limit is sized for `input`; at that rate these would be 240 token checks,
 * database reads or report writes a second from one socket.
 */
export type CostlyKind = 'enter' | 'report' | 'signal';
export function costlyKind(t: string): CostlyKind | null {
  switch (t) {
    case 'join':
    case 'rejoin':
    case 'spectate':
    case 'abandon':
    case 'queue':
    case 'lanHost':
    case 'lanJoin':
      return 'enter';
    case 'report':
    case 'reportScore':
      return 'report';
    case 'lanSignal':
      return 'signal';
    default:
      return null;
  }
}

export class SocketBudgets {
  private readonly by: Record<CostlyKind, Budget>;
  constructor(now: number) {
    this.by = {
      enter: new Budget(20, 1, now),
      report: new Budget(8, 0.2, now),
      // a LAN host trickles ICE candidates to up to eight guests at once
      signal: new Budget(600, 40, now),
    };
  }
  spend(kind: CostlyKind, now: number): boolean {
    return this.by[kind].spend(now);
  }
}

// ---- what a frame may look like -----------------------------------------------------------

/** parse one client frame, or null for anything that is not an object naming its type */
export function parseClientMsg(raw: string): ClientMsg | null {
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof m !== 'object' || m === null) return null;
  const t = (m as { t?: unknown }).t;
  return typeof t === 'string' && t.length <= 32 ? (m as ClientMsg) : null;
}

/**
 * A room code off the wire, lowercased, or null. Looser than `isValidRoomCode` on purpose:
 * ranked (`iad-1v10…`), record (`rec-…`) and older hand-typed codes are all legal. It becomes a
 * map key, a log line and a database parameter, so length and alphabet are bounded.
 */
export function wireRoomCode(raw: unknown): string | null {
  return typeof raw === 'string' && /^[A-Za-z0-9._:-]{1,64}$/.test(raw) ? raw.toLowerCase() : null;
}

/** the untrusted room config, rebuilt from known fields so nothing else is stored or echoed */
export function coerceRoomConfig(raw: unknown): RoomConfig {
  const c = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const game = isGameId(c.game) ? c.game : 'decode';
  // anything but the one known non-default value is ABSENT, i.e. '2d'
  const physics = c.physics === '3d' ? ('3d' as const) : undefined;
  return c.kind === 'record'
    ? { kind: 'record', record: c.record === 'duo' ? 'duo' : 'solo', game, physics }
    : { kind: 'versus', game, physics };
}

export const isQueueMode = (x: unknown): x is QueueMode => x === '1v1' || x === '2v2';

/** a measured latency: finite and non-negative, or 0 for "not measured" (what an absent one is) */
export function coerceAccessMs(x: unknown): number {
  return typeof x === 'number' && Number.isFinite(x) ? Math.min(2000, Math.max(0, x)) : 0;
}

/** a short free-form tag (channel, build): a string cut to `max`, or undefined */
export const wireTag = (x: unknown, max: number): string | undefined =>
  typeof x === 'string' ? x.slice(0, max) : undefined;

// ---- how many rooms this machine should hold ------------------------------------------------

/**
 * MEASURED, not derived (docs/capacity.md, "60 Hz snapshots"): `npm run costprobe` on 2026-12-22,
 * the BIOBUZZ 3D 2v2 room, which is the dearest room a tournament runs. The socket figure is an
 * ESTIMATE made for 60 Hz snapshots. The rooms are back at 30 Hz (2026-12-25), where 0.3% of a core
 * per client was measured, so both figures are on the safe side.
 */
const SIM_CORES_PER_ROOM = 0.11;
const SOCKET_CORES_PER_CLIENT = 0.006;
const DRIVERS_PER_ROOM = 4;
/** past this share of a core the 60 Hz loop starts to run late */
const SAFE_LOAD = 0.65;

/**
 * How many 2v2 matches can be PLAYED at once here, and the MAX_ROOMS that suggests. Without
 * workers one core does everything, however many the machine has; with them each worker adds a
 * core of simulation until the single socket thread is the limit. The cap counts waiting lobbies
 * as well as matches, so it is twice the number of matches.
 */
export function recommendedRooms(workers: number): { playing: number; maxRooms: number } {
  const sockets = SOCKET_CORES_PER_CLIENT * DRIVERS_PER_ROOM;
  const playing =
    workers > 0 ?
      Math.min((workers * SAFE_LOAD) / SIM_CORES_PER_ROOM, SAFE_LOAD / sockets)
    : SAFE_LOAD / (SIM_CORES_PER_ROOM + sockets);
  return { playing: Math.floor(playing), maxRooms: Math.floor(playing) * 2 };
}
