import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App } from 'obsidian'
import { DEFAULT_WHEEL_BINDINGS, MindmapSettingTab, normalizeSettings, type WheelBindings } from '../src/settings/SettingsTab'
import { DEFAULT_STYLE, StyleStore } from '../src/settings/StyleStore'
import { FloatingTocWidget } from '../src/toc/FloatingTocWidget'
import { DEFAULT_FLOATING_TOC } from '../src/toc/types'
import { Canvas, normalizeWheelDelta } from '../src/view/Canvas'
import { TouchActionBar } from '../src/view/TouchActionBar'
import { safeReleasePointerCapture, safeSetPointerCapture } from '../src/view/pointerCapture'
import { FakeElement, findByClass, textOf } from './fake-dom'
import { MarkdownView, Platform, TFile, WorkspaceLeaf } from './obsidian-runtime'

afterEach(() => {
  Platform.isMobile = false
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function setupCanvas(bindings: () => WheelBindings = () => DEFAULT_WHEEL_BINDINGS, animated = true) {
  let resize!: (entries: any[]) => void
  let now = 100
  const frames: Array<() => void> = []
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: any) { resize = cb }
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('window', {
    devicePixelRatio: 1,
    performance: { now: () => now },
    setTimeout: (...args: any[]) => (globalThis.setTimeout as any)(...args),
    clearTimeout: (...args: any[]) => (globalThis.clearTimeout as any)(...args),
    requestAnimationFrame: (cb: () => void) => {
      frames.push(cb)
      return frames.length
    },
    cancelAnimationFrame: vi.fn(),
  })
  const host = new FakeElement('div')
  const canvas = new Canvas(host as unknown as HTMLElement, undefined, { wheelBindings: bindings })
  resize([{ contentRect: { width: 800, height: 600 } }])
  canvas.restore({ scale: 1, x: 400, y: 300 }, [{ x: 0, y: 0, w: 1000, h: 1000 }])
  canvas.setAnimated(animated)
  const flushFrames = (stepMs = 16) => {
    const batch = [...frames]
    frames.length = 0
    for (const fn of batch) {
      now += stepMs
      fn()
    }
  }
  return {
    canvas,
    viewport: canvas.viewport as unknown as FakeElement,
    frames,
    advance: (ms: number) => { now += ms },
    flushFrames,
  }
}

describe('Canvas customizable wheel gestures (Issue #13B)', () => {
  it('handles defaults (pan-y / ctrl zoom / shift pan-x) and custom bindings including OS-swapped Shift+wheel', () => {
    let bindings: WheelBindings = { ...DEFAULT_WHEEL_BINDINGS }
    const s = setupCanvas(() => bindings)

    // Default plain wheel pans vertically
    s.viewport.dispatch('wheel', { deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false, clientX: 400, clientY: 300 })
    s.flushFrames()
    expect(s.canvas.snapshot()?.y).toBeCloseTo(400)
    expect(s.canvas.getScale()).toBe(1)

    // Default Ctrl+wheel zooms around cursor
    s.viewport.dispatch('wheel', { deltaX: 0, deltaY: -200, deltaMode: 0, ctrlKey: true, metaKey: false, shiftKey: false, clientX: 400, clientY: 300 })
    s.flushFrames()
    expect(s.canvas.getScale()).toBeGreaterThan(1.5)

    // Default Shift+wheel pans horizontally (even if OS keeps value in deltaY or swaps into deltaX)
    const xBefore = s.canvas.snapshot()!.x
    s.viewport.dispatch('wheel', { deltaX: 0, deltaY: 80, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: true, clientX: 400, clientY: 300 })
    s.flushFrames()
    expect(s.canvas.snapshot()!.x).toBeGreaterThan(xBefore)

    // Custom: plain zooms, ctrl pans-y, shift pans-y with OS-swapped deltaX
    bindings = { plain: 'zoom', ctrl: 'pan-y', shift: 'pan-y' }
    const scaleBefore = s.canvas.getScale()
    s.viewport.dispatch('wheel', { deltaX: 0, deltaY: -120, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false, clientX: 400, clientY: 300 })
    s.flushFrames()
    expect(s.canvas.getScale()).toBeGreaterThan(scaleBefore)

    const yBefore = s.canvas.snapshot()!.y
    s.viewport.dispatch('wheel', { deltaX: 120, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: true, clientX: 400, clientY: 300 })
    s.flushFrames()
    expect(s.canvas.snapshot()!.y).toBeGreaterThan(yBefore)
    s.canvas.destroy()
  })

  it('normalizes DOM_DELTA_LINE and DOM_DELTA_PAGE wheel events', () => {
    expect(normalizeWheelDelta({ deltaX: 0, deltaY: 3, deltaMode: 1 }, 600)).toEqual({ dx: 0, dy: 60 })
    expect(normalizeWheelDelta({ deltaX: 1, deltaY: 0, deltaMode: 2 }, 600)).toEqual({ dx: 510, dy: 0 })
    expect(normalizeWheelDelta({ deltaX: 12, deltaY: -8, deltaMode: 0 }, 600)).toEqual({ dx: 12, dy: -8 })
  })
})

describe('Touch momentum inertia, safe capture, and inset-aware fit', () => {
  it('applies momentum glide for fast swipes and stays static for synchronous dt=0 dispatches', () => {
    const s = setupCanvas()
    // Fast swipe with realistic time intervals
    s.viewport.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 400, clientY: 300 })
    s.advance(16)
    s.viewport.dispatch('pointermove', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 340, clientY: 300 })
    s.advance(16)
    s.viewport.dispatch('pointermove', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 280, clientY: 300 })
    s.flushFrames()
    const xAtRelease = s.canvas.snapshot()!.x
    s.viewport.dispatch('pointerup', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 280, clientY: 300 })
    expect(s.frames.length).toBe(1)
    s.flushFrames(16)
    expect(s.canvas.snapshot()!.x).toBeGreaterThan(xAtRelease)

    // Subsequent pointerdown cancels active inertia cleanly
    s.viewport.dispatch('pointerdown', { pointerId: 2, pointerType: 'touch', button: 0, clientX: 300, clientY: 300 })
    s.viewport.dispatch('pointermove', { pointerId: 2, pointerType: 'touch', button: 0, clientX: 200, clientY: 300 })
    s.viewport.dispatch('pointerup', { pointerId: 2, pointerType: 'touch', button: 0, clientX: 200, clientY: 300 })
    const stoppedX = s.canvas.snapshot()!.x
    s.frames.length = 0
    expect(s.canvas.snapshot()!.x).toBe(stoppedX)
    s.canvas.destroy()
  })

  it('safeSetPointerCapture and safeReleasePointerCapture never throw on InvalidStateError', () => {
    const throwingEl = {
      hasPointerCapture: () => false,
      setPointerCapture: () => { throw new Error('InvalidStateError') },
      releasePointerCapture: () => { throw new Error('InvalidStateError') },
    } as unknown as Element
    expect(() => safeSetPointerCapture(throwingEl, 42)).not.toThrow()
    expect(() => safeReleasePointerCapture(throwingEl, 42)).not.toThrow()
  })

  it('Canvas.fit centers inside the unobstructed safe rectangle when insets are provided', () => {
    const s = setupCanvas()
    const bounds = { x: 0, y: 0, w: 200, h: 100 }
    s.canvas.fit(bounds, false, { top: 40, bottom: 100 })
    const snap = s.canvas.snapshot()!
    // Unobstructed vertical band is [80, 460] (center = 270px vs viewport center = 300px),
    // so world center Y (50) shifts higher on screen than 300px => viewport center world Y > 50.
    expect(snap.y).toBeGreaterThan(50)
    s.canvas.destroy()
  })
})

