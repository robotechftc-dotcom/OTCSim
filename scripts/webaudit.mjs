/**
 * WEB HARDENING AUDIT: `node scripts/webaudit.mjs`. Zero dependencies, instant, no network.
 *
 * vercel.json is plain JSON and cannot explain or check itself, and what it holds fails quietly:
 * a stale script hash only shows up as a console warning (and, once the policy is enforced, as a
 * wrong first-paint theme). Like `contrast`, NOT in `npm test`. The reasons for each value are in
 * docs/seguranca.md.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `\n      ${detail}` : ''}`);
  if (!ok) failures++;
};
// the browser hashes the script text after CRLF has been folded to LF
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

const all = JSON.parse(read('vercel.json')).headers.find((h) => h.source === '/(.*)').headers;
const header = (k) => all.find((h) => h.key.toLowerCase() === k)?.value ?? '';
const parse = (csp) =>
  Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
const live = parse(header('content-security-policy'));
const report = parse(header('content-security-policy-report-only'));

// ---- CSP -------------------------------------------------------------------
check(
  'csp: the enforced policy keeps object-src, base-uri and form-action closed',
  live['object-src']?.join() === "'none'" && live['base-uri']?.join() === "'self'" && live['form-action']?.join() === "'self'",
);
check(
  'csp: Discord may still frame the activity',
  ['https://discord.com', 'https://*.discord.com', 'https://*.discordsays.com'].every((o) => live['frame-ancestors']?.includes(o)),
);
const scripts = report['script-src'] ?? [];
check("csp: script-src has no 'unsafe-inline' and no 'unsafe-eval'", !scripts.some((s) => /unsafe-(inline|eval)'/.test(s) && s !== "'wasm-unsafe-eval'"));
check("csp: Rapier's wasm may compile", scripts.includes("'wasm-unsafe-eval'"));

const html = read('index.html');
const inline = [...html.matchAll(/<script(?![^>]*\b(?:src|type)=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const hashes = inline.map((s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`);
check('csp: index.html still has its inline theme script', inline.length >= 1);
check(
  'csp: every inline script in index.html is allowed by hash',
  hashes.every((h) => scripts.includes(h)),
  `script-src must contain ${hashes.join(' ')}`,
);
check(
  'csp: no stale hash is left behind',
  scripts.filter((s) => s.startsWith("'sha256-")).every((s) => hashes.includes(s)),
);

// ---- Permissions-Policy ----------------------------------------------------
const pp = header('permissions-policy');
check('permissions-policy: camera, microphone and location are off', ['camera=()', 'microphone=()', 'geolocation=()'].every((d) => pp.includes(d)));
check(
  'permissions-policy: nothing the game uses is switched off',
  !/\b(gamepad|fullscreen|autoplay|screen-wake-lock|clipboard-write|web-share)=\(\)/.test(pp),
);

// ---- workflows -------------------------------------------------------------
const loose = [];
for (const f of readdirSync('.github/workflows')) {
  for (const m of read(`.github/workflows/${f}`).matchAll(/uses:\s*(\S+)/g)) {
    if (!/@[0-9a-f]{40}$/.test(m[1])) loose.push(`${f}: ${m[1]}`);
  }
}
check('workflows: every action is pinned to a commit SHA', loose.length === 0, loose.join(', '));

console.log(failures ? `\n${failures} failure(s)` : '\nall passed');
process.exit(failures ? 1 : 0);
