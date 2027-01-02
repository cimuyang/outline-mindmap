/**
 * Exception-safe pointer capture helpers for mobile WebViews (iOS WKWebView / Android Chrome),
 * where system edge gestures can invalidate a pointer ID and throw InvalidStateError.
 */

export function safeSetPointerCapture(el: Element | null | undefined, pointerId: number): void {
  if (!el || typeof (el as HTMLElement).setPointerCapture !== 'function') return
  try {
    if (typeof (el as HTMLElement).hasPointerCapture === 'function' && (el as HTMLElement).hasPointerCapture(pointerId)) return
    ;(el as HTMLElement).setPointerCapture(pointerId)
  } catch {
    // Ignore InvalidStateError when a gesture is interrupted by the OS.
  }
}

export function safeReleasePointerCapture(el: Element | null | undefined, pointerId: number): void {
  if (!el || typeof (el as HTMLElement).releasePointerCapture !== 'function') return
  try {
    if (typeof (el as HTMLElement).hasPointerCapture === 'function' && !(el as HTMLElement).hasPointerCapture(pointerId)) return
    ;(el as HTMLElement).releasePointerCapture(pointerId)
  } catch {
    // Ignore already-released or stale pointer IDs.
  }
}
