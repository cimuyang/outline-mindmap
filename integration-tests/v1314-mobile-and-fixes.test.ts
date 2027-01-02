import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App } from 'obsidian'
import { applyHeadingFilter } from '../src/core/folding'
import { parse } from '../src/core/parser'
import { DocumentBridge } from '../src/doc/DocumentBridge'
import { FileHistory } from '../src/doc/FileHistory'
import { FloatingTocWidget } from '../src/toc/FloatingTocWidget'
import { DEFAULT_FLOATING_TOC, type FloatingTocSettings } from '../src/toc/types'
import { normalizeSettings } from '../src/settings/SettingsTab'
import { DEFAULT_STYLE, StyleStore } from '../src/settings/StyleStore'
import { ViewPreferences } from '../src/settings/ViewPreferences'
import { BodyCard } from '../src/view/BodyCard'
import { Canvas } from '../src/view/Canvas'
import { CanvasSearch } from '../src/view/CanvasSearch'
import { DragController } from '../src/view/DragController'
import { InlineEditor } from '../src/view/Editor'
import { isLightColor } from '../src/view/exportMap'
import { MindmapView } from '../src/view/MindmapView'
import { NodeRenderer } from '../src/view/NodeRenderer'
import { remapFocusId } from '../src/view/StyleBridge'
import { Toolbar } from '../src/view/Toolbar'
import { TouchActionBar } from '../src/view/TouchActionBar'
import { FakeElement, findByClass, textOf } from './fake-dom'
import { MarkdownView, Menu, Platform, TFile, WorkspaceLeaf } from './obsidian-runtime'

