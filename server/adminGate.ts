import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

/**
 * THE ONE GATE IN FRONT OF `/api/admin/*`.
 *
 * Authorization used to be repeated in every route block, nine of them also accepting
 * `?secret=` compared with `===`. Now a request is judged here, once, against the table below,
 * BEFORE any handler runs, and a path that is not in the table does not exist: a new route is
 * closed until somebody writes down who may call it.
 *
 * A leaf module (no database, no environment read) so `scripts/adminsecsmoke.ts` can drive
 * every rule in process.
 */

/** the header a deploy script sends the secret in. NEVER the URL: those land in proxy logs. */
export const ADMIN_SECRET_HEADER = 'x-admin-secret';
/** a shorter ADMIN_SECRET is treated as unset (the console's own sign-in is unaffected) */
export const ADMIN_SECRET_MIN = 24;

export interface AdminRoute {
  methods: readonly ('GET' | 'POST')[];
  /** a script holding ADMIN_SECRET may call it. Operations only: nothing that reads the
   *  accounts, and nothing that cannot be undone, is reachable without a signed-in admin. */
  secret?: true;
  /** POST parameters may arrive as a form body, so names and reasons stay out of the URL */
  form?: true;
  /** counts against the per-admin hourly budget of irreversible per-account actions */
  budget?: true;
}

const GET = ['GET'] as const;
const POST = ['POST'] as const;
const BOTH = ['GET', 'POST'] as const;

/** `/api/admin/status` is not here: anyone may ask whether THEY are an admin. */
export const ADMIN_ROUTES: ReadonlyMap<string, AdminRoute> = new Map<string, AdminRoute>([
  // operations: scripted (docs/deploy.md)
  ['/api/admin/announce', { methods: POST, secret: true }],
  ['/api/admin/maintenance', { methods: BOTH, secret: true }],
  ['/api/admin/access', { methods: BOTH, secret: true }],
  ['/api/admin/banners', { methods: BOTH, secret: true }],
  ['/api/admin/announcement', { methods: POST, secret: true }],
  ['/api/admin/announcement/delete', { methods: POST, secret: true }],
  ['/api/admin/season/start', { methods: POST, secret: true }],
  ['/api/admin/rating-recalc', { methods: POST, secret: true }],
  // everything below needs a signed-in admin
  ['/api/admin/season/purge-replays', { methods: POST }],
  ['/api/admin/presence', { methods: GET }],
  ['/api/admin/matches', { methods: GET }],
  ['/api/admin/audit', { methods: GET }],
  ['/api/admin/export', { methods: POST, form: true }],
  ['/api/admin/user', { methods: GET }],
  ['/api/admin/user/note', { methods: POST, form: true }],
  ['/api/admin/reports', { methods: BOTH, form: true }],
  ['/api/admin/score-reports', { methods: BOTH, form: true }],
  ['/api/admin/match', { methods: BOTH, form: true }],
  ['/api/admin/standing', { methods: BOTH, form: true }],
  ['/api/admin/records', { methods: GET }],
  ['/api/admin/record/delete', { methods: POST, form: true }],
  ['/api/admin/user/records/clear', { methods: POST, form: true, budget: true }],
  ['/api/admin/users', { methods: GET }],
  ['/api/admin/user/rename', { methods: POST, form: true }],
  ['/api/admin/user/username', { methods: POST, form: true }],
  ['/api/admin/user/logo', { methods: POST, form: true }],
  ['/api/admin/user/suspend', { methods: POST, form: true }],
  ['/api/admin/user/delete', { methods: POST, form: true, budget: true }],
  ['/api/admin/supporter/grant', { methods: POST, form: true }],
  ['/api/admin/supporter/revoke', { methods: POST, form: true }],
  ['/api/admin/supporter/refund', { methods: POST, form: true }],
  ['/api/admin/supporter/history', { methods: GET }],
]);

/** the lists the console exports as CSV; what `/api/admin/export` will write to the log */
export const ADMIN_EXPORTS: ReadonlySet<string> = new Set(['accounts', 'sessions', 'reports', 'audit', 'user-matches']);

export type SecretState = 'unset' | 'weak' | 'ok';
export function adminSecretState(raw: string | undefined): SecretState {
  const s = (raw ?? '').trim();
  if (!s) return 'unset';
  return s.length < ADMIN_SECRET_MIN ? 'weak' : 'ok';
}

/** constant-time: both sides are hashed first, so neither content nor length shows in timing */
export function adminSecretMatches(given: string | undefined, configured: string | undefined): boolean {
  if (!given || adminSecretState(configured) !== 'ok') return false;
  const h = (s: string): Buffer => createHash('sha256').update(s.trim()).digest();
  return timingSafeEqual(h(given), h(configured as string));
}

/** `true` at most once per key per window, and at most `cap` keys at a time: bounds log rows */
export class OncePer {
  private seen = new Map<string, number>();
  constructor(
    private windowMs: number,
    private cap = 200,
  ) {}
  first(key: string, now = Date.now()): boolean {
    for (const [k, at] of this.seen) if (now - at >= this.windowMs) this.seen.delete(k);
    if (this.seen.has(key) || this.seen.size >= this.cap) return false;
    this.seen.set(key, now);
    return true;
  }
}

