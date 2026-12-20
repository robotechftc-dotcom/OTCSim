/**
 * OTC: THE HOME-PAGE VIDEO — upload (admin), serve (everyone), remove (admin). Fork-only
 * (docs/otc.md, migration 0907, docs/deploy.md "Home video").
 *
 *   GET  /api/home-video                    { video: {url, mime, sizeBytes, …} | null }
 *   GET  /api/home-video/file?v=<file>      the bytes, with Range (206), ETag and caching
 *   POST /api/home-video/upload?name=x.mp4  admin: the RAW file as the body (not multipart)
 *   POST /api/home-video/remove             admin: take it down
 *
 * THE BYTES LIVE ON THIS MACHINE'S DISK, in `MEDIA_DIR` (default `./media` under the working
 * directory), never in Postgres and never in memory: the upload is streamed to a temporary
 * file, counted as it arrives and cut off at `HOME_VIDEO_MAX_MB` (default 500), and only then
 * renamed into place and recorded. The metadata row (`home_video`) names the file; a new upload
 * gets a new name, so the name is also the ETag and the `?v=` cache-buster. On the VPS the
 * directory MUST be a Docker volume or every deploy (which recreates the container) loses it.
 *
 * Only mp4 and webm, checked three ways: the file name's extension, the declared content type,
 * and the first bytes (an `ftyp` box / the EBML magic) — a renamed executable is refused.
 *
 * One server only: a second machine would not have the file. Production is one VPS.
 *
 * THE RULES DOCUMENT (regulamento, migration 0909) is a second slot with the same machinery,
 * under `/api/home-rules[/file|/upload|/remove]`: PDF only (extension, content type and the
 * `%PDF-` magic), cap `HOME_RULES_MAX_MB` (default 50), served with `content-disposition:
 * attachment` so the home page's button downloads it. `makeSlot` below holds what the two share.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyAuthToken } from './auth';
import { ADMIN_IDS } from './staff';
import { dbEnabled } from './db/pool';
import { clearHomeMedia, getHomeMedia, setHomeMedia, writeAudit, type HomeMediaTable, type HomeVideoRow } from './db/repo';

type Json = (code: number, body: unknown) => void;

/** read per call (tests and a restart with a new env both see the current value) */
export const mediaDir = (): string => resolve(process.env.MEDIA_DIR?.trim() || join(process.cwd(), 'media'));
export const homeVideoMaxBytes = (): number => {
  const mb = Number(process.env.HOME_VIDEO_MAX_MB);
  return Math.round((Number.isFinite(mb) && mb > 0 ? mb : 500) * 1024 * 1024);
};

/**
 * HOW LONG ONE HTTP REQUEST MAY TAKE TO ARRIVE. Node's default `requestTimeout` is 5 minutes for
 * the WHOLE request, body included, which cuts a few-hundred-MB upload on a slow uplink in half.
 * `server/index.ts` applies this to the HTTP server. The header phase keeps its own 60 s
 * `headersTimeout`, so a slow-headers client is still dropped early.
 */
export const HTTP_REQUEST_TIMEOUT_MS = (() => {
  const v = Number(process.env.HTTP_REQUEST_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? v : 30 * 60_000;
})();

export const homeRulesMaxBytes = (): number => {
  const mb = Number(process.env.HOME_RULES_MAX_MB);
  return Math.round((Number.isFinite(mb) && mb > 0 ? mb : 50) * 1024 * 1024);
};

const VIDEO_TYPES: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm' };
const RULES_TYPES: Record<string, string> = { pdf: 'application/pdf' };

/** does the start of the file look like the container its extension claims? */
export function sniffVideo(head: Buffer, ext: string): boolean {
  if (ext === 'webm') return head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3;
  if (ext === 'mp4') {
    if (head.length < 8) return false;
    const box = head.subarray(4, 8).toString('latin1');
    return ['ftyp', 'moov', 'mdat', 'free', 'wide', 'skip'].includes(box);
  }
  return false;
}

/** the extension of an upload's file name, if it is one we take */
export function videoExt(name: string | null): string | null {
  const m = /\.([a-z0-9]{2,5})$/i.exec(name ?? '');
  const ext = m ? m[1].toLowerCase() : '';
  return ext in VIDEO_TYPES ? ext : null;
}

/** a PDF starts with `%PDF-` */
export function sniffPdf(head: Buffer): boolean {
  return head.length >= 5 && head.subarray(0, 5).toString('latin1') === '%PDF-';
}

/** the extension of a rules upload's file name, if it is one we take */
export function rulesExt(name: string | null): string | null {
  const m = /\.([a-z0-9]{2,5})$/i.exec(name ?? '');
  const ext = m ? m[1].toLowerCase() : '';
  return ext in RULES_TYPES ? ext : null;
}

/** an ASCII-safe stand-in for a download's file name (the UTF-8 one goes in `filename*`) */
export function asciiName(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 120) || 'arquivo';
}

