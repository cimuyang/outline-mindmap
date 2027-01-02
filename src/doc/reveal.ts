import {
  MarkdownView,
  Platform,
  TFile,
  type App,
  type CachedMetadata,
  type Editor,
} from 'obsidian'
import { EditorView } from '@codemirror/view'
import { clearHighlight, revealAndHighlight } from './highlight'
import { clearPreviewHighlight, revealPreviewLine } from './preview'

const PREVIEW_REVEAL_TIMEOUT_MS = 1000
const SECTION_SELECTOR = '[data-om-line-start][data-om-line-end][data-om-source-path]'

export interface ScrollAnchor {
  mode: 'source' | 'preview'
  scrollTop: number
}

export interface RevealOptions {
  align?: 'center' | 'top'
  autoFadeMs?: number
}

export interface ViewportHeadingState {
  line: number
  progress: number
}

/** Obsidian's Editor wraps a CM6 EditorView under `.cm`, though public typings omit it. */
export function cmOf(editor: Editor | null | undefined): EditorView | null {
  if (!editor) return null
  return (editor as unknown as { cm?: EditorView }).cm ?? null
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

function winOf(el: HTMLElement | null | undefined): Window | null {
  return el?.ownerDocument?.defaultView ?? (typeof window !== 'undefined' ? window : null)
}

export function getScrollContainer(view: MarkdownView): HTMLElement | null {
  if (view.getMode() === 'preview') {
    const previewContainer = (view.previewMode as unknown as { containerEl?: HTMLElement } | undefined)?.containerEl
    if (previewContainer?.classList?.contains('markdown-preview-view')) return previewContainer
    return (
      view.contentEl.querySelector<HTMLElement>('.markdown-preview-view') ??
      previewContainer ??
      null
    )
  }
  const cm = cmOf(view.editor)
  if (cm?.scrollDOM) return cm.scrollDOM
  return view.contentEl.querySelector<HTMLElement>('.cm-scroller') ?? null
}

export function captureScrollAnchor(view: MarkdownView): ScrollAnchor | null {
  const mode: 'source' | 'preview' = view.getMode() === 'preview' ? 'preview' : 'source'
  const scroller = getScrollContainer(view)
  if (!scroller) return null
  return { mode, scrollTop: scroller.scrollTop }
}

export function restoreScrollAnchor(view: MarkdownView, anchor: ScrollAnchor): void {
  const currentMode: 'source' | 'preview' = view.getMode() === 'preview' ? 'preview' : 'source'
  if (currentMode !== anchor.mode) return
  const scroller = getScrollContainer(view)
  if (!scroller) return
  if (typeof scroller.scrollTo === 'function') {
    scroller.scrollTo({ top: anchor.scrollTop, behavior: 'smooth' })
  } else {
    scroller.scrollTop = anchor.scrollTop
  }
}

export function scrollNoteToEdge(view: MarkdownView, edge: 'top' | 'bottom'): void {
  const scroller = getScrollContainer(view)
  if (edge === 'bottom' && view.getMode() !== 'preview') {
    const cm = cmOf(view.editor)
    if (cm) {
      cm.dispatch({
        effects: EditorView.scrollIntoView(cm.state.doc.length, { y: 'end' }),
      })
    }
  }
  if (!scroller) return
  const targetTop = edge === 'top' ? 0 : Math.max(0, scroller.scrollHeight - scroller.clientHeight)
  if (typeof scroller.scrollTo === 'function') {
    scroller.scrollTo({ top: targetTop, behavior: 'smooth' })
  } else {
    scroller.scrollTop = targetTop
  }
}

export function activeViewportState(
  view: MarkdownView,
  file: TFile,
  cache: CachedMetadata | null,
): ViewportHeadingState | null {
  if (view.getMode() === 'preview') {
    const scroller = getScrollContainer(view)
    if (!scroller) {
      const scrollLine = (view.previewMode as unknown as { getScroll?: () => number } | undefined)?.getScroll?.()
      return typeof scrollLine === 'number' && Number.isFinite(scrollLine)
        ? { line: Math.max(0, Math.floor(scrollLine)), progress: 0 }
        : null
    }
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    const progress = maxScroll > 0 ? clamp01(scroller.scrollTop / maxScroll) : 0
    const atBottom = maxScroll > 0 && scroller.scrollTop >= maxScroll - 4

    const rect = typeof scroller.getBoundingClientRect === 'function'
      ? scroller.getBoundingClientRect()
      : null
    const topThreshold = Platform.isMobile ? 132 : 96
    const threshold = rect ? (atBottom ? rect.bottom - 36 : rect.top + topThreshold) : null

    let bestLine = -1
    if (threshold !== null) {
      const sections = Array.from(scroller.querySelectorAll<HTMLElement>(SECTION_SELECTOR))
      const cacheHeadings = cache?.headings ?? []
      let headingCursor = 0
      for (const section of sections) {
        if (section.dataset?.omSourcePath !== file.path) continue
        const sRect = section.getBoundingClientRect()
        if (sRect.top > threshold) continue
        const start = Number(section.dataset.omLineStart)
        const end = Number(section.dataset.omLineEnd)
        if (!Number.isInteger(start) || !Number.isInteger(end)) continue

        if (headingCursor > 0 && (cacheHeadings[headingCursor - 1]?.position.start.line ?? -1) >= start) {
          headingCursor = 0
        }
        while (headingCursor < cacheHeadings.length && cacheHeadings[headingCursor]!.position.start.line < start) {
          headingCursor++
        }
        const sectionHeadings: NonNullable<CachedMetadata['headings']> = []
        let scan = headingCursor
        while (scan < cacheHeadings.length && cacheHeadings[scan]!.position.start.line <= end) {
          sectionHeadings.push(cacheHeadings[scan]!)
          scan++
        }
        headingCursor = scan
        if (sectionHeadings.length > 0) {
          const domHeadings = Array.from(section.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'))
            .filter(el => el.closest('.markdown-embed, .internal-embed') === null)
          if (domHeadings.length === sectionHeadings.length) {
            for (let i = 0; i < domHeadings.length; i++) {
              const hRect = domHeadings[i]!.getBoundingClientRect()
              if (hRect.top <= threshold) {
                bestLine = Math.max(bestLine, sectionHeadings[i]!.position.start.line)
              }
            }
            continue
          }
        }
        bestLine = Math.max(bestLine, start)
      }
    }

    if (bestLine >= 0) {
      if (atBottom && cache?.headings?.length) {
        const last = cache.headings[cache.headings.length - 1]
        if (last && bestLine < last.position.start.line && progress >= 0.99) {
          bestLine = last.position.start.line
        }
      }
      return { line: bestLine, progress }
    }

    const fallbackScroll = (view.previewMode as unknown as { getScroll?: () => number } | undefined)?.getScroll?.()
    if (typeof fallbackScroll === 'number' && Number.isFinite(fallbackScroll)) {
      return { line: Math.max(0, Math.floor(fallbackScroll)), progress }
    }
    return { line: 0, progress }
  }

  const cm = cmOf(view.editor)
  if (cm && cm.scrollDOM) {
    const scroller = cm.scrollDOM
    const scrollTop = scroller.scrollTop
    const clientHeight = scroller.clientHeight
    const maxScroll = Math.max(0, scroller.scrollHeight - clientHeight)
    const progress = maxScroll > 0 ? clamp01(scrollTop / maxScroll) : 0
    if (scrollTop <= 2) return { line: 0, progress }
    const atBottom = maxScroll > 0 && scrollTop >= maxScroll - 4
    const topProbe = Platform.isMobile ? 132 : 96
    const probeHeight = atBottom
      ? Math.max(0, scrollTop + clientHeight * 0.85)
      : Math.max(0, scrollTop + Math.min(topProbe, Math.max(40, clientHeight * 0.22)))
    try {
      const block = cm.lineBlockAtHeight(probeHeight)
      const line = cm.state.doc.lineAt(block.from).number - 1
      return { line, progress }
    } catch {
      // Fallback if CM6 geometry is not yet measured
    }
  }

  const cursorLine = view.editor?.getCursor?.()?.line
  return typeof cursorLine === 'number' ? { line: cursorLine, progress: 0 } : null
}

/**
 * Dual-mode note scroll & temporary line/heading highlighter shared by
 * DocumentBridge and FloatingTocWidget. Never steals editor focus.
 */
export class NoteRevealer {
  private highlightedFile: TFile | null = null
  private highlightedEditor: EditorView | null = null
  private highlightedPreview: HTMLElement | null = null
  private previewObserver: MutationObserver | null = null
  private previewRevealFrame: number | null = null
  private previewRevealTimeout: number | null = null
  private previewWin: Window | null = null
  private fadeTimer: number | null = null
  private fadeWin: Window | null = null
  private previewRevealToken = 0

  constructor(private readonly app: App) {}

  revealInView(
    view: MarkdownView,
    file: TFile,
    line: number,
    options: RevealOptions = {},
  ): void {
    this.clear()
    const align = options.align ?? 'center'
    const win = winOf(view.contentEl)

    if (view.getMode() === 'preview') {
      this.revealInPreview(view, file, line, align === 'top' ? 'start' : 'center', options.autoFadeMs, win)
      return
    }

    const cm = cmOf(view.editor)
    if (cm) {
      const topMargin = Platform.isMobile ? 108 : 72
      revealAndHighlight(cm, line, align === 'top' ? 'start' : 'center', align === 'top' ? topMargin : 0)
      this.highlightedFile = file
      this.highlightedEditor = cm
      this.scheduleFade(options.autoFadeMs, win)
    } else if (view.editor && typeof view.editor.scrollIntoView === 'function') {
      view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, align !== 'top')
    }
  }

  revealEditorLine(file: TFile, editor: Editor, line: number): void {
    this.clear()
    const cm = cmOf(editor)
    if (!cm) return
    revealAndHighlight(cm, line)
    this.highlightedFile = file
    this.highlightedEditor = cm
  }

  clear(): void {
    this.cancelFade()
    this.cancelPendingPreviewReveal()
    clearPreviewHighlight(this.highlightedPreview)
    this.highlightedPreview = null

    const file = this.highlightedFile
    const cachedCm = this.highlightedEditor
    this.highlightedFile = null
    this.highlightedEditor = null

    if (file) {
      const editor = this.editorFor(file)
      const cm = editor ? cmOf(editor) : cachedCm
      if (cm) clearHighlight(cm)
    } else if (cachedCm) {
      clearHighlight(cachedCm)
    }
  }

  dispose(): void {
    this.clear()
  }

  private scheduleFade(autoFadeMs: number | undefined, win: Window | null): void {
    if (!autoFadeMs || autoFadeMs <= 0 || !win) return
    this.fadeWin = win
    this.fadeTimer = win.setTimeout(() => {
      this.fadeTimer = null
      this.fadeWin = null
      this.clear()
    }, autoFadeMs)
  }

  private cancelFade(): void {
    if (this.fadeTimer !== null) {
      const win = this.fadeWin ?? (typeof window !== 'undefined' ? window : null)
      win?.clearTimeout(this.fadeTimer)
      this.fadeTimer = null
      this.fadeWin = null
    }
  }

  private revealInPreview(
    view: MarkdownView,
    file: TFile,
    line: number,
    block: ScrollLogicalPosition,
    autoFadeMs: number | undefined,
    win: Window | null,
  ): void {
    const preview = view.previewMode
    const token = this.previewRevealToken

    const reveal = (): boolean => {
      if (token !== this.previewRevealToken) return false
      const cache = this.app.metadataCache?.getFileCache?.(file) ?? null
      const target = revealPreviewLine(preview, cache, file.path, line, block)
      if (!target) return false
      this.highlightedPreview = target
      this.cancelPendingPreviewReveal()
      this.scheduleFade(autoFadeMs, win)
      return true
    }

    if (reveal()) return

    const attempt = (): void => {
      this.previewRevealFrame = null
      if (token !== this.previewRevealToken) return
      if (view.file !== file || view.getMode() !== 'preview' || !view.containerEl?.isShown?.()) {
        this.cancelPendingPreviewReveal()
        return
      }
      reveal()
    }
    const queueAttempt = (): void => {
      if (token !== this.previewRevealToken || this.previewRevealFrame !== null || !win) return
      this.previewRevealFrame = win.requestAnimationFrame(attempt)
    }

    if (typeof MutationObserver !== 'undefined' && preview?.containerEl) {
      this.previewObserver = new MutationObserver(queueAttempt)
      this.previewObserver.observe(preview.containerEl, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-om-line-start', 'data-om-line-end', 'data-om-source-path'],
      })
    }
    this.previewWin = win
    if (win) {
      this.previewRevealTimeout = win.setTimeout(() => {
        if (token === this.previewRevealToken) this.cancelPendingPreviewReveal()
      }, PREVIEW_REVEAL_TIMEOUT_MS)
    }

    preview?.applyScroll?.(line)
    queueAttempt()
  }

  private cancelPendingPreviewReveal(): void {
    this.previewRevealToken++
    this.previewObserver?.disconnect()
    this.previewObserver = null
    if (this.previewRevealFrame !== null || this.previewRevealTimeout !== null) {
      const win = this.previewWin ?? (typeof window !== 'undefined' ? window : null)
      if (this.previewRevealFrame !== null) win?.cancelAnimationFrame(this.previewRevealFrame)
      if (this.previewRevealTimeout !== null) win?.clearTimeout(this.previewRevealTimeout)
    }
    this.previewRevealFrame = null
    this.previewRevealTimeout = null
    this.previewWin = null
  }

  private editorFor(file: TFile): Editor | null {
    const leaves = this.app.workspace?.getLeavesOfType?.('markdown')
    if (!leaves) return null
    for (const leaf of leaves) {
      const view = leaf.view
      if (view instanceof MarkdownView && view.file === file &&
          leaf.getViewState?.().state?.['file'] === file.path) return view.editor
    }
    return null
  }
}
