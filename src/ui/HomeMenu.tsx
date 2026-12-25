import { useEffect, useState } from 'react';
import type { GameSettings } from '../game';
import type { GameId } from '../types';
import { HOME_TITLE, seasonFor } from '../seasons';
import { visibleGames } from '../seasonVisibility';
import { fetchGlobalStats, type GlobalStats } from '../net/api';
import { QueueCounts } from './QueueCounts';
import { SponsorPresents } from './Sponsor';
import { HomeRules, HomeVideo } from './HomeVideo';
import { discordAvatarUrl, discordDisplayName, inDiscordActivity, type DiscordParticipant } from '../net/discordActivity';
import arte from '../assets/brand/arremesso.webp';
import arteCelular from '../assets/brand/arremesso-celular.webp';

/**
 * The first screen: the field edge to edge and the ways into a match across the bottom. The
 * site's destinations are in the bar (`NavRail`), so nothing here repeats them.
 *
 * It is also the site's landing page — a first-time visitor and a crawler both
 * arrive here with no other context — so the season, the app name, the
 * presenting sponsor and the game switcher have to carry that on their own.
 * The `<meta name="description">` (`src/seo.ts`, `APP_BLURB`) is what a search
 * result or a pasted link shows instead of a lead sentence on the page itself.
 */
