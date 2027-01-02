/**
 * Per-note "Open as mindmap" memory stored exclusively in data.json.
 * Zero obsidian dependency.
 */

import { createPathMap, removePathMap, renamePathMap } from './pathMap'

export type NoteMode = 'source' | 'preview'

export type OpenAsData = Record<string, { noteMode: NoteMode }>

export function normalizeOpenAsData(raw: unknown): OpenAsData {
  const out = createPathMap<{ noteMode: NoteMode }>()
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out
  for (const [path, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!path) continue
    const mode = (entry as { noteMode?: unknown } | null)?.noteMode
    out[path] = { noteMode: mode === 'preview' ? 'preview' : 'source' }
  }
  return out
}

export class OpenAsStore {
  constructor(
    private readonly data: OpenAsData,
    private readonly persist: () => void,
  ) {}

  isMindmap(path: string): boolean {
    return path in this.data
  }

  noteModeOf(path: string): NoteMode {
    return this.data[path]?.noteMode ?? 'source'
  }

  remember(path: string, noteMode: NoteMode): void {
    const prev = this.data[path]
    if (prev && prev.noteMode === noteMode) return
    this.data[path] = { noteMode }
    this.persist()
  }

  forget(path: string): boolean {
    if (!(path in this.data)) return false
    delete this.data[path]
    this.persist()
    return true
  }

  rename(oldPath: string, newPath: string): boolean {
    const changed = renamePathMap(this.data, oldPath, newPath)
    if (changed) this.persist()
    return changed
  }

  remove(path: string): boolean {
    const changed = removePathMap(this.data, path)
    if (changed) this.persist()
    return changed
  }

  pruneMissing(existingPaths: ReadonlySet<string>): boolean {
    let changed = false
    for (const key of Object.keys(this.data)) {
      if (existingPaths.has(key)) continue
      delete this.data[key]
      changed = true
    }
    if (changed) this.persist()
    return changed
  }

  toData(): OpenAsData {
    return this.data
  }
}
