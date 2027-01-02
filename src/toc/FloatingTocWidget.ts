import {
  Component,
  MarkdownView,
  Menu,
  Platform,
  TFile,
  finishRenderMath,
  setIcon,
  type App,
} from 'obsidian'
import {
  NoteRevealer,
  activeViewportState,
  captureScrollAnchor,
  getScrollContainer,
  restoreScrollAnchor,
  scrollNoteToEdge,
  type ScrollAnchor,
} from '../doc/reveal'
import { t } from '../i18n'
import type { MindmapStyle } from '../settings/StyleStore'
import { MobileInsetTracker } from '../view/mobileInsets'
import { renderInlineInto } from '../view/renderInline'
import { TocStylePopover } from './TocStylePopover'
import {
  collapsedLinesForLevel,
  downsampleRailIndices,
  extractHeadingsFromCache,
  extractHeadingsFromText,
  filterVisibleHeadings,
  findNearestRailMarkIndex,
  headingSignature,
  maxTreeLevel,
  resolveActiveState,
  type TocHeading,
  type VisibleTocEntry,
} from './headings'
import { computePanelPlacement, computePopoverTopOffset } from './placement'
import { openTocItemMenu, openTocMoreMenu } from './tocMenus'
import type { FloatingTocSettings } from './types'

export interface FloatingTocWidgetHooks {
  app: App
  settings: () => FloatingTocSettings
  mindmapStyle: () => MindmapStyle
  updateSettings: (patch: Partial<FloatingTocSettings>, persistNow: boolean) => void
  resetSettings: () => void
  openSidebarMindmap: (file: TFile) => Promise<unknown>
  focusHeadingInMindmap: (file: TFile, line: number) => Promise<void>
}

const COLLAPSE_DELAY_MS = 110
const JUMP_LOCK_MS = 850
const RAIL_TAP_SLOP_PX = 10
const PANEL_DISMISS_SWIPE_PX = 48

/**
 * Per-MarkdownView floating table of contents rail & expanded card.
 * Designed for zero-lag hover response, zero stray tooltips, aligned typography,
 * optional expand-to-level slider, and live appearance customization.
 */
export class FloatingTocWidget extends Component {
  readonly root: HTMLElement
  private readonly backdrop: HTMLElement
  private readonly rail: HTMLElement
  private readonly railSlider: HTMLElement
  private readonly panel: HTMLElement
  private readonly header: HTMLElement
  private readonly percentEl: HTMLElement
  private readonly returnBtn: HTMLButtonElement
  private readonly searchBtn: HTMLButtonElement
  private readonly styleBtn: HTMLButtonElement
  private readonly pinBtn: HTMLButtonElement
  private readonly depthBar: HTMLElement
  private readonly depthInput: HTMLInputElement
  private readonly depthValue: HTMLElement
  private readonly progressFill: HTMLElement
  private readonly progressTrack: HTMLElement
  private readonly searchBar: HTMLElement
  private readonly searchInput: HTMLInputElement
  private readonly searchCount: HTMLElement
  private readonly minimalBar: HTMLElement
  private readonly list: HTMLElement

  private readonly revealer: NoteRevealer
  private readonly collapsedLines = new Set<number>()
  private readonly markElements = new Map<number, HTMLButtonElement>()
  private readonly rowElements = new Map<number, HTMLButtonElement>()

  private headings: TocHeading[] = []
  private railIndices: number[] = []
  private visibleEntries: VisibleTocEntry[] = []
  private signature = ''
  private activeIndex = -1
  private ancestors = new Set<number>()
  private progress = 0
  private previousAnchor: ScrollAnchor | null = null

  private currentFilePath: string | null = null
  private expanded = false
  private lockedPanelTop = 48
  private manualPinned = false
  private searchOpen = false
  private searchQuery = ''
  private searchSelectedIndex = -1
  private stylePopover: TocStylePopover | null = null
  private contextMenuOpen = false
  private menuKeepOpen = false
  private panelHovering = false
  private stickyOpen = false
  private depthDragging = false
  private listHovering = false
  private lastPointerTouch = false
  private jumpLockUntil = 0
  private paneWidth = 0
  private lastMaxDepth = 0
  private lastShowBadge = false
  private lastDefaultExpandLevel = 0
  private appliedInitialExpandLevel = false
  private noteMaxLevel = 1
  private expandLevel = 6

  private collapseTimer: number | null = null
  private scrollFrame: number | null = null
  private boundScroller: HTMLElement | null = null
  private resizeObserver: ResizeObserver | null = null
  private modeObserver: MutationObserver | null = null
  private insetTracker: MobileInsetTracker | null = null
  private railTouch: { x: number; y: number; moved: boolean; multi: boolean } | null = null
  private panelSwipe: { x: number; y: number; id: number } | null = null
  private disposed = false

  private readonly onScrollEvent = (): void => {
    this.scheduleScrollSync()
  }

  private readonly onUserScrollIntent = (): void => {
    this.jumpLockUntil = 0
  }

  private readonly onDepthPointerUp = (): void => {
    this.depthDragging = false
    const win = this.win()
    win.removeEventListener?.('pointerup', this.onDepthPointerUp)
    win.removeEventListener?.('pointercancel', this.onDepthPointerUp)
    if (!this.panelHovering && this.expanded && !this.isPinned()) {
      this.stickyOpen = true
    }
  }

