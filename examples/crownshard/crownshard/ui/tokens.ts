// ===========================================================================
// Stylized Game UI Tokens
// Chunky 3D-beveled slate-steel plates, thick dark ink outlines, physical
// extruded press depth, outlined display type, faceted gems & coins,
// segmented glowing bars, and diagonal rarity ribbons — matching Crownshard's
// colorful low-poly tabletop miniature world.
// ===========================================================================

export const FONT = '"Trebuchet MS", "Segoe UI", "SF Pro Rounded", system-ui, -apple-system, sans-serif'

export const FONT_DISPLAY = '"Trebuchet MS", "Arial Rounded MT Bold", "Segoe UI", system-ui, sans-serif'

export const FONT_MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'

export const COLOR = {
  ink: '#090d1a',
  outline: '#0b1020',
  surface: '#263354',
  surfaceTop: '#3a4c78',
  surfaceBot: '#1d2742',
  surfaceLip: '#11172a',
  surfaceAlt: '#324269',
  surfaceHi: '#465c8f',
  well: '#131a2e',
  wellDeep: '#0d1324',
  top: '#7590c855',
  border: '#5a72a6',
  borderHi: '#9cb5eb',
  text: '#ffffff',
  muted: '#b8c7e6',
  faint: '#7889b0',
  accent: '#ffc83b',
  accentHi: '#ffe680',
  accentLo: '#eb8d0e',
  accentLip: '#995005',
  accentText: '#2b1600',
  glow: '#ffc83b88',
  ally: '#42c2ff',
  allyDark: '#1b6eb8',
  enemy: '#ff5266',
  enemyDark: '#a61c32',
  good: '#3ee07f',
  goodLo: '#17a654',
  goodLip: '#0d6634',
  danger: '#ff5768',
  dangerLo: '#cf273b',
  dangerLip: '#7d1322',
  ap: '#5ce1ff',
  apLo: '#188ae0',
  scrim: '#070a14b8'
} as const

export const RADIUS = { xs: 5, sm: 8, md: 11, lg: 14, xl: 18 } as const

export const SPACE = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const

export const TYPE = { micro: 10, caption: 11, label: 12, body: 13, lead: 15, title: 18, h2: 24, h1: 32 } as const

/** Compute a concentric inner corner radius for a child inset by `pad` inside an `outerR` container. */
export function nestedRadius(outerR: number, pad: number, min = 4): number {
  return Math.max(min, Math.round(outerR - pad))
}

/** Tier 1/2/3/4 skill colors (0 = basic strike). */
export const TIER_COLOR: Record<0 | 1 | 2 | 3 | 4, string> = { 0: '#ffc83b', 1: '#42c2ff', 2: '#c075ff', 3: '#ffad33', 4: '#ff5ea8' }

/** Canvas UI theme palette (fed to createUiTheme and mirrored by the packaged build). */
export const UI_THEME_PALETTE = {
  uiSurface: COLOR.surface,
  uiSurfaceAlt: COLOR.surfaceAlt,
  uiTop: COLOR.top,
  uiBorder: COLOR.border,
  accent: COLOR.accent,
  accentText: COLOR.accentText,
  light: COLOR.text,
  muted: COLOR.muted,
  scrim: COLOR.scrim
} as const

export type IconName =
  | 'chevron-left' | 'chevron-right' | 'chevron-up' | 'chevron-down' | 'pause' | 'play' | 'fast-forward' | 'auto' | 'music' | 'volume' | 'mute' | 'gauge'
  | 'rotate-left' | 'rotate-right' | 'sword' | 'shield' | 'heart' | 'boot' | 'bolt' | 'target'
  | 'crit' | 'star' | 'coin' | 'gem' | 'hourglass' | 'lock' | 'unlock' | 'check' | 'plus' | 'minus' | 'sparkle' | 'flag'
  | 'users' | 'bag' | 'cards' | 'camp' | 'arrow-right' | 'up' | 'sell' | 'retreat'
  | 'map' | 'skull' | 'crown' | 'chest' | 'scroll' | 'close'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'
