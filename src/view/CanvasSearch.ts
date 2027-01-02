import { setIcon } from 'obsidian'
import type { MindNode, MindTree } from '../core/types'
import { t } from '../i18n'
import { plainText } from './inline'

export interface CanvasSearchHooks {
  tree: () => MindTree | null
  focusRootId?: () => string | null
  bodyTextFor?: (node: MindNode) => string
  onRevealNode?: (id: string) => void
  onChange: (matches: ReadonlyMap<string, readonly string[]>, focusId: string | null) => void
  onClose: () => void
}

/**
 * Lightweight Spotlight-style in-canvas search (Mod+F).
 * Searches both visible and folded nodes, auto-expands ancestors of the active hit,
 * and delegates highlight rendering to NodeRenderer.
 */
export class CanvasSearch {
  readonly el: HTMLElement
  private readonly input: HTMLInputElement
  private readonly countEl: HTMLElement
  private openState = false
  private query = ''
  private hits: string[] = []
  private index = -1

  constructor(host: HTMLElement, private readonly hooks: CanvasSearchHooks) {
    this.el = host.createDiv({ cls: 'om-canvas-search is-hidden' })
    const icon = this.el.createSpan({ cls: 'om-canvas-search-icon' })
    setIcon(icon, 'search')

    this.input = this.el.createEl('input', {
      cls: 'om-canvas-search-input',
      attr: { type: 'text', placeholder: t('search.placeholder') },
    })
    this.countEl = this.el.createSpan({ cls: 'om-canvas-search-count' })

    const addBtn = (iconName: string, label: string, onClick: () => void) => {
      const btn = this.el.createEl('button', { cls: 'om-canvas-search-btn' })
      btn.type = 'button'
      btn.setAttribute('aria-label', label)
      setIcon(btn, iconName)
      btn.addEventListener('pointerdown', e => e.preventDefault())
      btn.addEventListener('click', onClick)
      return btn
    }
    addBtn('chevron-up', t('search.prev'), () => this.step(-1))
    addBtn('chevron-down', t('search.next'), () => this.step(1))
    addBtn('x', t('search.close'), () => this.close())

    this.el.addEventListener('keydown', e => {
      e.stopPropagation()
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        this.close()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        this.step(e.shiftKey ? -1 : 1)
      }
    })
    this.input.addEventListener('input', () => {
      this.query = this.input.value
      this.evaluate(true)
    })
  }

  get active(): boolean {
    return this.openState
  }

  open(): void {
    this.openState = true
    this.el.removeClass('is-hidden')
    this.input.focus({ preventScroll: true })
    this.input.select()
    if (this.query) this.evaluate(false)
  }

  close(): void {
    if (!this.openState) return
    this.openState = false
    this.el.addClass('is-hidden')
    this.hits = []
    this.index = -1
    this.hooks.onChange(new Map(), null)
    this.hooks.onClose()
  }

  refresh(): void {
    if (this.openState) this.evaluate(false)
  }

  destroy(): void {
    this.el.remove()
  }

  private step(delta: number): void {
    if (!this.hits.length) return
    this.index = (this.index + delta + this.hits.length) % this.hits.length
    this.updateCount()
    const targetId = this.hits[this.index] ?? null
    if (targetId) this.expandAncestors(targetId)
    this.hooks.onChange(this.buildHighlights(), targetId)
  }

  private evaluate(jumpToFirst: boolean): void {
    const tree = this.hooks.tree()
    const needle = this.query.trim().toLowerCase()
    this.hits = []
    const includeHidden = typeof this.hooks.onRevealNode === 'function'
    if (tree && needle) {
      const check = (node: MindNode): void => {
        if (!includeHidden && node.viewHidden) return
        const titleHit = plainText(node.text).toLowerCase().includes(needle)
        const bodyHit = !titleHit && Boolean(this.hooks.bodyTextFor?.(node)?.toLowerCase().includes(needle))
        if (titleHit || bodyHit) {
          this.hits.push(node.id)
        }
      }
      const walk = (node: MindNode): void => {
        for (const child of node.children) {
          check(child)
          walk(child)
        }
      }
      const focusId = this.hooks.focusRootId?.()
      const focused = focusId ? tree.byId.get(focusId) : undefined
      if (focused) {
        check(focused)
        walk(focused)
      } else {
        walk(tree.root)
      }
    }

    if (this.hits.length === 0) {
      this.index = -1
    } else if (jumpToFirst || this.index < 0 || this.index >= this.hits.length) {
      this.index = 0
    }
    this.updateCount()

    const focusId = this.index >= 0 ? (this.hits[this.index] ?? null) : null
    if (focusId) this.expandAncestors(focusId)
    this.hooks.onChange(this.buildHighlights(), focusId)
  }

  private expandAncestors(id: string): void {
    const tree = this.hooks.tree()
    const node = tree?.byId.get(id)
    if (!node) return
    for (let p = node.parent; p && p.depth > 0; p = p.parent) p.collapsed = false
    this.hooks.onRevealNode?.(id)
  }

  private buildHighlights(): Map<string, string[]> {
    const map = new Map<string, string[]>()
    const tree = this.hooks.tree()
    const needle = this.query.trim().toLowerCase()
    if (!tree || !needle) return map
    for (const id of this.hits) {
      const node = tree.byId.get(id)
      if (!node) continue
      const visible = plainText(node.text)
      const terms = new Set<string>()
      let pos = 0
      const lower = visible.toLowerCase()
      while ((pos = lower.indexOf(needle, pos)) >= 0) {
        terms.add(visible.slice(pos, pos + needle.length))
        pos += needle.length
      }
      map.set(id, [...terms])
    }
    return map
  }

  private updateCount(): void {
    if (!this.query.trim()) {
      this.countEl.setText('')
      return
    }
    this.countEl.setText(this.hits.length > 0 ? t('search.count', this.index + 1, this.hits.length) : t('search.empty'))
  }
}
