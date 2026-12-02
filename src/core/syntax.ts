/**
 * Shared Markdown syntax primitives for outline parsing, serialization, and tree edits.
 * Zero obsidian dependency.
 */

export const HEADING_RE = /^(#{1,6})[ \t]+(.*)$/
export const LIST_RE = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/
export const LIST_PREFIX_RE = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/
export const LEADING_WS_RE = /^[ \t]*/
export const FENCE_RE = /^([ \t]*)(`{3,}|~{3,})(.*)$/

export const TAB_WIDTH = 4
export const INDENT_UNIT = 4

export function indentColumns(value: string): number {
  let w = 0
  for (let i = 0; i < value.length; i++) w += value[i] === '\t' ? TAB_WIDTH : 1
  return w
}

export function isOrderedMarker(marker: string): boolean {
  return /^\d/.test(marker)
}

export function listPrefix(line: string | undefined): string {
  return LIST_PREFIX_RE.exec(line ?? '')?.[0] ?? ''
}

export function listContentColumn(line: string): number {
  return indentColumns(listPrefix(line))
}

export function listMarker(line: string | undefined): string {
  return /^\s*(\d{1,9}[.)])\s/.exec(line ?? '')?.[1] ?? '-'
}

export function listBlockEnd(lines: string[], start: number, limit = lines.length): number {
  const column = listContentColumn(lines[start] ?? '')
  if (!column) return limit
  let end = start + 1
  for (; end < limit; end++) {
    const line = lines[end] ?? ''
    if (line.trim() && indentColumns(LEADING_WS_RE.exec(line)?.[0] ?? '') < column) break
  }
  while (end > start + 1 && !lines[end - 1]?.trim()) end--
  return end
}

/** Change list container indentation while preserving relative inner code indentation. */
export function reindentBody(lines: string[], oldColumn: number, newColumn: number): string[] {
  if (oldColumn === newColumn) return lines
  return lines.map(line => {
    if (!line.trim()) return line
    const prefix = LEADING_WS_RE.exec(line)?.[0] ?? ''
    const width = indentColumns(prefix)
    if (oldColumn && width < oldColumn) return line
    return ' '.repeat(Math.max(0, width - oldColumn + newColumn)) + line.slice(prefix.length)
  })
}