afterEach(() => {
  Platform.isMobile = false
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('TouchActionBar & touch InlineEditor', () => {
  it('adapts pills cleanly across editing, unlocked node, locked node, doc root, idle, and overlay states', () => {
    const host = new FakeElement('div')
    const hooks = {
      onEdit: vi.fn(),
      onAddChild: vi.fn(),
      onAddSibling: vi.fn(),
      onAddRoot: vi.fn(),
      onOpenBody: vi.fn(),
      onFocusBranch: vi.fn(),
      onMoreMenu: vi.fn(),
      onUnlock: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onCommitEdit: vi.fn(),
      onCancelEdit: vi.fn(),
    }
    const bar = new TouchActionBar(host as unknown as HTMLElement, hooks)
    const el = bar.el as unknown as FakeElement

    // Idle locked -> hidden
    bar.update({
      visible: true, editing: false, locked: true, forcedLock: false,
      hasFile: true, selectedDepth: null, nodeBodyEnabled: false, selectedHasBody: false, hiddenByOverlay: false,
    })
    expect(el.hasClass('is-hidden')).toBe(true)

    // Locked node -> Unlock button visible & interactive
    bar.update({
      visible: true, editing: false, locked: true, forcedLock: false,
      hasFile: true, selectedDepth: 1, nodeBodyEnabled: false, selectedHasBody: false, hiddenByOverlay: false,
    })
    expect(el.hasClass('is-hidden')).toBe(false)
    const unlockBtn = findByClass(el, 'om-touch-btn').find(b => textOf(b).includes('解锁'))!
    unlockBtn.dispatch('click')
    expect(hooks.onUnlock).toHaveBeenCalledTimes(1)

    // Unlocked normal node -> Edit, Child, Sibling, Focus/Body, More
    bar.update({
      visible: true, editing: false, locked: false, forcedLock: false,
      hasFile: true, selectedDepth: 2, nodeBodyEnabled: true, selectedHasBody: true, hiddenByOverlay: false,
    })
    const btns = findByClass(el, 'om-touch-btn').map(b => textOf(b))
    expect(btns).toEqual(['编辑', '子级', '同级', '正文', '更多'])

    // Editing mode -> Sibling, Child, Cancel, Done
    bar.update({
      visible: true, editing: true, locked: false, forcedLock: false,
      hasFile: true, selectedDepth: 2, nodeBodyEnabled: true, selectedHasBody: true, hiddenByOverlay: false,
    })
    expect(findByClass(el, 'om-touch-btn').map(b => textOf(b))).toEqual(['同级', '子级', '取消', '完成'])
    findByClass(el, 'om-touch-btn').at(-1)!.dispatch('click')
    expect(hooks.onCommitEdit).toHaveBeenCalledWith('none')

    // Hidden while overlay (inspector/docked body) is open
    bar.update({
      visible: true, editing: false, locked: false, forcedLock: false,
      hasFile: true, selectedDepth: 2, nodeBodyEnabled: true, selectedHasBody: true, hiddenByOverlay: true,
    })
    expect(el.hasClass('is-hidden')).toBe(true)
    bar.destroy()
  })

  it('sets enterkeyhint=done and commits Enter as none in touch mode', () => {
    const layer = new FakeElement('div')
    const onCommit = vi.fn()
    const editor = new InlineEditor(layer as unknown as HTMLElement, {
      onInput: vi.fn(),
      onCommit,
      onCancel: vi.fn(),
      isTouch: () => true,
    })
    const input = findByClass(layer, 'om-editor-input')[0]!
    ;(input as any).ownerDocument = {
      createRange: () => ({ selectNodeContents: vi.fn(), collapse: vi.fn() }),
      defaultView: { getSelection: () => ({ removeAllRanges: vi.fn(), addRange: vi.fn() }) },
    }
    editor.start({ x: 0, y: 0, w: 120, h: 36 }, 'Hello', 1)
    expect(input.getAttribute('enterkeyhint')).toBe('done')
    input.dispatch('keydown', { key: 'Enter', isComposing: false, shiftKey: false } as any)
    expect(onCommit).toHaveBeenCalledWith('Hello', 'none')
    editor.destroy()
  })
})

describe('Export, NodeRenderer pool & CanvasSearch fixes', () => {
  it('treats semi-transparent rgba color schemes as light on white paper export', () => {
    expect(isLightColor('rgba(74, 142, 240, 0.08)')).toBe(true)
    expect(isLightColor('rgba(0, 0, 0, 0)')).toBe(true)
    expect(isLightColor('rgb(30, 40, 50)')).toBe(false)
  })

  it('remaps focusRootId across reparsed trees by titleLine and depth', () => {
    const src = parse('# A\n## B\n### Target\n')
    const target = parse('# A\n## B\n### Target\n')
    const srcTarget = [...src.byId.values()].find(n => n.text === 'Target')!
    srcTarget.id = 'n99' // simulate reconciled ID
    src.byId.set('n99', srcTarget)
    expect(remapFocusId(src, target, 'n99')).toBe([...target.byId.values()].find(n => n.text === 'Target')!.id)
  })

  it('resets stale has-body class when NodeRenderer recycles pooled slots', () => {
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

    const tree = parse('# First\nBody line\n# Second\n')
    const [first, second] = tree.root.children
    const boxes = new Map([
      [first!.id, { x: 0, y: 0, w: 100, h: 32 }],
      [second!.id, { x: 0, y: 50, w: 100, h: 32 }],
    ])
    const layer = new FakeElement('div')
    const renderer = new NodeRenderer(layer as unknown as HTMLElement)
    renderer.setBodyIndicators(new Set([first!.id]))
    renderer.render([first!], boxes, new Set())
    expect(findByClass(layer, 'om-node')[0]!.hasClass('has-body')).toBe(true)

    // Render only second node (recycles first node's slot) without calling setBodyIndicators again
    renderer.render([second!], boxes, new Set())
    const activeEl = findByClass(layer, 'om-node').find(n => n.dataset['nodeId'] === second!.id)!
    expect(activeEl.hasClass('has-body')).toBe(false)
    renderer.destroy()
  })

  it('scopes CanvasSearch to focusRootId and reveals viewHidden matches under heading filter', () => {
    const tree = parse('# One\n## Target A\n# Two\n## Target B\n### Target Deep\n')
    const one = tree.root.children[0]!
    const two = tree.root.children[1]!
    const targetB = two.children[0]!
    const targetDeep = targetB.children[0]!
    applyHeadingFilter(tree, 1, new Set(), new Set())

    const host = new FakeElement('div')
    const revealed: string[] = []
    let latestIds: string[] = []
    const search = new CanvasSearch(host as unknown as HTMLElement, {
      tree: () => tree,
      focusRootId: () => two.id,
      onRevealNode: id => { revealed.push(id) },
      onChange: matches => { latestIds = [...matches.keys()] },
      onClose: vi.fn(),
    })

    search.open()
    const input = findByClass(host, 'om-canvas-search-input')[0]!
    input.value = 'target'
    input.dispatch('input')

    // Only Target B and Target Deep under focused branch Two match (Target A under One excluded)
    expect(latestIds).toEqual([targetB.id, targetDeep.id])
    expect(revealed).toContain(targetB.id)
    expect(one.children[0]!.id).not.toBe(latestIds[0])
    search.destroy()
  })
})

describe('FloatingTocWidget mobile & slider fixes', () => {
  it('stays visible on mobile below hideBelowWidth, expands on first tap without jumping, and bounds railSlider', () => {
    Platform.isMobile = true
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly cb: (entries: any[]) => void) {}
      observe() { this.cb([{ contentRect: { width: 360, height: 640 } }]) }
      disconnect() {}
    })
    vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('window', {
      setTimeout, clearTimeout,
      requestAnimationFrame: (cb: () => void) => { cb(); return 1 },
      cancelAnimationFrame: () => {},
    })

    const file = new TFile('Mobile.md')
    const scroller = new FakeElement('div')
    const headings = Array.from({ length: 20 }, (_, i) => ({
      heading: `H${i + 1}`,
      level: 1,
      position: { start: { line: i * 5, col: 0, offset: i * 20 }, end: { line: i * 5, col: 4, offset: i * 20 + 4 } },
    }))
    const app = {
      metadataCache: { getFileCache: () => ({ headings }) },
      workspace: { getLeavesOfType: () => [] },
    } as unknown as App
    const leaf = new WorkspaceLeaf(app)
    const view = new MarkdownView(leaf)
    view.file = file
    view.editor = {
      cm: {
        scrollDOM: scroller,
        state: {
          doc: { lines: 120, line: (n: number) => ({ from: n * 10 }), lineAt: () => ({ number: 100 }) },
          field: () => undefined,
        },
        lineBlockAtHeight: () => ({ from: 100 }),
        dispatch: vi.fn(),
      },
      getCursor: () => ({ line: 95, ch: 0 }),
      getValue: () => '',
    }

    let settings: FloatingTocSettings = { ...DEFAULT_FLOATING_TOC, style: 'rail' }
    const widget = new FloatingTocWidget(view as any, {
      app,
      settings: () => settings,
      mindmapStyle: () => DEFAULT_STYLE,
      updateSettings: patch => { settings = { ...settings, ...patch }; widget.refreshSettings() },
      resetSettings: vi.fn(),
      openSidebarMindmap: vi.fn(async () => {}),
      focusHeadingInMindmap: vi.fn(async () => {}),
    })

    const root = widget.root as unknown as FakeElement
    expect(root.hasClass('is-hidden')).toBe(false)
    expect(root.hasClass('is-mobile-compact')).toBe(true)

    // Tapping a rail mark on mobile expands first without jumping
    const firstMark = findByClass(root, 'om-toc-mark')[0]!
    firstMark.dispatch('click')
    expect(root.hasClass('is-expanded')).toBe(true)

    // Slider top + height never exceeds 100% at the last mark
    const slider = findByClass(root, 'om-toc-rail-slider')[0]!
    const topPct = parseFloat(slider.styles['--om-toc-slider-top']!)
    const heightPct = parseFloat(slider.styles['--om-toc-slider-height']!)
    expect(topPct + heightPct).toBeLessThanOrEqual(100.01)

    // Toggling showOnMobile hides it on mobile
    settings = { ...settings, showOnMobile: false }
    widget.refreshSettings()
    expect(root.hasClass('is-hidden')).toBe(true)

    widget.destroy()
  })

  it('re-expands reliably on repeated mobile taps despite synthetic hover events, guards backdrop clicks, and renders top minimalBar', () => {
    Platform.isMobile = true
    vi.useFakeTimers()
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly cb: (entries: any[]) => void) {}
      observe() { this.cb([{ contentRect: { width: 360, height: 640 } }]) }
      disconnect() {}
    })
    vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('window', {
      setTimeout: (...args: any[]) => (globalThis.setTimeout as any)(...args),
      clearTimeout: (...args: any[]) => (globalThis.clearTimeout as any)(...args),
      requestAnimationFrame: (cb: () => void) => { cb(); return 1 },
      cancelAnimationFrame: () => {},
    })

    const file = new TFile('MobileRepeat.md')
    const scroller = new FakeElement('div')
    const headings = [
      { heading: 'One', level: 1, position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 3, offset: 3 } } },
      { heading: 'Two', level: 1, position: { start: { line: 10, col: 0, offset: 40 }, end: { line: 10, col: 3, offset: 43 } } },
    ]
    const app = {
      metadataCache: { getFileCache: () => ({ headings }) },
      workspace: { getLeavesOfType: () => [] },
    } as unknown as App
    const leaf = new WorkspaceLeaf(app)
    const view = new MarkdownView(leaf)
    view.file = file
    view.editor = {
      cm: {
        scrollDOM: scroller,
        state: { doc: { lines: 20, line: (n: number) => ({ from: n * 10 }), lineAt: () => ({ number: 1 }) }, field: () => undefined },
        lineBlockAtHeight: () => ({ from: 10 }),
        dispatch: vi.fn(),
      },
      getCursor: () => ({ line: 0, ch: 0 }),
      getValue: () => '',
    }

    const settings: FloatingTocSettings = { ...DEFAULT_FLOATING_TOC, trigger: 'hover', minimalMode: true }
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
    const rail = findByClass(root, 'om-toc-rail')[0]!
    const panel = findByClass(root, 'om-toc-panel')[0]!
    const mark = findByClass(root, 'om-toc-mark')[0]!
    const backdrop = findByClass(root, 'om-toc-backdrop')[0]!

    // Top minimal bar exists with non-action buttons while header action button count stays 5
    expect(findByClass(panel, 'om-toc-minimal-bar')).toHaveLength(1)
    expect(findByClass(panel, 'om-toc-minimal-bar')[0]!.hasClass('is-hidden')).toBe(false)
    expect(findByClass(root, 'om-toc-action')).toHaveLength(5)

    // Tap #1: real mobile sequence (pointerdown(touch) -> synthetic mouseenter -> click on mark)
    root.dispatch('pointerdown', { pointerType: 'touch' } as any)
    rail.dispatch('mouseenter')
    mark.dispatch('click')
    expect(root.hasClass('is-expanded')).toBe(true)

    // Jump to heading -> auto-closes on mobile
    findByClass(root, 'om-toc-item')[1]!.dispatch('click')
    expect(root.hasClass('is-expanded')).toBe(false)

    // Tap #2: synthetic mouseleave + mouseenter + click -> MUST stay expanded after 200ms
    root.dispatch('pointerdown', { pointerType: 'touch' } as any)
    panel.dispatch('mouseleave')
    rail.dispatch('mouseenter')
    mark.dispatch('click')
    vi.advanceTimersByTime(200)
    expect(root.hasClass('is-expanded')).toBe(true)

    // Backdrop intercepts click cleanly to close without leaking to editor
    const backdropClick = backdrop.dispatch('click')
    expect(backdropClick.defaultPrevented).toBe(true)
    expect(root.hasClass('is-expanded')).toBe(false)

    widget.destroy()
  })
})