  private readonly onRootPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      this.lastPointerTouch = true
    } else if (e.pointerType === 'mouse') {
      this.lastPointerTouch = false
    }
  }

  private readonly onRailPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') this.lastPointerTouch = false
  }

  private readonly onHostPointerDown = (e: PointerEvent): void => {
    if (this.disposed || this.isInsideRoot(e.target)) return
    this.stickyOpen = false
    if (this.stylePopover) this.closeStylePopover()
    if (this.expanded && !this.isPinned()) {
      if (this.searchOpen) this.closeSearch()
      this.setExpanded(false)
    }
  }

  constructor(
    private readonly view: MarkdownView,
    private readonly hooks: FloatingTocWidgetHooks,
  ) {
    super()
    this.load()
    this.revealer = new NoteRevealer(hooks.app)

    const host = view.contentEl
    this.root = host.createDiv({ cls: 'om-toc' })
    this.root.setAttribute('role', 'navigation')

    this.backdrop = this.root.createDiv({ cls: 'om-toc-backdrop' })
    this.rail = this.root.createDiv({ cls: 'om-toc-rail' })
    this.railSlider = this.rail.createDiv({ cls: 'om-toc-rail-slider' })
    this.panel = this.root.createDiv({ cls: 'om-toc-panel' })

    this.header = this.panel.createDiv({ cls: 'om-toc-header' })
    const headerLeft = this.header.createDiv({ cls: 'om-toc-header-left' })
    this.returnBtn = this.makeActionBtn(headerLeft, 'undo-2', t('toc.returnAnchor'), 'om-toc-return is-hidden', () => {
      this.returnToAnchor()
    })
    this.percentEl = headerLeft.createSpan({ cls: 'om-toc-percent' })

    const actions = this.header.createDiv({ cls: 'om-toc-actions' })
    this.searchBtn = this.makeActionBtn(actions, 'search', t('toc.search'), '', () => {
      this.toggleSearch()
    })
    this.styleBtn = this.makeActionBtn(actions, 'palette', t('toc.appearance'), '', () => {
      this.toggleStylePopover()
    })
    this.pinBtn = this.makeActionBtn(actions, 'pin', t('toc.pin'), '', () => {
      this.togglePin()
    })
    this.makeActionBtn(actions, 'more-horizontal', t('toc.more'), '', e => {
      this.openMoreMenu(e)
    })

    // Optional expand-to-level depth slider
    this.depthBar = this.panel.createDiv({ cls: 'om-toc-depth-bar is-hidden' })
    this.depthInput = this.depthBar.createEl('input', {
      cls: 'om-toc-depth-slider',
      attr: { type: 'range', min: '1', max: '6', step: '1' },
    })
    this.depthValue = this.depthBar.createSpan({ cls: 'om-toc-depth-val' })

    this.progressTrack = this.panel.createDiv({ cls: 'om-toc-progress' })
    this.progressFill = this.progressTrack.createDiv({ cls: 'om-toc-progress-fill' })

    this.searchBar = this.panel.createDiv({ cls: 'om-toc-search is-hidden' })
    const searchIcon = this.searchBar.createSpan({ cls: 'om-toc-search-icon' })
    setIcon(searchIcon, 'search')
    this.searchInput = this.searchBar.createEl('input', {
      cls: 'om-toc-search-input',
      attr: { type: 'text', placeholder: t('toc.searchPlaceholder') },
    })
    this.searchCount = this.searchBar.createSpan({ cls: 'om-toc-search-count' })
    const clearBtn = this.searchBar.createEl('button', {
      cls: 'om-toc-search-clear',
      attr: { type: 'button' },
    })
    setIcon(clearBtn, 'x')
    this.registerDomEvent(clearBtn, 'pointerdown', e => {
      if (e.pointerType !== 'touch') e.preventDefault()
    })
    this.registerDomEvent(clearBtn, 'click', () => {
      if (this.searchQuery) {
        this.searchQuery = ''
        this.searchInput.value = ''
        this.renderList()
        this.searchInput.focus({ preventScroll: true })
      } else {
        this.closeSearch()
      }
    })

    this.minimalBar = this.panel.createDiv({ cls: 'om-toc-minimal-bar is-hidden' })
    const minimalStyleBtn = this.minimalBar.createEl('button', {
      cls: 'om-toc-minimal-btn',
      attr: { type: 'button', 'aria-label': t('toc.appearance') },
    })
    setIcon(minimalStyleBtn, 'palette')
    this.registerDomEvent(minimalStyleBtn, 'pointerdown', e => {
      if (e.pointerType !== 'touch') e.preventDefault()
    })
    this.registerDomEvent(minimalStyleBtn, 'click', e => {
      e.stopPropagation()
      this.toggleStylePopover()
    })
    const minimalCloseBtn = this.minimalBar.createEl('button', {
      cls: 'om-toc-minimal-btn',
      attr: { type: 'button', 'aria-label': t('body.close') },
    })
    setIcon(minimalCloseBtn, 'x')
    this.registerDomEvent(minimalCloseBtn, 'pointerdown', e => {
      if (e.pointerType !== 'touch') e.preventDefault()
    })
    this.registerDomEvent(minimalCloseBtn, 'click', e => {
      e.stopPropagation()
      this.closeFromTouch()
    })

    this.list = this.panel.createDiv({ cls: 'om-toc-list' })

    const desktopMinimalStyleBtn = this.panel.createEl('button', {
      cls: 'om-toc-minimal-float-style',
      attr: { type: 'button', 'aria-label': t('toc.appearance') },
    })
    setIcon(desktopMinimalStyleBtn, 'palette')
    this.registerDomEvent(desktopMinimalStyleBtn, 'pointerdown', e => {
      if (e.pointerType !== 'touch') e.preventDefault()
    })
    this.registerDomEvent(desktopMinimalStyleBtn, 'click', e => {
      e.stopPropagation()
      this.toggleStylePopover()
    })

    const initial = hooks.settings()
    this.lastMaxDepth = initial.maxDepth
    this.lastShowBadge = initial.showHeadingBadge
    this.lastDefaultExpandLevel = initial.defaultExpandLevel

    this.bindEvents()
    if (Platform.isMobile) {
      this.insetTracker = new MobileInsetTracker({
        measureEl: this.view.contentEl,
        targetEl: this.root,
        isMobile: () => Platform.isMobile,
        onChange: () => {
          if (!this.disposed && this.expanded) this.positionPanelForOpen()
        },
      })
    }
    this.applySettingsState()
    this.refreshFromCache()
    this.syncScrollBinding()
    this.syncViewportNow()
  }

  private win(): Window {
    return this.root.ownerDocument?.defaultView ?? window
  }

  private isTouchUi(): boolean {
    return Platform.isMobile || (this.win().matchMedia?.('(pointer: coarse)')?.matches ?? false)
  }

  private isTouchInteraction(): boolean {
    return this.isTouchUi() || this.lastPointerTouch
  }

  private isInsideRoot(target: EventTarget | null): boolean {
    if (!target) return false
    const rootAny = this.root as unknown as { contains?: (n: unknown) => boolean }
    if (typeof rootAny.contains === 'function') return rootAny.contains(target)
    let cur = target as { parent?: unknown; parentElement?: unknown } | null
    while (cur) {
      if (cur === (this.root as unknown)) return true
      cur = (cur.parentElement ?? cur.parent) as { parent?: unknown; parentElement?: unknown } | null
    }
    return false
  }

  private makeActionBtn(
    parent: HTMLElement,
    icon: string,
    label: string,
    extraCls: string,
    onClick: (event: MouseEvent) => void,
  ): HTMLButtonElement {
    const btn = parent.createEl('button', {
      cls: extraCls ? `om-toc-action ${extraCls}` : 'om-toc-action',
      attr: {
        type: 'button',
        'aria-label': label,
        'data-tooltip-position': 'top',
        'data-tooltip-delay': '450',
      },
    })
    setIcon(btn, icon)
    this.registerDomEvent(btn, 'pointerdown', e => {
      if (e.pointerType !== 'touch') e.preventDefault()
    })
    this.registerDomEvent(btn, 'click', e => {
      e.stopPropagation()
      onClick(e)
    })
    return btn
  }

  private bindEvents(): void {
    this.registerDomEvent(this.root, 'pointerdown', this.onRootPointerDown, true)
    this.registerDomEvent(this.rail, 'pointermove', this.onRailPointerMove)

    this.registerDomEvent(this.backdrop, 'pointerdown', e => {
      e.preventDefault()
      e.stopPropagation()
    })
    this.registerDomEvent(this.backdrop, 'click', e => {
      e.preventDefault()
      e.stopPropagation()
      this.closeFromTouch()
    })

    // Track touch drag slop on the rail so scrolling/swiping never triggers an accidental TOC open.
    this.registerDomEvent(this.rail, 'pointerdown', e => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return
      if (this.railTouch !== null) {
        this.railTouch.multi = true
        return
      }
      if (typeof e.clientX === 'number' && typeof e.clientY === 'number') {
        this.railTouch = { x: e.clientX, y: e.clientY, moved: false, multi: false }
      }
    })
    this.registerDomEvent(this.rail, 'pointermove', e => {
      if (!this.railTouch || typeof e.clientX !== 'number' || typeof e.clientY !== 'number') return
      if (Math.hypot(e.clientX - this.railTouch.x, e.clientY - this.railTouch.y) > RAIL_TAP_SLOP_PX) {
        this.railTouch.moved = true
      }
    })
    this.registerDomEvent(this.rail, 'pointercancel', () => {
      this.railTouch = null
    })

    // Instant expansion on rail hover (desktop mouse only; touch never auto-collapses from synthetic hover)
    this.registerDomEvent(this.rail, 'mouseenter', e => {
      if (this.isTouchInteraction()) return
      this.cancelCollapseTimer()
      if (this.hooks.settings().trigger === 'hover' && !this.expanded) {
        this.setExpanded(true, e.clientY)
      }
    })

    this.registerDomEvent(this.rail, 'click', e => {
      if (!this.consumeRailTapAllowed()) return
      if ((this.hooks.settings().trigger === 'click' || this.isTouchInteraction()) && !this.expanded) {
        e.stopPropagation()
        this.setExpanded(true, e.clientY)
      }
    })

    this.registerDomEvent(this.panel, 'pointerdown', e => {
      if (e.pointerType !== 'touch' || !this.expanded || this.isPinned()) {
        this.panelSwipe = null
        return
      }
      const target = e.target as HTMLElement | null
      if (target?.closest?.('input, textarea')) {
        this.panelSwipe = null
        return
      }
      if (typeof e.clientX === 'number' && typeof e.clientY === 'number') {
        this.panelSwipe = { x: e.clientX, y: e.clientY, id: e.pointerId }
      }
    })
    this.registerDomEvent(this.panel, 'pointerup', e => {
      const start = this.panelSwipe
      this.panelSwipe = null
      if (!start || start.id !== e.pointerId || !this.expanded || this.isPinned()) return
      if (typeof e.clientX !== 'number' || typeof e.clientY !== 'number') return
      const dx = e.clientX - start.x
      const dy = e.clientY - start.y
      if (Math.abs(dx) < PANEL_DISMISS_SWIPE_PX || Math.abs(dx) <= Math.abs(dy) * 1.6) return
      const pos = this.hooks.settings().position
      if ((pos === 'right' && dx > 0) || (pos === 'left' && dx < 0)) {
        this.closeFromTouch()
      }
    })
    this.registerDomEvent(this.panel, 'pointercancel', () => {
      this.panelSwipe = null
    })

    this.registerDomEvent(this.panel, 'mouseenter', () => {
      if (this.isTouchInteraction()) return
      this.panelHovering = true
      this.stickyOpen = false
      this.cancelCollapseTimer()
    })

    this.registerDomEvent(this.panel, 'mouseleave', () => {
      if (this.isTouchInteraction()) return
      this.panelHovering = false
      this.scheduleCollapseIfAllowed()
    })

    this.registerDomEvent(this.list, 'mouseenter', () => { this.listHovering = true })
    this.registerDomEvent(this.list, 'mouseleave', () => { this.listHovering = false })

    this.registerDomEvent(this.depthInput, 'pointerdown', e => {
      e.stopPropagation()
      this.depthDragging = true
      this.cancelCollapseTimer()
      const win = this.win()
      win.addEventListener?.('pointerup', this.onDepthPointerUp)
      win.addEventListener?.('pointercancel', this.onDepthPointerUp)
    })
    this.registerDomEvent(this.depthInput, 'input', () => {
      this.commitDepthInput(false)
    })
    this.registerDomEvent(this.depthInput, 'change', () => {
      this.commitDepthInput(true)
    })

    this.registerDomEvent(this.searchInput, 'input', () => {
      this.searchSelectedIndex = -1
      this.searchQuery = this.searchInput.value
      this.renderList()
    })

    this.registerDomEvent(this.searchInput, 'keydown', e => {
      e.stopPropagation()
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (this.searchQuery) {
          this.searchSelectedIndex = -1
          this.searchQuery = ''
          this.searchInput.value = ''
          this.renderList()
        } else {
          this.closeSearch()
        }
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const candidates = this.searchQuery.trim()
          ? this.visibleEntries.filter(v => v.matched)
          : this.visibleEntries
        if (candidates.length === 0) return
        const curPos = candidates.findIndex(v => v.index === this.searchSelectedIndex)
        const delta = e.key === 'ArrowDown' ? 1 : -1
        const nextPos = curPos < 0
          ? (delta > 0 ? 0 : candidates.length - 1)
          : (curPos + delta + candidates.length) % candidates.length
        this.searchSelectedIndex = candidates[nextPos]!.index
        this.syncSearchSelection(true)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        const candidates = this.searchQuery.trim()
          ? this.visibleEntries.filter(v => v.matched)
          : this.visibleEntries
        const target = candidates.find(v => v.index === this.searchSelectedIndex)
          ?? candidates[0]
          ?? this.visibleEntries[0]
        if (target) this.jumpToHeading(target.heading, target.index)
      }
    })

    this.registerDomEvent(this.searchInput, 'blur', () => {
      this.scheduleCollapseIfAllowed()
    })

    const host = this.view.contentEl
    this.registerDomEvent(host, 'pointerdown', this.onHostPointerDown)
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(entries => {
        const w = entries[0]?.contentRect?.width
        if (typeof w === 'number') {
          this.paneWidth = w
          this.syncVisibility()
          this.syncListOverflow()
          if (this.expanded) {
            this.positionPanelForOpen()
          }
        }
      })
      this.resizeObserver.observe(host)
      this.paneWidth = host.clientWidth || 0
    }

    if (typeof MutationObserver !== 'undefined') {
      this.modeObserver = new MutationObserver(() => {
        this.syncScrollBinding()
      })
      const modeTarget = (this.view as unknown as { containerEl?: HTMLElement }).containerEl ?? host
      this.modeObserver.observe(modeTarget, {
        attributes: true,
        attributeFilter: ['class', 'data-mode'],
        childList: modeTarget === host,
        subtree: false,
      })
      if (modeTarget !== host) {
        this.modeObserver.observe(host, {
          attributes: true,
          attributeFilter: ['class', 'data-mode'],
          childList: true,
          subtree: false,
        })
      }
    }
  }

  refreshSettings(): void {
    if (this.disposed) return
    const s = this.hooks.settings()
    const depthChanged = s.maxDepth !== this.lastMaxDepth
    const expandPrefChanged = s.defaultExpandLevel !== this.lastDefaultExpandLevel
    this.lastMaxDepth = s.maxDepth
    this.lastDefaultExpandLevel = s.defaultExpandLevel
    this.applySettingsState()
    this.stylePopover?.sync()
    if (depthChanged) {
      this.refreshFromCache(true)
      return
    }
    if (expandPrefChanged && !this.depthDragging && this.headings.length > 0) {
      this.applyExpandLevelPreference(s.defaultExpandLevel)
      this.syncDepthSlider()
      this.renderList()
    }
    if (this.expanded) this.syncListOverflow()
  }

  syncMindmapStyle(style: MindmapStyle): void {
    if (this.disposed) return
    this.root.removeClass('om-scheme-theme', 'om-scheme-blue', 'om-scheme-green', 'om-scheme-warm')
    this.root.addClass(`om-scheme-${style.scheme}`)
    this.root.toggleClass('om-toc-level-colors', style.colorByLevel)
    const props: Record<string, string> = {}
    for (let i = 0; i < 6; i++) {
      const color = style.levelColors?.[i]
      const rgb = color?.slice(1).match(/../g)?.map(ch => parseInt(ch, 16)).join(', ')
      props[`--om-toc-custom-level-${i + 1}`] = rgb ?? ''
    }
    this.root.setCssProps(props)
  }

  refreshFromCache(forceRender = false): void {
    if (this.disposed) return
    const file = this.view.file
    if (!file) {
      this.resetFileState(null)
      this.applyHeadings([], forceRender)
      return
    }
    if (this.currentFilePath !== file.path) {
      this.resetFileState(file.path)
    }
    const cache = this.hooks.app.metadataCache?.getFileCache?.(file) ?? null
    const next = extractHeadingsFromCache(cache, this.hooks.settings().maxDepth)
    if (next.length === 0 && typeof this.view.editor?.getValue === 'function' && this.view.getMode() !== 'preview') {
      const text = this.view.editor.getValue()
      if (text) {
        this.applyHeadings(extractHeadingsFromText(text, this.hooks.settings().maxDepth), forceRender)
        return
      }
    }
    this.applyHeadings(next, forceRender)
  }

  refreshFromText(text: string): void {
    if (this.disposed) return
    const file = this.view.file
    if (!file) return
    if (this.currentFilePath !== file.path) {
      this.resetFileState(file.path)
    }
    const next = extractHeadingsFromText(text, this.hooks.settings().maxDepth)
    this.applyHeadings(next, false)
  }

  togglePin(): void {
    if (this.disposed) return
    const s = this.hooks.settings()
    if (s.trigger === 'pinned') {
      this.manualPinned = false
      this.hooks.updateSettings({ trigger: 'hover' }, true)
      this.setExpanded(true)
      this.syncPinButton()
      return
    }
    this.manualPinned = !this.manualPinned
    if (this.manualPinned) this.setExpanded(true)
    else this.scheduleCollapseIfAllowed()
    this.syncPinButton()
  }

  openSearch(): void {
    if (this.disposed) return
    this.setExpanded(true)
    this.searchOpen = true
    this.searchSelectedIndex = -1
    this.searchBar.removeClass('is-hidden')
    this.searchBtn.toggleClass('is-active', true)
    this.searchInput.focus({ preventScroll: true })
    this.searchInput.select()
    this.renderList()
  }

  closeSearch(): void {
    if (!this.searchOpen) return
    this.searchOpen = false
    this.searchSelectedIndex = -1
    this.searchQuery = ''
    this.searchInput.value = ''
    this.searchBar.addClass('is-hidden')
    this.searchBtn.toggleClass('is-active', false)
    this.renderList()
    this.scheduleCollapseIfAllowed()
  }

  toggleSearch(): void {
    if (this.searchOpen) this.closeSearch()
    else this.openSearch()
  }

  toggleStylePopover(): void {
    if (this.stylePopover) {
      this.closeStylePopover()
      return
    }
    this.setExpanded(true)
    this.styleBtn.toggleClass('is-active', true)
    this.stylePopover = new TocStylePopover(this.panel, {
      settings: () => this.hooks.settings(),
      onChange: (patch, persistNow) => {
        this.hooks.updateSettings(patch, persistNow)
      },
      onReset: () => {
        this.hooks.resetSettings()
      },
      onClose: () => {
        this.closeStylePopover()
      },
    })
    this.panel.addClass('has-popover')
    if (!this.root.hasClass('is-popover-inline')) {
      const containerH = this.root.getBoundingClientRect?.().height || this.root.clientHeight || 0
      const popH = this.stylePopover.el.offsetHeight || 420
      const offset = computePopoverTopOffset(this.lockedPanelTop, popH, containerH)
      this.stylePopover.el.setCssProps({ '--om-toc-pop-top': `${offset}px` })
    }
  }

  closeStylePopover(): void {
    if (!this.stylePopover) return
    this.stylePopover.destroy()
    this.stylePopover = null
    this.panel.removeClass('has-popover')
    this.styleBtn.toggleClass('is-active', false)
    this.scheduleCollapseIfAllowed()
  }

  syncScrollBinding(): void {
    if (this.disposed) return
    const scroller = getScrollContainer(this.view)
    if (scroller === this.boundScroller) return
    if (this.boundScroller && typeof this.boundScroller.removeEventListener === 'function') {
      this.boundScroller.removeEventListener('scroll', this.onScrollEvent)
      this.boundScroller.removeEventListener('touchstart', this.onUserScrollIntent)
      this.boundScroller.removeEventListener('wheel', this.onUserScrollIntent)
    }
    this.boundScroller = scroller
    if (scroller && typeof scroller.addEventListener === 'function') {
      scroller.addEventListener('scroll', this.onScrollEvent, { passive: true })
      scroller.addEventListener('touchstart', this.onUserScrollIntent, { passive: true })
      scroller.addEventListener('wheel', this.onUserScrollIntent, { passive: true })
    }
    this.syncViewportNow()
  }

  override onunload(): void {
    if (this.disposed) return
    this.disposed = true
    this.cancelCollapseTimer()
    if (this.scrollFrame !== null) {
      this.win().cancelAnimationFrame(this.scrollFrame)
      this.scrollFrame = null
    }
    if (this.boundScroller && typeof this.boundScroller.removeEventListener === 'function') {
      this.boundScroller.removeEventListener('scroll', this.onScrollEvent)
      this.boundScroller.removeEventListener('touchstart', this.onUserScrollIntent)
      this.boundScroller.removeEventListener('wheel', this.onUserScrollIntent)
    }
    this.boundScroller = null
    const win = this.win()
    win.removeEventListener?.('pointerup', this.onDepthPointerUp)
    win.removeEventListener?.('pointercancel', this.onDepthPointerUp)
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    this.modeObserver?.disconnect()
    this.modeObserver = null
    this.insetTracker?.destroy()
    this.insetTracker = null
    this.closeStylePopover()
    this.revealer.dispose()
    this.markElements.clear()
    this.rowElements.clear()
    this.root.remove()
  }

  destroy(): void {
    this.unload()
  }

  // ── Internal State & Rendering ───────────────────────────────

  private isPinned(): boolean {
    return this.manualPinned || this.hooks.settings().trigger === 'pinned'
  }

  private hasActiveSearchInput(): boolean {
    return this.searchOpen && (this.searchQuery.trim() !== '' || this.root.ownerDocument?.activeElement === this.searchInput)
  }

  private resetFileState(nextPath: string | null): void {
    this.currentFilePath = nextPath
    this.collapsedLines.clear()
    this.appliedInitialExpandLevel = false
    this.expandLevel = 6
    this.previousAnchor = null
    this.returnBtn.addClass('is-hidden')
    this.searchSelectedIndex = -1
    this.searchQuery = ''
    this.searchInput.value = ''
    if (this.searchOpen) {
      this.searchOpen = false
      this.searchBar.addClass('is-hidden')
      this.searchBtn.toggleClass('is-active', false)
    }
  }

  private applySettingsState(): void {
    const s = this.hooks.settings()
    this.root.dataset['style'] = s.style
    this.root.dataset['pos'] = s.position
    this.root.dataset['density'] = s.density
    this.root.setCssProps({ '--om-toc-width': `${s.width}px` })
    this.root.toggleClass('is-wrap', s.wrapText)
    this.root.toggleClass('is-minimal', s.minimalMode)
    this.progressTrack.toggleClass('is-hidden', !s.showProgress)
    this.percentEl.toggleClass('is-hidden', !s.showProgress)
    this.syncMindmapStyle(this.hooks.mindmapStyle())

    if (s.trigger === 'pinned') {
      this.setExpanded(true)
    }

    const badgeChanged = s.showHeadingBadge !== this.lastShowBadge
    this.lastShowBadge = s.showHeadingBadge
    this.syncPinButton()
    this.syncDepthSlider()
    this.syncVisibility()
    if (badgeChanged && this.headings.length > 0) {
      this.renderList()
    }
  }

  private syncPinButton(): void {
    const pinned = this.isPinned()
    this.root.toggleClass('is-pinned', pinned)
    this.pinBtn.toggleClass('is-active', pinned)
    this.pinBtn.setAttribute('aria-pressed', String(pinned))
    this.pinBtn.setAttribute('aria-label', t(pinned ? 'toc.unpin' : 'toc.pin'))
  }

  private syncDepthSlider(): void {
    const s = this.hooks.settings()
    const visible = s.showDepthSlider && this.noteMaxLevel > 1
    this.depthBar.toggleClass('is-hidden', !visible)
    if (!visible) return

    const level = Math.min(this.noteMaxLevel, Math.max(1, this.expandLevel))
    this.expandLevel = level
    this.depthInput.min = '1'
    this.depthInput.max = String(this.noteMaxLevel)
    this.depthInput.value = String(level)

    const pct = this.noteMaxLevel > 1 ? ((level - 1) / (this.noteMaxLevel - 1)) * 100 : 100
    this.depthInput.setCssProps({ '--om-toc-depth-pct': `${pct}%` })
    this.depthValue.setText(level >= this.noteMaxLevel ? t('toc.depthAll') : t('toc.depthLevel', level))
  }

  private commitDepthInput(persistNow: boolean): void {
    const raw = Number(this.depthInput.value)
    if (!Number.isFinite(raw)) return
    const level = Math.min(this.noteMaxLevel, Math.max(1, Math.round(raw)))
    const persisted = level >= this.noteMaxLevel ? 0 : level
    this.expandLevel = level
    this.collapsedLines.clear()
    for (const line of collapsedLinesForLevel(this.headings, level)) {
      this.collapsedLines.add(line)
    }
    this.syncDepthSlider()
    this.renderList()
    this.lastDefaultExpandLevel = persisted
    this.hooks.updateSettings({ defaultExpandLevel: persisted }, persistNow)
  }

  private applyExpandLevelPreference(pref: number): void {
    const effective = pref === 0 ? this.noteMaxLevel : Math.min(this.noteMaxLevel, Math.max(1, pref))
    this.expandLevel = effective
    this.collapsedLines.clear()
    for (const line of collapsedLinesForLevel(this.headings, effective)) {
      this.collapsedLines.add(line)
    }
  }

  private positionPanelForOpen(pointerClientY?: number): void {
    const rootRect = this.root.getBoundingClientRect?.()
    const containerHeight = rootRect?.height || this.root.clientHeight || 0
    const railRect = this.rail.getBoundingClientRect?.()
    const rootTop = rootRect?.top ?? 0
    const railCenterY = railRect && railRect.height > 0
      ? (railRect.top - rootTop) + railRect.height / 2
      : containerHeight * 0.46
    const pointerY = typeof pointerClientY === 'number' && Number.isFinite(pointerClientY)
      ? pointerClientY - rootTop
      : undefined
    const panelHeight = this.panel.scrollHeight || this.panel.offsetHeight || Math.min(420, 44 + this.visibleEntries.length * 30)

    const { top, maxHeight, originY } = computePanelPlacement({
      containerHeight,
      railCenterY,
      panelHeight,
      pointerY,
      ...(Platform.isMobile ? { safeTop: 8, safeBottom: 8 } : {}),
    })
    this.lockedPanelTop = top
    this.panel.setCssProps({
      '--om-toc-panel-top': `${top}px`,
      '--om-toc-panel-max-h': `${maxHeight}px`,
      '--om-toc-origin-y': `${originY}px`,
    })
  }

  private setExpanded(on: boolean, pointerClientY?: number): void {
    if (this.expanded === on) return
    if (on) {
      this.positionPanelForOpen(pointerClientY)
      this.scrollActiveRowIntoView(true)
    }
    this.expanded = on
    this.root.toggleClass('is-expanded', on)
    if (on) {
      this.syncListOverflow()
    } else {
      this.stickyOpen = false
      this.closeStylePopover()
    }
  }

  private cancelCollapseTimer(): void {
    if (this.collapseTimer !== null) {
      this.win().clearTimeout(this.collapseTimer)
      this.collapseTimer = null
    }
  }

  private closeFromTouch(): void {
    this.stickyOpen = false
    this.closeStylePopover()
    if (this.searchOpen) this.closeSearch()
    this.setExpanded(false)
  }

  private canAutoCollapse(): boolean {
    if (this.isTouchInteraction()) return false
    return (
      this.hooks.settings().trigger === 'hover' &&
      !this.isPinned() &&
      !this.stylePopover &&
      !this.contextMenuOpen &&
      !this.depthDragging &&
      !this.stickyOpen &&
      !this.hasActiveSearchInput()
    )
  }

  private scheduleCollapseIfAllowed(): void {
    if (!this.canAutoCollapse()) return
    this.cancelCollapseTimer()
    this.collapseTimer = this.win().setTimeout(() => {
      this.collapseTimer = null
      if (this.canAutoCollapse()) {
        this.setExpanded(false)
      }
    }, COLLAPSE_DELAY_MS)
  }

  private syncVisibility(): void {
    const s = this.hooks.settings()
    const narrow = !Platform.isMobile && s.hideBelowWidth > 0 && this.paneWidth > 0 && this.paneWidth < s.hideBelowWidth
    const tooFew = this.headings.length < s.minHeadings
    const mobileHidden = Platform.isMobile && !s.showOnMobile
    const hidden = !s.enabled || narrow || tooFew || mobileHidden
    const compactMobile = Platform.isMobile
    this.root.toggleClass('is-hidden', hidden)
    this.root.toggleClass('is-mobile-compact', compactMobile)
    this.minimalBar.toggleClass('is-hidden', !(s.minimalMode && this.isTouchUi()))
    const inlinePop = this.paneWidth > 0 && this.paneWidth < s.width + 320
    this.root.toggleClass('is-popover-inline', inlinePop)
  }

  private applyHeadings(next: TocHeading[], forceRender: boolean): void {
    const sig = headingSignature(next)
    if (!forceRender && sig === this.signature) return
    this.headings = next
    this.signature = sig
    this.noteMaxLevel = Math.max(1, maxTreeLevel(next))

    if (!this.appliedInitialExpandLevel && next.length > 0) {
      this.appliedInitialExpandLevel = true
      this.applyExpandLevelPreference(this.hooks.settings().defaultExpandLevel)
    } else {
      const validParentLines = new Set(next.filter(h => h.hasChildren).map(h => h.line))
      for (const line of [...this.collapsedLines]) {
        if (!validParentLines.has(line)) this.collapsedLines.delete(line)
      }
    }

    this.syncDepthSlider()
    this.syncVisibility()
    this.renderRail()
    this.renderList()
    if (this.expanded && this.isPinned()) {
      this.positionPanelForOpen()
    }
    this.syncViewportNow()
  }

  private consumeRailTapAllowed(): boolean {
    const state = this.railTouch
    this.railTouch = null
    if (state && (state.moved || state.multi)) return false
    return true
  }

  private renderRail(): void {
    for (const mark of this.markElements.values()) mark.remove()
    this.markElements.clear()

    this.railIndices = downsampleRailIndices(this.headings.length, -1)
    for (const idx of this.railIndices) {
      const h = this.headings[idx]!
      const mark = this.rail.createEl('button', {
        cls: 'om-toc-mark',
        attr: {
          type: 'button',
          'data-depth': String(h.depth),
          'data-indent': String(h.indent),
        },
      })
      mark.addEventListener('click', e => {
        e.stopPropagation()
        if (!this.consumeRailTapAllowed()) return
        if (this.isTouchInteraction()) {
          if (!this.expanded) this.setExpanded(true, e.clientY)
          return
        }
        if (this.hooks.settings().trigger === 'click' && !this.expanded) {
          this.setExpanded(true, e.clientY)
          return
        }
        this.setExpanded(true, e.clientY)
        this.jumpToHeading(h, idx)
      })
      this.markElements.set(idx, mark)
    }
    this.syncActiveClasses()
  }

  private renderList(): void {
    this.list.empty()
    this.rowElements.clear()
    const s = this.hooks.settings()
    const visible = filterVisibleHeadings(this.headings, this.collapsedLines, this.searchQuery)
    this.visibleEntries = visible
    const needle = this.searchQuery.trim()
    const terms = needle ? [needle] : []

    if (this.searchOpen && needle) {
      const matchCount = visible.filter(v => v.matched).length
      this.searchCount.setText(String(matchCount))
    } else {
      this.searchCount.setText('')
    }

    if (visible.length === 0) {
      this.list.toggleClass('is-flat', false)
      if (needle) {
        this.list.createDiv({ cls: 'om-toc-empty', text: t('toc.noMatches') })
      }
      this.syncListOverflow()
      return
    }

    const hasAnyExpandable = visible.some(e => e.heading.hasChildren)
    this.list.toggleClass('is-flat', !hasAnyExpandable)

    let renderedMath = false
    for (const entry of visible) {
      const h = entry.heading
      const row = this.list.createEl('button', {
        cls: 'om-toc-item',
        attr: {
          type: 'button',
          'data-depth': String(h.depth),
          'data-indent': String(h.indent),
        },
      })
      row.setCssProps({ '--om-toc-indent': String(h.indent) })
      row.toggleClass('is-match', entry.matched)
      row.toggleClass('is-collapsed', entry.collapsed)
      row.toggleClass('has-children', h.hasChildren)

      if (h.hasChildren) {
        const chev = row.createSpan({ cls: 'om-toc-chevron' })
        setIcon(chev, 'chevron-down')
        chev.addEventListener('click', e => {
          e.stopPropagation()
          this.toggleBranch(h.line)
        })
      }

      row.createSpan({ cls: 'om-toc-dot' })
      const label = row.createSpan({ cls: 'om-toc-label' })
      if (renderInlineInto(label, h.rawText, entry.matched ? terms : [])) {
        renderedMath = true
      }

      if (s.showHeadingBadge) {
        row.createSpan({ cls: 'om-toc-badge', text: `H${h.depth}` })
      }

      row.addEventListener('click', e => {
        if ((e.ctrlKey || e.metaKey) && h.hasChildren) {
          e.preventDefault()
          this.toggleBranch(h.line)
          return
        }
        this.jumpToHeading(h, entry.index)
      })

      row.addEventListener('contextmenu', e => {
        e.preventDefault()
        e.stopPropagation()
        this.openItemMenu(e, h)
      })

      this.rowElements.set(entry.index, row)
    }

    if (renderedMath) {
      void finishRenderMath().catch(() => undefined)
    }
    this.syncActiveClasses()
    this.syncSearchSelection(false)
    this.syncListOverflow()
  }

  private syncSearchSelection(scroll: boolean): void {
    for (const [idx, row] of this.rowElements) {
      const selected = this.searchOpen && idx === this.searchSelectedIndex
      row.toggleClass('is-kb-selected', selected)
      if (selected && scroll && typeof row.scrollIntoView === 'function') {
        row.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }
  }

  private syncListOverflow(): void {
    const scrollable = this.list.scrollHeight > this.list.clientHeight + 2
    this.list.toggleClass('has-scroll', scrollable)
  }

  private toggleBranch(line: number): void {
    if (this.collapsedLines.has(line)) this.collapsedLines.delete(line)
    else this.collapsedLines.add(line)
    this.renderList()
  }

  private toggleCollapseAll(): void {
    const parents = this.headings.filter(h => h.hasChildren)
    if (parents.length === 0) return
    const allCollapsed = parents.every(h => this.collapsedLines.has(h.line))
    if (allCollapsed) {
      this.collapsedLines.clear()
      this.expandLevel = this.noteMaxLevel
    } else {
      for (const p of parents) this.collapsedLines.add(p.line)
      this.expandLevel = 1
    }
    this.syncDepthSlider()
    this.renderList()
  }

  private keepOpenAfterMenu(action: () => void): () => void {
    return () => {
      this.menuKeepOpen = true
      action()
    }
  }

  private openMoreMenu(event: MouseEvent): void {
    openTocMoreMenu({
      headings: this.headings,
      collapsedLines: this.collapsedLines,
      file: this.view.file,
      jumpEdge: edge => this.jumpEdge(edge),
      toggleCollapseAll: () => this.toggleCollapseAll(),
      openSidebarMindmap: file => this.hooks.openSidebarMindmap(file),
      keepOpen: action => this.keepOpenAfterMenu(action),
      showProtectedMenu: (menu, ev) => this.showProtectedMenu(menu, ev),
    }, event)
  }

  private jumpToHeading(heading: TocHeading, index: number): void {
    const file = this.view.file
    if (!file) return

    const anchor = captureScrollAnchor(this.view)
    if (anchor) {
      this.previousAnchor = anchor
      this.returnBtn.removeClass('is-hidden')
    }

    this.jumpLockUntil = Date.now() + JUMP_LOCK_MS
    this.setActiveIndex(index)
    this.revealer.revealInView(this.view, file, heading.line, {
      align: 'top',
      autoFadeMs: 1600,
    })
    if (this.isTouchInteraction() && !this.isPinned()) {
      this.setExpanded(false)
    }
  }

  private returnToAnchor(): void {
    if (!this.previousAnchor) return
    restoreScrollAnchor(this.view, this.previousAnchor)
    this.previousAnchor = null
    this.returnBtn.addClass('is-hidden')
  }

  private jumpEdge(edge: 'top' | 'bottom'): void {
    const anchor = captureScrollAnchor(this.view)
    if (anchor) {
      this.previousAnchor = anchor
      this.returnBtn.removeClass('is-hidden')
    }
    scrollNoteToEdge(this.view, edge)
  }

  private openItemMenu(event: MouseEvent, heading: TocHeading): void {
    openTocItemMenu({
      file: this.view.file,
      collapsedLines: this.collapsedLines,
      minimalMode: this.hooks.settings().minimalMode,
      hasPreviousAnchor: Boolean(this.previousAnchor),
      clipboardWrite: text => this.win().navigator?.clipboard?.writeText(text),
      focusHeadingInMindmap: (file, line) => this.hooks.focusHeadingInMindmap(file, line),
      openSidebarMindmap: file => this.hooks.openSidebarMindmap(file),
      toggleBranch: line => this.toggleBranch(line),
      returnToAnchor: () => this.returnToAnchor(),
      openStylePopover: () => this.toggleStylePopover(),
      keepOpen: action => this.keepOpenAfterMenu(action),
      showProtectedMenu: (menu, ev) => this.showProtectedMenu(menu, ev),
    }, event, heading)
  }

  private showProtectedMenu(menu: Menu, event: MouseEvent): void {
    this.contextMenuOpen = true
    this.menuKeepOpen = false
    this.cancelCollapseTimer()
    const menuAny = menu as unknown as { onHide?: (cb: () => void) => void }
    if (typeof menuAny.onHide === 'function') {
      menuAny.onHide(() => {
        this.contextMenuOpen = false
        if (this.menuKeepOpen) {
          this.menuKeepOpen = false
          this.stickyOpen = true
          this.setExpanded(true)
        } else if (!this.panelHovering) {
          this.scheduleCollapseIfAllowed()
        }
      })
    } else {
      this.win().setTimeout(() => {
        this.contextMenuOpen = false
      }, 250)
    }
    if (this.isTouchInteraction()) {
      const anchor = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect?.()
      if (anchor && (anchor.width > 0 || anchor.height > 0)) {
        menu.showAtPosition({ x: Math.round(anchor.right), y: Math.round(anchor.bottom + 4) })
        return
      }
    }
    menu.showAtMouseEvent(event)
  }

  private scheduleScrollSync(): void {
    if (this.scrollFrame !== null || this.disposed) return
    this.scrollFrame = this.win().requestAnimationFrame(() => {
      this.scrollFrame = null
      if (!this.disposed) this.syncViewportNow()
    })
  }

  private syncViewportNow(): void {
    const file = this.view.file
    if (!file || this.headings.length === 0) return
    const cache = this.hooks.app.metadataCache?.getFileCache?.(file) ?? null
    const state = activeViewportState(this.view, file, cache)
    if (!state) return

    this.setProgress(state.progress)
    if (Date.now() < this.jumpLockUntil) return

    const { activeIndex, ancestors } = resolveActiveState(this.headings, state.line)
    if (activeIndex !== this.activeIndex || !sameSet(ancestors, this.ancestors)) {
      this.activeIndex = activeIndex
      this.ancestors = ancestors
      this.syncActiveClasses()
      if (this.expanded && !this.listHovering) {
        this.scrollActiveRowIntoView(false)
      }
    }
  }

  private setActiveIndex(index: number): void {
    const line = this.headings[index]?.line ?? -1
    const { activeIndex, ancestors } = resolveActiveState(this.headings, line)
    this.activeIndex = activeIndex
    this.ancestors = ancestors
    this.syncActiveClasses()
  }

  private syncActiveClasses(): void {
    const activeRailIdx = findNearestRailMarkIndex(this.railIndices, this.activeIndex)
    let activeMarkIndex = -1
    let railPosition = 0
    for (const [idx, mark] of this.markElements) {
      const isActive = idx === activeRailIdx
      mark.toggleClass('is-active', isActive)
      mark.toggleClass('is-ancestor', this.ancestors.has(idx))
      mark.toggleClass('is-passed', activeRailIdx >= 0 && idx < activeRailIdx)
      if (isActive) activeMarkIndex = railPosition
      railPosition++
    }

    const hasActive = activeMarkIndex >= 0 && this.markElements.size > 0
    this.railSlider.toggleClass('is-visible', hasActive)
    if (hasActive) {
      const count = this.markElements.size
      const heightPct = Math.max(10, 100 / count)
      const pct = count <= 1 ? 0 : (activeMarkIndex / (count - 1)) * (100 - heightPct)
      this.railSlider.setCssProps({
        '--om-toc-slider-top': `${pct.toFixed(2)}%`,
        '--om-toc-slider-height': `${heightPct.toFixed(2)}%`,
      })
    }

    for (const [idx, row] of this.rowElements) {
      row.toggleClass('is-active', idx === this.activeIndex)
      row.toggleClass('is-ancestor', this.ancestors.has(idx))
    }
  }

  private setProgress(value: number): void {
    const pct = Math.round(value * 100)
    if (Math.abs(value - this.progress) < 0.005 && this.percentEl.textContent) return
    this.progress = value
    this.progressFill.setCssStyles({ transform: `scaleX(${value.toFixed(3)})` })
    this.percentEl.setText(`${pct}%`)
  }

  private scrollActiveRowIntoView(center = false): void {
    if (this.activeIndex < 0) return
    const row = this.rowElements.get(this.activeIndex)
    if (!row) return
    if (center && typeof row.offsetTop === 'number' && this.list.clientHeight > 0) {
      const rowH = row.offsetHeight || 28
      this.list.scrollTop = Math.max(0, row.offsetTop - (this.list.clientHeight - rowH) / 2)
      return
    }
    if (typeof row.scrollIntoView === 'function') {
      row.scrollIntoView({ block: center ? 'center' : 'nearest', inline: 'nearest' })
    }
  }
}

function sameSet(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false
  for (const item of a) if (!b.has(item)) return false
  return true
}
