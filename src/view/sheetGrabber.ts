import { safeSetPointerCapture } from './pointerCapture'

/**
 * Shared narrow-pane bottom-sheet grabber drag/tap/swipe-to-close controller.
 */
export interface BottomSheetGrabberOptions {
  grabber: HTMLElement
  target: HTMLElement
  host: HTMLElement
  cssVar: string
  initialPct: number
  compactPct: number
  expandedPct: number
  toggleThresholdPct: number
  minPct?: number
  maxPct?: number
  closeBelowPct?: number
  enabled?: () => boolean
  getBottomInset?: (() => number) | undefined
  allowDblClick?: boolean
  onClose: () => void
  onPointerRegister?: (cleanup: () => void) => void
}

export function bindBottomSheetGrabber(opts: BottomSheetGrabberOptions): () => void {
  const minPct = opts.minPct ?? 16
  const maxPct = opts.maxPct ?? 82
  const closeBelowPct = opts.closeBelowPct ?? 24
  let sheetPct = opts.initialPct
  let activeCleanup: (() => void) | null = null

  const applyPct = (pct: number): void => {
    opts.target.setCssProps({ [opts.cssVar]: `${pct}%` })
  }

  const onDblClick = (): void => {
    if (!(opts.enabled?.() ?? true)) return
    sheetPct = sheetPct > opts.toggleThresholdPct ? opts.compactPct : opts.expandedPct
    applyPct(sheetPct)
  }

  if (opts.allowDblClick) {
    opts.grabber.addEventListener('dblclick', onDblClick)
  }

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || !(opts.enabled?.() ?? true)) return
    const hostRect = opts.host.getBoundingClientRect?.()
    const hostH = hostRect?.height || opts.host.clientHeight
    if (!hostH || !hostRect) return

    e.preventDefault()
    e.stopPropagation()
    activeCleanup?.()
    safeSetPointerCapture(opts.grabber, e.pointerId)

    const startY = e.clientY
    let moved = 0

    const move = (next: PointerEvent): void => {
      moved = Math.max(moved, Math.abs(next.clientY - startY))
      const bottomInset = Math.max(0, opts.getBottomInset?.() ?? 0)
      const effectiveBottom = hostRect.bottom - bottomInset
      const usableH = Math.max(120, hostH - bottomInset)
      const pct = Math.round(((effectiveBottom - next.clientY) / usableH) * 100)
      sheetPct = Math.max(minPct, Math.min(maxPct, pct))
      applyPct(sheetPct)
    }

    const end = (): void => {
      opts.grabber.removeEventListener('pointermove', move)
      opts.grabber.removeEventListener('pointerup', finish)
      opts.grabber.removeEventListener('pointercancel', end)
      opts.grabber.removeEventListener('lostpointercapture', end)
      if (activeCleanup === end) activeCleanup = null
    }

    const finish = (ev: PointerEvent): void => {
      end()
      if (ev.type !== 'pointerup') return
      if (moved < 6) {
        if (!opts.allowDblClick || ev.detail <= 1) {
          sheetPct = sheetPct > opts.toggleThresholdPct ? opts.compactPct : opts.expandedPct
          applyPct(sheetPct)
        }
      } else if (sheetPct < closeBelowPct) {
        opts.onClose()
      }
    }

    activeCleanup = end
    opts.onPointerRegister?.(end)
    opts.grabber.addEventListener('pointermove', move)
    opts.grabber.addEventListener('pointerup', finish)
    opts.grabber.addEventListener('pointercancel', end)
    opts.grabber.addEventListener('lostpointercapture', end)
  }

  opts.grabber.addEventListener('pointerdown', onPointerDown)

  return () => {
    activeCleanup?.()
    opts.grabber.removeEventListener('pointerdown', onPointerDown)
    if (opts.allowDblClick) opts.grabber.removeEventListener('dblclick', onDblClick)
  }
}
