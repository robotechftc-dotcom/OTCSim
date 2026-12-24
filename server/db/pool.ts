import pg from 'pg';
import { LAN_MODE } from '../lanMode';

/**
 * Postgres (Neon) connection pool. The Fly game server is a long-lived process,
 * so a standard `pg.Pool` is the right fit (not the edge/serverless HTTP driver).
 *
 * When `DATABASE_URL` is unset the pool is null and ALL persistence NO-OPS - the
 * game, lobby, and matches keep working; only leaderboards/records/ELO are off.
 * That keeps local dev and a boards-less deploy trivial. Neon connection strings
 * already carry `?sslmode=require`.
 *
 * WHAT NEON ACTUALLY BILLS, because it is not what you would guess and it decides
 * how the code above this layer has to be written:
 *
 *   Neon charges CU-HOURS = compute size x WALL-CLOCK TIME AWAKE. The compute
 *   suspends after five consecutive minutes with NO QUERIES and stops billing the
 *   moment it does. So the price of a query is not the query, it is the five-minute
 *   wake it pins open - and any timer firing faster than that pins the compute open
 *   permanently, ~730 h/month, whether or not a single person is playing.
 *
 * Consequences:
 *   - CONNECTIONS ARE FREE. Idle pooled connections do not defer suspend (only an
 *     open transaction does), so `max` and `idleTimeoutMillis` are sized for
 *     concurrency and socket hygiene, NOT for cost. DB_POOL_MAX (default 10) on the
 *     one server sits far inside Neon's connection ceiling; raising it would not
 *     cost a cent more and lowering it would not save one.
 *   - QUERY TIMING IS EVERYTHING. Anything recurring must be gated on real
 *     activity or it quietly converts a bursty workload into an always-on bill.
 *     See the "IDLE MEANS SILENT" block in server/index.ts.
 *   - `idleTimeoutMillis` well under the five-minute window means the pool has
 *     normally released its sockets before Neon pulls them, so a suspend rarely
 *     surfaces as an error - the next query just pays a ~500ms wake.
 */
/**
 * The DSN, or nothing at all on a LAN server.
 *
 * ⚠️ **`LAN_MODE` WINS OVER A CONFIGURED `DATABASE_URL`, ALWAYS.** A self-hosted server is a
 * machine its operator controls (docs/lan-selfhost.md), so a connection from one to the real
 * database would be a connection the cloud has no reason to trust holding write access to
 * every board. The refusal is HERE, in the module body, rather than in the boot sequence that
 * calls `enforceLanPolicy()`: this file's body runs the moment anything imports it, which is
 * before `server/index.ts` executes a single statement of its own, so a check that ran later
 * would already have built the pool. See `server/lanMode.ts`.
 */
const url = LAN_MODE ? undefined : process.env.DATABASE_URL;

/**
 * The bits of `pg.Pool` the repo actually uses.
 *
 * Named as an interface rather than typing everything `pg.Pool` so a TEST can
 * substitute an in-process Postgres (`scripts/dbtest.ts` runs the real payment
 * paths against PGlite — there is no Postgres on a dev machine, and "verified by
 * reading" is how the first version of the Ko-fi claim shipped un-run). A
 * `pg.Pool` satisfies this structurally; nothing about production changes.
 */
export interface DbClient {
  query<T extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
  /** pass an error (or true) to DISCARD the connection instead of returning it to the pool */
  release(err?: Error | boolean): void;
}

export interface DbPool {
  query<T extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
  connect(): Promise<DbClient>;
}

/** a positive integer from the environment, else the default (a typo must not become NaN) */
function envInt(name: string, fallback: number, min = 0): number {
  const raw = process.env[name];
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
}

/**
 * How long ONE statement may run before it is abandoned (0 = no limit). A stuck query would
 * otherwise hold one of a handful of connections forever, and enough of them stop the server.
 * Generous on purpose: rating recalculations and reward jobs run through `tx`/`q` too.
 *
 * Applied PER QUERY and PER TRANSACTION, never as a startup option: Neon's pooler (PgBouncer)
 * refuses a connection that asks for `statement_timeout` at startup. Migrations are exempt
 * (`migrate.ts` talks to its connection directly).
 */
