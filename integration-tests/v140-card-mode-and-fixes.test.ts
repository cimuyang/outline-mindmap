import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App } from 'obsidian'
import { parse } from '../src/core/parser'
import { t } from '../src/i18n'
import { DEFAULT_WHEEL_BINDINGS, MindmapSettingTab, compactSettingsForSave, normalizeSettings } from '../src/settings/SettingsTab'
import { StyleStore } from '../src/settings/StyleStore'
import { ViewPreferences } from '../src/settings/ViewPreferences'
import { BodyCard } from '../src/view/BodyCard'
import { Canvas } from '../src/view/Canvas'
import { InlineCardManager } from '../src/view/InlineCardManager'
import { NodeRenderer } from '../src/view/NodeRenderer'
import { Toolbar } from '../src/view/Toolbar'
import { FakeElement, findByClass, textOf } from './fake-dom'
import { Component, TFile } from './obsidian-runtime'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function makeCanvas(width = 360, height = 700) {
  let resize!: (entries: any[]) => void
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: any) { resize = cb }
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('window', {
    devicePixelRatio: 1,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (cb: () => void) => { cb(); return 1 },
    cancelAnimationFrame: () => {},
  })
  const host = new FakeElement('div')
  const canvas = new Canvas(host as unknown as HTMLElement)
  resize([{ contentRect: { width, height } }])
  return { canvas, host, resize: (w: number, h: number) => resize([{ contentRect: { width: w, height: h } }]) }
}

describe('v1.4.0 viewport memory, narrow sidebar fit, and strict wheel containment', () => {
  it('uses minReadableScale with top-left anchor in narrow sidebars and soft-clamps panToComfort to tree bounds', () => {
    const { canvas } = makeCanvas(340, 640)
    const bounds = { x: 0, y: 0, w: 900, h: 1200 }
    canvas.fit(bounds, false, { top: 0, bottom: 0 }, { minReadableScale: 0.72, anchor: 'top-left' })
    expect(canvas.getScale()).toBeCloseTo(0.72)

    const rootBox = { x: 0, y: 0, w: 100, h: 36 }
    canvas.panToComfort(rootBox, 0.5, 0.5, 0.1, bounds, { top: 0, bottom: 0 })
    const snap = canvas.snapshot()!
    const rootScreenX = rootBox.x * snap.scale + (340 / 2 - snap.x * snap.scale)
    const rootScreenY = rootBox.y * snap.scale + (640 / 2 - snap.y * snap.scale)
    expect(rootScreenX).toBeLessThanOrEqual(40)
    expect(rootScreenY).toBeLessThanOrEqual(60)
    canvas.destroy()
  })

  it('requires meaningful overlap in restore() instead of accepting a 1px sliver', () => {
    const { canvas } = makeCanvas(400, 400)
    const boxes = [{ x: 0, y: 0, w: 120, h: 40 }]
    canvas.restore({ scale: 1, x: 319, y: 20 }, boxes)
    const snap = canvas.snapshot()!
    expect(snap.x).toBe(60)
    expect(snap.y).toBe(20)
    canvas.destroy()
  })

  it('strictly contains wheel scrolling inside a selected scrollable card even at bottom/top edges', () => {
    const { canvas } = makeCanvas(800, 600)
    canvas.restore({ scale: 1, x: 400, y: 300 }, [{ x: 0, y: 0, w: 800, h: 600 }])

    const node = (canvas.content as unknown as FakeElement).createDiv({ cls: 'om-node is-inline-card' })
    const body = node.createDiv({ cls: 'om-inline-card-body' })
    const scroll = body.createDiv({ cls: 'om-inline-card-scroll' })
    ;(scroll as any).scrollHeight = 400
    scroll.clientHeight = 160
    scroll.scrollTop = 0

    // Unselected card -> canvas intercepts wheel and pans
    const unselectedEv = scroll.dispatch('wheel', { deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false, clientX: 200, clientY: 200 })
    expect(unselectedEv.defaultPrevented).toBe(true)

    // Selected card at top edge scrolling UP -> STILL contained (no scroll-chaining!)
    node.addClass('is-selected')
    const topEdgeEv = scroll.dispatch('wheel', { deltaX: 0, deltaY: -100, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false, clientX: 200, clientY: 200 })
    expect(topEdgeEv.defaultPrevented).toBe(false)

    // Selected card at bottom edge scrolling DOWN -> STILL contained (no scroll-chaining!)
    scroll.scrollTop = 240
    const bottomEdgeEv = scroll.dispatch('wheel', { deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false, clientX: 200, clientY: 200 })
    expect(bottomEdgeEv.defaultPrevented).toBe(false)

    // Ctrl+wheel always zooms canvas even on selected card
    const zoomEv = scroll.dispatch('wheel', { deltaX: 0, deltaY: -100, deltaMode: 0, ctrlKey: true, metaKey: false, shiftKey: false, clientX: 200, clientY: 200 })
    expect(zoomEv.defaultPrevented).toBe(true)
    canvas.destroy()
  })
})

