import { MarkdownView, Notice, Plugin, TFile, type ViewState, WorkspaceLeaf } from 'obsidian'
import { FileHistory } from './doc/FileHistory'
import { highlightExtension } from './doc/highlight'
import { annotatePreviewSection } from './doc/preview'
import { t, type MsgKey } from './i18n'
import { OpenAsStore, type NoteMode } from './settings/OpenAsStore'
import {
  MindmapSettingTab,
  compactSettingsForSave,
  normalizeSettings,
  type MindmapHost,
  type MindmapSettings,
} from './settings/SettingsTab'
import { StyleStore } from './settings/StyleStore'
import { createLocalViewportStore } from './settings/localState'
import { ViewPreferences } from './settings/ViewPreferences'
import { migrateBodyDrafts, removeBodyDrafts } from './view/BodyWorkspace'
import { FloatingTocManager } from './toc/FloatingTocManager'
import { MindmapView, VIEW_TYPE_MINDMAP } from './view/MindmapView'
import { observeEphemeralState, searchState, type SearchState } from './view/search'

export default class OutlineMindmapPlugin extends Plugin implements MindmapHost {
  readonly fileHistory = new FileHistory<TFile>()
  private readonly searches = new WeakMap<WorkspaceLeaf, { file: TFile; state: SearchState }>()
  private readonly searchNotes = new WeakMap<WorkspaceLeaf, TFile>()
  private disposed = false
  settings: MindmapSettings = normalizeSettings(null)
  styles!: StyleStore
  openAs!: OpenAsStore
  preferences!: ViewPreferences
  floatingToc!: FloatingTocManager
  private settingsWrite: Promise<void> = Promise.resolve()
  private openingMaps = Promise.resolve()

