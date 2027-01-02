/**
 * Two-tier style storage: global defaults + sparse per-note overrides, plus transient in-memory preview.
 * Zero obsidian dependency.
 */

import { DEFAULT_LAYOUT, type BranchStyle, type LayoutDirection } from '../layout/types'
import { createPathMap, migratePath, removePathMap, renamePathMap } from './pathMap'

export type NodeShape = 'rounded' | 'pill' | 'underline' | 'text'
export type ColorScheme = 'theme' | 'blue' | 'green' | 'warm'

export interface MindmapStyle {
  direction: LayoutDirection
  hGap: number
  vGap: number
  shape: NodeShape
  branch: BranchStyle
  scheme: ColorScheme
  sizeByHeading: boolean
  headingSizes: readonly number[]
  fontScale: number
  colorByLevel: boolean
  background?: string | undefined
  edgeColor?: string | undefined
  levelColors?: string[] | undefined
}

export const STYLE_LIMITS = {
  hGap: { min: 16, max: 200, step: 4 },
  vGap: { min: 2, max: 80, step: 2 },
  fontScale: { min: 0.6, max: 2, step: 0.05 },
} as const

const SHAPES: readonly NodeShape[] = ['rounded', 'pill', 'underline', 'text']
const SCHEMES: readonly ColorScheme[] = ['theme', 'blue', 'green', 'warm']
const BRANCHES: readonly BranchStyle[] = ['straight', 'curve', 'elbow']

export const DEFAULT_HEADING_SIZES = [125, 115, 105, 100, 100, 100] as const

export const DEFAULT_STYLE: MindmapStyle = {
  direction: DEFAULT_LAYOUT.direction,
  hGap: DEFAULT_LAYOUT.hGap,
  vGap: DEFAULT_LAYOUT.vGap,
  shape: 'rounded',
  branch: 'elbow',
  scheme: 'blue',
  fontScale: 1,
  sizeByHeading: false,
  headingSizes: DEFAULT_HEADING_SIZES,
  colorByLevel: false,
}

export interface StyleData {
  defaults: MindmapStyle
  perFile: Record<string, MindmapStyle>
}

export function defaultStyleData(): StyleData {
  return { defaults: cloneStyle(DEFAULT_STYLE), perFile: createPathMap<MindmapStyle>() }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

function num(raw: unknown, fallback: number, range: { min: number; max: number }): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? clamp(raw, range.min, range.max) : fallback
}

function pick<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback
}

function hexColor(value: unknown): string {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : ''
}

function normalizedLevels(levels: readonly string[] | undefined): string {
  if (!levels || !levels.some(Boolean)) return ''
  return Array.from({ length: 6 }, (_, i) => levels[i] || '').join(',')
}

function cloneStyle(style: MindmapStyle): MindmapStyle {
  const copy: MindmapStyle = {
    direction: style.direction,
    hGap: style.hGap,
    vGap: style.vGap,
    shape: style.shape,
    branch: style.branch,
    scheme: style.scheme,
    sizeByHeading: style.sizeByHeading,
    headingSizes: [...style.headingSizes],
    fontScale: style.fontScale,
    colorByLevel: style.colorByLevel,
  }
  const bg = hexColor(style.background)
  if (bg) copy.background = bg
  const edge = hexColor(style.edgeColor)
  if (edge) copy.edgeColor = edge
  if (style.levelColors?.some(Boolean)) {
    copy.levelColors = Array.from({ length: 6 }, (_, i) => hexColor(style.levelColors?.[i]))
  }
  return copy
}

export function normalizeStyle(raw: unknown, base: MindmapStyle = DEFAULT_STYLE): MindmapStyle {
  const o = (raw ?? {}) as Record<string, unknown>
  const background = hexColor(o.background ?? base.background)
  const edgeColor = hexColor(o.edgeColor ?? base.edgeColor)
  const source = Array.isArray(o.levelColors) ? o.levelColors : base.levelColors ?? []
  const levelColors = Array.from({ length: 6 }, (_, i) => hexColor(source[i]))
  return {
    ...(background ? { background } : {}),
    ...(edgeColor ? { edgeColor } : {}),
    ...(levelColors.some(Boolean) ? { levelColors } : {}),
    direction: pick(o['direction'], ['right', 'left', 'both'], base.direction),
    hGap: num(o['hGap'], base.hGap, STYLE_LIMITS.hGap),
    vGap: num(o['vGap'], base.vGap, STYLE_LIMITS.vGap),
    shape: pick(o['shape'], SHAPES, base.shape),
    branch: pick(o['branch'], BRANCHES, base.branch),
    scheme: pick(o['scheme'], SCHEMES, base.scheme),
    sizeByHeading: typeof o.sizeByHeading === 'boolean' ? o.sizeByHeading : base.sizeByHeading,
    headingSizes: DEFAULT_HEADING_SIZES.map((fallback, i) => num(
      Array.isArray(o.headingSizes) ? o.headingSizes[i] : undefined,
      base.headingSizes[i] ?? fallback,
      { min: 75, max: 200 },
    )),
    fontScale: num(o['fontScale'], base.fontScale, STYLE_LIMITS.fontScale),
    colorByLevel: typeof o['colorByLevel'] === 'boolean' ? o['colorByLevel'] : base.colorByLevel,
  }
}

export function normalizeStyleData(raw: unknown): StyleData {
  const o = (raw ?? {}) as Record<string, unknown>
  const defaults = normalizeStyle(o['defaults'])
  const perFile = createPathMap<MindmapStyle>()
  const src = o['perFile']
  if (src && typeof src === 'object') {
    for (const [path, value] of Object.entries(src as Record<string, unknown>)) {
      if (path) perFile[path] = normalizeStyle(value, defaults)
    }
  }
  return { defaults, perFile }
}

