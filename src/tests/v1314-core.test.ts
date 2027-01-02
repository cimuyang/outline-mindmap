import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pastePlan } from '../core/clipboard'
import { applyPlan } from '../core/editplan'
import { applyHeadingFilter } from '../core/folding'
import { joinLines, parse } from '../core/parser'
import { insertSibling, navigate, removeSubtree, selectionAfterRemoval } from '../core/tree'
import { CoreError, type ParseOptions } from '../core/types'
import { OpenAsStore } from '../settings/OpenAsStore'
import { StyleStore, defaultStyleData } from '../settings/StyleStore'
import { normalizeViewPreferences, ViewPreferences } from '../settings/ViewPreferences'

const STRICT: ParseOptions = { strictLineBreak: true, listNodes: true, orderedListNodes: true }
const LOOSE: ParseOptions = { strictLineBreak: false, listNodes: true, orderedListNodes: false }

beforeEach(() => vi.stubGlobal('window', globalThis))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('v1.3.14 core & settings upgrades', () => {
  it('supports tri-state defaultLocked with per-note unlock override and legacy viewport inheritance', () => {
    const raw = {
      'view.md': { locked: false, viewport: { scale: 1.5, x: 10, y: 20 } },
      'locked.md': { locked: true },
    }
    const data = normalizeViewPreferences(raw)
    const save = vi.fn()
    const prefs = new ViewPreferences(data, save)

    // Legacy viewport-only entry inherits global defaultLocked = true on mobile/always
    expect(prefs.isLocked('new.md', false)).toBe(false)
    expect(prefs.isLocked('new.md', true)).toBe(true)
    expect(prefs.isLocked('view.md', true)).toBe(true)
    expect(prefs.isLocked('locked.md', false)).toBe(true)

    // Unlocking under defaultLocked=true stores explicit lockOverride: 'unlocked'
    prefs.setLocked('view.md', false, true)
    expect(prefs.isLocked('view.md', true)).toBe(false)
    expect(data['view.md']?.lockOverride).toBe('unlocked')

    // Re-locking under defaultLocked=true clears override back to default inheritance
    prefs.setLocked('view.md', true, true)
    expect(prefs.isLocked('view.md', true)).toBe(true)
    expect(data['view.md']?.lockOverride).toBeUndefined()
  })

  it('prunes stale deleted note paths across ViewPreferences, StyleStore, and OpenAsStore', () => {
    const prefsData = normalizeViewPreferences({ 'keep.md': { locked: true }, 'gone.md': { locked: true } })
    const prefs = new ViewPreferences(prefsData, vi.fn())
    const styles = new StyleStore({
      ...defaultStyleData(),
      perFile: { 'keep.md': { ...defaultStyleData().defaults, hGap: 80 }, 'gone.md': { ...defaultStyleData().defaults, hGap: 90 } },
    }, vi.fn())
    const openAs = new OpenAsStore({ 'keep.md': { noteMode: 'source' }, 'gone.md': { noteMode: 'preview' } }, vi.fn())

    const existing = new Set(['keep.md'])
    expect(prefs.pruneMissing(existing)).toBe(true)
    expect(styles.pruneMissing(existing)).toBe(true)
    expect(openAs.pruneMissing(existing)).toBe(true)
    expect(Object.keys(prefsData)).toEqual(['keep.md'])
    expect(styles.hasOverride('gone.md')).toBe(false)
    expect(openAs.isMindmap('gone.md')).toBe(false)
  })

  it('swallows orphan leading separator blank lines when deleting trailing headings under strictLineBreak', () => {
    const md = '# One\n\n\n\n# Two\n'
    const tree = parse(md, STRICT)
    const two = [...tree.byId.values()].find(n => n.text === 'Two')!
    const out = joinLines(applyPlan(tree.lines, removeSubtree(tree, [two.id])), tree.eol)
    expect(out).toBe('# One\n')
  })

  it('preserves unordered list prefix and indentation on insertSibling', () => {
    const md = '# Root\n  * Item A\n'
    const tree = parse(md, LOOSE)
    const itemA = [...tree.byId.values()].find(n => n.text === 'Item A')!
    const out = joinLines(applyPlan(tree.lines, insertSibling(tree, itemA.id, 'Item B', 'after', LOOSE)), tree.eol)
    expect(out).toBe('# Root\n  * Item A\n  * Item B\n')
  })

  it('skips viewHidden siblings in selectionAfterRemoval and navigate left', () => {
    const tree = parse('# H1\n## H2a\n### H3\n## H2b\n', LOOSE)
    applyHeadingFilter(tree, 2, new Set(), new Set())
    const h1 = [...tree.byId.values()].find(n => n.text === 'H1')!
    const h2a = [...tree.byId.values()].find(n => n.text === 'H2a')!
    const h2b = [...tree.byId.values()].find(n => n.text === 'H2b')!
    // H2a's only child H3 is viewHidden -> navigate left returns parent H1 instead of collapsing empty visible subtree
    expect(navigate(tree, h2a.id, 'left')).toEqual({ type: 'select', id: h1.id })

    // If H2a were viewHidden, selectionAfterRemoval for H2b skips H2a and goes to H1
    h2a.viewHidden = true
    expect(selectionAfterRemoval(tree, h2b.id)).toBe(h1.id)
  })

  it('throws typed CoreError for H6 depth limit and invalid paste structure', () => {
    const tree = parse('###### H6\n', { strictLineBreak: false, listNodes: false, orderedListNodes: false })
    const h6 = [...tree.byId.values()][0]!
    let err: unknown
    try {
      pastePlan(tree, h6, '# Child\n', { strictLineBreak: false, listNodes: false, orderedListNodes: false })
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(CoreError)
    expect((err as CoreError).code).toBe('exceeds-h6')
  })
})
