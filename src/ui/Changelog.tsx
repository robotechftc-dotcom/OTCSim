import { useEffect, useState } from 'react';
import { fetchAnnouncements, type Announcement } from '../net/api';
import { gameServerConfigured } from '../net/env';
import { AnnouncementItem } from './Announcements';

/**
 * Changelog — every published announcement (patch notes, new seasons, new
 * acts), newest first, on its own page rather than the one-time "What's New"
 * modal (`Announcements.tsx`, which only ever shows the last few UNSEEN ones
 * and then never again). Reached from the footer's "Changes" button, which
 * replaced the bare GitHub link — GitHub is still one click away via the
 * button in the panel header, it's just not the footer's top billing anymore.
 */
export function Changelog() {
  const configured = gameServerConfigured();
  const [items, setItems] = useState<Announcement[] | null>(null);

  useEffect(() => {
    if (!configured) return;
    let alive = true;
    fetchAnnouncements(100).then((a) => {
      if (alive) setItems(a);
    });
    return () => {
      alive = false;
    };
  }, [configured]);

  return (
    <>
      <h1 className="ds-h1">Novidades</h1>

      <section className="ds-panel cl-panel">
        <div className="ds-panel-body cl-body">
          {/* "No changelog yet" was false here: the changelog exists, this build just can't
              reach it. Say that, and point at where the releases are readable anyway. */}
          {!configured ? (
            <div className="ds-empty">
              <div className="big">Novidades indisponíveis</div>
              Elas carregam do servidor de jogo, ao qual esta versão não está conectada.
            </div>
          ) : items === null ? (
            <div className="ds-loading">Carregando…</div>
          ) : items.length === 0 ? (
            <div className="ds-empty">
              <div className="big">Nada publicado ainda</div>
              As notas de atualização aparecem aqui quando uma atualização sai.
            </div>
          ) : (
            <div className="cl-list">
              {items.map((a) => (
                <AnnouncementItem key={a.id} a={a} />
              ))}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
