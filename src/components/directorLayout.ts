export const DIRECTOR_PANEL_MIN = 380
export const DIRECTOR_PANEL_MAX = 640
export const DIRECTOR_PANEL_DEFAULT = 420
export const DIRECTOR_PANEL_WIDE = 560

export function clampDirectorPanelWidth(width: number, viewportWidth = Infinity) {
  const max = Number.isFinite(viewportWidth)
    ? Math.min(DIRECTOR_PANEL_MAX, Math.max(DIRECTOR_PANEL_MIN, viewportWidth - 520))
    : DIRECTOR_PANEL_MAX
  return Math.min(max, Math.max(DIRECTOR_PANEL_MIN, Number.isFinite(width) ? Math.round(width) : DIRECTOR_PANEL_DEFAULT))
}

export function directorWidthForKey(key: string, width: number, max: number) {
  switch (key) {
    case 'ArrowLeft': return width + 16
    case 'ArrowRight': return width - 16
    case 'Home': return DIRECTOR_PANEL_MIN
    case 'End': return max
    case 'Enter':
    case 'Escape': return DIRECTOR_PANEL_DEFAULT
    default: return undefined
  }
}
