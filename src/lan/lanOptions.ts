/**
 * WHICH LAN PATHS THE LAN SCREEN OFFERS, as a pure function so `npm test` can pin it.
 *
 * There are three ways to host and two ways to join, and they need different things:
 *
 * | path | needs | internet? |
 * |---|---|---|
 * | host on THIS computer from the desktop app (`electron/lanHost.cjs`) | the desktop app | no |
 * | host from a terminal (`npm run lan`) | Node + git | no |
 * | host in this TAB (WebRTC, `docs/lan-webrtc.md`) | a game server with `LAN_SIGNALLING` | a second, to introduce the players |
 * | join by ADDRESS (`http://192.168.x.x:8787`) | a machine running the server | no |
 * | join by CODE | the same rendezvous as tab hosting | a second |
 *
 * ⚠️ The OTC game server (the VPS) runs with neither `LAN_SIGNALLING` nor `LAN_UPLOADS`, so it
 * advertises no `lan` capability and the two WebRTC paths cannot work against it: a code would
 * be refused with "LAN is closed". They are offered only where the server says it introduces
 * players (`rendezvous`), and the ADDRESS paths, which need nothing from the cloud, are always
 * there and come first when the code paths are not.
 */
export interface LanPaths {
  /** "Hospedar sala" in this tab, by code */
  tabHost: boolean;
  /** "Código da sala" join field */
  codeJoin: boolean;
  /** "Hospedar neste computador" through the desktop app's bundled server */
  desktopHost: boolean;
  /** the four terminal commands (`npm run lan`) — always shown: it is the no-internet path */
  terminalHost: true;
  /** the address field is open from the start (it is behind a disclosure only when a code
   *  join is the primary way in) */
  addressOpen: boolean;
}

export function lanPaths(o: { rendezvous: boolean; desktop: boolean }): LanPaths {
  return {
    tabHost: o.rendezvous,
    codeJoin: o.rendezvous,
    desktopHost: o.desktop,
    terminalHost: true,
    addressOpen: !o.rendezvous,
  };
}

/** The OTC fork, which is what `npm run lan` has to be run from (it builds THIS client). */
export const OTC_REPO = 'https://github.com/robotechftc-dotcom/OTCSim';

/** the folder `git clone <url>` creates: the last path segment, minus a `.git` suffix */
export function cloneFolder(url: string): string {
  const seg = url.replace(/\/+$/, '').split('/').pop() ?? '';
  return seg.replace(/\.git$/, '');
}

/**
 * THE FOUR COMMANDS, in the order a person types them. `git clone` + `npm ci` rather than an
 * `npx` one-liner: see `docs/lan-selfhost.md` ("Why four commands"). The `cd` is DERIVED from
 * the URL because the copy it replaced said `cd dsim` under a clone of a repo named OTCSim.
 */
export const HOST_STEPS = [
  { what: 'Clone o código', cmd: `git clone ${OTC_REPO}` },
  { what: 'Abra a pasta do código', cmd: `cd ${cloneFolder(OTC_REPO)}` },
  { what: 'Instale uma vez', cmd: 'npm ci' },
  { what: 'Hospedar', cmd: 'npm run lan' },
] as const;
