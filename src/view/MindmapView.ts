/**
 * Mindmap view orchestrator coordinating OutlineSession state, Stage rendering,
 * BodyWorkspace, ContextMenu, CanvasSearch, FocusMode, CursorFollow, and StyleInspector.
 */

import {
  FileView,
  ItemView,
  MarkdownView,
  Menu,
  Notice,
  Platform,
  loadMathJax,
  type TFile,
  type ViewStateResult,
  type WorkspaceLeaf,
} from 'obsidian'
import { bodyIndicators, inlineBodyIndicators, readInlineBody } from '../core/body'
import { applyPlan } from '../core/editplan'
import { applyHeadingFilter, clearHeadingFilter } from '../core/folding'
import { joinLines, parse } from '../core/parser'
import { reconcile, type CrossParentHint } from '../core/reconcile'
import {
  maxDepthDrop,
  moveSubtree,
  navigate,
  removeSubtree,
  resolveAt,
  selectionAfterRemoval,
  visibleAncestor,
  type EditIntent,
  type NavDirection,
} from '../core/tree'
import type { EditPlan, MindNode, MindTree, ParseOptions } from '../core/types'
import { CoreError } from '../core/types'
import { DocumentBridge, type DocumentChange } from '../doc/DocumentBridge'
import type { HistoryDirection } from '../doc/FileHistory'
import { t } from '../i18n'
import {
  CULL_THRESHOLD,
  DEFAULT_LAYOUT,
  boundsOf,
  buildDescendantCounts,
  filterVisibleNodes,
  layout,
  rootSide,
  sideOf,
  subtreeBounds,
  visibleNodes,
  type NodeSide,
} from '../layout'
import type { Box, LayoutDirection, LayoutOptions, LayoutResult } from '../layout/types'
import type { NoteMode } from '../settings/OpenAsStore'
import type { MindmapHost } from '../settings/SettingsTab'
import { DEFAULT_STYLE, type MindmapStyle } from '../settings/StyleStore'
import type { ViewportSlot, ViewportState } from '../settings/ViewPreferences'
import { readLocalState, writeLocalState } from '../settings/localState'
import { BodyWorkspace } from './BodyWorkspace'
import { Canvas, type CanvasInsets } from './Canvas'
import { CanvasSearch } from './CanvasSearch'
import { runClipboardAction } from './ClipboardOps'
import { Connectors } from './Connectors'
import { showCanvasMenuAt, type MenuPosition } from './ContextMenu'
import { CursorFollow } from './CursorFollow'
import { DragController, subtreeIds, type DropResult } from './DragController'
import { EditSession, type Session } from './EditSession'
import { InlineEditor, type CommitNext } from './Editor'
import { FocusMode } from './FocusMode'
import { InlineCardManager } from './InlineCardManager'
import { LayoutMotion, MOTION_NODE_LIMIT } from './LayoutMotion'
import { NodeRenderer } from './NodeRenderer'
import {
  applyStyleVars,
  cachedExpandedSize,
  classifyStyleChange,
  createCurrentExportLayer,
  createExportLayer,
  styleChangesFont,
  type StyleChangeKind,
} from './StyleBridge'
import { StyleInspector, type ExportPrefs } from './StyleInspector'
import { Toolbar, ZoomIndicator } from './Toolbar'
import { TouchActionBar } from './TouchActionBar'
import { EMPTY_MOBILE_INSETS, MobileInsetTracker, type MobileInsetSnapshot } from './mobileInsets'
import { ExportSizeError, exportMap } from './exportMap'
import { fileToShow } from './follow'
import { BODY_ICON_EXTRA_W, BODY_TOGGLE_CLEARANCE_W, clearMeasureCache, headingFont, measureNode, readFont, toggleSize, type FontSpec } from './measure'
import { searchState, searchTargets, type SearchState } from './search'

export const VIEW_TYPE_MINDMAP = 'outline-mindmap'

export class MindmapView extends ItemView {
  private bodyWorkspace: BodyWorkspace | null = null
  private inlineCards: InlineCardManager | null = null
  private canvasSearch: CanvasSearch | null = null
  private focusMode: FocusMode | null = null
  private cursorFollow: CursorFollow | null = null
  private inspector: StyleInspector | null = null
  private exportPrefs: Partial<ExportPrefs> | undefined
  private editSession: EditSession | null = null
  private zoomHud: ZoomIndicator | null = null
  private touchBar: TouchActionBar | null = null
  private hudTop: HTMLElement | null = null
  private touchMode = Platform.isMobile
  private mobileInsets: MobileInsetSnapshot = { ...EMPTY_MOBILE_INSETS }
  private insetTracker: MobileInsetTracker | null = null

  private loadGeneration = 0
  private headingLevel = 0
  private readonly manualCollapsed = new Set<string>()
  private readonly revealedInFilter = new Set<string>()
  private lastJumpAt = 0

  private canvas!: Canvas
  private nodeRenderer!: NodeRenderer
  private connectors!: Connectors
  private editor!: InlineEditor
  private drag!: DragController
  private bridge!: DocumentBridge
  private toolbar!: Toolbar
  private empty!: HTMLElement

  private file: TFile | null = null
  private tree: MindTree | null = null
  private visibleNodesCache: MindNode[] = []
  private descendantCountsCache = new Map<string, number>()
  private bodyIndicatorsCache: ReadonlySet<string> = new Set()
  private inlineBodyIdsCache: ReadonlySet<string> = new Set()
  private lastCardDims = ''
  private cullFrame: number | null = null
  private headingFonts: FontSpec[] = []
  private font: FontSpec | null = null
  private boxes: LayoutResult = new Map()
  private bounds: Box = { x: 0, y: 0, w: 0, h: 0 }
  private direction: LayoutDirection = DEFAULT_LAYOUT.direction
  private style: MindmapStyle = DEFAULT_STYLE
  private unsubscribeStyle: (() => void) | null = null
  private unsubscribePreferences: (() => void) | null = null
  private initialViewport: ViewportState | undefined
  private styleViewport: ViewportState | undefined
  private previewingStyle = false
  private noteMode: NoteMode = 'source'
  private locked = false
  private forcedLock = false
  private modeObserver: MutationObserver | null = null
  private modeContainers: HTMLElement[] = []

  private readonly selection = new Set<string>()
  private focusId: string | null = null
  private order: string[] = []
  private pendingText: string | null = null
  private resyncing = false
  private historyBusy = 0

  private get session(): Session | null {
    return this.editSession?.current ?? null
  }

  private set session(value: Session | null) {
    if (this.editSession) this.editSession.current = value
  }

  private search: { state: SearchState; path: string | null; pending: boolean } | null = null
  private searchBar!: HTMLElement
  private searchFocusId: string | null = null

  private motion!: LayoutMotion
  private reducedMotion: MediaQueryList | null = null
  private needsFit = true
  private ready = false
  private pendingPath: string | null = null
  private pinned = false
  commandMap = false

  get sourceFile(): TFile | null { return this.file }

  private readonly trail: string[] = []
  private readonly bornAt = Date.now()

  constructor(
    leaf: WorkspaceLeaf,
    private readonly host: MindmapHost,
  ) {
    super(leaf)
    this.editSession = new EditSession({
      canEdit: () => this.canEdit(),
      historyBusy: () => this.historyBusy,
      hasFile: () => this.file !== null,
      tree: () => this.tree,
      boxes: () => this.boxes,
      focusId: () => this.focusId,
      setSelection: id => this.setSelection(id),
      nodeById: id => this.nodeById(id),
      clearSelectionId: id => {
        this.selection.delete(id)
        if (this.focusId === id) this.focusId = null
      },
      clearManualCollapsed: id => { this.manualCollapsed.delete(id) },
      parseOptions: () => this.parseOptions(),
      editor: () => this.editor,
      editorBox: (id, box) => {
        const node = this.nodeById(id)
        return node && this.inlineCards?.isExpanded(node, this.inlineBodyIdsCache)
          ? this.inlineCards.headerBoxFor(id, box)
          : box
      },
      canvas: () => this.canvas,
      ensureVisible: box => this.ensureBoxVisible(box),
      prepareForEdit: box => {
        if (this.touchMode && typeof this.canvas.focusForEdit === 'function') {
          this.canvas.focusForEdit(box, 0.95, this.mobileInsets.bottom + 64, 0.42, this.mobileInsets.top + 64)
        } else {
          this.ensureBoxVisible(box)
        }
      },
      onSessionChange: () => {
        this.contentEl.toggleClass?.('is-editing-node', this.session !== null)
        this.syncTouchBar()
      },
      draw: () => this.draw(),
      select: id => this.select(id),
      reveal: id => this.reveal(id),
      flushPending: () => this.flushPending(),
      applyEdit: (plan, locate, expectedText) => this.applyEdit(plan, locate, expectedText),
      report: err => this.report(err),
    })
  }

  override getViewType(): string {
    return VIEW_TYPE_MINDMAP
  }

  override getDisplayText(): string {
    return this.file ? t('view.titleWithNote', this.file.basename) : t('view.title')
  }

  override getIcon(): string {
    return 'network'
  }

  private showDocRootActive(): boolean {
    return !!this.host.settings.showDocRoot && !!this.file && !this.focusMode?.rootId
  }

  private nodeById(id: string | null): MindNode | undefined {
    if (!id || !this.tree) return undefined
    if (id === this.tree.root.id) return this.showDocRootActive() ? this.tree.root : undefined
    return this.tree.byId.get(id)
  }

  private viewWin(): Window {
    return this.contentEl.ownerDocument?.defaultView ?? window
  }

  // ── Search (Obsidian eState + in-canvas Mod+F) ─────────────────

  override getEphemeralState(): Record<string, unknown> {
    return this.search ? { ...this.search.state } : {}
  }

  override setEphemeralState(value: unknown): void {
    const state = searchState(value)
    if (!state) return
    this.searchFocusId = null
    this.search = { state, path: this.pendingPath ?? this.file?.path ?? null, pending: true }
    if (this.ready && this.tree) this.applySearch()
  }

  private clearSearch(): void {
    this.search = null
    this.searchFocusId = null
    this.nodeRenderer?.setSearch(new Map())
    this.searchBar?.empty()
    this.searchBar?.addClass('is-hidden')
    this.syncTouchBar()
  }

  private applySearch(): void {
    const request = this.search
    const tree = this.tree
    if (!request || !tree || !this.file || !this.ready) return
    if (request.path !== null && request.path !== this.file.path) { this.clearSearch(); this.draw(); return }
    const targets = searchTargets(tree, request.state)
    if (!targets) {
      this.clearSearch()
      this.draw()
      new Notice(t('notice.searchStale'))
      return
    }
    const highlights = new Map<string, string[]>()
    for (const target of targets) {
      if (!target.node) continue
      const terms = highlights.get(target.node.id) ?? []
      if (!target.body && target.text) terms.push(target.text)
      highlights.set(target.node.id, terms)
    }
    this.nodeRenderer.setSearch(highlights)
    const first = targets.find(target => target.node)
    if (request.pending && first?.node) {
      this.headingLevel = 0
      this.rememberLevel(0)
      this.revealedInFilter.clear()
      clearHeadingFilter(tree)
      for (const target of targets) {
        for (let parent = target.node?.parent; parent; parent = parent.parent) {
          parent.collapsed = false
          this.manualCollapsed.delete(parent.id)
        }
      }
      this.setSelection(first.node.id)
      this.searchFocusId = first.node.id
    }
    this.searchBar.empty()
    this.searchBar.removeClass('is-hidden')
    this.searchBar.createSpan({ text: t(targets.some(x => x.body) ? 'search.body' : 'search.matches', targets.length) })
    const open = this.searchBar.createEl('button', { text: t('search.openNote') })
    open.addEventListener('click', () => {
      const file = this.file
      if (file) void this.host.openSearchResult(this.leaf, file, request.state, this.noteMode).catch(err => this.report(err))
    })
    const close = this.searchBar.createEl('button', { text: t('search.clear') })
    close.addEventListener('click', () => { this.clearSearch(); this.draw(); this.canvas.focus() })

    const bodyIndex = targets.findIndex(target => target.body)
    if (bodyIndex >= 0) {
      const { content, matches } = request.state.match
      const [from, to] = matches[bodyIndex]!
      const start = Math.max(content.lastIndexOf('\n', Math.max(0, from - 1)) + 1, from - 48)
      const lineEnd = content.indexOf('\n', to)
      const end = Math.min(lineEnd < 0 ? content.length : lineEnd, to + 96)
      const excerpt = this.searchBar.createDiv({ cls: 'om-search-excerpt' })
      excerpt.appendText((start > 0 ? '…' : '') + content.slice(start, from))
      excerpt.createEl('mark', { cls: 'om-search-match', text: content.slice(from, Math.min(to, from + 160)) + (to - from > 160 ? '…' : '') })
      excerpt.appendText(content.slice(to, end) + (end < content.length ? '…' : ''))
    }
    this.draw()
    this.focusSearch()
    request.pending = false
    this.syncTouchBar()
  }

