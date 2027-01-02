import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inlineBodyIndicators, inlineBodyRange, readInlineBody } from '../core/body'
import { parse } from '../core/parser'
import { DEFAULT_LAYOUT, layout } from '../layout'
import { DEFAULT_STYLE, compactStyleData, normalizeStyleData } from '../settings/StyleStore'
import {
  ViewPreferences,
  normalizeViewPreferences,
  roundViewport,
  type LocalViewportStore,
  type ViewportSlot,
  type ViewportState,
} from '../settings/ViewPreferences'
import { edgePath } from '../view/Connectors'

const LIST_OPTS = { listNodes: true, orderedListNodes: true, strictLineBreak: false }
const NO_LIST_OPTS = { listNodes: false, orderedListNodes: false, strictLineBreak: false }

const findNode = (tree: ReturnType<typeof parse>, text: string) =>
  [...tree.byId.values()].find(n => n.text === text)!

function createMemoryViewportStore(limit = 100): LocalViewportStore & { entries: Map<string, { m?: ViewportState; s?: ViewportState; t: number }> } {
  let tick = 1
  const entries = new Map<string, { m?: ViewportState; s?: ViewportState; t: number }>()
  return {
    entries,
    get(path: string, slot: ViewportSlot) {
      const e = entries.get(path)
      const vp = slot === 'sidebar' ? e?.s : e?.m
      return vp ? { ...vp } : undefined
    },
    set(path: string, slot: ViewportSlot, viewport: ViewportState) {
      const rounded = roundViewport(viewport)
      const prev = entries.get(path)
      const next = { ...(prev ?? {}), t: tick++ }
      if (slot === 'sidebar') next.s = rounded
      else next.m = rounded
      entries.set(path, next)
      if (entries.size > limit) {
        const sorted = [...entries.entries()].sort((a, b) => a[1].t - b[1].t)
        for (let i = 0; i < sorted.length - limit; i++) entries.delete(sorted[i]![0])
      }
    },
    clearAll() {
      const had = entries.size > 0
      entries.clear()
      return had
    },
    rename(oldPath: string, newPath: string) {
      const val = entries.get(oldPath)
      if (!val) return false
      entries.delete(oldPath)
      entries.set(newPath, val)
      return true
    },
    remove(path: string) {
      return entries.delete(path)
    },
    pruneMissing(existingPaths: ReadonlySet<string>) {
      let changed = false
      for (const k of [...entries.keys()]) {
        if (!existingPaths.has(k)) {
          entries.delete(k)
          changed = true
        }
      }
      return changed
    },
  }
}

beforeEach(() => vi.stubGlobal('window', globalThis))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('inlineBodyRange & inlineBodyIndicators', () => {
  it('excludes visible list children from heading inline body so cards never duplicate child nodes', () => {
    const text = '# Heading\nIntro prose\n- Child A\n  Child detail\n- Child B\n## Next'
    const treeWithLists = parse(text, LIST_OPTS)
    const hWithLists = findNode(treeWithLists, 'Heading')
    expect(readInlineBody(treeWithLists, hWithLists)).toBe('Intro prose')
    expect(inlineBodyIndicators(treeWithLists).has(hWithLists.id)).toBe(true)

    const treeNoLists = parse(text, NO_LIST_OPTS)
    const hNoLists = findNode(treeNoLists, 'Heading')
    expect(readInlineBody(treeNoLists, hNoLists)).toBe('Intro prose\n- Child A\n  Child detail\n- Child B')
    expect(inlineBodyIndicators(treeNoLists).has(hNoLists.id)).toBe(true)
  })

  it('does not mark a heading with only list children as having inline body when listNodes is on', () => {
    const text = '# Heading\n- Child A\n- Child B\n## Empty'
    const tree = parse(text, LIST_OPTS)
    const heading = findNode(tree, 'Heading')
    const empty = findNode(tree, 'Empty')
    const ids = inlineBodyIndicators(tree)
    expect(ids.has(heading.id)).toBe(false)
    expect(ids.has(empty.id)).toBe(false)
    expect(readInlineBody(tree, heading)).toBe('')
  })

  it('excludes nested sub-list items from a list node inline body range', () => {
    const text = '# Root\n- Parent\n  Parent note\n  - Sub item\n    Sub note'
    const tree = parse(text, LIST_OPTS)
    const parent = findNode(tree, 'Parent')
    const sub = findNode(tree, 'Sub item')
    expect(readInlineBody(tree, parent)).toBe('Parent note')
    expect(readInlineBody(tree, sub)).toBe('Sub note')
    expect(inlineBodyRange(tree, parent).end).toBe(sub.titleLine)
    const ids = inlineBodyIndicators(tree)
    expect(ids.has(parent.id)).toBe(true)
    expect(ids.has(sub.id)).toBe(true)
  })
})

