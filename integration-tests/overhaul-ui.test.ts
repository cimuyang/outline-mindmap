import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App, TFile as ObsidianFile } from 'obsidian'
import { parse } from '../src/core/parser'
import { DocumentBridge } from '../src/doc/DocumentBridge'
import { FileHistory } from '../src/doc/FileHistory'
import { descendantCount } from '../src/layout'
import { BodyWorkspace } from '../src/view/BodyWorkspace'
import { Canvas } from '../src/view/Canvas'
import { CanvasSearch } from '../src/view/CanvasSearch'
import { showCanvasMenu } from '../src/view/ContextMenu'
import { FocusMode } from '../src/view/FocusMode'
import { t } from '../src/i18n'
import { NodeRenderer } from '../src/view/NodeRenderer'
import { MindmapSettingTab, normalizeSettings } from '../src/settings/SettingsTab'
import { DEFAULT_STYLE, StyleStore, defaultStyleData } from '../src/settings/StyleStore'
import { classifyStyleChange } from '../src/view/StyleBridge'
import { StyleInspector } from '../src/view/StyleInspector'
import { ZoomIndicator } from '../src/view/Toolbar'
import { FakeElement, findByClass, textOf } from './fake-dom'
import { Component, Menu, TFile } from './obsidian-runtime'

const OPTS = { listNodes: true, orderedListNodes: true, strictLineBreak: false }

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('BodyWorkspace docked close fix', () => {
  it('synchronously clears .om-body-pinned from host when closing a docked card', async () => {
    vi.stubGlobal('window', {
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      setTimeout,
      clearTimeout,
    })
    const owner = new Component()
    const hostEl = new FakeElement('div')
    const file = new TFile('note.md')
    const tree = parse('# Title\nBody text\n', OPTS)
    const node = tree.root.children[0]!
    const afterClose = vi.fn()

    const workspace = new BodyWorkspace({
      owner: owner as any,
      app: {
        loadLocalStorage: () => null,
        saveLocalStorage: () => {},
        vault: { adapter: { getResourcePath: () => 'test/overhaul' } },
      } as any,
      hostEl: hostEl as unknown as HTMLElement,
      bridge: () => ({ readText: async () => '# Title\nBody text\n', applyPlan: async () => {} }) as any,
      file: () => file as any,
      tree: () => tree,
      canEdit: () => true,
      defaultDocked: () => true,
      parseOptions: () => OPTS,
      onRefresh: () => {},
      onAfterClose: afterClose,
      onSelect: () => {},
    })

    await workspace.open(node, false, true)
    expect(workspace.activeCard?.pinned).toBe(true)
    expect(hostEl.hasClass('om-body-pinned')).toBe(true)
    expect(findByClass(hostEl, 'om-body-card')).toHaveLength(1)

    const closeBtn = findByClass(hostEl, 'om-body-action').find(
      el => el.getAttribute('aria-label') === '关闭',
    )
    expect(closeBtn).toBeDefined()
    await (closeBtn as unknown as { onclick: () => Promise<void> }).onclick()

    expect(workspace.activeCard).toBeNull()
    expect(hostEl.hasClass('om-body-pinned')).toBe(false)
    expect(findByClass(hostEl, 'om-body-card')).toHaveLength(0)
    expect(afterClose).toHaveBeenCalledTimes(1)
  })
})

describe('DocumentBridge CRLF self-echo hash normalization', () => {
  it('recognizes a CRLF vault echo as selfOriginated after writing via LF editor/plan', async () => {
    let text = '# A\r\nBody\r\n'
    const file = new TFile('win.md') as unknown as ObsidianFile
    const events = vi.fn()
    const leaves: unknown[] = []
    const app = {
      workspace: { getLeavesOfType: () => leaves },
      vault: {
        cachedRead: async () => text,
        process: vi.fn(async (_f: unknown, update: (t: string) => string) => {
          // Simulate Windows CRLF file normalization on write even if plan passed LF.
          text = update(text).replace(/\r?\n/g, '\r\n')
          return text
        }),
      },
    } as unknown as App

    const bridge = new DocumentBridge(app, events, new FileHistory<ObsidianFile>())
    bridge.setFile(file)
    await bridge.applyPlan(file, ['# A', 'Body', ''], [{ fromLine: 0, toLine: 1, lines: ['# B'] }], '\n')
    expect(text).toBe('# B\r\nBody\r\n')

    await (bridge as unknown as { emit: () => Promise<void> }).emit()
    expect(events).toHaveBeenCalledWith({
      file,
      text: '# B\r\nBody\r\n',
      selfOriginated: true,
    })
  })
})