/** a sliding count per key, bounded in keys */
class Counter {
  private hits = new Map<string, number[]>();
  constructor(
    private windowMs: number,
    readonly max: number,
  ) {}
  full(key: string, now: number): boolean {
    const live = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (live.length) this.hits.set(key, live);
    else this.hits.delete(key);
    return live.length >= this.max;
  }
  add(key: string, now: number): void {
    if (this.hits.size >= 5000 && !this.hits.has(key)) this.hits.clear();
    this.hits.set(key, [...(this.hits.get(key) ?? []), now]);
  }
}

/** irreversible per-account actions one admin may take per hour, so a stolen session cannot
 *  empty the site. The console's delete button quotes this number (`AdminUser.tsx`). */
export const DESTRUCTIVE_PER_HOUR = 30;
/** wrong secrets from one address before it is refused unread; signed-in admins never count */
export const SECRET_FAILS = 20;
const SECRET_WINDOW_MS = 10 * 60_000;

export interface AdminAsk {
  method: string | undefined;
  path: string;
  /** the VERIFIED token's account, or null */
  userId: string | null;
  secret?: string;
  /** the caller put `secret=` in the URL (never read, only answered) */
  secretInUrl?: boolean;
  addr: string;
}
export type AdminVerdict =
  | { ok: true; actor: string; route: AdminRoute }
  | { ok: false; status: 401 | 403 | 404 | 405 | 429; error: string };

export class AdminGate {
  private fails = new Counter(SECRET_WINDOW_MS, SECRET_FAILS);
  private destructive = new Counter(3_600_000, DESTRUCTIVE_PER_HOUR);
  private denied = new OncePer(10 * 60_000);
  constructor(
    private opts: {
      isAdmin: (userId: string) => boolean;
      /** a function, because LAN mode scrubs the variable after modules load */
      secret: () => string | undefined;
      /** a signed-in account that is not an admin tried a route; already rate-bounded */
      onDenied?: (userId: string, path: string, method: string) => void;
      now?: () => number;
    },
  ) {}

  check(a: AdminAsk): AdminVerdict {
    const now = this.opts.now?.() ?? Date.now();
    const route = ADMIN_ROUTES.get(a.path);
    const no = (status: 401 | 403 | 404 | 405 | 429, error: string): AdminVerdict => ({ ok: false, status, error });

    let actor: string | null = null;
    if (a.userId && this.opts.isAdmin(a.userId)) {
      actor = a.userId;
    } else if (a.secret) {
      if (this.fails.full(a.addr, now)) return no(429, 'Muitas tentativas. Espere alguns minutos.');
      if (!adminSecretMatches(a.secret, this.opts.secret())) {
        this.fails.add(a.addr, now);
        return no(403, 'forbidden');
      }
      if (route && !route.secret) return no(403, 'Esta ação precisa de um admin logado, não do ADMIN_SECRET.');
      actor = 'secret';
    }
    if (!actor) {
      if (a.userId) {
        // the path is recorded only when it is one of ours: an unknown one is the caller's text
        const path = route ? a.path : 'unknown';
        if (this.denied.first(`${a.userId}|${path}`, now)) this.opts.onDenied?.(a.userId, path, a.method ?? '?');
        return no(403, 'forbidden');
      }
      return no(401, a.secretInUrl ? `O segredo não é aceito na URL. Envie no cabeçalho ${ADMIN_SECRET_HEADER}.` : 'unauthorized');
    }
    if (!route) return no(404, 'unknown admin route');
    if (!(route.methods as readonly string[]).includes(a.method ?? '')) return no(405, 'method not allowed');
    if (route.budget) {
      if (this.destructive.full(actor, now)) {
        return no(429, `Limite de ${DESTRUCTIVE_PER_HOUR} exclusões por hora atingido. Tente mais tarde.`);
      }
      this.destructive.add(actor, now);
    }
    return { ok: true, actor, route };
  }
}

/** The address a wrong secret is counted against. The LAST `x-forwarded-for` entry is the one
 *  our own proxy wrote; anything before it came from the caller. */
export function gateAddr(req: IncomingMessage): string {
  const v = req.headers['x-forwarded-for'];
  const last = (Array.isArray(v) ? v.join(',') : (v ?? '')).split(',').pop()?.trim();
  return last || req.socket.remoteAddress || '';
}

export const ADMIN_BODY_MAX = 16 * 1024;
/** Read a small admin POST body. Past the cap it rejects and stops KEEPING what arrives; the
 *  old reader rejected but went on buffering. */
export function readAdminBody(req: IncomingMessage, max = ADMIN_BODY_MAX): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (c: Buffer) => {
      if (over) return;
      size += c.length;
      if (size > max) {
        over = true;
        parts.length = 0;
        reject(new Error('body too large'));
        return;
      }
      parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
    // a caller that hangs up mid-body must not leave the handler waiting
    req.on('close', () => reject(new Error('closed')));
  });
}

export const isFormBody = (req: IncomingMessage): boolean =>
  (req.headers['content-type'] ?? '').toLowerCase().startsWith('application/x-www-form-urlencoded');

/** a match score as sent: a whole number, present. `Number('')` and `Number(null)` are both 0. */
export function scoreParam(raw: string | null): number | null {
  return raw !== null && /^\d{1,6}$/.test(raw) ? Number(raw) : null;
}
