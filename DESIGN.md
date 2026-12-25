---
name: OTC
description: The Online Tech Challenge simulator, by Robotech FTC 26914. A game launcher around a live scored match.
colors:
  bg: "#eef1f7"
  bar: "#ffffff"
  panel: "#ffffff"
  tile: "#e9edf5"
  ink: "#12131a"
  ink-dim: "#2a2d3a"
  mut: "#50586c"
  line: "#d3d8e4"
  line-soft: "#e6e9f1"
  line-strong: "#7d8397"
  accent: "#003296"
  fill: "#003296"
  accent-ink: "#ffffff"
  accent-soft: "#dbe5ff"
  accent-soft-ink: "#002a7a"
  accent-soft-mut: "#284c8f"
  staff: "#0e6f8e"
  staff-ink: "#ffffff"
  red-chip: "#d32020"
  blue-chip: "#1f6fe0"
  red-ink: "#b3261e"
  blue-ink: "#175cd3"
  purple-ink: "#6b3fc4"
  gold: "#f5a623"
  gold-ink: "#04222a"
  award: "#a96bff"
  award-ink: "#2a1065"
  podium-gold: "#e8b730"
  podium-silver: "#b9c3cd"
  podium-bronze: "#cd8a4f"
  podium-ink: "#221a08"
  ok: "#2f9e5f"
  ok-ink: "#1f7a46"
  danger: "#ba1a1a"
  warn: "#8f5400"
  hud: "rgba(255, 255, 255, 0.94)"
  hud-soft: "rgba(255, 255, 255, 0.86)"
  hud-line: "#b9c0d0"
  on-field: "#f9faf7"
  on-field-dim: "#b9beb8"
  on-field-accent: "#9dbbff"
  on-field-accent-ink: "#0b1022"
  stage-bg: "#14171c"
  scrim: "rgba(10, 12, 16, 0.55)"
  scrim-strong: "rgba(8, 10, 14, 0.72)"
  brand-red: "#be0000"
  brand-blue: "#003296"
  shade: "rgba(16, 28, 64, 0.2)"
  glow-blue: "rgba(0, 50, 150, 0.1)"
  glow-red: "rgba(190, 0, 0, 0.05)"
# [data-theme='dark'] overrides from src/ui/shell.css; only the inverting tokens appear
colorsDark:
  bg: "#080a12"
  bar: "#0e121d"
  panel: "#121724"
  tile: "#0b0e18"
  ink: "#f3f5fa"
  ink-dim: "#c5cbda"
  mut: "#98a1b8"
  line: "#283043"
  line-soft: "#1b2131"
  line-strong: "#68728c"
  accent: "#8db0ff"
  fill: "#2b62ee"
  accent-ink: "#ffffff"
  accent-soft: "#152650"
  accent-soft-ink: "#d3e0ff"
  accent-soft-mut: "#a3bbf0"
  staff: "#6ec8e8"
  staff-ink: "#0f1214"
  red-ink: "#ff9d96"
  blue-ink: "#8cb8ff"
  purple-ink: "#bf8fff"
  ok-ink: "#7bd35a"
  danger: "#f2857f"
  warn: "#e0a437"
  hud: "rgba(14, 18, 29, 0.92)"
  hud-soft: "rgba(14, 18, 29, 0.84)"
  hud-line: "#737e99"
  brand-red: "#ff2330"
  brand-blue: "#3d74ff"
  shade: "rgba(0, 0, 0, 0.7)"
  glow-blue: "rgba(0, 62, 190, 0.34)"
  glow-red: "rgba(190, 0, 0, 0.16)"
typography:
  ui:
    fontFamily: "Archivo Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
  display:
    # the same family: weight 900, italic, font-stretch 112%, uppercase
    fontFamily: "Archivo Variable"
rounded:
  sm: "8px"
  DEFAULT: "12px"
  md: "14px"
  lg: "20px"
  full: "9999px"
spacing:
  s-0: "2px"
  s-1: "4px"
  s-2: "8px"
  s-3: "12px"
  s-4: "16px"
  s-5: "24px"
  s-6: "32px"
  s-7: "48px"
  gutter: "16px"
components:
  button-primary:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.DEFAULT}"
    padding: "8px 16px"
  button-secondary:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.DEFAULT}"
    padding: "8px 16px"
---

# Design System: OTC