describe('NodeRenderer Level-0 doc root, collapsed count badges, and pooled CSS-masked body buttons', () => {
  it('renders .is-doc-root, sets data-count on collapsed .om-toggle, and pools .om-body-btn with zero SVG children', () => {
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

    const tree = parse('# Parent\n## Child A\n## Child B\n', OPTS)
    tree.root.text = 'Doc Root'
    const parent = tree.root.children[0]!
    parent.collapsed = true

    const boxes = new Map([
      [tree.root.id, { x: 0, y: 0, w: 120, h: 36 }],
      [parent.id, { x: 180, y: 0, w: 100, h: 32 }],
    ])

    const layer = new FakeElement('div')
    const renderer = new NodeRenderer(layer as unknown as HTMLElement)
    renderer.render([tree.root, parent], boxes, new Set())

    expect(findByClass(layer, 'om-body-button')).toHaveLength(0)
    const bodyBtns = findByClass(layer, 'om-body-btn')
    expect(bodyBtns).toHaveLength(2)
    for (const btn of bodyBtns) expect(btn.children).toHaveLength(0)

    const nodes = findByClass(layer, 'om-node')
    expect(nodes).toHaveLength(2)
    expect(nodes[0]!.hasClass('is-doc-root')).toBe(true)
    expect(nodes[1]!.hasClass('is-doc-root')).toBe(false)

    const parentToggle = findByClass(nodes[1]!, 'om-toggle')[0]!
    expect(parentToggle.dataset['count']).toBe(String(descendantCount(parent)))

    // Expanding removes data-count cleanly on reuse.
    parent.collapsed = false
    const c1 = parent.children[0]!
    const c2 = parent.children[1]!
    boxes.set(c1.id, { x: 320, y: -20, w: 90, h: 28 })
    boxes.set(c2.id, { x: 320, y: 20, w: 90, h: 28 })
    renderer.render([tree.root, parent, c1, c2], boxes, new Set())
    expect(parentToggle.dataset['count']).toBeUndefined()
  })
})

