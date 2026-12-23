/**
 * ACCOUNT / LOGIN SECURITY — the controls in front of the user API, in process.
 *
 * No database and no real auth service: a throwaway key set is served on 127.0.0.1 and tokens
 * are signed with it, so `verifyAuthToken` and `handleApi` run exactly as in production.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';

let failures = 0;
let checks = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  checks++;
  if (ok) return;
  failures++;
  console.log(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}`);
}

async function main(): Promise<void> {
  for (const k of ['DATABASE_URL', 'LAN_MODE', 'NEON_AUTH_ISSUER', 'NEON_AUTH_AUDIENCE', 'REQUIRE_VERIFIED_EMAIL',
    'FLY_APP_NAME', 'MODERATION_API_KEY', 'OPENAI_API_KEY', 'NEON_AUTH_JWKS_URL']) delete process.env[k];
  process.env.MODERATION_BLOCKLIST = 'zorpword'; // a made-up word, like dbtest's

  const good = await generateKeyPair('EdDSA');
  const stranger = await generateKeyPair('EdDSA');
  const jwk = { ...(await exportJWK(good.publicKey)), kid: 'k1', alg: 'EdDSA', use: 'sig' };
  const keys = createServer((_q, r) => {
    r.writeHead(200, { 'content-type': 'application/json' });
    r.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((done) => keys.listen(0, '127.0.0.1', done));
  process.env.NEON_AUTH_URL = `http://127.0.0.1:${(keys.address() as AddressInfo).port}/auth`;

  const { verifyAuthToken, seedHandle, revokeUserTokens } = await import('../server/auth');
  const { handleApi } = await import('../server/api');
  const { kofiTokenOk } = await import('../server/kofi');
  const { clientIp } = await import('../server/analytics');

  const now = Math.floor(Date.now() / 1000);
  const sign = (claims: JWTPayload, key = good.privateKey): Promise<string> =>
    new SignJWT({ sub: 'u1', name: 'equipe1', iat: now, exp: now + 600, ...claims })
      .setProtectedHeader({ alg: 'EdDSA', kid: 'k1' })
      .sign(key);

  // ---- the token ----
  const quiet = console.log;
  console.log = (...a: unknown[]) => (String(a[0]).startsWith('[auth]') ? undefined : quiet(...a));
  check('a good token is accepted', (await verifyAuthToken(await sign({})))?.userId === 'u1');
  check('no token is anonymous', (await verifyAuthToken(undefined)) === null);
  check('another key is refused', (await verifyAuthToken(await sign({}, stranger.privateKey))) === null);
  check('an expired token is refused', (await verifyAuthToken(await sign({ exp: now - 60 }))) === null);
  check('a token with no exp is refused', (await verifyAuthToken(await sign({ exp: undefined }))) === null);
  check('an HMAC token is refused', (await verifyAuthToken(
    await new SignJWT({ sub: 'u1', exp: now + 600 }).setProtectedHeader({ alg: 'HS256', kid: 'k1' }).sign(new TextEncoder().encode('x'.repeat(32))),
  )) === null);
  check('a session-less token is nobody', (await verifyAuthToken(await sign({ role: 'anonymous' }))) === null);

  process.env.NEON_AUTH_ISSUER = 'https://auth.example';
  check('issuer set: another issuer is refused', (await verifyAuthToken(await sign({ iss: 'https://other.example' }))) === null);
  check('issuer set: the right one passes', !!(await verifyAuthToken(await sign({ iss: 'https://auth.example' }))));
  delete process.env.NEON_AUTH_ISSUER;
  process.env.NEON_AUTH_AUDIENCE = 'game';
  check('audience set: a token without it is refused', (await verifyAuthToken(await sign({}))) === null);
  check('audience set: the right one passes', !!(await verifyAuthToken(await sign({ aud: 'game' }))));
  delete process.env.NEON_AUTH_AUDIENCE;

  revokeUserTokens('gone', now * 1000);
  check('a deleted account\'s old token is refused', (await verifyAuthToken(await sign({ sub: 'gone' }))) === null);
  check('signing in again works', !!(await verifyAuthToken(await sign({ sub: 'gone', iat: now + 1 }))));
  check('nobody else is affected', !!(await verifyAuthToken(await sign({}))));

  // ---- the public name ----
  const noName = await verifyAuthToken(await sign({ name: undefined, email: 'aluna@example.com' }));
  check('the e-mail is never the public name', noName?.handle === 'Player', noName);
  check('an e-mail in `name` is not published', seedHandle('aluna@example.com') === 'Player');
  check('a full name keeps its first word only', seedHandle('Maria Eduarda Silva') === 'Maria');
  check('a sign-up username passes whole', seedHandle('robotech26914') === 'robotech26914');
  check('a seed name is bounded', seedHandle('a'.repeat(500)).length === 24);
  check('a seed name meets the word list', seedHandle('Zorpword') === 'Player');

  // ---- the routes ----
  const call = async (method: string, url: string, o: { token?: string; body?: string; ip?: string } = {}) => {
    const req = new PassThrough() as unknown as IncomingMessage;
    Object.assign(req, {
      method, url, socket: { remoteAddress: '127.0.0.1' },
      headers: { ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...(o.ip ? { 'x-forwarded-for': o.ip } : {}) },
    });
    let status = 0;
    let head: Record<string, string> = {};
    let text = '';
    const res = {
      writeHead: (c: number, h: Record<string, string> = {}) => { status = c; head = h; },
      end: (s = '') => { text = String(s); },
      once: () => {}, off: () => {},
    } as unknown as ServerResponse;
    (req as unknown as PassThrough).end(o.body ?? '');
    await handleApi(req, res);
    return { status, head, body: text ? JSON.parse(text) : null };
  };
  const post = (url: string, token: string | undefined, body: unknown) => call('POST', url, { token, body: JSON.stringify(body) });

  const personal: [string, string][] = [
    ['GET', '/api/user/settings'], ['POST', '/api/user/settings'], ['GET', '/api/user/privacy'], ['POST', '/api/user/privacy'],
    ['GET', '/api/user/rewards'], ['POST', '/api/user/rewards/claim'], ['POST', '/api/user/badges'], ['GET', '/api/user/notices'],
    ['POST', '/api/user/notices/read'], ['GET', '/api/user/reports'], ['GET', '/api/user/links'], ['GET', '/api/link/github/start'],
    ['POST', '/api/link/github/unlink'], ['POST', '/api/user/accept-terms'], ['GET', '/api/user/entitlements'], ['GET', '/api/practice'],
    ['POST', '/api/practice'], ['POST', '/api/user/claim-kofi'], ['GET', '/api/user/export'], ['POST', '/api/user/delete'],
    ['POST', '/api/user/handle'], ['POST', '/api/user/username'], ['GET', '/api/friends'], ['POST', '/api/friends/request'],
  ];
  for (const [m, p] of personal) check(`${m} ${p} needs a sign-in`, (await call(m, p, { body: '{}' })).status === 401);

  const me = await sign({ sub: 'me' });
  const mine = await call('GET', '/api/user/settings', { token: me });
  check('a personal answer is not cacheable', mine.status === 200 && mine.head['cache-control'] === 'no-store', mine);
  check('an e-mail is refused as a display name', (await post('/api/user/handle', me, { handle: 'ana@example.com' })).status === 400);
  check('an ordinary display name is accepted', (await post('/api/user/handle', me, { handle: 'Equipe @ Sergipe' })).status === 200);
  check('a body that is not an object is a 400', (await post('/api/user/title', me, null)).status === 400);
  check('an oversized small body is a 400', (await post('/api/user/title', me, { title: 'x'.repeat(20_000) })).status === 400);
  check('a malformed path escape is a 400', (await call('GET', '/api/profile/%E0%A4%A')).status === 400);
  check('an out-of-range season is a 400', (await call('GET', '/api/elo?season=99999999999')).status === 400);

  const busy = await sign({ sub: 'busy' });
  let last = 0;
  for (let i = 0; i < 21; i++) last = (await post('/api/user/handle', busy, { handle: `nome${i}` })).status;
  check('name changes are bounded per account', last === 429, last);
  check('another account is not', (await post('/api/user/handle', me, { handle: 'outra' })).status === 200);

  let search = 0;
  for (let i = 0; i < 1201; i++) search = (await call('GET', '/api/users/search?q=ab', { ip: '203.0.113.7' })).status;
  check('public search is bounded per address', search === 429, search);
  check('another address is not', (await call('GET', '/api/users/search?q=ab', { ip: '203.0.113.8' })).status === 200);

  // the logo and the state request had no limit (audit 2026-12-23): 150 in a row were all taken
  const looper = await sign({ sub: 'looper' });
  for (let i = 0; i < 21; i++) last = (await post('/api/user/logo', looper, { logo: null })).status;
  check('logo uploads are bounded per account', last === 429, last);
  check('...and another account is not', (await post('/api/user/logo', me, { logo: null })).status !== 429);

  // ---- which pages may read the API ----
  const { corsOrigin, restrictCors } = await import('../server/limits');
  for (const o of ['https://onlinetechchallenge.com.br', 'https://otcsim.vercel.app', 'https://otcsim-git-main-robo-tech5.vercel.app', 'https://123.discordsays.com', 'http://localhost:5173', 'http://192.168.0.7:8787'])
    check(`cors: ${o} may read`, corsOrigin(o) === o);
  for (const o of ['https://evil.example', 'http://onlinetechchallenge.com.br', 'https://onlinetechchallenge.com.br.evil.example', 'https://xonlinetechchallenge.com.br', 'https://otcsim-a-robo-tech5.vercel.app.evil.example', 'https://evil.example/.discordsays.com', 'https://192.168.0.7.evil.example', 'http://8.8.8.8', 'http://10.evil.example', 'null'])
    check(`cors: ${o} may not`, corsOrigin(o) === null);
  check('cors: ALLOWED_ORIGINS adds a page', corsOrigin('https://novo.example', ['https://novo.example']) === 'https://novo.example');
  const answered = (origin: string | undefined): Record<string, string> => {
    let seen: Record<string, string> = {};
    const res = { writeHead: (_c: number, h: Record<string, string>) => { seen = h; return res; } } as unknown as ServerResponse;
    restrictCors({ headers: { origin } } as unknown as IncomingMessage, res, []);
    res.writeHead(200, { 'content-type': 'x', 'access-control-allow-origin': '*' });
    return seen;
  };
  check('cors: our page is echoed, and the cache keyed by it', answered('https://otcsim.vercel.app')['access-control-allow-origin'] === 'https://otcsim.vercel.app' && answered('https://otcsim.vercel.app').vary === 'origin');
  check('cors: a stranger gets no header, and the rest of the answer', !('access-control-allow-origin' in answered('https://evil.example')) && answered('https://evil.example')['content-type'] === 'x');

  // ---- the webhook ----
  process.env.KOFI_VERIFICATION_TOKEN = 'fixture-token';
  check('the webhook refuses a wrong token', (await post('/api/kofi/webhook', undefined, { verification_token: 'nope' })).status === 401);
  check('the webhook refuses a missing token', (await post('/api/kofi/webhook', undefined, {})).status === 401);
  check('the webhook accepts its own token', (await post('/api/kofi/webhook', undefined, { verification_token: 'fixture-token' })).status === 400); // then: no message_id
  check('an empty secret matches nothing', !kofiTokenOk('', ''));

  // ---- the address ----
  const from = (headers: Record<string, string>): string => clientIp({ headers, socket: { remoteAddress: '1.1.1.1' } } as unknown as IncomingMessage);
  check('off Fly, a typed fly-client-ip is ignored', from({ 'fly-client-ip': '9.9.9.9', 'x-forwarded-for': '2.2.2.2' }) === '2.2.2.2');
  process.env.FLY_APP_NAME = 'x';
  check('on Fly it is believed', from({ 'fly-client-ip': '9.9.9.9' }) === '9.9.9.9');

  console.log = quiet;
  keys.close();
  console.log(failures ? `${failures} of ${checks} FAILED` : `authsec: ${checks} checks passed`);
  process.exit(failures ? 1 : 0);
}

void main();
