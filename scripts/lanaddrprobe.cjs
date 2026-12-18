/**
 * A FULL 2v2 ON A LAN SERVER, REACHED BY ADDRESS — four real clients, one robot each.
 *
 * `scripts/lanprobe.cjs` covers the TAB-hosted (WebRTC) path. This covers the path the OTC
 * actually ships, because its game server offers no rendezvous: a laptop runs `npm run lan`,
 * the host plays on `http://localhost:<port>`, and every guest opens `http://<LAN IP>:<port>`
 * in a browser. It drives the real screens — Play ▸ Jogar em LAN ▸ IR PARA A SALA ▸ create /
 * join by code ▸ alliance ▸ FICAR PRONTO ▸ COMEÇAR PARTIDA — then each window holds its OWN
 * keys for the whole match (four different drivers), and at the end reads what the host kept:
 * the self-hosted match lands in the host's device backlog (`keepLanRun`), and its replay has
 * one command track per robot, so "all four robots were driven" is checked off the replay the
 * server recorded, not off anything this script believes it sent.
 *
 *   npm run lan                                  (leave it running)
 *   npx electron scripts/lanaddrprobe.cjs --ip 192.168.1.5 [--port 8787] [--game biobuzz]
 *
 * Windows are SHOWN (small, tiled): a hidden window gets no animation frames, and the client
 * samples the keyboard on its frame loop — a hidden driver would send nothing at all.
 */
const { app, BrowserWindow } = require('electron');

const args = process.argv.slice(2);
function flag(name, fallback) {
  const i = args.indexOf(name);
  if (i >= 0 && args[i + 1]) return args[i + 1];
  return fallback;
}
const PORT = flag('--port', '8787');
const IP = flag('--ip', '127.0.0.1');
const GAME = flag('--game', 'biobuzz');
const HOST_ORIGIN = `http://localhost:${PORT}`;
const GUEST_ORIGIN = `http://${IP}:${PORT}`;

let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function open(tag, i) {
  const win = new BrowserWindow({
    show: true,
    width: 720,
    height: 480,
    x: (i % 2) * 730,
    y: Math.floor(i / 2) * 500,
    title: `lan probe — ${tag}`,
    webPreferences: { backgroundThrottling: false },
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) console.log(`[${tag}] ${message}`);
  });
  win.webContents.on('render-process-gone', (_e, d) => console.log(`[${tag}] renderer gone: ${d.reason}`));
  return win;
}

async function until(win, expr, ms, step = 250) {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await win.webContents.executeJavaScript(expr).catch(() => null);
    if (v) return v;
    if (Date.now() > deadline) return null;
    await sleep(step);
  }
}
const js = (win, expr) => win.webContents.executeJavaScript(expr).catch(() => null);

