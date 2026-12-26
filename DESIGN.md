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

Second pass of 2026-12-25. The first one changed DSIM's colours and kept its bones (a rail of
destinations at the left, a column of identical rounded cards), and the owner said it still looked
like DSIM. So the rule now is about STRUCTURE: if a screen is a list of cards beside a rail, it is
wrong, whatever its colours. Sources: the owner's game-launcher reference, the Robotech identity,
and the `frontend-design` skill (github.com/anthropics/skills).

## The idea: you are at the field

The pictures are the product. Every scene on the site is one instant of a real match, played by the
simulator's own AI drivers and drawn with the game's own 3D models (`scripts/hero-art/`). Nothing in
them is posed: a robot is firing, the POLLEN are on the arc the physics gave them, and the HIVE is
tipped because it is. **Never ship a scene that could not happen in a match**, and never show the
team's own robot.

- **Home** (`.otc-field`): the field edge to edge, the name at poster size on the dark side of the
  picture, and the site's menu as four LANES across the bottom, Jogar leading (owner, 2026-12-26).
  The top bar and the phone's tab bar leave those four out on this page.
- **Jogar** (`.otc-scenes`): a mosaic of unequal scenes, one per mode.
- **Configurar**: the garage. The robot stands large on the left and stays while the build scrolls.
- **Other pages** (`.otc-band`): a scene behind the title that dies into the ground. Dark theme only.
- **Login**: the home picture with the card on its dark side.

## Navigation

One bar across the top: wordmark, four destinations in wide italic, friends, account. The current one
sits on a solid leaning slab. Up to 900px the destinations become a tab bar at the bottom of the
window, icon over label. Friends is a drawer over the page's right edge; it closes on Escape or a
press outside and never opens by itself. A page's own sections (Configurar) are leaning tabs under
its title.

## Shape

- **The cut.** Panels, buttons and scenes lose two opposite corners (`--ds-cut-*`), like the HIVE's
  cells. `corner-shape: bevel` makes them straight; browsers without it round the same two corners.
  One list at the end of `shell.css` applies it.
- **The lean.** Anything slanted leans `--ds-lean` (-12deg): lanes, nav slab, section tabs. The
  wordmark's bars keep the identity's own -24deg.
- Panels have a fill and no outline. No glows, no gradients except the scrim under a scene's title.

## Colour

Near-black ground (`bg`), one solid blue for action and selection (`fill`), pale blue for text links
and focus (`accent`). **Yellow appears once**: the Jogar lane on the home page
(`--otc-go`), the POLLEN's colour. Red is the mark and the red alliance. Dark is the default theme;
light and "follow the system" stay in Configurar.

**The Three-Zone Rule.** Every token is *inverting* (reads against a themed surface), *fixed-ink* (a
filled chip whose hue means the same in both themes) or *canvas-only* (`on-field*`, `stage-bg`,
`scrim*`: the field and every scene are dark in both themes).
**The Fill-Is-Not-Text Rule.** A fill and a text colour are two tokens (`ok`/`ok-ink`,
`fill`/`accent`).

## Type

Archivo only, variable in weight and width. Titles are 900, italic, 112% wide, uppercase, up to 64px;
the home title goes to 112px. Mode and lane names are the same voice in sentence case. Labels, body
and numbers are upright. The word ROBOTECH uses its own lettering (`--ds-font-robotech`).

## Depth and motion

`--ds-lift`, `--ds-block-sm`, `--ds-block`: soft, offset, never a halo. Hover tints; press shrinks
2%; nothing reflows (`npm run shiftaudit`).

## HUD

Semi-opaque `hud` cards edged with `hud-line`. Red | timer | blue pinned to the bottom. No popup
toasts over the live field. A ghosted touch control fades its fill, ring and glyph, never its label.

## Always

The footer's "Baseado no DSIM, de Dohun Kim" is a licence requirement. Before finishing: `npm run
contrast`, `npm run uiaudit`, `npm run build`, and `npm run shiftaudit` after any hover or press change.
