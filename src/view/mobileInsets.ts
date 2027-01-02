/**
 * Unified mobile safe-area, floating navbar, toolbar, and virtual-keyboard inset engine.
 * Works across iOS (web + native chrome), Android (gesture/3-button/adjustResize/floating),
 * tablets, and landscape orientations.
 */

export interface RectSlice {
  top: number
  bottom: number
  height: number
}

export interface MobileInsetInput {
  isMobile: boolean
  isPhone: boolean
  hasNativeChrome: boolean
  hostRect: RectSlice | null
  navbarRects: readonly RectSlice[]
  toolbarRects: readonly RectSlice[]
  headerRects: readonly RectSlice[]
  visualViewport: { height: number; offsetTop: number } | null
  windowInnerHeight: number
  baselineHeight: number
  baselineHostHeight?: number | undefined
  hasFocusedInput: boolean
  envTop: number
  envBottom: number
  envLeft: number
  envRight: number
  obsSafeBottom: number
  obsToolbarHeight: number
}

export interface MobileInsetSnapshot {
  top: number
  bottom: number
  left: number
  right: number
  keyboardOpen: boolean
  keyboardHeight: number
}

export const EMPTY_MOBILE_INSETS: MobileInsetSnapshot = {
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
  keyboardOpen: false,
  keyboardHeight: 0,
}

const MAX_BAR_HEIGHT = 160
const MAX_BOTTOM_OVERLAP = 140
const MAX_HEADER_HEIGHT = 140
const MAX_TOP_OVERLAP = 120
const KEYBOARD_MIN_PX = 60
const ANDROID_RESIZE_THRESHOLD_PX = 120

function clampPositive(value: number, max: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(max, Math.round(value))
}

/**
 * Pure computation of unobscured viewport insets relative to `hostRect`.
 */
