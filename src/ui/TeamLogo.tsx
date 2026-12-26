import { useEffect, useRef, useState } from 'react';
import { gameServerConfigured } from '../net/env';
import { fetchProfile, teamLogoUrl, updateTeamLogo } from '../net/api';
import { LOGO_MAX_BYTES, logoPath } from '../net/protocol';

/*
 * THE TEAM LOGO (migration 0906) — the team's "profile picture", chosen from a file on the
 * player's own device and shown beside the team's name in matches (the field label, the lobby
 * and the results roster).
 *
 * The image is CUT HERE, not on the server: centre-cropped to a square and drawn at
 * `LOGO_PX`, then encoded as WebP (PNG where the browser cannot), stepping the quality down
 * until it fits `LOGO_TARGET_BYTES`. The server only checks size + signature and stores the
 * bytes, so it never decodes an untrusted image.
 */

/** the stored logo's side, in pixels — the largest it is ever drawn is ~40 CSS px at 2× DPR */
const LOGO_PX = 128;
/** what the encoder aims for; the server's hard cap (`LOGO_MAX_BYTES`) leaves headroom */
const LOGO_TARGET_BYTES = 40 * 1024;
/** refuse a source file bigger than this before decoding it at all */
const SOURCE_MAX_BYTES = 15 * 1024 * 1024;

/** decoded size of a base64 data URL, in bytes */
function dataUrlBytes(url: string): number {
  const b64 = url.slice(url.indexOf(',') + 1);
  return Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
}

/** load a File as an image element. A data URL rather than an object URL: `saveBlob` is the
 *  one place allowed to revoke object URLs (smoke "downloads:"), and this file is read once. */
function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const fail = (): void => reject(new Error('Não foi possível abrir essa imagem.'));
    const reader = new FileReader();
    reader.onerror = fail;
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = fail;
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/** centre-crop to a square, scale to `px`, encode under the target size. Exported for tests. */
export async function encodeLogo(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Escolha um arquivo de imagem (PNG, JPG, WebP…).');
  if (file.size > SOURCE_MAX_BYTES) throw new Error('Essa imagem é grande demais (máximo 15 MB).');
  const img = await loadImage(file);
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  if (!side) throw new Error('Não foi possível abrir essa imagem.');
  const sx = (img.naturalWidth - side) / 2;
  const sy = (img.naturalHeight - side) / 2;
  for (const px of [LOGO_PX, 96, 64]) {
    const canvas = document.createElement('canvas');
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, side, side, 0, 0, px, px);
    for (const q of [0.9, 0.8, 0.65, 0.5]) {
      let url = canvas.toDataURL('image/webp', q);
      // a browser without a WebP encoder hands back PNG, which has no quality knob
      if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/png');
      if (dataUrlBytes(url) <= LOGO_TARGET_BYTES) return url;
      if (!url.startsWith('data:image/webp')) break;
    }
  }
  throw new Error(`Não foi possível reduzir essa imagem para ${Math.round(LOGO_MAX_BYTES / 1024)} KB.`);
}

/** a team's logo as a small square image, or nothing when it has none */
export function TeamLogoMark({ path, size = 'sm' }: { path?: string | null; size?: 'sm' | 'lg' }) {
  const src = teamLogoUrl(path);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  if (!src || broken) return null;
  return (
    <img
      className={`ds-team-logo ${size}`}
      src={src}
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
    />
  );
}

/**
 * a team's logo on a BOARD row. A team without one gets its initial on the same square, so the
 * names keep one left edge. `v` is undefined on an older server, which shows nothing at all.
 */
export function TeamLogoTile({ userId, v, name }: { userId: string; v?: number | null; name: string }) {
  const src = v ? teamLogoUrl(logoPath(userId, v)) : null;
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  if (v === undefined) return null;
  if (!src || broken)
    return (
      <span className="ds-team-logo board none" aria-hidden="true">
        {name.replace(/^@/, '').slice(0, 1).toUpperCase()}
      </span>
    );
  return <img className="ds-team-logo board" src={src} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />;
}

/** the Appearance page's picker: choose a file, preview it, save or remove */
export function TeamLogoPicker({ userId }: { userId: string }) {
  const configured = gameServerConfigured();
  const input = useRef<HTMLInputElement>(null);
  /** the saved logo's path on the server, or null for none */
  const [saved, setSaved] = useState<string | null>(null);
  /** a picked, encoded, not-yet-saved image */
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'ok' | 'error'>('idle');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!configured) return;
    let alive = true;
    fetchProfile(userId)
      .then((p) => {
        if (alive) setSaved(p.logoV ? logoPath(userId, p.logoV) : null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, configured]);

  const pick = (file: File | undefined): void => {
    if (!file) return;
    setStatus('idle');
    setError('');
    encodeLogo(file)
      .then(setDraft)
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setStatus('error');
      });
  };

  const save = (logo: string | null): void => {
    setStatus('saving');
    setError('');
    updateTeamLogo(logo)
      .then((path) => {
        setSaved(path);
        setDraft(null);
        setStatus('ok');
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setStatus('error');
      });
  };

  const shown = draft ?? teamLogoUrl(saved);
  const busy = status === 'saving';
  return (
    <div className="ds-panel">
      <div className="ds-panel-h">
        <span className="ds-panel-title">Logo da equipe</span>
      </div>
      <div className="ds-panel-body stack">
        <div className="ds-team-logo-row">
          {shown ? (
            <img className="ds-team-logo xl" src={shown} alt="Logo da equipe" />
          ) : (
            <span className="ds-team-logo xl empty" aria-hidden="true" />
          )}
          <div className="ds-field-row">
            <input
              ref={input}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/*"
              hidden
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button className="ds-btn" disabled={!configured || busy} onClick={() => input.current?.click()}>
              {shown ? 'Trocar imagem' : 'Escolher imagem'}
            </button>
            {draft && (
              <button
                className={`ds-btn primary${busy ? ' busy' : ''}`}
                disabled={busy}
                aria-busy={busy}
                onClick={() => save(draft)}
              >
                Salvar
              </button>
            )}
            {draft && (
              <button className="ds-btn" disabled={busy} onClick={() => setDraft(null)}>
                Cancelar
              </button>
            )}
            {!draft && saved && (
              <button className="ds-btn" disabled={busy} onClick={() => save(null)}>
                Remover
              </button>
            )}
          </div>
        </div>
        <p className="ds-hint" aria-live="polite">
          {!configured && 'Editar precisa do servidor de jogo.'}
          {configured && status !== 'error' && status !== 'ok' &&
            'Aparece ao lado do nome da equipe nas partidas e nas tabelas de recordes. A imagem é cortada em quadrado pelo centro.'}
          {status === 'ok' && <span className="ok">Salvo. Nas partidas, vale a partir da próxima.</span>}
          {status === 'error' && (
            <span className="err" role="alert">
              {error}
            </span>
          )}
        </p>
      </div>
    </div>
  );
}