/** set a React-controlled input (see lanprobe.cjs `typeInto` for why the prototype setter) */
const typeInto = (selector, text) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return false;
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  set.call(el, ${JSON.stringify(text)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`;
/** click the first enabled element whose text CONTAINS `text` (case-insensitive) */
const clickByText = (selector, text) => `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
    .find((b) => b.textContent.trim().toUpperCase().includes(${JSON.stringify(text.toUpperCase())}));
  if (!el || el.disabled) return false;
  el.click();
  return true;
})()`;
/** click the first enabled element whose text IS `text` */
const clickExact = (selector, text) => `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
    .find((b) => b.textContent.trim().toUpperCase() === ${JSON.stringify(text.toUpperCase())});
  if (!el || el.disabled) return false;
  el.click();
  return true;
})()`;

/** synthetic keyboard events — the client's listener reads `key` + `code` off `window` */
const KEY = { w: 'KeyW', a: 'KeyA', s: 'KeyS', d: 'KeyD', q: 'KeyQ', e: 'KeyE', ' ': 'Space', shift: 'ShiftLeft' };
const keyEv = (type, k) =>
  `window.dispatchEvent(new KeyboardEvent(${JSON.stringify(type)}, { key: ${JSON.stringify(k === 'shift' ? 'Shift' : k)}, code: ${JSON.stringify(KEY[k])}, bubbles: true }))`;

/**
 * Each driver's PLAN: a list of [seconds, keys-held] phases, looped. Different per seat, so
 * four tracks that came back identical would mean one input stream got fanned out.
 */
const PLANS = [
  [[2.0, ['w', 'shift']], [1.0, ['e']], [1.5, ['s', ' ']], [1.0, ['a']]],
  [[1.5, ['s']], [1.5, ['d', 'shift']], [1.0, ['q', ' ']], [1.0, ['w']]],
  [[1.0, ['a', 'shift']], [2.0, ['w', 'e']], [1.0, [' ']], [1.5, ['d']]],
  [[2.5, ['d']], [1.0, ['w', ' ']], [1.0, ['s', 'q']], [1.0, ['shift']]],
];

async function drive(win, plan, untilMs) {
  let held = [];
  let i = 0;
  while (Date.now() < untilMs) {
    const [secs, keys] = plan[i % plan.length];
    for (const k of held) if (!keys.includes(k)) await js(win, keyEv('keyup', k));
    for (const k of keys) if (!held.includes(k)) await js(win, keyEv('keydown', k));
    held = keys;
    i++;
    const live = await js(win, `document.querySelector('canvas') ? 1 : 0`);
    if (!live) break;
    await sleep(secs * 1000);
  }
  for (const k of held) await js(win, keyEv('keyup', k));
  return i;
}

async function main() {
  const names = ['Host', 'Guest1', 'Guest2', 'Guest3'];
  const wins = names.map((n, i) => open(n, i));
  const [host, ...guests] = wins;
  console.log(`[lanaddrprobe] host ${HOST_ORIGIN} · guests ${GUEST_ORIGIN} · ${GAME}`);

  // ---- every window reaches the LAN screen from the PLAY menu, and is already connected
  for (const [i, w] of wins.entries()) {
    await w.loadURL(`${i === 0 ? HOST_ORIGIN : GUEST_ORIGIN}/${GAME}/modes`);
  }
  const tiles = [];
  for (const w of wins) tiles.push(await until(w, clickByText('button.ds-tile', 'Jogar em LAN'), 20_000));
  check('menu: "Jogar em LAN" is on the Play screen and opens the LAN screen (×4)', tiles.every(Boolean), tiles.join(','));

  const conn = [];
  for (const w of wins) conn.push(await until(w, `(document.body.innerText.match(/Conectado a\\s+(\\S+)/) || [])[1] || null`, 15_000));
  check(
    'lan: the host is on localhost and every guest adopted the address it opened (×4)',
    conn[0] === `localhost:${PORT}` && conn.slice(1).every((c) => c === `${IP}:${PORT}`),
    conn.join(' | '),
  );

  // ---- the host creates the room
  await until(host, clickExact('button', 'IR PARA A SALA'), 10_000);
  await until(host, typeInto('input.ds-input', 'Host'), 10_000);
  const created = await until(host, clickByText('button', 'CRIAR SALA'), 10_000);
  const code = await until(host, `(document.body.innerText.match(/Sala ([A-Z0-9]{6})/) || [])[1] || null`, 15_000);
  check('room: the host creates a room on its LAN server', !!created && !!code, code || 'no code');
  if (!code) return;

  // ---- each guest joins it by code
  for (const [i, g] of guests.entries()) {
    await until(g, clickExact('button', 'IR PARA A SALA'), 10_000);
    await until(g, clickByText('button', 'Tenho um código'), 10_000);
    await until(g, typeInto('input.ds-input', names[i + 1]), 5_000);
    await until(g, typeInto('input.ds-input[placeholder="6 caracteres"]', code), 5_000);
    await until(g, clickByText('button', 'ENTRAR NA SALA'), 5_000);
    await until(g, `/Sala ${code}/.test(document.body.innerText) || null`, 15_000);
  }
  const full = await until(host, `/4\\/4 pilotos/.test(document.body.innerText) || null`, 20_000);
  check('room: three guests joined by code — the host sees 4/4 drivers', !!full);

  // ---- alliances: Host + Guest1 red, Guest2 + Guest3 blue
  const want = ['VERMELHA', 'VERMELHA', 'AZUL', 'AZUL'];
  for (const [i, w] of wins.entries()) {
    await until(w, clickExact('button', want[i]), 5_000);
    await sleep(400);
  }
  await sleep(1000);
  const roster = await js(host, `document.body.innerText`);
  const reds = (String(roster).match(/VERMELHO|VERMELHA/g) || []).length;

  // ---- ready (the host's own seat is exempt) and start
  for (const w of wins) await until(w, clickByText('button', 'FICAR PRONTO'), 10_000);
  const started = await until(host, clickByText('button', 'COMEÇAR PARTIDA'), 20_000);
  if (!started) {
    const errs = [];
    for (const w of wins) errs.push(String(await js(w, `document.body.innerText`)).slice(0, 600));
    console.log(errs.join('\n----\n'));
  }
  check('match: everybody readied and the host started the match', !!started, `red labels seen: ${reds}`);
  if (!started) return;

  const fields = [];
  for (const w of wins) fields.push(await until(w, `document.querySelector('canvas') ? 'yes' : null`, 60_000));
  check('match: all four are on the field (×4)', fields.every((f) => f === 'yes'), fields.join(','));

  // ---- four drivers, one robot each, for the whole match
  const CLOCK = `(document.body.innerText.match(/[0-9]+:[0-9][0-9]/) || [''])[0]`;
  await until(host, `${CLOCK} || null`, 60_000);
  console.log('[lanaddrprobe] driving — the match runs ~2:40, keep the windows open');
  const end = Date.now() + 175_000;
  const phases = await Promise.all(wins.map((w, i) => drive(w, PLANS[i], end)));
  console.log(`[lanaddrprobe] phases driven per seat: ${phases.join(', ')}`);

  // ---- the result reaches every client, and the HOST (only) keeps the match
  const results = [];
  for (const w of wins) results.push(await until(w, `/RESULTADO DA PARTIDA|PLACAR FINAL|REVANCHE/.test(document.body.innerText) ? 'post' : null`, 60_000));
  const kept = await until(
    host,
    `(() => {
      const idx = JSON.parse(localStorage.getItem('decodesim.lanruns.v1') || '[]');
      const list = Array.isArray(idx) ? idx : (idx.runs || []);
      if (!list.length) return null;
      const m = list.reduce((a, b) => (a.at > b.at ? a : b));
      const body = JSON.parse(localStorage.getItem('decodesim.lanruns.v1.' + m.id) || 'null');
      if (!body) return { meta: m, tracks: null };
      const rep = body.replay || body;
      const tracks = rep.tracks || {};
      const moving = Object.entries(tracks).map(([id, t]) => [id, JSON.stringify(t).length]);
      return { game: rep.game, robots: (rep.setups || []).length, ticks: rep.ticks, moving, score: body.score || m.score };
    })()`,
    90_000,
    1000,
  );
  console.log('[lanaddrprobe] host kept:', JSON.stringify(kept));
  check('result: the match ended on all four screens', results.filter(Boolean).length === 4, results.join(','));
  check(
    'result: the HOST kept the self-hosted match (device backlog), with 4 robots of the right game',
    !!kept && kept.robots === 4 && (kept.game ?? 'decode') === GAME,
  );
  const tracks = (kept && kept.moving) || [];
  check(
    'result: the replay has a NON-EMPTY command track for every one of the four robots',
    tracks.length === 4 && tracks.every(([, n]) => n > 40),
    JSON.stringify(tracks),
  );
  const guestKept = [];
  for (const g of guests) guestKept.push(await js(g, `(localStorage.getItem('decodesim.lanruns.v1') || '[]').length`));
  check('result: no guest kept a copy (one uploader per match)', guestKept.every((n) => !n || n <= 2), guestKept.join(','));
}

app.whenReady().then(async () => {
  try {
    await main();
  } catch (e) {
    failures++;
    console.log(`FAIL  the probe itself threw — ${e && e.message ? e.message : e}`);
  }
  console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
  app.exit(failures ? 1 : 0);
});
