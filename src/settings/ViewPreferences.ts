import { createPathMap, removePathMap, renamePathMap } from './pathMap'

/** The point at the viewport's center, in unscaled layout coordinates. */
export interface ViewportState {
  scale: number
  x: number
  y: number
}

export type LockOverride = 'unlocked'
export type WheelAction = 'pan-y' | 'pan-x' | 'zoom'

export interface WheelBindings {
  plain: WheelAction
  ctrl: WheelAction
  shift: WheelAction
}

export const DEFAULT_WHEEL_BINDINGS: WheelBindings = {
  plain: 'pan-y',
  ctrl: 'zoom',
  shift: 'pan-x',
}

export function normalizeWheelAction(raw: unknown, fallback: WheelAction): WheelAction {
  return raw === 'pan-y' || raw === 'pan-x' || raw === 'zoom' ? raw : fallback
}

export function normalizeWheelBindings(raw: unknown): WheelBindings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    plain: normalizeWheelAction(o['plain'], DEFAULT_WHEEL_BINDINGS.plain),
    ctrl: normalizeWheelAction(o['ctrl'], DEFAULT_WHEEL_BINDINGS.ctrl),
    shift: normalizeWheelAction(o['shift'], DEFAULT_WHEEL_BINDINGS.shift),
  }
}

export interface ViewPreference {
  locked: boolean
  lockOverride?: LockOverride
  viewport?: ViewportState
  level?: number
}

export type ViewPreferenceData = Record<string, ViewPreference>

export function normalizeViewport(raw: unknown): ViewportState | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { scale, x, y } = raw as Partial<ViewportState>
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0 ||
      typeof x !== 'number' || !Number.isFinite(x) || Math.abs(x) > 1e7 ||
      typeof y !== 'number' || !Number.isFinite(y) || Math.abs(y) > 1e7) return undefined
  return { scale: Math.min(4, Math.max(0.15, scale)), x, y }
}

function normalizeLevel(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 6 ? raw : undefined
}

function normalizeLockOverride(raw: unknown): LockOverride | undefined {
  return raw === 'unlocked' ? 'unlocked' : undefined
}

export function normalizeViewPreferences(raw: unknown): ViewPreferenceData {
  const data = createPathMap<ViewPreference>()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return data
  for (const [path, value] of Object.entries(raw)) {
    if (!path || !value || typeof value !== 'object') continue
    const entry = value as Omit<Partial<ViewPreference>, 'lockOverride'> & { lockOverride?: unknown }
    const locked = entry.locked === true || entry.lockOverride === 'locked'
    const lockOverride = locked ? undefined : normalizeLockOverride(entry.lockOverride)
    const viewport = normalizeViewport(entry.viewport)
    const level = normalizeLevel(entry.level)
    if (!locked && lockOverride === undefined && !viewport && level === undefined) continue
    const next: ViewPreference = { locked }
    if (lockOverride !== undefined) next.lockOverride = lockOverride
    if (viewport) next.viewport = viewport
    if (level !== undefined) next.level = level
    data[path] = next
  }
  return data
}

/** Per-note view preferences; manual locks broadcast to other views, viewports coalesce writes. */
export class ViewPreferences {
  private readonly listeners = new Set<() => void>()
  private timer: number | null = null

  constructor(private readonly data: ViewPreferenceData, private readonly persist: () => void) {}

  isLocked(path: string, defaultLocked = false): boolean {
    const entry = this.data[path]
    if (entry?.locked === true) return true
    if (entry?.lockOverride === 'unlocked') return false
    return defaultLocked
  }

  viewportFor(path: string): ViewportState | undefined {
    const viewport = this.data[path]?.viewport
    return viewport ? { ...viewport } : undefined
  }

  levelFor(path: string): number {
    return this.data[path]?.level ?? 0
  }

  setLocked(path: string, locked: boolean, defaultLocked = false): void {
    if (this.isLocked(path, defaultLocked) === locked) return
    const prev = this.data[path]
    let nextLocked = false
    let nextOverride: LockOverride | undefined
    if (locked !== defaultLocked) {
      if (locked) nextLocked = true
      else nextOverride = 'unlocked'
    }
    this.writeEntry(path, nextLocked, nextOverride, prev?.viewport, prev?.level)
    this.saveNow()
    this.emit()
  }

  setLevel(path: string, level: number): void {
    const clean = normalizeLevel(level)
    if (this.data[path]?.level === clean) return
    const prev = this.data[path]
    this.writeEntry(path, prev?.locked === true, prev?.lockOverride, prev?.viewport, clean)
    this.saveNow()
  }

  /** Mutate immediately, coalesce disk writes. A closing background view never overwrites this. */
  rememberViewport(path: string, raw: ViewportState): void {
    const viewport = normalizeViewport(raw)
    if (!viewport) return
    const prev = this.data[path]
    if (prev?.viewport && prev.viewport.scale === viewport.scale &&
        prev.viewport.x === viewport.x && prev.viewport.y === viewport.y) return
    this.writeEntry(path, prev?.locked === true, prev?.lockOverride, viewport, prev?.level)
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.flush(), 250)
  }

  pruneMissing(existingPaths: ReadonlySet<string>): boolean {
    let changed = false
    for (const key of Object.keys(this.data)) {
      if (existingPaths.has(key)) continue
      delete this.data[key]
      changed = true
    }
    if (changed) this.saveNow()
    return changed
  }

  rename(oldPath: string, newPath: string): void {
    if (renamePathMap(this.data, oldPath, newPath)) {
      this.saveNow()
      this.emit()
    }
  }

  remove(path: string): void {
    if (removePathMap(this.data, path)) {
      this.saveNow()
      this.emit()
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  flush(): void {
    if (this.timer === null) return
    this.saveNow()
  }

  private writeEntry(
    path: string,
    locked: boolean,
    lockOverride: LockOverride | undefined,
    viewport: ViewportState | undefined,
    level: number | undefined,
  ): void {
    if (!locked && lockOverride === undefined && !viewport && level === undefined) {
      delete this.data[path]
      return
    }
    const next: ViewPreference = { locked }
    if (lockOverride !== undefined) next.lockOverride = lockOverride
    if (viewport) next.viewport = viewport
    if (level !== undefined) next.level = level
    this.data[path] = next
  }

  private saveNow(): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = null
    this.persist()
  }

  private emit(): void { for (const listener of [...this.listeners]) listener() }
}
