import type { CachedMetadata } from 'obsidian'
import { parse } from '../core/parser'
import type { MindNode } from '../core/types'
import { plainText } from '../view/inline'

export interface RawTocEntry {
  line: number
  depth: number
  rawText: string
}

export interface TocHeading {
  /** 0-based source line number. */
  line: number
  /** Heading level (1..6). */
  depth: number
  /** Normalized visual indent level (0..5) relative to present ancestors. */
  indent: number
  /** Raw inline Markdown heading text without `#` prefix. */
  rawText: string
  /** Stripped human-readable label for search, tooltips, and wikilinks. */
  plainText: string
  /** Index of nearest ancestor heading, or -1 if top-level. */
  parentIndex: number
  /** Whether any direct child heading follows under this heading. */
  hasChildren: boolean
}

export interface ActiveTocState {
  activeIndex: number
  ancestors: Set<number>
}

export interface VisibleTocEntry {
  heading: TocHeading
  index: number
  collapsed: boolean
  matched: boolean
}

export function buildTocHeadings(
  entries: ReadonlyArray<RawTocEntry>,
  maxDepth: number,
): TocHeading[] {
  const limit = Math.min(6, Math.max(1, Math.round(maxDepth)))
  const headings: TocHeading[] = []
  const stack: Array<{ index: number; depth: number }> = []

  for (const entry of entries) {
    if (entry.depth < 1 || entry.depth > limit || entry.line < 0) continue
    while (stack.length > 0 && stack[stack.length - 1]!.depth >= entry.depth) {
      stack.pop()
    }
    const parent = stack.length > 0 ? stack[stack.length - 1]! : null
    const index = headings.length
    if (parent) headings[parent.index]!.hasChildren = true
    headings.push({
      line: entry.line,
      depth: entry.depth,
      indent: Math.min(5, stack.length),
      rawText: entry.rawText,
      plainText: plainText(entry.rawText),
      parentIndex: parent ? parent.index : -1,
      hasChildren: false,
    })
    stack.push({ index, depth: entry.depth })
  }
  return headings
}

export function extractHeadingsFromText(text: string, maxDepth: number): TocHeading[] {
  const tree = parse(text, { listNodes: false, orderedListNodes: false, strictLineBreak: false })
  const entries: RawTocEntry[] = []
  const walk = (node: MindNode): void => {
    for (const child of node.children) {
      if (child.kind === 'heading' && child.titleLine >= 0) {
        entries.push({ line: child.titleLine, depth: child.depth, rawText: child.text })
      }
      walk(child)
    }
  }
  walk(tree.root)
  return buildTocHeadings(entries, maxDepth)
}

export function extractHeadingsFromCache(
  cache: CachedMetadata | null | undefined,
  maxDepth: number,
): TocHeading[] {
  const raw = cache?.headings
  if (!raw || raw.length === 0) return []
  return buildTocHeadings(
    raw.map(h => ({
      line: h.position.start.line,
      depth: h.level,
      rawText: h.heading,
    })),
    maxDepth,
  )
}

export function headingSignature(headings: readonly TocHeading[]): string {
  if (headings.length === 0) return ''
  let out = ''
  for (let i = 0; i < headings.length; i++) {
    const h = headings[i]!
    out += `${i === 0 ? '' : '\n'}${h.line}|${h.depth}|${h.rawText}`
  }
  return out
}

export function resolveActiveState(
  headings: readonly TocHeading[],
  activeLine: number,
): ActiveTocState {
  const ancestors = new Set<number>()
  if (headings.length === 0 || activeLine < 0) {
    return { activeIndex: -1, ancestors }
  }
  let activeIndex = -1
  for (let i = 0; i < headings.length; i++) {
    if (headings[i]!.line <= activeLine) activeIndex = i
    else break
  }
  if (activeIndex < 0) return { activeIndex: -1, ancestors }
  let parent = headings[activeIndex]!.parentIndex
  while (parent >= 0) {
    ancestors.add(parent)
    parent = headings[parent]!.parentIndex
  }
  return { activeIndex, ancestors }
}

export function filterVisibleHeadings(
  headings: readonly TocHeading[],
  collapsedLines: ReadonlySet<number>,
  query: string,
): VisibleTocEntry[] {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    const visible: VisibleTocEntry[] = []
    for (let i = 0; i < headings.length; i++) {
      const h = headings[i]!
      let hidden = false
      let p = h.parentIndex
      while (p >= 0) {
        if (collapsedLines.has(headings[p]!.line)) {
          hidden = true
          break
        }
        p = headings[p]!.parentIndex
      }
      if (hidden) continue
      visible.push({
        heading: h,
        index: i,
        collapsed: h.hasChildren && collapsedLines.has(h.line),
        matched: false,
      })
    }
    return visible
  }

  const matched = new Set<number>()
  const included = new Set<number>()
  for (let i = 0; i < headings.length; i++) {
    const h = headings[i]!
    if (h.plainText.toLowerCase().includes(needle)) {
      matched.add(i)
      included.add(i)
      let p = h.parentIndex
      while (p >= 0) {
        included.add(p)
        p = headings[p]!.parentIndex
      }
    }
  }

  const out: VisibleTocEntry[] = []
  for (let i = 0; i < headings.length; i++) {
    if (!included.has(i)) continue
    out.push({
      heading: headings[i]!,
      index: i,
      collapsed: false,
      matched: matched.has(i),
    })
  }
  return out
}

export function downsampleRailIndices(
  total: number,
  activeIndex: number,
  maxMarks = 44,
): number[] {
  if (total <= 0) return []
  const limit = Math.max(3, maxMarks)
  if (total <= limit) {
    return Array.from({ length: total }, (_, i) => i)
  }
  const picked = new Set<number>([0, total - 1])
  if (activeIndex >= 0 && activeIndex < total) picked.add(activeIndex)
  const slots = limit - 1
  for (let i = 1; i < slots; i++) {
    if (picked.size >= limit) break
    const idx = Math.round((i / slots) * (total - 1))
    picked.add(idx)
  }
  return [...picked].sort((a, b) => a - b)
}

export function findNearestRailMarkIndex(
  sampledIndices: readonly number[],
  activeIndex: number,
): number {
  if (activeIndex < 0 || sampledIndices.length === 0) return -1
  let best = sampledIndices[0]!
  let bestDist = Math.abs(best - activeIndex)
  for (let i = 1; i < sampledIndices.length; i++) {
    const idx = sampledIndices[i]!
    const dist = Math.abs(idx - activeIndex)
    if (dist < bestDist) {
      best = idx
      bestDist = dist
    }
  }
  return best
}

export function maxTreeLevel(headings: readonly TocHeading[]): number {
  let max = 0
  for (const h of headings) {
    if (h.indent + 1 > max) max = h.indent + 1
  }
  return max
}

export function collapsedLinesForLevel(
  headings: readonly TocHeading[],
  level: number,
): Set<number> {
  const collapsed = new Set<number>()
  for (const h of headings) {
    if (h.hasChildren && h.indent + 1 >= level) {
      collapsed.add(h.line)
    }
  }
  return collapsed
}
