import { MarkdownView, Notice, TFile, type App, type Plugin } from 'obsidian'
import { t } from '../i18n'
import type { MindmapStyle, StyleStore } from '../settings/StyleStore'
import { FloatingTocWidget } from './FloatingTocWidget'
import { normalizeFloatingToc, type FloatingTocSettings } from './types'

export interface FloatingTocHost {
  readonly settings: { floatingToc: FloatingTocSettings }
  readonly styles: StyleStore
  saveSettings(): Promise<void>
  openSidebarMindmapFor(file: TFile): Promise<unknown>
  focusHeadingInMindmap(file: TFile, line: number): Promise<void>
}

const EDITOR_DEBOUNCE_MS = 120
const SAVE_DEBOUNCE_MS = 180

const timerWin = (): Window =>
  typeof window !== 'undefined' ? window : (globalThis as unknown as Window)

/**
 * Plugin-wide lifecycle coordinator for per-MarkdownView FloatingTocWidget instances.
 * Guarantees zero DOM and zero listeners when disabled or unloaded.
 */
export class FloatingTocManager {
  private readonly widgets = new Map<MarkdownView, FloatingTocWidget>()
  private readonly editorTimers = new Map<string, number>()
  private saveTimer: number | null = null
  private unsubscribeStyles: (() => void) | null = null
  private started = false

  constructor(
    private readonly app: App,
    private readonly host: FloatingTocHost,
  ) {}

  start(owner: Plugin): void {
    if (this.started) return
    this.started = true

    owner.register(() => this.destroy())
    this.unsubscribeStyles = this.host.styles.subscribe(() => this.syncMindmapStyles())

    owner.registerEvent(this.app.workspace.on('layout-change', () => this.syncAll()))
    owner.registerEvent(this.app.workspace.on('active-leaf-change', () => this.syncAll()))
    owner.registerEvent(this.app.workspace.on('file-open', () => this.syncAll()))
    owner.registerEvent(this.app.workspace.on('css-change', () => this.syncMindmapStyles()))

    owner.registerEvent(
      this.app.workspace.on('editor-change', (editor, info) => {
        if (!this.host.settings.floatingToc.enabled || !info.file) return
        const path = info.file.path
        const prev = this.editorTimers.get(path)
        if (prev !== undefined) timerWin().clearTimeout(prev)
        const timer = timerWin().setTimeout(() => {
          this.editorTimers.delete(path)
          const text = editor.getValue()
          for (const [view, widget] of this.widgets) {
            if (view.file?.path === path) widget.refreshFromText(text)
          }
        }, EDITOR_DEBOUNCE_MS)
        this.editorTimers.set(path, timer)
      }),
    )

    if (this.app.metadataCache?.on) {
      owner.registerEvent(
        this.app.metadataCache.on('changed', file => {
          if (!this.host.settings.floatingToc.enabled) return
          for (const [view, widget] of this.widgets) {
            if (view.file === file) widget.refreshFromCache()
          }
        }),
      )
    }

    if (typeof this.app.workspace.onLayoutReady === 'function') {
      this.app.workspace.onLayoutReady(() => this.syncAll())
    }
    this.syncAll()
  }

  syncSettings(): void {
    if (!this.host.settings.floatingToc.enabled) {
      this.destroyAll()
      return
    }
    this.syncAll()
    for (const widget of this.widgets.values()) {
      widget.refreshSettings()
    }
  }

  syncAll(): void {
    if (!this.host.settings.floatingToc.enabled) {
      this.destroyAll()
      return
    }

    const leaves = this.app.workspace.getLeavesOfType?.('markdown') ?? []
    const liveViews = new Set<MarkdownView>()

    for (const leaf of leaves) {
      if ((leaf as unknown as { isDeferred?: boolean }).isDeferred) continue
      const view = leaf.view
      if (!(view instanceof MarkdownView) || !view.contentEl) continue
      liveViews.add(view)
      const existing = this.widgets.get(view)
      if (existing) {
        existing.refreshFromCache()
        existing.syncScrollBinding()
        existing.syncMindmapStyle(this.mindmapStyleFor(view.file))
      } else {
        const widget = new FloatingTocWidget(view, {
          app: this.app,
          settings: () => this.host.settings.floatingToc,
          mindmapStyle: () => this.mindmapStyleFor(view.file),
          updateSettings: (patch, persistNow) => this.updateSettings(patch, persistNow),
          resetSettings: () => this.resetSettings(),
          openSidebarMindmap: file => this.host.openSidebarMindmapFor(file),
          focusHeadingInMindmap: (file, line) => this.host.focusHeadingInMindmap(file, line),
        })
        this.widgets.set(view, widget)
      }
    }

    for (const [view, widget] of [...this.widgets]) {
      if (!liveViews.has(view)) {
        widget.destroy()
        this.widgets.delete(view)
      }
    }
  }

  toggleEnabled(): void {
    const next = !this.host.settings.floatingToc.enabled
    this.updateSettings({ enabled: next }, true)
  }

  togglePinActive(): void {
    if (!this.host.settings.floatingToc.enabled) {
      new Notice(t('notice.floatingTocDisabled'))
      return
    }
    this.activeWidget()?.togglePin()
  }

  openSearchActive(): void {
    if (!this.host.settings.floatingToc.enabled) {
      new Notice(t('notice.floatingTocDisabled'))
      return
    }
    this.activeWidget()?.openSearch()
  }

  destroy(): void {
    this.unsubscribeStyles?.()
    this.unsubscribeStyles = null
    if (this.saveTimer !== null) {
      timerWin().clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    this.destroyAll()
    this.started = false
  }

  private destroyAll(): void {
    for (const timer of this.editorTimers.values()) timerWin().clearTimeout(timer)
    this.editorTimers.clear()
    for (const widget of this.widgets.values()) widget.destroy()
    this.widgets.clear()
  }

  private activeWidget(): FloatingTocWidget | null {
    const view = this.app.workspace.getActiveViewOfType?.(MarkdownView)
    if (!view) return null
    return this.widgets.get(view) ?? null
  }

  private mindmapStyleFor(file: TFile | null): MindmapStyle {
    return this.host.styles.styleFor(file?.path ?? null)
  }

  private syncMindmapStyles(): void {
    for (const [view, widget] of this.widgets) {
      widget.syncMindmapStyle(this.mindmapStyleFor(view.file))
    }
  }

  private updateSettings(patch: Partial<FloatingTocSettings>, persistNow: boolean): void {
    this.host.settings.floatingToc = normalizeFloatingToc({
      ...this.host.settings.floatingToc,
      ...patch,
    })
    this.syncSettings()
    if (persistNow) {
      if (this.saveTimer !== null) {
        timerWin().clearTimeout(this.saveTimer)
        this.saveTimer = null
      }
      void this.host.saveSettings()
    } else {
      if (this.saveTimer !== null) timerWin().clearTimeout(this.saveTimer)
      this.saveTimer = timerWin().setTimeout(() => {
        this.saveTimer = null
        void this.host.saveSettings()
      }, SAVE_DEBOUNCE_MS)
    }
  }

  private resetSettings(): void {
    this.host.settings.floatingToc = normalizeFloatingToc({
      enabled: this.host.settings.floatingToc.enabled,
      minimalMode: this.host.settings.floatingToc.minimalMode,
    })
    this.syncSettings()
    if (this.saveTimer !== null) {
      timerWin().clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    void this.host.saveSettings()
  }
}
