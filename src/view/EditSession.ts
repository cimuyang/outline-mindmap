import { planEdit, resolveAt, type EditIntent, type EditOutcome } from '../core/tree'
import type { EditPlan, MindNode, MindTree, ParseOptions } from '../core/types'
import type { Box, LayoutResult } from '../layout/types'
import type { Canvas } from './Canvas'
import type { CommitNext, InlineEditor } from './Editor'

export const DRAFT_ID = '__draft__'

export interface Session {
  node: MindNode
  intent: EditIntent
  draft: boolean
  originalText: string
  returnTo: string | null
}

export interface EditSessionHooks {
  canEdit: () => boolean
  historyBusy: () => number
  hasFile: () => boolean
  tree: () => MindTree | null
  boxes: () => LayoutResult
  focusId: () => string | null
  setSelection: (id: string | null) => void
  nodeById: (id: string | null) => MindNode | undefined
  clearSelectionId: (id: string) => void
  clearManualCollapsed: (id: string) => void
  parseOptions: () => ParseOptions
  editor: () => InlineEditor | undefined
  editorBox?: (id: string, box: Box) => Box
  canvas: () => Canvas | undefined
  ensureVisible?: (box: Box) => void
  prepareForEdit?: (box: Box) => void
  onSessionChange?: () => void
  draw: () => void
  select: (id: string) => void
  reveal: (id: string | null) => void
  flushPending: () => void
  applyEdit: (plan: EditPlan, locate: (t: MindTree) => MindNode | null, expectedText: string) => MindNode | null
  report: (err: unknown) => void
}

function makeDraft(parent: MindNode, index: number, depth = parent.depth + 1): MindNode {
  const draft: MindNode = {
    id: DRAFT_ID,
    text: '',
    depth,
    kind: 'heading',
    children: [],
    parent,
    titleLine: -1,
    bodyEnd: -1,
    blockStart: -1,
    blockEnd: -1,
    collapsed: false,
  }
  parent.children.splice(index, 0, draft)
  return draft
}

/**
 * Coordinates inline node creation (draft placement/teardown) and heading/list renaming.
 */
export class EditSession {
  current: Session | null = null

  constructor(private readonly hooks: EditSessionHooks) {}

  beginDraft(intent: EditIntent): void {
    if (!this.hooks.canEdit() || this.hooks.historyBusy()) return
    const tree = this.hooks.tree()
    if (!tree || !this.hooks.hasFile() || this.current) return

    let parent: MindNode | null = null
    let index = 0
    let depth = 1
    if (intent.type === 'sibling') {
      const ref = tree.byId.get(intent.refId)
      if (!ref?.parent) return
      parent = ref.parent
      index = parent.children.indexOf(ref) + 1
      depth = ref.depth
    } else if (intent.type === 'child') {
      parent = intent.parentId === null ? tree.root : (tree.byId.get(intent.parentId) ?? null)
      if (!parent) return
      parent.collapsed = false
      this.hooks.clearManualCollapsed(parent.id)
      index = intent.marker ? 0 : parent.children.length
      depth = parent.depth + 1
    } else if (intent.type === 'root') {
      depth = Math.min(6, Math.max(1, Math.round(intent.level ?? 1)))
      let cur: MindNode = tree.root
      while (cur.children.length > 0) {
        const last: MindNode = cur.children[cur.children.length - 1]!
        if (last.depth >= depth) break
        cur = last
      }
      cur.collapsed = false
      this.hooks.clearManualCollapsed(cur.id)
      parent = cur
      index = cur.children.length
    } else {
      return
    }

    const draft = makeDraft(parent, index, depth)
    tree.byId.set(DRAFT_ID, draft)
    this.current = {
      node: draft,
      intent,
      draft: true,
      originalText: '',
      returnTo: this.hooks.focusId(),
    }
    this.openEditor(draft, '')
    this.hooks.onSessionChange?.()
  }

