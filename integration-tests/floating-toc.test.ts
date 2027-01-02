import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App } from 'obsidian'
import { FloatingTocManager } from '../src/toc/FloatingTocManager'
import { FloatingTocWidget } from '../src/toc/FloatingTocWidget'
import { DEFAULT_FLOATING_TOC, type FloatingTocSettings } from '../src/toc/types'
import { DEFAULT_STYLE, StyleStore, defaultStyleData } from '../src/settings/StyleStore'
import { CursorFollow } from '../src/view/CursorFollow'
import { parse } from '../src/core/parser'
import { FakeElement, findByClass, textOf } from './fake-dom'
import { Component, MarkdownView, Menu, TFile, WorkspaceLeaf } from './obsidian-runtime'

function setupStubGlobals() {
  const winListeners = new Map<string, Set<() => void>>()
  vi.stubGlobal('ResizeObserver', class {
    constructor(private readonly cb: (entries: any[]) => void) {}
    observe(el: any) {
      this.cb([{ contentRect: { width: el.clientWidth ?? 800, height: el.clientHeight ?? 600 } }])
    }
    disconnect() {}
  })
  vi.stubGlobal('MutationObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('window', {
    setTimeout: (...args: any[]) => (globalThis.setTimeout as any)(...args),
    clearTimeout: (...args: any[]) => (globalThis.clearTimeout as any)(...args),
    requestAnimationFrame: (cb: () => void) => { cb(); return 1 },
    cancelAnimationFrame: () => {},
    addEventListener: (type: string, fn: () => void) => {
      const set = winListeners.get(type) ?? new Set()
      set.add(fn)
      winListeners.set(type, set)
    },
    removeEventListener: (type: string, fn: () => void) => {
      winListeners.get(type)?.delete(fn)
    },
    navigator: { clipboard: { writeText: vi.fn(async () => {}) } },
  })
  return {
    dispatchWindow: (type: string) => {
      for (const fn of [...(winListeners.get(type) ?? [])]) fn()
    },
  }
}

