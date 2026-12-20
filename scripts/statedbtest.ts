/**
 * OTC: the player's STATE (0906/0907) and the HOME VIDEO against a real Postgres (PGlite, in
 * memory) — `npm run dbtest` runs it after `dbtest.ts` and `otcdbtest.ts`. Exercises the
 * migrations, `setInitialState` (once, then locked), the change requests (one pending per
 * account, approve / reject in a transaction, the notice to the player), the video metadata,
 * and the video file route over a real HTTP socket (Range, ETag, 304, 416).
 */
import { PGlite } from '@electric-sql/pglite';
import { createServer, type Server } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setPoolForTests, type DbPool } from '../server/db/pool';

let failures = 0;
let checks = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}`);
  }
}

function adapt(db: PGlite): DbPool {
  const query = async (text: string, params: unknown[] = []) => {
    if (params.length === 0) {
      const res = await db.exec(text);
      return { rows: (res[res.length - 1]?.rows ?? []) as never[] };
    }
    return (await db.query(text, params)) as { rows: never[] };
  };
  return {
    query: query as DbPool['query'],
    connect: async () => ({ query: query as DbPool['query'], release: () => {} }),
  };
}

async function main(): Promise<void> {
  const media = await mkdtemp(join(tmpdir(), 'otc-media-'));
  process.env.MEDIA_DIR = media;
  const db = new PGlite();
  await db.waitReady;
  setPoolForTests(adapt(db));
  const { migrate } = await import('../server/db/migrate');
  await migrate();
  const repo = await import('../server/db/repo');
  const video = await import('../server/homeVideo');

  for (const u of ['ana', 'bia', 'caio', 'admin']) await db.query('insert into profiles (user_id, handle, username) values ($1, $2, $3)', [u, u, u]);
  const stateOf = async (u: string): Promise<string | null> =>
    ((await db.query('select state from profiles where user_id = $1', [u])).rows as { state: string | null }[])[0]?.state ?? null;

  // ---- the initial pick: once, then locked ------------------------------------------------
  {
    const p0 = await repo.getProfile('ana');
    check('state: a new account has none (profile read says null)', p0?.state === null, p0);
    const a = await repo.setInitialState('ana', 'SE');
    check('state: the first pick lands', a.ok && a.state === 'SE' && (await stateOf('ana')) === 'SE', a);
    const again = await repo.setInitialState('ana', 'SE');
    check('state: picking the same state again is a no-op success', again.ok, again);
    const other = await repo.setInitialState('ana', 'SP');
    check('state: a different pick once set is LOCKED and changes nothing', !other.ok && other.reason === 'locked' && other.state === 'SE' && (await stateOf('ana')) === 'SE', other);
    const ghost = await repo.setInitialState('nobody', 'SE');
    check('state: an account with no profile row is "missing"', !ghost.ok && ghost.reason === 'missing', ghost);
    const p1 = await repo.getProfile('ana');
    const byName = await repo.getProfileByUsername('ana');
    check('state: both profile reads carry it', p1?.state === 'SE' && byName?.state === 'SE', { p1, byName });
  }

  // ---- change requests ----------------------------------------------------------------------
  {
    const none = await repo.requestStateChange('bia', 'RJ', null);
    check('request: refused before the account has a state', !none.ok && none.reason === 'no_state', none);
    await repo.setInitialState('bia', 'MG');
    const same = await repo.requestStateChange('bia', 'MG', null);
    check('request: refused for the state it already has', !same.ok && same.reason === 'same', same);
    const r1 = await repo.requestStateChange('bia', 'RJ', 'Mudamos de cidade');
    check('request: filed with from/to/reason, pending', r1.ok && r1.request.fromState === 'MG' && r1.request.toState === 'RJ' && r1.request.reason === 'Mudamos de cidade' && r1.request.status === 'pending', r1);
    check('request: filing does NOT change the state', (await stateOf('bia')) === 'MG');
    const r2 = await repo.requestStateChange('bia', 'SP', null);
    check('request: ONE pending per account (a second is refused)', !r2.ok && r2.reason === 'pending', r2);
    let raw = '';
    try {
      await db.query(`insert into state_change_requests (user_id, from_state, to_state) values ('bia', 'MG', 'BA')`);
    } catch (e) {
      raw = String((e as Error).message);
    }
    check('request: the one-pending rule is the SCHEMA’s (a raw second insert is refused)', /unique|duplicate/i.test(raw), raw);
    const mine = await repo.myStateInfo('bia');
    check('request: the player reads their state and the pending request', mine.state === 'MG' && mine.request?.status === 'pending' && mine.request.toState === 'RJ', mine);
    check('request: cancel withdraws it', (await repo.cancelStateRequest('bia')) && (await repo.myStateInfo('bia')).request === null);
    check('request: cancel with nothing pending is false', !(await repo.cancelStateRequest('bia')));

    // approve
    const ra = await repo.requestStateChange('bia', 'RJ', null);
    const queue = await repo.listStateRequests('pending');
    check('admin: the queue lists it with who asked and their current state', queue.length === 1 && queue[0].username === 'bia' && queue[0].currentState === 'MG', queue);
    const okA = ra.ok ? await repo.decideStateRequest(ra.request.id, 'admin', true, 'Confirmado.') : null;
    check('admin: approving writes profiles.state', !!okA?.ok && (await stateOf('bia')) === 'RJ', okA);
    const twice = ra.ok ? await repo.decideStateRequest(ra.request.id, 'admin', false, null) : null;
    check('admin: a decided request cannot be decided again', !!twice && !twice.ok && twice.reason === 'decided' && (await stateOf('bia')) === 'RJ', twice);
    const n1 = (await db.query(`select kind, data, message from player_notices where user_id = 'bia'`)).rows as { kind: string; data: { from: string; to: string }; message: string | null }[];
    check('admin: approval tells the player (notice state.approved, from/to, the note)', n1.length === 1 && n1[0].kind === 'state.approved' && n1[0].data.from === 'MG' && n1[0].data.to === 'RJ' && n1[0].message === 'Confirmado.', n1);

    // reject
    await repo.setInitialState('caio', 'BA');
    const rr = await repo.requestStateChange('caio', 'PE', null);
    const okR = rr.ok ? await repo.decideStateRequest(rr.request.id, 'admin', false, null) : null;
    check('admin: rejecting keeps the state', !!okR?.ok && okR.request.status === 'rejected' && (await stateOf('caio')) === 'BA', okR);
    const n2 = (await db.query(`select kind from player_notices where user_id = 'caio'`)).rows as { kind: string }[];
    check('admin: rejection tells the player (notice state.rejected)', n2.length === 1 && n2[0].kind === 'state.rejected', n2);
    const again = await repo.requestStateChange('caio', 'PE', null);
    check('request: after a decision the account may ask again', again.ok, again);
    check('admin: the queue is empty of decided ones; the history has both', (await repo.listStateRequests('pending')).length === 1 && (await repo.listStateRequests('decided')).length === 2);
    const bad = await repo.decideStateRequest('not-a-number', 'admin', true, null);
    check('admin: a malformed id is not_found, not a SQL error', !bad.ok && bad.reason === 'not_found', bad);
    check('request: text is trimmed, control chars out, capped', repo.cleanStateRequestText('  a\u0001b  ') === 'a b' && repo.cleanStateRequestText('   ') === null && (repo.cleanStateRequestText('x'.repeat(999))?.length ?? 0) === repo.STATE_REQUEST_TEXT_MAX);

    // deleting the account takes its requests with it
    await db.query(`delete from profiles where user_id = 'caio'`);
    const left = (await db.query(`select count(*)::int as n from state_change_requests where user_id = 'caio'`)).rows as { n: number }[];
    check('request: cascades with the profile', left[0].n === 0, left);
  }

  // ---- the home video ---------------------------------------------------------------------
  {
    check('video: none at first', (await repo.getHomeVideo()) === null);
    const prev0 = await repo.setHomeVideo({ file: 'home-a-1.mp4', origName: 'apresentacao.mp4', mime: 'video/mp4', sizeBytes: 64, uploadedBy: 'admin' });
    const v1 = await repo.getHomeVideo();
    check('video: metadata stored (name, mime, size, who)', prev0 === null && v1?.file === 'home-a-1.mp4' && v1.mime === 'video/mp4' && v1.sizeBytes === 64 && v1.uploadedBy === 'admin' && v1.origName === 'apresentacao.mp4', v1);
    const prev1 = await repo.setHomeVideo({ file: 'home-b-2.webm', origName: null, mime: 'video/webm', sizeBytes: 10, uploadedBy: 'admin' });
    check('video: a replacement returns the previous file (to delete) and is the only row', prev1 === 'home-a-1.mp4' && (await repo.getHomeVideo())?.file === 'home-b-2.webm' && ((await db.query('select count(*)::int as n from home_video')).rows as { n: number }[])[0].n === 1);
    check('video: clear returns the file and leaves none', (await repo.clearHomeVideo()) === 'home-b-2.webm' && (await repo.getHomeVideo()) === null && (await repo.clearHomeVideo()) === null);

    // pure helpers
    const mp4Head = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    const webmHead = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]);
    check('video: sniff accepts real mp4/webm heads', video.sniffVideo(mp4Head, 'mp4') && video.sniffVideo(webmHead, 'webm'));
    check('video: sniff refuses a renamed file', !video.sniffVideo(Buffer.from('MZ\x90\x00\x03\x00\x00\x00'), 'mp4') && !video.sniffVideo(mp4Head, 'webm'));
    check('video: only .mp4 / .webm names', video.videoExt('a.MP4') === 'mp4' && video.videoExt('b.webm') === 'webm' && video.videoExt('c.mov') === null && video.videoExt('d') === null && video.videoExt(null) === null);

    // the file route over a real socket
    const bytes = Buffer.concat([mp4Head, Buffer.alloc(1000, 7)]);
    await writeFile(join(media, 'home-test-1.mp4'), bytes);
    await repo.setHomeVideo({ file: 'home-test-1.mp4', origName: 'x.mp4', mime: 'video/mp4', sizeBytes: bytes.length, uploadedBy: 'admin' });
    const json = (res: import('node:http').ServerResponse) => (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const server: Server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      void (async () => (await video.handleHomeVideoApi(req, res, url, json(res))) || video.handleHomeRulesApi(req, res, url, json(res)))().then((hit) => {
        if (!hit) {
          res.writeHead(404);
          res.end();
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const meta = (await (await fetch(`${base}/api/home-video`)).json()) as { video: { url: string; sizeBytes: number } | null };
      check('video route: the meta names a versioned file url and the size on disk', meta.video?.url === '/api/home-video/file?v=home-test-1.mp4' && meta.video.sizeBytes === bytes.length, meta);
      const full = await fetch(base + meta.video!.url);
      const body = Buffer.from(await full.arrayBuffer());
      check('video route: 200 with the whole file, its type, ranges, an ETag and a long cache', full.status === 200 && body.equals(bytes) && full.headers.get('content-type') === 'video/mp4' && full.headers.get('accept-ranges') === 'bytes' && full.headers.get('etag') === '"home-test-1.mp4"' && /immutable/.test(full.headers.get('cache-control') ?? ''), [full.status, [...full.headers]]);
      const part = await fetch(base + meta.video!.url, { headers: { range: 'bytes=4-7' } });
      const pb = Buffer.from(await part.arrayBuffer());
      check('video route: Range → 206 with content-range and those bytes', part.status === 206 && part.headers.get('content-range') === `bytes 4-7/${bytes.length}` && pb.toString('latin1') === 'ftyp', [part.status, part.headers.get('content-range'), pb]);
      const tail = await fetch(base + meta.video!.url, { headers: { range: 'bytes=-10' } });
      check('video route: a suffix range serves the last bytes', tail.status === 206 && (await tail.arrayBuffer()).byteLength === 10);
      const open = await fetch(base + meta.video!.url, { headers: { range: 'bytes=1000-' } });
      check('video route: an open-ended range runs to the end', open.status === 206 && (await open.arrayBuffer()).byteLength === bytes.length - 1000);
      const bad = await fetch(base + meta.video!.url, { headers: { range: `bytes=${bytes.length + 5}-` } });
      check('video route: an unsatisfiable range is 416', bad.status === 416 && bad.headers.get('content-range') === `bytes */${bytes.length}`);
      const cached = await fetch(base + meta.video!.url, { headers: { 'if-none-match': '"home-test-1.mp4"' } });
      check('video route: If-None-Match on the current ETag is 304', cached.status === 304);
      const stale = await fetch(`${base}/api/home-video/file`);
      check('video route: an unversioned request must revalidate', /no-cache/.test(stale.headers.get('cache-control') ?? '') && stale.status === 200);
      await stale.arrayBuffer();
      const up = await fetch(`${base}/api/home-video/upload?name=a.mp4`, { method: 'POST', body: bytes, headers: { 'content-type': 'video/mp4' } });
      check('video route: an upload without an admin token is refused', up.status === 401, up.status);
      await rm(join(media, 'home-test-1.mp4'));
      await new Promise((r) => setTimeout(r, 10_100)); // past the metadata memo
      const gone = (await (await fetch(`${base}/api/home-video`)).json()) as { video: unknown; missingFile?: string };
      check('video route: a row whose file is gone reads as no video (and says which file)', gone.video === null && gone.missingFile === 'home-test-1.mp4', gone);
      const f404 = await fetch(`${base}/api/home-video/file`);
      check('video route: and the file route is 404', f404.status === 404);

      // ---- the rules PDF (0909): the same machinery, a separate slot, served as a download ----
      check('rules: sniff takes a PDF head and refuses others', video.sniffPdf(Buffer.from('%PDF-1.7\n')) && !video.sniffPdf(mp4Head) && !video.sniffPdf(Buffer.from('%PD')));
      check('rules: only .pdf names', video.rulesExt('Regulamento.PDF') === 'pdf' && video.rulesExt('a.docx') === null && video.rulesExt(null) === null);
      check('rules: none at first, and separate from the video row', (await repo.getHomeMedia('home_rules')) === null);
      const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(300, 1)]);
      await writeFile(join(media, 'rules-test-1.pdf'), pdf);
      await repo.setHomeMedia('home_rules', { file: 'rules-test-1.pdf', origName: 'Regulamento OTC 2026.pdf', mime: 'application/pdf', sizeBytes: pdf.length, uploadedBy: 'admin' });
      check('rules: stored in its own table, the video slot untouched', (await repo.getHomeMedia('home_rules'))?.file === 'rules-test-1.pdf' && ((await db.query('select count(*)::int as n from home_video')).rows as { n: number }[])[0].n === 1);
      const rmeta = (await (await fetch(`${base}/api/home-rules`)).json()) as { video: { url: string; sizeBytes: number } | null };
      check('rules route: the meta names a versioned file url', rmeta.video?.url === '/api/home-rules/file?v=rules-test-1.pdf' && rmeta.video.sizeBytes === pdf.length, rmeta);
      const rf = await fetch(base + rmeta.video!.url);
      const rb = Buffer.from(await rf.arrayBuffer());
      const cd = rf.headers.get('content-disposition') ?? '';
      check('rules route: 200, application/pdf, the bytes, and an attachment under the uploaded name', rf.status === 200 && rb.equals(pdf) && rf.headers.get('content-type') === 'application/pdf' && cd.startsWith('attachment;') && cd.includes('filename="Regulamento OTC 2026.pdf"') && cd.includes("filename*=UTF-8''Regulamento%20OTC%202026.pdf"), [rf.status, cd]);
      const rup = await fetch(`${base}/api/home-rules/upload?name=a.pdf`, { method: 'POST', body: pdf, headers: { 'content-type': 'application/pdf' } });
      check('rules route: an upload without an admin token is refused', rup.status === 401, rup.status);
      const vf = await fetch(`${base}/api/home-video/file`);
      check('rules route: the video file route does not serve the rules', vf.status === 404);
      check('rules: clear returns the file', (await repo.clearHomeMedia('home_rules')) === 'rules-test-1.pdf' && (await repo.getHomeMedia('home_rules')) === null);
      check('rules: a non-ASCII name gets an ASCII fallback', video.asciiName('Regulamento_ção.pdf') === 'Regulamento_cao.pdf' && video.asciiName('"x"\n.pdf') === '_x__.pdf');
    } finally {
      server.close();
      await rm(media, { recursive: true, force: true });
    }
  }

  console.log(`statedbtest: ${checks - failures}/${checks} passed`);
  if (failures) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