describe('CanvasSearch & FocusMode', () => {
  it('searches collapsed branches, cycles hits, expands ancestors, and clears on close', () => {
    const tree = parse('# Branch\n## Target Node\n## Target Two\n', OPTS)
    const branch = tree.root.children[0]!
    branch.collapsed = true

    const host = new FakeElement('div')
    const changes: Array<{ count: number; focusId: string | null }> = []
    const onClose = vi.fn()
    const search = new CanvasSearch(host as unknown as HTMLElement, {
      tree: () => tree,
      onChange: (matches, focusId) => changes.push({ count: matches.size, focusId }),
      onClose,
    })

    search.open()
    const input = findByClass(host, 'om-canvas-search-input')[0]!
    input.value = 'target'
    input.dispatch('input')

    expect(branch.collapsed).toBe(false)
    expect(changes.at(-1)).toEqual({ count: 2, focusId: branch.children[0]!.id })

    // Enter advances to next match.
    ;(search.el as unknown as FakeElement).dispatch('keydown', { key: 'Enter', isComposing: false, shiftKey: false } as any)
    expect(changes.at(-1)?.focusId).toBe(branch.children[1]!.id)

    search.close()
    expect(search.active).toBe(false)
    expect(changes.at(-1)).toEqual({ count: 0, focusId: null })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('hoists subtree with breadcrumb trail and auto-exits when focused node disappears', () => {
    let tree = parse('# Root\n## Focused Branch\n### Leaf\n', OPTS)
    const focused = tree.root.children[0]!.children[0]!
    const host = new FakeElement('div')
    const onChange = vi.fn()
    const focus = new FocusMode(host as unknown as HTMLElement, {
      tree: () => tree,
      noteTitle: () => 'Spec Note',
      onChange,
    })

    expect(focus.enter(tree.root.id)).toBe(false)
    expect(focus.enter(focused.id)).toBe(true)
    expect(focus.active).toBe(true)
    expect(focus.el.hasClass('is-hidden')).toBe(false)
    expect(textOf(focus.el as unknown as FakeElement)).toContain('Spec Note')
    expect(textOf(focus.el as unknown as FakeElement)).toContain('Focused Branch')

    // Re-parse without the focused node causes sync() to exit gracefully.
    tree = parse('# Root\n', OPTS)
    focus.sync()
    expect(focus.active).toBe(false)
    expect(focus.el.hasClass('is-hidden')).toBe(true)
  })
})

describe('StyleInspector Instant-Apply Mode A, native SVGs & non-empty Export tab', () => {
  it('opens immediately, renders SVG icons, applies live, supports undo & close-retains-changes, and builds export panel', () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    const host = new FakeElement('div')
    const store = new StyleStore(defaultStyleData(), vi.fn())
    const inspector = new StyleInspector({
      host: host as unknown as HTMLElement,
      store,
      path: 'note.md',
      title: 'Note',
      exportSize: expand => ({ width: expand ? 1200 : 600, height: expand ? 800 : 400 }),
      exportImage: vi.fn(async () => {}),
    })

    // Zero eager setPreview on open & Appearance tab active immediately.
    expect(store.previewPath()).toBeUndefined()
    const segBtns = findByClass(host, 'om-seg-btn')
    expect(segBtns[0]!.hasClass('is-active')).toBe(true)

    // Native SVGs exist inside direction & branch visual cards.
    const svgIcons = findByClass(host, 'om-visual-icon')
    expect(svgIcons.length).toBe(6)
    for (const icon of svgIcons) expect(icon.children.length).toBe(1)

    // Clicking "分支向左" commits immediately (Mode A).
    const leftCard = findByClass(host, 'om-visual-card').find(el => textOf(el).includes('分支向左'))!
    ;(leftCard as unknown as { onclick: () => void }).onclick()
    expect(store.styleFor('note.md').direction).toBe('left')

    // Export tab builds cleanly with dimensions & export CTA button.
    const exportTabBtn = segBtns[1]!
    ;(exportTabBtn as unknown as { onclick: () => void }).onclick()
    expect(textOf(findByClass(host, 'om-export-estimate')[0]!)).toContain('1296 × 896')
    expect(findByClass(host, 'om-export-cta')).toHaveLength(1)

    // Switch back to Appearance, undo reverts session change cleanly.
    ;(segBtns[0] as unknown as { onclick: () => void }).onclick()
    const undoBtn = findByClass(host, 'om-btn-ghost').find(el => textOf(el).includes('撤销'))!
    ;(undoBtn as unknown as { onclick: () => void }).onclick()
    expect(store.styleFor('note.md').direction).toBe('right')

    // Re-apply left & close via cancel/close retains changes in Mode A.
    const leftAgain = findByClass(host, 'om-visual-card').find(el => textOf(el).includes('分支向左'))!
    ;(leftAgain as unknown as { onclick: () => void }).onclick()
    inspector.close()
    expect(store.styleFor('note.md').direction).toBe('left')
  })

  it('matches legacy 112.5/106.25 sizes to Standard preset and clicks Refined preset without loops', () => {
    const host = new FakeElement('div')
    const store = new StyleStore(defaultStyleData(), vi.fn())
    store.applyFile('note.md', { ...store.defaults(), sizeByHeading: true })
    new StyleInspector({ host: host as unknown as HTMLElement, store, path: 'note.md', title: 'Note' })

    const presets = findByClass(host, 'om-seg-btn').filter(b => ['精致', '标准', '演示'].includes(textOf(b)))
    expect(presets).toHaveLength(3)
    expect(presets[1]!.hasClass('is-active')).toBe(true)
    ;(presets[0] as unknown as { onclick: () => void }).onclick()
    expect(store.styleFor('note.md').headingSizes).toEqual([120, 110, 105, 100, 100, 100])
  })
  it('updates --om-sheet-height on grabber double-click and preserves appearancePanel.scrollTop across reset', () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    const host = new FakeElement('div')
    const store = new StyleStore(defaultStyleData(), vi.fn())
    const inspector = new StyleInspector({ host: host as unknown as HTMLElement, store, path: 'note.md', title: 'Note' })

    const grabber = findByClass(host, 'om-inspector-grabber')[0]!
    grabber.dispatch('dblclick')
    expect((inspector.el as unknown as FakeElement).styles['--om-sheet-height']).toBe('72%')
    grabber.dispatch('dblclick')
    expect((inspector.el as unknown as FakeElement).styles['--om-sheet-height']).toBe('44%')

    const panels = findByClass(host, 'om-inspector-panel')
    const appearancePanel = panels[0]!
    appearancePanel.scrollTop = 180
    const resetBtn = findByClass(host, 'om-btn-ghost').find(el => textOf(el).includes('重置'))!
    ;(resetBtn as unknown as { onclick: () => void }).onclick()
    expect(appearancePanel.scrollTop).toBe(180)
  })
})

