import { describe, expect, it } from 'vitest'
import type { CachedMetadata } from 'obsidian'
import {
  buildTocHeadings,
  collapsedLinesForLevel,
  downsampleRailIndices,
  extractHeadingsFromCache,
  extractHeadingsFromText,
  filterVisibleHeadings,
  findNearestRailMarkIndex,
  headingSignature,
  maxTreeLevel,
  resolveActiveState,
} from '../toc/headings'
import { computePanelPlacement, computePopoverTopOffset } from '../toc/placement'
import { DEFAULT_FLOATING_TOC, normalizeFloatingToc } from '../toc/types'

describe('normalizeFloatingToc', () => {
  it('returns curated defaults with enabled=true, clean style, depth slider on, and migrates legacy styles', () => {
    expect(normalizeFloatingToc(null)).toEqual(DEFAULT_FLOATING_TOC)
    expect(DEFAULT_FLOATING_TOC.style).toBe('clean')
    expect(DEFAULT_FLOATING_TOC.showDepthSlider).toBe(true)
    expect(DEFAULT_FLOATING_TOC.minimalMode).toBe(false)
    expect(DEFAULT_FLOATING_TOC.defaultExpandLevel).toBe(0)

    expect(normalizeFloatingToc({ style: 'frosted' }).style).toBe('clean')
    expect(normalizeFloatingToc({ style: 'minimal' }).style).toBe('rail')
    expect(normalizeFloatingToc({ style: 'dots' }).style).toBe('clean')

    const normalized = normalizeFloatingToc({
      enabled: false,
      style: 'invalid-style',
      position: 'left',
      trigger: 'pinned',
      maxDepth: 99,
      width: 90,
      showDepthSlider: false,
      minimalMode: true,
      defaultExpandLevel: 9,
      minHeadings: 0,
      hideBelowWidth: 2000,
    })
    expect(normalized).toMatchObject({
      enabled: false,
      style: 'clean',
      position: 'left',
      trigger: 'pinned',
      maxDepth: 6,
      width: 180,
      showDepthSlider: false,
      minimalMode: true,
      defaultExpandLevel: 6,
      minHeadings: 1,
      hideBelowWidth: 800,
    })
    expect(normalizeFloatingToc({ defaultExpandLevel: -1 }).defaultExpandLevel).toBe(0)
    expect(normalizeFloatingToc({ defaultExpandLevel: 3 }).defaultExpandLevel).toBe(3)
  })
})

describe('extractHeadingsFromText & buildTocHeadings', () => {
  it('ignores YAML frontmatter, fenced code # comments, and strips closing hashes', () => {
    const md = [
      '---',
      'title: Demo',
      '---',
      '# Intro ##',
      '```python',
      '# not a heading',
      '```',
      '## [[Notes/Target|Target Alias]] ==🔵Note==',
      '#### Deep Skip',
      '### Sibling',
    ].join('\n')

    const headings = extractHeadingsFromText(md, 6)
    expect(headings.map(h => ({ line: h.line, depth: h.depth, indent: h.indent, plain: h.plainText }))).toEqual([
      { line: 3, depth: 1, indent: 0, plain: 'Intro' },
      { line: 7, depth: 2, indent: 1, plain: 'Target Alias Note' },
      { line: 8, depth: 4, indent: 2, plain: 'Deep Skip' },
      { line: 9, depth: 3, indent: 2, plain: 'Sibling' },
    ])
    expect(headings[0]!.hasChildren).toBe(true)
    expect(headings[1]!.hasChildren).toBe(true)
    expect(headings[2]!.hasChildren).toBe(false)
    expect(headings[2]!.parentIndex).toBe(1)
    expect(headings[3]!.parentIndex).toBe(1)
  })

  it('normalizes indent cleanly when a note starts at H2 and honors maxDepth', () => {
    const headings = buildTocHeadings(
      [
        { line: 0, depth: 2, rawText: 'Section' },
        { line: 2, depth: 4, rawText: 'Sub' },
        { line: 4, depth: 5, rawText: 'Hidden' },
      ],
      4,
    )
    expect(headings).toHaveLength(2)
    expect(headings[0]!.indent).toBe(0)
    expect(headings[1]!.indent).toBe(1)
  })

  it('extracts from Obsidian metadataCache and builds stable signatures', () => {
    const cache = {
      headings: [
        { heading: 'One', level: 1, position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 5, offset: 5 } } },
        { heading: 'Two', level: 2, position: { start: { line: 4, col: 0, offset: 20 }, end: { line: 4, col: 6, offset: 26 } } },
      ],
    } as unknown as CachedMetadata
    const fromCache = extractHeadingsFromCache(cache, 6)
    const fromText = extractHeadingsFromText('# One\nbody\n\n\n## Two\n', 6)
    expect(headingSignature(fromCache)).toBe(headingSignature(fromText))
  })
})

