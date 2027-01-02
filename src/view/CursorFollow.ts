import { MarkdownView, type App, type Component, type TFile } from 'obsidian'
import type { MindNode, MindTree } from '../core/types'
import { activeViewportState, getScrollContainer } from '../doc/reveal'

export interface CursorFollowHooks {
  app: App
  owner: Component
  doc: () => Document
  win: () => Window
  enabled: () => boolean
  canFollow: () => boolean
  file: () => TFile | null
  tree: () => MindTree | null
  onFollowNode: (nodeId: string, shouldPan: boolean) => void
}

/**
 * Gently syncs editor cursor position (source/live preview) AND reading-mode scroll
 * across main and pop-out windows -> mindmap selection without stealing focus.
 * Initial opens & layout changes update selection silently without hijacking viewport memory.
 */
export class CursorFollow {
  private timer: number | undefined
  private lastNodeId: string | null = null
  private lastLine: number | null = null
  private pendingPan = false
  private quietPanUntil = 0
  private unbindDom: (() => void) | null = null
  private boundView: MarkdownView | null = null
  private boundMode: string | null = null
  private boundScroller: HTMLElement | null = null

  private readonly scheduleSilent = (): void => {
    if (!this.hooks.enabled() || !this.hooks.canFollow()) return
    const win = this.hooks.win()
    if (this.timer !== undefined) win.clearTimeout(this.timer)
    this.timer = win.setTimeout(() => {
      this.timer = undefined
      this.syncNow()
    }, 120)
  }

  private readonly scheduleUser = (): void => {
    if (!this.hooks.enabled() || !this.hooks.canFollow()) return
    if (Date.now() >= this.quietPanUntil) this.pendingPan = true
    const win = this.hooks.win()
    if (this.timer !== undefined) win.clearTimeout(this.timer)
    this.timer = win.setTimeout(() => {
      this.timer = undefined
      this.syncNow()
    }, 120)
  }

  constructor(private readonly hooks: CursorFollowHooks) {
    const onWorkspaceChange = (): void => {
      this.rebindTarget()
      this.scheduleSilent()
    }

    hooks.owner.registerEvent(hooks.app.workspace.on('active-leaf-change', onWorkspaceChange))
    hooks.owner.registerEvent(hooks.app.workspace.on('file-open', onWorkspaceChange))
    hooks.owner.registerEvent(hooks.app.workspace.on('layout-change', onWorkspaceChange))
    hooks.owner.register(() => this.reset())

    const doc = hooks.doc()
    if (doc && typeof doc.addEventListener === 'function') {
      hooks.owner.registerDomEvent(doc, 'selectionchange', this.scheduleUser)
      hooks.owner.registerDomEvent(doc, 'keyup', this.scheduleUser)
    }
    this.rebindTarget()
  }

  suppressPanFor(ms: number): void {
    this.quietPanUntil = Math.max(this.quietPanUntil, Date.now() + ms)
    this.pendingPan = false
  }

  reset(): void {
    this.lastNodeId = null
    this.lastLine = null
    this.pendingPan = false
    if (this.timer !== undefined) {
      this.hooks.win().clearTimeout(this.timer)
      this.timer = undefined
    }
    this.unbindTarget()
  }

  private unbindTarget(): void {
    this.unbindDom?.()
    this.unbindDom = null
    this.boundView = null
    this.boundMode = null
    this.boundScroller = null
  }

  private resolveTargetView(file: TFile): MarkdownView | null {
    const active = this.hooks.app.workspace.getActiveViewOfType(MarkdownView)
    if (active && active.file === file) return active
    const leaves = this.hooks.app.workspace.getLeavesOfType?.('markdown') ?? []
    for (const leaf of leaves) {
      const view = leaf.view
      if (view instanceof MarkdownView && view.file === file && view.containerEl?.isShown?.() !== false) {
        return view
      }
    }
    return null
  }

  private rebindTarget(): void {
    const file = this.hooks.file()
    const view = file ? this.resolveTargetView(file) : null
    if (!view) {
      this.unbindTarget()
      return
    }
    const mode = view.getMode()
    const scroller = mode === 'preview' ? getScrollContainer(view) : null
    if (this.boundView === view && this.boundMode === mode && this.boundScroller === scroller) return

    this.unbindTarget()
    this.boundView = view
    this.boundMode = mode
    this.boundScroller = scroller

    const cleanups: Array<() => void> = []
    if (mode === 'preview') {
      if (scroller && typeof scroller.addEventListener === 'function') {
        scroller.addEventListener('scroll', this.scheduleUser, { passive: true })
        cleanups.push(() => scroller.removeEventListener('scroll', this.scheduleUser))
      }
    } else {
      const targetDoc = view.contentEl?.ownerDocument
      if (targetDoc && targetDoc !== this.hooks.doc() && typeof targetDoc.addEventListener === 'function') {
        targetDoc.addEventListener('selectionchange', this.scheduleUser)
        targetDoc.addEventListener('keyup', this.scheduleUser)
        cleanups.push(() => {
          targetDoc.removeEventListener('selectionchange', this.scheduleUser)
          targetDoc.removeEventListener('keyup', this.scheduleUser)
        })
      }
    }
    this.unbindDom = () => {
      for (const fn of cleanups) fn()
    }
  }

  private syncNow(): void {
    if (!this.hooks.enabled() || !this.hooks.canFollow()) return
    const file = this.hooks.file()
    const tree = this.hooks.tree()
    if (!file || !tree) return
    this.rebindTarget()
    const view = this.boundView ?? this.resolveTargetView(file)
    if (!view || view.file !== file) return

    let line: number | undefined
    if (view.getMode() === 'preview') {
      const cache = this.hooks.app.metadataCache?.getFileCache?.(file) ?? null
      line = activeViewportState(view, file, cache)?.line
    } else {
      line = view.editor?.getCursor?.()?.line
    }
    if (typeof line !== 'number') return

    const allowPan =
      this.pendingPan &&
      Date.now() >= this.quietPanUntil &&
      this.lastLine !== null &&
      line !== this.lastLine
    this.pendingPan = false
    this.lastLine = line

    let match: MindNode | null = null
    for (const node of tree.byId.values()) {
      if (node.titleLine < 0 || node.viewHidden) continue
      if (node.titleLine <= line && (!match || node.titleLine > match.titleLine)) {
        match = node
      }
    }
    if (!match || match.id === this.lastNodeId) return
    this.lastNodeId = match.id
    this.hooks.onFollowNode(match.id, allowPan)
  }
}
