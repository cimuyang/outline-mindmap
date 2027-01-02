import { Component, MarkdownRenderer, Menu, Platform, setIcon, type App } from 'obsidian'
import { t } from '../i18n'
import { BodyEditorCore, type BodyEditorStatus } from './BodyEditorCore'
import { safeSetPointerCapture } from './pointerCapture'
import { bindBottomSheetGrabber } from './sheetGrabber'

export type BodyCardStatus = BodyEditorStatus

export interface BodyCardHooks {
  write(value: string): Promise<void>
  draft(value: string | null): void
  close(): void
  reload(): void
  onDockChange?(pinned: boolean): void
}

const STATUS_MSG: Record<BodyCardStatus, Parameters<typeof t>[0]> = {
  saved: 'body.saved',
  unsaved: 'body.unsaved',
  saving: 'body.saving',
  synced: 'body.synced',
  conflict: 'body.conflict',
  draft: 'body.draftRestored',
}

/** One screen-space surface for reading and editing a node's Markdown body. */
export class BodyCard extends Component {
  readonly el: HTMLElement
  private readonly input: HTMLTextAreaElement
  private readonly preview: HTMLElement
  private readonly status: HTMLElement
  private readonly edit: HTMLButtonElement
  private readonly more: HTMLButtonElement
  private readonly footer: HTMLElement
  private readonly reloadButton: HTMLButtonElement
  private readonly title: HTMLElement
  private readonly core: BodyEditorCore
  private disposed = false
  private _retained = false
  private _pinned = false
  private rendering: Component | null = null
  private generation = 0
  private pointerCleanup: (() => void) | null = null

  get retained(): boolean { return this._retained }
  get dirty(): boolean { return this.core.dirty }
  get value(): string { return this.core.value }
  get editing(): boolean { return !this.input.hidden }
  get pinned(): boolean { return this._pinned }

  constructor(
    private readonly host: HTMLElement,
    private readonly app: App,
    private readonly path: string,
    title: string,
    text: string,
    writable: boolean,
    private readonly hooks: BodyCardHooks,
    draft?: string,
    startInPreview = false,
    getBottomInset?: () => number,
  ) {
    super()
    this.el = host.createDiv({ cls: 'om-body-card' })
    this.el.setAttribute('role', 'region')
    this.el.setAttribute('aria-description', t('body.region'))

    const grabber = this.el.createDiv({ cls: 'om-body-grabber' })
    this.register(bindBottomSheetGrabber({
      grabber,
      target: host,
      host,
      cssVar: '--om-panel-height',
      initialPct: 46,
      compactPct: 46,
      expandedPct: 74,
      toggleThresholdPct: 58,
      minPct: 20,
      maxPct: 82,
      closeBelowPct: 24,
      enabled: () => this._pinned,
      getBottomInset,
      onClose: () => { void this.close() },
      onPointerRegister: cleanup => {
        this.pointerCleanup?.()
        this.pointerCleanup = cleanup
      },
    }))

    const header = this.el.createDiv({ cls: 'om-body-header' })
    this.title = header.createEl('strong', { text: title })

    const addButton = (icon: string, name: string, action: () => void): HTMLButtonElement => {
      const btn = header.createEl('button', { cls: 'om-body-action' })
      btn.type = 'button'
      btn.setAttribute('aria-label', name)
      setIcon(btn, icon)
      btn.onclick = action
      return btn
    }

    this.status = header.createDiv({ cls: 'om-body-status' })
    this.status.setAttribute('aria-live', 'polite')

    this.edit = addButton('pencil', t('body.edit'), () => { void this.toggleEdit() })
    this.more = addButton('ellipsis', t('body.more'), () => this.openMenu())
    addButton('x', t('body.close'), () => { void this.close() })

    this.preview = this.el.createDiv({ cls: 'om-body-preview markdown-rendered' })
    this.input = this.el.createEl('textarea', { cls: 'om-body-input' })
    this.input.setAttribute('placeholder', t('card.placeholder'))
    this.input.hidden = !writable || (startInPreview && text.trim().length > 0 && draft === undefined)
    this.preview.hidden = !this.input.hidden
    if (this.editing) {
      setIcon(this.edit, 'book-open')
      this.edit.setAttribute('aria-label', t('body.read'))
    }

    this.footer = this.el.createDiv({ cls: 'om-body-footer' })
    this.reloadButton = this.footer.createEl('button', { text: t('body.keepDraftReload') })
    this.footer.hidden = true
    this.reloadButton.onclick = () => {
      if (this.dirty) hooks.draft(this.value)
      hooks.reload()
    }

    this.core = new BodyEditorCore({
      initialText: text,
      draft,
      writable,
      getWindow: () => this.el.ownerDocument.defaultView ?? window,
      write: value => hooks.write(value),
      draftChanged: value => hooks.draft(value),
      onStatus: status => this.setStatus(status),
      onConflict: () => { this.footer.hidden = false },
      onSynced: () => {
        this.footer.hidden = true
        this.render()
      },
    })
    this.core.bind(this.input)
    this.setWritable(writable)

    this.registerDomEvent(this.input, 'blur', () => {
      this.core.flushDraft()
      void this.core.flush()
    })
    this.registerDomEvent(this.el, 'keydown', event => {
      event.stopPropagation()
      if (event.isComposing) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void this.core.flush()
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        void this.close()
      }
    })

