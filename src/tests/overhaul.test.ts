import { describe, expect, it, vi } from 'vitest'
import { applyPlan } from '../core/editplan'
import { applyHeadingFilter, clearHeadingFilter, showHeadingLevel } from '../core/folding'
import { parse } from '../core/parser'
import { reconcile } from '../core/reconcile'
import { createHeading, planEdit, resolveAt } from '../core/tree'
import type { MindNode, ParseOptions } from '../core/types'
import { DEFAULT_LAYOUT, buildDescendantCounts, descendantCount, filterVisibleNodes, layout, visibleNodes } from '../layout'
import { DEFAULT_STYLE, StyleStore, defaultStyleData } from '../settings/StyleStore'
import { ViewPreferences, normalizeViewPreferences } from '../settings/ViewPreferences'
import { resolveDrop } from '../view/DragController'

const OPTS: ParseOptions = { listNodes: true, orderedListNodes: true, strictLineBreak: false }
const MEASURE = (): { w: number; h: number } => ({ w: 80, h: 24 })

function tryFind(root: MindNode, text: string): MindNode | null {
  for (const child of root.children) {
    if (child.text === text) return child
    const hit = tryFind(child, text)
    if (hit) return hit
  }
  return null
}

function findByText(root: MindNode, text: string): MindNode {
  const hit = tryFind(root, text)
  if (!hit) throw new Error(`Node not found: ${text}`)
  return hit
}

describe('Level-0 decorative doc root', () => {
  it('layouts root across right, left, and both directions and respects collapse', () => {
    const tree = parse('# First\n## Child\n# Second\n', OPTS)
    tree.root.text = 'My Note'

    for (const direction of ['right', 'left', 'both'] as const) {
      const boxes = layout(tree, { ...DEFAULT_LAYOUT, measure: MEASURE, direction, includeRoot: true })
      const rootBox = boxes.get(tree.root.id)
      const first = findByText(tree.root, 'First')
      const firstBox = boxes.get(first.id)
      expect(rootBox).toBeDefined()
      expect(firstBox).toBeDefined()
      if (direction === 'right') expect(firstBox!.x).toBeGreaterThan(rootBox!.x + rootBox!.w)
      if (direction === 'left') expect(firstBox!.x + firstBox!.w).toBeLessThan(rootBox!.x)
      const visible = visibleNodes(tree, true)
      expect(visible[0]).toBe(tree.root)
      expect(visible.length).toBe(4)
    }

    tree.root.collapsed = true
    const collapsedBoxes = layout(tree, { ...DEFAULT_LAYOUT, measure: MEASURE, direction: 'right', includeRoot: true })
    expect(collapsedBoxes.size).toBe(1)
    expect(visibleNodes(tree, true)).toEqual([tree.root])
  })

  it('computes accurate descendantCount including nested lists and headings', () => {
    const tree = parse('# Root\n## A\n- x\n- y\n## B\n', OPTS)
    const rootHeading = findByText(tree.root, 'Root')
    expect(descendantCount(rootHeading)).toBe(4)
    expect(descendantCount(findByText(tree.root, 'A'))).toBe(2)
    expect(descendantCount(findByText(tree.root, 'B'))).toBe(0)
    expect(descendantCount(tree.root)).toBe(5)
  })

  it('enforces immutability contracts in resolveDrop for Level-0 root', () => {
    const tree = parse('# A\n## Child\n# B\n', OPTS)
    const child = findByText(tree.root, 'Child')
    expect(resolveDrop(tree, tree.root.id, { id: 'n1', zone: 'into' })).toBeNull()
    expect(resolveDrop(tree, child.id, { id: tree.root.id, zone: 'before' })).toBeNull()
    expect(resolveDrop(tree, child.id, { id: tree.root.id, zone: 'after' })).toBeNull()
    expect(resolveDrop(tree, child.id, { id: tree.root.id, zone: 'into' })).toEqual({
      parentId: null,
      index: 2,
    })
  })
})

describe('Heading-by-level creation & trailing parent resolution', () => {
  it('creates headings of levels 1..6 via createHeading and resolves parent via planEdit', () => {
    const emptyTree = parse('', OPTS)
    const h3 = createHeading(emptyTree, 'Section', 3, OPTS)
    const afterEmpty = applyPlan(emptyTree.lines, h3)
    expect(afterEmpty.join('\n')).toContain('### Section')

    const tree = parse('# Top\n## Mid\n', OPTS)
    const outcomeH4 = planEdit(tree, { type: 'root', level: 4 }, 'Deep', OPTS)
    const treeH4 = parse(applyPlan(tree.lines, outcomeH4.plan).join('\n'), OPTS)
    const inserted = resolveAt(treeH4, outcomeH4.parentId, outcomeH4.index)
    expect(inserted?.text).toBe('Deep')
    expect(inserted?.depth).toBe(4)
    expect(outcomeH4.parentId).toBe(findByText(tree.root, 'Mid').id)

    const outcomeH1 = planEdit(tree, { type: 'root', level: 1 }, 'Another Top', OPTS)
    expect(outcomeH1.parentId).toBeNull()
    expect(outcomeH1.index).toBe(1)
  })
})