const STATEMENT_MS = envInt('DB_STATEMENT_TIMEOUT_MS', 60_000);
/** a transaction that stopped talking still holds its row locks; Postgres ends it after this */
const IDLE_TX_MS = STATEMENT_MS ? STATEMENT_MS * 2 : 0;

/**
 * The DSN with the server's certificate CHECKED.
 *
 * Today's `pg` reads `sslmode=require` as verify-full, but the next major version reads it the
 * libpq way (encrypt, check nothing), and `uselibpqcompat=true` or `no-verify` already do. Neon
 * serves a public certificate, so for a Neon host the only right answer is verify-full and it
 * is written in, whatever the DSN says. Any other host keeps its own setting: a database on the
 * same private network may have no TLS at all, and refusing it would take the site down.
 * Edited as text, not through `URL`, so a password's encoding is never touched.
 */
export function secureDsn(dsn: string): { dsn: string; warning: string | null } {
  let host = '';
  try {
    host = new URL(dsn).hostname.toLowerCase();
  } catch {
    return { dsn, warning: null }; // pg says what is wrong with it
  }
  const [base, query = ''] = dsn.split(/\?(.*)/s);
  const params = query.split('&').filter(Boolean);
  const nameOf = (p: string): string => p.split('=')[0].toLowerCase();
  if (host.endsWith('.neon.tech')) {
    const kept = params.filter((p) => nameOf(p) !== 'sslmode' && nameOf(p) !== 'uselibpqcompat');
    return { dsn: `${base}?${[...kept, 'sslmode=verify-full'].join('&')}`, warning: null };
  }
  const mode = params.find((p) => nameOf(p) === 'sslmode')?.split('=')[1]?.toLowerCase();
  const local = !host.includes('.') || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  const weak = !mode || mode === 'disable' || mode === 'no-verify' || params.some((p) => nameOf(p) === 'uselibpqcompat');
  return {
    dsn,
    warning:
      weak && !local
        ? '[db] ⚠️ DATABASE_URL aponta para um host remoto sem verificar o certificado (use sslmode=verify-full)'
        : null,
  };
}

const secured = url ? secureDsn(url) : null;
if (secured?.warning) console.warn(secured.warning);

export let dbEnabled = !!url;

export let pool: DbPool | null = secured
  ? new pg.Pool({
      connectionString: secured.dsn,
      max: envInt('DB_POOL_MAX', 10, 1),
      keepAlive: true,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    })
  : null;

if (!dbEnabled) {
  console.warn(
    LAN_MODE
      ? '[db] LAN_MODE=1 — no database on a self-hosted server, whatever DATABASE_URL says'
      : '[db] DATABASE_URL unset — records/leaderboards/ELO disabled (play still works)',
  );
}

if (pool instanceof pg.Pool) pool.on('error', (e) => console.error('[db] idle client error:', e));

/**
 * Point the repo at a different Postgres. TEST-ONLY — nothing in `server/` calls
 * this, and with `DATABASE_URL` set the production pool is already built by the
 * time any test could. `let` + ESM live bindings mean importers see the swap.
 */
export function setPoolForTests(p: DbPool | null): void {
  // ...and not even a test may hand a LAN server a database. `scripts/dbtest.ts` never sets
  // LAN_MODE, so this costs it nothing; what it buys is that "LAN_MODE ⇒ no pool" is true of
  // the process rather than true of one assignment at the top of this file.
  if (LAN_MODE) {
    console.warn('[db] setPoolForTests ignored — LAN_MODE=1');
    return;
  }
  pool = p;
  dbEnabled = !!p;
}

