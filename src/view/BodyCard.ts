import { Component, MarkdownRenderer, Menu, Notice, Platform, setIcon, type App } from 'obsidian'
import { t } from '../i18n'
import { safeSetPointerCapture } from './pointerCapture'
import { bindBottomSheetGrabber } from './sheetGrabber'

export type BodyCardStatus = 'saved' | 'unsaved' | 'saving' | 'synced' | 'conflict' | 'draft'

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
  private saved: string
  private timer: number | undefined
  private timerWindow?: Window
  private draftTimer: number | undefined
  private draftWindow?: Window
  private running: Promise<boolean> | null = null
  private pendingSince = 0
  private composing = false
  private disposed = false
  private conflict = false
  private writable: boolean
  private _retained = false
  private _pinned = false
  private rendering: Component | null = null
  private generation = 0
  private pointerCleanup: (() => void) | null = null

  get retained(): boolean { return this._retained }
  get dirty(): boolean { return this.input.value !== this.saved }
  get value(): string { return this.input.value }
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
    this.saved = text
    this.writable = writable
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
    this.input.setAttribute('aria-label', t('body.label'))
    this.input.value = draft ?? text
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

    this.setWritable(writable)
    this.setStatus(draft === undefined ? 'saved' : 'draft')

    this.registerDomEvent(this.input, 'compositionstart', () => {
      this.composing = true
      this.timerWindow?.clearTimeout(this.timer)
    })
    this.registerDomEvent(this.input, 'compositionend', () => {
      this.composing = false
      this.schedule()
    })
    this.registerDomEvent(this.input, 'blur', () => {
      this.flushDraft()
      void this.flush()
    })
    this.registerDomEvent(this.input, 'input', () => {
      this.scheduleDraft()
      this.schedule()
    })
    this.registerDomEvent(this.el, 'keydown', event => {
      event.stopPropagation()
      if (event.isComposing) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void this.flush()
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
        this.el.setCssProps({
          '--om-card-left': `${Math.max(0, Math.min(host.clientWidth - this.el.offsetWidth, rect.left - parent.left + next.clientX - x))}px`,
          '--om-card-top': `${Math.max(0, Math.min(host.clientHeight - 44, rect.top - parent.top + next.clientY - y))}px`,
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

    // Floating 8-edge resize + single docked sash resize
    for (const edge of ['se', 's', 'e', 'n', 'w', 'ne', 'nw', 'sw'] as const) {
      const grip = this.el.createDiv({ cls: 'om-body-resize om-resize-' + edge })
      grip.setAttribute('aria-label', t('body.resize'))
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
    await this.flush()
    this.flushDraft()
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
    this.writable = value
    this.input.readOnly = !value
    this.edit.disabled = !value
    if (!value) this.timerWindow?.clearTimeout(this.timer)
  }

  setTitle(title: string): void {
    this.title.setText(title)
  }

  update(text: string): void {
    if (this.running) return
    if (text === this.saved) return
    if (this.dirty || this.composing) {
      this.markConflict()
      return
    }
    const start = this.input.selectionStart
    const end = this.input.selectionEnd
    const scroll = this.input.scrollTop
    this.saved = text
    this.input.value = text
    this.input.setSelectionRange(Math.min(start, text.length), Math.min(end, text.length))
    this.input.scrollTop = scroll
    this.conflict = false
    this.footer.hidden = true
    this.setStatus('synced')
    this.render()
  }

  markConflict(): void {
    this.timerWindow?.clearTimeout(this.timer)
    this.conflict = true
    this.footer.hidden = false
    this.flushDraft()
    this.setStatus('conflict')
  }

  private scheduleDraft(): void {
    this.draftWindow?.clearTimeout(this.draftTimer)
    this.draftWindow = this.el.ownerDocument.defaultView ?? window
    this.draftTimer = this.draftWindow.setTimeout(() => {
      this.draftTimer = undefined
      this.hooks.draft(this.dirty ? this.value : null)
    }, 300)
  }

  private flushDraft(): void {
    this.draftWindow?.clearTimeout(this.draftTimer)
    this.draftTimer = undefined
    this.hooks.draft(this.dirty ? this.value : null)
  }

  private setStatus(status: BodyCardStatus): void {
    this.status.setText(t(STATUS_MSG[status]))
    this.status.toggleClass('is-saved', status === 'saved')
  }

  private schedule(): void {
    this.timerWindow?.clearTimeout(this.timer)
    if (!this.dirty) {
      this.setStatus('saved')
      return
    }
    this.setStatus('unsaved')
    if (!this.pendingSince) this.pendingSince = Date.now()
    if (!this.composing && !this.conflict && this.writable) {
      this.timerWindow = this.el.ownerDocument.defaultView ?? window
      this.timer = this.timerWindow.setTimeout(
        () => { void this.flush() },
        Math.max(0, Math.min(400, 2000 - (Date.now() - this.pendingSince))),
      )
    }
  }

  async flush(): Promise<boolean> {
    this.timerWindow?.clearTimeout(this.timer)
    if (this.running) {
      await this.running
      return this.dirty ? this.flush() : true
    }
    if (!this.dirty) return true
    if (this.composing || this.conflict || !this.writable || this.disposed) return false
    const value = this.value
    this.pendingSince = 0
    this.setStatus('saving')
    this.running = (async () => {
      try {
        await this.hooks.write(value)
        this.saved = value
        this.hooks.draft(this.dirty ? this.value : null)
        this.setStatus(this.dirty ? 'unsaved' : 'saved')
        return true
      } catch (error) {
        this.markConflict()
        new Notice(error instanceof Error ? error.message : String(error))
        return false
      }
    })()
    const ok = await this.running
    this.running = null
    if (ok && this.dirty) return this.flush()
    return ok
  }

  private async toggleEdit(): Promise<void> {
    if (this.editing && !await this.flush()) return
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
    this.timerWindow?.clearTimeout(this.timer)
    this.draftWindow?.clearTimeout(this.draftTimer)
    this.pointerCleanup?.()
    this.pointerCleanup = null
    if (this.dirty) this.hooks.draft(this.value)
    this.el.remove()
  }
}
