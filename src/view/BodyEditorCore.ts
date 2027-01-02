import { Notice } from 'obsidian'

export type BodyEditorStatus = 'saved' | 'unsaved' | 'saving' | 'synced' | 'conflict' | 'draft'

export interface BodyEditorCoreOptions {
  initialText: string
  draft?: string | undefined
  writable: boolean
  trimLeadingBlank?: boolean
  getWindow: () => Window
  write: (rawValue: string) => Promise<void>
  draftChanged: (rawValue: string | null) => void
  onStatus: (status: BodyEditorStatus) => void
  onConflict?: () => void
  onSynced?: () => void
  canWrite?: () => boolean
}

function splitLeadingBlank(raw: string, enabled: boolean): { prefix: string; display: string } {
  if (!enabled) return { prefix: '', display: raw }
  const match = raw.match(/^\n+/)
  const prefix = match ? match[0] : ''
  return { prefix, display: raw.slice(prefix.length) }
}

/**
 * Shared IME-safe debounced autosave, draft persistence, conflict detection,
 * and external sync engine used by both BodyCard and InlineCardManager.
 */
export class BodyEditorCore {
  private input: HTMLTextAreaElement | null = null
  private prefix: string
  private saved: string
  private writable: boolean
  private composing = false
  private conflict = false
  private disposed = false
  private pendingSince = 0
  private timer: number | undefined
  private timerWin: Window | undefined
  private draftTimer: number | undefined
  private draftWin: Window | undefined
  private running: Promise<boolean> | null = null
  private readonly trimLeadingBlank: boolean
  private readonly unbinders: Array<() => void> = []

  constructor(private readonly opts: BodyEditorCoreOptions) {
    this.trimLeadingBlank = opts.trimLeadingBlank === true
    const init = splitLeadingBlank(opts.initialText, this.trimLeadingBlank)
    this.prefix = init.prefix
    this.saved = init.display
    this.writable = opts.writable
  }

  get initialDisplayValue(): string {
    if (this.opts.draft === undefined) return this.saved
    return splitLeadingBlank(this.opts.draft, this.trimLeadingBlank).display
  }

  get value(): string {
    return this.input ? this.input.value : this.saved
  }

  get rawValue(): string {
    return this.toRaw(this.value)
  }

  get dirty(): boolean {
    return this.input ? this.input.value !== this.saved : false
  }

  get isConflict(): boolean {
    return this.conflict
  }

  get isComposing(): boolean {
    return this.composing
  }

  get isRunning(): boolean {
    return this.running !== null
  }

  bind(input: HTMLTextAreaElement): void {
    this.unbind()
    this.input = input
    input.value = this.initialDisplayValue
    input.readOnly = !this.writable

    const onCompStart = (): void => {
      this.composing = true
      this.clearSaveTimer()
    }
    const onCompEnd = (): void => {
      this.composing = false
      this.schedule()
    }
    const onInput = (): void => {
      this.scheduleDraft()
      this.schedule()
    }
    input.addEventListener('compositionstart', onCompStart)
    input.addEventListener('compositionend', onCompEnd)
    input.addEventListener('input', onInput)
    this.unbinders.push(
      () => input.removeEventListener('compositionstart', onCompStart),
      () => input.removeEventListener('compositionend', onCompEnd),
      () => input.removeEventListener('input', onInput),
    )

    this.opts.onStatus(this.opts.draft === undefined ? 'saved' : 'draft')
  }

  private toRaw(display: string): string {
    if (!this.trimLeadingBlank) return display
    return display === '' ? '' : this.prefix + display
  }

  private clearSaveTimer(): void {
    if (this.timer !== undefined) {
      this.timerWin?.clearTimeout(this.timer)
      this.timer = undefined
    }
  }

  private clearDraftTimer(): void {
    if (this.draftTimer !== undefined) {
      this.draftWin?.clearTimeout(this.draftTimer)
      this.draftTimer = undefined
    }
  }