function makeMarkdownView(
  app: any,
  file: TFile,
  mode: 'source' | 'preview',
  scroller: FakeElement,
): MarkdownView {
  const leaf = new WorkspaceLeaf(app)
  const view = new MarkdownView(leaf)
  view.file = file
  view.getMode = () => mode
  if (mode === 'source') {
    view.editor = {
      cm: {
        scrollDOM: scroller,
        state: {
          doc: {
            lines: 20,
            line: (n: number) => ({ from: (n - 1) * 10 }),
            lineAt: (pos: number) => ({ number: Math.floor(pos / 10) + 1 }),
          },
          field: () => undefined,
        },
        lineBlockAtHeight: () => ({ from: 20 }),
        dispatch: vi.fn(),
      },
      getCursor: () => ({ line: 0, ch: 0 }),
      getValue: () => '',
    }
  } else {
    ;(view as any).previewMode = {
      containerEl: scroller,
      applyScroll: vi.fn(),
      getScroll: () => 0,
    }
    scroller.classList.add('markdown-preview-view')
    view.contentEl.appendChild(scroller)
  }
  leaf.view = view
  return view
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('FloatingTocWidget & TocStylePopover', () => {
  it('renders rich inline headings without body/drag elements, supports collapse/search/return/menu, and live-updates styles', () => {
    const { dispatchWindow } = setupStubGlobals()
    const file = new TFile('Notes/Guide.md')
    const scroller = new FakeElement('div')
    scroller.scrollTop = 180
    ;(scroller as any).scrollHeight = 1000
    scroller.clientHeight = 400
    const cache = {
      headings: [
        { heading: '[[Sub/Page|Readable]] ==🔴Alert== $x^2$', level: 1, position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 10, offset: 10 } } },
        { heading: 'Child Section', level: 2, position: { start: { line: 4, col: 0, offset: 40 }, end: { line: 4, col: 18, offset: 58 } } },
        { heading: 'Closing Note', level: 1, position: { start: { line: 9, col: 0, offset: 90 }, end: { line: 9, col: 14, offset: 104 } } },
      ],
    }

    const leaves: any[] = []
    const app = {
      metadataCache: { getFileCache: () => cache },
      workspace: { getLeavesOfType: () => leaves },
    } as unknown as App

    const view = makeMarkdownView(app, file, 'source', scroller)
    leaves.push(view.leaf)

    let settings: FloatingTocSettings = { ...DEFAULT_FLOATING_TOC }
    const updateSettings = vi.fn((patch: Partial<FloatingTocSettings>) => {
      settings = { ...settings, ...patch }
      widget.refreshSettings()
    })
    const openSidebarMindmap = vi.fn(async () => {})
    const focusHeadingInMindmap = vi.fn(async () => {})

    const widget = new FloatingTocWidget(view as any, {
      app,
      settings: () => settings,
      mindmapStyle: () => ({ ...DEFAULT_STYLE, scheme: 'blue' }),
      updateSettings,
      resetSettings: () => {
        settings = { ...DEFAULT_FLOATING_TOC }
        widget.refreshSettings()
      },
      openSidebarMindmap,
      focusHeadingInMindmap,
    })

    const root = widget.root as unknown as FakeElement
    // No body indicators, no "目录" header text, and zero stray aria-label/title attributes
    expect(findByClass(root, 'om-body-btn')).toHaveLength(0)
    expect(findByClass(root, 'om-toc-title')).toHaveLength(0)
    expect(root.attributes['aria-label']).toBeUndefined()

    const marks = findByClass(root, 'om-toc-mark')
    expect(marks.length).toBe(3)
    for (const mark of marks) {
      expect(mark.attributes['aria-label']).toBeUndefined()
      expect(mark.attributes['title']).toBeUndefined()
    }

    // Minimal 4-button header + hidden return button
    const actionBtns = findByClass(root, 'om-toc-action')
    expect(actionBtns).toHaveLength(5)
    for (const btn of actionBtns) expect(btn.attributes['title']).toBeUndefined()

    // Instant hover expand on rail mouseenter, calm 110ms breathing grace on panel mouseleave
    vi.useFakeTimers()
    const rail = findByClass(root, 'om-toc-rail')[0]!
    const panel = findByClass(root, 'om-toc-panel')[0]!
    expect(root.hasClass('is-expanded')).toBe(false)
    rail.dispatch('mouseenter')
    expect(root.hasClass('is-expanded')).toBe(true)
    panel.dispatch('mouseleave')
    vi.advanceTimersByTime(150)
    expect(root.hasClass('is-expanded')).toBe(false)
    vi.useRealTimers()

    // More (⋯) menu exposes scroll top/bottom, collapse all, open mindmap
    actionBtns[4]!.dispatch('click')
    expect(Menu.last?.items.map(i => i.title)).toEqual([
      '回到顶部',
      '跳到底部',
      '收起全部子目录',
      '在侧边栏打开导图',
    ])

    const labels = findByClass(root, 'om-toc-label')
    expect(labels).toHaveLength(3)
    expect(textOf(labels[0]!)).toContain('Readable')
    expect(textOf(labels[0]!)).toContain('Alert')
    expect(textOf(labels[0]!)).toContain('⟦x^2⟧')
    expect(findByClass(labels[0]!, 'om-highlight-red')).toHaveLength(1)

    // Depth slider prevents collapse while dragging, folds/unfolds live, and persists defaultExpandLevel
    const depthBar = findByClass(root, 'om-toc-depth-bar')[0]!
    const depthSlider = findByClass(root, 'om-toc-depth-slider')[0]!
    expect(depthBar.hasClass('is-hidden')).toBe(false)
    expect(depthSlider.attributes['aria-label']).toBeUndefined()
    vi.useFakeTimers()
    rail.dispatch('mouseenter')
    panel.dispatch('mouseenter')
    depthSlider.dispatch('pointerdown')
    panel.dispatch('mouseleave')
    depthSlider.value = '1'
    depthSlider.dispatch('input')
    vi.advanceTimersByTime(150)
    expect(root.hasClass('is-expanded')).toBe(true)
    expect(findByClass(root, 'om-toc-item')).toHaveLength(2)
    expect(settings.defaultExpandLevel).toBe(1)
    depthSlider.value = '2'
    depthSlider.dispatch('change')
    dispatchWindow('pointerup')
    expect(findByClass(root, 'om-toc-item')).toHaveLength(3)
    expect(settings.defaultExpandLevel).toBe(0)
    vi.useRealTimers()

    // In-TOC menu action keeps panel open after Menu.onHide(), outside click closes it
    vi.useFakeTimers()
    panel.dispatch('mouseenter')
    actionBtns[4]!.dispatch('click')
    panel.dispatch('mouseleave')
    const collapseAllItem = Menu.last!.items.find(i => i.title === '收起全部子目录')!
    collapseAllItem._click?.()
    Menu.last!.hide()
    vi.advanceTimersByTime(150)
    expect(root.hasClass('is-expanded')).toBe(true)
    expect(findByClass(root, 'om-toc-item')).toHaveLength(2)
    ;(view.contentEl as unknown as FakeElement).dispatch('pointerdown')
    expect(root.hasClass('is-expanded')).toBe(false)
    // Re-expand all via menu
    rail.dispatch('mouseenter')
    actionBtns[4]!.dispatch('click')
    Menu.last!.items.find(i => i.title === '展开全部子目录')!._click?.()
    Menu.last!.hide()
    expect(findByClass(root, 'om-toc-item')).toHaveLength(3)
    vi.useRealTimers()

    // Collapse parent hides child row (and chevron has no stray tooltip)
    const chevrons = findByClass(root, 'om-toc-chevron')
    expect(chevrons).toHaveLength(1)
    expect(chevrons[0]!.attributes['aria-label']).toBeUndefined()
    chevrons[0]!.dispatch('click')
    expect(findByClass(root, 'om-toc-item')).toHaveLength(2)

    // Search expands, supports ArrowDown/ArrowUp keyboard selection, and Enter jumps
    widget.openSearch()
    const input = findByClass(root, 'om-toc-search-input')[0]!
    expect(input.attributes['aria-label']).toBeUndefined()
    input.value = 'child'
    input.dispatch('input')
    const matchedRows = findByClass(root, 'om-toc-item').filter(r => r.hasClass('is-match'))
    expect(matchedRows).toHaveLength(1)
    expect(textOf(matchedRows[0]!)).toContain('Child Section')
    input.dispatch('keydown', { key: 'ArrowDown', isComposing: false })
    expect(matchedRows[0]!.hasClass('is-kb-selected')).toBe(true)
    input.dispatch('keydown', { key: 'Enter', isComposing: false })

    // Click heading / Enter reveals Return (↩) button
    const returnBtn = findByClass(root, 'om-toc-return')[0]!
    expect(returnBtn.hasClass('is-hidden')).toBe(false)
    returnBtn.dispatch('click')
    expect(returnBtn.hasClass('is-hidden')).toBe(true)

    // Right-click menu focuses heading in mindmap; in minimal mode also exposes appearance & return
    matchedRows[0]!.dispatch('contextmenu')
    expect(Menu.last?.items.map(i => i.title)).toContain('在导图中聚焦此分支')
    expect(Menu.last?.items.map(i => i.title)).not.toContain('目录外观设置')

    updateSettings({ minimalMode: true })
    expect(root.hasClass('is-minimal')).toBe(true)
    matchedRows[0]!.dispatch('click')
    matchedRows[0]!.dispatch('contextmenu')
    expect(Menu.last?.items.map(i => i.title)).toContain('目录外观设置')
    expect(Menu.last?.items.map(i => i.title)).toContain('返回跳前位置')
    updateSettings({ minimalMode: false })
    expect(root.hasClass('is-minimal')).toBe(false)

    // Live style popover updates 4 four-char presets & depth slider toggle immediately without stray tooltips
    widget.toggleStylePopover()
    const popover = findByClass(root, 'om-toc-popover')[0]!
    expect(popover).toBeDefined()
    expect(popover.attributes['aria-label']).toBeUndefined()
    const presetCards = findByClass(popover, 'om-toc-preset-card')
    expect(presetCards).toHaveLength(4)
    expect(presetCards.map(c => textOf(c))).toEqual(['纯净留白', '线性标尺', '书卷索引', '导图同色'])
    presetCards[1]!.dispatch('click')
    expect(widget.root.dataset['style']).toBe('rail')
    expect(updateSettings).toHaveBeenCalledWith({ style: 'rail' }, true)

    // Syncing MindmapStyle mirrors colorByLevel and custom RGB levelColors
    widget.syncMindmapStyle({
      ...DEFAULT_STYLE,
      scheme: 'green',
      colorByLevel: true,
      levelColors: ['#112233', '#445566'],
    })
    expect(root.hasClass('om-scheme-green')).toBe(true)
    expect(root.hasClass('om-toc-level-colors')).toBe(true)
    expect(root.styles['--om-toc-custom-level-1']).toBe('17, 34, 51')
    expect(root.styles['--om-toc-custom-level-2']).toBe('68, 85, 102')

    const sliderPill = findByClass(popover, 'om-toc-pop-pill')[0]!
    sliderPill.dispatch('click')
    expect(depthBar.hasClass('is-hidden')).toBe(true)

    // Narrow-pane / minHeadings auto-hide
    expect(root.hasClass('is-hidden')).toBe(false)
    updateSettings({ minHeadings: 5 })
    expect(root.hasClass('is-hidden')).toBe(true)
    updateSettings({ minHeadings: 2, hideBelowWidth: 1000 })
    expect(root.hasClass('is-hidden')).toBe(true)
    updateSettings({ hideBelowWidth: 460 })
    expect(root.hasClass('is-hidden')).toBe(false)

    // Click trigger & outside-click dismissal closes both popover and TOC panel
    updateSettings({ trigger: 'click' })
    rail.dispatch('click')
    expect(root.hasClass('is-expanded')).toBe(true)
    ;(view.contentEl as unknown as FakeElement).dispatch('pointerdown')
    expect(findByClass(root, 'om-toc-popover')).toHaveLength(0)
    expect(root.hasClass('is-expanded')).toBe(false)

    widget.destroy()
    expect(findByClass(view.contentEl as unknown as FakeElement, 'om-toc')).toHaveLength(0)
  })

  it('remembers defaultExpandLevel across documents and tightens flat heading lists', () => {
    setupStubGlobals()
    const file = new TFile('Notes/Shallow.md')
    const scroller = new FakeElement('div')
    const flatCache = {
      headings: [
        { heading: 'Alpha', level: 1, position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 7, offset: 7 } } },
        { heading: 'Beta', level: 1, position: { start: { line: 2, col: 0, offset: 15 }, end: { line: 2, col: 6, offset: 21 } } },
      ],
    }
    const app = {
      metadataCache: { getFileCache: () => flatCache },
      workspace: { getLeavesOfType: () => [] },
    } as unknown as App
    const view = makeMarkdownView(app, file, 'source', scroller)
    const settings: FloatingTocSettings = { ...DEFAULT_FLOATING_TOC, defaultExpandLevel: 4 }
    const widget = new FloatingTocWidget(view as any, {
      app,
      settings: () => settings,
      mindmapStyle: () => DEFAULT_STYLE,
      updateSettings: vi.fn(),
      resetSettings: vi.fn(),
      openSidebarMindmap: vi.fn(async () => {}),
      focusHeadingInMindmap: vi.fn(async () => {}),
    })
    const root = widget.root as unknown as FakeElement
    const list = findByClass(root, 'om-toc-list')[0]!
    expect(list.hasClass('is-flat')).toBe(true)
    // Clamps cleanly on shallower notes without mutating global preference
    expect(findByClass(root, 'om-toc-item')).toHaveLength(2)
    expect(settings.defaultExpandLevel).toBe(4)

    // Deep note automatically applies remembered defaultExpandLevel=1
    const deepFile = new TFile('Notes/Deep.md')
    const deepCache = {
      headings: [
        { heading: 'Root', level: 1, position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 6, offset: 6 } } },
        { heading: 'Sub', level: 2, position: { start: { line: 2, col: 0, offset: 12 }, end: { line: 2, col: 7, offset: 19 } } },
      ],
    }
    const deepApp = {
      metadataCache: { getFileCache: () => deepCache },
      workspace: { getLeavesOfType: () => [] },
    } as unknown as App
    const deepView = makeMarkdownView(deepApp, deepFile, 'source', new FakeElement('div'))
    const deepWidget = new FloatingTocWidget(deepView as any, {
      app: deepApp,
      settings: () => ({ ...DEFAULT_FLOATING_TOC, defaultExpandLevel: 1 }),
      mindmapStyle: () => DEFAULT_STYLE,
      updateSettings: vi.fn(),
      resetSettings: vi.fn(),
      openSidebarMindmap: vi.fn(async () => {}),
      focusHeadingInMindmap: vi.fn(async () => {}),
    })
    const deepRoot = deepWidget.root as unknown as FakeElement
    expect(findByClass(deepRoot, 'om-toc-list')[0]!.hasClass('is-flat')).toBe(false)
    expect(findByClass(deepRoot, 'om-toc-item')).toHaveLength(1)

    widget.destroy()
    deepWidget.destroy()
  })
})