describe('MindmapSettingTab in-place visibility without scroll reset', () => {
  it('dims inactive sub-settings in-place without hiding rows or emptying containerEl', () => {
    const settings = normalizeSettings(null)
    const reloadMindmaps = vi.fn()
    const refreshFloatingToc = vi.fn()
    const saveSettings = vi.fn(async () => {})
    const tab = new MindmapSettingTab({} as App, {} as any, {
      fileHistory: {} as any,
      settings,
      styles: new StyleStore(settings.styles, () => {}),
      preferences: {} as any,
      saveSettings,
      reloadMindmaps,
      refreshFloatingToc,
      openAsNote: async () => {},
      openSearchResult: async () => {},
    })
    tab.display()
    const container = tab.containerEl as unknown as FakeElement
    const emptySpy = vi.spyOn(container, 'empty')

    const rowFor = (title: string) =>
      container.children.find(
        (c): c is FakeElement => c instanceof FakeElement && c.dataset['name'] === title,
      )! as FakeElement & { _toggle?: (v?: boolean) => void }

    const subRows = findByClass(container, 'om-sub-setting')
    expect(subRows.length).toBe(3)
    expect(rowFor(t('settings.deepFormat')).hidden).toBe(false)
    expect(rowFor(t('settings.deepFormat')).hasClass('is-dimmed')).toBe(true)
    expect(rowFor(t('settings.bodyDefaultMode')).hidden).toBe(false)
    expect(rowFor(t('settings.bodyDefaultMode')).hasClass('is-dimmed')).toBe(true)
    expect(rowFor(t('settings.tocMinimal')).hidden).toBe(false)
    expect(rowFor(t('settings.tocMinimal')).hasClass('is-dimmed')).toBe(false)

    const defs = tab.getSettingDefinitions()
    expect(defs.map(g => g.heading)).toEqual([
      t('settings.structure'),
      t('settings.openMode'),
      t('settings.bodyGroup'),
      t('settings.tocGroup'),
      t('settings.interaction'),
    ])
    expect(defs[3]!.items).toHaveLength(2)

    rowFor(t('settings.tocEnabled'))._toggle?.(false)
    expect(refreshFloatingToc).toHaveBeenCalledTimes(1)
    expect(rowFor(t('settings.tocMinimal')).hasClass('is-dimmed')).toBe(true)
    rowFor(t('settings.tocEnabled'))._toggle?.(true)
    expect(refreshFloatingToc).toHaveBeenCalledTimes(2)
    expect(rowFor(t('settings.tocMinimal')).hasClass('is-dimmed')).toBe(false)

    rowFor(t('settings.tocMinimal'))._toggle?.(true)
    expect(settings.floatingToc.minimalMode).toBe(true)
    expect(refreshFloatingToc).toHaveBeenCalledTimes(3)

    rowFor(t('settings.listNodes'))._toggle?.(true)
    expect(rowFor(t('settings.deepFormat')).hasClass('is-dimmed')).toBe(true)
    rowFor(t('settings.orderedListNodes'))._toggle?.(true)
    expect(rowFor(t('settings.deepFormat')).hasClass('is-dimmed')).toBe(false)

    rowFor(t('settings.nodeBody'))._toggle?.(true)
    expect(rowFor(t('settings.bodyDefaultMode')).hasClass('is-dimmed')).toBe(false)

    rowFor(t('settings.strictLineBreak'))._toggle?.(true)
    expect(reloadMindmaps).toHaveBeenCalledTimes(4)
    expect(emptySpy).not.toHaveBeenCalled()
  })
})