export function sameStyle(a: MindmapStyle, b: MindmapStyle): boolean {
  return (
    a.direction === b.direction &&
    a.hGap === b.hGap &&
    a.vGap === b.vGap &&
    a.shape === b.shape &&
    a.branch === b.branch &&
    a.scheme === b.scheme &&
    a.fontScale === b.fontScale &&
    a.sizeByHeading === b.sizeByHeading &&
    a.headingSizes.join(',') === b.headingSizes.join(',') &&
    (a.background || '') === (b.background || '') &&
    (a.edgeColor || '') === (b.edgeColor || '') &&
    normalizedLevels(a.levelColors) === normalizedLevels(b.levelColors) &&
    a.colorByLevel === b.colorByLevel
  )
}

export interface CompactStyleData {
  defaults: MindmapStyle
  perFile: Record<string, Partial<MindmapStyle>>
}

/** Serialize per-file styles as sparse diffs against defaults to keep data.json tiny. */
export function compactStyleData(data: StyleData): CompactStyleData {
  const base = cloneStyle(data.defaults)
  const perFile = createPathMap<Partial<MindmapStyle>>()
  for (const [path, style] of Object.entries(data.perFile)) {
    if (!path || !style) continue
    const diff: Partial<MindmapStyle> = {}
    if (style.direction !== base.direction) diff.direction = style.direction
    if (style.hGap !== base.hGap) diff.hGap = style.hGap
    if (style.vGap !== base.vGap) diff.vGap = style.vGap
    if (style.shape !== base.shape) diff.shape = style.shape
    if (style.branch !== base.branch) diff.branch = style.branch
    if (style.scheme !== base.scheme) diff.scheme = style.scheme
    if (style.sizeByHeading !== base.sizeByHeading) diff.sizeByHeading = style.sizeByHeading
    if (style.fontScale !== base.fontScale) diff.fontScale = style.fontScale
    if (style.colorByLevel !== base.colorByLevel) diff.colorByLevel = style.colorByLevel
    if (style.headingSizes.join(',') !== base.headingSizes.join(',')) {
      diff.headingSizes = [...style.headingSizes]
    }
    if ((style.background || '') !== (base.background || '')) {
      diff.background = style.background || ''
    }
    if ((style.edgeColor || '') !== (base.edgeColor || '')) {
      diff.edgeColor = style.edgeColor || ''
    }
    if (normalizedLevels(style.levelColors) !== normalizedLevels(base.levelColors)) {
      diff.levelColors = style.levelColors?.some(Boolean)
        ? Array.from({ length: 6 }, (_, i) => hexColor(style.levelColors?.[i]))
        : []
    }
    if (Object.keys(diff).length > 0) perFile[path] = diff
  }
  return { defaults: base, perFile }
}

export class StyleStore {
  private previewing: { path: string | null; style: MindmapStyle } | null = null
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly data: StyleData,
    private readonly persist: () => void,
  ) {}

  styleFor(path: string | null): MindmapStyle {
    if (this.previewing && this.previewing.path === path) return this.previewing.style
    if (path !== null) {
      const own = this.data.perFile[path]
      if (own) return own
    }
    return this.data.defaults
  }

  defaults(): MindmapStyle {
    return this.data.defaults
  }

  hasOverride(path: string | null): boolean {
    return path !== null && this.data.perFile[path] !== undefined
  }

  setPreview(path: string | null, style: MindmapStyle): void {
    this.previewing = { path, style: cloneStyle(style) }
    this.emit()
  }

  previewPath(): string | null | undefined {
    return this.previewing?.path
  }

  clearPreview(): void {
    if (!this.previewing) return
    this.previewing = null
    this.emit()
  }

  applyGlobal(path: string | null, style: MindmapStyle): void {
    this.data.defaults = cloneStyle(style)
    if (path !== null) delete this.data.perFile[path]
    this.previewing = null
    this.persist()
    this.emit()
  }

  applyFile(path: string, style: MindmapStyle): void {
    const clean = cloneStyle(style)
    if (sameStyle(clean, this.data.defaults)) delete this.data.perFile[path]
    else this.data.perFile[path] = clean
    this.previewing = null
    this.persist()
    this.emit()
  }

  clearFile(path: string): boolean {
    if (this.data.perFile[path] === undefined) return false
    delete this.data.perFile[path]
    this.persist()
    this.emit()
    return true
  }

  rename(oldPath: string, newPath: string): boolean {
    const changed = renamePathMap(this.data.perFile, oldPath, newPath)
    const preview = this.previewing
    if (preview && preview.path !== null) {
      const next = migratePath(preview.path, oldPath, newPath)
      if (next !== null) this.previewing = { path: next, style: preview.style }
    }
    if (changed) {
      this.persist()
      this.emit()
    }
    return changed
  }

  remove(path: string): boolean {
    const changed = removePathMap(this.data.perFile, path)
    if (this.previewing && this.previewing.path !== null &&
        (this.previewing.path === path || this.previewing.path.startsWith(`${path}/`))) {
      this.previewing = null
    }
    if (changed) {
      this.persist()
      this.emit()
    }
    return changed
  }

  pruneMissing(existingPaths: ReadonlySet<string>): boolean {
    let changed = false
    for (const key of Object.keys(this.data.perFile)) {
      if (existingPaths.has(key)) continue
      delete this.data.perFile[key]
      changed = true
    }
    if (changed) this.persist()
    return changed
  }

  toData(): StyleData {
    return this.data
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit(): void {
    for (const fn of [...this.listeners]) fn()
  }
}