describe('v1.4.0 Toolbar simplicity, BodyCard tooltips & lock, and Option 1A body trigger', () => {
  it('omits any card-mode button from the floating toolbar', () => {
    const host = new FakeElement('div')
    const toolbar = new Toolbar(host as unknown as HTMLElement, {
      fit: () => {},
      expandAll: () => {},
      foldMenu: () => {},
      search: () => {},
      toggleLock: () => {},
      openStyle: () => {},
      afterAction: () => {},
    })
    expect(toolbar.el.querySelector('[data-action="card-mode"]')).toBeNull()
    toolbar.destroy()
  })

  it('switches BodyCard back to preview mode when locked and omits aria-label tooltips on textarea/grips', () => {
    vi.stubGlobal('window', {
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      setTimeout,
      clearTimeout,
    })
    const g = globalThis as unknown as { createDiv: (options?: { cls?: string }) => HTMLElement }
    g.createDiv = options => {
      const el = new FakeElement('div')
      if (options?.cls) el.classList.add(...options.cls.split(/\s+/))
      return el as unknown as HTMLElement
    }
    const host = new FakeElement('div')
    const card = new BodyCard(
      host as unknown as HTMLElement,
      { vault: { adapter: { getResourcePath: () => 'test' } } } as any,
      'note.md',
      'Title',
      'Hello world',
      true,
      { write: async () => {}, draft: () => {}, close: () => {}, reload: () => {} },
    )
    const root = card.el as unknown as FakeElement
    expect(findByClass(root, 'om-body-input')[0]!.getAttribute('aria-label')).toBeNull()
    for (const grip of findByClass(root, 'om-body-resize')) {
      expect(grip.getAttribute('aria-label')).toBeNull()
    }
    expect(card.editing).toBe(true)
    card.setWritable(false)
    expect(card.editing).toBe(false)
    card.unload()
  })

  it('sets has-toggle class and distinct showBody/addBody aria-labels with zero child DOM on .om-body-btn', () => {
    const g = globalThis as unknown as {
      createDiv: (options?: { cls?: string }) => HTMLElement
      createEl: (tag: string, options?: { cls?: string }) => HTMLElement
      createFragment: () => DocumentFragment
    }
    g.createDiv = options => {
      const el = new FakeElement('div')
      if (options?.cls) el.classList.add(...options.cls.split(/\s+/))
      return el as unknown as HTMLElement
    }
    g.createEl = (tag, options) => {
      if (tag === 'canvas') {
        return {
          getContext: () => ({
            font: '',
            measureText: (s: string) => ({ width: s.length * 8 }),
          }),
        } as unknown as HTMLElement
      }
      const el = new FakeElement(tag)
      if (options?.cls) el.classList.add(...options.cls.split(/\s+/))
      return el as unknown as HTMLElement
    }
    g.createFragment = () => new FakeElement('#fragment', true) as unknown as DocumentFragment

    const tree = parse('# Parent\n## Child\n')
    const parent = tree.root.children[0]!
    const child = parent.children[0]!
    const boxes = new Map([
      [parent.id, { x: 0, y: 0, w: 120, h: 36 }],
      [child.id, { x: 180, y: 0, w: 100, h: 34 }],
    ])

    const layer = new FakeElement('div')
    const renderer = new NodeRenderer(layer as unknown as HTMLElement)
    renderer.setBodyIndicators(new Set([child.id]))
    renderer.render([parent, child], boxes, new Set())

    const nodes = findByClass(layer, 'om-node')
    expect(nodes[0]!.hasClass('has-toggle')).toBe(true)
    expect(nodes[1]!.hasClass('has-toggle')).toBe(false)

    const parentBtn = findByClass(nodes[0]!, 'om-body-btn')[0]!
    const childBtn = findByClass(nodes[1]!, 'om-body-btn')[0]!
    expect(parentBtn.children).toHaveLength(0)
    expect(childBtn.children).toHaveLength(0)
    expect(parentBtn.getAttribute('aria-label')).toBe(t('node.addBody'))
    expect(childBtn.getAttribute('aria-label')).toBe(t('node.showBody'))
  })
})