describe('Body button pointer capture, Level-0 ContextMenu, ZoomIndicator & panToComfort', () => {
  it('does not steal pointer capture from .om-body-btn in Canvas capture-phase pointerdown', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    const host = new FakeElement('div')
    const canvas = new Canvas(host as unknown as HTMLElement)
    const bodyBtn = canvas.content.createEl('button', { cls: 'om-body-btn' })
    ;(bodyBtn as unknown as FakeElement).dispatch('pointerdown', { button: 0, pointerId: 7, pointerType: 'mouse', clientX: 10, clientY: 10 })
    expect((canvas.viewport as unknown as FakeElement).captures.size).toBe(0)
  })

  it('opens Level-0 Doc Root menu items instead of blank canvas menu on n0 right-click', () => {
    const tree = parse('# Heading\n', OPTS)
    tree.root.text = 'Doc Root'
    showCanvasMenu({ preventDefault: () => {} } as unknown as MouseEvent, tree.root.id, {
      tree: () => tree,
      selection: () => new Set([tree.root.id]),
      canEdit: () => true,
      forcedLock: () => false,
      locked: () => false,
      hasVisibleNote: () => false,
      nodeBodyEnabled: () => false,
      listNodesEnabled: () => true,
      orderedListNodesEnabled: () => true,
      headingLevel: () => 0,
      canMoveBranch: () => false,
      onNewHeading: () => {},
      onBeginRename: () => {},
      onBeginChild: () => {},
      onBeginSibling: () => {},
      onOpenBody: () => {},
      onMoveBranch: () => {},
      onFocusBranch: () => {},
      onToggleCollapse: () => {},
      onJumpToNote: () => {},
      onClipboard: () => {},
      onCopyTitle: () => {},
      onDeleteSelected: () => {},
      onFit: () => {},
      onExpandAll: () => {},
      onChooseLevel: () => {},
      onOpenStyle: () => {},
      onToggleLock: () => {},
      onOpenAsNote: () => {},
    })
    const titles = Menu.last!.items.map(i => i.title)
    expect(titles).toContain('仅复制笔记名')
    expect(titles).not.toContain('按层级展示')
  })

  it('panToComfort preserves zoom scale strictly and updates ZoomIndicator readout', () => {
    let resize!: (entries: any[]) => void
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: any) { resize = cb }
      observe() {} disconnect() {}
    })
    const win = {
      requestAnimationFrame: vi.fn((cb: any) => { cb(); return 1 }),
      cancelAnimationFrame: vi.fn(),
      setTimeout,
      clearTimeout,
      devicePixelRatio: 1,
    }
    vi.stubGlobal('window', win)

    const host = new FakeElement('div')
    const zoomHud = new ZoomIndicator(host as unknown as HTMLElement, {
      zoom: f => canvas.zoomBy(f),
      resetZoom: () => canvas.resetZoom(false),
      afterAction: () => {},
    })
    const canvas = new Canvas(host as unknown as HTMLElement, undefined, {
      onScaleChange: s => zoomHud.setScale(s),
    })
    resize([{ contentRect: { width: 1000, height: 600 } }])
    canvas.zoomAt(1.5, 500, 300)
    expect(textOf(findByClass(host, 'om-zoom-readout')[0]!)).toBe('150%')
    expect(canvas.getScale()).toBe(1.5)

    // Node outside central deadzone pans smoothly while strictly keeping 1.5 scale.
    const moved = canvas.panToComfort({ x: 2000, y: 1200, w: 120, h: 40 }, 0.4, 0.5)
    expect(moved).toBe(true)
    expect(canvas.getScale()).toBe(1.5)
    // Calling again immediately hits central deadzone -> no-op.
    expect(canvas.panToComfort({ x: 2000, y: 1200, w: 120, h: 40 }, 0.4, 0.5)).toBe(false)
  })

  it('classifies StyleBridge changes without false layout invalidation and defaults showZoomIndicator to true', () => {
    const base = { ...DEFAULT_STYLE, headingSizes: [...DEFAULT_STYLE.headingSizes] }
    const cloned = { ...DEFAULT_STYLE, headingSizes: [...DEFAULT_STYLE.headingSizes] }
    expect(classifyStyleChange(base, cloned)).toBe('none')
    expect(classifyStyleChange(base, { ...cloned, scheme: 'green', shape: 'pill', colorByLevel: true })).toBe('css')
    expect(classifyStyleChange(base, { ...cloned, branch: 'curve' })).toBe('branch')
    expect(classifyStyleChange(base, { ...cloned, direction: 'left' })).toBe('layout')
    expect(classifyStyleChange(base, { ...cloned, headingSizes: [140, 120, 105, 100, 100, 100] })).toBe('layout')
    expect(normalizeSettings(null).showZoomIndicator).toBe(true)
    expect(normalizeSettings({ showZoomIndicator: false }).showZoomIndicator).toBe(false)
  })
})
