/**
 * Viewport pan/zoom/fit controller with pop-out window frame clock support
 * and clean gesture-settled pixel snapping.
 */

import type { Box } from '../layout/types'
import {
  DEFAULT_WHEEL_BINDINGS,
  normalizeViewport,
  type ViewportState,
  type WheelBindings,
} from '../settings/ViewPreferences'
import { safeReleasePointerCapture, safeSetPointerCapture } from './pointerCapture'

interface CanvasHooks {
  onUserChange?(): void
  onGestureStart?(): void
  panNodes?(): boolean
  onScaleChange?(scale: number): void
  onTransform?(): void
  wheelBindings?(): WheelBindings
}

export interface FitOptions {
  minReadableScale?: number
  anchor?: 'center' | 'top-left' | 'top-right'
}

export interface CanvasInsets {
  top?: number
  bottom?: number
  left?: number
  right?: number
}

interface Point { x: number; y: number }
interface VelocitySample { x: number; y: number; t: number }

const MIN_SCALE = 0.15
const MAX_SCALE = 4
const FIT_PADDING = 40
const MAX_FIT_SCALE = 1
const FOLLOW_MARGIN = 40
const MOVE_MS = 220
const MOVE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'
const VELOCITY_WINDOW_MS = 90
const INERTIA_MIN_SPEED = 0.28
const INERTIA_STOP_SPEED = 0.04
const INERTIA_FRICTION = 0.92
const WHEEL_LINE_PX = 20
const TOUCH_PAN_SLOP = 10
const EDGE_SWIPE_GUARD = 24

export function normalizeWheelDelta(
  e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>,
  viewportHeight: number,
): { dx: number; dy: number } {
  const mode = e.deltaMode ?? 0
  const mult = mode === 1 ? WHEEL_LINE_PX : mode === 2 ? Math.max(120, viewportHeight * 0.85) : 1
  return { dx: (e.deltaX || 0) * mult, dy: (e.deltaY || 0) * mult }
}

export class Canvas {
  readonly viewport: HTMLElement
  readonly content: HTMLElement

  private tx = 0
  private ty = 0
  private scale = 1

  private panPointer: number | null = null
  private readonly touches = new Map<number, Point>()
  private touchGesture = false
  private pinchRect: DOMRect | null = null
  private suppressClickUntil = 0
  private lastX = 0
  private lastY = 0
  private startX = 0
  private startY = 0
  private width = 0
  private height = 0
  private hiddenCenter: ViewportState | undefined
  private readonly observer: ResizeObserver
  private frame: number | null = null
  private inertiaFrame: number | null = null
  private animated = false
  private transition = ''
  private settleTimer: number | undefined
  private wheelRect: DOMRect | null = null
  private readonly touchSamples: VelocitySample[] = []
  private willChangeActive = false
  private blockDrawerSwipe = false

