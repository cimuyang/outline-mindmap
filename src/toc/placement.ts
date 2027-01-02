/**
 * Pure geometry helpers for in-place blooming Floating TOC panel & popover placement.
 * Zero DOM or Obsidian dependency.
 */

export interface PanelPlacementInput {
  containerHeight: number
  railCenterY: number
  panelHeight: number
  pointerY?: number | undefined
  safeTop?: number | undefined
  safeBottom?: number | undefined
  pointerInset?: number | undefined
}

export interface PanelPlacement {
  top: number
  maxHeight: number
  originY: number
}

/**
 * Computes a viewport-safe panel top, session-locked downward maxHeight, and transform-origin Y
 * so expanding from the indicator rail lands directly under the pointer with zero vertical chase.
 */
export function computePanelPlacement(input: PanelPlacementInput): PanelPlacement {
  const safeTop = Math.max(0, input.safeTop ?? 40)
  const safeBottom = Math.max(0, input.safeBottom ?? 20)
  const inset = Math.max(0, input.pointerInset ?? 24)

  if (!Number.isFinite(input.containerHeight) || input.containerHeight <= 0) {
    return { top: safeTop, maxHeight: 560, originY: 60 }
  }

  const avail = Math.max(120, input.containerHeight - safeTop - safeBottom)
  const effH = Math.min(
    avail,
    Math.max(48, Number.isFinite(input.panelHeight) && input.panelHeight > 0 ? input.panelHeight : avail * 0.5),
  )

  let top = input.railCenterY - effH / 2
  const hasPointer = input.pointerY !== undefined && Number.isFinite(input.pointerY)
  if (hasPointer) {
    const py = input.pointerY as number
    if (py - inset < top) top = py - inset
    else if (py + inset > top + effH) top = py + inset - effH
  }

  const maxTop = Math.max(safeTop, input.containerHeight - safeBottom - effH)
  top = Math.min(maxTop, Math.max(safeTop, top))
  const roundedTop = Math.round(top)
  const maxHeight = Math.max(120, Math.round(input.containerHeight - roundedTop - safeBottom))
  const anchor = hasPointer ? (input.pointerY as number) : input.railCenterY
  const originY = Math.round(Math.min(Math.max(12, effH - 12), Math.max(12, anchor - roundedTop)))

  return { top: roundedTop, maxHeight, originY }
}

/**
 * Shifts the appearance popover upward only if it would overflow the bottom of the pane.
 */
export function computePopoverTopOffset(
  panelTop: number,
  popoverHeight: number,
  containerHeight: number,
  safeTop = 12,
  safeBottom = 16,
): number {
  if (containerHeight <= 0 || popoverHeight <= 0) return 0
  const overflowBottom = panelTop + popoverHeight - (containerHeight - safeBottom)
  if (overflowBottom <= 0) return 0
  const minOffset = safeTop - panelTop
  return Math.round(Math.max(minOffset, -overflowBottom))
}