  beginRename(id: string): void {
    if (!this.hooks.canEdit() || this.hooks.historyBusy()) return
    const tree = this.hooks.tree()
    if (!tree || !this.hooks.hasFile() || this.current) return
    const node = tree.byId.get(id)
    if (!node || node.depth === 0) return
    this.current = {
      node,
      intent: { type: 'rename', id },
      draft: false,
      originalText: node.text,
      returnTo: id,
    }
    this.openEditor(node, node.text)
    this.hooks.onSessionChange?.()
  }

  readonly onInput = (text: string): void => {
    if (!this.hooks.canEdit()) return
    const s = this.current
    if (!s) return
    s.node.text = text
    this.hooks.draw()
    const box: Box | undefined = this.hooks.boxes().get(s.node.id)
    if (box) {
      const targetBox = this.hooks.editorBox ? this.hooks.editorBox(s.node.id, box) : box
      this.hooks.editor()?.place(targetBox)
      if (this.hooks.ensureVisible) this.hooks.ensureVisible(box)
      else this.hooks.canvas()?.ensureVisible(box)
    }
  }

  readonly onCommit = (text: string, next: CommitNext): void => {
    if (!this.hooks.canEdit()) {
      this.cancel()
      this.hooks.flushPending()
      return
    }
    const s = this.current
    if (!s) return
    const value = text.trim()

    if (s.draft && value === '' && next === 'none') {
      this.onCancel()
      return
    }

    this.hooks.editor()?.stop()
    this.current = null

    const committed = this.commit(s, value)
    this.hooks.canvas()?.focus()

    if (committed && next !== 'none') {
      this.beginDraft(
        next === 'sibling'
          ? { type: 'sibling', refId: committed }
          : { type: 'child', parentId: committed },
      )
      return
    }
    if (committed) this.hooks.select(committed)
    this.hooks.flushPending()
    this.hooks.onSessionChange?.()
  }

  readonly onCancel = (): void => {
    this.cancel()
    this.hooks.canvas()?.focus()
    this.hooks.flushPending()
  }

  cancel(): void {
    const s = this.current
    this.current = null
    this.hooks.editor()?.stop()
    if (!s) return
    if (s.draft) this.detachDraft(s.node)
    else s.node.text = s.originalText
    this.hooks.setSelection(s.returnTo !== null && this.hooks.nodeById(s.returnTo) ? s.returnTo : null)
    this.hooks.draw()
    this.hooks.onSessionChange?.()
  }

  private openEditor(node: MindNode, text: string): void {
    this.hooks.setSelection(node.id)
    this.hooks.draw()
    const box = this.hooks.boxes().get(node.id)
    if (!box) {
      this.cancel()
      return
    }
    if (this.hooks.prepareForEdit) this.hooks.prepareForEdit(box)
    else if (this.hooks.ensureVisible) this.hooks.ensureVisible(box)
    else this.hooks.canvas()?.ensureVisible(box)
    const targetBox = this.hooks.editorBox ? this.hooks.editorBox(node.id, box) : box
    const isCardHeader = targetBox.h !== box.h
    this.hooks.editor()?.start(targetBox, text, node.kind === 'heading' ? node.depth : 0, isCardHeader)
  }

  private commit(s: Session, text: string): string | null {
    const tree = this.hooks.tree()
    if (!tree || !this.hooks.hasFile()) return null
    if (s.draft) this.detachDraft(s.node)
    else s.node.text = s.originalText

    let outcome: EditOutcome
    try {
      outcome = planEdit(tree, s.intent, text, this.hooks.parseOptions())
    } catch (err) {
      this.hooks.report(err)
      this.hooks.draw()
      return null
    }
    const node = this.hooks.applyEdit(outcome.plan, t => resolveAt(t, outcome.parentId, outcome.index), text.trim())
    if (node) {
      this.hooks.setSelection(node.id)
      this.hooks.draw()
      this.hooks.reveal(node.id)
    }
    return node?.id ?? null
  }

  private detachDraft(draft: MindNode): void {
    const parent = draft.parent
    if (parent) {
      const i = parent.children.indexOf(draft)
      if (i >= 0) parent.children.splice(i, 1)
    }
    draft.parent = null
    this.hooks.tree()?.byId.delete(DRAFT_ID)
    this.hooks.clearSelectionId(DRAFT_ID)
  }
}
