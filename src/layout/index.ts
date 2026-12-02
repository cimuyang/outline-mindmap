/**
 * Layout dispatch and visibility queries.
 * Zero obsidian dependency.
 */

import type { MindNode, MindTree } from '../core/types'
import { layoutBoth, layoutLeft, layoutRight } from './tidy'
import type { Box, LayoutDirection, LayoutOptions, LayoutResult } from './types'

export * from './types'
export { layoutBoth, layoutLeft, layoutRight } from './tidy'

export const LAYOUT_DIRECTIONS: readonly LayoutDirection[] = ['right', 'left', 'both']

export function layout(tree: MindTree, options: LayoutOptions): LayoutResult {
  switch (options.direction) {
    case 'right':
      return layoutRight(tree, options)
    case 'left':
      return layoutLeft(tree, options)
    case 'both':
      return layoutBoth(tree, options)
  }
}

export type NodeSide = 'left' | 'right'

export function sideOf(box: Box, parentBox: Box | undefined, fallback: NodeSide): NodeSide {
  if (!parentBox) return fallback
  return box.x + box.w <= parentBox.x ? 'left' : 'right'
}

export function rootSide(direction: LayoutDirection): NodeSide {
  return direction === 'left' ? 'left' : 'right'
}

/**
 * Visible nodes in document order.
 * Supports optional Level-0 document root (`includeRoot`) and subtree hoisting (`focusRootId`).
 */
export function visibleNodes(
  tree: MindTree,
  includeRoot = false,
  focusRootId?: string | null,
): MindNode[] {
  const out: MindNode[] = []
  const walkChildren = (n: MindNode): void => {
    for (const c of n.children) {
      if (c.viewHidden) continue
      out.push(c)
      if (!c.collapsed) walkChildren(c)
    }
  }
  if (focusRootId) {
    const focused = tree.byId.get(focusRootId)
    if (focused) {
      out.push(focused)
      if (!focused.collapsed) walkChildren(focused)
      return out
    }
  }
  if (includeRoot) {
    out.push(tree.root)
    if (!tree.root.collapsed) walkChildren(tree.root)
    return out
  }
  walkChildren(tree.root)
  return out
}

export const CULL_THRESHOLD = 400

/** Total descendant count for collapsed indicator badge. */
export function descendantCount(node: MindNode): number {
  let count = 0
  for (const c of node.children) count += 1 + descendantCount(c)
  return count
}

/** O(n) single post-order pass computing total descendants for every node ID. */
export function buildDescendantCounts(tree: MindTree): Map<string, number> {
  const counts = new Map<string, number>()
  const walk = (n: MindNode): number => {
    let total = 0
    for (const c of n.children) total += 1 + walk(c)
    counts.set(n.id, total)
    return total
  }
  walk(tree.root)
  return counts
}

export function rectsIntersect(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

/** Filters `nodes` to those intersecting `rect` plus always-pinned `keepIds`. */
export function filterVisibleNodes(
  nodes: readonly MindNode[],
  boxes: LayoutResult,
  rect: Box,
  keepIds?: ReadonlySet<string>,
): MindNode[] {
  const out: MindNode[] = []
  for (const node of nodes) {
    if (keepIds?.has(node.id)) {
      out.push(node)
      continue
    }
    const box = boxes.get(node.id)
    if (box && rectsIntersect(box, rect)) out.push(node)
  }
  return out
}

export function subtreeBounds(node: MindNode, boxes: LayoutResult): Box | null {
  const own = boxes.get(node.id)
  if (!own) return null
  let minX = own.x
  let minY = own.y
  let maxX = own.x + own.w
  let maxY = own.y + own.h
  const walk = (n: MindNode): void => {
    if (n.collapsed) return
    for (const c of n.children) {
      const b = boxes.get(c.id)
      if (b) {
        if (b.x < minX) minX = b.x
        if (b.y < minY) minY = b.y
        if (b.x + b.w > maxX) maxX = b.x + b.w
        if (b.y + b.h > maxY) maxY = b.y + b.h
      }
      walk(c)
    }
  }
  walk(node)
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

export function boundsOf(result: LayoutResult): Box {
  if (result.size === 0) return { x: 0, y: 0, w: 0, h: 0 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const b of result.values()) {
    if (b.x < minX) minX = b.x
    if (b.y < minY) minY = b.y
    if (b.x + b.w > maxX) maxX = b.x + b.w
    if (b.y + b.h > maxY) maxY = b.y + b.h
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}
