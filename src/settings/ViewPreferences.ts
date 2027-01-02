import { createPathMap, removePathMap, renamePathMap } from './pathMap'

/** The point at the viewport's center, in unscaled layout coordinates. */
export interface ViewportState {
  scale: number
  x: number
  y: number
}

export interface LocalViewportEntry {
  m?: ViewportState
  s?: ViewportState
  t: number
}

export interface LocalViewportStore {
  get(path: string, slot: ViewportSlot): ViewportState | undefined
  set(path: string, slot: ViewportSlot, viewport: ViewportState): void
  clearAll(): boolean
  rename(oldPath: string, newPath: string): boolean
  remove(path: string): boolean
  pruneMissing(existingPaths: ReadonlySet<string>): boolean
  flush?(): void
}

export function roundViewport(vp: ViewportState): ViewportState {
  return {
    scale: Math.round(vp.scale * 1000) / 1000,
    x: Math.round(vp.x * 10) / 10,
    y: Math.round(vp.y * 10) / 10,
  }
}

export type LockOverride = 'unlocked'
export type ViewportSlot = 'main' | 'sidebar'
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
  sidebarViewport?: ViewportState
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
    const sidebarViewport = normalizeViewport(entry.sidebarViewport)
    const level = normalizeLevel(entry.level)
    if (!locked && lockOverride === undefined && !viewport && !sidebarViewport && level === undefined) continue
    const next: ViewPreference = { locked }
    if (lockOverride !== undefined) next.lockOverride = lockOverride
    if (viewport) next.viewport = viewport
    if (sidebarViewport) next.sidebarViewport = sidebarViewport
    if (level !== undefined) next.level = level
    data[path] = next
  }
  return data
}

/** Per-note view preferences; manual locks broadcast to other views, viewports coalesce writes. */
export class ViewPreferences {
  private readonly listeners = new Set<() => void>()
  private timer: number | null = null

  constructor(
    private readonly data: ViewPreferenceData,
    private readonly persist: () => void,
    private readonly localViewports?: LocalViewportStore,
  ) {
    if (localViewports) this.migrateLegacyViewports(localViewports)
  }

  private migrateLegacyViewports(store: LocalViewportStore): void {
    let migrated = false
    for (const [path, entry] of Object.entries(this.data)) {
      if (!entry.viewport && !entry.sidebarViewport) continue
      migrated = true
      if (entry.viewport && !store.get(path, 'main')) store.set(path, 'main', entry.viewport)
      if (entry.sidebarViewport && !store.get(path, 'sidebar')) store.set(path, 'sidebar', entry.sidebarViewport)
      this.writeEntry(path, {
        locked: entry.locked,
        lockOverride: entry.lockOverride,
        viewport: undefined,
        sidebarViewport: undefined,
        level: entry.level,
      })
    }
    if (migrated) {
      store.flush?.()
      this.persist()
    }
  }

  isLocked(path: string, defaultLocked = false): boolean {
    const entry = this.data[path]
    if (entry?.locked === true) return true
    if (entry?.lockOverride === 'unlocked') return false
    return defaultLocked
  }

  viewportFor(path: string, slot: ViewportSlot = 'main'): ViewportState | undefined {
    if (this.localViewports) return this.localViewports.get(path, slot)
    const entry = this.data[path]
    const viewport = slot === 'sidebar' ? entry?.sidebarViewport : entry?.viewport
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
    this.writeEntry(path, {
      locked: nextLocked,
      lockOverride: nextOverride,
      viewport: prev?.viewport,
      sidebarViewport: prev?.sidebarViewport,
      level: prev?.level,
    })
    this.saveNow()
    this.emit()
  }

  setLevel(path: string, level: number): void {
    const clean = normalizeLevel(level)
    if (this.data[path]?.level === clean) return
    const prev = this.data[path]
    this.writeEntry(path, {
      locked: prev?.locked === true,
      lockOverride: prev?.lockOverride,
      viewport: prev?.viewport,
      sidebarViewport: prev?.sidebarViewport,
      level: clean,
    })
    this.saveNow()
  }

  /** Mutate immediately, coalesce disk writes. A closing background view never overwrites this. */
  rememberViewport(path: string, raw: ViewportState, slot: ViewportSlot = 'main'): void {
    const viewport = normalizeViewport(raw)
    if (!viewport) return
    const rounded = roundViewport(viewport)
    if (this.localViewports) {
      this.localViewports.set(path, slot, rounded)
      return
    }
    const prev = this.data[path]
    const current = slot === 'sidebar' ? prev?.sidebarViewport : prev?.viewport
    if (current && current.scale === rounded.scale &&
        current.x === rounded.x && current.y === rounded.y) return
    this.writeEntry(path, {
      locked: prev?.locked === true,
      lockOverride: prev?.lockOverride,
      viewport: slot === 'sidebar' ? prev?.viewport : rounded,
      sidebarViewport: slot === 'sidebar' ? rounded : prev?.sidebarViewport,
      level: prev?.level,
    })
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.flush(), 250)
  }

  clearAllViewports(): boolean {
    let changed = this.localViewports?.clearAll() ?? false
    let dataChanged = false
    for (const [key, entry] of Object.entries(this.data)) {
      if (!entry.viewport && !entry.sidebarViewport) continue
      dataChanged = true
      this.writeEntry(key, {
        locked: entry.locked,
        lockOverride: entry.lockOverride,
        viewport: undefined,
        sidebarViewport: undefined,
        level: entry.level,
      })
    }
    if (dataChanged) {
      changed = true
      this.saveNow()
    }
    return changed
  }

  pruneMissing(existingPaths: ReadonlySet<string>): boolean {
    const localChanged = this.localViewports?.pruneMissing(existingPaths) ?? false
    let changed = false
    for (const key of Object.keys(this.data)) {
      if (existingPaths.has(key)) continue
      delete this.data[key]
      changed = true
    }
    if (changed) this.saveNow()
    return changed || localChanged
  }

  rename(oldPath: string, newPath: string): void {
    const localChanged = this.localViewports?.rename(oldPath, newPath) ?? false
    const dataChanged = renamePathMap(this.data, oldPath, newPath)
    if (dataChanged) this.saveNow()
    if (dataChanged || localChanged) this.emit()
  }

  remove(path: string): void {
    const localChanged = this.localViewports?.remove(path) ?? false
    const dataChanged = removePathMap(this.data, path)
    if (dataChanged) this.saveNow()
    if (dataChanged || localChanged) this.emit()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  flush(): void {
    this.localViewports?.flush?.()
    if (this.timer === null) return
    this.saveNow()
  }

  private writeEntry(
    path: string,
    fields: {
      locked: boolean
      lockOverride: LockOverride | undefined
      viewport: ViewportState | undefined
      sidebarViewport: ViewportState | undefined
      level: number | undefined
    },
  ): void {
    const { locked, lockOverride, viewport, sidebarViewport, level } = fields
    if (!locked && lockOverride === undefined && !viewport && !sidebarViewport && level === undefined) {
      delete this.data[path]
      return
    }
    const next: ViewPreference = { locked }
    if (lockOverride !== undefined) next.lockOverride = lockOverride
    if (viewport) next.viewport = viewport
    if (sidebarViewport) next.sidebarViewport = sidebarViewport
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
