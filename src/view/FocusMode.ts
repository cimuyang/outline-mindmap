import { setIcon } from 'obsidian'
import type { MindNode, MindTree } from '../core/types'
import { t } from '../i18n'
import { plainText } from './inline'

export interface FocusModeHooks {
  tree: () => MindTree | null
  noteTitle: () => string
  onChange: () => void
}

/**
 * Focus / Hoist Subtree mode: isolates a single branch on the canvas with a clean
 * top breadcrumb bar. Pure view projection — never touches Markdown files.
 */
export class FocusMode {
  readonly el: HTMLElement
  private focusRootId: string | null = null

  constructor(host: HTMLElement, private readonly hooks: FocusModeHooks) {
    this.el = host.createDiv({ cls: 'om-focus-bar is-hidden' })
  }

  get rootId(): string | null {
    return this.focusRootId
  }

  get active(): boolean {
    return this.focusRootId !== null
  }

  enter(id: string): boolean {
    const tree = this.hooks.tree()
    const node = tree?.byId.get(id)
    if (!node || node.depth === 0) return false
    this.focusRootId = id
    node.collapsed = false
    this.render()
    this.hooks.onChange()
    return true
  }

  exit(notify = true): void {
    if (this.focusRootId === null) return
    this.focusRootId = null
    this.render()
    if (notify) this.hooks.onChange()
  }

  sync(): void {
    if (this.focusRootId === null) return
    const tree = this.hooks.tree()
    if (!tree || !tree.byId.has(this.focusRootId)) {
      this.focusRootId = null
    }
    this.render()
  }

  destroy(): void {
    this.el.remove()
  }

  private render(): void {
    this.el.empty()
    const tree = this.hooks.tree()
    const node = this.focusRootId ? tree?.byId.get(this.focusRootId) : undefined
    if (!node) {
      this.el.addClass('is-hidden')
      return
    }
    this.el.removeClass('is-hidden')

    const chain: MindNode[] = []
    let cur: MindNode | null = node
    while (cur && cur.depth > 0) {
      chain.push(cur)
      cur = cur.parent
    }
    chain.reverse()

    const rootBtn = this.el.createEl('button', {
      cls: 'om-focus-crumb',
      text: this.hooks.noteTitle() || t('focus.root'),
    })
    rootBtn.type = 'button'
    rootBtn.addEventListener('pointerdown', e => e.preventDefault())
    rootBtn.addEventListener('click', () => this.exit())

    const visibleChain: Array<MindNode | 'ellipsis'> = chain.length > 3
      ? [chain[0]!, 'ellipsis', chain[chain.length - 2]!, chain[chain.length - 1]!]
      : chain

    for (const entry of visibleChain) {
      this.el.createSpan({ cls: 'om-focus-sep', text: '›' })
      if (entry === 'ellipsis') {
        this.el.createSpan({ cls: 'om-focus-ellipsis', text: '…' })
        continue
      }
      const isCurrent = entry === chain[chain.length - 1]
      const label = plainText(entry.text) || '...'
      if (isCurrent) {
        this.el.createSpan({ cls: 'om-focus-crumb is-current', text: label })
      } else {
        const btn = this.el.createEl('button', { cls: 'om-focus-crumb', text: label })
        btn.type = 'button'
        btn.addEventListener('pointerdown', e => e.preventDefault())
        btn.addEventListener('click', () => this.enter(entry.id))
      }
    }

    const closeBtn = this.el.createEl('button', { cls: 'om-focus-exit' })
    closeBtn.type = 'button'
    closeBtn.setAttribute('aria-label', t('focus.exit'))
    setIcon(closeBtn, 'x')
    closeBtn.addEventListener('pointerdown', e => e.preventDefault())
    closeBtn.addEventListener('click', () => this.exit())
  }
}
