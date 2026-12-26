import { inDiscordActivity } from '../net/discordActivity';
import type { ShellNav } from './AppShell';
import { Icon } from './Icon';
import { QueueCounts } from './QueueCounts';

/** the four top-level destinations, in the order they appear on the home menu.
 *
 * A hint NAMES WHAT IS BEHIND THE LABEL; it never restates it. Only the home page's
 * lanes print it: in the rail an icon does that job (OTC redesign, 2026-12-25). */
export const RAIL_ITEMS: ReadonlyArray<{
  id: Exclude<ShellNav, 'home' | 'admin'>;
  label: string;
  hint: string;
}> = [
  { id: 'play', label: 'Jogar', hint: 'Treinar e competir' },
  { id: 'configure', label: 'Configurar', hint: 'Robô e partida' },
  { id: 'records', label: 'Recordes', hint: 'Ranking e carreira' },
  { id: 'profile', label: 'Perfil', hint: 'Aparência e conta' },
];

/**
 * ⚠️ PROFILE IS NOT OFFERED INSIDE A DISCORD ACTIVITY, because both halves of it are an
 * account and the embed can never have one: the page is a cross-origin iframe whose CSP
 * admits only Discord's own URL mappings, the auth host is not one, and the participant is
 * therefore ALWAYS signed out. Behind the item, Appearance is name/title/badges (all
 * server-held) and Account is sign-in, email, password, linked accounts and membership —
 * so the destination is a sign-in offer wearing two labels, which is the dead end this
 * whole ruling is about (the app bar's "?" avatar and the ranked tiles went the same way).
 *
 * The page itself is NOT deleted: it stays routable and, in the embed, says where the
 * account went and keeps the one local control on it (Reset all settings). Somebody who
 * has an account on the website is owed that sentence — what they are not owed is a
 * top-level menu entry that only ever leads to it.
 *
 * Host-based, and asked per render rather than at module load: `discordGroup()` is empty
 * after a storage-blocked reload, which would quietly put the item back on the one client
 * where it is most confusing.
 */
export function railItems(inActivity: boolean): typeof RAIL_ITEMS {
  return inActivity ? RAIL_ITEMS.filter((it) => it.id !== 'profile') : RAIL_ITEMS;
}

/**
 * Persistent left navigation, home included: a floating panel of icon + label rows,
 * the current one carrying a slanted bar. Renders as a flex sibling of the
 * content column INSIDE `.ds-app` — never `position: fixed`, because `.ds-app`
 * is the app's only scroll container (`html, body, #root` are `overflow:hidden`
 * for the full-screen game canvas) and a fixed rail would fight it.
 */
export function NavRail({
  active,
  onNav,
  showAdmin,
  home = false,
}: {
  active: ShellNav;
  onNav: (n: ShellNav) => void;
  showAdmin?: boolean;
  /** the home page prints the destinations itself, large; only Admin is left for the bar */
  home?: boolean;
}) {
  if (home && !showAdmin) return null;
  return (
    <nav className="ds-rail" aria-label="Principal">
      <div className="ds-rail-items">
        {!home && (
          <>
          <button
            className={`ds-rail-btn home${active === 'home' ? ' on' : ''}`}
            aria-current={active === 'home' ? 'page' : undefined}
            onClick={() => onNav('home')}
          >
            <Icon name="home" />
            <span className="rl">Início</span>
          </button>
        {railItems(inDiscordActivity()).map((it) => (
          <button
            key={it.id}
            className={`ds-rail-btn${active === it.id ? ' on' : ''}`}
            aria-current={active === it.id ? 'page' : undefined}
            onClick={() => onNav(it.id)}
          >
            <Icon name={it.id} />
            <span className="rl">
              {it.label}
              {it.id === 'play' && <QueueCounts className="rail" />}
            </span>
          </button>
        ))}
          </>
        )}
        {showAdmin && (
          <button
            className={`ds-rail-btn${active === 'admin' ? ' on' : ''}`}
            aria-current={active === 'admin' ? 'page' : undefined}
            onClick={() => onNav('admin')}
          >
            <Icon name="admin" />
            <span className="rl">Admin</span>
          </button>
        )}
      </div>
    </nav>
  );
}