describe('Mobile iteration 2 controls, IME safety, focusForEdit, BodyCard sheet & DragController armed state', () => {
  it('TouchActionBar allows horizontal swipe when idle/selected, protects blur during editing, and exposes collapse toggle', () => {
    const host = new FakeElement('div')
    const onToggleCollapse = vi.fn()
    const bar = new TouchActionBar(host as unknown as HTMLElement, {
      onEdit: vi.fn(),
      onAddChild: vi.fn(),
      onAddSibling: vi.fn(),
      onAddRoot: vi.fn(),
      onOpenBody: vi.fn(),
      onFocusBranch: vi.fn(),
      onToggleCollapse,
      onMoreMenu: vi.fn(),
      onUnlock: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onCommitEdit: vi.fn(),
      onCancelEdit: vi.fn(),
    })
    const el = bar.el as unknown as FakeElement

    // Unlocked node with children -> shows 收起 button and does NOT preventDefault on pointerdown
    bar.update({
      visible: true, editing: false, locked: false, forcedLock: false,
      hasFile: true, selectedDepth: 1, nodeBodyEnabled: false, selectedHasBody: false,
      selectedHasChildren: true, selectedCollapsed: false, hiddenByOverlay: false,
    })
    expect(el.dispatch('pointerdown').defaultPrevented).toBe(false)
    const btns = findByClass(el, 'om-touch-btn').map(b => textOf(b))
    expect(btns).toEqual(['编辑', '子级', '同级', '聚焦', '收起', '更多'])
    findByClass(el, 'om-touch-btn').find(b => textOf(b) === '收起')!.dispatch('click')
    expect(onToggleCollapse).toHaveBeenCalledTimes(1)

    // Editing mode -> pointerdown calls preventDefault() so tapping Done never steals blur first
    bar.update({
      visible: true, editing: true, locked: false, forcedLock: false,
      hasFile: true, selectedDepth: 1, nodeBodyEnabled: false, selectedHasBody: false,
      selectedHasChildren: true, selectedCollapsed: false, hiddenByOverlay: false,
    })
    expect(el.dispatch('pointerdown').defaultPrevented).toBe(true)
    bar.destroy()
  })

  it('InlineEditor preserves composing IME textContent and caret without overwriting during composition', () => {
    const layer = new FakeElement('div')
    const onInput = vi.fn()
    const editor = new InlineEditor(layer as unknown as HTMLElement, {
      onInput,
      onCommit: vi.fn(),
      onCancel: vi.fn(),
      isTouch: () => true,
    })
    const input = findByClass(layer, 'om-editor-input')[0]!
    const selectNodeContents = vi.fn()
    const collapse = vi.fn()
    ;(input as any).ownerDocument = {
      createRange: () => ({ selectNodeContents, collapse }),
      defaultView: {
        getSelection: () => ({ removeAllRanges: vi.fn(), addRange: vi.fn() }),
        requestAnimationFrame: (cb: () => void) => { cb(); return 1 },
        cancelAnimationFrame: vi.fn(),
      },
    }
    editor.start({ x: 0, y: 0, w: 120, h: 36 }, '', 1)
    selectNodeContents.mockClear()
    collapse.mockClear()

    input.dispatch('compositionstart')
    // Raw IME buffer with spaces/newline-like chars stays untouched during composition
    let current = 'ni  hao'
    Object.defineProperty(input, 'textContent', {
      get: () => current,
      set: v => { current = v },
      configurable: true,
    })
    input.dispatch('input', { isComposing: true } as any)
    expect(current).toBe('ni  hao')
    expect(collapse).not.toHaveBeenCalled()
    expect(onInput).toHaveBeenCalledWith('ni hao')

    // Ending composition normalizes safely
    input.dispatch('compositionend')
    expect(current).toBe('ni hao')
    editor.destroy()
  })

  it('Canvas.focusForEdit zooms up a zoomed-out box and clears bottom virtual keyboard reserve', () => {
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly cb: (entries: any[]) => void) {}
      observe() { this.cb([{ contentRect: { width: 400, height: 800 } }]) }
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
    canvas.restore({ scale: 0.5, x: 200, y: 200 }, [{ x: 0, y: 0, w: 800, h: 800 }])
    expect(canvas.getScale()).toBe(0.5)

    const box = { x: 100, y: 600, w: 160, h: 40 }
    canvas.focusForEdit(box, 0.95, 320, 0.36)
    expect(canvas.getScale()).toBeCloseTo(0.95)
    // Screen bottom of edited box = y * scale + ty + h * scale must clear the 320px keyboard reserve (availH = 480)
    const snap = canvas.snapshot()!
    const ty = 400 - snap.y * snap.scale
    const boxScreenBottom = (box.y + box.h) * snap.scale + ty
    expect(boxScreenBottom).toBeLessThanOrEqual(800 - 320)
    canvas.destroy()
  })

  it('BodyCard adds mobile sheet grabber and omits floating undock action on mobile', () => {
    Platform.isMobile = true
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    const host = new FakeElement('div')
    const card = new BodyCard(
      host as unknown as HTMLElement,
      {} as App,
      'note.md',
      'Title',
      'Body content',
      true,
      {
        write: vi.fn(async () => {}),
        draft: vi.fn(),
        close: vi.fn(),
        reload: vi.fn(),
      },
      undefined,
      true,
    )
    expect(findByClass(card.el as unknown as FakeElement, 'om-body-grabber')).toHaveLength(1)
    const moreBtn = findByClass(card.el as unknown as FakeElement, 'om-body-action')[1]!
    ;(moreBtn as any).getBoundingClientRect = () => ({ right: 100, bottom: 40 })
    ;(moreBtn as any).onclick()
    expect(Menu.last?.items.map(i => i.title)).not.toContain('停靠在右侧')
    card.unload()
  })

  it('DragController applies is-touch-armed at 280ms lift and switches to is-touch-dragging after movement', () => {
    vi.useFakeTimers()
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly cb: (entries: any[]) => void) {}
      observe() { this.cb([{ contentRect: { width: 400, height: 600 } }]) }
      disconnect() {}
    })
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      setTimeout: (...args: any[]) => (globalThis.setTimeout as any)(...args),
      clearTimeout: (...args: any[]) => (globalThis.clearTimeout as any)(...args),
      requestAnimationFrame: (cb: () => void) => { cb(); return 1 },
      cancelAnimationFrame: () => {},
    })
    const host = new FakeElement('div')
    const canvas = new Canvas(host as unknown as HTMLElement)
    const viewport = canvas.viewport as unknown as FakeElement
    const tree = parse('# A\n# B')
    const nodes = tree.root.children
    const layer = (canvas.content as unknown as FakeElement).createDiv({ cls: 'om-nodes' })
    const nodeEl = layer.createDiv({ cls: 'om-node' })
    nodeEl.dataset['nodeId'] = nodes[0]!.id

    const drag = new DragController(layer as unknown as HTMLElement, {
      canvas,
      tree: () => tree,
      order: () => nodes.map(n => n.id),
      boxes: () => new Map(nodes.map((n, i) => [n.id, { x: 100, y: 100 + i * 80, w: 120, h: 40 }])),
      enabled: () => true,
      touchHoldMs: 280,
      onDrop: vi.fn(),
      onVisual: vi.fn(),
    })

    nodeEl.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 120, clientY: 120 } as any)
    vi.advanceTimersByTime(280)
    expect(drag.active).toBe(true)
    expect(viewport.hasClass('is-touch-armed')).toBe(true)
    expect(viewport.hasClass('is-touch-dragging')).toBe(false)

    nodeEl.dispatch('pointermove', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 140, clientY: 120 } as any)
    expect(viewport.hasClass('is-touch-armed')).toBe(false)
    expect(viewport.hasClass('is-touch-dragging')).toBe(true)

    drag.destroy()
    canvas.destroy()
  })
})