describe('FloatingTocManager lifecycle & Reading Mode CursorFollow', () => {
  it('mounts and unmounts cleanly across enable/disable toggles', () => {
    setupStubGlobals()
    const file = new TFile('Note.md')
    const scroller = new FakeElement('div')
    const leaves: any[] = []
    const listeners = new Map<string, Array<(...args: any[]) => void>>()
    const app = {
      metadataCache: {
        getFileCache: () => ({
          headings: [
            { heading: 'One', level: 1, position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 5, offset: 5 } } },
            { heading: 'Two', level: 2, position: { start: { line: 3, col: 0, offset: 20 }, end: { line: 3, col: 5, offset: 25 } } },
          ],
        }),
        on: () => ({}),
      },
      workspace: {
        getLeavesOfType: () => leaves,
        getActiveViewOfType: () => leaves[0]?.view ?? null,
        on: (name: string, fn: (...args: any[]) => void) => {
          const list = listeners.get(name) ?? []
          list.push(fn)
          listeners.set(name, list)
          return {}
        },
      },
    } as unknown as App

    const view = makeMarkdownView(app, file, 'source', scroller)
    leaves.push(view.leaf)

    const host = {
      settings: { floatingToc: { ...DEFAULT_FLOATING_TOC } },
      styles: new StyleStore(defaultStyleData(), () => {}),
      saveSettings: vi.fn(async () => {}),
      openSidebarMindmapFor: vi.fn(async () => null),
      focusHeadingInMindmap: vi.fn(async () => {}),
    }

    const owner = new Component() as any
    const manager = new FloatingTocManager(app, host)
    manager.start(owner)
    expect(findByClass(view.contentEl as unknown as FakeElement, 'om-toc')).toHaveLength(1)

    manager.toggleEnabled()
    expect(host.settings.floatingToc.enabled).toBe(false)
    expect(findByClass(view.contentEl as unknown as FakeElement, 'om-toc')).toHaveLength(0)

    manager.toggleEnabled()
    expect(host.settings.floatingToc.enabled).toBe(true)
    expect(findByClass(view.contentEl as unknown as FakeElement, 'om-toc')).toHaveLength(1)

    owner.unload()
    expect(findByClass(view.contentEl as unknown as FakeElement, 'om-toc')).toHaveLength(0)
  })

  it('syncs mindmap selection on Reading Mode scroll via CursorFollow', () => {
    vi.useFakeTimers()
    setupStubGlobals()
    const file = new TFile('Read.md')
    const scroller = new FakeElement('div')
    scroller.scrollTop = 100
    ;(scroller as any).scrollHeight = 1200
    scroller.clientHeight = 500
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 500 }) as DOMRect

    const sec1 = new FakeElement('div')
    sec1.dataset['omSourcePath'] = file.path
    sec1.dataset['omLineStart'] = '0'
    sec1.dataset['omLineEnd'] = '3'
    const h1 = new FakeElement('h1')
    h1.closest = () => null
    h1.getBoundingClientRect = () => ({ top: -120 }) as DOMRect
    sec1.appendChild(h1)

    const sec2 = new FakeElement('div')
    sec2.dataset['omSourcePath'] = file.path
    sec2.dataset['omLineStart'] = '4'
    sec2.dataset['omLineEnd'] = '8'
    const h2 = new FakeElement('h2')
    h2.closest = () => null
    h2.getBoundingClientRect = () => ({ top: 40 }) as DOMRect
    sec2.appendChild(h2)

    scroller.appendChild(sec1)
    scroller.appendChild(sec2)
    // Extend FakeElement querySelectorAll for section selector used by activeViewportState
    const origQsa = scroller.querySelectorAll.bind(scroller)
    scroller.querySelectorAll = (selector: string) => {
      if (selector.startsWith('[data-om-line-start]')) return [sec1, sec2] as any
      if (selector === 'h1, h2, h3, h4, h5, h6') return [h1, h2] as any
      return origQsa(selector)
    }
    sec1.querySelectorAll = () => [h1] as any
    sec2.querySelectorAll = () => [h2] as any

    const leaves: any[] = []
    const app = {
      metadataCache: {
        getFileCache: () => ({
          headings: [
            { heading: 'Top', level: 1, position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 5, offset: 5 } } },
            { heading: 'Target', level: 2, position: { start: { line: 4, col: 0, offset: 20 }, end: { line: 4, col: 10, offset: 30 } } },
          ],
        }),
      },
      workspace: {
        getLeavesOfType: () => leaves,
        getActiveViewOfType: () => leaves[0]?.view ?? null,
        on: () => ({}),
      },
    } as unknown as App

    const view = makeMarkdownView(app, file, 'preview', scroller)
    leaves.push(view.leaf)

    const tree = parse('# Top\nBody\n\n\n## Target\nMore text', { listNodes: false, strictLineBreak: false })
    const onFollowNode = vi.fn()
    const owner = new Component()
    const doc = new FakeElement('div')

    new CursorFollow({
      app,
      owner: owner as any,
      doc: () => doc as unknown as Document,
      win: () => globalThis.window,
      enabled: () => true,
      canFollow: () => true,
      file: () => file as any,
      tree: () => tree,
      onFollowNode,
    })

    scroller.dispatch('scroll')
    vi.advanceTimersByTime(150)

    const targetNode = [...tree.byId.values()].find(n => n.text === 'Target')!
    expect(onFollowNode).toHaveBeenCalledWith(targetNode.id, false)
    owner.unload()
  })

  it('blooms panel at pointer with session-locked top and keeps rail DOM stable across long-note scrolling', () => {
    setupStubGlobals()
    const file = new TFile('Notes/Long.md')
    const scroller = new FakeElement('div')
    let activeLineBlock = 0
    const headings = Array.from({ length: 60 }, (_, i) => ({
      heading: `Section ${i + 1}`,
      level: i % 3 === 0 ? 1 : 2,
      position: {
        start: { line: i * 4, col: 0, offset: i * 40 },
        end: { line: i * 4, col: 12, offset: i * 40 + 12 },
      },
    }))
    const app = {
      metadataCache: { getFileCache: () => ({ headings }) },
      workspace: { getLeavesOfType: () => [] },
    } as unknown as App

    const view = makeMarkdownView(app, file, 'source', scroller)
    ;(view.editor as any).cm.state.doc.lines = 260
    ;(view.editor as any).cm.lineBlockAtHeight = () => ({ from: activeLineBlock })
    ;(view.editor as any).cm.state.doc.lineAt = (pos: number) => ({ number: pos + 1 })

    const widget = new FloatingTocWidget(view as any, {
      app,
      settings: () => ({ ...DEFAULT_FLOATING_TOC }),
      mindmapStyle: () => DEFAULT_STYLE,
      updateSettings: vi.fn(),
      resetSettings: vi.fn(),
      openSidebarMindmap: vi.fn(async () => {}),
      focusHeadingInMindmap: vi.fn(async () => {}),
    })

    const root = widget.root as unknown as FakeElement
    const rail = findByClass(root, 'om-toc-rail')[0]!
    const panel = findByClass(root, 'om-toc-panel')[0]!
    ;(root as any).getBoundingClientRect = () => ({ top: 12, height: 700 })
    ;(rail as any).getBoundingClientRect = () => ({ top: 280, height: 140 })

    // Hover at pointer clientY=360 -> blooms around pointer & locks panel top for session
    rail.dispatch('mouseenter', { clientY: 360 })
    const lockedTop = panel.styles['--om-toc-panel-top']
    expect(lockedTop).toBeDefined()
    expect(panel.styles['--om-toc-panel-max-h']).toBeDefined()
    expect(panel.styles['--om-toc-origin-y']).toBeDefined()

    const depthSlider = findByClass(root, 'om-toc-depth-slider')[0]!
    depthSlider.value = '1'
    depthSlider.dispatch('input')
    expect(panel.styles['--om-toc-panel-top']).toBe(lockedTop)

    // Scrolling through 60-heading note never destroys/recreates rail marks
    const initialMarks = findByClass(root, 'om-toc-mark')
    expect(initialMarks).toHaveLength(44)
    activeLineBlock = 100
    scroller.dispatch('scroll')
    const afterMarks = findByClass(root, 'om-toc-mark')
    expect(afterMarks).toHaveLength(44)
    for (let i = 0; i < initialMarks.length; i++) {
      expect(afterMarks[i]).toBe(initialMarks[i])
    }
    expect(afterMarks.filter(m => m.hasClass('is-active'))).toHaveLength(1)

    widget.destroy()
  })
})
