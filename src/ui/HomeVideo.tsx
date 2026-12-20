import { useEffect, useState } from 'react';
import { fetchHomeVideo, type HomeVideo as HomeVideoData } from '../net/accountState';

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