interface SlotConfig {
  /** route prefix, e.g. `/api/home-video` */
  base: string;
  table: HomeMediaTable;
  /** stored file names start with this; `fileRe` must match only what this slot writes */
  prefix: string;
  fileRe: RegExp;
  types: Record<string, string>;
  ext: (name: string | null) => string | null;
  sniff: (head: Buffer, ext: string) => boolean;
  maxBytes: () => number;
  /** the audit action prefix (`home_video` → `home_video.upload`) and the log tag */
  audit: string;
  /** serve as a download under the uploaded name (the rules), rather than inline (the video) */
  download: boolean;
  msg: {
    notAdmin: string;
    badType: string;
    tooBig: (mb: number) => string;
    notThat: string;
    writeFail: string;
    none: string;
  };
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'content-range, content-length, accept-ranges, etag, content-disposition',
};

// one slot = one single-file upload on the home page; each has its own memo and upload lock
function makeSlot(cfg: SlotConfig) {
  // the metadata is read on every page load of the home page; ten seconds is plenty
  let memo: { at: number; v: HomeVideoRow | null } | null = null;
  async function current(): Promise<HomeVideoRow | null> {
    if (memo && Date.now() - memo.at < 10_000) return memo.v;
    const v = dbEnabled ? await getHomeMedia(cfg.table) : null;
    memo = { at: Date.now(), v };
    return v;
  }

  async function onDisk(file: string): Promise<{ size: number; mtime: Date } | null> {
    if (!cfg.fileRe.test(file)) return null;
    try {
      const s = await stat(join(mediaDir(), file));
      return s.isFile() ? { size: s.size, mtime: s.mtime } : null;
    } catch {
      return null;
    }
  }

  let uploading = false;

  const PATHS = new Set([cfg.base, `${cfg.base}/file`, `${cfg.base}/upload`, `${cfg.base}/remove`]);

  async function handle(req: IncomingMessage, res: ServerResponse, url: URL, json: Json): Promise<boolean> {
    if (!PATHS.has(url.pathname)) return false;

    if (url.pathname === cfg.base && req.method === 'GET') {
      const v = await current();
      if (!v) return json(200, { video: null }), true;
      const disk = await onDisk(v.file);
      // the row survived but the file did not (a container recreated without its volume): the
      // admin console says so, players just see no video
      if (!disk) return json(200, { video: null, missingFile: v.file }), true;
      return (
        json(200, {
          video: {
            url: `${cfg.base}/file?v=${encodeURIComponent(v.file)}`,
            mime: v.mime,
            sizeBytes: disk.size,
            origName: v.origName,
            updatedAt: v.updatedAt,
          },
        }),
        true
      );
    }

    if (url.pathname === `${cfg.base}/file` && (req.method === 'GET' || req.method === 'HEAD')) {
      await serveFile(req, res, url);
      return true;
    }

    if (req.method !== 'POST') return json(405, { error: 'method not allowed' }), true;
    if (!dbEnabled) return json(503, { error: 'Este servidor não tem banco de dados.' }), true;
    const auth = req.headers['authorization'];
    const user = await verifyAuthToken(typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : undefined);
    if (!user || !ADMIN_IDS.has(user.userId)) {
      req.resume();
      return json(user ? 403 : 401, { error: cfg.msg.notAdmin }), true;
    }

    if (url.pathname === `${cfg.base}/remove`) {
      req.resume();
      const gone = await clearHomeMedia(cfg.table);
      memo = null;
      if (gone && cfg.fileRe.test(gone)) await unlink(join(mediaDir(), gone)).catch(() => {});
      await writeAudit({ adminId: user.userId, action: `${cfg.audit}.remove`, detail: { file: gone } });
      return json(200, { removed: !!gone }), true;
    }

    // ---- upload ---------------------------------------------------------------------------
    const name = (url.searchParams.get('name') ?? '').slice(0, 200);
    const ext = cfg.ext(name);
    const declared = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (!ext || (declared && declared !== 'application/octet-stream' && declared !== cfg.types[ext])) {
      req.resume();
      return json(415, { error: cfg.msg.badType }), true;
    }
    const max = cfg.maxBytes();
    const declaredLen = Number(req.headers['content-length']);
    if (Number.isFinite(declaredLen) && declaredLen > max) {
      res.setHeader('connection', 'close');
      res.once('finish', () => req.destroy());
      json(413, { error: cfg.msg.tooBig(Math.round(max / 1024 / 1024)) });
      return true;
    }
    if (uploading) {
      req.resume();
      return json(409, { error: 'Já há um envio em andamento. Espere ele terminar.' }), true;
    }
    uploading = true;
    try {
      const out = await receive(req, ext, max);
      if (!out.ok) {
        res.setHeader('connection', 'close');
        json(out.code, { error: out.error });
        // the rest of a refused body is not worth reading: close once the answer is out
        if (!req.complete) res.once('finish', () => req.destroy());
        return true;
      }
      const prev = await setHomeMedia(cfg.table, { file: out.file, origName: name || null, mime: cfg.types[ext], sizeBytes: out.size, uploadedBy: user.userId });
      memo = null;
      if (prev && prev !== out.file && cfg.fileRe.test(prev)) await unlink(join(mediaDir(), prev)).catch(() => {});
      await writeAudit({ adminId: user.userId, action: `${cfg.audit}.upload`, detail: { file: out.file, name, size: out.size } });
      return json(200, { ok: true, file: out.file, sizeBytes: out.size }), true;
    } finally {
      uploading = false;
    }
  }

  type Received = { ok: true; file: string; size: number } | { ok: false; code: number; error: string };

  /** stream the body to a temporary file, counting and sniffing as it goes; rename on success */
  async function receive(req: IncomingMessage, ext: string, max: number): Promise<Received> {
    const dir = mediaDir();
    await mkdir(dir, { recursive: true });
    const tmp = join(dir, `.upload-${randomUUID()}.part`);
    const ws = createWriteStream(tmp, { flags: 'wx' });
    let size = 0;
    let head = Buffer.alloc(0);
    let refusal: Received | null = null;

    const done = await new Promise<Received>((resolveP) => {
      let settled = false;
      const finish = (r: Received): void => {
        if (settled) return;
        settled = true;
        resolveP(r);
      };
      const stop = (r: Received): void => {
        refusal = r;
        req.unpipe(ws);
        ws.destroy();
        finish(r);
      };
      req.on('data', (c: Buffer) => {
        if (refusal) return;
        size += c.length;
        if (head.length < 16) head = Buffer.concat([head, c.subarray(0, 16 - head.length)]);
        if (size > max) stop({ ok: false, code: 413, error: cfg.msg.tooBig(Math.round(max / 1024 / 1024)) });
        else if (head.length >= 8 && size === c.length && !cfg.sniff(head, ext)) {
          stop({ ok: false, code: 415, error: cfg.msg.notThat });
        }
      });
      req.on('aborted', () => stop({ ok: false, code: 400, error: 'O envio foi interrompido.' }));
      req.on('error', () => stop({ ok: false, code: 400, error: 'O envio foi interrompido.' }));
      ws.on('error', (e) => {
        console.error(`[${cfg.audit}] write failed:`, e);
        stop({ ok: false, code: 500, error: cfg.msg.writeFail });
      });
      ws.on('finish', () => {
        if (refusal) return;
        if (size === 0 || !cfg.sniff(head, ext)) finish({ ok: false, code: 415, error: cfg.msg.notThat });
        else finish({ ok: true, file: '', size });
      });
      req.pipe(ws);
    });

    if (!done.ok) {
      await unlink(tmp).catch(() => {});
      return done;
    }
    const file = `${cfg.prefix}${Date.now().toString(36)}-${randomUUID().slice(0, 8)}.${ext}`;
    await rename(tmp, join(dir, file));
    return { ok: true, file, size };
  }

  /** GET/HEAD the current video, honouring one `Range` and `If-None-Match` */
  async function serveFile(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const v = await current();
    const disk = v ? await onDisk(v.file) : null;
    if (!v || !disk) {
      res.writeHead(404, { ...CORS, 'content-type': 'text/plain', 'cache-control': 'no-store' });
      res.end(cfg.msg.none);
      return;
    }
    const etag = `"${v.file}"`;
    // a request for the CURRENT version may be cached hard; anything else must revalidate
    const versioned = url.searchParams.get('v') === v.file;
    const base = {
      ...CORS,
      'content-type': v.mime,
      'accept-ranges': 'bytes',
      etag,
      'last-modified': disk.mtime.toUTCString(),
      'cache-control': versioned ? 'public, max-age=31536000, immutable' : 'no-cache',
      // the rules PDF downloads under the name it was uploaded with
      ...(cfg.download
        ? {
            'content-disposition': `attachment; filename="${asciiName(v.origName ?? v.file)}"; filename*=UTF-8''${encodeURIComponent(v.origName ?? v.file)}`,
            'x-content-type-options': 'nosniff',
          }
        : {}),
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, base);
      res.end();
      return;
    }
    const total = disk.size;
    let start = 0;
    let end = total - 1;
    let partial = false;
    const range = req.headers.range;
    if (typeof range === 'string' && range.startsWith('bytes=') && !range.includes(',')) {
      const [a, b] = range.slice(6).split('-');
      if (a === '' && b) {
        start = Math.max(0, total - Number(b));
      } else {
        start = Number(a);
        if (b) end = Math.min(total - 1, Number(b));
      }
      if (!Number.isInteger(start) || !Number.isInteger(end) || start > end || start >= total) {
        res.writeHead(416, { ...base, 'content-range': `bytes */${total}` });
        res.end();
        return;
      }
      partial = true;
    }
    res.writeHead(partial ? 206 : 200, {
      ...base,
      'content-length': String(end - start + 1),
      ...(partial ? { 'content-range': `bytes ${start}-${end}/${total}` } : {}),
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const rs = createReadStream(join(mediaDir(), v.file), { start, end });
    rs.on('error', () => res.destroy());
    res.on('close', () => rs.destroy());
    rs.pipe(res);
  }

  return handle;
}

export const handleHomeVideoApi = makeSlot({
  base: '/api/home-video',
  table: 'home_video',
  prefix: 'home-',
  fileRe: /^home-[a-z0-9-]+\.(mp4|webm)$/,
  types: VIDEO_TYPES,
  ext: videoExt,
  sniff: sniffVideo,
  maxBytes: homeVideoMaxBytes,
  audit: 'home_video',
  download: false,
  msg: {
    notAdmin: 'Só o administrador pode mudar o vídeo.',
    badType: 'Envie um vídeo .mp4 ou .webm.',
    tooBig: (mb) => `O vídeo passa do limite de ${mb} MB.`,
    notThat: 'Esse arquivo não parece um vídeo .mp4 ou .webm.',
    writeFail: 'Não foi possível gravar o vídeo no servidor.',
    none: 'no video',
  },
});

export const handleHomeRulesApi = makeSlot({
  base: '/api/home-rules',
  table: 'home_rules',
  prefix: 'rules-',
  fileRe: /^rules-[a-z0-9-]+\.pdf$/,
  types: RULES_TYPES,
  ext: rulesExt,
  sniff: (head) => sniffPdf(head),
  maxBytes: homeRulesMaxBytes,
  audit: 'home_rules',
  download: true,
  msg: {
    notAdmin: 'Só o administrador pode mudar o regulamento.',
    badType: 'Envie o regulamento em .pdf.',
    tooBig: (mb) => `O arquivo passa do limite de ${mb} MB.`,
    notThat: 'Esse arquivo não parece um PDF.',
    writeFail: 'Não foi possível gravar o regulamento no servidor.',
    none: 'no rules',
  },
});