describe('Cross-parent reconcile with CrossParentHint', () => {
  it('preserves moved node ID, descendant IDs, and collapsed states across parents', () => {
    const oldTree = parse('# Source\n## Moving\n### Nested\n# Target\n', OPTS)
    const moving = findByText(oldTree.root, 'Moving')
    const nested = findByText(oldTree.root, 'Nested')
    const target = findByText(oldTree.root, 'Target')
    moving.collapsed = true
    const oldMovingId = moving.id
    const oldNestedId = nested.id

    const parsedNew = parse('# Source\n# Target\n## Moving\n### Nested\n', OPTS)
    const reconciled = reconcile(oldTree, parsedNew, {
      movedId: oldMovingId,
      parentId: target.id,
      index: 0,
    })

    const nextMoving = findByText(reconciled.root, 'Moving')
    const nextNested = findByText(reconciled.root, 'Nested')
    expect(nextMoving.id).toBe(oldMovingId)
    expect(nextMoving.collapsed).toBe(true)
    expect(nextNested.id).toBe(oldNestedId)
  })
})

describe('Non-destructive heading-level filter', () => {
  it('preserves manualCollapsed across filter transitions and supports local reveal', () => {
    const tree = parse('# A\n## B\n### C\n- list\n', OPTS)
    const a = findByText(tree.root, 'A')
    const b = findByText(tree.root, 'B')
    const c = findByText(tree.root, 'C')
    const manualCollapsed = new Set<string>([a.id])
    const revealedIds = new Set<string>([b.id])

    applyHeadingFilter(tree, 2, revealedIds, manualCollapsed)
    expect(a.collapsed).toBe(true)
    expect(b.viewHidden).toBe(false)
    expect(b.collapsed).toBe(false)
    expect(c.viewHidden).toBe(false)
    expect(c.collapsed).toBe(true)

    clearHeadingFilter(tree)
    for (const n of tree.byId.values()) n.collapsed = manualCollapsed.has(n.id)
    expect(a.collapsed).toBe(true)
    expect(b.collapsed).toBe(false)
    expect(c.viewHidden).toBeUndefined()

    // Legacy showHeadingLevel remains accurate for headless consumers.
    showHeadingLevel(tree, 1)
    expect(b.viewHidden).toBe(true)
  })
})

describe('Unordered list preservation when orderedListNodes is false', () => {
  it('does not silently drop unordered list items after a skipped ordered item', () => {
    const tree = parse('# Root\n1. skipped\n- kept\n  - nested\n', {
      listNodes: true,
      orderedListNodes: false,
      strictLineBreak: false,
    })
    const texts = [...tree.byId.values()].map(n => n.text)
    expect(texts).toContain('kept')
    expect(texts).toContain('nested')
    expect(texts).not.toContain('skipped')
  })
})

describe('StyleStore fixes', () => {
  it('prunes perFile entries when restored to defaults, deep-clones arrays, and clears preview on remove', () => {
    const persist = vi.fn()
    const store = new StyleStore(defaultStyleData(), persist)
    const note = 'folder/note.md'

    store.applyFile(note, {
      ...DEFAULT_STYLE,
      background: '#112233',
      headingSizes: [140, 120, 110, 100, 100, 100],
    })
    expect(store.hasOverride(note)).toBe(true)

    const fetched = store.styleFor(note)
    const clonedSizes = fetched.headingSizes
    expect(clonedSizes[0]).toBe(140)
    // Restoring to default (clearing background & headingSizes back to DEFAULT_STYLE) prunes perFile.
    store.applyFile(note, { ...DEFAULT_STYLE, background: '' })
    expect(store.hasOverride(note)).toBe(false)

    // Previewing a file clears cleanly when the file/folder is removed.
    store.setPreview(note, { ...DEFAULT_STYLE, branch: 'straight' })
    expect(store.previewPath()).toBe(note)
    store.remove('folder')
    expect(store.previewPath()).toBeUndefined()
  })
})

describe('ViewPreferences per-note heading level', () => {
  it('persists, clamps, renames, and cleans up per-note heading level', () => {
    const persist = vi.fn()
    const data = normalizeViewPreferences({
      'a.md': { locked: false, level: 3 },
      'bad.md': { locked: false, level: 99 },
    })
    const prefs = new ViewPreferences(data, persist)

    expect(prefs.levelFor('a.md')).toBe(3)
    expect(prefs.levelFor('bad.md')).toBe(0)

    prefs.setLevel('b.md', 4)
    expect(prefs.levelFor('b.md')).toBe(4)

    prefs.rename('b.md', 'c.md')
    expect(prefs.levelFor('b.md')).toBe(0)
    expect(prefs.levelFor('c.md')).toBe(4)

    prefs.setLevel('c.md', 0)
    expect(prefs.levelFor('c.md')).toBe(0)
    expect(data['c.md']).toBeUndefined()

    prefs.remove('a.md')
    expect(prefs.levelFor('a.md')).toBe(0)
  })
})

describe('Descendant counts and viewport node culling', () => {
  it('computes O(n) descendant counts and culls offscreen nodes while preserving pinned IDs', () => {
    const tree = parse('# A\n## A1\n## A2\n# B\n', OPTS)
    const counts = buildDescendantCounts(tree)
    expect(counts.get(tree.root.id)).toBe(4)
    expect(counts.get(findByText(tree.root, 'A').id)).toBe(2)

    const nodes = visibleNodes(tree, false)
    const a = findByText(tree.root, 'A')
    const b = findByText(tree.root, 'B')
    const boxes = new Map([
      [a.id, { x: 0, y: 0, w: 100, h: 30 }],
      [a.children[0]!.id, { x: 150, y: 0, w: 100, h: 30 }],
      [a.children[1]!.id, { x: 150, y: 5000, w: 100, h: 30 }],
      [b.id, { x: 0, y: 6000, w: 100, h: 30 }],
    ])
    const culled = filterVisibleNodes(nodes, boxes, { x: -50, y: -50, w: 400, h: 400 }, new Set([b.id]))
    expect(culled.map(n => n.text)).toEqual(['A', 'A1', 'B'])
  })
})