Replaces the DSIM system on 2026-12-25 (owner: "desvincular o design da OTC ao design do DSIM"),
from a game-launcher reference and the Robotech identity. The old look (keycap buttons with a
hard bottom edge, offset block shadows, Plus Jakarta + Space Grotesk, a full-width top bar and a
centred home menu) is what NOT to go back to.

## Overview

**The launcher around the match.** A near-black page lit by two soft brand lights, blue on the
right and red at the bottom left; the app bar, the navigation and the friends list are floating
rounded panels over it; the home page opens on the game itself. The brand says calm: one blue for
action, red only in the mark and for the red alliance, yellow only for the pollen in the picture.

- **Dark is the default** for a new visitor (`src/theme.ts`, mirrored inline in `index.html`).
  Light and "follow the system" stay as choices in Configurar.
- **The slanted bars** (`BrandBars`, `src/ui/Icon.tsx`), red then blue, are the house motif:
  beside the OTC wordmark, and one of them alone marks the current item in the rail. Nowhere else.
- **The word ROBOTECH** is always set in its own lettering (`--ds-font-robotech`).
- **The hero picture** is a render of the simulator's own field model, made by
  `scripts/hero-art/`. Never put a robot of the team's in it.

## Colors

- **Fill and accent are two tokens.** `--ds-fill` is a solid button, a segmented pick, a slider;
  `--ds-accent` is links, icons, focus rings and selected edges. On dark the accent is a pale blue
  tuned as text, and a button painted in it looks washed out.
- **Alliance red/blue** (`red-chip`, `blue-chip`) are fixed fills that mean the alliance. As text,
  use `red-ink`/`blue-ink`.
- Gold = supporter, podium metals = placed, award violet = earned, cyan = staff, green = ok.

**The Three-Zone Rule.** Every colour token is *inverting* (reads against a themed surface),
*fixed-ink* (a filled chip whose hue must mean the same in both themes) or *canvas-only*
(`on-field*`, `stage-bg`, `scrim*`: the field and the hero picture are dark in both themes).
**The Fill-Is-Not-Text Rule.** A colour that works as a fill and one that works as text are two
tokens (`ok`/`ok-ink`, `fill`/`accent`).

## Typography

One family, **Archivo**, variable in weight and width. Page titles (`.ds-h1`, `.ds-title h1`) and
the wordmark are the display style: 900, italic, 112% wide, uppercase. Everything else is upright
and in sentence case, panel titles and field labels included; the uppercase mono label is gone.
Archivo's digits all have one width, so numbers line up without a second face (`--ds-font-mono`
still names their role). Sizes and weights: `docs/ui-standard.md` section 3.

## Depth and shape

- Three soft shadows, always offset, never a halo: `--ds-lift` (buttons and small cards),
  `--ds-block-sm` (popovers, hover), `--ds-block` (panels, bar, rail). On dark the 1px `line`
  does most of the work.
- Inputs are recessed (`--ds-inset`).
- Radii 8 / 12 / 14 / 20. Panels, bar, rail and hero take 20; controls 12; small ones 8. Full
  pills are for chips and badges.
- **Press by transform only.** `.ds-btn` and its family tint on hover and shrink 2% on press; cards
  also rise 2px on hover. Nothing reflows (`npm run shiftaudit`).

## Layout

- `--ds-gutter` is the space round the floating chrome, and `--ds-under-bar` is where the rail, the
  friends panel and Configurar's pinned robot card stick.
- Up to 900px the rail is a row under the bar; up to 640px it is icons over labels, like a tab bar.
- **Home** (`HomeMenu.tsx`, `.otc-home*` in `otc.css`): hero, then the video beside the rules
  download, then shortcuts, then the site's numbers. The media row collapses when both are empty.
- The footer carries the credit "Baseado no DSIM, de Dohun Kim" on every shell page. The licence
  requires it: do not remove it.

## Selected states

Written down above `.ds-rail-btn.on` in `shell.css`: latched nav is a soft fill (plus the slanted
bar in the rail), an option card adds an accent edge, segmented is the solid fill, a tab is accent
ink with an underline. `.ds-tile.primary` means recommended, not selected.

## HUD

Semi-opaque `hud` cards edged with `hud-line`, never `line`. Red | timer | blue pinned to the
bottom. No popup toasts over the live field. A ghosted touch control fades its fill, ring and
glyph, never its label.

## Before finishing

`npm run contrast`, `npm run uiaudit`, `npm run build`, and `npm run shiftaudit` after touching any
hover or press state.