  private focusSearch(): void {
    if (!this.searchFocusId) return
    const box = this.boxes.get(this.searchFocusId)
    if (box && this.canvas.centerOn(box, true, 0.85)) {
      this.searchFocusId = null
      this.needsFit = false
    }
  }

  private openCanvasSearch(): void {
    if (!this.tree) return
    if (this.search) this.clearSearch()
    this.canvasSearch?.open()
    this.contentEl.toggleClass?.('is-canvas-searching', Boolean(this.canvasSearch?.active))
  }

  // ── Viewport & Locks ──────────────────────────────────────────

  private focusEditedNode(id: string): void {
    const box = this.boxes.get(id)
    if (!box) return
    if (this.touchMode && typeof this.canvas.focusForEdit === 'function') {
      this.canvas.focusForEdit(box, 0.95, this.mobileInsets.bottom + 64, 0.42, this.mobileInsets.top + 64)
    } else {
      this.ensureBoxVisible(box)
    }
  }

  private resizeCanvas(): void {
    this.initializeViewport()
    this.focusSearch()
    this.bodyWorkspace?.clampFloatingCards()
    if (this.touchMode && this.session) {
      this.focusEditedNode(this.session.node.id)
    }
  }

  private viewportSlot(): ViewportSlot {
    const root = this.leaf?.getRoot?.()
    const ws = this.app?.workspace
    if (root && (root === ws?.rightSplit || root === ws?.leftSplit)) return 'sidebar'
    return 'main'
  }

  private safeCanvasInsets(): CanvasInsets {
    const hasOverlay = this.hasOverlayOpen()
    return {
      top: this.mobileInsets.top + (this.touchMode ? 44 : 0),
      bottom: this.mobileInsets.bottom + (this.touchMode && !hasOverlay ? 58 : 0),
      left: this.mobileInsets.left,
      right: this.mobileInsets.right,
    }
  }

  private hasOverlayOpen(): boolean {
    return Boolean(this.inspector || this.bodyWorkspace?.activeCard || this.search)
  }

  private initializeViewport(): void {
    if (!this.needsFit) return
    if (typeof this.canvas.hasUsableSize === 'function' && !this.canvas.hasUsableSize()) return
    const insets = this.safeCanvasInsets()
    const width = typeof this.canvas.getSize === 'function' ? this.canvas.getSize().width : 800
    const isNarrow = this.viewportSlot() === 'sidebar' || width < 520
    const restored = this.initialViewport
      ? this.canvas.restore(this.initialViewport, this.boxes.values())
      : isNarrow
        ? this.canvas.fit(this.bounds, false, insets, {
            minReadableScale: 0.72,
            anchor: this.direction === 'left' ? 'top-right' : 'top-left',
          })
        : this.canvas.fit(this.bounds, false, insets)
    if (restored) {
      this.needsFit = false
      this.initialViewport = undefined
      this.canvas.viewport?.removeClass?.('om-viewport-pending')
    }
  }

  private rememberViewport(): void {
    if (!this.file || this.needsFit || !this.boxes.size || this.focusMode?.active) return
    const viewport = this.canvas.snapshot()
    if (viewport) this.host.preferences.rememberViewport(this.file.path, viewport, this.viewportSlot())
  }

  private defaultLocked(): boolean {
    const mode = this.host.settings.defaultLock
    return mode === 'always' || (mode === 'mobile' && Platform.isMobile)
  }

  private isReadingLocked(file: TFile): boolean {
    if (Platform.isMobile) return false
    return this.bridge.isReading(file) || (this.file === file && this.noteMode === 'preview')
  }

  private canWriteFile(file: TFile): boolean {
    return !this.host.preferences.isLocked(file.path, this.defaultLocked()) && !this.isReadingLocked(file)
  }

  private canEdit(): boolean {
    this.syncLock()
    return !!this.file && !this.locked
  }

  private syncLock(force = false): void {
    const mode = this.file ? this.bridge.noteMode(this.file) : null
    if (mode) this.noteMode = mode
    else if (!this.pinned) this.noteMode = 'source'
    const forced = !Platform.isMobile && !!this.file && this.noteMode === 'preview'
    const locked = forced || (!!this.file && this.host.preferences.isLocked(this.file.path, this.defaultLocked()))
    const changed = locked !== this.locked || forced !== this.forcedLock
    this.locked = locked
    this.forcedLock = forced
    if (locked && changed) {
      this.drag.cancel()
      this.cancelSession()
      this.flushPending()
    }
    if (changed || force) {
      this.contentEl.toggleClass('is-locked', locked)
      this.toolbar.setLocked(locked, forced, !!this.file)
      this.bodyWorkspace?.setWritable(!locked)
      this.inlineCards?.setWritable(!locked)
      this.syncTouchBar()
    }
  }

  private toggleLock(): void {
    this.syncLock()
    if (this.file && !this.forcedLock) {
      this.host.preferences.setLocked(this.file.path, !this.locked, this.defaultLocked())
    }
  }

  refreshUi(): void {
    this.zoomHud?.setVisible(this.host.settings.showZoomIndicator)
    const cardDims = `${this.host.settings.cardWidth}x${this.host.settings.cardMaxHeight}`
    if (this.lastCardDims && cardDims !== this.lastCardDims) {
      this.inlineCards?.clearHeightCache()
      if (this.ready && this.inlineCards?.hasAnyExpanded) this.draw()
    }
    this.lastCardDims = cardDims
    this.syncLock(true)
    this.syncTouchBar()
  }

  private observeNoteMode(): void {
    if (Platform.isMobile || typeof MutationObserver === 'undefined') return
    const containers = this.app.workspace.getLeavesOfType('markdown')
      .map(leaf => leaf.view)
      .filter((view): view is MarkdownView => view instanceof MarkdownView && view.file === this.file)
      .map(view => view.contentEl)
    if (containers.length === this.modeContainers.length &&
        containers.every((el, index) => el === this.modeContainers[index])) return
    this.modeObserver?.disconnect()
    this.modeContainers = containers
    this.modeObserver = new MutationObserver(() => this.syncLock())
    for (const el of containers) {
      this.modeObserver.observe(el, {
        attributes: true,
        attributeFilter: ['class', 'style'],
        childList: true,
        subtree: false,
      })
    }
  }

  // ── View State ────────────────────────────────────────────────