describe('ViewPreferences local viewport store, rounding, LRU & legacy migration', () => {
  it('migrates legacy viewports out of data.json and never calls persist() on rememberViewport', () => {
    const save = vi.fn()
    const data = normalizeViewPreferences({
      'legacy.md': { locked: false, level: 2, viewport: { scale: 1.23456, x: 100.19, y: 50.84 } },
    })
    const localStore = createMemoryViewportStore()
    const prefs = new ViewPreferences(data, save, localStore)

    // Migration ran once and kept level in data.json while stripping viewport
    expect(save).toHaveBeenCalledTimes(1)
    expect(data['legacy.md']).toEqual({ locked: false, level: 2 })
    expect(prefs.viewportFor('legacy.md', 'main')).toEqual({ scale: 1.235, x: 100.2, y: 50.8 })

    // Subsequent pan/zoom writes stay in localStore with zero data.json saves
    save.mockClear()
    prefs.rememberViewport('legacy.md', { scale: 0.8549, x: 40.44, y: 120.76 }, 'sidebar')
    prefs.flush()
    expect(save).not.toHaveBeenCalled()
    expect(prefs.viewportFor('legacy.md', 'sidebar')).toEqual({ scale: 0.855, x: 40.4, y: 120.8 })

    expect(prefs.clearAllViewports()).toBe(true)
    expect(prefs.viewportFor('legacy.md', 'main')).toBeUndefined()
    expect(prefs.viewportFor('legacy.md', 'sidebar')).toBeUndefined()
    expect(prefs.levelFor('legacy.md')).toBe(2)
    expect(prefs.clearAllViewports()).toBe(false)
  })

  it('evicts oldest viewports past the 100-note LRU cap', () => {
    const localStore = createMemoryViewportStore(100)
    const prefs = new ViewPreferences({}, () => {}, localStore)
    for (let i = 0; i < 105; i++) {
      prefs.rememberViewport(`note-${i}.md`, { scale: 1, x: i, y: i }, 'main')
    }
    expect(localStore.entries.size).toBe(100)
    expect(prefs.viewportFor('note-0.md', 'main')).toBeUndefined()
    expect(prefs.viewportFor('note-4.md', 'main')).toBeUndefined()
    expect(prefs.viewportFor('note-104.md', 'main')).toEqual({ scale: 1, x: 104, y: 104 })
  })
})

describe('compactStyleData & compactSettingsForSave sparse diffs', () => {
  it('stores only per-file style diffs and round-trips through normalizeStyleData', () => {
    const defaults = { ...DEFAULT_STYLE, background: '#112233', levelColors: ['#aa0000', '', '', '', '', ''] }
    const same = { ...defaults, headingSizes: [...defaults.headingSizes], levelColors: [...defaults.levelColors] }
    const changed = {
      ...defaults,
      shape: 'pill' as const,
      hGap: 80,
      background: undefined,
      levelColors: undefined,
      headingSizes: [140, 115, 105, 100, 100, 100],
    }
    const compact = compactStyleData({
      defaults,
      perFile: { 'same.md': same, 'custom.md': changed },
    })
    expect(compact.perFile['same.md']).toBeUndefined()
    expect(compact.perFile['custom.md']).toEqual({
      shape: 'pill',
      hGap: 80,
      headingSizes: [140, 115, 105, 100, 100, 100],
      background: '',
      levelColors: [],
    })

    const restored = normalizeStyleData(compact)
    expect(restored.perFile['custom.md']?.shape).toBe('pill')
    expect(restored.perFile['custom.md']?.hGap).toBe(80)
    expect(restored.perFile['custom.md']?.background).toBeUndefined()
    expect(restored.perFile['custom.md']?.levelColors).toBeUndefined()
  })
})

describe('Connector true vertical centerline anchoring', () => {
  it('anchors connectors strictly at y + h/2 so single-child lines stay laser-straight', () => {
    const tree = parse('# Parent\n## Child')
    const parent = findNode(tree, 'Parent')
    const boxes = layout(tree, {
      ...DEFAULT_LAYOUT,
      measure: node => (node === parent ? { w: 300, h: 240 } : { w: 120, h: 34 }),
    })
    const pb = boxes.get(parent.id)!
    const child = parent.children[0]!
    const cb = boxes.get(child.id)!
    expect(pb.y + pb.h / 2).toBe(cb.y + cb.h / 2)
    expect(edgePath(pb, cb, 'straight')).toBe(`M${pb.x + pb.w} ${pb.y + pb.h / 2}L${cb.x} ${cb.y + cb.h / 2}`)
    expect(edgePath(pb, cb, 'elbow')).toBe(`M${pb.x + pb.w} ${pb.y + pb.h / 2}L${cb.x} ${cb.y + cb.h / 2}`)
  })
})
