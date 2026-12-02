/**
 * Markdown text -> MindTree.
 * Zero obsidian dependency.
 */

import {
  FENCE_RE,
  HEADING_RE,
  INDENT_UNIT,
  LEADING_WS_RE,
  LIST_RE,
  indentColumns,
  isOrderedMarker,
  listBlockEnd,
} from './syntax'
import { DEFAULT_OPTIONS, type MindNode, type MindTree, type NodeKind, type ParseOptions } from './types'

export function detectEol(text: string): '\n' | '\r\n' {
  const i = text.indexOf('\n')
  if (i > 0 && text[i - 1] === '\r') return '\r\n'
  return '\n'
}

export function splitLines(text: string): string[] {
  if (text === '') return []
  return text.split(/\r\n|\n/)
}

export function joinLines(lines: string[], eol: '\n' | '\r\n'): string {
  return lines.join(eol)
}

export function isBlank(line: string): boolean {
  return line.trim() === ''
}

export function isHeadingLine(line: string): boolean {
  return HEADING_RE.test(line)
}

function stripClosingHashes(raw: string): string {
  const text = raw.trim()
  if (/^#+$/.test(text)) return ''
  return text.replace(/[ \t]+#+$/, '').trimEnd()
}

interface RawNode {
  line: number
  depth: number
  kind: NodeKind
  text: string
}

function frontmatterEnd(lines: string[]): number {
  if (lines.length === 0) return 0
  if ((lines[0] ?? '').trim() !== '---') return 0
  for (let i = 1; i < lines.length; i++) {
    if ((lines[i] ?? '').trim() === '---') return i + 1
  }
  return 0
}

function scan(lines: string[], listNodes: boolean, orderedListNodes = false): RawNode[] {
  const nodes: RawNode[] = []

  let headingDepth: number | null = null
  let listMode: 'none' | 'active' | 'ended' = 'none'
  let listBaseWidth = 0
  let listContentCol = 0
  const listIndents: number[] = []
  let fence: { marker: string; len: number } | null = null

  for (let i = frontmatterEnd(lines); i < lines.length; i++) {
    const line = lines[i] ?? ''
    const fenceMatch = FENCE_RE.exec(line)

    if (fence) {
      if (
        fenceMatch &&
        (fenceMatch[2] ?? '')[0] === fence.marker &&
        (fenceMatch[2] ?? '').length >= fence.len &&
        (fenceMatch[3] ?? '').trim() === ''
      ) {
        fence = null
      }
      continue
    }
    if (fenceMatch) {
      fence = {
        marker: (fenceMatch[2] ?? '')[0] as string,
        len: (fenceMatch[2] ?? '').length,
      }
      if (listMode === 'active' && indentColumns(fenceMatch[1] ?? '') < listContentCol) {
        listMode = 'ended'
      }
      continue
    }

    const h = HEADING_RE.exec(line)
    if (h) {
      const depth = (h[1] ?? '').length
      nodes.push({ line: i, depth, kind: 'heading', text: stripClosingHashes(h[2] ?? '') })
      headingDepth = depth
      listIndents.length = 0
      listMode = 'none'
      continue
    }

    if (isBlank(line)) continue

    const l = listNodes || orderedListNodes ? LIST_RE.exec(line) : null
    if (l) {
      const ordered = isOrderedMarker(l[2] ?? '')
      const enabled = ordered ? orderedListNodes : listNodes
      if (enabled) {
        if (listMode === 'ended') continue
        const w = indentColumns(l[1] ?? '')
        if (listMode === 'none') {
          listMode = 'active'
          listBaseWidth = w
        }
        const contentCol = w + (l[2] ?? '').length + indentColumns(l[3] ?? '')
        let level = Math.max(0, Math.floor((w - listBaseWidth) / INDENT_UNIT))
        if (orderedListNodes) {
          while (listIndents.length && w < listIndents[listIndents.length - 1]!) listIndents.pop()
          level = listIndents.length
        }
        nodes.push({
          line: i,
          depth: (headingDepth ?? 0) + 1 + level,
          kind: 'list',
          text: (l[4] ?? '').trim(),
        })
        listContentCol = contentCol
        if (orderedListNodes) listIndents.push(contentCol)
        continue
      }
      if (listMode === 'active') continue
    }

    if (listMode === 'active' && indentColumns(LEADING_WS_RE.exec(line)?.[0] ?? '') >= listContentCol) {
      continue
    }

    if (listMode === 'active') listMode = 'ended'
  }

  return nodes
}

function makeNode(
  id: string,
  text: string,
  depth: number,
  kind: NodeKind,
  titleLine: number,
): MindNode {
  return {
    id,
    text,
    depth,
    kind,
    children: [],
    parent: null,
    titleLine,
    bodyEnd: titleLine + 1,
    blockStart: titleLine,
    blockEnd: titleLine + 1,
    collapsed: false,
  }
}

export function parse(text: string, options: ParseOptions = DEFAULT_OPTIONS): MindTree {
  const eol = detectEol(text)
  const lines = splitLines(text)
  const raw = scan(lines, options.listNodes, options.orderedListNodes)

  let counter = 0
  const nextId = (): string => `n${++counter}`

  const root = makeNode('n0', '', 0, 'heading', -1)
  root.blockStart = -1
  root.blockEnd = lines.length
  root.bodyEnd = lines.length

  const byId = new Map<string, MindNode>()
  const stack: MindNode[] = [root]

  const trimBack = (start: number, end: number): number => {
    let e = end
    while (e > start + 1 && isBlank(lines[e - 1] ?? '')) e--
    return e
  }

  const closeTo = (depth: number, boundary: number): void => {
    while (stack.length > 1) {
      const top = stack[stack.length - 1] as MindNode
      if (top.depth < depth) break
      top.blockEnd = trimBack(top.titleLine, boundary)
      stack.pop()
    }
  }

  for (const r of raw) {
    closeTo(r.depth, r.line)
    const parent = stack[stack.length - 1] as MindNode
    const node = makeNode(nextId(), r.text, r.depth, r.kind, r.line)
    node.parent = parent
    parent.children.push(node)
    byId.set(node.id, node)
    stack.push(node)
  }
  closeTo(1, lines.length)

  for (const node of byId.values()) {
    if (node.kind === 'list') node.blockEnd = listBlockEnd(lines, node.titleLine, node.blockEnd)
  }

  const fill = (n: MindNode): void => {
    const first = n.children[0]
    n.bodyEnd = first ? first.titleLine : n.blockEnd
    for (const c of n.children) fill(c)
  }
  const firstRootChild = root.children[0]
  root.bodyEnd = firstRootChild ? firstRootChild.titleLine : lines.length
  for (const c of root.children) fill(c)

  return { root, byId, lines, eol }
}

export function listBaseDepthOf(node: MindNode): number {
  let p = node.parent
  while (p && p.depth > 0) {
    if (p.kind === 'heading') return p.depth + 1
    p = p.parent
  }
  return 1
}