describe('resolveActiveState, filterVisibleHeadings, downsampleRailIndices', () => {
  const headings = extractHeadingsFromText('# A\n## A1\n### A1a\n# B\n## B1\n', 6)

  it('tracks active heading and full ancestor chain', () => {
    const state = resolveActiveState(headings, 2)
    expect(state.activeIndex).toBe(2)
    expect([...state.ancestors]).toEqual([1, 0])
  })

  it('hides descendants of collapsed sections and preserves ancestors during search', () => {
    const collapsed = new Set<number>([0])
    const withoutQuery = filterVisibleHeadings(headings, collapsed, '')
    expect(withoutQuery.map(e => e.heading.plainText)).toEqual(['A', 'B', 'B1'])
    expect(withoutQuery[0]!.collapsed).toBe(true)

    const withQuery = filterVisibleHeadings(headings, collapsed, 'a1a')
    expect(withQuery.map(e => ({ text: e.heading.plainText, matched: e.matched }))).toEqual([
      { text: 'A', matched: false },
      { text: 'A1', matched: false },
      { text: 'A1a', matched: true },
    ])
  })

  it('downsamples long heading lists while always keeping first, last, and active', () => {
    const picked = downsampleRailIndices(120, 57, 20)
    expect(picked.length).toBeLessThanOrEqual(20)
    expect(picked[0]).toBe(0)
    expect(picked[picked.length - 1]).toBe(119)
    expect(picked).toContain(57)
  })

  it('computes maxTreeLevel and collapsedLinesForLevel for depth slider', () => {
    expect(maxTreeLevel(headings)).toBe(3)
    expect([...collapsedLinesForLevel(headings, 1)]).toEqual([0, 1, 3])
    expect([...collapsedLinesForLevel(headings, 2)]).toEqual([1])
    expect([...collapsedLinesForLevel(headings, 3)]).toEqual([])
  })

  it('maps intermediate heading indices to nearest sampled rail mark without mutating marks', () => {
    const sampled = downsampleRailIndices(100, -1, 20)
    expect(sampled).toHaveLength(20)
    expect(sampled[0]).toBe(0)
    expect(sampled[sampled.length - 1]).toBe(99)
    const nearest = findNearestRailMarkIndex(sampled, 48)
    expect(sampled).toContain(nearest)
    expect(Math.abs(nearest - 48)).toBeLessThanOrEqual(3)
    expect(findNearestRailMarkIndex(sampled, -1)).toBe(-1)
  })
})

describe('panel & popover placement geometry', () => {
  it('centers short panels on railCenterY and guarantees pointer stays inside panel', () => {
    const centered = computePanelPlacement({
      containerHeight: 720,
      railCenterY: 360,
      panelHeight: 200,
      pointerY: 350,
    })
    expect(centered.top).toBe(260)
    expect(centered.maxHeight).toBe(440)
    expect(centered.originY).toBe(90)
    expect(centered.top).toBeLessThanOrEqual(350 - 24)
    expect(centered.top + 200).toBeGreaterThanOrEqual(350 + 24)

    // Tall rail where pointer hovers near the bottom: panel shifts so pointer stays inside
    const shifted = computePanelPlacement({
      containerHeight: 720,
      railCenterY: 320,
      panelHeight: 160,
      pointerY: 460,
    })
    expect(shifted.top).toBeLessThanOrEqual(460 - 24)
    expect(shifted.top + 160).toBeGreaterThanOrEqual(460 + 24)

    // Very tall panel clamps cleanly to safeTop
    const tall = computePanelPlacement({
      containerHeight: 600,
      railCenterY: 300,
      panelHeight: 900,
      pointerY: 300,
    })
    expect(tall.top).toBe(40)
    expect(tall.maxHeight).toBe(540)

    // Missing/zero container height falls back gracefully
    expect(computePanelPlacement({
      containerHeight: 0,
      railCenterY: 0,
      panelHeight: 180,
    })).toEqual({ top: 40, maxHeight: 560, originY: 60 })
  })

  it('shifts popover upward only when it would overflow the pane bottom', () => {
    expect(computePopoverTopOffset(100, 320, 700)).toBe(0)
    expect(computePopoverTopOffset(420, 340, 700)).toBe(-76)
    // Never clips above safeTop=12
    expect(computePopoverTopOffset(200, 900, 600)).toBe(-188)
  })
})
