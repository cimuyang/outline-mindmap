import { MarkdownView, type App, type Component, type TFile } from 'obsidian'
import type { MindNode, MindTree } from '../core/types'

export interface CursorFollowHooks {
  app: App
  owner: Component
  doc: () => Document
  win: () => Window
  enabled: () => boolean
  canFollow: () => boolean
  file: () => TFile | null
  tree: () => MindTree | null
  onFollowNode: (nodeId: string) => void
}

/**
 * Gently syncs editor cursor position -> mindmap selection without ever stealing editor focus.
 */
export class CursorFollow {
  private timer: number | undefined
  private lastNodeId: string | null = null

  constructor(private readonly hooks: CursorFollowHooks) {
    const schedule = (): void => {
      if (!this.hooks.enabled() || !this.hooks.canFollow()) return
      const win = this.hooks.win()
      if (this.timer !== undefined) win.clearTimeout(this.timer)
      this.timer = win.setTimeout(() => {
        this.timer = undefined
        this.syncNow()
      }, 120)
    }

    hooks.owner.registerEvent(hooks.app.workspace.on('active-leaf-change', schedule))
    const doc = hooks.doc()
    if (doc && typeof doc.addEventListener === 'function') {
      hooks.owner.registerDomEvent(doc, 'selectionchange', schedule)
      hooks.owner.registerDomEvent(doc, 'keyup', schedule)
    }
  }

  reset(): void {
    this.lastNodeId = null
    if (this.timer !== undefined) {
      this.hooks.win().clearTimeout(this.timer)
      this.timer = undefined
    }
  }

  private syncNow(): void {
    if (!this.hooks.enabled() || !this.hooks.canFollow()) return
    const file = this.hooks.file()
    const tree = this.hooks.tree()
    if (!file || !tree) return
    const view = this.hooks.app.workspace.getActiveViewOfType(MarkdownView)
    if (!view || view.file !== file || view.getMode() !== 'source') return
    const line = view.editor?.getCursor()?.line
    if (typeof line !== 'number') return

    let match: MindNode | null = null
    for (const node of tree.byId.values()) {
      if (node.titleLine < 0 || node.viewHidden) continue
      if (node.titleLine <= line && (!match || node.titleLine > match.titleLine)) {
        match = node
      }
    }
    if (!match || match.id === this.lastNodeId) return
    this.lastNodeId = match.id
    this.hooks.onFollowNode(match.id)
  }
}