    // Floating header drag
    this.registerDomEvent(header, 'pointerdown', event => {
      if (event.button !== 0 || this._pinned || (event.target as HTMLElement).closest('button')) return
      this.pointerCleanup?.()
      const rect = this.el.getBoundingClientRect()
      const parent = host.getBoundingClientRect()
      const x = event.clientX
      const y = event.clientY
      safeSetPointerCapture(header, event.pointerId)
      const move = (next: PointerEvent) => {
        const maxLeft = Math.max(0, host.clientWidth - this.el.offsetWidth)
        const maxTop = Math.max(0, host.clientHeight - 44)
        this.el.setCssProps({
          '--om-card-left': `${Math.max(0, Math.min(maxLeft, rect.left - parent.left + next.clientX - x))}px`,
          '--om-card-top': `${Math.max(0, Math.min(maxTop, rect.top - parent.top + next.clientY - y))}px`,
        })
      }
      const end = () => {
        header.removeEventListener('pointermove', move)
        header.removeEventListener('pointerup', end)
        header.removeEventListener('pointercancel', end)
        header.removeEventListener('lostpointercapture', end)
        this.pointerCleanup = null
      }
      this.pointerCleanup = end
      header.addEventListener('pointermove', move)
      header.addEventListener('pointerup', end)
      header.addEventListener('pointercancel', end)
      header.addEventListener('lostpointercapture', end)
    })

    // Floating 8-edge resize + single docked sash resize (no aria-label tooltips)
    for (const edge of ['se', 's', 'e', 'n', 'w', 'ne', 'nw', 'sw'] as const) {
      const grip = this.el.createDiv({ cls: 'om-body-resize om-resize-' + edge })
      this.registerDomEvent(grip, 'pointerdown', event => {
        event.preventDefault()
        event.stopPropagation()
        this.pointerCleanup?.()
        const x = event.clientX
        const y = event.clientY
        const width = this.el.offsetWidth
        const height = this.el.offsetHeight
        const left = this.el.offsetLeft
        const top = this.el.offsetTop
        safeSetPointerCapture(grip, event.pointerId)
        const move = (next: PointerEvent) => {
          if (this._pinned) {
            const narrow = host.clientWidth <= 650
            if (narrow) {
              host.setCssProps({ '--om-panel-height': `${Math.max(180, Math.min(host.clientHeight * 0.7, height + y - next.clientY))}px` })
            } else {
              host.setCssProps({ '--om-panel-width': `${Math.max(280, Math.min(host.clientWidth * 0.7, width + x - next.clientX))}px` })
            }
            return
          }
          const dx = next.clientX - x
          const dy = next.clientY - y
          const minW = Math.min(280, host.clientWidth)
          const minH = Math.min(220, host.clientHeight)
          if (edge.includes('e')) this.el.setCssStyles({ width: `${Math.max(minW, Math.min(host.clientWidth - left, width + dx))}px` })
          if (edge.includes('s')) this.el.setCssStyles({ height: `${Math.max(minH, Math.min(host.clientHeight - top, height + dy))}px` })
          if (edge.includes('w')) {
            const w = Math.max(minW, Math.min(left + width, width - dx))
            this.el.setCssStyles({ width: `${w}px` })
            this.el.setCssProps({ '--om-card-left': `${left + width - w}px` })
          }
          if (edge.includes('n')) {
            const h = Math.max(minH, Math.min(top + height, height - dy))
            this.el.setCssStyles({ height: `${h}px` })
            this.el.setCssProps({ '--om-card-top': `${top + height - h}px` })
          }
        }
        const end = () => {
          grip.removeEventListener('pointermove', move)
          grip.removeEventListener('pointerup', end)
          grip.removeEventListener('pointercancel', end)
          grip.removeEventListener('lostpointercapture', end)
          this.pointerCleanup = null
        }
        this.pointerCleanup = end
        grip.addEventListener('pointermove', move)
        grip.addEventListener('pointerup', end)
        grip.addEventListener('pointercancel', end)
        grip.addEventListener('lostpointercapture', end)
      })
    }