export function HomeMenu({
  settings,
  multiplayer,
  discord,
  signedIn,
  rooms,
  onSoloMatch,
  onRanked,
  onCustomRoom,
  onTournament,
  onGame,
  isAdmin = false,
  onAdminVideo,
}: {
  settings: GameSettings;
  /** the game server is configured — gates the live player counters */
  multiplayer: boolean;
  /** running as a Discord Activity: the shared-lobby join button (top-left) with
   * the activity's current participants (empty until the SDK reports them) */
  discord: { people: DiscordParticipant[]; onJoin: () => void } | null;
  /** ranked needs an account; signed out, the button says so instead of failing */
  signedIn: boolean;
  /** a custom room can be opened (the cloud server or a LAN one) */
  rooms: boolean;
  /** the four ways into a match, straight from the first screen */
  onSoloMatch: () => void;
  onRanked: () => void;
  onCustomRoom: () => void;
  /** OTC: the tournament list */
  onTournament: () => void;
  /** switch the selected game (DECODE / Chain Reaction) */
  onGame: (g: GameId) => void;
  /** OTC: an admin sees the video window's empty state, with a way to the upload */
  isAdmin?: boolean;
  onAdminVideo?: () => void;
}) {
  // only the games whose modules are registered AND whose season is visible on
  // this release channel are selectable; the switcher hides itself until there are
  // ≥2 to choose between.
  const games = visibleGames();

  // site-wide counters (players + games played), when the server is configured
  const [stats, setStats] = useState<GlobalStats | null>(null);
  useEffect(() => {
    if (!multiplayer) return;
    let alive = true;
    fetchGlobalStats()
      .then((s) => alive && setStats(s))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [multiplayer]);

  return (
    <div className="otc-home">
      {discord && (
        <button
          className="ds-discord-join"
          onClick={discord.onJoin}
          title={
            discord.people.length
              ? `Nesta atividade: ${discord.people.map(discordDisplayName).join(', ')}`
              : 'Todos nesta atividade caem no mesmo lobby'
          }
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">
            <path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
          </svg>
          <span className="dj-label">Entrar no lobby do Discord</span>
          {discord.people.length > 0 && (
            <span className="dj-avs" aria-hidden="true">
              {discord.people.slice(0, 4).map((p) => (
                <img
                  key={p.id}
                  className="dj-av"
                  src={discordAvatarUrl(p)}
                  alt=""
                  onError={(e) => {
                    (e.target as HTMLImageElement).style.display = 'none';
                  }}
                />
              ))}
              {discord.people.length > 4 && <span className="dj-more">+{discord.people.length - 4}</span>}
            </span>
          )}
        </button>
      )}
      {/* THE FIRST SCREEN IS THE FIELD, edge to edge: one instant of a match the simulator played
          with its own AI drivers (`scripts/hero-art/`), so the robot, the arc and the tipped HIVE
          are where the physics put them. Dark in both themes, so it takes the on-field inks. */}
      <section className="otc-field" aria-labelledby="otc-field-title">
        <picture>
          <source media="(max-width: 640px)" srcSet={arteCelular} />
          <img className="otc-field-art" src={arte} alt="" />
        </picture>
        <div className="otc-field-copy">
          <h1 id="otc-field-title" className="otc-field-title">
            {HOME_TITLE}
          </h1>
          {games.length > 1 ? (
            // Toggle buttons, not a tablist: there is no tabpanel, and a tablist owes roving
            // tabindex + arrow keys — half that pattern is worse than none (OptRow's ruling).
            <div className="ds-segs" role="group" aria-label="Jogo">
              {games.map((g) => (
                <button
                  key={g.id}
                  aria-pressed={settings.game === g.id}
                  className={`ds-seg${settings.game === g.id ? ' on' : ''}`}
                  onClick={() => onGame(g.id)}
                >
                  {seasonFor(g.id).name}
                </button>
              ))}
            </div>
          ) : (
            <p className="otc-field-season">
              O campo da temporada {seasonFor(settings.game).name}, no navegador. Treine sozinho ou dispute com outras equipes.
            </p>
          )}
          {/* The APP's presenting sponsor. The SEASON also has its own presenter (RTX presents
              BIOBUZZ; that is FIRST's, not ours to sell) — this mark is the app's own. */}
          <SponsorPresents />
        </div>
        <div className="otc-lanes">
          <button className="otc-lane go" onClick={onSoloMatch}>
            <span className="t">Treinar agora</span>
            <span className="d">Partida completa, só você</span>
          </button>
          {!inDiscordActivity() && (
            <button className="otc-lane" onClick={onRanked} disabled={!multiplayer || !signedIn}>
              <span className="t">
                Buscar partida
                <QueueCounts className="menu" />
              </span>
              <span className="d">{signedIn ? 'Ranqueada, 1v1 ou 2v2' : 'Entre na conta para jogar'}</span>
            </button>
          )}
          <button className="otc-lane" onClick={onTournament} disabled={!multiplayer}>
            <span className="t">Torneio OTC</span>
            <span className="d">Inscrição, partidas e chaves</span>
          </button>
          <button className="otc-lane" onClick={onCustomRoom} disabled={!rooms}>
            <span className="t">Criar sala</span>
            <span className="d">Jogue com quem você chamar</span>
          </button>
        </div>
      </section>

      {/* the video and the rules PDF the admin uploads (Painel de controle › OTC). Both render
          nothing without a file, and the row then takes no room (`:empty`). */}
      <div className="otc-home-media">
        <HomeVideo isAdmin={isAdmin} onConsole={onAdminVideo} />
        <HomeRules isAdmin={isAdmin} onConsole={onAdminVideo} />
      </div>

      {stats && (
        <section className="otc-homestats" aria-label="Números da OTC">
          <div className="ds-stat">
            <span className="sv">{stats.users.toLocaleString()}</span>
            <span className="sl">Jogadores</span>
          </div>
          <div className="ds-stat">
            <span className="sv">{stats.games.toLocaleString()}</span>
            <span className="sl">Partidas jogadas</span>
          </div>
          {/* two lines: the runs with no opponent, then the versus formats. Sentence case,
              digits in the mono utility (01-21) */}
          <div className="otc-homestats-break">
          {(
            [
              [
                ['Solo', stats.byCategory.solo],
                ['Dupla', stats.byCategory.duo],
              ],
              [
                ['1v1', stats.byCategory['1v1']],
                ['2v2', stats.byCategory['2v2']],
                // custom rooms + Discord rooms + LAN; absent from an older server
                ...(stats.byCategory.custom != null ? [['Personalizado', stats.byCategory.custom]] : []),
              ],
            ] as [string, number][][]
          ).map((line, i) => (
            <span key={i} className="hb-line">
              {line.map(([label, n]) => (
                <span key={label}>
                  {label} <span className="ds-num">{n.toLocaleString()}</span>
                </span>
              ))}
            </span>
          ))}
          </div>
        </section>
      )}
    </div>
  );
}
