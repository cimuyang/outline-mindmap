import { finishRenderMath } from 'obsidian'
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
  const props: Record<string, string> = {}
  if (prev.background || next.background) props['--om-custom-background'] = next.background ?? ''
  if (prev.edgeColor || next.edgeColor) props['--om-custom-edge'] = next.edgeColor ?? ''
  for (let i = 0; (prev.levelColors || next.levelColors) && i < 6; i++) {
    const color = next.levelColors?.[i]
    const rgb = color?.slice(1).match(/../g)?.map(ch => parseInt(ch, 16)).join(', ')
    props[`--om-custom-level-${i + 1}`] = rgb ?? ''
  }
  if (Object.keys(props).length > 0) root.setCssProps(props)
}

export function remapFocusId(
  sourceTree: MindTree,
  targetTree: MindTree,
  focusRootId: string | null,
): string | null {
  if (!focusRootId) return null
  const orig = sourceTree.byId.get(focusRootId)
  if (!orig) return null
  for (const node of targetTree.byId.values()) {
    if (node.titleLine === orig.titleLine && node.depth === orig.depth) return node.id
  }
  return null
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
  const mappedFocus = remapFocusId(tree, fullTree, focusRootId)
  const boxes = layout(fullTree, { ...layoutOptions, includeRoot, focusRootId: mappedFocus })
  const b = boundsOf(boxes)
  const result = { width: Math.ceil(b.w), height: Math.ceil(b.h) }
  if (!perTree) {
    perTree = new Map()
    expandedSizeCache.set(tree, perTree)
  }
  perTree.set(key, result)
  return result
}

async function buildOffscreenLayer(
  host: HTMLElement,
  tree: MindTree,
  noteTitle: string,
  layoutOptions: LayoutOptions,
  branch: BranchStyle,
  direction: LayoutDirection,
  includeRoot: boolean,
  focusRootId: string | null,
): Promise<HTMLElement> {
  if (includeRoot && noteTitle) tree.root.text = noteTitle
  const boxes = layout(tree, { ...layoutOptions, includeRoot, focusRootId })
  const nodes = visibleNodes(tree, includeRoot, focusRootId)
  const bounds: Box = boundsOf(boxes)
  const layer = host.createDiv({ cls: 'om-content om-export-layer' })
  const connectors = new Connectors(layer.createSvg('svg', { cls: 'om-svg' }))
  connectors.render(nodes, boxes, branch, bounds.x + bounds.w, bounds.y + bounds.h)
  const renderer = new NodeRenderer(layer.createDiv({ cls: 'om-nodes' }))
  const needsMath = renderer.render(nodes, boxes, new Set(), rootSide(direction), undefined, true)
  if (needsMath) {
    await finishRenderMath().catch(() => undefined)
    const win = host.ownerDocument?.defaultView ?? window
    await new Promise<void>(resolve => win.requestAnimationFrame(() => resolve()))
  }
  return layer
}

export async function createExportLayer(
  host: HTMLElement,
  tree: MindTree,
  noteTitle: string,
  parseOptions: ParseOptions,
  layoutOptions: LayoutOptions,
  branch: BranchStyle,
  direction: LayoutDirection,
  includeRoot: boolean,
  focusRootId: string | null,
): Promise<HTMLElement> {
  const fullTree = parse(joinLines(tree.lines, tree.eol), parseOptions)
  const mappedFocus = remapFocusId(tree, fullTree, focusRootId)
  return buildOffscreenLayer(host, fullTree, noteTitle, layoutOptions, branch, direction, includeRoot, mappedFocus)
}

export function createCurrentExportLayer(
  host: HTMLElement,
  tree: MindTree,
  noteTitle: string,
  layoutOptions: LayoutOptions,
  branch: BranchStyle,
  direction: LayoutDirection,
  includeRoot: boolean,
  focusRootId: string | null,
): Promise<HTMLElement> {
  return buildOffscreenLayer(host, tree, noteTitle, layoutOptions, branch, direction, includeRoot, focusRootId)
}
