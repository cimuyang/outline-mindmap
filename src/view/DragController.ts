/**
 * Drag-and-drop reorganization with Level-0 doc root safety contracts
 * and smooth viewport edge auto-panning.
 */

import type { MindNode, MindTree } from '../core/types'
import type { Box, LayoutResult } from '../layout/types'
import type { Canvas } from './Canvas'
import { safeReleasePointerCapture, safeSetPointerCapture } from './pointerCapture'

export type DropZone = 'before' | 'after' | 'into'

export interface DropTarget {
  id: string | null
  zone: DropZone
}

export interface DropResult {
  parentId: string | null
  index: number
}

const EDGE_RATIO = 0.3
const HIT_TOLERANCE = 12
const DRAG_THRESHOLD = 4
const AUTO_PAN_MARGIN = 48
const AUTO_PAN_MAX_SPEED = 14
const TOUCH_DRAG_HOLD_MS = 360
const TOUCH_MENU_EXTRA_MS = 220
const TOUCH_SLOP = 10
const TOUCH_DRAG_OFFSET_Y = 24

function rectDistance(box: Box, x: number, y: number): number {
  const dx = Math.max(box.x - x, 0, x - (box.x + box.w))
  const dy = Math.max(box.y - y, 0, y - (box.y + box.h))
  return Math.hypot(dx, dy)
}

function zoneOf(box: Box, y: number): DropZone {
  const r = box.h > 0 ? (y - box.y) / box.h : 0.5
  if (r < EDGE_RATIO) return 'before'
  if (r > 1 - EDGE_RATIO) return 'after'
  return 'into'
}

export function hitTest(
  order: readonly string[],
  boxes: LayoutResult,
  x: number,
  y: number,
): DropTarget {
  let bestId: string | null = null
  let bestBox: Box | null = null
  let bestDist = Infinity

  for (const id of order) {
    const box = boxes.get(id)
    if (!box) continue
    const d = rectDistance(box, x, y)
    if (d < bestDist) {
      bestDist = d
      bestId = id
      bestBox = box
    }
    if (d === 0) break
  }

  if (bestId === null || bestBox === null || bestDist > HIT_TOLERANCE) {
    return { id: null, zone: 'into' }
  }
  return { id: bestId, zone: zoneOf(bestBox, y) }
}

function isDescendantOf(node: MindNode, maybeAncestor: MindNode): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (p === maybeAncestor) return true
  }
  return false
}

export function resolveDrop(tree: MindTree, dragId: string, target: DropTarget): DropResult | null {
  const node = tree.byId.get(dragId)
  if (!node || node.depth === 0) return null

  if (target.id === null) {
    return { parentId: null, index: tree.root.children.filter((c) => c !== node).length }
  }

  const t = target.id === tree.root.id ? tree.root : tree.byId.get(target.id)
  if (!t || t === node || isDescendantOf(t, node)) return null

  // Level-0 decorative document root only accepts 'into' drops (promoting to H1 root).
  if (t.depth === 0) {
    if (target.zone !== 'into') return null
    return { parentId: null, index: tree.root.children.filter((c) => c !== node).length }
  }

  if (target.zone === 'into') {
    return { parentId: t.id, index: t.children.filter((c) => c !== node).length }
  }

  const parent = t.parent
  if (!parent) return null
  const siblings = parent.children.filter((c) => c !== node)
  const i = siblings.indexOf(t)
  if (i < 0) return null
  return {
    parentId: parent.depth > 0 ? parent.id : null,
    index: target.zone === 'before' ? i : i + 1,
  }
}

export function isSamePosition(tree: MindTree, dragId: string, result: DropResult): boolean {
  const node = tree.byId.get(dragId)
  const parent = node?.parent
  if (!node || !parent) return false
  if ((parent.depth > 0 ? parent.id : null) !== result.parentId) return false
  return result.index === parent.children.indexOf(node)
}

export interface DragHooks {
  canvas: Canvas
  tree: () => MindTree | null
  boxes: () => LayoutResult
  order: () => readonly string[]
  enabled: () => boolean
  touchHoldMs?: number
  onTouchDragStart?: () => void
  onTouchLongPress?: (nodeId: string, clientX: number, clientY: number) => void
  onDrop: (dragId: string, result: DropResult) => void
  onVisual: (dragging: ReadonlySet<string>, into: string | null) => void
}