  override async onload(): Promise<void> {
    await this.loadSettings()
    this.register(() => { this.disposed = true })

    this.register(observeEphemeralState(WorkspaceLeaf.prototype, (leaf, value) => {
      const view = leaf.view
      if (!(view instanceof MarkdownView) || !view.file || !this.settings.rememberOpenAs ||
          !this.openAs.isMindmap(view.file.path)) return
      if (this.searchNotes.get(leaf) === view.file) return
      const state = searchState(value)
      if (!state) return
      this.searches.set(leaf, { file: view.file, state })
      queueMicrotask(() => {
        if (!this.disposed && leaf.view === view) void this.replay(leaf)
      })
    }))

    this.registerEvent(this.app.workspace.on('editor-change', (_editor, info) => {
      if (info.file) this.fileHistory.clear(info.file)
    }))

    this.registerView(VIEW_TYPE_MINDMAP, leaf => new MindmapView(leaf, this))
    this.floatingToc = new FloatingTocManager(this.app, this)
    this.floatingToc.start(this)
    this.registerEditorExtension(highlightExtension())
    this.registerMarkdownPostProcessor((element, context) => {
      const info = context.getSectionInfo(element)
      if (info) annotatePreviewSection(element, context.sourcePath, info)
    })
    this.addSettingTab(new MindmapSettingTab(this.app, this, this))

    this.registerEvent(
      this.app.vault.on('rename', (file, oldPath) => {
        this.styles.rename(oldPath, file.path)
        this.openAs.rename(oldPath, file.path)
        this.preferences.rename(oldPath, file.path)
        migrateBodyDrafts(this.app, oldPath, file.path)
      }),
    )
    this.registerEvent(
      this.app.vault.on('delete', file => {
        if (file instanceof TFile) this.fileHistory.clear(file)
        this.styles.remove(file.path)
        this.openAs.remove(file.path)
        this.preferences.remove(file.path)
        removeBodyDrafts(this.app, file.path)
      }),
    )

    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file, _source, leaf) => {
        if (!(file instanceof TFile) || file.extension !== 'md') return
        const target = leaf ?? this.leafShowing(file)
        const view = target?.view
        const noteMode: NoteMode = view instanceof MarkdownView ? view.getMode() : 'source'
        menu.addItem(item => item
          .setTitle(t('menu.openAsMindmap'))
          .setIcon('network')
          .onClick(() => {
            if (this.settings.rememberOpenAs) this.openAs.remember(file.path, noteMode)
            void this.openAsMindmap(file, target)
          }))
      }),
    )

    this.registerEvent(
      this.app.workspace.on('active-leaf-change', leaf => void this.replay(leaf)),
    )
    this.registerEvent(
      this.app.workspace.on('layout-change', () =>
        void this.replay(this.app.workspace.getActiveViewOfType(MarkdownView)?.leaf ?? null),
      ),
    )

    this.addRibbonIcon('network', t('ribbon.open'), () => {
      void this.activateView('right')
    })

    this.addCommand({
      id: 'open',
      name: t('command.open'),
      callback: () => { void this.activateView('tab') },
    })

    this.addCommand({
      id: 'open-in-sidebar',
      name: t('command.openInSidebar'),
      callback: () => { void this.activateView('right') },
    })

    this.addCommand({
      id: 'toggle-floating-toc',
      name: t('command.toggleFloatingToc'),
      callback: () => { this.floatingToc.toggleEnabled() },
    })

    this.addCommand({
      id: 'pin-floating-toc',
      name: t('command.pinFloatingToc'),
      callback: () => { this.floatingToc.togglePinActive() },
    })

    this.addCommand({
      id: 'search-floating-toc',
      name: t('command.searchFloatingToc'),
      callback: () => { this.floatingToc.openSearchActive() },
    })

    const viewActions: Array<readonly [string, string]> = [
      ['move-up', t('command.moveUp')],
      ['move-down', t('command.moveDown')],
      ['move-promote', t('command.movePromote')],
      ['move-demote', t('command.moveDemote')],
      ['copy', t('command.copy')],
      ['cut', t('command.cut')],
      ['paste', t('command.paste')],
      ['paste-sibling', t('command.pasteSibling')],
      ['copy-title', t('command.copyTitle')],
      ['body', t('command.body')],
      ['rename', t('command.rename')],
      ['expand', t('command.expand')],
      ['collapse', t('command.collapse')],
      ['undo', t('command.undo')],
      ['redo', t('command.redo')],
      ['search', t('command.search')],
      ['focus-branch', t('command.focusBranch')],
      ['exit-focus', t('command.exitFocus')],
      ['toggle-all-bodies', t('command.toggleAllBodies')],
      ...[1, 2, 3, 4, 5, 6].map(level => [`level-${level}`, t('command.level', level)] as const),
    ]
    for (const [id, name] of viewActions) {
      this.addCommand({
        id,
        name,
        checkCallback: checking => {
          const view = this.app.workspace.getActiveViewOfType(MindmapView)
          if (!view || (id.startsWith('move-') && !view.canMoveBranch(id))) return false
          if (!checking) void view.runAction(id)
          return true
        },
      })
    }

    this.addCommand({
      id: 'perf-report',
      name: t('command.perfReport'),
      callback: () => {
        const view = this.app.workspace.getActiveViewOfType(MindmapView) ?? this.mindmapViews()[0]
        new Notice(view ? view.perfReport() : t('notice.openMindmapFirst'), 12000)
      },
    })

    this.addCommand({
      id: 'follow-report',
      name: t('command.followReport'),
      callback: () => {
        const views = this.mindmapViews()
        if (views.length === 0) {
          new Notice(t('notice.openMindmapFirst'))
          return
        }
        const text = views.map(v => v.diagnostics()).join('\n\n')
        new Notice(`${text}\n\n${t('notice.copiedToClipboard')}`, 30000)
        void navigator.clipboard.writeText(text).catch(() => undefined)
      },
    })

    if (typeof this.app.workspace.onLayoutReady === 'function') {
      this.app.workspace.onLayoutReady(() => {
        if (this.disposed || typeof this.app.vault.getMarkdownFiles !== 'function') return
        const files = this.app.vault.getMarkdownFiles()
        if (files.length === 0) return
        const existingPaths = new Set(files.map(f => f.path))
        this.styles.pruneMissing(existingPaths)
        this.openAs.pruneMissing(existingPaths)
        this.preferences.pruneMissing(existingPaths)
      })
    }
  }

  private mindmapViews(): MindmapView[] {
    return this.app.workspace
      .getLeavesOfType(VIEW_TYPE_MINDMAP)
      .map(leaf => leaf.view)
      .filter((v): v is MindmapView => v instanceof MindmapView)
  }

  async loadSettings(): Promise<void> {
    this.settings = normalizeSettings(await this.loadData())
    const persist = (): void => {
      this.saveSettings().catch((err: unknown) => console.error('[outline-mindmap]', err))
    }
    this.styles = new StyleStore(this.settings.styles, persist)
    this.openAs = new OpenAsStore(this.settings.openAs, persist)
    this.preferences = new ViewPreferences(this.settings.views, persist, createLocalViewportStore(this.app))
    const preferences = this.preferences
    this.register(() => preferences.flush())
  }

  async saveSettings(): Promise<void> {
    const snapshot = compactSettingsForSave(this.settings, true)
    const write = this.settingsWrite.catch(() => {}).then(() => this.saveData(snapshot))
    this.settingsWrite = write
    await write
  }

  refreshViewUi(): void {
    for (const view of this.mindmapViews()) view.refreshUi()
  }

  refreshMapMode(): void {
    for (const view of this.mindmapViews()) void view.refreshMapMode()
  }

  refreshFloatingToc(): void {
    this.floatingToc?.syncSettings()
  }

  reloadMindmaps(): void {
    for (const view of this.mindmapViews()) void view.reparse()
  }

  async openSidebarMindmapFor(file: TFile): Promise<MindmapView | null> {
    const workspace = this.app.workspace
    const inSidebar = (leaf: WorkspaceLeaf): boolean => leaf.getRoot() === workspace.rightSplit
    const existing = workspace
      .getLeavesOfType(VIEW_TYPE_MINDMAP)
      .find(leaf => inSidebar(leaf))
    const leaf = existing ?? workspace.getRightLeaf(false)
    if (!leaf) return null
    if (!existing) await leaf.setViewState({ type: VIEW_TYPE_MINDMAP, active: true })
    await workspace.revealLeaf(leaf)
    const view = leaf.view instanceof MindmapView ? leaf.view : null
    if (view) await view.showFile(file)
    return view
  }

  async focusHeadingInMindmap(file: TFile, line: number): Promise<void> {
    const view = await this.openSidebarMindmapFor(file)
    if (view) await view.focusHeadingByLine(file, line)
  }

  private async replay(leaf: WorkspaceLeaf | null): Promise<void> {
    const view = leaf?.view
    if (!leaf || !this.settings.rememberOpenAs || !(view instanceof MarkdownView) || !view.file) return
    if (this.searchNotes.get(leaf) === view.file) return
    this.searchNotes.delete(leaf)
    if (this.openAs.isMindmap(view.file.path)) await this.openAsMindmap(view.file, leaf)
  }

  private leafShowing(file: TFile): WorkspaceLeaf | undefined {
    return this.app.workspace
      .getLeavesOfType('markdown')
      .find(leaf => leaf.getViewState().state?.['file'] === file.path)
  }

  private async openAsMindmap(file: TFile, leaf?: WorkspaceLeaf): Promise<void> {
    const target = leaf ?? this.app.workspace.getLeaf('tab')
    const original = target.view
    const noteMode = original instanceof MarkdownView && original.file === file
      ? original.getMode()
      : this.openAs.noteModeOf(file.path)
    this.searchNotes.delete(target)
    const search = this.searches.get(target)
    await this.switchForm(target, {
      type: VIEW_TYPE_MINDMAP,
      active: true,
      state: { file: file.path, pinned: true, noteMode },
    }, search?.file === file ? search.state : undefined)
    if (target.view instanceof MindmapView) this.searches.delete(target)
    await this.app.workspace.revealLeaf(target)
  }

  async openAsNote(leaf: WorkspaceLeaf, file: TFile, mode: NoteMode = this.openAs.noteModeOf(file.path)): Promise<void> {
    this.fileHistory.clear(file)
    this.openAs.forget(file.path)
    await this.switchForm(leaf, {
      type: 'markdown',
      active: true,
      state: { file: file.path, mode },
    })
  }

  async openSearchResult(
    leaf: WorkspaceLeaf,
    file: TFile,
    state: SearchState,
    mode: NoteMode = this.openAs.noteModeOf(file.path),
  ): Promise<void> {
    this.searchNotes.set(leaf, file)
    this.searches.delete(leaf)
    this.fileHistory.clear(file)
    await this.switchForm(leaf, {
      type: 'markdown',
      active: true,
      state: { file: file.path, mode },
    }, state)
  }

  private switchForm(leaf: WorkspaceLeaf, state: ViewState, ephemeral?: SearchState): Promise<void> {
    return leaf.setViewState({ ...state, popstate: true } as ViewState, ephemeral)
  }

  private async activateView(where: 'tab' | 'right'): Promise<void> {
    const workspace = this.app.workspace
    const inSidebar = (leaf: WorkspaceLeaf): boolean => leaf.getRoot() === workspace.rightSplit

    if (where === 'tab') {
      const file = workspace.getActiveViewOfType(MindmapView)?.sourceFile ?? workspace.getActiveFile()
      if (!file || file.extension !== 'md') return
      const opening = this.openingMaps.then(async () => {
        const maps = workspace.getLeavesOfType(VIEW_TYPE_MINDMAP)
          .filter(leaf => !inSidebar(leaf) && leaf.getViewState().state?.commandMap === true)
        const matching = maps.find(leaf => leaf.getViewState().state?.file === file.path)
        const leaf = matching ?? (this.settings.mapMode !== 'independent' ? maps[0] : undefined)
          ?? workspace.getLeaf('tab')
        if (!matching) {
          await leaf.setViewState({
            type: VIEW_TYPE_MINDMAP,
            active: true,
            state: { file: file.path, pinned: true, commandMap: true },
          })
        }
        await workspace.revealLeaf(leaf)
      })
      this.openingMaps = opening.catch(error => {
        console.error(error)
        new Notice(t('notice.openMapFailed'))
      })
      await this.openingMaps
      return
    }

    const existing = workspace
      .getLeavesOfType(VIEW_TYPE_MINDMAP)
      .find(leaf => inSidebar(leaf))
    const leaf = existing ?? workspace.getRightLeaf(false)
    if (!leaf) return
    if (!existing) await leaf.setViewState({ type: VIEW_TYPE_MINDMAP, active: true })
    await workspace.revealLeaf(leaf)
  }
}

export type { MsgKey }