    this.load()
    if (!this.editing) this.render()
  }

  private openMenu(): void {
    const menu = new Menu()
    menu.addItem(item => item
      .setTitle(t('body.keep'))
      .setChecked(this._retained)
      .onClick(() => this.setRetained(!this._retained)))
    const isNarrow = Platform.isMobile || (this.host.clientWidth > 0 && this.host.clientWidth <= 650)
    if (!isNarrow) {
      menu.addItem(item => item
        .setTitle(t('body.dock'))
        .setChecked(this._pinned)
        .onClick(() => this.setPinned(!this._pinned)))
    }
    const rect = this.more.getBoundingClientRect()
    menu.showAtPosition({ x: rect.right, y: rect.bottom })
  }

  private async close(): Promise<void> {
    await this.core.flush()
    this.core.flushDraft()
    this.hooks.close()
  }

  setRetained(value: boolean): void {
    this._retained = value
    this.el.toggleClass('is-retained', value)
  }

  setPinned(value: boolean): void {
    if (this._pinned === value) return
    this._pinned = value
    this.el.toggleClass('is-pinned', value)
    this.el.setCssStyles({ width: '', height: '' })
    this.hooks.onDockChange?.(value)
  }

  setWritable(value: boolean): void {
    this.edit.disabled = !value
    this.core.setWritable(value)
    if (!value && this.editing) {
      if (this.dirty) this.core.flushDraft()
      this.input.hidden = true
      this.preview.hidden = false
      setIcon(this.edit, 'pencil')
      this.edit.setAttribute('aria-label', t('body.edit'))
      this.render()
    }
  }

  setTitle(title: string): void {
    this.title.setText(title)
  }

  update(text: string): void {
    this.core.syncExternal(text)
  }

  markConflict(): void {
    this.core.markConflict()
  }

  flush(): Promise<boolean> {
    return this.core.flush()
  }

  private setStatus(status: BodyCardStatus): void {
    this.status.setText(t(STATUS_MSG[status]))
    this.status.toggleClass('is-saved', status === 'saved')
  }

  private async toggleEdit(): Promise<void> {
    if (this.editing && !await this.core.flush()) return
    this.input.hidden = !this.input.hidden
    this.preview.hidden = !this.input.hidden
    setIcon(this.edit, this.editing ? 'book-open' : 'pencil')
    this.edit.setAttribute('aria-label', t(this.editing ? 'body.read' : 'body.edit'))
    if (this.editing) this.input.focus()
    else this.render()
  }

  private render(): void {
    const generation = ++this.generation
    if (this.rendering) this.removeChild(this.rendering)
    this.rendering = this.addChild(new Component())
    const target = createDiv()
    void MarkdownRenderer.render(this.app, this.value || t('body.empty'), target, this.path, this.rendering)
      .then(() => {
        if (!this.disposed && generation === this.generation) {
          this.preview.empty()
          this.preview.appendChild(target)
        }
      })
      .catch(() => {
        if (!this.disposed && generation === this.generation) this.preview.setText(this.value)
      })
  }

  override onunload(): void {
    this.disposed = true
    this.generation++
    this.pointerCleanup?.()
    this.pointerCleanup = null
    this.core.dispose()
    this.el.remove()
  }
}
