import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App } from 'obsidian'
import { activeViewportState } from '../src/doc/reveal'
import { DEFAULT_STYLE } from '../src/settings/StyleStore'
import { FloatingTocWidget } from '../src/toc/FloatingTocWidget'
import { DEFAULT_FLOATING_TOC } from '../src/toc/types'
import { Canvas } from '../src/view/Canvas'
import { MobileInsetTracker } from '../src/view/mobileInsets'
import { FakeElement, findByClass } from './fake-dom'
import { MarkdownView, Platform, TFile, WorkspaceLeaf } from './obsidian-runtime'

afterEach(() => {
  Platform.isMobile = false
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('MobileInsetTracker decoupled measureEl and targetEl', () => {
  it('observes measureEl only and never oscillates when targetEl changes height', () => {
    const observed: unknown[] = []
    let resizeCb: (() => void) | undefined
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { resizeCb = cb }
      observe(el: unknown) { observed.push(el) }
      disconnect() {}
    })
    const win = {
      innerWidth: 390,
      innerHeight: 844,
      visualViewport: { height: 844, offsetTop: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getComputedStyle: () => ({ display: 'flex', visibility: 'visible', opacity: '1', paddingTop: '0', paddingBottom: '0', paddingLeft: '0', paddingRight: '0', getPropertyValue: () => '' }),
      requestAnimationFrame: (cb: () => void) => { cb(); return 1 },
      cancelAnimationFrame: vi.fn(),
    }
    const navbar = new FakeElement('div')
    navbar.getBoundingClientRect = () => ({ top: 768, bottom: 824, height: 56, width: 320, left: 35 } as DOMRect)

    const measureEl = new FakeElement('div')
    measureEl.getBoundingClientRect = () => ({ top: 0, bottom: 844, height: 844, width: 390, left: 0 } as DOMRect)
    const targetEl = new FakeElement('div')
    targetEl.getBoundingClientRect = () => ({ top: 0, bottom: 768, height: 768, width: 390, left: 0 } as DOMRect)

    const doc = {
      defaultView: win,
      body: Object.assign(new FakeElement('body'), { classList: { contains: (c: string) => c === 'is-phone' } }),
      documentElement: new FakeElement('html'),
      activeElement: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      querySelectorAll: (sel: string) => (sel === '.mobile-navbar' ? [navbar] : []),
    }
    measureEl.ownerDocument = doc as any
    targetEl.ownerDocument = doc as any

    const onChange = vi.fn()
    const tracker = new MobileInsetTracker({
      measureEl: measureEl as unknown as HTMLElement,
      targetEl: targetEl as unknown as HTMLElement,
      isMobile: () => true,
      onChange,
    })

    expect(observed).toEqual([measureEl])
    expect(targetEl.styles['--om-bottom-inset']).toBe('76px')
    expect(onChange).toHaveBeenCalledTimes(1)

    // Shrinking targetEl (as CSS bottom inset does on .om-toc) never shifts the measured overlap
    targetEl.getBoundingClientRect = () => ({ top: 0, bottom: 700, height: 700, width: 390, left: 0 } as DOMRect)
    resizeCb?.()
    expect(targetEl.styles['--om-bottom-inset']).toBe('76px')
    expect(onChange).toHaveBeenCalledTimes(1)
    tracker.destroy()
  })
})

describe('FloatingTocWidget mobile anti-misfire & active probe alignment', () => {
  it('blocks rail swipe from expanding TOC, allows clean tap, and closes on outward swipe', () => {
    Platform.isMobile = true
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: (entries: any[]) => void) { cb([{ contentRect: { width: 390, height: 780 } }]) }
      observe() {}
      disconnect() {}
    })
    vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('window', {
      innerWidth: 390,
      innerHeight: 844,
      setTimeout, clearTimeout,
      requestAnimationFrame: (cb: () => void) => { cb(); return 1 },
      cancelAnimationFrame: () => {},
    })

    const file = new TFile('TouchToc.md')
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
    view.editor = { getCursor: () => ({ line: 0, ch: 0 }), getValue: () => '' }

    const widget = new FloatingTocWidget(view as any, {
      app,
      settings: () => ({ ...DEFAULT_FLOATING_TOC, position: 'right' }),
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

    // Swipe (>10px) across rail must NOT open TOC
    rail.dispatch('pointerdown', { pointerType: 'touch', clientX: 370, clientY: 300 } as any)
    rail.dispatch('pointermove', { pointerType: 'touch', clientX: 350, clientY: 340 } as any)
    mark.dispatch('click')
    expect(root.hasClass('is-expanded')).toBe(false)

    // Clean stationary tap (<=10px) DOES open TOC
    rail.dispatch('pointerdown', { pointerType: 'touch', clientX: 370, clientY: 300 } as any)
    rail.dispatch('pointermove', { pointerType: 'touch', clientX: 372, clientY: 303 } as any)
    mark.dispatch('click')
    expect(root.hasClass('is-expanded')).toBe(true)

    // Outward swipe toward right edge closes TOC
    panel.dispatch('pointerdown', { pointerType: 'touch', pointerId: 9, clientX: 220, clientY: 300 } as any)
    panel.dispatch('pointerup', { pointerType: 'touch', pointerId: 9, clientX: 300, clientY: 308 } as any)
    expect(root.hasClass('is-expanded')).toBe(false)
    widget.destroy()
  })

  it('keeps a mobile heading resting at 108px below scroller top marked as active', () => {
    Platform.isMobile = true
    const file = new TFile('Probe.md')
    const scroller = new FakeElement('div')
    scroller.scrollTop = 100
    ;(scroller as any).scrollHeight = 1200
    scroller.clientHeight = 600
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 600 }) as DOMRect
    scroller.classList.add('markdown-preview-view')

    const sec = new FakeElement('div')
    sec.dataset['omSourcePath'] = file.path
    sec.dataset['omLineStart'] = '12'
    sec.dataset['omLineEnd'] = '20'
    const h = new FakeElement('h2')
    h.closest = () => null
    h.getBoundingClientRect = () => ({ top: 108 }) as DOMRect
    sec.appendChild(h)
    scroller.appendChild(sec)
    const origQsa = scroller.querySelectorAll.bind(scroller)
    scroller.querySelectorAll = (sel: string) => (sel.startsWith('[data-om-line-start]') ? [sec] : origQsa(sel)) as any
    sec.querySelectorAll = () => [h] as any

    const view = new MarkdownView()
    view.file = file
    view.getMode = () => 'preview'
    ;(view as any).previewMode = { containerEl: scroller, getScroll: () => 0 }

    const cache = {
      headings: [
        { heading: 'Prev', level: 2, position: { start: { line: 2, col: 0, offset: 0 }, end: { line: 2, col: 4, offset: 4 } } },
        { heading: 'Target', level: 2, position: { start: { line: 12, col: 0, offset: 40 }, end: { line: 12, col: 6, offset: 46 } } },
      ],
    }
    expect(activeViewportState(view as any, file as any, cache as any)?.line).toBe(12)
  })
})