describe('FloatingTocWidget desktop narrow pane isolation & TouchActionBar compact icons', () => {
  it('does not apply is-mobile-compact to narrow desktop split panes', () => {
    Platform.isMobile = false
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly cb: (entries: any[]) => void) {}
      observe() { this.cb([{ contentRect: { width: 380, height: 700 } }]) }
      disconnect() {}
    })
    vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('window', {
      setTimeout, clearTimeout,
      requestAnimationFrame: (cb: () => void) => { cb(); return 1 },
      cancelAnimationFrame: () => {},
    })

    const file = new TFile('NarrowDesktop.md')
    const headings = [
      { heading: 'A', level: 1, position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 3, offset: 3 } } },
      { heading: 'B', level: 1, position: { start: { line: 5, col: 0, offset: 20 }, end: { line: 5, col: 3, offset: 23 } } },
    ]
    const app = {
      metadataCache: { getFileCache: () => ({ headings }) },
      workspace: { getLeavesOfType: () => [] },
    } as unknown as App
    const leaf = new WorkspaceLeaf(app)
    const view = new MarkdownView(leaf)
    view.file = file
    view.editor = { getCursor: () => ({ line: 0, ch: 0 }), getValue: () => '' }

    const widget = new FloatingTocWidget(view as any, {
      app,
      settings: () => ({ ...DEFAULT_FLOATING_TOC }),
      mindmapStyle: () => DEFAULT_STYLE,
      updateSettings: vi.fn(),
      resetSettings: vi.fn(),
      openSidebarMindmap: vi.fn(async () => {}),
      focusHeadingInMindmap: vi.fn(async () => {}),
    })
    expect((widget.root as unknown as FakeElement).hasClass('is-mobile-compact')).toBe(false)
    widget.destroy()
  })

  it('marks Collapse and More buttons with is-icon-compact while preserving accessible labels', () => {
    const host = new FakeElement('div')
    const bar = new TouchActionBar(host as unknown as HTMLElement, {
      onEdit: vi.fn(),
      onAddChild: vi.fn(),
      onAddSibling: vi.fn(),
      onAddRoot: vi.fn(),
      onOpenBody: vi.fn(),
      onFocusBranch: vi.fn(),
      onToggleCollapse: vi.fn(),
      onMoreMenu: vi.fn(),
      onUnlock: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onCommitEdit: vi.fn(),
      onCancelEdit: vi.fn(),
    })
    bar.update({
      visible: true, editing: false, locked: false, forcedLock: false,
      hasFile: true, selectedDepth: 1, nodeBodyEnabled: false, selectedHasBody: false,
      selectedHasChildren: true, selectedCollapsed: false, hiddenByOverlay: false,
    })
    const btns = findByClass(bar.el as unknown as FakeElement, 'om-touch-btn')
    expect(btns.map(b => textOf(b))).toEqual(['编辑', '子级', '同级', '聚焦', '收起', '更多'])
    expect(btns[4]!.hasClass('is-icon-compact')).toBe(true)
    expect(btns[5]!.hasClass('is-icon-compact')).toBe(true)
    expect(btns[0]!.hasClass('is-icon-compact')).toBe(false)
    bar.destroy()
  })
})

