import { joinLines, parse } from '../core/parser'
import type { MindTree, ParseOptions } from '../core/types'
import { boundsOf, layout, rootSide, visibleNodes } from '../layout'
import type { Box, BranchStyle, LayoutDirection, LayoutOptions } from '../layout/types'
import { sameStyle, type MindmapStyle } from '../settings/StyleStore'
import { Connectors } from './Connectors'
import { NodeRenderer } from './NodeRenderer'

export type StyleChangeKind = 'none' | 'css' | 'branch' | 'layout'

export function styleChangesFont(prev: MindmapStyle, next: MindmapStyle): boolean {
  return (
    prev.fontScale !== next.fontScale ||
    prev.sizeByHeading !== next.sizeByHeading ||
    prev.headingSizes.join(',') !== next.headingSizes.join(',')
  )
}

export function classifyStyleChange(prev: MindmapStyle, next: MindmapStyle): StyleChangeKind {
  if (sameStyle(prev, next)) return 'none'
  if (
    prev.direction !== next.direction ||
    prev.hGap !== next.hGap ||
    prev.vGap !== next.vGap ||
    styleChangesFont(prev, next)
  ) {
    return 'layout'
  }
  if (prev.branch !== next.branch) return 'branch'
  return 'css'
}

export function applyStyleVars(root: HTMLElement, prev: MindmapStyle, next: MindmapStyle, force = false): void {
  if (force || prev !== next) {
    root.removeClass(`om-shape-${prev.shape}`, `om-scheme-${prev.scheme}`)
  }
  root.addClass(`om-shape-${next.shape}`, `om-scheme-${next.scheme}`)
  root.toggleClass('om-level-colors', next.colorByLevel)
  if (prev.background || next.background) root.style.setProperty('--om-custom-background', next.background ?? '')
  if (prev.edgeColor || next.edgeColor) root.style.setProperty('--om-custom-edge', next.edgeColor ?? '')
  for (let i = 0; (prev.levelColors || next.levelColors) && i < 6; i++) {
    const color = next.levelColors?.[i]
    const rgb = color?.slice(1).match(/../g)?.map(ch => parseInt(ch, 16)).join(', ')
    root.style.setProperty(`--om-custom-level-${i + 1}`, rgb ?? '')
  }
}

const expandedSizeCache = new WeakMap<MindTree, Map<string, { width: number; height: number }>>()

export function cachedExpandedSize(
  tree: MindTree,
  noteTitle: string,
  parseOptions: ParseOptions,
  layoutOptions: LayoutOptions,
  style: MindmapStyle,
  includeRoot: boolean,
  focusRootId: string | null,
): { width: number; height: number } {
  const key = [
    style.direction,
    style.hGap,
    style.vGap,
    style.fontScale,
    style.sizeByHeading,
    style.headingSizes.join(','),
    includeRoot,
    focusRootId ?? '',
    noteTitle,
  ].join('|')
  let perTree = expandedSizeCache.get(tree)
  const hit = perTree?.get(key)
  if (hit) return hit

  const fullTree = parse(joinLines(tree.lines, tree.eol), parseOptions)
  if (noteTitle) fullTree.root.text = noteTitle
  const boxes = layout(fullTree, { ...layoutOptions, includeRoot, focusRootId })
  const b = boundsOf(boxes)
  const result = { width: Math.ceil(b.w), height: Math.ceil(b.h) }
  if (!perTree) {
    perTree = new Map()
    expandedSizeCache.set(tree, perTree)
  }
  perTree.set(key, result)
  return result
}

export function createExportLayer(
  host: HTMLElement,
  tree: MindTree,
  noteTitle: string,
  parseOptions: ParseOptions,
  layoutOptions: LayoutOptions,
  branch: BranchStyle,
  direction: LayoutDirection,
  includeRoot: boolean,
  focusRootId: string | null,
): HTMLElement {
  const fullTree = parse(joinLines(tree.lines, tree.eol), parseOptions)
  if (includeRoot && noteTitle) fullTree.root.text = noteTitle
  const boxes = layout(fullTree, { ...layoutOptions, includeRoot, focusRootId })
  const nodes = visibleNodes(fullTree, includeRoot, focusRootId)
  const bounds: Box = boundsOf(boxes)
  const layer = host.createDiv({ cls: 'om-content om-export-layer' })
  const connectors = new Connectors(layer.createSvg('svg', { cls: 'om-svg' }))
  connectors.render(nodes, boxes, branch, bounds.x + bounds.w, bounds.y + bounds.h)
  const renderer = new NodeRenderer(layer.createDiv({ cls: 'om-nodes' }))
  renderer.render(nodes, boxes, new Set(), rootSide(direction))
  return layer
}