describe('Canvas mobile drawer swipe isolation & pan slop', () => {
  it('blocks inner swipes from bubbling to Obsidian drawers, allows 24px edge swipes, and uses 10px pan slop', () => {
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: (entries: any[]) => void) { cb([{ contentRect: { width: 390, height: 700 } }]) }
      observe() {}
      disconnect() {}
    })
    vi.stubGlobal('window', {
      innerWidth: 390,
      innerHeight: 844,
      devicePixelRatio: 1,
      setTimeout, clearTimeout,
      requestAnimationFrame: (cb: () => void) => { cb(); return 1 },
      cancelAnimationFrame: () => {},
    })

    const outer = new FakeElement('div')
    const outerStart = vi.fn()
    const outerMove = vi.fn()
    outer.addEventListener('touchstart', outerStart)
    outer.addEventListener('touchmove', outerMove)

    const canvas = new Canvas(outer as unknown as HTMLElement)
    const viewport = canvas.viewport as unknown as FakeElement
    canvas.restore({ scale: 1, x: 200, y: 200 }, [{ x: 0, y: 0, w: 800, h: 800 }])

    // Inner touch blocks propagation to outer drawer listeners
    viewport.dispatch('touchstart', { touches: [{ clientX: 180, clientY: 300 }] })
    viewport.dispatch('touchmove', { touches: [{ clientX: 240, clientY: 300 }] })
    expect(outerStart).not.toHaveBeenCalled()
    expect(outerMove).not.toHaveBeenCalled()
    viewport.dispatch('touchend', { touches: [] })

    // Edge touch (within 24px) bubbles cleanly for Obsidian drawer gestures
    viewport.dispatch('touchstart', { touches: [{ clientX: 10, clientY: 300 }] })
    viewport.dispatch('touchmove', { touches: [{ clientX: 60, clientY: 300 }] })
    expect(outerStart).toHaveBeenCalledTimes(1)
    expect(outerMove).toHaveBeenCalledTimes(1)

    // Small 6px touch jitter does NOT pan; 12px deliberate swipe DOES pan
    const before = canvas.snapshot()!
    viewport.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 200, clientY: 200 })
    viewport.dispatch('pointermove', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 206, clientY: 200 })
    expect(canvas.snapshot()).toEqual(before)
    viewport.dispatch('pointermove', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 215, clientY: 200 })
    expect(canvas.snapshot()!.x).toBeLessThan(before.x)
    viewport.dispatch('pointerup', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 215, clientY: 200 })

    canvas.destroy()
    expect([...viewport.listeners.values()].flat()).toEqual([])
  })
})