export function computeMobileInsets(input: MobileInsetInput): MobileInsetSnapshot {
  if (!input.isMobile) return { ...EMPTY_MOBILE_INSETS }

  const vvBottom = input.visualViewport
    ? input.visualViewport.offsetTop + input.visualViewport.height
    : input.windowInnerHeight
  const vvShrink = input.visualViewport
    ? Math.max(0, Math.round(input.windowInnerHeight - vvBottom))
    : 0
  const androidWindowShrink =
    input.hasFocusedInput &&
    input.baselineHeight > 0 &&
    input.baselineHeight - input.windowInnerHeight > ANDROID_RESIZE_THRESHOLD_PX
  const hostHeightShrink =
    input.hasFocusedInput &&
    (input.baselineHostHeight ?? 0) > 0 &&
    input.hostRect !== null &&
    (input.baselineHostHeight ?? 0) - input.hostRect.height > ANDROID_RESIZE_THRESHOLD_PX

  const keyboardOpen = vvShrink > KEYBOARD_MIN_PX || androidWindowShrink || hostHeightShrink

  // Only count the portion of `hostRect` that ACTUALLY extends behind the visual viewport bottom.
  // When Obsidian/Android already shrinks `.view-content` to stop at the keyboard (`hostRect.bottom <= vvBottom`),
  // this yields 0 instead of double-counting the keyboard height!
  // When `hostRect` stays full-height (iOS WKWebView or mobile sidebar drawer), it yields the exact overlap.
  const rawHostKbOverlap = input.hostRect
    ? Math.max(0, Math.round(input.hostRect.bottom - vvBottom))
    : vvShrink
  const keyboardHeight = keyboardOpen && rawHostKbOverlap > 20 ? rawHostKbOverlap : 0

  const hostRect = input.hostRect
  const visibleBottom = hostRect
    ? Math.min(hostRect.bottom, vvBottom)
    : 0

  let toolbarOverlap = 0
  if (hostRect) {
    for (const bar of input.toolbarRects) {
      if (bar.height <= 0 || bar.height >= MAX_BAR_HEIGHT) continue
      if (bar.top < visibleBottom && bar.bottom > hostRect.top) {
        toolbarOverlap = Math.max(toolbarOverlap, clampPositive(visibleBottom - bar.top, MAX_BOTTOM_OVERLAP))
      }
    }
  }

  let navbarOverlap = 0
  if (hostRect && !keyboardOpen) {
    for (const bar of input.navbarRects) {
      if (bar.height <= 0 || bar.height >= MAX_BAR_HEIGHT) continue
      if (bar.top < hostRect.bottom && bar.bottom > hostRect.top) {
        navbarOverlap = Math.max(navbarOverlap, clampPositive(hostRect.bottom - bar.top, MAX_BOTTOM_OVERLAP))
      }
    }
  }

  let topOverlap = 0
  if (hostRect) {
    for (const hdr of input.headerRects) {
      if (hdr.height <= 0 || hdr.height >= MAX_HEADER_HEIGHT) continue
      if (hdr.bottom > hostRect.top && hdr.top < hostRect.top + 80) {
        topOverlap = Math.max(topOverlap, clampPositive(hdr.bottom - hostRect.top, MAX_TOP_OVERLAP))
      }
    }
  }

  const envBottom = Number.isFinite(input.envBottom) && input.envBottom > 0 ? input.envBottom : 0
  const envLeft = Number.isFinite(input.envLeft) && input.envLeft > 0 ? input.envLeft : 0
  const envRight = Number.isFinite(input.envRight) && input.envRight > 0 ? input.envRight : 0
  const obsSafeBottom = Number.isFinite(input.obsSafeBottom) && input.obsSafeBottom > 0 ? input.obsSafeBottom : 0
  const obsToolbarHeight = Number.isFinite(input.obsToolbarHeight) && input.obsToolbarHeight > 0 ? input.obsToolbarHeight : 0

  let bottom: number
  if (keyboardOpen) {
    // When keyboard is open, never double-count the hidden navbar or Home Indicator.
    bottom = keyboardHeight + toolbarOverlap
  } else {
    let base = Math.max(navbarOverlap, toolbarOverlap, obsSafeBottom, envBottom)
    // Obsidian 1.16+ native mobile chrome renders the floating navbar outside WebView DOM.
    if (
      input.isPhone &&
      input.hasNativeChrome &&
      navbarOverlap === 0 &&
      toolbarOverlap === 0 &&
      obsSafeBottom < envBottom + 44
    ) {
      const barH = obsToolbarHeight > 24 ? obsToolbarHeight + 12 : 64
      base = Math.max(base, envBottom + barH)
    }
    bottom = Math.round(base)
  }

  return {
    top: topOverlap,
    bottom,
    left: Math.round(envLeft),
    right: Math.round(envRight),
    keyboardOpen,
    keyboardHeight,
  }
}

function parsePx(raw: string | undefined | null): number {
  if (!raw) return 0
  const n = parseFloat(raw)
  return Number.isFinite(n) ? n : 0
}

function isEditableElement(el: Element | null | undefined): boolean {
  if (!el) return false
  const tag = (el.tagName || '').toLowerCase()
  if (tag === 'input' || tag === 'textarea') return true
  if ((el as HTMLElement).isContentEditable) return true
  const ce = el.getAttribute?.('contenteditable')
  return ce === '' || ce === 'true' || ce === 'plaintext-only'
}

export interface MobileInsetTrackerOptions {
  measureEl: HTMLElement
  targetEl?: HTMLElement | undefined
  isMobile: () => boolean
  onChange?: ((snapshot: MobileInsetSnapshot) => void) | undefined
}

/**
 * Live DOM observer that measures safe-area env() insets, floating mobile navbars,
 * keyboard toolbars, and Android adjustResize state from a stable outer `measureEl`,
 * and syncs CSS custom properties onto `targetEl` (`--om-bottom-inset`, `--om-top-inset`,
 * `--om-left-inset`, `--om-right-inset`, `--om-kb-offset`, and `.is-kb-open`).
 * Decoupling `measureEl` from `targetEl` prevents self-resizing ResizeObserver loops.
 */
export class MobileInsetTracker {
  private readonly measureEl: HTMLElement
  private readonly targetEl: HTMLElement
  private readonly isMobile: () => boolean
  private readonly onChange?: ((snapshot: MobileInsetSnapshot) => void) | undefined
  private snapshot: MobileInsetSnapshot = { ...EMPTY_MOBILE_INSETS }
  private appliedOnce = false
  private probe: HTMLElement | null = null
  private observer: ResizeObserver | null = null
  private frame: number | null = null
  private baselineHeight = 0
  private baselineHostHeight = 0
  private lastLandscape: boolean | null = null
  private destroyed = false
  private readonly cleanups: Array<() => void> = []