export class DragController {
  private readonly indicator: HTMLElement
  private readonly empty: ReadonlySet<string> = new Set()

  private pointerId: number | null = null
  private candidate: string | null = null
  private dragId: string | null = null
  private draggingIds: ReadonlySet<string> = new Set()
  private startX = 0
  private startY = 0
  private isTouch = false
  private touchMovedAfterLift = false
  private holdTimer: number | null = null
  private menuTimer: number | null = null
  private rect: DOMRect | null = null
  private target: DropTarget = { id: null, zone: 'into' }
  private result: DropResult | null = null
  private dragged = false
  private suppressClickUntil = 0
  private frame: number | null = null
  private panFrame: number | null = null
  private pending: { x: number; y: number } | null = null

  constructor(
    private readonly layer: HTMLElement,
    private readonly hooks: DragHooks,
  ) {
    this.indicator = hooks.canvas.content.createDiv({ cls: 'om-drop is-hidden' })
    layer.addEventListener('pointerdown', this.onPointerDown)
    layer.addEventListener('pointermove', this.onPointerMove)
    layer.addEventListener('pointerup', this.onPointerUp)
    layer.addEventListener('pointercancel', this.onPointerCancel)
  }

  private win(): Window {
    return this.layer.ownerDocument?.defaultView ?? window
  }

  destroy(): void {
    this.reset()
    this.layer.removeEventListener('pointerdown', this.onPointerDown)
    this.layer.removeEventListener('pointermove', this.onPointerMove)
    this.layer.removeEventListener('pointerup', this.onPointerUp)
    this.layer.removeEventListener('pointercancel', this.onPointerCancel)
    this.indicator.remove()
  }

  get active(): boolean {
    return this.dragId !== null
  }

  cancel(): void {
    this.dragged = false
    this.suppressClickUntil = 0
    this.reset()
  }

  consumeClick(): boolean {
    const was = this.dragged || Date.now() < this.suppressClickUntil
    this.dragged = false
    this.suppressClickUntil = 0
    return was
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || this.pointerId !== null) return
    const isTouch = e.pointerType === 'touch'
    if (!isTouch && !this.hooks.enabled()) return
    const el = (e.target as HTMLElement).closest<HTMLElement>('.om-node')
    if (!el || (e.target as HTMLElement).closest('.om-toggle, .om-body-btn, .om-inline-card-body, .om-inline-card-action, .om-inline-card-input')) return
    const id = el.dataset['nodeId']
    if (!id) return
    const node = this.hooks.tree()?.byId.get(id)
    if (!node) return
    if (!isTouch && node.depth === 0) return

    this.dragged = false
    this.suppressClickUntil = 0

    if (!isTouch) {
      this.pointerId = e.pointerId
      this.candidate = id
      this.startX = e.clientX
      this.startY = e.clientY
      this.isTouch = false
      return
    }

    if (node.depth === 0 && !this.hooks.onTouchLongPress) return
    if (!this.hooks.enabled() && !this.hooks.onTouchLongPress) return

    this.pointerId = e.pointerId
    this.candidate = id
    this.startX = e.clientX
    this.startY = e.clientY
    this.isTouch = true
    this.touchMovedAfterLift = false

    const win = this.win()
    const holdMs = this.hooks.touchHoldMs ?? TOUCH_DRAG_HOLD_MS
    const pointerId = e.pointerId

