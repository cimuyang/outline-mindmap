import { indentColumns, listBlockEnd, listContentColumn, listPrefix, reindentBody } from './syntax'
import type { MindNode, MindTree, EditPlan } from './types'

export interface BodyRange { start: number; end: number; indent: number }

export function bodyRange(tree: MindTree, node: MindNode): BodyRange {
  const start = node.titleLine + 1
  if (node.kind === 'list') {
    return {
      start,
      end: listBlockEnd(tree.lines, node.titleLine),
      indent: listContentColumn(tree.lines[node.titleLine] ?? ''),
    }
  }
  let end = tree.lines.length
  for (const h of tree.byId.values()) {
    if (h.kind === 'heading' && h.titleLine > node.titleLine && h.titleLine < end) {
      end = h.titleLine
    }
  }
  return { start, end, indent: 0 }
}

export function readBody(lines: string[], range: BodyRange): string {
  return reindentBody(lines.slice(range.start, range.end), range.indent, 0).join('\n')
}

export function bodyPlan(range: BodyRange, value: string): EditPlan {
  const lines = value === '' ? [] : reindentBody(value.replace(/\r\n?/g, '\n').split('\n'), 0, range.indent)
  return [{ fromLine: range.start, toLine: range.end, lines }]
}

/** Rebase a selected source range through a single contiguous external edit. */
export function rebaseBody(before: string[], after: string[], range: BodyRange): BodyRange | null {
  let prefix = 0
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++
  if (prefix === before.length && prefix === after.length) return { ...range }
  let oldEnd = before.length, newEnd = after.length
  while (oldEnd > prefix && newEnd > prefix && before[oldEnd - 1] === after[newEnd - 1]) { oldEnd--; newEnd-- }
  if (oldEnd <= range.start - 1 && prefix < range.start - 1) {
    const delta = newEnd - oldEnd
    return { ...range, start: range.start + delta, end: range.end + delta }
  }
  if (prefix >= range.end && prefix > range.start - 1) return { ...range }
  return null
}

export function bodyIndicators(tree: MindTree): Set<string> {
  const ids = new Set<string>()
  const nonblank = new Array<number>(tree.lines.length + 1).fill(0)
  for (let i = 0; i < tree.lines.length; i++) nonblank[i + 1] = nonblank[i]! + (tree.lines[i]!.trim() ? 1 : 0)
  let nextHeading = tree.lines.length
  const sorted = [...tree.byId.values()].sort((a, b) => b.titleLine - a.titleLine)
  for (const node of sorted) {
    const end = node.kind === 'heading' ? nextHeading : node.blockEnd
    if (nonblank[end]! > nonblank[node.titleLine + 1]!) ids.add(node.id)
    if (node.kind === 'heading') nextHeading = node.titleLine
  }
  return ids
}

/**
 * Source range owned by an inline card (excludes visible child list items so
 * inline cards never duplicate child nodes or overwrite them on edit).
 */
export function inlineBodyRange(tree: MindTree, node: MindNode): BodyRange {
  const start = node.titleLine + 1
  if (node.kind === 'list') {
    const end = node.children.length > 0 ? node.bodyEnd : listBlockEnd(tree.lines, node.titleLine)
    return {
      start,
      end: Math.max(start, end),
      indent: listContentColumn(tree.lines[node.titleLine] ?? ''),
    }
  }
  const hasListChild = node.children.some(c => c.kind === 'list')
  if (hasListChild) {
    return { start, end: Math.max(start, node.bodyEnd), indent: 0 }
  }
  return bodyRange(tree, node)
}

export function inlineBodyIndicators(tree: MindTree): Set<string> {
  const ids = new Set<string>()
  const nonblank = new Array<number>(tree.lines.length + 1).fill(0)
  for (let i = 0; i < tree.lines.length; i++) nonblank[i + 1] = nonblank[i]! + (tree.lines[i]!.trim() ? 1 : 0)
  let nextHeading = tree.lines.length
  const sorted = [...tree.byId.values()].sort((a, b) => b.titleLine - a.titleLine)
  for (const node of sorted) {
    const start = node.titleLine + 1
    let end: number
    if (node.kind === 'list') {
      end = node.children.length > 0 ? node.bodyEnd : node.blockEnd
    } else if (node.children.some(c => c.kind === 'list')) {
      end = node.bodyEnd
    } else {
      end = nextHeading
    }
    if (end > start && nonblank[end]! > nonblank[start]!) ids.add(node.id)
    if (node.kind === 'heading') nextHeading = node.titleLine
  }
  return ids
}

export function readInlineBody(tree: MindTree, node: MindNode): string {
  return readBody(tree.lines, inlineBodyRange(tree, node))
}

export { indentColumns, listPrefix }