  setWritable(value: boolean): void {
    this.writable = value
    if (this.input) this.input.readOnly = !value
    if (!value) this.clearSaveTimer()
  }

  markConflict(): void {
    this.clearSaveTimer()
    this.conflict = true
    this.flushDraft()
    this.opts.onConflict?.()
    this.opts.onStatus('conflict')
  }

  resetFromSource(rawText: string): void {
    const next = splitLeadingBlank(rawText, this.trimLeadingBlank)
    this.prefix = next.prefix
    this.saved = next.display
    this.conflict = false
    if (this.input) this.input.value = next.display
    this.clearSaveTimer()
    this.clearDraftTimer()
    this.opts.draftChanged(null)
    this.opts.onStatus('saved')
  }

  syncExternal(rawText: string): boolean {
    if (this.running || this.disposed) return false
    const next = splitLeadingBlank(rawText, this.trimLeadingBlank)
    if (next.display === this.saved && next.prefix === this.prefix) return false
    if (this.dirty || this.composing) {
      this.markConflict()
      return false
    }
    this.prefix = next.prefix
    this.saved = next.display
    if (this.input) {
      const start = this.input.selectionStart
      const end = this.input.selectionEnd
      const scroll = this.input.scrollTop
      this.input.value = next.display
      this.input.setSelectionRange?.(Math.min(start, next.display.length), Math.min(end, next.display.length))
      this.input.scrollTop = scroll
    }
    this.conflict = false
    this.opts.onSynced?.()
    this.opts.onStatus('synced')
    return true
  }

  scheduleDraft(): void {
    this.clearDraftTimer()
    this.draftWin = this.opts.getWindow()
    this.draftTimer = this.draftWin.setTimeout(() => {
      this.draftTimer = undefined
      if (this.disposed) return
      this.opts.draftChanged(this.dirty ? this.value : null)
    }, 300)
  }

  flushDraft(): void {
    this.clearDraftTimer()
    this.opts.draftChanged(this.dirty ? this.value : null)
  }

  schedule(): void {
    this.clearSaveTimer()
    if (!this.dirty) {
      this.opts.onStatus('saved')
      return
    }
    this.opts.onStatus('unsaved')
    if (!this.pendingSince) this.pendingSince = Date.now()
    const canWrite = this.opts.canWrite ? this.opts.canWrite() : this.writable
    if (!this.composing && !this.conflict && canWrite && !this.disposed) {
      this.timerWin = this.opts.getWindow()
      this.timer = this.timerWin.setTimeout(
        () => { void this.flush() },
        Math.max(0, Math.min(400, 2000 - (Date.now() - this.pendingSince))),
      )
    }
  }

  async flush(): Promise<boolean> {
    this.clearSaveTimer()
    if (this.running) {
      await this.running
      return this.dirty ? this.flush() : true
    }
    if (!this.dirty) return true
    const canWrite = this.opts.canWrite ? this.opts.canWrite() : this.writable
    if (this.composing || this.conflict || !canWrite || this.disposed) return false
    const displayValue = this.value
    const rawValue = this.toRaw(displayValue)
    this.pendingSince = 0
    this.opts.onStatus('saving')
    this.running = (async () => {
      try {
        await this.opts.write(rawValue)
        this.saved = displayValue
        this.opts.draftChanged(this.dirty ? this.value : null)
        this.opts.onStatus(this.dirty ? 'unsaved' : 'saved')
        return true
      } catch (error) {
        this.markConflict()
        new Notice(error instanceof Error ? error.message : String(error))
        return false
      }
    })()
    const ok = await this.running
    this.running = null
    if (ok && this.dirty && !this.disposed) return this.flush()
    return ok
  }

  dispose(): void {
    this.disposed = true
    this.clearSaveTimer()
    this.clearDraftTimer()
    if (this.dirty) this.opts.draftChanged(this.value)
    this.unbind()
  }

  private unbind(): void {
    while (this.unbinders.length > 0) this.unbinders.pop()!()
    this.input = null
  }
}