    if (this.hooks.enabled() && node.depth > 0) {
      this.holdTimer = win.setTimeout(() => {
        this.holdTimer = null
        if (this.pointerId !== pointerId || this.dragId !== null || !this.hooks.enabled()) return
        this.hooks.onTouchDragStart?.()
        if (!this.begin()) {
          this.reset()
          return
        }
        this.hooks.canvas.viewport.classList.add('is-touch-armed')
        try { win.navigator?.vibrate?.(10) } catch { /* ignore */ }
        if (this.hooks.onTouchLongPress) {
          this.menuTimer = win.setTimeout(() => {
            this.menuTimer = null
            if (this.pointerId === pointerId && this.dragId === id && !this.touchMovedAfterLift) {
              this.suppressClickUntil = Date.now() + 600
              const onLongPress = this.hooks.onTouchLongPress
              this.reset()
              onLongPress?.(id, this.startX, this.startY)
            }
          }, Math.max(120, TOUCH_MENU_EXTRA_MS))
        }
      }, holdMs)
    } else if (this.hooks.onTouchLongPress) {
      this.menuTimer = win.setTimeout(() => {
        this.menuTimer = null
        if (this.pointerId === pointerId && this.dragId === null) {
          this.suppressClickUntil = Date.now() + 600
          const onLongPress = this.hooks.onTouchLongPress
          this.reset()
          onLongPress?.(id, this.startX, this.startY)
        }
      }, Math.max(holdMs + 140, 480))
    }
  }

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.pointerId !== e.pointerId) return
    if (this.isTouch) {
      if (!this.dragId) {
        if (Math.hypot(e.clientX - this.startX, e.clientY - this.startY) > TOUCH_SLOP) {
          this.reset()
        }
        return
      }
      if (!this.touchMovedAfterLift && Math.hypot(e.clientX - this.startX, e.clientY - this.startY) > 8) {
        this.touchMovedAfterLift = true
        this.hooks.canvas.viewport.classList.remove('is-touch-armed')
        this.hooks.canvas.viewport.classList.add('is-touch-dragging')
        if (this.menuTimer !== null) {
          this.win().clearTimeout(this.menuTimer)
          this.menuTimer = null
        }
      }
      this.pending = { x: e.clientX, y: e.clientY - TOUCH_DRAG_OFFSET_Y }
    } else {
      if (!this.dragId) {
        const moved = Math.abs(e.clientX - this.startX) + Math.abs(e.clientY - this.startY)
        if (moved < DRAG_THRESHOLD) return
        if (!this.begin()) return
      }
      this.pending = { x: e.clientX, y: e.clientY }
    }
    if (this.frame === null) {
      this.frame = this.win().requestAnimationFrame(() => {
        this.frame = null
        this.update()
      })
    }
    this.ensureAutoPan()
  }

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (this.pointerId !== e.pointerId) return
    if (this.isTouch && !this.dragId) {
      this.reset()
      return
    }
    if (this.isTouch && this.dragId && !this.touchMovedAfterLift && this.hooks.onTouchLongPress) {
      const id = this.dragId
      this.dragged = true
      this.reset()
      this.hooks.onTouchLongPress(id, e.clientX, e.clientY)
      return
    }
    this.pending = { x: e.clientX, y: this.isTouch ? e.clientY - TOUCH_DRAG_OFFSET_Y : e.clientY }
    this.update()
    const dragId = this.dragId
    const result = this.result
    const dragging = dragId !== null
    this.reset()
    if (!dragging || !dragId) return
    this.dragged = true
    if (result) this.hooks.onDrop(dragId, result)
  }

  private readonly onPointerCancel = (e: PointerEvent): void => {
    if (this.pointerId !== e.pointerId) return
    this.reset()
  }

  private begin(): boolean {
    const id = this.candidate
    const tree = this.hooks.tree()
    const node = id === null ? null : tree?.byId.get(id)
    if (!id || !node || node.depth === 0) return false

    this.dragId = id
    this.rect = this.hooks.canvas.viewportRect()
    if (this.pointerId !== null) {
      safeSetPointerCapture(this.layer, this.pointerId)
    }
    this.hooks.canvas.viewport.classList.add('is-dragging')
    this.hooks.canvas.focus()
    this.draggingIds = subtreeIds(node)
    this.hooks.onVisual(this.draggingIds, null)
    return true
  }

  private edgeDelta(pos: number, min: number, max: number): number {
    if (max - min <= AUTO_PAN_MARGIN * 2) return 0
    if (pos < min + AUTO_PAN_MARGIN) {
      const ratio = Math.min(1, (min + AUTO_PAN_MARGIN - pos) / AUTO_PAN_MARGIN)
      return ratio * AUTO_PAN_MAX_SPEED
    }
    if (pos > max - AUTO_PAN_MARGIN) {
      const ratio = Math.min(1, (pos - (max - AUTO_PAN_MARGIN)) / AUTO_PAN_MARGIN)
      return -ratio * AUTO_PAN_MAX_SPEED
    }
    return 0
  }

  private ensureAutoPan(): void {
    if (this.panFrame !== null || !this.dragId || !this.rect || !this.pending) return
    const dx = this.edgeDelta(this.pending.x, this.rect.left, this.rect.right)
    const dy = this.edgeDelta(this.pending.y, this.rect.top, this.rect.bottom)
    if (dx === 0 && dy === 0) return
    this.panFrame = this.win().requestAnimationFrame(() => {
      this.panFrame = null
      if (!this.dragId || !this.rect || !this.pending) return
      const vx = this.edgeDelta(this.pending.x, this.rect.left, this.rect.right)
      const vy = this.edgeDelta(this.pending.y, this.rect.top, this.rect.bottom)
      if (vx === 0 && vy === 0) return
      this.hooks.canvas.panBy(vx, vy, false)
      this.update()
      this.ensureAutoPan()
    })
  }

  private update(): void {
    const p = this.pending
    const tree = this.hooks.tree()
    const dragId = this.dragId
    if (!p || !tree || !dragId || !this.rect) return

    const { x, y } = this.hooks.canvas.toContent(this.rect, p.x, p.y)
    let target = hitTest(this.hooks.order(), this.hooks.boxes(), x, y)
    if (target.id === tree.root.id) target = { id: tree.root.id, zone: 'into' }
    this.target = target
    const result = resolveDrop(tree, dragId, this.target)
    this.result = result && isSamePosition(tree, dragId, result) ? null : result
    this.paint(result !== null)
  }

  private paint(valid: boolean): void {
    const vp = this.hooks.canvas.viewport
    const t = this.target
    vp.classList.toggle('is-drop-invalid', !valid)
    vp.classList.toggle('is-drop-root', valid && t.id === null)

    const box = valid && t.id !== null ? this.hooks.boxes().get(t.id) : undefined
    this.hooks.onVisual(this.draggingIds, box && t.zone === 'into' ? t.id : null)
    if (!box) {
      this.indicator.addClass('is-hidden')
      return
    }

    const into = t.zone === 'into'
    this.indicator.removeClass('is-hidden')
    this.indicator.classList.toggle('is-into', into)
    const y = t.zone === 'after' ? box.y + box.h : box.y
    this.indicator.setCssStyles({
      transform: `translate(${box.x}px, ${into ? box.y : y}px)`,
      width: `${box.w}px`,
      height: into ? `${box.h}px` : '0px',
    })
  }

  private reset(): void {
    const win = this.win()
    if (this.holdTimer !== null) {
      win.clearTimeout(this.holdTimer)
      this.holdTimer = null
    }
    if (this.menuTimer !== null) {
      win.clearTimeout(this.menuTimer)
      this.menuTimer = null
    }
    if (this.frame !== null) {
      win.cancelAnimationFrame(this.frame)
      this.frame = null
    }
    if (this.panFrame !== null) {
      win.cancelAnimationFrame(this.panFrame)
      this.panFrame = null
    }
    if (this.pointerId !== null) {
      safeReleasePointerCapture(this.layer, this.pointerId)
    }
    if (this.dragId) this.hooks.onVisual(this.empty, null)
    const vp = this.hooks.canvas.viewport
    vp.classList.remove('is-dragging', 'is-touch-armed', 'is-touch-dragging', 'is-drop-invalid', 'is-drop-root')
    this.indicator.addClass('is-hidden')
    this.pointerId = null
    this.candidate = null
    this.dragId = null
    this.draggingIds = this.empty
    this.isTouch = false
    this.touchMovedAfterLift = false
    this.rect = null
    this.result = null
    this.pending = null
    this.target = { id: null, zone: 'into' }
  }
}

export function subtreeIds(node: MindNode): Set<string> {
  const out = new Set<string>()
  const walk = (n: MindNode): void => {
    out.add(n.id)
    for (const c of n.children) walk(c)
  }
  walk(node)
  return out
}