  override getState(): Record<string, unknown> {
    return {
      ...super.getState(),
      file: this.file?.path ?? this.pendingPath ?? null,
      commandMap: this.commandMap,
      pinned: this.pinned,
      noteMode: this.noteMode,
    }
  }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await super.setState(state, result)
    const { file: path, pinned, noteMode, commandMap } =
      (state as { file?: unknown; pinned?: unknown; noteMode?: unknown; commandMap?: unknown } | null) ?? {}
    if (typeof path !== 'string') return
    this.commandMap = commandMap === true
    this.setPinned(this.commandMap ? this.host.settings.mapMode !== 'follow' : pinned === true)
    if (this.commandMap) this.navigation = false
    if (this.pinned || !this.ready || this.file?.path === path) {
      this.noteMode = noteMode === 'preview' ||
        (noteMode === undefined && this.host.settings.openAs?.[path]?.noteMode === 'preview') ? 'preview' : 'source'
    }
    if (!this.ready) {
      this.pendingPath = path
      return
    }
    await this.showRestored(path)
    this.syncLock(true)
  }

  async refreshMapMode(): Promise<void> {
    if (this.commandMap) {
      this.pinned = this.host.settings.mapMode !== 'follow'
      this.app.workspace.requestSaveLayout()
    }
    if (this.ready) await this.syncActiveFile()
  }

  private setPinned(pinned: boolean): void {
    this.pinned = pinned
    this.navigation = pinned
  }

  private async showRestored(path: string): Promise<boolean> {
    const target = fileToShow(
      this.app.vault.getFileByPath(path),
      this.activeMarkdownFile(),
      this.pinned || (!this.commandMap && this.host.settings.lockFile),
    )
    if (target) await this.showFile(target)
    return target !== null
  }

  async showFile(file: TFile): Promise<void> {
    if (this.file?.path === file.path) {
      if (this.tree) return
    } else {
      this.adoptFile(file)
      this.draw()
    }
    const generation = ++this.loadGeneration
    const text = await this.bridge.loadText(file)
    if (generation !== this.loadGeneration || this.file?.path !== file.path) return
    this.refresh(text)
  }

  override onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source)
    const file = this.file
    if (!file) return
    menu.addItem(item => item.setTitle(t('menu.undo')).setIcon('undo-2')
      .setDisabled(!this.canEdit() || !!this.historyBusy || !!this.session)
      .onClick(() => void this.stepHistory('undo')))
    menu.addItem(item => item.setTitle(t('menu.redo')).setIcon('redo-2')
      .setDisabled(!this.canEdit() || !!this.historyBusy || !!this.session)
      .onClick(() => void this.stepHistory('redo')))
    menu.addItem(item => item
      .setTitle(t('menu.openAsNote'))
      .setIcon('file-text')
      .onClick(() => void this.host.openAsNote(this.leaf, file, this.noteMode)))
  }

  // ── Lifecycle ─────────────────────────────────────────────────

  override async onOpen(): Promise<void> {
    try {
      await loadMathJax()
    } catch {
      // MathJax may be unavailable offline or in minimal test environments
    }

    const host = this.contentEl
    const win = this.viewWin()
    this.motion = new LayoutMotion({
      now: () => win.performance.now(),
      request: callback => win.requestAnimationFrame(callback),
      cancel: id => win.cancelAnimationFrame(id),
    })
    this.reducedMotion = win.matchMedia('(prefers-reduced-motion: reduce)')
    const onMotionChange = (): void => { if (this.ready) this.draw() }
    this.reducedMotion.addEventListener('change', onMotionChange)
    this.register(() => this.reducedMotion?.removeEventListener('change', onMotionChange))

    host.empty()
    host.addClass('om-root')

    this.canvas = new Canvas(host, () => this.resizeCanvas(), {
      onUserChange: () => this.rememberViewport(),
      onGestureStart: () => {
        this.motion.finish()
        this.drag.cancel()
        this.cancelSession()
        this.flushPending()
      },
      panNodes: () => !this.drag.active,
      onScaleChange: scale => this.zoomHud?.setScale(scale),
      onTransform: () => this.scheduleCullRefresh(),
      wheelBindings: () => this.host.settings.wheel,
    })

    this.empty = host.createDiv({ cls: 'om-empty', text: t('view.empty') })
    this.searchBar = host.createDiv({ cls: 'om-search-bar is-hidden' })
    this.hudTop = host.createDiv({ cls: 'om-hud-top' })

    this.toolbar = new Toolbar(this.hudTop, {
      fit: () => this.fitToScreen(),
      expandAll: () => {
        const scope = this.focusRootNode()
        const hasCollapsed = scope
          ? hasCollapsedInSubtree(scope)
          : (this.tree ? hasCollapsedNodes(this.tree) : false)
        this.setAllCollapsed(!hasCollapsed)
      },
      foldMenu: event => this.openFoldMenu(event),
      search: () => this.openCanvasSearch(),
      toggleLock: () => this.toggleLock(),
      openStyle: () => this.openStyle(),
      afterAction: () => this.canvas.focus(),
    })
    this.lastCardDims = `${this.host.settings.cardWidth}x${this.host.settings.cardMaxHeight}`

    this.zoomHud = new ZoomIndicator(host, {
      zoom: factor => this.canvas.zoomBy(factor, true),
      resetZoom: () => this.canvas.resetZoom(true),
      afterAction: () => this.canvas.focus(),
    })
    this.zoomHud.setVisible(this.host.settings.showZoomIndicator)

    this.connectors = new Connectors(this.canvas.content.createSvg('svg', { cls: 'om-svg' }))
    const nodeLayer = this.canvas.content.createDiv({ cls: 'om-nodes' })
    this.nodeRenderer = new NodeRenderer(nodeLayer)

    this.editor = new InlineEditor(this.canvas.content, {
      onInput: this.onEditorInput,
      onCommit: this.onEditorCommit,
      onCancel: this.onEditorCancel,
      isTouch: () => this.touchMode,
    })

    this.drag = new DragController(nodeLayer, {
      canvas: this.canvas,
      tree: () => this.tree,
      boxes: () => this.boxes,
      order: () => this.order,
      enabled: () => this.canEdit() && !this.editor.active && this.session === null && this.tree !== null && !this.historyBusy,
      onTouchDragStart: () => {
        this.canvas.releasePan()
      },
      onTouchLongPress: (nodeId, x, y) => this.openTouchMenu(nodeId, x, y),
      onDrop: this.onDrop,
      onVisual: (dragging, into) => this.nodeRenderer.setDragVisual(dragging, into),
    })

    this.bridge = new DocumentBridge(
      this.app,
      this.onDocumentChange,
      this.host.fileHistory,
      file => this.canWriteFile(file),
      () => this.viewWin(),
    )
    this.bridge.start(this)

    this.inlineCards = new InlineCardManager({
      owner: this,
      app: this.app,
      hostEl: host,
      bridge: () => this.bridge,
      file: () => this.file,
      tree: () => this.tree,
      canEdit: () => this.canEdit(),
      parseOptions: () => this.parseOptions(),
      cardWidth: () => this.host.settings.cardWidth,
      cardMaxHeight: () => this.host.settings.cardMaxHeight,
      viewportWidth: () => this.canvas.getSize?.().width ?? host.clientWidth ?? 800,
      onRefresh: text => this.refresh(text),
      onLayoutChange: () => { if (this.ready) this.draw() },
      onSelectNode: id => {
        this.setSelection(id)
        this.nodeRenderer.setSelection(this.selection)
        this.syncTouchBar()
      },
      onEnsureNodeVisible: id => {
        const box = this.boxes.get(id)
        if (box) this.ensureBoxVisible(box)
      },
      onPopOutToBodyCard: node => { void this.bodyWorkspace?.open(node) },
      onEditingChange: () => {
        this.contentEl.toggleClass?.('is-editing-inline-body', Boolean(this.inlineCards?.editing))
        this.syncTouchBar()
      },
    })

    this.bodyWorkspace = new BodyWorkspace({
      owner: this,
      app: this.app,
      hostEl: host,
      bridge: () => this.bridge,
      file: () => this.file,
      tree: () => this.tree,
      canEdit: () => this.canEdit(),
      defaultDocked: () => this.host.settings.bodyDefaultMode === 'docked',
      parseOptions: () => this.parseOptions(),
      onRefresh: text => this.refresh(text),
      onBeforeOpen: () => {
        if ((host.clientWidth || 800) <= 650 && this.inspector) {
          this.inspector.close()
        }
      },
      onAfterClose: () => {
        this.canvas.focus()
        this.syncTouchBar()
      },
      onSurfaceChange: () => this.syncTouchBar(),
      onSelect: id => {
        this.setSelection(id)
        this.nodeRenderer.setSelection(this.selection)
        this.syncTouchBar()
      },
      onRevealNode: id => {
        const box = this.boxes.get(id)
        if (box) this.ensureBoxVisible(box)
      },
      isFocused: id => this.focusId === id,
      getBottomInset: () => this.mobileInsets.bottom,
    })

    this.focusMode = new FocusMode(this.hudTop, {
      tree: () => this.tree,
      noteTitle: () => this.file?.basename ?? '',
      onChange: () => {
        this.draw()
        this.canvas.fit(this.bounds, true, this.safeCanvasInsets())
        this.canvas.focus()
      },
    })

    this.canvasSearch = new CanvasSearch(this.hudTop, {
      tree: () => this.tree,
      focusRootId: () => this.focusMode?.rootId ?? null,
      bodyTextFor: node => {
        if (!this.host.settings.nodeBody || !this.tree || node.depth === 0) return ''
        return readInlineBody(this.tree, node)
      },
      onRevealNode: id => this.revealNodeInFilter(id),
      onChange: (matches, focusId) => {
        this.nodeRenderer.setSearch(matches)
        if (focusId) this.setSelection(focusId)
        this.draw()
        if (focusId) {
          const box = this.boxes.get(focusId)
          if (box) {
            if (this.mobileInsets.keyboardOpen && typeof this.canvas.focusForEdit === 'function') {
              this.canvas.focusForEdit(box, 0.85, this.mobileInsets.bottom, 0.42)
            } else {
              this.canvas.centerOn(box, true, 0.85)
            }
          }
        }
        this.syncTouchBar()
      },
      onClose: () => {
        this.contentEl.toggleClass?.('is-canvas-searching', false)
        this.canvas.focus()
      },
    })

    this.touchBar = new TouchActionBar(host, {
      onEdit: () => {
        if (this.focusId && this.nodeById(this.focusId)?.depth !== 0) this.beginRename(this.focusId)
      },
      onAddChild: () => this.startChild(),
      onAddSibling: () => this.startSibling(),
      onAddRoot: () => this.beginDraft({ type: 'root', level: 1 }),
      onOpenBody: () => {
        const node = this.selectedNode()
        if (node && node.depth > 0) {
          this.canvas.cancelGesture()
          void this.bodyWorkspace?.open(node)
        }
      },
      onFocusBranch: () => {
        if (this.focusId && this.nodeById(this.focusId)?.depth !== 0) this.focusMode?.enter(this.focusId)
      },
      onToggleCollapse: () => {
        const node = this.selectedNode()
        if (node && node.children.length > 0) this.setCollapsed(node, !node.collapsed)
      },
      onMoreMenu: rect => {
        this.openContextMenuAt(
          { clientX: Math.round(rect.left + rect.width / 2), clientY: Math.round(rect.top - 6) },
          this.focusId ?? undefined,
        )
      },
      onUnlock: () => this.toggleLock(),
      onUndo: () => { void this.stepHistory('undo') },
      onRedo: () => { void this.stepHistory('redo') },
      onCommitEdit: next => this.editor.commit(next),
      onCancelEdit: () => this.editor.cancel(),
    })

    if (Platform.isMobile) {
      this.insetTracker = new MobileInsetTracker({
        measureEl: host,
        targetEl: host,
        isMobile: () => Platform.isMobile,
        onChange: snapshot => {
          const kbChanged = snapshot.keyboardOpen !== this.mobileInsets.keyboardOpen ||
            snapshot.keyboardHeight !== this.mobileInsets.keyboardHeight ||
            snapshot.bottom !== this.mobileInsets.bottom
          this.mobileInsets = snapshot
          if (kbChanged && this.session) {
            this.focusEditedNode(this.session.node.id)
          }
        },
      })
      this.mobileInsets = this.insetTracker.current
    }

    this.cursorFollow = new CursorFollow({
      app: this.app,
      owner: this,
      doc: () => this.contentEl.ownerDocument,
      win: () => this.viewWin(),
      enabled: () => this.host.settings.followCursor,
      canFollow: () =>
        this.ready &&
        !this.needsFit &&
        this.boxes.size > 0 &&
        !this.session &&
        !this.inlineCards?.editing &&
        !this.drag.active &&
        !this.canvasSearch?.active &&
        Date.now() - this.lastJumpAt > 350,
      file: () => this.file,
      tree: () => this.tree,
      onFollowNode: (nodeId, shouldPan) => {
        if (!this.tree) return
        const targetId = this.boxes.has(nodeId) ? nodeId : visibleAncestor(this.tree, nodeId)
        if (!targetId) return
        const node = this.nodeById(targetId)
        const box = this.boxes.get(targetId)
        if (!node || !box) return
        this.setSelection(targetId)
        this.nodeRenderer.setSelection(this.selection)
        this.syncTouchBar()
        if (!shouldPan) return
        const parentBox = node.parent ? this.boxes.get(node.parent.id) : undefined
        const side = sideOf(box, parentBox, rootSide(this.direction))
        const hasVisibleKids = !node.collapsed && node.children.some(c => !c.viewHidden)
        const narrow = (this.canvas.getSize?.().width ?? 800) < 560
        const xRatio = narrow
          ? (side === 'left' ? (hasVisibleKids ? 0.78 : 0.7) : (hasVisibleKids ? 0.22 : 0.3))
          : (hasVisibleKids ? (side === 'left' ? 0.62 : 0.38) : 0.5)
        if (this.canvas.panToComfort(box, xRatio, 0.45, 0.22, this.bounds, this.safeCanvasInsets())) {
          this.rememberViewport()
        }
      },
    })

    this.registerDomEvent(nodeLayer, 'click', this.onLayerClick)
    this.registerDomEvent(this.canvas.viewport, 'click', this.onViewportClick)
    this.registerDomEvent(this.canvas.viewport, 'contextmenu', this.onNodeMenu)
    this.registerDomEvent(this.canvas.viewport, 'dblclick', this.onDoubleClick)
    this.registerDomEvent(this.canvas.viewport, 'keydown', this.onKeyDown)
    this.registerDomEvent(this.canvas.viewport, 'pointerdown', this.onViewportPointerDown, true)

    this.unsubscribePreferences = this.host.preferences.subscribe(() => this.syncLock(true))
    this.syncLock(true)

    this.unsubscribeStyle = this.host.styles.subscribe(() => {
      this.styleChanged()
    })
    this.resolveStyle()

    this.registerEvent(
      this.app.workspace.on('file-open', file => {
        this.observeNoteMode()
        this.syncLock()
        void this.syncActiveFile(false, 'file-open', file)
      }),
    )
    this.registerEvent(
      this.app.workspace.on('active-leaf-change', leaf => {
        this.observeNoteMode()
        this.syncLock()
        const view = leaf?.view
        void this.syncActiveFile(false, 'leaf-change', view instanceof FileView ? view.file : null)
      }),
    )
    this.registerEvent(this.app.workspace.on('layout-change', () => {
      this.observeNoteMode()
      this.syncLock()
      this.insetTracker?.refresh()
    }))
    this.registerEvent(
      this.app.vault.on('delete', f => {
        if (!this.file || (this.file.path !== f.path && !this.file.path.startsWith(`${f.path}/`))) return
        this.adoptFile(null)
        this.draw()
        const active = this.activeMarkdownFile()
        if (!this.pinned && (this.commandMap || !this.host.settings.lockFile) && active &&
            active.path !== f.path && !active.path.startsWith(`${f.path}/`)) {
          void this.syncActiveFile(false, 'delete', active)
        }
      }),
    )
    this.registerEvent(
      this.app.vault.on('rename', f => {
        if (this.file !== f) return
        ;(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.()
        this.focusMode?.sync()
        this.draw()
      }),
    )
    this.registerEvent(
      this.app.workspace.on('css-change', () => {
        this.font = null
        clearMeasureCache()
        this.draw()
      }),
    )

    this.ready = true

    const pending = this.pendingPath
    this.pendingPath = null
    const shown = pending !== null && (await this.showRestored(pending))
    if (!shown) await this.syncActiveFile(true, 'onOpen')
    this.syncTouchBar()
  }

  override async onClose(): Promise<void> {
    this.loadGeneration++
    this.insetTracker?.destroy()
    this.insetTracker = null
    this.mobileInsets = { ...EMPTY_MOBILE_INSETS }
    if (this.cullFrame !== null) {
      this.viewWin().cancelAnimationFrame(this.cullFrame)
      this.cullFrame = null
    }
    this.inspector?.close()
    this.inspector = null
    this.touchBar?.destroy()
    this.touchBar = null
    this.zoomHud?.destroy()
    this.zoomHud = null
    this.hudTop?.remove()
    this.hudTop = null
    await this.inlineCards?.flush()
    this.inlineCards?.destroy()
    this.inlineCards = null
    await this.bodyWorkspace?.flushAll()
    this.bodyWorkspace?.destroy()
    this.bodyWorkspace = null
    this.canvasSearch?.destroy()
    this.canvasSearch = null
    this.focusMode?.destroy()
    this.focusMode = null
    this.cursorFollow?.reset()
    this.cursorFollow = null

    this.modeObserver?.disconnect()
    this.modeObserver = null
    this.modeContainers = []
    this.unsubscribePreferences?.()
    this.unsubscribePreferences = null
    this.rememberViewport()
    this.host.preferences.flush()
    this.motion?.reset()
    this.clearSearch()
    this.cancelSession()
    this.unsubscribeStyle?.()
    this.unsubscribeStyle = null
    this.toolbar.destroy()
    this.drag.destroy()
    this.editor.destroy()
    this.bridge.dispose()
    this.nodeRenderer.destroy()
    this.connectors.destroy()
    this.canvas.destroy()
    this.tree = null
    this.visibleNodesCache = []
    this.descendantCountsCache = new Map()
    this.bodyIndicatorsCache = new Set()
    this.boxes = new Map()
    this.order = []
    this.selection.clear()
    this.focusId = null
    this.file = null
    this.ready = false
    this.pendingPath = null
    this.contentEl.empty()
  }

  override onResize(): void {
    this.insetTracker?.refresh()
    void this.syncActiveFile(false, 'resize')
  }

  // ── Diagnostics ───────────────────────────────────────────────

  diagnostics(): string {
    const ws = this.app.workspace
    const active = ws.getActiveFile()
    const alive = Math.round((Date.now() - this.bornAt) / 1000)
    return [
      t(
        'diag.title',
        this.leaf.getRoot() === ws.rootSplit ? t('diag.mainArea') : t('diag.sidebar'),
        alive,
      ),
      t('diag.activeNote', active?.path ?? t('diag.none')),
      t('diag.showing', (this.file?.path ?? t('diag.none')) + (this.tree ? '' : t('diag.treeEmpty'))),
      t(
        'diag.switches',
        this.host.settings.mapMode,
        this.host.settings.lockFile ? t('diag.on') : t('diag.off'),
        this.host.settings.clickToJump ? t('diag.on') : t('diag.off'),
      ),
      t('diag.pinned', this.pinned ? t('diag.on') : t('diag.off')),
      t('diag.trail', this.trail.length),
      ...(this.trail.length === 0 ? [t('diag.noEvents')] : this.trail.map(s => `    ${s}`)),
    ].join('\n')
  }

  private note(source: string, active: TFile | null, outcome: string): void {
    const at = ((Date.now() - this.bornAt) / 1000).toFixed(1)
    this.trail.push(`+${at}s ${source} → ${active?.basename ?? t('diag.none')} → ${outcome}`)
    if (this.trail.length > 16) this.trail.shift()
  }

  // ── Folding & Focus ───────────────────────────────────────────

  fitToScreen(): void {
    const insets = this.safeCanvasInsets()
    if (
      typeof this.canvas.isFittedTo === 'function' &&
      this.canvas.isFittedTo(this.bounds, insets) &&
      (this.canvas.getScale?.() ?? 1) < 0.92
    ) {
      this.canvas.resetZoom(true)
      const anchorNode = this.selectedNode() ?? this.visibleNodesCache[0]
      const anchorBox = anchorNode ? this.boxes.get(anchorNode.id) : undefined
      if (anchorBox) {
        const anchorX = this.direction === 'left' ? 0.8 : 0.2
        this.canvas.panToComfort(anchorBox, anchorX, 0.35, 0.05, this.bounds, insets)
      }
      this.needsFit = false
      this.initialViewport = undefined
      this.rememberViewport()
      return
    }
    if (this.canvas.fit(this.bounds, true, insets)) {
      this.needsFit = false
      this.initialViewport = undefined
      this.rememberViewport()
    }
  }

  private toggleAllInlineBodies(): void {
    if (!this.host.settings.nodeBody || !this.inlineCards) return
    this.inlineCards.toggleAll()
    this.rememberViewport()
  }

  async focusHeadingByLine(file: TFile, line: number): Promise<void> {
    if (this.file?.path !== file.path || !this.tree) {
      await this.showFile(file)
    }
    const tree = this.tree
    if (!tree || this.file?.path !== file.path) return
    let match: MindNode | null = null
    for (const node of tree.byId.values()) {
      if (node.titleLine < 0) continue
      if (node.titleLine === line) {
        match = node
        break
      }
      if (node.titleLine < line && (!match || node.titleLine > match.titleLine)) {
        match = node
      }
    }
    if (!match || match.depth === 0) return
    if (match.viewHidden) {
      this.headingLevel = 0
      this.rememberLevel(0)
      clearHeadingFilter(tree)
    }
    this.setSelection(match.id)
    this.focusMode?.enter(match.id)
  }

  private focusRootNode(): MindNode | null {
    const id = this.focusMode?.rootId
    return id && this.tree ? (this.tree.byId.get(id) ?? null) : null
  }

  private setAllCollapsed(collapsed: boolean): void {
    const tree = this.tree
    const focusRoot = this.focusRootNode()
    if (focusRoot) {
      const walkSub = (n: MindNode): void => {
        for (const c of n.children) {
          if (c.children.length > 0) {
            c.collapsed = collapsed
            if (collapsed) this.manualCollapsed.add(c.id)
            else this.manualCollapsed.delete(c.id)
          }
          walkSub(c)
        }
      }
      if (!collapsed) {
        focusRoot.collapsed = false
        this.manualCollapsed.delete(focusRoot.id)
      }
      walkSub(focusRoot)
      if (this.focusId !== null && tree && this.focusId !== focusRoot.id) {
        this.setSelection(visibleAncestor(tree, this.focusId))
      }
      this.draw()
      if (collapsed) {
        const own = this.boxes.get(focusRoot.id)
        if (own) this.ensureBoxVisible(own)
      } else {
        this.revealExpandedSubtree(focusRoot)
      }
      this.rememberViewport()
      return
    }
    this.headingLevel = 0
    this.revealedInFilter.clear()
    this.manualCollapsed.clear()
    if (tree) clearHeadingFilter(tree)
    this.rememberLevel(0)
    if (!tree) return
    if (!collapsed) tree.root.collapsed = false
    const walk = (n: MindNode): void => {
      for (const c of n.children) {
        if (c.children.length > 0) {
          c.collapsed = collapsed
          if (collapsed) this.manualCollapsed.add(c.id)
        }
        walk(c)
      }
    }
    walk(tree.root)
    if (this.focusId !== null && this.focusId !== tree.root.id) {
      this.setSelection(visibleAncestor(tree, this.focusId))
    }
    this.draw()
    if (!this.centerSubtree(this.focusId)) this.canvas.centerOn(this.bounds, true)
    this.rememberViewport()
  }

  private revealExpandedSubtree(node: MindNode): void {
    const sub = subtreeBounds(node, this.boxes)
    if (!sub) return
    this.ensureBoxVisible(sub)
  }

  private centerSubtree(id: string | null): boolean {
    const node = this.nodeById(id)
    if (!node) return false
    const box = subtreeBounds(node, this.boxes)
    if (!box) return false
    this.canvas.centerOn(box, true)
    return true
  }

  private setCollapsed(node: MindNode, collapsed: boolean): void {
    if (node.depth === 0) {
      node.collapsed = collapsed
      this.draw()
      if (collapsed) {
        const own = this.boxes.get(node.id)
        if (own) this.ensureBoxVisible(own)
      } else {
        this.revealExpandedSubtree(node)
      }
      this.rememberViewport()
      return
    }
    if (this.headingLevel > 0 && this.tree) {
      if (collapsed) {
        this.revealedInFilter.delete(node.id)
        this.manualCollapsed.add(node.id)
      } else {
        this.revealedInFilter.add(node.id)
        this.manualCollapsed.delete(node.id)
      }
      applyHeadingFilter(this.tree, this.headingLevel, this.revealedInFilter, this.manualCollapsed)
    } else {
      node.collapsed = collapsed
      if (collapsed) this.manualCollapsed.add(node.id)
      else this.manualCollapsed.delete(node.id)
    }
    this.draw()
    if (collapsed) {
      const own = this.boxes.get(node.id)
      if (own) this.ensureBoxVisible(own)
    } else {
      this.revealExpandedSubtree(node)
    }
    this.rememberViewport()
  }

  // ── Style & Export ────────────────────────────────────────────

  private resolveStyle(): StyleChangeKind {
    const next = this.host.styles.styleFor(this.file?.path ?? null)
    const prev = this.style
    const kind = classifyStyleChange(prev, next)
    applyStyleVars(this.contentEl, prev, next, prev !== next)
    if (styleChangesFont(prev, next)) this.font = null
    this.style = next
    this.direction = next.direction
    return kind
  }

  private styleChanged(): void {
    const preview = this.host.styles.previewPath() === (this.file?.path ?? null)
    const current = !this.needsFit && this.boxes.size ? this.canvas.snapshot() : undefined
    if (preview && !this.previewingStyle) {
      this.styleViewport = current
      this.previewingStyle = true
    }
    const anchor = this.previewingStyle ? this.styleViewport : current
    const kind = this.resolveStyle()
    if (kind === 'layout') {
      this.draw()
      if (anchor && this.canvas.restore(anchor, this.boxes.values())) {
        const restored = this.canvas.snapshot()
        if (restored && current && (restored.x !== current.x || restored.y !== current.y)) this.motion.finish()
      }
    } else if (kind === 'branch' && this.tree) {
      this.renderFrame(this.boxes)
    }
    if (!preview) {
      this.previewingStyle = false
      this.styleViewport = undefined
    }
  }

  private openStyle(): void {
    if (this.inspector) {
      this.inspector.close()
      return
    }
    if ((this.contentEl.clientWidth || 800) <= 650 && this.bodyWorkspace?.activeCard && !this.bodyWorkspace.activeCard.retained) {
      void this.bodyWorkspace.closeActive()
    }
    this.canvas.cancelGesture()
    const source = this.file
    this.inspector = new StyleInspector({
      host: this.contentEl,
      store: this.host.styles,
      path: this.file?.path ?? null,
      title: this.file?.basename ?? null,
      exportPrefs: this.exportPrefs,
      onExportPrefsChange: prefs => { this.exportPrefs = prefs },
      getBottomInset: () => this.mobileInsets.bottom,
      onClose: () => {
        this.inspector = null
        this.canvas.focus()
        this.syncTouchBar()
      },
      exportImage: source ? async (format, background, scale, page, padding, expandAll) => {
        let exportLayer: HTMLElement | undefined
        try {
          if (this.file !== source || !this.ready) throw new Error('The source map changed')
          this.motion.finish()
          if (expandAll && this.tree) {
            exportLayer = await createExportLayer(
              this.contentEl,
              this.tree,
              source.basename,
              this.parseOptions(),
              this.layoutOptions(true),
              this.style.branch,
              this.direction,
              this.showDocRootActive(),
              this.focusMode?.rootId ?? null,
            )
          } else if (!expandAll && this.tree && this.visibleNodesCache.length > CULL_THRESHOLD) {
            exportLayer = await createCurrentExportLayer(
              this.contentEl,
              this.tree,
              source.basename,
              this.layoutOptions(true),
              this.style.branch,
              this.direction,
              this.showDocRootActive(),
              this.focusMode?.rootId ?? null,
            )
          }
          const bg = background === 'white' || (format === 'pdf' && background === 'transparent')
            ? '#fff'
            : background === 'transparent'
              ? ''
              : this.style.background || this.viewWin().getComputedStyle(this.contentEl).getPropertyValue('--background-primary').trim()
          await exportMap(exportLayer ?? this.canvas.content, this.file?.basename ?? 'mindmap', format, bg, scale, page, padding, this.app)
        } catch (error) {
          console.error(error)
          new Notice(t(error instanceof ExportSizeError ? 'style.exportTooLarge' : 'style.exportFailed'))
        } finally {
          exportLayer?.remove()
        }
      } : undefined,
      exportSize: expandAll => {
        if (!expandAll || !this.tree) {
          return { width: Math.ceil(this.bounds.w), height: Math.ceil(this.bounds.h) }
        }
        return cachedExpandedSize(
          this.tree,
          this.file?.basename ?? '',
          this.parseOptions(),
          this.layoutOptions(true),
          this.style,
          this.showDocRootActive(),
          this.focusMode?.rootId ?? null,
        )
      },
    })
    this.syncTouchBar()
  }

  private parseOptions(): ParseOptions {
    return {
      strictLineBreak: this.host.settings.strictLineBreak,
      listNodes: this.host.settings.listNodes,
      orderedListNodes: this.host.settings.orderedListNodes,
      deepListMarker: this.host.settings.listNodes && this.host.settings.orderedListNodes
        ? this.host.settings.deepListMarker : this.host.settings.orderedListNodes ? '1.' : '-',
    }
  }

  // ── Data & Sync ───────────────────────────────────────────────

  private adoptFile(next: TFile | null): void {
    this.loadGeneration++
    this.rememberViewport()
    this.inspector?.close()
    this.inspector = null
    this.bodyWorkspace?.closeAll()
    this.canvasSearch?.close()
    this.contentEl.toggleClass?.('is-canvas-searching', false)
    this.focusMode?.exit(false)
    this.cursorFollow?.reset()
    this.cursorFollow?.suppressPanFor(450)
    this.canvas.cancelGesture()
    this.canvas.resetHiddenCenter?.()
    this.drag.cancel()
    this.motion?.reset()
    if (this.search?.path !== next?.path) this.clearSearch()
    this.cancelSession()
    this.file = next
    this.manualCollapsed.clear()
    this.revealedInFilter.clear()
    this.inlineCards?.resetForFile(false)
    if (next) {
      const prefLevel = this.host.preferences?.levelFor(next.path) ?? 0
      if (prefLevel > 0) {
        this.headingLevel = prefLevel
      } else {
        const legacyKey = 'outline-mindmap:level:' + next.path
        const legacy = Number(readLocalState(this.app, legacyKey) ?? 0)
        if (legacy > 0 && legacy <= 6) {
          this.headingLevel = legacy
          this.host.preferences?.setLevel(next.path, legacy)
          writeLocalState(this.app, legacyKey, null)
        } else {
          this.headingLevel = 0
        }
      }
    } else {
      this.headingLevel = 0
    }
    this.styleViewport = undefined
    this.previewingStyle = false
    if (!this.pinned) this.noteMode = 'source'
    this.initialViewport = next ? this.host.preferences.viewportFor(next.path, this.viewportSlot()) : undefined
    this.canvas.viewport?.toggleClass?.('om-viewport-pending', next !== null)
    this.tree = null
    this.setSelection(null)
    this.pendingText = null
    this.needsFit = true
    this.bridge.setFile(next)
    this.resolveStyle()
    this.observeNoteMode()
    this.syncLock(true)
    ;(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.()
  }

  private activeMarkdownFile(): TFile | null {
    return markdownOnly(this.app.workspace.getActiveFile())
  }

  private async syncActiveFile(
    force = false,
    source = 'internal',
    candidate?: TFile | null,
  ): Promise<void> {
    const next = candidate === undefined ? this.activeMarkdownFile() : markdownOnly(candidate)
    if ((this.pinned || (!this.commandMap && this.host.settings.lockFile)) && this.file && !force) {
      this.note(source, next, t('trail.blockedByPin'))
      return
    }
    if (!next && !force) {
      this.note(source, next, t('trail.noActive'))
      return
    }
    if (next === this.file && !force) {
      this.note(source, next, t('trail.sameNote'))
      return
    }

    this.note(source, next, t('trail.switched', next?.basename ?? t('diag.none')))
    this.adoptFile(next)

    if (!next) {
      this.draw()
      return
    }

    this.draw()

    const generation = ++this.loadGeneration
    const text = await this.bridge.loadText(next)
    if (generation !== this.loadGeneration || this.file !== next) return
    this.refresh(text)
  }

  private readonly onDocumentChange = (change: DocumentChange): void => {
    if (!this.file || change.file.path !== this.file.path) return
    if (change.selfOriginated) return
    if (this.session) {
      this.pendingText = change.text
      return
    }
    this.refresh(change.text)
  }

  private refresh(text: string, hint?: CrossParentHint, preReconciled?: MindTree, forceDraw = false): void {
    this.loadGeneration++
    const prevTree = this.tree
    this.tree = preReconciled ?? reconcile(prevTree, parse(text, this.parseOptions()), hint)
    if (this.file?.basename) this.tree.root.text = this.file.basename
    if (this.headingLevel > 0) {
      applyHeadingFilter(this.tree, this.headingLevel, this.revealedInFilter, this.manualCollapsed)
    }

    if (this.file) {
      this.bodyWorkspace?.syncAll(this.tree, this.file)
      this.inlineCards?.syncExternal(this.tree, this.file)
    }
    this.focusMode?.sync()

    const byId = this.tree.byId
    for (const id of [...this.selection]) {
      if (id !== this.tree.root.id && !byId.has(id)) this.selection.delete(id)
    }
    if (this.focusId !== null && !this.nodeById(this.focusId)) {
      this.focusId = null
      if (this.search) this.search.pending = true
    }

    const nextBodyIds = this.host.settings.nodeBody ? bodyIndicators(this.tree) : new Set<string>()
    this.inlineBodyIdsCache = this.host.settings.nodeBody ? inlineBodyIndicators(this.tree) : new Set()
    if (this.search && !this.search.pending && !searchTargets(this.tree, this.search.state)) this.clearSearch()
    if (this.search) {
      this.applySearch()
    } else if (this.canvasSearch?.active) {
      this.canvasSearch.refresh()
    } else if (!forceDraw && (!this.inlineCards?.hasAnyExpanded || this.inlineCards.editing) &&
        this.boxes.size && sameGeometry(prevTree, this.tree) &&
        sameIdSet(this.bodyIndicatorsCache, nextBodyIds)) {
      this.bodyIndicatorsCache = nextBodyIds
      this.nodeRenderer.setBodyIndicators(this.bodyIndicatorsCache)
    } else {
      this.draw()
    }
    this.syncTouchBar()
  }

  private flushPending(): void {
    const text = this.pendingText
    if (text === null || this.session) return
    this.pendingText = null
    this.refresh(text)
  }

  async reparse(): Promise<void> {
    this.zoomHud?.setVisible(this.host.settings.showZoomIndicator)
    if (!this.host.settings.nodeBody) {
      this.bodyWorkspace?.closeAll()
      this.inlineCards?.resetForFile(false)
    }
    this.inlineCards?.clearHeightCache()
    const file = this.file
    if (!file) return
    const generation = ++this.loadGeneration
    const text = await this.bridge.readText(file)
    if (generation !== this.loadGeneration || this.file?.path !== file.path) return
    this.refresh(text, undefined, undefined, true)
  }

  // ── Rendering ─────────────────────────────────────────────────

  private draw(): void {
    const tree = this.tree
    if (tree && this.file?.basename) tree.root.text = this.file.basename
    const includeRoot = this.showDocRootActive()
    const focusRootId = this.focusMode?.rootId ?? null
    const hasContent = tree !== null && (includeRoot || tree.root.children.length > 0)
    this.empty.toggleClass('is-visible', !hasContent)
    const motionAllowed = this.host.settings.gracefulAnimation && !this.reducedMotion?.matches
    if (!tree || !hasContent) {
      this.canvas.viewport?.removeClass?.('om-viewport-pending')
      this.motion.reset()
      this.visibleNodesCache = []
      this.descendantCountsCache = new Map()
      this.bodyIndicatorsCache = new Set()
      this.inlineBodyIdsCache = new Set()
      this.nodeRenderer.render([], new Map(), this.selection, rootSide(this.direction))
      this.connectors.render([], new Map(), this.style.branch, 0, 0)
      this.boxes = new Map()
      this.order = []
      this.bounds = { x: 0, y: 0, w: 0, h: 0 }
      return
    }

    const focusRoot = this.focusRootNode()
    this.toolbar.setFolded(focusRoot ? hasCollapsedInSubtree(focusRoot) : hasCollapsedNodes(tree))
    this.contentEl.toggleClass('om-body-enabled', this.host.settings.nodeBody)
    const reuseMeta = this.session !== null && this.descendantCountsCache.size > 0
    const bodyIds = reuseMeta
      ? this.bodyIndicatorsCache
      : (this.host.settings.nodeBody ? bodyIndicators(tree) : new Set<string>())
    const inlineBodyIds = reuseMeta
      ? this.inlineBodyIdsCache
      : (this.host.settings.nodeBody ? inlineBodyIndicators(tree) : new Set<string>())
    this.bodyIndicatorsCache = bodyIds
    this.inlineBodyIdsCache = inlineBodyIds
    this.nodeRenderer.setBodyIndicators(bodyIds)
    const opts = this.layoutOptions(false, bodyIds)
    opts.includeRoot = includeRoot
    opts.focusRootId = focusRootId
    const boxes = layout(tree, opts)
    const nodes = visibleNodes(tree, includeRoot, focusRootId)
    this.visibleNodesCache = nodes
    if (!reuseMeta) {
      this.descendantCountsCache = buildDescendantCounts(tree)
    }
    const animated = motionAllowed && nodes.length <= MOTION_NODE_LIMIT
    this.canvas.setAnimated(animated)
    this.boxes = boxes
    this.order = nodes.map(n => n.id)
    this.bounds = boundsOf(boxes)
    this.motion.update(boxes, animated && !this.needsFit && !this.session && !this.drag.active, frame => {
      this.renderFrame(frame)
    })

    this.initializeViewport()
  }

  private renderFrame(frame: LayoutResult): void {
    const nodes = this.visibleNodesCache
    const hasCards = Boolean(this.host.settings.nodeBody && this.inlineCards?.hasAnyExpanded)
    const cullRect = (hasCards || nodes.length > CULL_THRESHOLD) ? this.canvas.visibleWorldRect(360) : null
    const renderNodes = cullRect
      ? filterVisibleNodes(nodes, frame, cullRect, this.pinnedCullIds())
      : nodes
    const inlineIds = hasCards && this.inlineCards
      ? this.inlineCards.expandedSetFor(renderNodes, this.inlineBodyIdsCache)
      : undefined
    this.nodeRenderer.render(renderNodes, frame, this.selection, rootSide(this.direction), this.descendantCountsCache, false, inlineIds)
    const bounds = frame === this.boxes ? this.bounds : boundsOf(frame)
    this.connectors.render(nodes, frame, this.style.branch, bounds.x + bounds.w, bounds.y + bounds.h, cullRect)
    if (this.tree && this.file && this.inlineCards) {
      if (hasCards) {
        this.inlineCards.syncVisible(this.nodeRenderer.getVisibleInlineCardSlots(), this.tree, this.file)
      } else {
        this.inlineCards.syncVisible(new Map(), this.tree, this.file)
      }
    }
  }

  private pinnedCullIds(): Set<string> {
    const keep = new Set(this.selection)
    if (this.focusId) keep.add(this.focusId)
    if (this.session) keep.add(this.session.node.id)
    if (this.inlineCards?.editingNodeId) keep.add(this.inlineCards.editingNodeId)
    return keep
  }

  private scheduleCullRefresh(): void {
    const hasCards = Boolean(this.host.settings.nodeBody && this.inlineCards?.hasAnyExpanded)
    if ((!hasCards && this.visibleNodesCache.length <= CULL_THRESHOLD) || !this.boxes.size || this.cullFrame !== null) return
    this.cullFrame = this.viewWin().requestAnimationFrame(() => {
      this.cullFrame = null
      const activeCards = Boolean(this.host.settings.nodeBody && this.inlineCards?.hasAnyExpanded)
      if (!this.ready || (!activeCards && this.visibleNodesCache.length <= CULL_THRESHOLD) || !this.boxes.size) return
      this.renderFrame(this.boxes)
    })
  }

  private layoutOptions(forExport = false, bodyIds: ReadonlySet<string> = this.bodyIndicatorsCache): LayoutOptions {
    const font = this.currentFont()
    const tree = this.tree
    const inlineCards = this.inlineCards
    return {
      ...DEFAULT_LAYOUT,
      direction: this.direction,
      hGap: this.style.hGap,
      vGap: this.style.vGap,
      rootGap: Math.max(DEFAULT_LAYOUT.rootGap, this.style.vGap * 2),
      measure: node => {
        const spec = node.depth === 0
          ? headingFont(font, this.style.sizeByHeading ? (this.style.headingSizes[0] ?? 125) : 115)
          : node.kind === 'heading'
            ? (this.headingFonts[node.depth - 1] ?? font)
            : font
        if (!forExport && this.host.settings.nodeBody && tree && inlineCards?.isExpanded(node, this.inlineBodyIdsCache)) {
          return inlineCards.measureCard(node, tree, spec, font, this.session?.node === node)
        }
        const box = measureNode(node.text, spec, this.session?.node === node, node.depth === 0)
        if (!forExport && this.host.settings.nodeBody && node.depth > 0 && bodyIds.has(node.id)) {
          const togglePad = node.children.length > 0 ? BODY_TOGGLE_CLEARANCE_W : 0
          return { ...box, w: box.w + BODY_ICON_EXTRA_W + togglePad }
        }
        return box
      },
    }
  }

  private currentFont(): FontSpec {
    if (this.font) return this.font
    const font = readFont(this.contentEl, this.style.fontScale)
    this.headingFonts = this.style.sizeByHeading ? this.style.headingSizes.map(percent => headingFont(font, percent)) : []
    const props: Record<string, string> = {
      '--om-font-family': font.family,
      '--om-font-size': `${font.size}px`,
      '--om-line-height': `${font.lineHeight}px`,
      '--om-toggle-size': `${toggleSize(this.style.fontScale)}px`,
    }
    for (const [index, spec] of this.headingFonts.entries()) {
      props[`--om-h${index + 1}-size`] = `${spec.size}px`
      props[`--om-h${index + 1}-line`] = `${spec.lineHeight}px`
    }
    this.contentEl.setCssProps(props)
    this.contentEl.toggleClass('om-heading-sizes', this.style.sizeByHeading)
    this.font = font
    return font
  }

  perfReport(): string {
    const tree = this.tree
    if (!tree || tree.root.children.length === 0) return t('perf.noNote')

    const nodes = visibleNodes(tree, this.showDocRootActive(), this.focusMode?.rootId ?? null).length
    const t0 = performance.now()
    layout(tree, {
      ...this.layoutOptions(),
      includeRoot: this.showDocRootActive(),
      focusRootId: this.focusMode?.rootId ?? null,
    })
    const layoutMs = performance.now() - t0

    this.nodeRenderer.destroy()
    const t1 = performance.now()
    this.draw()
    void this.canvas.viewport.offsetHeight
    const coldMs = performance.now() - t1

    const t2 = performance.now()
    this.draw()
    void this.canvas.viewport.offsetHeight
    const warmMs = performance.now() - t2

    const ms = (v: number): string => `${v.toFixed(1)}ms`
    return [
      t('perf.title', nodes),
      t('perf.layout', ms(layoutMs)),
      t('perf.cold', ms(coldMs)),
      t('perf.warm', ms(warmMs)),
      coldMs > 500 ? t('perf.needsVirtualize') : t('perf.ok'),
    ].join('\n')
  }

  private reveal(id: string | null): void {
    const box = id === null ? undefined : this.boxes.get(id)
    if (box) this.canvas.ensureVisible(box)
    this.rememberViewport()
  }

  // ── Pointer & Keyboard ────────────────────────────────────────

  private readonly onLayerClick = (e: MouseEvent): void => {
    if (this.drag.consumeClick()) return

    const target = e.target as HTMLElement
    const host = target.closest<HTMLElement>('.om-node')
    const id = host?.dataset['nodeId']
    if (!id || !this.tree) return
    const node = this.nodeById(id)
    if (!node) return

    if (target.closest('.om-inline-card-action, .om-inline-card-input')) return

    if (target.closest('.om-body-btn')) {
      if (this.host.settings.nodeBody && node.depth > 0) {
        if (this.host.settings.bodyDefaultMode === 'inline' && this.inlineCards) {
          this.inlineCards.toggleNode(node, this.inlineBodyIdsCache.has(node.id))
        } else {
          void this.bodyWorkspace?.open(node)
        }
      }
      return
    }

    if (target.closest('.om-toggle')) {
      if (node.children.length === 0) return
      this.setCollapsed(node, !node.collapsed)
      return
    }

    if (target.closest('.om-inline-card-body')) {
      const link = target.closest('a')
      if (link && this.file) {
        const href = link.getAttribute('data-href') ?? link.getAttribute('href')
        if (link.classList.contains('internal-link') && href) {
          e.preventDefault()
          void this.app.workspace.openLinkText(href, this.file.path)
        }
        return
      }
      this.select(id)
      return
    }

    if (e.ctrlKey || e.metaKey) {
      if (node.depth === 0) return
      this.toggleSelection(id)
      this.nodeRenderer.setSelection(this.selection)
      this.syncTouchBar()
      this.canvas.focus()
      return
    }

    this.select(id)
    this.canvas.focus()
    if (this.host.settings.clickToJump && this.file && !this.session && node.titleLine >= 0) {
      this.jumpTo(node.titleLine)
    }
  }

  private readonly onViewportClick = (e: MouseEvent): void => {
    if (!this.touchMode || this.drag.consumeClick()) return
    const target = e.target as HTMLElement
    if (target.closest('.om-node, .om-editor, .om-toolbar, .om-touch-bar, .om-inspector, .om-body-card, .om-canvas-search, .om-focus-bar, .om-zoom-hud')) {
      return
    }
    if (this.selection.size > 0 || this.focusId !== null) {
      this.setSelection(null)
      this.nodeRenderer.setSelection(this.selection)
      this.syncTouchBar()
    }
  }

  private readonly onViewportPointerDown = (e: PointerEvent): void => {
    this.motion.finish()
    if (e.pointerType === 'touch' && !this.touchMode) {
      this.touchMode = true
      this.syncTouchBar()
    } else if (e.pointerType === 'mouse' && !Platform.isMobile && this.touchMode) {
      this.touchMode = false
      this.syncTouchBar()
    }
  }

  private ensureBoxVisible(box: Box): void {
    const bottomReserve = this.mobileInsets.bottom + (this.touchMode && !this.hasOverlayOpen() ? 60 : 0)
    const topReserve = this.mobileInsets.top + (this.touchMode ? 44 : 0)
    this.canvas.ensureVisible(box, 40, bottomReserve, topReserve)
  }

  private syncTouchBar(): void {
    if (!this.touchBar) return
    const selected = this.selectedNode()
    const hiddenByOverlay = this.hasOverlayOpen()
    this.touchBar.update({
      visible: this.touchMode,
      editing: this.session !== null,
      locked: this.locked,
      forcedLock: this.forcedLock,
      hasFile: this.file !== null,
      selectedDepth: selected ? selected.depth : null,
      nodeBodyEnabled: this.host.settings.nodeBody,
      selectedHasBody: selected ? this.bodyIndicatorsCache.has(selected.id) : false,
      selectedHasChildren: selected ? selected.children.length > 0 : false,
      selectedCollapsed: selected ? selected.collapsed : false,
      hiddenByOverlay,
    })
  }

  private revealNodeInFilter(id: string): void {
    if (!this.tree) return
    const node = this.tree.byId.get(id)
    if (!node) return
    for (let p = node.parent; p && p.depth > 0; p = p.parent) {
      this.manualCollapsed.delete(p.id)
      if (this.headingLevel > 0) this.revealedInFilter.add(p.id)
    }
    if (this.headingLevel > 0) {
      applyHeadingFilter(this.tree, this.headingLevel, this.revealedInFilter, this.manualCollapsed)
    }
  }

  private readonly onDoubleClick = (e: MouseEvent): void => {
    if (this.touchMode) return
    const target = e.target as HTMLElement
    if (target.closest('.om-toggle, .om-body-btn, .om-inline-card-action, .om-inline-card-input')) return
    if (this.editor.active) return
    const id = target.closest('.om-node')?.getAttribute('data-node-id')
    if (id) {
      const node = this.nodeById(id)
      if (!node || node.depth === 0) return
      if (target.closest('.om-inline-card-body')) {
        if (this.canEdit()) void this.inlineCards?.startEdit(id)
        return
      }
      this.beginRename(id)
      return
    }
    if (target.closest('.om-editor, .om-inspector, .om-canvas-search, .om-focus-bar, .om-body-card')) return
    this.beginDraft({ type: 'root', level: 1 })
  }

  private jumpTo(line: number): void {
    const file = this.file
    if (!file || line < 0) return
    this.lastJumpAt = Date.now()
    this.bridge.revealLine(file, line)
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    this.motion?.finish()
    const targetEl = e.target as HTMLElement | null
    if (
      this.editor.active ||
      e.isComposing ||
      targetEl?.closest('input, textarea, [contenteditable]:not([contenteditable=false]), .cm-editor')
    ) return

    if (e.key === 'Escape') {
      if (this.drag.active) {
        e.preventDefault()
        this.drag.cancel()
        return
      }
      if (this.canvasSearch?.active) {
        e.preventDefault()
        this.canvasSearch.close()
        return
      }
      if (this.inspector) {
        e.preventDefault()
        this.inspector.cancel()
        return
      }
      if (this.bodyWorkspace?.activeCard && !this.bodyWorkspace.activeCard.retained && !this.bodyWorkspace.activeCard.pinned) {
        e.preventDefault()
        void this.bodyWorkspace.closeActive()
        return
      }
      if (this.focusMode?.active) {
        e.preventDefault()
        this.focusMode.exit()
        return
      }
    }

    const mod = e.ctrlKey || e.metaKey

    if (mod && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      e.stopPropagation()
      this.openCanvasSearch()
      return
    }

    if (mod && !e.altKey && (e.key.toLowerCase() === 'z' || (!e.shiftKey && e.key.toLowerCase() === 'y'))) {
      e.preventDefault()
      e.stopPropagation()
      void this.stepHistory(e.shiftKey || e.key.toLowerCase() === 'y' ? 'redo' : 'undo')
      return
    }
    if (this.historyBusy) { e.preventDefault(); return }
    if (mod && !e.altKey && ['c', 'x', 'v'].includes(e.key.toLowerCase())) {
      e.preventDefault()
      e.stopPropagation()
      void this.clipboardAction(e.key.toLowerCase(), e.shiftKey)
      return
    }
    if (mod || e.altKey) return

    switch (e.key) {
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight':
        e.preventDefault()
        this.move(this.arrowToNav(e.key))
        break
      case 'Enter':
        e.preventDefault()
        this.startSibling()
        break
      case 'Tab':
        e.preventDefault()
        this.startChild()
        break
      case 'F2':
        e.preventDefault()
        if (this.focusId && this.nodeById(this.focusId)?.depth !== 0) this.beginRename(this.focusId)
        break
      case 'Delete':
      case 'Backspace':
        e.preventDefault()
        this.removeSelected()
        break
      default:
        break
    }
  }

  private arrowToNav(key: string): NavDirection {
    const dir = arrowToDirection(key)
    if (dir !== 'left' && dir !== 'right') return dir
    if (this.focusSide() === 'right') return dir
    return dir === 'left' ? 'right' : 'left'
  }

  private focusSide(): NodeSide {
    const fallback = rootSide(this.direction)
    const id = this.focusId
    if (id === null) return fallback
    const node = this.nodeById(id)
    const box = this.boxes.get(id)
    if (!node || !box) return fallback
    return sideOf(box, node.parent ? this.boxes.get(node.parent.id) : undefined, fallback)
  }

  private move(dir: NavDirection): void {
    const tree = this.tree
    if (!tree) return
    if (!this.focusId) {
      const first = this.showDocRootActive() ? tree.root : tree.root.children[0]
      if (first) this.select(first.id)
      return
    }
    if (this.focusId === tree.root.id && this.showDocRootActive()) {
      const root = tree.root
      if (dir === 'right') {
        if (root.children.length === 0) return
        if (root.collapsed) { this.setCollapsed(root, false); return }
        const first = root.children.find(c => !c.viewHidden)
        if (first) this.select(first.id)
      } else if (dir === 'left' && root.children.length > 0 && !root.collapsed) {
        this.setCollapsed(root, true)
      } else if (dir === 'down') {
        const first = root.children.find(c => !c.viewHidden)
        if (first) this.select(first.id)
      }
      return
    }

    const action = navigate(tree, this.focusId, dir)
    if (!action) {
      if (dir === 'left' && this.showDocRootActive()) {
        const cur = this.nodeById(this.focusId)
        if (cur?.parent === tree.root) this.select(tree.root.id)
      }
      return
    }
    if (action.type === 'select') {
      this.select(action.id)
      return
    }
    const node = tree.byId.get(action.id)
    if (!node) return
    this.setCollapsed(node, action.type === 'collapse')
  }

  private select(id: string): void {
    this.setSelection(id)
    this.nodeRenderer.setSelection(this.selection)
    this.bodyWorkspace?.followSelection(this.nodeById(id) ?? null)
    this.reveal(id)
    this.syncTouchBar()
  }

  private setSelection(id: string | null): void {
    this.selection.clear()
    if (id !== null) this.selection.add(id)
    this.focusId = id
  }

  private toggleSelection(id: string): void {
    this.bodyWorkspace?.bumpGeneration()
    if (this.selection.delete(id)) {
      if (this.focusId === id) {
        let last: string | null = null
        for (const rest of this.selection) last = rest
        this.focusId = last
      }
      return
    }
    this.selection.add(id)
    this.focusId = id
  }

  private selectionIds(): string[] {
    const tree = this.tree
    if (!tree || this.selection.size === 0) return []
    const out: string[] = []
    const walk = (n: MindNode): void => {
      for (const c of n.children) {
        if (this.selection.has(c.id)) out.push(c.id)
        walk(c)
      }
    }
    walk(tree.root)
    return out
  }

  private async stepHistory(direction: HistoryDirection): Promise<void> {
    if (!this.canEdit()) return
    const file = this.file
    if (!file || this.session) return
    this.drag.cancel()
    this.historyBusy++
    try {
      const result = await this.bridge.historyStep(file, direction)
      if (result === 'conflict') new Notice(t('notice.historyConflict'))
      else if (result === 'empty') new Notice(t(direction === 'undo' ? 'notice.cannotUndo' : 'notice.cannotRedo'))
    } catch (err) {
      this.onWriteFailed(err, file)
    } finally {
      this.historyBusy--
    }
  }

  // ── Context Menu & Actions ────────────────────────────────────

  private readonly onNodeMenu = (event: MouseEvent): void => {
    const target = event.targetNode
    if (this.session || !target?.instanceOf(Element)) return
    event.preventDefault()
    const id = target.closest<HTMLElement>('.om-node')?.dataset['nodeId']
    this.openContextMenuAt(event, id)
  }

  private openTouchMenu(nodeId: string, clientX: number, clientY: number): void {
    if (this.session) return
    this.openContextMenuAt({ clientX, clientY }, nodeId)
  }

  private openContextMenuAt(pos: MenuPosition, id: string | undefined): void {
    if (id && this.tree && this.nodeById(id)) {
      if (!this.selection.has(id)) this.setSelection(id)
      else this.focusId = id
      this.bodyWorkspace?.bumpGeneration()
      this.nodeRenderer.setSelection(this.selection)
      this.syncTouchBar()
    }

    showCanvasMenuAt(pos, id, {
      tree: () => this.tree,
      selection: () => this.selection,
      canEdit: () => this.canEdit(),
      forcedLock: () => this.forcedLock,
      locked: () => this.locked,
      hasVisibleNote: () => !!(this.file && this.bridge.noteMode(this.file) !== null),
      nodeBodyEnabled: () => this.host.settings.nodeBody,
      bodyDefaultInline: () => this.host.settings.bodyDefaultMode === 'inline',
      allBodiesExpanded: () => Boolean(this.inlineCards?.isAllExpanded),
      isInlineExpanded: targetId => {
        const node = this.nodeById(targetId)
        return Boolean(node && this.inlineCards?.isExpanded(node, this.inlineBodyIdsCache))
      },
      onToggleAllBodies: () => this.toggleAllInlineBodies(),
      onToggleInlineBody: node => this.inlineCards?.toggleNode(node, this.inlineBodyIdsCache.has(node.id)),
      listNodesEnabled: () => this.host.settings.listNodes,
      orderedListNodesEnabled: () => this.host.settings.orderedListNodes,
      headingLevel: () => this.headingLevel,
      canMoveBranch: action => this.canMoveBranch(action),
      onNewHeading: level => this.beginDraft({ type: 'root', level }),
      onBeginRename: targetId => this.beginRename(targetId),
      onBeginChild: (parentId, marker) => this.beginDraft(marker ? { type: 'child', parentId, marker } : { type: 'child', parentId }),
      onBeginSibling: refId => this.beginDraft({ type: 'sibling', refId }),
      onOpenBody: node => { void this.bodyWorkspace?.open(node) },
      onMoveBranch: action => { void this.runAction(action) },
      onFocusBranch: targetId => { this.focusMode?.enter(targetId) },
      onToggleCollapse: node => this.setCollapsed(node, !node.collapsed),
      onJumpToNote: line => this.jumpTo(line),
      onClipboard: (action, sibling) => { void this.clipboardAction(action, sibling) },
      onCopyTitle: text => {
        void this.viewWin().navigator.clipboard.writeText(text).catch(error => this.report(error))
      },
      onDeleteSelected: () => this.removeSelected(),
      onFit: () => this.fitToScreen(),
      onExpandAll: expand => this.setAllCollapsed(!expand),
      onChooseLevel: lvl => this.chooseLevel(lvl),
      onOpenStyle: () => this.openStyle(),
      onToggleLock: () => this.toggleLock(),
      onOpenAsNote: () => {
        if (this.file) void this.host.openAsNote(this.leaf, this.file, this.noteMode)
      },
      onHistory: dir => { void this.stepHistory(dir) },
    })
  }

  private clipboardAction(action: string, sibling = false): Promise<void> {
    if (this.session) return Promise.resolve()
    const act = action === 'c' || action === 'x' || action === 'v' ? action : 'c'
    return runClipboardAction({
      app: this.app,
      docWindow: () => this.viewWin(),
      filePath: () => this.file?.path ?? null,
      tree: () => this.tree,
      selection: () => this.selection,
      selectedNode: () => this.selectedNode(),
      canEdit: () => this.canEdit(),
      parseOptions: () => this.parseOptions(),
      applyEdit: plan => { this.applyEdit(plan) },
      onError: err => this.report(err),
    }, act, sibling)
  }

  private movementTarget(node: MindNode, action: string): DropResult | null {
    if (node.depth === 0) return null
    const parent = node.parent
    if (!parent) return null
    const index = parent.children.indexOf(node)
    const parentId = parent.parent ? parent.id : null
    if (action === 'move-up' && index > 0) return { parentId, index: index - 1 }
    if (action === 'move-down' && index + 1 < parent.children.length) return { parentId, index: index + 1 }
    if (action === 'move-promote' && parent.parent) {
      const grand = parent.parent
      return { parentId: grand.parent ? grand.id : null, index: grand.children.indexOf(parent) + 1 }
    }
    const previous = parent.children[index - 1]
    if (action === 'move-demote' && previous) return { parentId: previous.id, index: previous.children.length }
    return null
  }

  canMoveBranch(action: string): boolean {
    const node = this.selectedNode()
    const active = this.contentEl.ownerDocument.activeElement
    return !!node && node.depth > 0 && this.selection.size === 1 && !this.session && !this.historyBusy && !this.drag?.active &&
      !active?.closest('input, textarea, [contenteditable]:not([contenteditable=false]), .cm-editor') &&
      this.canEdit() && !!this.movementTarget(node, action)
  }

  async runAction(action: string): Promise<void> {
    const active = this.contentEl.ownerDocument.activeElement
    if (active?.closest('input, textarea, [contenteditable]:not([contenteditable=false]), .cm-editor')) return
    if (action.startsWith('move-')) {
      const node = this.selectedNode()
      if (node && this.canMoveBranch(action)) {
        const target = this.movementTarget(node, action)
        if (target) this.onDrop(node.id, target, true)
      }
      return
    }
    if (action === 'search') { this.openCanvasSearch(); return }
    if (action === 'toggle-all-bodies') { this.toggleAllInlineBodies(); return }
    if (action === 'exit-focus') { this.focusMode?.exit(); return }
    if (action === 'copy') return this.clipboardAction('c')
    if (action === 'cut') return this.clipboardAction('x')
    if (action === 'paste') return this.clipboardAction('v')
    if (action === 'paste-sibling') return this.clipboardAction('v', true)

    const node = this.selectedNode()
    if (action === 'focus-branch' && node && node.depth > 0) { this.focusMode?.enter(node.id); return }
    if (action === 'copy-title' && node) {
      try { await this.viewWin().navigator.clipboard.writeText(node.text) } catch (error) { this.report(error) }
    }
    if (action === 'body' && node && node.depth > 0) await this.bodyWorkspace?.open(node)
    if (action === 'rename' && node && node.depth > 0) this.beginRename(node.id)
    if (action === 'expand') this.setAllCollapsed(false)
    if (action === 'collapse') this.setAllCollapsed(true)
    if (/^level-[1-6]$/.test(action)) this.chooseLevel(Number(action.slice(-1)))
    if (action === 'undo' || action === 'redo') await this.stepHistory(action)
  }

  private rememberLevel(level: number): void {
    if (this.file) this.host.preferences?.setLevel(this.file.path, level)
  }

  private chooseLevel(level: number): void {
    if (!this.tree) return
    this.headingLevel = level
    this.revealedInFilter.clear()
    this.rememberLevel(level)
    if (level > 0) {
      applyHeadingFilter(this.tree, level, this.revealedInFilter, this.manualCollapsed)
    } else {
      clearHeadingFilter(this.tree)
      for (const n of this.tree.byId.values()) n.collapsed = this.manualCollapsed.has(n.id)
    }
    if (this.focusId !== null && this.focusId !== this.tree.root.id) {
      this.setSelection(visibleAncestor(this.tree, this.focusId))
    }
    this.draw()
    const viewRect = this.canvas.visibleWorldRect?.(0)
    if (viewRect && this.bounds.w > 0 && this.bounds.h > 0) {
      const intersects =
        this.bounds.x < viewRect.x + viewRect.w &&
        this.bounds.x + this.bounds.w > viewRect.x &&
        this.bounds.y < viewRect.y + viewRect.h &&
        this.bounds.y + this.bounds.h > viewRect.y
      if (!intersects) {
        this.canvas.fit(this.bounds, true, this.safeCanvasInsets())
        this.rememberViewport()
      }
    }
  }

  private openFoldMenu(event: MouseEvent): void {
    const menu = new Menu()
    menu.addItem(item => item.setTitle(t('tool.expand')).onClick(() => this.setAllCollapsed(false)))
    menu.addItem(item => item.setTitle(t('tool.collapse')).onClick(() => this.setAllCollapsed(true)))
    menu.addSeparator()
    menu.addItem(item => item.setTitle(t('menu.allLevels')).setChecked(this.headingLevel === 0).onClick(() => this.chooseLevel(0)))
    for (let level = 1; level <= 6; level++) {
      menu.addItem(item => item
        .setTitle(t('command.level', level))
        .setChecked(this.headingLevel === level)
        .onClick(() => this.chooseLevel(level)))
    }
    if (this.host.settings.nodeBody && this.inlineCards) {
      const expanded = this.inlineCards.isAllExpanded
      menu.addSeparator()
      menu.addItem(item => item
        .setTitle(t(expanded ? 'menu.collapseAllBodies' : 'menu.expandAllBodies'))
        .setIcon(expanded ? 'chevrons-down-up' : 'sticky-note')
        .onClick(() => this.toggleAllInlineBodies()))
    }
    const anchor = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect?.()
    if (anchor && (anchor.width > 0 || anchor.height > 0)) {
      menu.showAtPosition({ x: Math.round(anchor.left), y: Math.round(anchor.bottom + 4) })
      return
    }
    menu.showAtMouseEvent(event)
  }

  // ── Editing Session ───────────────────────────────────────────

  private startSibling(): void {
    const node = this.selectedNode()
    if (!node) { this.beginDraft({ type: 'root', level: 1 }); return }
    if (node.depth === 0) return
    this.beginDraft({ type: 'sibling', refId: node.id })
  }

  private startChild(): void {
    const node = this.selectedNode()
    if (!node) return
    if (node.depth === 0) {
      this.beginDraft({ type: 'root', level: 1 })
      return
    }
    if (!this.host.settings.listNodes && !this.host.settings.orderedListNodes && node.depth >= 6) {
      new Notice(t('notice.listNodesRequired'))
      return
    }
    this.beginDraft({ type: 'child', parentId: node.id })
  }

  private selectedNode(): MindNode | null {
    return this.nodeById(this.focusId) ?? null
  }

  private beginDraft(intent: EditIntent): void {
    this.editSession?.beginDraft(intent)
  }

  private beginRename(id: string): void {
    this.editSession?.beginRename(id)
  }

  private readonly onEditorInput = (text: string): void => {
    this.editSession?.onInput(text)
  }

  private readonly onEditorCommit = (text: string, next: CommitNext): void => {
    this.editSession?.onCommit(text, next)
  }

  private readonly onEditorCancel = (): void => {
    this.editSession?.onCancel()
  }

  private cancelSession(): void {
    this.editSession?.cancel()
  }

  private removeSelected(): void {
    if (!this.canEdit()) return
    const tree = this.tree
    const ids = this.selectionIds()
    if (!tree || ids.length === 0) return

    let plan: EditPlan
    try {
      plan = removeSubtree(tree, ids)
    } catch (err) {
      this.report(err)
      return
    }
    const nextId = selectionAfterBatch(tree, ids)
    this.applyEdit(plan, t => (nextId === null ? null : (t.byId.get(nextId) ?? null)))
    this.setSelection(nextId)
    this.draw()
    this.reveal(nextId)
  }

  private readonly onDrop = (dragId: string, result: DropResult, keyboard = false): void => {
    if (!this.canEdit()) return
    const tree = this.tree
    if (!tree || !this.file) return

    if (!this.host.settings.listNodes && !this.host.settings.orderedListNodes) {
      const node = tree.byId.get(dragId)
      const parentDepth = result.parentId === null ? 0 : (tree.byId.get(result.parentId)?.depth ?? 0)
      if (node && parentDepth + 1 + maxDepthDrop(node) >= 7) {
        new Notice(t('notice.listNodesRequired'))
        return
      }
    }

    let plan: EditPlan
    let preParsed: MindTree | undefined
    try {
      const node = tree.byId.get(dragId)!
      if (!node || node.depth === 0) return
      const destination = result.parentId ? tree.byId.get(result.parentId)! : tree.root
      if (keyboard && destination === node.parent) {
        const other = destination.children[result.index]!
        const [first, second] = node.titleLine < other.titleLine ? [node, other] : [other, node]
        const gap = tree.lines.slice(first.blockEnd, second.titleLine)
        if (gap.some(line => line.trim())) throw new Error(t('move.interveningBody'))
        plan = [{
          fromLine: first.titleLine,
          toLine: second.blockEnd,
          lines: [
            ...tree.lines.slice(second.titleLine, second.blockEnd),
            ...gap,
            ...tree.lines.slice(first.titleLine, first.blockEnd),
          ],
        }]
      } else {
        const promotedDepth = keyboard && node.parent?.parent === destination ? node.parent.depth : undefined
        plan = moveSubtree(tree, dragId, result.parentId, result.index, this.parseOptions(), promotedDepth)
      }
      if (keyboard) {
        preParsed = parse(joinLines(applyPlan(tree.lines, plan), tree.eol), this.parseOptions())
        const matches = (old: MindNode, next: MindNode): boolean => {
          const children = old.children.filter(child => child !== node)
          if (old === destination) children.splice(result.index, 0, node)
          return (old.depth === 0 || old.text === next.text) && children.length === next.children.length &&
            children.every((child, i) => matches(child, next.children[i]!))
        }
        if (!matches(tree.root, preParsed.root)) throw new Error(t('move.changesParent'))
      }
    } catch (err) {
      this.report(err)
      return
    }

    const hint: CrossParentHint = { movedId: dragId, parentId: result.parentId, index: result.index }
    const node = this.applyEdit(
      plan,
      t => resolveAt(t, result.parentId, result.index),
      tree.byId.get(dragId)?.text,
      hint,
      preParsed,
    )
    if (!node) return
    for (let p = node.parent; p; p = p.parent) {
      p.collapsed = false
      this.manualCollapsed.delete(p.id)
    }
    this.setSelection(node.id)
    this.draw()
    this.reveal(node.id)
  }

  private applyEdit(
    plan: EditPlan,
    locate?: (tree: MindTree) => MindNode | null,
    expectedText?: string,
    hint?: CrossParentHint,
    preParsed?: MindTree,
  ): MindNode | null {
    if (!this.canEdit()) return null
    const tree = this.tree
    const file = this.file
    if (!tree || !file || plan.length === 0 || this.historyBusy) return null
    const base = tree.lines
    const eol = tree.eol

    let text: string
    try {
      text = joinLines(applyPlan(base, plan), eol)
    } catch (err) {
      this.report(err)
      return null
    }

    const candidate = reconcile(tree, preParsed ?? parse(text, this.parseOptions()), hint)
    if (locate && expectedText !== undefined) {
      if (locate(candidate)?.text !== expectedText) {
        new Notice(t('notice.invalidStructure'))
        this.draw()
        return null
      }
    }
    this.refresh(text, hint, candidate)

    const target = this.tree && locate ? locate(this.tree) : null
    const reveal = target && this.host.settings.clickToJump ? target.titleLine : undefined
    this.bridge
      .applyPlan(file, base, plan, eol, reveal)
      .catch((err: unknown) => this.onWriteFailed(err, file))
    return target
  }

  private onWriteFailed(err: unknown, file: TFile): void {
    if (this.file !== file || !this.ready) { this.report(err); return }
    if (this.resyncing) return
    this.resyncing = true
    this.report(err)
    void this.resync()
  }

  private async resync(): Promise<void> {
    try {
      this.cancelSession()
      const file = this.file
      if (!file) return
      this.tree = null
      this.setSelection(null)
      const text = await this.bridge.settledText(file)
      if (this.file === file && this.ready) this.refresh(text)
    } finally {
      this.resyncing = false
    }
  }

  private report(err: unknown): void {
    if (err instanceof CoreError) {
      const key = err.code === 'exceeds-h6' ? 'notice.listNodesRequired' : 'notice.pasteStructureError'
      new Notice(t(key))
      return
    }
    const msg = err instanceof Error ? err.message : String(err)
    new Notice(t('notice.operationAborted', msg))
    console.error('[outline-mindmap]', err)
  }
}

function hasCollapsedNodes(tree: MindTree): boolean {
  if (tree.root.collapsed) return true
  for (const n of tree.byId.values()) {
    if (n.collapsed || n.viewHidden) return true
  }
  return false
}

function hasCollapsedInSubtree(node: MindNode): boolean {
  if (node.collapsed || node.viewHidden) return true
  for (const c of node.children) {
    if (hasCollapsedInSubtree(c)) return true
  }
  return false
}

function sameGeometry(prev: MindTree | null, next: MindTree): boolean {
  if (!prev || prev.byId.size !== next.byId.size || prev.root.collapsed !== next.root.collapsed) return false
  for (const [id, b] of next.byId) {
    const a = prev.byId.get(id)
    if (!a || a.text !== b.text || a.depth !== b.depth || a.parent?.id !== b.parent?.id ||
        a.collapsed !== b.collapsed || Boolean(a.viewHidden) !== Boolean(b.viewHidden)) {
      return false
    }
  }
  return true
}

function markdownOnly(file: TFile | null): TFile | null {
  return file && file.extension === 'md' ? file : null
}

function selectionAfterBatch(tree: MindTree, ids: string[]): string | null {
  const first = ids[0]
  if (first === undefined) return null
  const doomed = new Set<string>()
  for (const id of ids) {
    const node = tree.byId.get(id)
    if (node) for (const sub of subtreeIds(node)) doomed.add(sub)
  }

  const seen = new Set<string>()
  let candidate = selectionAfterRemoval(tree, first)
  while (candidate !== null && doomed.has(candidate)) {
    if (seen.has(candidate)) return null
    seen.add(candidate)
    candidate = selectionAfterRemoval(tree, candidate)
  }
  return candidate
}

function sameIdSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

function arrowToDirection(key: string): NavDirection {
  switch (key) {
    case 'ArrowUp': return 'up'
    case 'ArrowDown': return 'down'
    case 'ArrowLeft': return 'left'
    default: return 'right'
  }
}
