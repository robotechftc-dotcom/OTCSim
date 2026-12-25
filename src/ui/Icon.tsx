/**
 * The shell's line icons (rail, home, mode tiles): one 24px grid, one stroke, `currentColor`.
 * Always beside a visible label, so every one is decorative to a screen reader.
 */
const PATHS = {
  home: 'M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',
  play: 'M8 9v4M6 11h4M15.5 12.5h.01M17.5 9.5h.01M7.5 6h9A4.5 4.5 0 0 1 21 10.5l.6 4.6a2.6 2.6 0 0 1-4.6 2L15 15H9l-2 2.1a2.6 2.6 0 0 1-4.6-2L3 10.5A4.5 4.5 0 0 1 7.5 6z',
  configure: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8v4.4M9 14.8v4.4',
  records: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H4.5c0 3 1.2 4.6 3.7 5M16 6h3.5c0 3-1.2 4.6-3.7 5M12 13v4M8.5 20h7M10 17h4',
  profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20c.8-3.6 3.6-5.5 7.5-5.5s6.700 1.900 7.500 5.500',
  admin: 'M12 3.500 19 6v5.500c0 4.300-2.800 7.300-7 9-4.200-1.700-7-4.700-7-9V6zM9 12l2.200 2.200L15.300 10',
  tournament: 'M4 5h5v5h5M4 15h5v-5M14 10h6M4 19h9',
  target: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  wheel: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM4.200 11 10 11.700M19.800 11 14 11.700M12 14v6',
  versus: 'M5 5l9 9M5 5v3M5 5h3M19 5l-9 9M19 5v3M19 5h-3M8 14l-3.500 3.500M16 14l3.500 3.500M6.500 13l4.500 4.500M17.500 13 13 17.500',
  timer: 'M12 20a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM12 9.500V13l2 1.500M10 3h4M12 3v3',
  duo: 'M9 11.500a3.200 3.200 0 1 0 0-6.400 3.200 3.200 0 0 0 0 6.400zM3 19c.6-3 2.900-4.700 6-4.700s5.400 1.700 6 4.700M15.500 5.300a3.200 3.200 0 0 1 0 6M17.500 14.700c1.900.7 3.100 2.200 3.500 4.300',
  room: 'M5 20V5.500L14 4v16M14 6h5v14M3 20h18M11 12v.5',
  watch: 'M2.500 12C4.800 7.900 8 5.800 12 5.800s7.200 2.100 9.500 6.200c-2.300 4.100-5.500 6.200-9.500 6.200S4.800 16.100 2.500 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  lan: 'M9 4h6v5H9zM3 15h6v5H3zM15 15h6v5h-6zM12 9v3M6 15v-3h12v3',
  document: 'M6 3.500h8l4 4v13H6zM14 3.500v4h4M9 12h6M9 16h6',
  arrow: 'M5 12h14M13 6l6 6-6 6',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="ds-icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** the team's two slanted bars, red and blue: the house motif beside the OTC wordmark */
export function BrandBars() {
  return (
    <span className="otc-mark-bars" aria-hidden="true">
      <i />
      <i />
    </span>
  );
}
