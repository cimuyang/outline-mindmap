/**
 * Floating canvas toolbar + optional corner ZoomIndicator.
 * Never steals keyboard focus from the canvas.
 */

import { setIcon } from 'obsidian'
import { t, type MsgKey } from '../i18n'

export interface ToolbarHooks {
  fit(): void
  zoom?(factor: number): void
  expandAll(): void
  collapseAll?(): void
  foldMenu?(event: MouseEvent): void
  search?(): void
  toggleLock(): void
  openStyle(): void
  afterAction(): void
}

const ZOOM_STEP = 1.25

interface ButtonSpec {
  action: string
  icon: string
  label: MsgKey
}

const BUTTONS: readonly ButtonSpec[] = [
  { action: 'fit', icon: 'maximize', label: 'tool.fit' },
  { action: 'expand', icon: 'chevrons-up-down', label: 'tool.expand' },
  { action: 'search', icon: 'search', label: 'tool.search' },
  { action: 'lock', icon: 'lock-open', label: 'tool.lock' },
  { action: 'style', icon: 'palette', label: 'tool.style' },
]

export class Toolbar {
  readonly el: HTMLElement
  private lock!: HTMLButtonElement

  constructor(
    host: HTMLElement,
    private readonly hooks: ToolbarHooks,
  ) {
    this.el = host.createDiv({ cls: 'om-toolbar' })
    for (const spec of BUTTONS) {
      if (spec.action === 'search' && !hooks.search) continue
      if (spec.action === 'search' || (spec.action === 'lock' && !hooks.search)) {
        this.el.createSpan({ cls: 'om-tool-sep', attr: { 'aria-hidden': 'true' } })
      }
      this.addButton(spec)
      if (spec.action === 'expand' && hooks.foldMenu) {
        const more = this.el.createEl('button', { cls: 'om-tool om-fold-menu' })
        more.type = 'button'
        more.dataset['action'] = 'fold-menu'
        more.setAttribute('aria-label', t('tool.foldRange'))
        more.setAttribute('aria-haspopup', 'menu')
        setIcon(more, 'chevron-down')
      }
      if (spec.action === 'search') {
        this.el.createSpan({ cls: 'om-tool-sep', attr: { 'aria-hidden': 'true' } })
      }
    }

    this.el.addEventListener('pointerdown', this.onPointerDown)
    this.el.addEventListener('click', this.onClick)
  }

  destroy(): void {
    this.el.removeEventListener('pointerdown', this.onPointerDown)
    this.el.removeEventListener('click', this.onClick)
    this.el.remove()
  }

  private addButton(spec: ButtonSpec): HTMLElement {
    const btn = this.el.createEl('button', { cls: 'om-tool' })
    btn.type = 'button'
    if (spec.action === 'lock') this.lock = btn
    btn.dataset['action'] = spec.action
    btn.setAttribute('aria-label', t(spec.label))
    setIcon(btn, spec.icon)
    return btn
  }

  setFolded(folded: boolean): void {
    const button = this.el.querySelector<HTMLElement>('[data-action="expand"]')
    if (!button) return
    setIcon(button, folded ? 'chevrons-up-down' : 'chevrons-down-up')
    button.setAttribute('aria-label', t(folded ? 'tool.expand' : 'tool.collapse'))
  }

  setLocked(locked: boolean, forced: boolean, available: boolean): void {
    setIcon(this.lock, locked ? 'lock' : 'lock-open')
    this.lock.disabled = forced || !available
    this.lock.toggleClass('is-active', locked)
    this.lock.setAttribute('aria-pressed', String(locked))
    this.lock.setAttribute('aria-label', t(forced ? 'tool.readingLock' : locked ? 'tool.unlock' : 'tool.lock'))
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    e.preventDefault()
  }

  private readonly onClick = (e: MouseEvent): void => {
    const action = (e.target as HTMLElement).closest('.om-tool')?.getAttribute('data-action')
    if (!action) return

    switch (action) {
      case 'fold-menu':
        this.hooks.foldMenu?.(e)
        return
      case 'search':
        this.hooks.search?.()
        return
      case 'fit':
        this.hooks.fit()
        break
      case 'zoom-in':
        this.hooks.zoom?.(ZOOM_STEP)
        break
      case 'zoom-out':
        this.hooks.zoom?.(1 / ZOOM_STEP)
        break
      case 'expand':
        this.hooks.expandAll()
        break
      case 'lock':
        if (!this.lock.disabled) this.hooks.toggleLock()
        break
      case 'style':
        this.hooks.openStyle()
        return
      default:
        break
    }
    this.hooks.afterAction()
  }
}

export interface ZoomIndicatorHooks {
  zoom(factor: number): void
  resetZoom(): void
  afterAction(): void
}

/**
 * Subtle corner zoom readout with +/- controls for wide panes; auto-hidden on narrow panes
 * and toggleable off in settings for a pure distraction-free canvas.
 */
export class ZoomIndicator {
  readonly el: HTMLElement
  private readonly readout: HTMLButtonElement
  private visible = true

  constructor(host: HTMLElement, hooks: ZoomIndicatorHooks) {
    this.el = host.createDiv({ cls: 'om-zoom-hud' })

    const outBtn = this.el.createEl('button', { cls: 'om-zoom-btn' })
    outBtn.type = 'button'
    outBtn.setAttribute('aria-label', t('zoom.out'))
    setIcon(outBtn, 'minus')
    outBtn.onclick = () => { hooks.zoom(1 / ZOOM_STEP); hooks.afterAction() }

    this.readout = this.el.createEl('button', { cls: 'om-zoom-readout', text: '100%' })
    this.readout.type = 'button'
    this.readout.setAttribute('aria-label', t('zoom.reset'))
    this.readout.onclick = () => { hooks.resetZoom(); hooks.afterAction() }

    const inBtn = this.el.createEl('button', { cls: 'om-zoom-btn' })
    inBtn.type = 'button'
    inBtn.setAttribute('aria-label', t('zoom.in'))
    setIcon(inBtn, 'plus')
    inBtn.onclick = () => { hooks.zoom(ZOOM_STEP); hooks.afterAction() }

    this.el.addEventListener('pointerdown', this.onPointerDown)
  }

  setScale(scale: number): void {
    this.readout.setText(`${Math.round(scale * 100)}%`)
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) return
    this.visible = visible
    this.el.toggleClass('is-hidden', !visible)
  }

  destroy(): void {
    this.el.removeEventListener('pointerdown', this.onPointerDown)
    this.el.remove()
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    e.preventDefault()
  }
}