describe('v1.3.14 iteration 3 unlock fix, touch toolbar & shared bottom sheet grabber', () => {
  it('allows mobile unlocking even when a Reading-mode markdown view of the same note is open', () => {
    Platform.isMobile = true
    vi.stubGlobal('window', globalThis)

    const file = new TFile('mobile-note.md')
    const markdown = new MarkdownView()
    markdown.file = file
    markdown.getMode = () => 'preview'
    const leaves = [{ view: markdown, getViewState: () => ({ state: { file: file.path } }) }]
    const app = { workspace: { getLeavesOfType: () => leaves } } as unknown as App

    const preferences = new ViewPreferences({}, () => {})
    const settings = normalizeSettings(null)
    expect(settings.defaultLock).toBe('mobile')
    const host = {
      preferences,
      settings,
      fileHistory: new FileHistory(),
      styles: new StyleStore(settings.styles, () => {}),
    }

    const view = new MindmapView({ app } as any, host as any) as any
    view.ready = true
    view.file = file
    view.tree = parse('# A\n## B')
    view.toolbar = new Toolbar(new FakeElement('div') as unknown as HTMLElement, {
      fit: vi.fn(),
      expandAll: vi.fn(),
      openStyle: vi.fn(),
      afterAction: vi.fn(),
      toggleLock: () => view.toggleLock(),
    })
    view.editor = { active: false, stop: vi.fn() }
    view.drag = { active: false, cancel: vi.fn() }
    view.motion = { reset: vi.fn(), finish: vi.fn() }
    view.bridge = new DocumentBridge(app, vi.fn(), host.fileHistory as any, (f: any) => view.canWriteFile(f))
    view.bridge.setFile(file)
    preferences.subscribe(() => view.syncLock(true))

    view.syncLock(true)
    const lockBtn = findByClass(view.toolbar.el as unknown as FakeElement, 'om-tool').find(b => b.dataset['action'] === 'lock')!
    expect(view.locked).toBe(true)
    expect(view.forcedLock).toBe(false)
    expect(lockBtn.disabled).toBe(false)

    // Unlock on mobile succeeds despite Reading view
    lockBtn.dispatch('click')
    expect(view.locked).toBe(false)
    expect(view.canEdit()).toBe(true)
    expect(view.canWriteFile(file)).toBe(true)

    // Lock again
    lockBtn.dispatch('click')
    expect(view.locked).toBe(true)
    expect(view.canEdit()).toBe(false)
    view.toolbar.destroy()
  })

  it('Toolbar only calls preventDefault on non-touch pointerdown', () => {
    const host = new FakeElement('div')
    const toolbar = new Toolbar(host as unknown as HTMLElement, {
      fit: vi.fn(),
      expandAll: vi.fn(),
      openStyle: vi.fn(),
      afterAction: vi.fn(),
      toggleLock: vi.fn(),
    })
    const el = toolbar.el as unknown as FakeElement
    const touchEv = el.dispatch('pointerdown', { pointerType: 'touch' })
    const mouseEv = el.dispatch('pointerdown', { pointerType: 'mouse' })
    expect(touchEv.defaultPrevented).toBe(false)
    expect(mouseEv.defaultPrevented).toBe(true)
    toolbar.destroy()
  })

  it('shared bottom-sheet grabber on BodyCard toggles height on tap and closes when dragged below 24%', async () => {
    Platform.isMobile = true
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    const host = new FakeElement('div')
    ;(host as any).getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 600, width: 400, height: 600 })
    const close = vi.fn()

    const card = new BodyCard(
      host as unknown as HTMLElement,
      {} as App,
      'note.md',
      'Title',
      'Body content',
      true,
      {
        write: vi.fn(async () => {}),
        draft: vi.fn(),
        close,
        reload: vi.fn(),
      },
      undefined,
      true,
    )
    card.setPinned(true)
    const grabber = findByClass(card.el as unknown as FakeElement, 'om-body-grabber')[0]!

    // Tap grabber (0px move) -> toggles 46% -> 74% -> 46%
    grabber.dispatch('pointerdown', { pointerId: 1, button: 0, clientY: 320 } as any)
    grabber.dispatch('pointerup', { pointerId: 1, button: 0, clientY: 320, detail: 1 } as any)
    expect(host.styles['--om-panel-height']).toBe('74%')

    grabber.dispatch('pointerdown', { pointerId: 2, button: 0, clientY: 160 } as any)
    grabber.dispatch('pointerup', { pointerId: 2, button: 0, clientY: 160, detail: 1 } as any)
    expect(host.styles['--om-panel-height']).toBe('46%')

    // Drag down below 24% (clientY = 500 -> (600 - 500)/600 = 17%) -> calls close
    grabber.dispatch('pointerdown', { pointerId: 3, button: 0, clientY: 320 } as any)
    grabber.dispatch('pointermove', { pointerId: 3, button: 0, clientY: 500 } as any)
    grabber.dispatch('pointerup', { pointerId: 3, button: 0, clientY: 500, detail: 1 } as any)
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))

    card.unload()
  })
})
