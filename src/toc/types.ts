/**
 * Floating TOC configuration & 4 high-contrast visual presets.
 * Zero Obsidian dependency.
 */

export type FloatingTocStyle = 'clean' | 'rail' | 'editorial' | 'prism'
export type FloatingTocPosition = 'right' | 'left'
export type FloatingTocTrigger = 'hover' | 'click' | 'pinned'
export type FloatingTocDensity = 'compact' | 'comfortable'

export const FLOATING_TOC_STYLES: readonly FloatingTocStyle[] = [
  'clean',
  'rail',
  'editorial',
  'prism',
]

export const FLOATING_TOC_POSITIONS: readonly FloatingTocPosition[] = ['right', 'left']
export const FLOATING_TOC_TRIGGERS: readonly FloatingTocTrigger[] = ['hover', 'click', 'pinned']
export const FLOATING_TOC_DENSITIES: readonly FloatingTocDensity[] = ['compact', 'comfortable']

export interface FloatingTocSettings {
  enabled: boolean
  style: FloatingTocStyle
  position: FloatingTocPosition
  trigger: FloatingTocTrigger
  maxDepth: number
  width: number
  density: FloatingTocDensity
  wrapText: boolean
  showProgress: boolean
  showHeadingBadge: boolean
  showDepthSlider: boolean
  minimalMode: boolean
  showOnMobile: boolean
  defaultExpandLevel: number
  minHeadings: number
  hideBelowWidth: number
}

export const FLOATING_TOC_LIMITS = {
  maxDepth: { min: 1, max: 6, step: 1 },
  defaultExpandLevel: { min: 0, max: 6, step: 1 },
  width: { min: 180, max: 340, step: 8 },
  minHeadings: { min: 1, max: 10, step: 1 },
  hideBelowWidth: { min: 0, max: 800, step: 20 },
} as const

export const DEFAULT_FLOATING_TOC: FloatingTocSettings = {
  enabled: true,
  style: 'clean',
  position: 'right',
  trigger: 'hover',
  maxDepth: 6,
  width: 224,
  density: 'comfortable',
  wrapText: false,
  showProgress: true,
  showHeadingBadge: false,
  showDepthSlider: true,
  minimalMode: false,
  showOnMobile: true,
  defaultExpandLevel: 0,
  minHeadings: 2,
  hideBelowWidth: 460,
}

const LEGACY_STYLE_MAP: Record<string, FloatingTocStyle> = {
  frosted: 'clean',
  minimal: 'rail',
  dots: 'clean',
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback
  return Math.min(max, Math.max(min, Math.round(raw)))
}

function pick<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback
}

function pickStyle(raw: unknown, fallback: FloatingTocStyle): FloatingTocStyle {
  if (typeof raw !== 'string') return fallback
  if ((FLOATING_TOC_STYLES as readonly string[]).includes(raw)) return raw as FloatingTocStyle
  return LEGACY_STYLE_MAP[raw] ?? fallback
}

export function normalizeFloatingToc(raw: unknown): FloatingTocSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_FLOATING_TOC
  return {
    enabled: typeof o['enabled'] === 'boolean' ? o['enabled'] : d.enabled,
    style: pickStyle(o['style'], d.style),
    position: pick(o['position'], FLOATING_TOC_POSITIONS, d.position),
    trigger: pick(o['trigger'], FLOATING_TOC_TRIGGERS, d.trigger),
    maxDepth: clampInt(o['maxDepth'], d.maxDepth, FLOATING_TOC_LIMITS.maxDepth.min, FLOATING_TOC_LIMITS.maxDepth.max),
    width: clampInt(o['width'], d.width, FLOATING_TOC_LIMITS.width.min, FLOATING_TOC_LIMITS.width.max),
    density: pick(o['density'], FLOATING_TOC_DENSITIES, d.density),
    wrapText: typeof o['wrapText'] === 'boolean' ? o['wrapText'] : d.wrapText,
    showProgress: typeof o['showProgress'] === 'boolean' ? o['showProgress'] : d.showProgress,
    showHeadingBadge: typeof o['showHeadingBadge'] === 'boolean' ? o['showHeadingBadge'] : d.showHeadingBadge,
    showDepthSlider: typeof o['showDepthSlider'] === 'boolean' ? o['showDepthSlider'] : d.showDepthSlider,
    minimalMode: typeof o['minimalMode'] === 'boolean' ? o['minimalMode'] : d.minimalMode,
    showOnMobile: typeof o['showOnMobile'] === 'boolean' ? o['showOnMobile'] : d.showOnMobile,
    defaultExpandLevel: clampInt(
      o['defaultExpandLevel'],
      d.defaultExpandLevel,
      FLOATING_TOC_LIMITS.defaultExpandLevel.min,
      FLOATING_TOC_LIMITS.defaultExpandLevel.max,
    ),
    minHeadings: clampInt(o['minHeadings'], d.minHeadings, FLOATING_TOC_LIMITS.minHeadings.min, FLOATING_TOC_LIMITS.minHeadings.max),
    hideBelowWidth: clampInt(
      o['hideBelowWidth'],
      d.hideBelowWidth,
      FLOATING_TOC_LIMITS.hideBelowWidth.min,
      FLOATING_TOC_LIMITS.hideBelowWidth.max,
    ),
  }
}
