/**
 * O(n) non-layered tidy layout supporting right, left, and balanced both-sides directions,
 * optional Level-0 document root, and subtree focus mode.
 * Zero obsidian dependency.
 */

import type { MindNode, MindTree } from '../core/types'
import type { Box, LayoutOptions, LayoutResult, Size } from './types'

type Dir = 1 | -1

interface Item {
  node: MindNode
  size: Size
  extent: number
  children: Item[]
  childrenBlock: number
  count: number
}

function countSubtree(node: MindNode): number {
  let total = 1
  for (const c of node.children) {
    if (!c.viewHidden) total += countSubtree(c)
  }
  return total
}

function resolveRoots(tree: MindTree, options: LayoutOptions): readonly MindNode[] {
  if (options.focusRootId) {
    const focused = tree.byId.get(options.focusRootId)
    if (focused) return [focused]
  }
  if (options.includeRoot) return [tree.root]
  return tree.root.children
}

function build(node: MindNode, options: LayoutOptions): Item {
  const size = options.measure(node)
  const children = node.collapsed
    ? []
    : node.children.filter(c => !c.viewHidden).map(c => build(c, options))

  let count = 1
  if (node.collapsed) count = countSubtree(node)
  else for (const c of children) count += c.count
  const childrenBlock = blockOf(children, options.vGap)
  const extent = children.length > 0 ? Math.max(size.h, childrenBlock) : size.h
  return { node, size, extent, children, childrenBlock, count }
}

function blockOf(items: readonly Item[], vGap: number): number {
  if (items.length === 0) return 0
  let h = 0
  for (const it of items) h += it.extent
  return h + vGap * (items.length - 1)
}

function place(
  item: Item,
  anchor: number,
  top: number,
  dir: Dir,
  out: LayoutResult,
  options: LayoutOptions,
): void {
  const box: Box = {
    x: dir > 0 ? anchor : anchor - item.size.w,
    y: top + (item.extent - item.size.h) / 2,
    w: item.size.w,
    h: item.size.h,
  }
  out.set(item.node.id, box)

  if (item.children.length === 0) return
  const childAnchor = anchor + dir * (item.size.w + options.hGap)
  stack(item.children, childAnchor, top + (item.extent - item.childrenBlock) / 2, dir, out, options)
}

function stack(
  items: readonly Item[],
  anchor: number,
  top: number,
  dir: Dir,
  out: LayoutResult,
  options: LayoutOptions,
): void {
  let y = top
  for (const it of items) {
    place(it, anchor, y, dir, out, options)
    y += it.extent + options.vGap
  }
}

function layoutLinear(tree: MindTree, options: LayoutOptions, dir: Dir): LayoutResult {
  const out: LayoutResult = new Map()
  let top = 0
  for (const root of resolveRoots(tree, options)) {
    if (root.viewHidden && !options.focusRootId) continue
    const item = build(root, options)
    place(item, 0, top, dir, out, options)
    top += item.extent + options.rootGap
  }
  return out
}

export function layoutRight(tree: MindTree, options: LayoutOptions): LayoutResult {
  return layoutLinear(tree, options, 1)
}

export function layoutLeft(tree: MindTree, options: LayoutOptions): LayoutResult {
  return layoutLinear(tree, options, -1)
}

function split(children: readonly Item[]): { left: Item[]; right: Item[] } {
  const left: Item[] = []
  const right: Item[] = []
  let lw = 0
  let rw = 0
  for (const c of children) {
    if (rw <= lw) {
      right.push(c)
      rw += c.count
    } else {
      left.push(c)
      lw += c.count
    }
  }
  return { left, right }
}

export function layoutBoth(tree: MindTree, options: LayoutOptions): LayoutResult {
  const out: LayoutResult = new Map()
  let top = 0
  for (const root of resolveRoots(tree, options)) {
    if (root.viewHidden && !options.focusRootId) continue
    const item = build(root, options)
    const { left, right } = split(item.children)
    const leftBlock = blockOf(left, options.vGap)
    const rightBlock = blockOf(right, options.vGap)
    const extent = Math.max(item.size.h, leftBlock, rightBlock)

    out.set(item.node.id, {
      x: 0,
      y: top + (extent - item.size.h) / 2,
      w: item.size.w,
      h: item.size.h,
    })
    stack(left, -options.hGap, top + (extent - leftBlock) / 2, -1, out, options)
    stack(right, item.size.w + options.hGap, top + (extent - rightBlock) / 2, 1, out, options)

    top += extent + options.rootGap
  }
  return out
}
