/**
 * Prototype-safe path-keyed map helpers shared by all per-note stores.
 * Zero obsidian dependency.
 */

export function createPathMap<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>
}

export function migratePath(key: string, oldPath: string, newPath: string): string | null {
  if (key === oldPath) return newPath
  if (key.startsWith(`${oldPath}/`)) return newPath + key.slice(oldPath.length)
  return null
}

export function renamePathMap<T>(data: Record<string, T>, oldPath: string, newPath: string): boolean {
  if (oldPath === newPath) return false
  let changed = false
  for (const key of Object.keys(data)) {
    const next = migratePath(key, oldPath, newPath)
    if (next === null) continue
    const entry = data[key]
    if (entry !== undefined) data[next] = entry
    delete data[key]
    changed = true
  }
  return changed
}

export function removePathMap<T>(data: Record<string, T>, path: string): boolean {
  let changed = false
  for (const key of Object.keys(data)) {
    if (key !== path && !key.startsWith(`${path}/`)) continue
    delete data[key]
    changed = true
  }
  return changed
}