describe('v1.4.0 InlineCardManager unified toggleAll, headerBoxFor & trimLeadingBlank', () => {
  it('supports toggleAll, header-only edit box, trimLeadingBlank writeback, and zero textarea tooltip', async () => {
    vi.stubGlobal('window', {
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      setTimeout,
      clearTimeout,
      requestAnimationFrame: (cb: () => void) => { cb(); return 1 },
      cancelAnimationFrame: () => {},
    })
    const g = globalThis as unknown as {
      createDiv: (options?: { cls?: string }) => HTMLElement
      createEl: (tag: string, options?: { cls?: string }) => HTMLElement
      createFragment: () => DocumentFragment
    }
    g.createDiv = options => {
      const el = new FakeElement('div')
      if (options?.cls) el.classList.add(...options.cls.split(/\s+/))
      return el as unknown as HTMLElement
    }
    g.createEl = (tag, options) => {
      if (tag === 'canvas') {
        return {
          getContext: () => ({
            font: '',
            measureText: (s: string) => ({ width: s.length * 8 }),
          }),
        } as unknown as HTMLElement
      }
      const el = new FakeElement(tag)
      if (options?.cls) el.classList.add(...options.cls.split(/\s+/))
      return el as unknown as HTMLElement
    }
    g.createFragment = () => new FakeElement('#fragment', true) as unknown as DocumentFragment

    const owner = new Component()
    const hostEl = new FakeElement('div')
    const file = new TFile('cards.md')
    const initialText = '# One\n\nBody one\n# Two\n# Three\nBody three'
    const tree = parse(initialText)
    const n1 = tree.root.children[0]!
    const n2 = tree.root.children[1]!
    const n3 = tree.root.children[2]!
    const applyPlan = vi.fn(async () => {})
    const onRefresh = vi.fn()

    const manager = new InlineCardManager({
      owner: owner as any,
      app: {
        loadLocalStorage: () => null,
        saveLocalStorage: () => {},
        vault: { adapter: { getResourcePath: () => 'test/cards' } },
      } as any,
      hostEl: hostEl as unknown as HTMLElement,
      bridge: () => ({ readText: async () => initialText, applyPlan }) as any,
      file: () => file as any,
      tree: () => tree,
      canEdit: () => true,
      parseOptions: () => ({ listNodes: false, orderedListNodes: false, strictLineBreak: false }),
      cardWidth: () => 300,
      cardMaxHeight: () => 220,
      viewportWidth: () => 1200,
      onRefresh,
      onLayoutChange: () => {},
      onSelectNode: () => {},
      onEnsureNodeVisible: () => {},
      onPopOutToBodyCard: () => {},
      onEditingChange: () => {},
    })

    const bodyIds = new Set([n1.id, n3.id])
    expect(manager.toggleAll()).toBe(true)
    expect(manager.isExpanded(n1, bodyIds)).toBe(true)
    expect(manager.isExpanded(n2, bodyIds)).toBe(false)
    expect(manager.isExpanded(n3, bodyIds)).toBe(true)

    // Collapsing one card inside expand-all keeps others expanded
    manager.collapseNode(n1.id)
    expect(manager.isExpanded(n1, bodyIds)).toBe(false)
    expect(manager.isExpanded(n3, bodyIds)).toBe(true)

    // measureCard caches header height so double-click title stays in header strip
    const measured = manager.measureCard(n1, tree, { family: 'sans', size: 16, lineHeight: 24, key: 't' }, { family: 'sans', size: 14, lineHeight: 21, key: 'b' }, false)
    const headerBox = manager.headerBoxFor(n1.id, { x: 10, y: 20, w: measured.w, h: measured.h })
    expect(headerBox.h).toBeLessThan(measured.h)
    expect(headerBox.y).toBe(20)
    // Bodyless node MUST NOT be treated as expanded when allExpanded is true
    expect(manager.isExpanded(n2, bodyIds)).toBe(false)

    // Start inline editing: leading blank line is trimmed in UI, preserved on writeback
    const layer = hostEl.createDiv({ cls: 'om-nodes' })
    const renderer = new NodeRenderer(layer as unknown as HTMLElement)
    const box = { x: 0, y: 0, w: 300, h: 160 }
    await manager.startEdit(n1.id)
    expect(manager.editing).toBe(true)
    renderer.render([n1], new Map([[n1.id, box]]), new Set([n1.id]), 'right', undefined, true, new Set([n1.id]))
    manager.syncVisible(renderer.getVisibleInlineCardSlots(), tree, file as any)

    // Only 2 header buttons (popOut + collapse, NO pencil)
    const actions = findByClass(layer, 'om-inline-card-action')
    expect(actions).toHaveLength(2)

    const textarea = findByClass(layer, 'om-inline-card-input')[0]!
    expect(textarea.getAttribute('aria-label')).toBeNull()
    expect(textarea.value).toBe('Body one')
    textarea.value = 'Updated body'
    textarea.dispatch('keydown', { key: 'Escape', isComposing: false })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(applyPlan).toHaveBeenCalledTimes(1)
    expect(onRefresh).toHaveBeenCalledWith('# One\n\nUpdated body\n# Two\n# Three\nBody three')
    manager.destroy()
  })

  it('progressively mounts 4 cards per animation frame without dropping remaining cards', () => {
    const rafQueue: Array<() => void> = []
    vi.stubGlobal('window', {
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      setTimeout,
      clearTimeout,
      requestAnimationFrame: (cb: () => void) => {
        rafQueue.push(cb)
        return rafQueue.length
      },
      cancelAnimationFrame: () => {},
    })
    const g = globalThis as unknown as {
      createDiv: (options?: { cls?: string }) => HTMLElement
      createFragment: () => DocumentFragment
    }
    g.createDiv = options => {
      const el = new FakeElement('div')
      if (options?.cls) el.classList.add(...options.cls.split(/\s+/))
      return el as unknown as HTMLElement
    }
    g.createFragment = () => new FakeElement('#fragment', true) as unknown as DocumentFragment

    const owner = new Component()
    const hostEl = new FakeElement('div')
    const file = new TFile('six.md')
    const tree = parse('# A\nBody A\n# B\nBody B\n# C\nBody C\n# D\nBody D\n# E\nBody E\n# F\nBody F')
    const nodes = tree.root.children
    const boxes = new Map(nodes.map((n, i) => [n.id, { x: 0, y: i * 160, w: 300, h: 120 }]))
    const ids = new Set(nodes.map(n => n.id))

    const manager = new InlineCardManager({
      owner: owner as any,
      app: {
        loadLocalStorage: () => null,
        saveLocalStorage: () => {},
        vault: { adapter: { getResourcePath: () => 'test/six' } },
      } as any,
      hostEl: hostEl as unknown as HTMLElement,
      bridge: () => ({ readText: async () => '', applyPlan: async () => {} }) as any,
      file: () => file as any,
      tree: () => tree,
      canEdit: () => true,
      parseOptions: () => ({ listNodes: false, orderedListNodes: false, strictLineBreak: false }),
      cardWidth: () => 300,
      cardMaxHeight: () => 220,
      viewportWidth: () => 1200,
      onRefresh: () => {},
      onLayoutChange: () => {},
      onSelectNode: () => {},
      onEnsureNodeVisible: () => {},
      onPopOutToBodyCard: () => {},
      onEditingChange: () => {},
    })

    const layer = hostEl.createDiv({ cls: 'om-nodes' })
    const renderer = new NodeRenderer(layer as unknown as HTMLElement)
    renderer.render(nodes, boxes, new Set(), 'right', undefined, true, ids)
    manager.syncVisible(renderer.getVisibleInlineCardSlots(), tree, file as any)

    expect(findByClass(layer, 'om-inline-card-scroll')).toHaveLength(4)
    expect(rafQueue.length).toBeGreaterThan(0)

    while (rafQueue.length > 0) rafQueue.shift()!()
    expect(findByClass(layer, 'om-inline-card-scroll')).toHaveLength(6)
    manager.destroy()
  })
})

