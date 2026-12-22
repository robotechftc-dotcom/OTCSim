/**
 * ADMIN GATE CHECKS — `npx tsx scripts/adminsecsmoke.ts`. In process, no database, no socket to
 * anything but itself, about a second.
 */
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import {
  ADMIN_EXPORTS,
  ADMIN_ROUTES,
  ADMIN_SECRET_MIN,
  AdminGate,
  DESTRUCTIVE_PER_HOUR,
  OncePer,
  SECRET_FAILS,
  adminSecretMatches,
  adminSecretState,
  gateAddr,
  readAdminBody,
  scoreParam,
  type AdminAsk,
} from '../server/adminGate';
import { csvCell } from '../src/ui/adminCsv';

let failures = 0;
const check = (name: string, ok: boolean): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

const SECRET = 'test-only-'.padEnd(ADMIN_SECRET_MIN + 8, 'x');
const make = (secret: string | undefined = SECRET) => {
  const s = { now: 1_000_000, denied: [] as string[] };
  const gate = new AdminGate({
    isAdmin: (id) => id === 'boss',
    secret: () => secret,
    onDenied: (id, path) => s.denied.push(`${id} ${path}`),
    now: () => s.now,
  });
  const ask = (a: Partial<AdminAsk>): number => {
    const v = gate.check({ method: 'POST', path: '/api/admin/announce', userId: null, addr: 'a', ...a });
    return v.ok ? 200 : v.status;
  };
  return { s, gate, ask };
};

// ---- who gets in
{
  const { gate, ask } = make();
  check('no credential is 401 on every route', [...ADMIN_ROUTES.keys()].every((path) => ask({ path }) === 401));
  check('an account that is not an admin is 403 on every route', [...ADMIN_ROUTES.keys()].every((path) => ask({ path, userId: 'kid' }) === 403));
  check('a signed-in admin passes', ask({ userId: 'boss' }) === 200);
  const v = gate.check({ method: 'POST', path: '/api/admin/announce', userId: null, secret: SECRET, addr: 'a' });
  check('the secret in the header opens an operations route, as actor "secret"', v.ok && v.actor === 'secret');
  check('the secret in the URL opens nothing', ask({ secretInUrl: true }) === 401);
  check('a wrong secret is 403', ask({ secret: SECRET + 'y' }) === 403);
  check('an unknown path is 404 for an admin', ask({ userId: 'boss', path: '/api/admin/nope' }) === 404);
  check('an unknown path tells a stranger nothing', ask({ path: '/api/admin/nope' }) === 401);
}

// ---- what the secret may do
{
  const { ask } = make();
  const personal = [...ADMIN_ROUTES.keys()].filter((p) => /\/(users?|supporter|reports|score-reports|audit|presence|records?|standing|match(es)?|export)(\/|$)/.test(p));
  check('no route that touches accounts accepts the secret', personal.length > 15 && personal.every((path) => ask({ path, secret: SECRET }) === 403));
  check('the replay purge does not accept the secret', ask({ path: '/api/admin/season/purge-replays', secret: SECRET }) === 403);
  check('a weak secret is treated as unset', adminSecretState('short') === 'weak' && !adminSecretMatches('short', 'short'));
  check('an unset secret matches nothing', !adminSecretMatches('', undefined) && !adminSecretMatches('x', undefined) && !adminSecretMatches('', ''));
  check('a weak secret does not lock the signed-in admin out', make('short').ask({ userId: 'boss' }) === 200);
}

// ---- methods
{
  const { ask } = make();
  const mutations = [...ADMIN_ROUTES].filter(([, r]) => !(r.methods as readonly string[]).includes('GET')).map(([p]) => p);
  check('every POST-only route refuses GET', mutations.length > 12 && mutations.every((path) => ask({ path, userId: 'boss', method: 'GET' }) === 405));
  check('PUT, DELETE and HEAD are refused', ['PUT', 'DELETE', 'HEAD'].every((method) => ask({ path: '/api/admin/match', userId: 'boss', method }) === 405));
}