/**
 * WHAT CHANGED, for the one server that keeps answers in memory (`setSoloPresence`, repo.ts).
 * `peopleVersion` moves whenever a statement writes a table the friends list is read from. It is
 * read off the SQL, in the one place every statement passes, so a write added later cannot forget
 * to say so. A new profile has no friends yet and does not count.
 */
let version = 0;
let lastQueryAt = 0;
const PEOPLE_WRITE =
  /\b(?:(?:update|delete\s+from)\s+(?:profiles|friendships|friend_requests|friend_blocks|room_invites)|insert\s+into\s+(?:friendships|friend_requests|friend_blocks|room_invites))\b/i;
export const peopleVersion = (): number => version;
export const bumpPeople = (): void => void version++;
/** ms since the database last heard from us: under five minutes it is still awake */
export const sinceLastQuery = (): number => Date.now() - lastQueryAt;

/** parameterized query → rows. Throws if the DB is disabled; callers use the
 * repo helpers (which guard on `dbEnabled`) rather than calling this directly. */
export async function q<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  if (!pool) throw new Error('DB disabled (DATABASE_URL unset)');
  lastQueryAt = Date.now();
  try {
    if (STATEMENT_MS && pool instanceof pg.Pool) {
      // on a timeout pg-pool discards the connection, so a stuck one never goes back in the pool
      return (await pool.query<T>({ text, values: params, query_timeout: STATEMENT_MS } as pg.QueryConfig)).rows;
    }
    return (await pool.query<T>(text, params)).rows;
  } finally {
    // even when it failed: a statement that timed out here may still have landed there
    if (PEOPLE_WRITE.test(text)) version++;
  }
}

/**
 * A connection dropped WHILE BORROWED emits 'error' on the client itself (the pool only listens
 * to idle ones), and an 'error' nobody listens to is an uncaught exception. The query in flight
 * already rejects, so listening is all that is needed. Returns the un-listen.
 */
export function guardClient(client: DbClient): () => void {
  if (!(client instanceof pg.Client)) return () => {};
  const onError = (e: Error): void => console.error('[db] connection lost in a transaction:', e.message);
  client.on('error', onError);
  return () => void client.off('error', onError);
}

/** a scoped query function bound to ONE connection inside a transaction */
export type Tx = <T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: unknown[],
) => Promise<T[]>;

/**
 * Run `fn` inside a transaction on a single pooled connection, committing on
 * return and rolling back on throw.
 *
 * `q()` takes a connection from the pool PER CALL, so a sequence of `q()`s is
 * not atomic and can even interleave across connections. Anywhere correctness
 * depends on two statements landing together — accepting a friend request is
 * "delete the request AND insert the friendship", and a half-applied version
 * either drops a request that was never honoured or mints a friendship nobody
 * asked for — the statements must share one connection. That is what this is for.
 */
export async function tx<T>(fn: (query: Tx) => Promise<T>): Promise<T> {
  if (!pool) throw new Error('DB disabled (DATABASE_URL unset)');
  const client = await pool.connect();
  const unguard = guardClient(client);
  let broken = false;
  let wrotePeople = false;
  lastQueryAt = Date.now();
  try {
    // one round trip; `set local` ends with the transaction, which is what a pooler needs
    await client.query(
      STATEMENT_MS
        ? `begin; set local statement_timeout = ${STATEMENT_MS}; set local idle_in_transaction_session_timeout = ${IDLE_TX_MS}`
        : 'begin',
    );
    const query: Tx = async <R extends pg.QueryResultRow>(text: string, params: unknown[] = []) => {
      wrotePeople ||= PEOPLE_WRITE.test(text);
      return (await client.query<R>(text, params)).rows;
    };
    const out = await fn(query);
    await client.query('commit');
    return out;
  } catch (e) {
    // a rollback that fails means the connection is gone: do not hand it to the next caller
    await client.query('rollback').catch(() => (broken = true));
    throw e;
  } finally {
    // after the commit: before it, a reader would cache the old rows under the new version
    if (wrotePeople) version++;
    unguard();
    client.release(broken);
  }
}
