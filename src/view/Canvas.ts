/**
 * Viewport pan/zoom/fit controller with pop-out window frame clock support
 * and clean gesture-settled pixel snapping.
 */

import type { Box } from '../layout/types'
import { normalizeViewport, type ViewportState } from '../settings/ViewPreferences'

interface CanvasHooks {
  onUserChange?(): void
  onGestureStart?(): void
  panNodes?(): boolean
  onScaleChange?(scale: number): void
  onTransform?(): void
}

interface Point { x: number; y: number }

const MIN_SCALE = 0.15
const MAX_SCALE = 4
const FIT_PADDING = 40
const MAX_FIT_SCALE = 1
const FOLLOW_MARGIN = 40
const MOVE_MS = 180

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
  private animated = false
  private transition = ''
  private settleTimer: number | undefined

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
  }

  private win(): Window {
    return this.viewport.ownerDocument?.defaultView ?? window
  }

  destroy(): void {
    const win = this.win()
    if (this.settleTimer !== undefined) win.clearTimeout(this.settleTimer)
    this.settleTimer = undefined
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
    if (this.frame !== null) win.cancelAnimationFrame(this.frame)
    this.frame = null
  }

  setAnimated(on: boolean): void {
    this.animated = on
    if (!on && this.transition) {
      this.transition = ''
      this.content.setCssStyles({ transition: '' })
    }
  }

  fit(bounds: Box, animate = false): boolean {
    if (bounds.w <= 0 || bounds.h <= 0 || this.width <= 0 || this.height <= 0) return false
    const avail = { w: this.width - FIT_PADDING * 2, h: this.height - FIT_PADDING * 2 }
    const s = clamp(
      Math.min(avail.w / bounds.w, avail.h / bounds.h, MAX_FIT_SCALE),
      MIN_SCALE,
      MAX_SCALE,
    )
    this.scale = s
    this.tx = centerTranslate(bounds.x * s, bounds.w * s, this.width)
    this.ty = centerTranslate(bounds.y * s, bounds.h * s, this.height)
    this.applyNow(animate)
    this.hooks.onScaleChange?.(this.scale)
    return true
  }

  centerOn(box: Box, animate = false, minScale = MIN_SCALE): boolean {
    if (this.width <= 0 || this.height <= 0) return false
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
  focusForEdit(box: Box, minScale = 0.95, bottomReserve = 0, yRatio = 0.36): boolean {
    if (this.width <= 0 || this.height <= 0) return false
    const next = clamp(Math.max(this.scale, minScale), MIN_SCALE, MAX_SCALE)
    const changed = next !== this.scale
    this.scale = next
    const scaledW = box.w * this.scale
    const scaledH = box.h * this.scale
    this.tx = scaledW <= this.width - 32
      ? centerTranslate(box.x * this.scale, scaledW, this.width)
      : 16 - box.x * this.scale
    const availH = Math.max(120, this.height - Math.max(0, bottomReserve))
    const idealTop = availH * yRatio - scaledH / 2
    const maxTop = Math.max(56, availH - scaledH - 16)
    const top = Math.max(56, Math.min(maxTop, idealTop))
    this.ty = top - box.y * this.scale
    this.applyNow(true)
    if (changed) this.hooks.onScaleChange?.(this.scale)
    return true
  }

  /**
   * Smoothly pans `box` to the visual sweet spot while strictly preserving current zoom scale.
   * Skips panning completely when `box` is already within the central deadzone to prevent jitter.
   */
  panToComfort(box: Box, xRatio = 0.5, yRatio = 0.5, deadzone = 0.24): boolean {
    if (this.width <= 0 || this.height <= 0) return false
    const cx = (box.x + box.w / 2) * this.scale + this.tx
    const cy = (box.y + box.h / 2) * this.scale + this.ty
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

  getScale(): number {
    return this.scale
  }

  resetZoom(animate = true): boolean {
    if (this.width <= 0 || this.height <= 0 || Math.abs(this.scale - 1) < 0.005) return false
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
    const visible = nodes.some(box => box.x * this.scale + this.tx < this.width &&
      (box.x + box.w) * this.scale + this.tx > 0 && box.y * this.scale + this.ty < this.height &&
      (box.y + box.h) * this.scale + this.ty > 0)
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

  ensureVisible(box: Box, margin = FOLLOW_MARGIN, bottomReserve = 0): void {
    if (this.width <= 0 || this.height <= 0) return
    const effectiveHeight = bottomReserve > 0
      ? Math.max(margin * 2 + 24, this.height - bottomReserve)
      : this.height
    const dx = shiftInto(
      box.x * this.scale + this.tx,
      (box.x + box.w) * this.scale + this.tx,
      this.width,
      margin,
    )
    const dy = shiftInto(
      box.y * this.scale + this.ty,
      (box.y + box.h) * this.scale + this.ty,
      effectiveHeight,
      margin,
    )
    if (dx !== 0 || dy !== 0) this.panBy(dx, dy, false)
  }

  zoomBy(factor: number): void {
    this.zoomAt(factor, this.width / 2, this.height / 2)
  }

  zoomAt(factor: number, px: number, py: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return
    const next = clamp(this.scale * factor, MIN_SCALE, MAX_SCALE)
    if (next === this.scale) return
    const k = next / this.scale
    this.tx = px - (px - this.tx) * k
    this.ty = py - (py - this.ty) * k
    this.scale = next
    this.apply()
    this.hooks.onScaleChange?.(this.scale)
    this.hooks.onUserChange?.()
  }

  panBy(dx: number, dy: number, user = true): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
    this.tx += dx
    this.ty += dy
    this.apply()
    if (user) this.hooks.onUserChange?.()
  }

  cancelGesture(): void {
    const ids = [...this.touches.keys()]
    if (this.panPointer !== null) ids.push(this.panPointer)
    if (this.touchGesture) this.suppressClickUntil = Date.now() + 500
    this.touches.clear()
    this.panPointer = null
    this.touchGesture = false
    this.pinchRect = null
    for (const id of ids) this.release(id)
    this.viewport.removeClass('is-panning')
  }

  releasePan(): void {
    if (this.panPointer !== null) {
      this.release(this.panPointer)
      this.panPointer = null
    }
    this.touchGesture = false
    this.pinchRect = null
    this.viewport.removeClass('is-panning')
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.button !== 1) return
    const target = e.target as HTMLElement
    if (target.closest('.om-editor, .om-body-btn')) return
    if (e.pointerType === 'touch') {
      if (this.touches.size === 0) this.suppressClickUntil = 0
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (this.touches.size >= 2) {
        this.touchGesture = true
        this.panPointer = null
        this.pinchRect = this.viewportRect()
        this.hooks.onGestureStart?.()
        for (const id of this.touches.keys()) this.viewport.setPointerCapture(id)
        this.viewport.addClass('is-panning')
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
    if (e.pointerType !== 'touch') {
      this.viewport.setPointerCapture(e.pointerId)
      this.viewport.addClass('is-panning')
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
      if (Math.hypot(e.clientX - this.startX, e.clientY - this.startY) < 6) return
      this.touchGesture = true
      this.hooks.onGestureStart?.()
      this.viewport.setPointerCapture(e.pointerId)
      this.viewport.addClass('is-panning')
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
        } else {
          this.touchGesture = false
          this.pinchRect = null
          this.viewport.removeClass('is-panning')
          this.snapPixels()
        }
        return
      }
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

  private release(id: number): void {
    if (this.viewport.hasPointerCapture(id)) this.viewport.releasePointerCapture(id)
  }

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault()
    if (e.ctrlKey || e.metaKey) {
      const rect = this.viewport.getBoundingClientRect()
      this.zoomAt(Math.exp(-e.deltaY / 400), e.clientX - rect.left, e.clientY - rect.top)
    } else {
      this.panBy(-e.deltaX, -e.deltaY)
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
    const transition = animate && this.animated ? `transform var(--om-pan-duration, ${MOVE_MS}ms) ease-out` : ''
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