  constructor(host: HTMLElement, private readonly onResize?: () => void, private readonly hooks: CanvasHooks = {}) {
    this.viewport = host.createDiv({ cls: 'om-viewport' })
    this.viewport.tabIndex = -1
    this.content = this.viewport.createDiv({ cls: 'om-content' })

    this.observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (!rect) return
      const changed = rect.width !== this.width || rect.height !== this.height
      const center = this.snapshot() ?? this.hiddenCenter
      this.width = rect.width
      this.height = rect.height
      if (changed && center && this.width > 0 && this.height > 0) {
        this.tx = this.width / 2 - center.x * this.scale
        this.ty = this.height / 2 - center.y * this.scale
        this.applyNow(false)
      }
      this.hiddenCenter = this.width > 0 && this.height > 0 ? undefined : center
      if (changed) this.onResize?.()
    })
    this.observer.observe(this.viewport)

    this.viewport.addEventListener('pointerdown', this.onPointerDown, true)
    this.viewport.addEventListener('pointermove', this.onPointerMove, true)
    this.viewport.addEventListener('pointerup', this.onPointerUp, true)
    this.viewport.addEventListener('pointercancel', this.onPointerUp, true)
    this.viewport.addEventListener('lostpointercapture', this.onLostCapture)
    this.viewport.addEventListener('click', this.onClick, true)
    this.viewport.addEventListener('dblclick', this.onClick, true)
    this.viewport.addEventListener('wheel', this.onWheel, { passive: false })
    this.viewport.addEventListener('touchstart', this.onTouchStart, { passive: true })
    this.viewport.addEventListener('touchmove', this.onTouchMove, { passive: true })
    this.viewport.addEventListener('touchend', this.onTouchEnd, { passive: true })
    this.viewport.addEventListener('touchcancel', this.onTouchEnd, { passive: true })
  }

  private win(): Window {
    return this.viewport.ownerDocument?.defaultView ?? window
  }

  private now(): number {
    const perf = this.win().performance
    return perf && typeof perf.now === 'function' ? perf.now() : Date.now()
  }

  private setWillChange(on: boolean): void {
    if (this.willChangeActive === on) return
    this.willChangeActive = on
    this.content.setCssStyles({ willChange: on ? 'transform' : '' })
  }

  private stopInertia(): void {
    if (this.inertiaFrame !== null) {
      this.win().cancelAnimationFrame(this.inertiaFrame)
      this.inertiaFrame = null
    }
  }

  destroy(): void {
    const win = this.win()
    if (this.settleTimer !== undefined) win.clearTimeout(this.settleTimer)
    this.settleTimer = undefined
    this.stopInertia()
    this.wheelRect = null
    this.touchSamples.length = 0
    this.observer.disconnect()
    this.cancelGesture()
    this.viewport.removeEventListener('pointerdown', this.onPointerDown, true)
    this.viewport.removeEventListener('pointermove', this.onPointerMove, true)
    this.viewport.removeEventListener('pointerup', this.onPointerUp, true)
    this.viewport.removeEventListener('pointercancel', this.onPointerUp, true)
    this.viewport.removeEventListener('lostpointercapture', this.onLostCapture)
    this.viewport.removeEventListener('click', this.onClick, true)
    this.viewport.removeEventListener('dblclick', this.onClick, true)
    this.viewport.removeEventListener('wheel', this.onWheel)
    this.viewport.removeEventListener('touchstart', this.onTouchStart)
    this.viewport.removeEventListener('touchmove', this.onTouchMove)
    this.viewport.removeEventListener('touchend', this.onTouchEnd)
    this.viewport.removeEventListener('touchcancel', this.onTouchEnd)
    if (this.frame !== null) win.cancelAnimationFrame(this.frame)
    this.frame = null
    this.setWillChange(false)
  }

  setAnimated(on: boolean): void {
    this.animated = on
    if (!on) {
      this.stopInertia()
      if (this.transition) {
        this.transition = ''
        this.content.setCssStyles({ transition: '' })
      }
    }
  }

  resetHiddenCenter(): void {
    this.hiddenCenter = undefined
  }

  getSize(): { width: number; height: number } {
    return { width: this.width, height: this.height }
  }

  hasUsableSize(): boolean {
    return this.width >= 60 && this.height >= 60
  }

  fit(bounds: Box, animate = false, insets?: CanvasInsets, options?: FitOptions): boolean {
    if (bounds.w <= 0 || bounds.h <= 0 || this.width <= 0 || this.height <= 0) return false
    this.stopInertia()
    const padTop = FIT_PADDING + Math.max(0, insets?.top ?? 0)
    const padBottom = FIT_PADDING + Math.max(0, insets?.bottom ?? 0)
    const padLeft = FIT_PADDING + Math.max(0, insets?.left ?? 0)
    const padRight = FIT_PADDING + Math.max(0, insets?.right ?? 0)
    const availW = Math.max(80, this.width - padLeft - padRight)
    const availH = Math.max(80, this.height - padTop - padBottom)
    const rawFit = clamp(
      Math.min(availW / bounds.w, availH / bounds.h, MAX_FIT_SCALE),
      MIN_SCALE,
      MAX_SCALE,
    )
    const useReadable = options?.minReadableScale !== undefined && rawFit < options.minReadableScale
    const s = useReadable
      ? clamp(Math.min(MAX_FIT_SCALE, options.minReadableScale!), MIN_SCALE, MAX_SCALE)
      : rawFit
    this.scale = s
    if (useReadable && bounds.w * s > availW) {
      this.tx = options.anchor === 'top-right'
        ? padLeft + availW - (bounds.x + bounds.w) * s
        : padLeft - bounds.x * s
    } else {
      this.tx = padLeft + centerTranslate(bounds.x * s, bounds.w * s, availW)
    }
    if (useReadable && bounds.h * s > availH) {
      this.ty = padTop - bounds.y * s
    } else {
      this.ty = padTop + centerTranslate(bounds.y * s, bounds.h * s, availH)
    }
    this.applyNow(animate)
    this.hooks.onScaleChange?.(this.scale)
    return true
  }

  isFittedTo(bounds: Box, insets?: CanvasInsets): boolean {
    if (bounds.w <= 0 || bounds.h <= 0 || this.width <= 0 || this.height <= 0) return false
    const padTop = FIT_PADDING + Math.max(0, insets?.top ?? 0)
    const padBottom = FIT_PADDING + Math.max(0, insets?.bottom ?? 0)
    const padLeft = FIT_PADDING + Math.max(0, insets?.left ?? 0)
    const padRight = FIT_PADDING + Math.max(0, insets?.right ?? 0)
    const availW = Math.max(80, this.width - padLeft - padRight)
    const availH = Math.max(80, this.height - padTop - padBottom)
    const targetScale = clamp(Math.min(availW / bounds.w, availH / bounds.h, MAX_FIT_SCALE), MIN_SCALE, MAX_SCALE)
    const targetTx = padLeft + centerTranslate(bounds.x * targetScale, bounds.w * targetScale, availW)
    const targetTy = padTop + centerTranslate(bounds.y * targetScale, bounds.h * targetScale, availH)
    return Math.abs(this.scale - targetScale) < 0.02 &&
      Math.abs(this.tx - targetTx) < 8 &&
      Math.abs(this.ty - targetTy) < 8
  }

  centerOn(box: Box, animate = false, minScale = MIN_SCALE): boolean {
    if (this.width <= 0 || this.height <= 0) return false
    this.stopInertia()
    const next = clamp(Math.max(this.scale, minScale), MIN_SCALE, MAX_SCALE)
    const changed = next !== this.scale
    this.scale = next
    this.tx = centerTranslate(box.x * this.scale, box.w * this.scale, this.width)
    this.ty = centerTranslate(box.y * this.scale, box.h * this.scale, this.height)
    this.applyNow(animate)
    if (changed) this.hooks.onScaleChange?.(this.scale)
    return true
  }

  /**
   * Brings `box` into comfortable editing scale and upper-viewport position above any soft keyboard.
   */
  focusForEdit(box: Box, minScale = 0.95, bottomReserve = 0, yRatio = 0.38, topReserve = 64): boolean {
    if (this.width <= 0 || this.height <= 0) return false
    this.stopInertia()
    const next = clamp(Math.max(this.scale, minScale), MIN_SCALE, MAX_SCALE)
    const changed = next !== this.scale
    this.scale = next
    const scaledW = box.w * this.scale
    const scaledH = box.h * this.scale
    this.tx = scaledW <= this.width - 32
      ? centerTranslate(box.x * this.scale, scaledW, this.width)
      : 16 - box.x * this.scale
    const minTop = Math.max(56, topReserve)
    const availH = Math.max(minTop + scaledH + 16, this.height - Math.max(0, bottomReserve))
    const idealTop = minTop + (availH - minTop) * yRatio - scaledH / 2
    const maxTop = Math.max(minTop, availH - scaledH - 16)
    const top = Math.max(minTop, Math.min(maxTop, idealTop))
    this.ty = top - box.y * this.scale
    this.applyNow(true)
    if (changed) this.hooks.onScaleChange?.(this.scale)
    return true
  }

  /**
   * Smoothly pans `box` to the visual sweet spot while strictly preserving current zoom scale.
   * When `bounds` is provided, soft-clamps to tree bounds so overflow views never leave empty deserts.
   */
  panToComfort(
    box: Box,
    xRatio = 0.5,
    yRatio = 0.5,
    deadzone = 0.24,
    bounds?: Box,
    insets?: CanvasInsets,
  ): boolean {
    if (this.width <= 0 || this.height <= 0) return false
    this.stopInertia()
    const cx = (box.x + box.w / 2) * this.scale + this.tx
    const cy = (box.y + box.h / 2) * this.scale + this.ty
    if (!bounds) {
      if (
        Math.abs(cx / this.width - xRatio) <= deadzone &&
        Math.abs(cy / this.height - yRatio) <= deadzone
      ) {
        return false
      }
      this.tx = this.width * xRatio - (box.x + box.w / 2) * this.scale
      this.ty = this.height * yRatio - (box.y + box.h / 2) * this.scale
      this.applyNow(true)
      return true
    }

    const padL = 24 + Math.max(0, insets?.left ?? 0)
    const padR = 24 + Math.max(0, insets?.right ?? 0)
    const padT = 48 + Math.max(0, insets?.top ?? 0)
    const padB = 24 + Math.max(0, insets?.bottom ?? 0)
    const bx1 = box.x * this.scale + this.tx
    const bx2 = (box.x + box.w) * this.scale + this.tx
    const by1 = box.y * this.scale + this.ty
    const by2 = (box.y + box.h) * this.scale + this.ty
    const fullyInside = bx1 >= padL && bx2 <= this.width - padR && by1 >= padT && by2 <= this.height - padB
    if (
      fullyInside &&
      Math.abs(cx / this.width - xRatio) <= deadzone &&
      Math.abs(cy / this.height - yRatio) <= deadzone
    ) {
      return false
    }

    let tx = this.width * xRatio - (box.x + box.w / 2) * this.scale
    let ty = this.height * yRatio - (box.y + box.h / 2) * this.scale
    const availW = Math.max(40, this.width - padL - padR)
    const availH = Math.max(40, this.height - padT - padB)
    const bw = bounds.w * this.scale
    const bh = bounds.h * this.scale
    if (bw > availW) {
      tx = clamp(tx, padL + availW - (bounds.x + bounds.w) * this.scale, padL - bounds.x * this.scale)
    } else {
      tx = padL + centerTranslate(bounds.x * this.scale, bw, availW)
    }
    if (bh > availH) {
      ty = clamp(ty, padT + availH - (bounds.y + bounds.h) * this.scale, padT - bounds.y * this.scale)
    } else {
      ty = padT + centerTranslate(bounds.y * this.scale, bh, availH)
    }
    if (Math.abs(tx - this.tx) < 2 && Math.abs(ty - this.ty) < 2) return false
    this.tx = tx
    this.ty = ty
    this.applyNow(true)
    return true
  }

  getScale(): number {
    return this.scale
  }

  resetZoom(animate = true): boolean {
    if (this.width <= 0 || this.height <= 0 || Math.abs(this.scale - 1) < 0.005) return false
    this.stopInertia()
    const k = 1 / this.scale
    const px = this.width / 2
    const py = this.height / 2
    this.tx = px - (px - this.tx) * k
    this.ty = py - (py - this.ty) * k
    this.scale = 1
    this.applyNow(animate)
    this.hooks.onScaleChange?.(1)
    this.hooks.onUserChange?.()
    return true
  }

  visibleWorldRect(paddingPx = 360): Box | null {
    if (this.width <= 0 || this.height <= 0) return null
    return {
      x: (-this.tx - paddingPx) / this.scale,
      y: (-this.ty - paddingPx) / this.scale,
      w: (this.width + paddingPx * 2) / this.scale,
      h: (this.height + paddingPx * 2) / this.scale,
    }
  }

  snapshot(): ViewportState | undefined {
    if (this.width <= 0 || this.height <= 0) return undefined
    return {
      scale: this.scale,
      x: (this.width / 2 - this.tx) / this.scale,
      y: (this.height / 2 - this.ty) / this.scale,
    }
  }

  restore(raw: ViewportState, boxes: Iterable<Box>): boolean {
    const state = normalizeViewport(raw)
    if (!state || this.width <= 0 || this.height <= 0) return false
    const nodes = [...boxes]
    if (!nodes.length) return false
    this.scale = state.scale
    this.tx = this.width / 2 - state.x * this.scale
    this.ty = this.height / 2 - state.y * this.scale
    const visible = nodes.some(box => {
      const overlapX = Math.min((box.x + box.w) * this.scale + this.tx, this.width) -
        Math.max(box.x * this.scale + this.tx, 0)
      const overlapY = Math.min((box.y + box.h) * this.scale + this.ty, this.height) -
        Math.max(box.y * this.scale + this.ty, 0)
      const minX = Math.min(20, box.w * this.scale * 0.4, this.width * 0.25)
      const minY = Math.min(16, box.h * this.scale * 0.5, this.height * 0.25)
      return overlapX >= minX && overlapY >= minY
    })
    if (!visible) {
      const nearest = nodes.reduce((best, box) =>
        distanceTo(box, state) < distanceTo(best, state) ? box : best)
      this.tx = centerTranslate(nearest.x * this.scale, nearest.w * this.scale, this.width)
      this.ty = centerTranslate(nearest.y * this.scale, nearest.h * this.scale, this.height)
    }
    this.applyNow(false)
    this.hooks.onScaleChange?.(this.scale)
    return true
  }

  viewportRect(): DOMRect {
    return this.viewport.getBoundingClientRect()
  }

  toContent(rect: DOMRect, clientX: number, clientY: number): { x: number; y: number } {
    return {
      x: (clientX - rect.left - this.tx) / this.scale,
      y: (clientY - rect.top - this.ty) / this.scale,
    }
  }

  focus(): void {
    this.viewport.focus({ preventScroll: true })
  }

  ensureVisible(box: Box, margin = FOLLOW_MARGIN, bottomReserve = 0, topReserve = 0): void {
    if (this.width <= 0 || this.height <= 0) return
    const minY = margin + Math.max(0, topReserve)
    const effectiveHeight = bottomReserve > 0
      ? Math.max(minY + margin + 24, this.height - bottomReserve)
      : this.height
    const dx = shiftInto(
      box.x * this.scale + this.tx,
      (box.x + box.w) * this.scale + this.tx,
      this.width,
      margin,
    )
    const dy = shiftInto(
      box.y * this.scale + this.ty - Math.max(0, topReserve),
      (box.y + box.h) * this.scale + this.ty - Math.max(0, topReserve),
      Math.max(margin * 2 + 24, effectiveHeight - Math.max(0, topReserve)),
      margin,
    )
    if (dx !== 0 || dy !== 0) {
      this.stopInertia()
      this.tx += dx
      this.ty += dy
      this.apply()
    }
  }

  zoomBy(factor: number, animate = false): void {
    this.zoomAt(factor, this.width / 2, this.height / 2, animate)
  }

  zoomAt(factor: number, px: number, py: number, animate = false): void {
    if (!Number.isFinite(factor) || factor <= 0) return
    this.stopInertia()
    const next = clamp(this.scale * factor, MIN_SCALE, MAX_SCALE)
    if (next === this.scale) return
    const k = next / this.scale
    this.tx = px - (px - this.tx) * k
    this.ty = py - (py - this.ty) * k
    this.scale = next
    if (animate && this.animated) {
      this.applyNow(true)
    } else {
      this.apply()
    }
    this.hooks.onScaleChange?.(this.scale)
    this.hooks.onUserChange?.()
  }

  panBy(dx: number, dy: number, user = true): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
    this.stopInertia()
    this.tx += dx
    this.ty += dy
    this.apply()
    if (user) this.hooks.onUserChange?.()
  }

  cancelGesture(): void {
    this.stopInertia()
    this.touchSamples.length = 0
    const ids = [...this.touches.keys()]
    if (this.panPointer !== null) ids.push(this.panPointer)
    if (this.touchGesture) this.suppressClickUntil = Date.now() + 500
    this.touches.clear()
    this.panPointer = null
    this.touchGesture = false
    this.pinchRect = null
    for (const id of ids) this.release(id)
    this.viewport.removeClass('is-panning')
    this.setWillChange(false)
  }

  releasePan(): void {
    this.stopInertia()
    this.touchSamples.length = 0
    if (this.panPointer !== null) {
      this.release(this.panPointer)
      this.panPointer = null
    }
    this.touchGesture = false
    this.pinchRect = null
    this.viewport.removeClass('is-panning')
    this.setWillChange(false)
  }

  private recordTouchSample(x: number, y: number): void {
    const t = this.now()
    this.touchSamples.push({ x, y, t })
    while (this.touchSamples.length > 6 || (this.touchSamples.length > 2 && t - this.touchSamples[0]!.t > VELOCITY_WINDOW_MS)) {
      this.touchSamples.shift()
    }
  }

  private startInertiaIfFast(): boolean {
    if (!this.animated || this.touchSamples.length < 2) {
      this.touchSamples.length = 0
      return false
    }
    const last = this.touchSamples[this.touchSamples.length - 1]!
    const first = this.touchSamples[0]!
    this.touchSamples.length = 0
    const dt = last.t - first.t
    if (dt < 6 || dt > 120) return false
    let vx = (last.x - first.x) / dt
    let vy = (last.y - first.y) / dt
    if (Math.hypot(vx, vy) < INERTIA_MIN_SPEED) return false

    const win = this.win()
    if (typeof win.requestAnimationFrame !== 'function') return false
    let prevTime = this.now()
    this.setWillChange(true)
    const step = (): void => {
      this.inertiaFrame = null
      const current = this.now()
      const stepDt = Math.min(32, Math.max(1, current - prevTime))
      prevTime = current
      const decay = Math.pow(INERTIA_FRICTION, stepDt / 16)
      this.tx += vx * stepDt
      this.ty += vy * stepDt
      vx *= decay
      vy *= decay
      this.write(false, false)
      if (Math.hypot(vx, vy) < INERTIA_STOP_SPEED) {
        this.snapPixels()
        this.hooks.onUserChange?.()
        return
      }
      this.inertiaFrame = win.requestAnimationFrame(step)
    }
    this.inertiaFrame = win.requestAnimationFrame(step)
    return true
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.button !== 1) return
    const target = e.target as HTMLElement
    if (target.closest('.om-editor, .om-body-btn, .om-inline-card-input, .om-inline-card-action')) return
    if (e.pointerType !== 'touch') {
      const cardBody = target.closest('.om-inline-card-body')
      if (cardBody && cardBody.closest('.om-node')?.classList.contains('is-selected')) return
      if (target.closest('a, input') && cardBody) return
    }
    this.stopInertia()
    if (e.pointerType === 'touch') {
      if (this.touches.size === 0) {
        this.suppressClickUntil = 0
        this.touchSamples.length = 0
      }
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (this.touches.size >= 2) {
        this.touchGesture = true
        this.touchSamples.length = 0
        this.panPointer = null
        this.pinchRect = this.viewportRect()
        this.hooks.onGestureStart?.()
        for (const id of this.touches.keys()) safeSetPointerCapture(this.viewport, id)
        this.viewport.addClass('is-panning')
        this.setWillChange(true)
        e.preventDefault()
        e.stopPropagation()
        return
      }
    }
    if (target.closest('.om-node') && !(e.pointerType === 'touch' && this.hooks.panNodes?.())) return
    if (this.panPointer !== null) return
    this.focus()
    this.panPointer = e.pointerId
    this.lastX = e.clientX
    this.lastY = e.clientY
    this.startX = e.clientX
    this.startY = e.clientY
    if (e.pointerType === 'touch') {
      this.recordTouchSample(e.clientX, e.clientY)
    } else {
      safeSetPointerCapture(this.viewport, e.pointerId)
      this.viewport.addClass('is-panning')
      this.setWillChange(true)
    }
  }

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.touches.has(e.pointerId)) {
      const before = [...this.touches.values()]
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (this.touches.size >= 2) {
        const after = [...this.touches.values()]
        const a = before[0]!, b = before[1]!, c = after[0]!, d = after[1]!
        const distance = Math.hypot(a.x - b.x, a.y - b.y)
        const nextDist = Math.hypot(c.x - d.x, c.y - d.y)
        const rect = this.pinchRect ?? this.viewportRect()
        let scaleChanged = false
        if (distance > 0 && nextDist > 0) {
          const factor = nextDist / distance
          const nextScale = clamp(this.scale * factor, MIN_SCALE, MAX_SCALE)
          if (nextScale !== this.scale) {
            const k = nextScale / this.scale
            const px = (a.x + b.x) / 2 - rect.left
            const py = (a.y + b.y) / 2 - rect.top
            this.tx = px - (px - this.tx) * k
            this.ty = py - (py - this.ty) * k
            this.scale = nextScale
            scaleChanged = true
          }
        }
        this.tx += (c.x + d.x - a.x - b.x) / 2
        this.ty += (c.y + d.y - a.y - b.y) / 2
        this.setWillChange(true)
        this.apply()
        if (scaleChanged) this.hooks.onScaleChange?.(this.scale)
        this.hooks.onUserChange?.()
        e.preventDefault()
        e.stopPropagation()
        return
      }
    }
    if (this.panPointer !== e.pointerId) return
    if (e.pointerType === 'touch' && !this.touchGesture) {
      if (Math.hypot(e.clientX - this.startX, e.clientY - this.startY) < TOUCH_PAN_SLOP) return
      this.touchGesture = true
      this.hooks.onGestureStart?.()
      safeSetPointerCapture(this.viewport, e.pointerId)
      this.viewport.addClass('is-panning')
      this.setWillChange(true)
    }
    if (e.pointerType === 'touch') {
      this.recordTouchSample(e.clientX, e.clientY)
    }
    this.panBy(e.clientX - this.lastX, e.clientY - this.lastY)
    this.lastX = e.clientX
    this.lastY = e.clientY
  }

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (e.type === 'pointercancel') {
      if (!this.touches.has(e.pointerId) && this.panPointer !== e.pointerId) return
      const handled = this.touchGesture
      this.cancelGesture()
      if (handled) e.stopPropagation()
      return
    }
    if (this.touches.has(e.pointerId)) {
      this.touches.delete(e.pointerId)
      if (this.panPointer === e.pointerId) this.panPointer = null
      this.release(e.pointerId)
      if (this.touchGesture) {
        this.suppressClickUntil = Date.now() + 500
        e.stopPropagation()
        const remaining = [...this.touches.entries()][0]
        this.panPointer = remaining?.[0] ?? null
        if (remaining) {
          this.lastX = remaining[1].x
          this.lastY = remaining[1].y
          this.pinchRect = null
          this.touchSamples.length = 0
        } else {
          this.touchGesture = false
          this.pinchRect = null
          this.viewport.removeClass('is-panning')
          if (!this.startInertiaIfFast()) {
            this.snapPixels()
          }
        }
        return
      }
      this.touchSamples.length = 0
    }
    if (this.panPointer !== e.pointerId) return
    this.panPointer = null
    this.release(e.pointerId)
    this.viewport.removeClass('is-panning')
    this.snapPixels()
  }

  private readonly onLostCapture = (e: PointerEvent): void => {
    if (e.target === this.viewport && (this.touches.has(e.pointerId) || this.panPointer === e.pointerId)) {
      this.onPointerUp(e)
    }
  }

  private readonly onClick = (e: MouseEvent): void => {
    if (this.touchGesture || Date.now() < this.suppressClickUntil) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }

  private readonly onTouchStart = (e: TouchEvent): void => {
    const target = e.target as HTMLElement | null
    if (target?.closest?.('.om-editor, .om-body-btn, .om-body-card, .om-inspector, .om-touch-bar, .om-toolbar, .om-inline-card-input, .om-inline-card-action')) {
      this.blockDrawerSwipe = false
      return
    }
    if (e.touches.length >= 2) {
      this.blockDrawerSwipe = true
      e.stopPropagation()
      return
    }
    const t0 = e.touches[0]
    const winW = this.win().innerWidth || this.width || 0
    if (t0 && winW > EDGE_SWIPE_GUARD * 2 && t0.clientX > EDGE_SWIPE_GUARD && t0.clientX < winW - EDGE_SWIPE_GUARD) {
      this.blockDrawerSwipe = true
      e.stopPropagation()
    } else {
      this.blockDrawerSwipe = false
    }
  }

  private readonly onTouchMove = (e: TouchEvent): void => {
    if (this.blockDrawerSwipe || e.touches.length >= 2) {
      e.stopPropagation()
    }
  }

  private readonly onTouchEnd = (): void => {
    this.blockDrawerSwipe = false
  }

  private release(id: number): void {
    safeReleasePointerCapture(this.viewport, id)
  }

  private readonly onWheel = (e: WheelEvent): void => {
    const { dx, dy } = normalizeWheelDelta(e, this.height)
    if (!(e.ctrlKey || e.metaKey)) {
      const target = e.target as HTMLElement | null
      if (target?.closest?.('.om-inline-card-input')) return
      const scrollEl = target?.closest?.('.om-inline-card-scroll') as HTMLElement | null
      const cardNode = scrollEl?.closest?.('.om-node')
      if (scrollEl && cardNode?.classList?.contains?.('is-selected')) {
        const maxScroll = (scrollEl.scrollHeight || 0) - (scrollEl.clientHeight || 0)
        if (maxScroll > 1) return
      }
    }
    e.preventDefault()
    this.stopInertia()
    const bindings = this.hooks.wheelBindings?.() ?? DEFAULT_WHEEL_BINDINGS
    const action = e.ctrlKey || e.metaKey
      ? bindings.ctrl
      : e.shiftKey
        ? bindings.shift
        : bindings.plain

    this.setWillChange(true)
    if (action === 'zoom') {
      const rect = this.wheelRect ?? (this.wheelRect = this.viewport.getBoundingClientRect())
      const delta = Math.abs(dy) >= Math.abs(dx) ? dy : dx
      this.zoomAt(Math.exp(-delta / 400), e.clientX - rect.left, e.clientY - rect.top)
    } else if (action === 'pan-x') {
      const primary = dy !== 0 ? dy : dx
      this.panBy(-primary, 0)
    } else if (e.shiftKey && dy === 0 && dx !== 0) {
      this.panBy(0, -dx)
    } else {
      this.panBy(-dx, -dy)
    }
    this.scheduleSettle(140)
  }

  private apply(): void {
    if (this.frame !== null) return
    this.frame = this.win().requestAnimationFrame(() => {
      this.frame = null
      this.write(false, false)
    })
  }

  private applyNow(animate: boolean): void {
    if (this.frame !== null) {
      this.win().cancelAnimationFrame(this.frame)
      this.frame = null
    }
    this.write(animate, animate && this.animated)
  }

  private write(animate: boolean, scheduleSettle: boolean): void {
    const win = this.win()
    if (this.settleTimer !== undefined) {
      win.clearTimeout(this.settleTimer)
      this.settleTimer = undefined
    }
    const useTransition = animate && this.animated
    const transition = useTransition ? `transform var(--om-pan-duration, ${MOVE_MS}ms) ${MOVE_EASING}` : ''
    if (useTransition) this.setWillChange(true)
    if (this.transition !== transition) {
      this.content.setCssStyles({ transition })
      this.transition = transition
    }
    this.content.setCssStyles({
      transform: `translate(${this.tx}px, ${this.ty}px) scale(${this.scale})`,
    })
    this.hooks.onTransform?.()
    if (scheduleSettle) this.scheduleSettle(MOVE_MS + 40)
  }

  private scheduleSettle(delayMs: number): void {
    const win = this.win()
    if (this.settleTimer !== undefined) win.clearTimeout(this.settleTimer)
    this.settleTimer = win.setTimeout(() => {
      this.settleTimer = undefined
      this.wheelRect = null
      this.snapPixels()
    }, delayMs)
  }

  private snapPixels(): void {
    const ratio = this.win().devicePixelRatio || 1
    this.tx = Math.round(this.tx * ratio) / ratio
    this.ty = Math.round(this.ty * ratio) / ratio
    if (this.transition) {
      this.transition = ''
      this.content.setCssStyles({ transition: '', transform: `translate(${this.tx}px, ${this.ty}px) scale(${this.scale})` })
    } else {
      this.content.setCssStyles({ transform: `translate(${this.tx}px, ${this.ty}px) scale(${this.scale})` })
    }
    this.wheelRect = null
    this.setWillChange(false)
  }
}

function distanceTo(box: Box, point: Point): number {
  return Math.hypot(box.x + box.w / 2 - point.x, box.y + box.h / 2 - point.y)
}

export function centerTranslate(lo: number, size: number, viewSize: number): number {
  return (viewSize - size) / 2 - lo
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

export function shiftInto(lo: number, hi: number, size: number, margin: number): number {
  const min = margin
  const max = size - margin
  if (hi - lo >= max - min) return lo > min || hi < max ? min - lo : 0
  if (lo < min) return min - lo
  if (hi > max) return max - hi
  return 0
}
