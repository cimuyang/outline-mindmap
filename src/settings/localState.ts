import { requireApiVersion, type App } from 'obsidian'
import { createPathMap, removePathMap, renamePathMap } from './pathMap'
import {
  normalizeViewport,
  roundViewport,
  type LocalViewportEntry,
  type LocalViewportStore,
} from './ViewPreferences'

const VIEWPORTS_LOCAL_KEY = 'outline-mindmap:viewports'
const MAX_LOCAL_VIEWPORTS = 100

function hasWindowStorage(app: App): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.localStorage?.getItem === 'function' &&
    typeof app?.vault?.adapter?.getResourcePath === 'function'
  )
}

// The resource URL distinguishes vaults with identical display names.
function legacyKey(app: App, key: string): string {
  const root = app.vault.adapter.getResourcePath('.').split('?')[0]
  return JSON.stringify(['outline-mindmap', root, key])
}

export function readLocalState(app: App, key: string): unknown {
  if (requireApiVersion('1.8.7') && typeof app?.loadLocalStorage === 'function' && typeof app?.saveLocalStorage === 'function') {
    const saved: unknown = app.loadLocalStorage(key)
    if (saved != null) return saved
  }
  if (!hasWindowStorage(app)) return null
  const id = legacyKey(app, key)
  const raw = window.localStorage.getItem(id)
  if (raw === null) return null
  let value: unknown
  try { value = JSON.parse(raw) } catch { return null }
  if (requireApiVersion('1.8.7') && typeof app?.saveLocalStorage === 'function') {
    app.saveLocalStorage(key, value)
    window.localStorage.removeItem(id)
  }
  return value
}

export function writeLocalState(app: App, key: string, value: unknown): void {
  if (requireApiVersion('1.8.7') && typeof app?.saveLocalStorage === 'function') {
    app.saveLocalStorage(key, value)
    if (hasWindowStorage(app)) window.localStorage.removeItem(legacyKey(app, key))
  } else if (hasWindowStorage(app)) {
    const id = legacyKey(app, key)
    if (value == null) window.localStorage.removeItem(id)
    else window.localStorage.setItem(id, JSON.stringify(value))
  }
}

export function createLocalViewportStore(app: App): LocalViewportStore {
  const map = createPathMap<LocalViewportEntry>()
  const raw = readLocalState(app, VIEWPORTS_LOCAL_KEY)
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [path, value] of Object.entries(raw)) {
      if (!path || !value || typeof value !== 'object') continue
      const entry = value as Partial<LocalViewportEntry>
      const m = normalizeViewport(entry.m)
      const s = normalizeViewport(entry.s)
      if (!m && !s) continue
      const next: LocalViewportEntry = {
        t: typeof entry.t === 'number' && Number.isFinite(entry.t) ? entry.t : 0,
      }
      if (m) next.m = roundViewport(m)
      if (s) next.s = roundViewport(s)
      map[path] = next
    }
  }

  let timer: number | null = null
  const persist = (): void => {
    if (timer !== null && typeof window !== 'undefined') window.clearTimeout(timer)
    timer = null
    writeLocalState(app, VIEWPORTS_LOCAL_KEY, Object.keys(map).length > 0 ? map : null)
  }
  const schedule = (): void => {
    if (typeof window === 'undefined') {
      persist()
      return
    }
    if (timer !== null) window.clearTimeout(timer)
    timer = window.setTimeout(persist, 250)
  }
  const evict = (): void => {
    const keys = Object.keys(map)
    if (keys.length <= MAX_LOCAL_VIEWPORTS) return
    keys.sort((a, b) => (map[a]?.t ?? 0) - (map[b]?.t ?? 0))
    const drop = keys.length - MAX_LOCAL_VIEWPORTS
    for (let i = 0; i < drop; i++) delete map[keys[i]!]
  }

  return {
    get(path, slot) {
      const entry = map[path]
      const vp = slot === 'sidebar' ? entry?.s : entry?.m
      return vp ? { ...vp } : undefined
    },
    set(path, slot, viewport) {
      const rounded = roundViewport(viewport)
      const prev = map[path]
      const current = slot === 'sidebar' ? prev?.s : prev?.m
      if (current && current.scale === rounded.scale && current.x === rounded.x && current.y === rounded.y) return
      const next: LocalViewportEntry = {
        ...(prev?.m ? { m: prev.m } : {}),
        ...(prev?.s ? { s: prev.s } : {}),
        t: Date.now(),
      }
      if (slot === 'sidebar') next.s = rounded
      else next.m = rounded
      map[path] = next
      evict()
      schedule()
    },
    clearAll() {
      const keys = Object.keys(map)
      if (keys.length === 0) return false
      for (const k of keys) delete map[k]
      persist()
      return true
    },
    rename(oldPath, newPath) {
      if (!renamePathMap(map, oldPath, newPath)) return false
      persist()
      return true
    },
    remove(path) {
      if (!removePathMap(map, path)) return false
      persist()
      return true
    },
    pruneMissing(existingPaths) {
      let changed = false
      for (const key of Object.keys(map)) {
        if (existingPaths.has(key)) continue
        delete map[key]
        changed = true
      }
      if (changed) persist()
      return changed
    },
    flush() {
      if (timer !== null) persist()
    },
  }
}