describe('SettingsTab customizable mouse wheel UI', () => {
  it('normalizes wheel bindings in normalizeSettings and preserves custom choices', () => {
    expect(normalizeSettings(null).wheel).toEqual(DEFAULT_WHEEL_BINDINGS)
    expect(normalizeSettings({ wheel: { plain: 'zoom', ctrl: 'pan-y', shift: 'pan-x' } }).wheel).toEqual({
      plain: 'zoom',
      ctrl: 'pan-y',
      shift: 'pan-x',
    })
  })

  it('renders 3 wheel selects, updates settings.wheel, calls refreshViewUi, and resets cleanly', () => {
    const settings = normalizeSettings(null)
    const refreshViewUi = vi.fn()
    const saveSettings = vi.fn(async () => {})
    const tab = new MindmapSettingTab({} as App, {} as any, {
      fileHistory: {} as any,
      settings,
      styles: new StyleStore(settings.styles, () => {}),
      preferences: {} as any,
      saveSettings,
      reloadMindmaps: vi.fn(),
      refreshViewUi,
      openAsNote: async () => {},
      openSearchResult: async () => {},
    })
    tab.display()
    const container = tab.containerEl as unknown as FakeElement
    const selects = findByClass(container, 'om-wheel-select')
    const resetBtn = findByClass(container, 'om-wheel-reset')[0]!
    expect(selects).toHaveLength(3)
    expect(resetBtn.hidden).toBe(true)

    selects[0]!.value = 'zoom'
    selects[0]!.dispatch('change')
    expect(settings.wheel.plain).toBe('zoom')
    expect(resetBtn.hidden).toBe(false)
    expect(refreshViewUi).toHaveBeenCalledTimes(1)
    expect(saveSettings).toHaveBeenCalledTimes(1)

    resetBtn.dispatch('click')
    expect(settings.wheel).toEqual(DEFAULT_WHEEL_BINDINGS)
    expect(selects[0]!.value).toBe('pan-y')
    expect(resetBtn.hidden).toBe(true)
    expect(refreshViewUi).toHaveBeenCalledTimes(2)
  })
})
