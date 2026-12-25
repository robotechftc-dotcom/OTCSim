import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { fetchHomeRules, fetchHomeVideo, type HomeVideo as HomeVideoData } from '../net/accountState';

/**
 * OTC: THE HOME-PAGE VIDEO WINDOW — the presentation video the admin uploads from the console
 * (Painel de controle › OTC, `server/homeVideo.ts`). Shows nothing at all when there is no
 * video, except to an admin, who gets a one-line empty state pointing at where to upload.
 *
 * `preload="metadata"` so the home page does not pull a few hundred MB on every visit; the
 * server answers Range requests, so seeking and playback stream.
 */
export function HomeVideo({ isAdmin, onConsole }: { isAdmin: boolean; onConsole?: () => void }) {
  const [video, setVideo] = useState<HomeVideoData | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    fetchHomeVideo()
      .then((r) => alive && setVideo(r.video))
      .catch((e: unknown) => {
        console.warn('[home-video] load failed:', e);
        if (alive) setVideo(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (video === undefined) return null;
  if (!video) {
    if (!isAdmin) return null;
    return (
      <div className="otc-video-empty">
        <p className="ds-hint">Nenhum vídeo na página inicial. Só administradores veem este aviso.</p>
        {onConsole && (
          <button type="button" className="ds-btn ghost small" onClick={onConsole}>
            Enviar vídeo
          </button>
        )}
      </div>
    );
  }
  return (
    <section className="otc-video" aria-label="Vídeo de apresentação">
      <video className="otc-video-player" controls preload="metadata" playsInline src={video.url}>
        <a href={video.url}>Baixar o vídeo de apresentação</a>
      </video>
    </section>
  );
}

/**
 * OTC: THE RULES DOWNLOAD under the video — a title and a button that
 * downloads the PDF the admin uploads on the same console tab (`/api/home-rules`, 0909). The
 * server sends it as an attachment, so the plain link downloads even cross-origin (where the
 * `download` attribute is ignored). Nothing at all when there is no file, except the admin's hint.
 */
export function HomeRules({ isAdmin, onConsole }: { isAdmin: boolean; onConsole?: () => void }) {
  const [rules, setRules] = useState<HomeVideoData | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    fetchHomeRules()
      .then((r) => alive && setRules(r.rules))
      .catch((e: unknown) => {
        console.warn('[home-rules] load failed:', e);
        if (alive) setRules(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (rules === undefined) return null;
  if (!rules) {
    if (!isAdmin) return null;
    return (
      <div className="otc-video-empty">
        <p className="ds-hint">Nenhum regulamento para baixar. Só administradores veem este aviso.</p>
        {onConsole && (
          <button type="button" className="ds-btn ghost small" onClick={onConsole}>
            Enviar regulamento
          </button>
        )}
      </div>
    );
  }
  return (
    <section className="otc-rules" aria-label="Regulamento">
      <Icon name="document" size={28} />
      <h2 className="otc-rules-title">Regulamento da OTC</h2>
      <a className="ds-btn" href={rules.url} download={rules.origName ?? 'regulamento-otc.pdf'}>
        Baixar regulamento
      </a>
    </section>
  );
}