// ---- limits
{
  const { s, ask } = make();
  for (let i = 0; i < SECRET_FAILS; i++) ask({ secret: 'wrong' });
  check('repeated wrong secrets from one address are refused', ask({ secret: SECRET }) === 429);
  check('a signed-in admin at that address is not', ask({ userId: 'boss' }) === 200);
  check('another address is not', ask({ secret: SECRET, addr: 'b' }) === 200);
  s.now += 11 * 60_000;
  check('and it wears off', ask({ secret: SECRET }) === 200);
  const del = { path: '/api/admin/user/delete', userId: 'boss' };
  for (let i = 0; i < DESTRUCTIVE_PER_HOUR; i++) ask(del);
  check('account deletions are capped per hour', ask(del) === 429);
  check('the cap leaves the rest of the console alone', ask({ path: '/api/admin/user/suspend', userId: 'boss' }) === 200);
  s.now += 3_600_001;
  check('the cap wears off', ask(del) === 200);
}

// ---- the trail
{
  const { s, ask } = make();
  for (let i = 0; i < 5; i++) ask({ userId: 'kid', path: '/api/admin/users', method: 'GET' });
  check('a refused account is recorded once per route', s.denied.join() === 'kid /api/admin/users');
  ask({ userId: 'kid', path: '/api/admin/<anything>' });
  check('an unknown path is not copied into the log', s.denied[1] === 'kid unknown');
  const once = new OncePer(1000, 2);
  check('OncePer is bounded in keys', once.first('a', 0) && once.first('b', 0) && !once.first('c', 0) && once.first('c', 1000));
}

// ---- inputs
{
  check('a missing, blank, fractional or huge score is refused', [null, '', 'x', '-1', '1.5', '1e3', 'Infinity', '9999999'].every((v) => scoreParam(v) === null));
  check('a real score is read', scoreParam('0') === 0 && scoreParam('142') === 142);
  const req = (h: Record<string, string>): IncomingMessage => ({ headers: h, socket: { remoteAddress: 'sock' } }) as unknown as IncomingMessage;
  check('only the proxy-written forwarded address counts', gateAddr(req({ 'x-forwarded-for': 'made-up, real' })) === 'real' && gateAddr(req({ 'fly-client-ip': 'made-up' })) === 'sock');
  const body = (chunks: Buffer[], max?: number): Promise<string | null> => {
    const p = new PassThrough();
    const r = readAdminBody(p as unknown as IncomingMessage, max).catch(() => null);
    for (const c of chunks) p.write(c);
    p.end();
    return r;
  };
  const accented = Buffer.from('ação');
  check('a body split inside an accented letter survives', (await body([accented.subarray(0, 2), accented.subarray(2)])) === 'ação');
  check('a body past the cap is refused', (await body([Buffer.alloc(10), Buffer.alloc(10)], 15)) === null);
  const gone = new PassThrough();
  const pending = readAdminBody(gone as unknown as IncomingMessage).then(() => 'read', () => 'refused');
  gone.destroy();
  check('a caller that hangs up does not leave the handler waiting', (await pending) === 'refused');
}

// ---- CSV
{
  check('a name that looks like a formula is neutralised', ['=1+1', '+1', '-1', '@x', '\t=1', ' =1'].every((v) => csvCell(v).startsWith('"\'')));
  check('numbers and plain names are untouched', csvCell(-5) === '"-5"' && csvCell('Ana "A"') === '"Ana ""A"""' && csvCell(null) === '""');
}

// ---- the server still goes through the gate
{
  const src = readFileSync(new URL('../server/index.ts', import.meta.url), 'utf8');
  check('server/index.ts never reads the secret from the URL', !/searchParams\.get\('secret'\)/.test(src));
  const paths = [...new Set([...src.matchAll(/'(\/api\/admin\/[a-z/-]+)'/g)].map((m) => m[1]))].filter((p) => p !== '/api/admin/status' && p !== '/api/admin/');
  check('every admin path the server handles is in the table, and the reverse', paths.length === ADMIN_ROUTES.size && paths.every((p) => ADMIN_ROUTES.has(p)));
  const api = readFileSync(new URL('../src/net/api.ts', import.meta.url), 'utf8');
  const kinds = /type AdminExportList = ([^;]+);/.exec(api)?.[1].match(/[a-z-]+/g) ?? [];
  check('the export lists match on both sides', kinds.length === ADMIN_EXPORTS.size && kinds.every((k) => ADMIN_EXPORTS.has(k)));
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