describe('v1.4.0 SettingsTab compact layout, tooltips & controls', () => {
  it('normalizes bodyDefaultMode inline and clamps card dimensions', () => {
    expect(normalizeSettings(null)).toMatchObject({
      bodyDefaultMode: 'floating',
      cardWidth: 300,
      cardMaxHeight: 220,
    })
    expect(normalizeSettings({ bodyDefaultMode: 'inline', cardWidth: 9999, cardMaxHeight: 20 })).toMatchObject({
      bodyDefaultMode: 'inline',
      cardWidth: 560,
      cardMaxHeight: 100,
    })
  })

  it('wires segmented bodyDefaultMode, compact card size pill, wheel presets, and removes stray aria-labels', () => {
    const settings = normalizeSettings({ nodeBody: true })
    const prefs = new ViewPreferences({ 'a.md': { locked: false, viewport: { scale: 1, x: 10, y: 20 } } }, () => {})
    const tab = new MindmapSettingTab({} as App, {} as any, {
      fileHistory: {} as any,
      settings,
      styles: new StyleStore(settings.styles, () => {}),
      preferences: prefs,
      saveSettings: vi.fn(async () => {}),
      reloadMindmaps: vi.fn(),
      refreshViewUi: vi.fn(),
      openAsNote: async () => {},
      openSearchResult: async () => {},
    })
    tab.display()
    const container = tab.containerEl as unknown as FakeElement

    for (const input of findByClass(container, 'om-card-dim-input')) {
      expect(input.getAttribute('aria-label')).toBeNull()
    }
    for (const sel of findByClass(container, 'om-wheel-select')) {
      expect(sel.getAttribute('aria-label')).toBeNull()
    }

    const inlineBtn = findByClass(container, 'om-seg-btn').find(el => textOf(el) === t('settings.bodyInline'))!
    inlineBtn.dispatch('click')
    expect(settings.bodyDefaultMode).toBe('inline')

    const spaciousBtn = findByClass(container, 'om-seg-btn').find(el => textOf(el) === t('settings.cardPresetSpacious'))!
    spaciousBtn.dispatch('click')
    expect(settings.cardWidth).toBe(380)
    expect(settings.cardMaxHeight).toBe(320)

    const zoomFirstBtn = findByClass(container, 'om-seg-btn').find(el => textOf(el) === t('settings.wheelPresetZoom'))!
    zoomFirstBtn.dispatch('click')
    expect(settings.wheel.plain).toBe('zoom')
    expect(settings.wheel.ctrl).toBe('pan-y')

    const resetBtn = findByClass(container, 'om-wheel-reset')[0]!
    resetBtn.dispatch('click')
    expect(settings.wheel).toEqual(DEFAULT_WHEEL_BINDINGS)
  })

  it('omits locked: false and strips local viewports in compactSettingsForSave', () => {
    const settings = normalizeSettings({
      views: {
        'empty.md': { locked: false, viewport: { scale: 1, x: 0, y: 0 } },
        'lvl.md': { locked: false, level: 3 },
        'lock.md': { locked: true },
      },
    })
    const saved = compactSettingsForSave(settings, true)
    expect(saved['views']).toEqual({
      'lvl.md': { level: 3 },
      'lock.md': { locked: true },
    })
  })
})