  constructor(opts: MobileInsetTrackerOptions) {
    this.measureEl = opts.measureEl
    this.targetEl = opts.targetEl ?? opts.measureEl
    this.isMobile = opts.isMobile
    this.onChange = opts.onChange
    this.mountProbe()
    this.bind()
    this.measureNow()
    this.refresh()
  }

  get current(): MobileInsetSnapshot {
    return this.snapshot
  }

  refresh(): void {
    if (this.destroyed) return
    const win = this.win()
    if (!win || typeof win.requestAnimationFrame !== 'function') {
      this.measureNow()
      return
    }
    if (this.frame !== null) return
    this.frame = win.requestAnimationFrame(() => {
      this.frame = null
      if (!this.destroyed) this.measureNow()
    })
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    const win = this.win()
    if (this.frame !== null && win && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(this.frame)
    }
    this.frame = null
    this.observer?.disconnect()
    this.observer = null
    for (const fn of this.cleanups) fn()
    this.cleanups.length = 0
    this.probe?.remove?.()
    this.probe = null
  }

  private win(): Window | null {
    return this.measureEl.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : null)
  }

  private mountProbe(): void {
    const body = this.measureEl.ownerDocument?.body
    if (!body || typeof body.createDiv !== 'function') return
    this.probe = body.createDiv({ cls: 'om-inset-probe', attr: { 'aria-hidden': 'true' } })
  }

  private bind(): void {
    const win = this.win()
    const doc = this.measureEl.ownerDocument
    const onEvent = (): void => this.refresh()

    const vv = win?.visualViewport
    if (vv && typeof vv.addEventListener === 'function') {
      vv.addEventListener('resize', onEvent)
      vv.addEventListener('scroll', onEvent)
      this.cleanups.push(() => {
        vv.removeEventListener('resize', onEvent)
        vv.removeEventListener('scroll', onEvent)
      })
    }

    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('resize', onEvent)
      win.addEventListener('orientationchange', onEvent)
      this.cleanups.push(() => {
        win.removeEventListener('resize', onEvent)
        win.removeEventListener('orientationchange', onEvent)
      })
    }

    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('focusin', onEvent)
      doc.addEventListener('focusout', onEvent)
      this.cleanups.push(() => {
        doc.removeEventListener('focusin', onEvent)
        doc.removeEventListener('focusout', onEvent)
      })
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(onEvent)
      this.observer.observe(this.measureEl)
    }
  }

  private collectVisibleRects(selector: string, scope: Document | Element | null, win: Window): RectSlice[] {
    if (!scope) return []
    const qsa = (scope as { querySelectorAll?: (sel: string) => ArrayLike<Element> }).querySelectorAll
    if (typeof qsa !== 'function') return []
    const getStyle = typeof win.getComputedStyle === 'function' ? win.getComputedStyle.bind(win) : null
    const out: RectSlice[] = []
    for (const el of Array.from(qsa.call(scope, selector))) {
      if (getStyle) {
        const cs = getStyle(el)
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.05) {
          continue
        }
      }
      const rect = el.getBoundingClientRect?.()
      if (!rect || rect.height <= 0 || rect.width <= 0) continue
      out.push({ top: rect.top, bottom: rect.bottom, height: rect.height })
    }
    return out
  }

  private measureNow(): void {
    const mobile = this.isMobile()
    const win = this.win()
    const doc = this.measureEl.ownerDocument
    const body = doc?.body
    const hasStyleFn = !!win && typeof win.getComputedStyle === 'function'

    if (!mobile || !win) {
      this.applySnapshot(EMPTY_MOBILE_INSETS)
      return
    }

    const innerW = win.innerWidth || 0
    const innerH = win.innerHeight || 0
    const landscape = innerW > innerH
    const hasFocusedInput = isEditableElement(doc?.activeElement)

    const rawHost = this.measureEl.getBoundingClientRect?.()
    const hostRect: RectSlice | null =
      rawHost && typeof rawHost.bottom === 'number' && typeof rawHost.height === 'number' && rawHost.height > 0
        ? { top: rawHost.top, bottom: rawHost.bottom, height: rawHost.height }
        : null

    if (this.lastLandscape !== landscape) {
      this.lastLandscape = landscape
      this.baselineHeight = innerH
      this.baselineHostHeight = hostRect?.height ?? 0
    } else {
      if (!hasFocusedInput && innerH > this.baselineHeight) {
        this.baselineHeight = innerH
      } else if (this.baselineHeight === 0) {
        this.baselineHeight = innerH
      }
      if (hostRect && !hasFocusedInput && hostRect.height > this.baselineHostHeight) {
        this.baselineHostHeight = hostRect.height
      } else if (hostRect && this.baselineHostHeight === 0) {
        this.baselineHostHeight = hostRect.height
      }
    }

    const isPhone = body?.classList?.contains?.('is-phone') ?? (Math.min(innerW, innerH) > 0 && Math.min(innerW, innerH) < 600)
    const hasNativeChrome = body?.classList?.contains?.('has-native-chrome') ?? false

    const navbarRects = this.collectVisibleRects('.mobile-navbar', doc ?? null, win)
    const toolbarRects = this.collectVisibleRects('.mobile-toolbar', doc ?? null, win)
    const leafContent = this.measureEl.closest?.('.workspace-leaf-content') ?? null
    const headerScope: Document | Element | null = hasNativeChrome ? (leafContent ?? doc ?? null) : leafContent
    const headerRects = this.collectVisibleRects('.view-header', headerScope, win)

    let envTop = 0
    let envBottom = 0
    let envLeft = 0
    let envRight = 0
    if (this.probe && hasStyleFn) {
      const pcs = win.getComputedStyle(this.probe)
      envTop = parsePx(pcs.paddingTop)
      envBottom = parsePx(pcs.paddingBottom)
      envLeft = parsePx(pcs.paddingLeft)
      envRight = parsePx(pcs.paddingRight)
    }

    let obsSafeBottom = 0
    let obsToolbarHeight = 0
    if (doc?.documentElement && hasStyleFn) {
      const rcs = win.getComputedStyle(doc.documentElement)
      obsSafeBottom = parsePx(rcs.getPropertyValue('--safe-area-inset-bottom'))
      obsToolbarHeight = Math.max(
        parsePx(rcs.getPropertyValue('--mobile-toolbar-height')),
        parsePx(rcs.getPropertyValue('--navbar-height')),
      )
    }

    const vv = win.visualViewport
    const snapshot = computeMobileInsets({
      isMobile: true,
      isPhone,
      hasNativeChrome,
      hostRect,
      navbarRects,
      toolbarRects,
      headerRects,
      visualViewport: vv ? { height: vv.height, offsetTop: vv.offsetTop } : null,
      windowInnerHeight: innerH,
      baselineHeight: this.baselineHeight,
      baselineHostHeight: this.baselineHostHeight,
      hasFocusedInput,
      envTop,
      envBottom,
      envLeft,
      envRight,
      obsSafeBottom,
      obsToolbarHeight,
    })
    this.applySnapshot(snapshot)
  }

  private applySnapshot(next: MobileInsetSnapshot): void {
    const prev = this.snapshot
    const changed =
      prev.top !== next.top ||
      prev.bottom !== next.bottom ||
      prev.left !== next.left ||
      prev.right !== next.right ||
      prev.keyboardOpen !== next.keyboardOpen ||
      prev.keyboardHeight !== next.keyboardHeight
    if (!changed && this.appliedOnce) return
    this.appliedOnce = true
    this.snapshot = next
    this.targetEl.setCssProps?.({
      '--om-top-inset': `${next.top}px`,
      '--om-bottom-inset': `${next.bottom}px`,
      '--om-left-inset': `${next.left}px`,
      '--om-right-inset': `${next.right}px`,
      '--om-kb-offset': `${next.keyboardHeight}px`,
    })
    this.targetEl.toggleClass?.('is-kb-open', next.keyboardOpen)
    if (changed) this.onChange?.(next)
  }
}
