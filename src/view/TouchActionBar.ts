import { Component, setIcon } from 'obsidian'
import { t } from '../i18n'
import type { CommitNext } from './Editor'

export interface TouchBarState {
  visible: boolean
  editing: boolean
  locked: boolean
  forcedLock: boolean
  hasFile: boolean
  selectedDepth: number | null
  nodeBodyEnabled: boolean
  selectedHasBody: boolean
  selectedHasChildren?: boolean
  selectedCollapsed?: boolean
  hiddenByOverlay: boolean
}

export interface TouchBarHooks {
  onEdit: () => void
  onAddChild: () => void
  onAddSibling: () => void
  onAddRoot: () => void
  onOpenBody: () => void
  onFocusBranch: () => void
  onToggleCollapse?: () => void
  onMoreMenu: (anchor: DOMRect) => void
  onUnlock: () => void
  onUndo: () => void
  onRedo: () => void
  onCommitEdit: (next: CommitNext) => void
  onCancelEdit: () => void
}

/**
 * Adaptive bottom glass pill bar for touch/mobile devices.
 * Gives single-tap access to edit, add child/sibling, body card, focus, undo/redo,
 * and unlock discovery without cluttering desktop mouse workflows.
 */
export class TouchActionBar extends Component {
  readonly el: HTMLElement
  private lastKey = ''
  private editing = false

  constructor(host: HTMLElement, private readonly hooks: TouchBarHooks) {
    super()
    this.load()
    this.el = host.createDiv({ cls: 'om-touch-bar is-hidden' })
    this.el.setAttribute('role', 'toolbar')
    this.registerDomEvent(this.el, 'pointerdown', e => {
      e.stopPropagation()
      if (this.editing) e.preventDefault()
    })
    this.registerDomEvent(this.el, 'click', e => e.stopPropagation())
  }

  update(state: TouchBarState): void {
    this.editing = state.editing
    const hasChildren = state.selectedHasChildren ?? false
    const collapsed = state.selectedCollapsed ?? false
    const key = [
      state.visible,
      state.editing,
      state.locked,
      state.forcedLock,
      state.hasFile,
      state.selectedDepth ?? 'null',
      state.nodeBodyEnabled,
      state.selectedHasBody,
      hasChildren,
      collapsed,
      state.hiddenByOverlay,
    ].join('|')
    if (key === this.lastKey) return
    this.lastKey = key

    this.el.empty()
    const shouldHide =
      !state.visible ||
      state.hiddenByOverlay ||
      !state.hasFile ||
      (state.locked && state.selectedDepth === null)
    if (shouldHide) {
      this.el.addClass('is-hidden')
      this.el.setAttribute('aria-hidden', 'true')
      return
    }
    this.el.removeClass('is-hidden')
    this.el.removeAttribute?.('aria-hidden')

    if (state.editing) {
      this.addBtn('plus', t('touch.sibling'), () => this.hooks.onCommitEdit('sibling'))
      this.addBtn('corner-down-right', t('touch.child'), () => this.hooks.onCommitEdit('child'))
      this.el.createSpan({ cls: 'om-touch-sep', attr: { 'aria-hidden': 'true' } })
      this.addBtn('x', t('touch.cancel'), () => this.hooks.onCancelEdit(), 'muted')
      this.addBtn('check', t('touch.done'), () => this.hooks.onCommitEdit('none'), 'accent')
      return
    }

    if (state.selectedDepth === null) {
      this.addBtn('undo-2', t('menu.undo'), () => this.hooks.onUndo())
      this.addBtn('redo-2', t('menu.redo'), () => this.hooks.onRedo())
      this.el.createSpan({ cls: 'om-touch-sep', attr: { 'aria-hidden': 'true' } })
      this.addBtn('plus', t('touch.newHeading'), () => this.hooks.onAddRoot(), 'accent')
      return
    }

    if (state.locked) {
      if (!state.forcedLock) {
        this.addBtn('lock-open', t('touch.unlock'), () => this.hooks.onUnlock(), 'accent')
      } else {
        this.addStaticBadge('lock', t('touch.readOnly'))
      }
      if (state.selectedDepth > 0 && state.nodeBodyEnabled && state.selectedHasBody) {
        this.addBtn('file-text', t('touch.body'), () => this.hooks.onOpenBody())
      }
      if (state.selectedDepth > 0) {
        this.addBtn('focus', t('touch.focus'), () => this.hooks.onFocusBranch())
      }
      if (state.selectedDepth > 0 && hasChildren && this.hooks.onToggleCollapse) {
        this.addBtn(
          collapsed ? 'chevrons-up-down' : 'chevrons-down-up',
          t(collapsed ? 'touch.expand' : 'touch.collapse'),
          () => this.hooks.onToggleCollapse?.(),
        )
      }
      const more = this.addBtn('ellipsis', t('touch.more'), () => {
        this.hooks.onMoreMenu(more.getBoundingClientRect())
      }, 'default', true)
      return
    }

    if (state.selectedDepth === 0) {
      this.addBtn('plus', t('touch.newHeading'), () => this.hooks.onAddRoot(), 'accent')
      const more = this.addBtn('ellipsis', t('touch.more'), () => {
        this.hooks.onMoreMenu(more.getBoundingClientRect())
      })
      return
    }

    this.addBtn('pencil', t('touch.edit'), () => this.hooks.onEdit(), 'accent')
    this.addBtn('corner-down-right', t('touch.child'), () => this.hooks.onAddChild())
    this.addBtn('plus', t('touch.sibling'), () => this.hooks.onAddSibling())
    if (state.nodeBodyEnabled) {
      this.addBtn('file-text', t('touch.body'), () => this.hooks.onOpenBody())
    } else {
      this.addBtn('focus', t('touch.focus'), () => this.hooks.onFocusBranch())
    }
    if (hasChildren && this.hooks.onToggleCollapse) {
      this.addBtn(
        collapsed ? 'chevrons-up-down' : 'chevrons-down-up',
        t(collapsed ? 'touch.expand' : 'touch.collapse'),
        () => this.hooks.onToggleCollapse?.(),
        'default',
        true,
      )
    }
    const more = this.addBtn('ellipsis', t('touch.more'), () => {
      this.hooks.onMoreMenu(more.getBoundingClientRect())
    }, 'default', true)
  }

  override onunload(): void {
    this.el.remove()
  }

  destroy(): void {
    this.unload()
  }

  private addBtn(
    icon: string,
    label: string,
    onClick: () => void,
    variant: 'default' | 'accent' | 'muted' = 'default',
    iconCompact = false,
  ): HTMLButtonElement {
    const base = variant === 'accent'
      ? 'om-touch-btn is-accent'
      : variant === 'muted'
        ? 'om-touch-btn is-muted'
        : 'om-touch-btn'
    const cls = iconCompact ? `${base} is-icon-compact` : base
    const btn = this.el.createEl('button', {
      cls,
      attr: { type: 'button', 'aria-label': label },
    })
    const iconEl = btn.createSpan({ cls: 'om-touch-icon' })
    setIcon(iconEl, icon)
    btn.createSpan({ cls: 'om-touch-label', text: label })
    btn.addEventListener('click', onClick)
    return btn
  }

  private addStaticBadge(icon: string, label: string): void {
    const badge = this.el.createSpan({ cls: 'om-touch-badge' })
    const iconEl = badge.createSpan({ cls: 'om-touch-icon' })
    setIcon(iconEl, icon)
    badge.createSpan({ cls: 'om-touch-label', text: label })
  }
}
