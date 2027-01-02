/**
 * Node / subtree -> Markdown line arrays.
 * Zero obsidian dependency.
 */

import type { MindNode, MindTree, NodeKind, ParseOptions } from './types'
import { listContentColumn, listMarker, listPrefix, reindentBody } from './syntax'
import { listBaseDepthOf } from './parser'

export { listMarker } from './syntax'

export function serializeNode(
  text: string,
  depth: number,
  kind: NodeKind,
  listBaseDepth: number,
  marker = '-',
): string {
  if (kind === 'heading') {
    return '#'.repeat(Math.min(6, Math.max(1, depth))) + ' ' + text
  }
  return '\t'.repeat(Math.max(0, depth - listBaseDepth)) + marker + ' ' + text
}

interface Unit {
  line: string
  kind: NodeKind
  body: string[]
}

function resolveChildKind(
  childDepth: number,
  parentKind: NodeKind,
  originalKind: NodeKind,
  rootKindChanged: boolean,
): NodeKind {
  if (childDepth >= 7) return 'list'
  if (parentKind === 'list') return 'list'
  if (rootKindChanged) return 'heading'
  return originalKind
}

function bodyOf(lines: string[], node: MindNode): string[] {
  return lines.slice(node.titleLine + 1, node.bodyEnd)
}

function assemble(units: Unit[], options: ParseOptions): string[] {
  const out: string[] = []
  for (let i = 0; i < units.length; i++) {
    const u = units[i] as Unit
    out.push(u.line)
    const next = units[i + 1]
    const bodyIsBlank = u.body.every((l) => l.trim() === '')
    if (options.strictLineBreak && u.kind === 'heading' && next?.kind === 'heading' && bodyIsBlank) {
      out.push('', '', '')
    } else {
      out.push(...u.body)
    }
  }
  return out
}

function collectUnits(
  units: Unit[],
  lines: string[],
  node: MindNode,
  depth: number,
  kind: NodeKind,
  listBaseDepth: number,
  rootKindChanged: boolean,
  indent?: string,
  defaultMarker = '-',
): void {
  const marker = node.kind === 'list' ? listMarker(lines[node.titleLine]) : defaultMarker
  const line = kind === 'list' && indent !== undefined
    ? indent + marker + ' ' + node.text
    : serializeNode(node.text, depth, kind, listBaseDepth, marker)
  const oldCol = node.kind === 'list' ? listContentColumn(lines[node.titleLine] ?? '') : 0
  const newCol = kind === 'list' ? listContentColumn(line) : 0
  units.push({ line, kind, body: reindentBody(bodyOf(lines, node), oldCol, newCol) })

  for (const [index, child] of node.children.entries()) {
    const childDepth = depth + (child.depth - node.depth)
    const childKind = resolveChildKind(childDepth, kind, child.kind, rootKindChanged)
    const childBase = kind === 'heading' ? depth + 1 : listBaseDepth
    const childIndent = indent === undefined ? undefined : kind === 'list'
      ? indent + ' '.repeat(marker.length + 1) : ''
    collectUnits(units, lines, child, childDepth, childKind, childBase, rootKindChanged, childIndent, defaultMarker)
    const next = node.children[index + 1]
    const gapEnd = next?.titleLine ?? node.blockEnd
    if (child.blockEnd < gapEnd) {
      const tail = units.at(-1)
      if (tail) tail.body.push(...reindentBody(lines.slice(child.blockEnd, gapEnd), oldCol, newCol))
    }
  }
}

export function serializeSubtree(
  lines: string[],
  node: MindNode,
  targetDepth: number,
  targetKind: NodeKind,
  listBaseDepth: number,
  options: ParseOptions,
  parentListLine?: string,
): string[] {
  const units: Unit[] = []
  const prefix = listPrefix(parentListLine)
  const indent = options.orderedListNodes ? prefix.replace(/[^\t]/g, ' ') : undefined
  collectUnits(units, lines, node, targetDepth, targetKind, listBaseDepth, targetKind !== node.kind, indent, options.deepListMarker)
  return assemble(units, options)
}

export function serializeTree(tree: MindTree, options: ParseOptions): string[] {
  const units: Unit[] = []
  for (const child of tree.root.children) {
    collectUnits(units, tree.lines, child, child.depth, child.kind, listBaseDepthOf(child), false)
  }
  const preamble = tree.lines.slice(0, tree.root.bodyEnd)
  return [...preamble, ...assemble(units, options)]
}
