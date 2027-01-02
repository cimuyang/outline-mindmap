import { Component, Setting, setIcon } from 'obsidian'
import { t, type MsgKey } from '../i18n'
import type { BranchStyle, LayoutDirection } from '../layout/types'
import {
  DEFAULT_HEADING_SIZES,
  DEFAULT_STYLE,
  STYLE_LIMITS,
  type ColorScheme,
  type MindmapStyle,
  type NodeShape,
  type StyleStore,
} from '../settings/StyleStore'
import { headingFont, readFont } from './measure'
import { bindBottomSheetGrabber } from './sheetGrabber'

export type ExportFormat = 'png' | 'svg' | 'pdf'
export type ExportBackground = 'map' | 'white' | 'transparent'
export type ExportPage = 'fit' | 'landscape' | 'portrait'

export interface ExportPrefs {
  format: ExportFormat
  background: ExportBackground
  page: ExportPage
  scale: number
  padding: number
  expandAll: boolean
}

export interface StyleInspectorOptions {
  host: HTMLElement
  store: StyleStore
  path: string | null
  title: string | null
  exportPrefs?: Partial<ExportPrefs> | undefined
  onExportPrefsChange?: ((prefs: ExportPrefs) => void) | undefined
  exportImage?: ((
    format: ExportFormat,
    background: ExportBackground,
    scale: number,
    page: ExportPage,
    padding: number,
    expandAll: boolean,
  ) => Promise<void>) | undefined
  exportSize?: ((expandAll: boolean) => { width: number; height: number }) | undefined
  getBottomInset?: (() => number) | undefined
  onClose?: (() => void) | undefined
}

const DIRECTION_LABELS: Record<LayoutDirection, MsgKey> = {
  right: 'direction.right',
  left: 'direction.left',
  both: 'direction.both',
}

const SHAPE_LABELS: Record<NodeShape, MsgKey> = {
  rounded: 'shape.rounded',
  pill: 'shape.pill',
  underline: 'shape.underline',
  text: 'shape.text',
}

const BRANCH_LABELS: Record<BranchStyle, MsgKey> = {
  elbow: 'branch.elbow',
  curve: 'branch.curve',
  straight: 'branch.straight',
}

const SCHEME_LABELS: Record<ColorScheme, MsgKey> = {
  theme: 'scheme.theme',
  blue: 'scheme.blue',
  green: 'scheme.green',
  warm: 'scheme.warm',
}

const DENSITY_PRESETS = [
  { key: 'style.densityCompact', hGap: 32, vGap: 6 },
  { key: 'style.densityComfortable', hGap: 48, vGap: 12 },
  { key: 'style.densitySpacious', hGap: 72, vGap: 20 },
] as const

const HEADING_PRESETS = [
  { key: 'style.sizePresetRefined', sizes: [120, 110, 105, 100, 100, 100] },
  { key: 'style.sizePresetStandard', sizes: [125, 115, 105, 100, 100, 100] },
  { key: 'style.sizePresetPresentation', sizes: [150, 130, 115, 105, 100, 100] },
] as const

const SVG_NS = 'http://www.w3.org/2000/svg'

function cloneStyle(style: MindmapStyle): MindmapStyle {
  return {
    ...style,
    headingSizes: [...style.headingSizes],
    ...(style.levelColors ? { levelColors: [...style.levelColors] } : {}),
  }
}

function createSvgNode(
  parent: HTMLElement | SVGElement,
  tag: string,
  attrs: Record<string, string | number>,
): SVGElement {
  const doc = parent.ownerDocument
  let el: SVGElement
  if (doc && typeof doc.createElementNS === 'function') {
    el = doc.createElementNS(SVG_NS, tag)
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
    parent.appendChild(el)
  } else {
    const strAttrs: Record<string, string> = {}
    for (const [k, v] of Object.entries(attrs)) strAttrs[k] = String(v)
    el = (parent as HTMLElement).createSvg(tag as keyof SVGElementTagNameMap, { attr: strAttrs })
  }
  return el
}

function drawDirectionSvg(host: HTMLElement, dir: LayoutDirection): void {
  const svg = createSvgNode(host, 'svg', { viewBox: '0 0 38 24', fill: 'none' })
  if (dir === 'right') {
    createSvgNode(svg, 'path', { d: 'M11 12h7M18 6v12M18 6h6M18 18h6', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', opacity: 0.65 })
    createSvgNode(svg, 'rect', { x: 2, y: 8.5, width: 9, height: 7, rx: 2, class: 'om-svg-accent' })
    createSvgNode(svg, 'rect', { x: 24, y: 3, width: 11, height: 6, rx: 1.5, fill: 'currentColor', opacity: 0.25 })
    createSvgNode(svg, 'rect', { x: 24, y: 15, width: 11, height: 6, rx: 1.5, fill: 'currentColor', opacity: 0.25 })
  } else if (dir === 'left') {
    createSvgNode(svg, 'path', { d: 'M27 12h-7M20 6v12M20 6h-6M20 18h-6', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', opacity: 0.65 })
    createSvgNode(svg, 'rect', { x: 27, y: 8.5, width: 9, height: 7, rx: 2, class: 'om-svg-accent' })
    createSvgNode(svg, 'rect', { x: 3, y: 3, width: 11, height: 6, rx: 1.5, fill: 'currentColor', opacity: 0.25 })
    createSvgNode(svg, 'rect', { x: 3, y: 15, width: 11, height: 6, rx: 1.5, fill: 'currentColor', opacity: 0.25 })
  } else {
    createSvgNode(svg, 'path', { d: 'M14 12H9M24 12h5', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', opacity: 0.65 })
    createSvgNode(svg, 'rect', { x: 14, y: 8.5, width: 10, height: 7, rx: 2, class: 'om-svg-accent' })
    createSvgNode(svg, 'rect', { x: 2, y: 8.5, width: 7, height: 7, rx: 1.5, fill: 'currentColor', opacity: 0.25 })
    createSvgNode(svg, 'rect', { x: 29, y: 8.5, width: 7, height: 7, rx: 1.5, fill: 'currentColor', opacity: 0.25 })
  }
}

function drawBranchSvg(host: HTMLElement, branch: BranchStyle): void {
  const svg = createSvgNode(host, 'svg', { viewBox: '0 0 38 24', fill: 'none' })
  if (branch === 'elbow') {
    createSvgNode(svg, 'path', { d: 'M6 12h8a3 3 0 0 1 3 3v1a3 3 0 0 0 3 3h12M14 12a3 3 0 0 0 3-3V8a3 3 0 0 1 3-3h12', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round' })
  } else if (branch === 'curve') {
    createSvgNode(svg, 'path', { d: 'M6 12C17 12 18 5 32 5M6 12C17 12 18 19 32 19', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round' })
  } else {
    createSvgNode(svg, 'path', { d: 'M6 12L32 5M6 12L32 19', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round' })
  }
  createSvgNode(svg, 'circle', { cx: 6, cy: 12, r: 2.3, class: 'om-svg-accent' })
  createSvgNode(svg, 'circle', { cx: 32, cy: 5, r: 1.8, fill: 'currentColor', opacity: 0.7 })
  createSvgNode(svg, 'circle', { cx: 32, cy: 19, r: 1.8, fill: 'currentColor', opacity: 0.7 })
}

/**
 * Frameless, non-blocking floating inspector (Instant-Apply Mode A):
 * opens with zero latency, previews continuously on slider drags, auto-commits,
 * keeps a session snapshot for one-click "Undo changes", and supports draggable height on narrow panes.
 */
export class StyleInspector extends Component {
  readonly el: HTMLElement
  private draft: MindmapStyle
  private scope: 'note' | 'global'
  private tab: 'appearance' | 'export' = 'appearance'
  private readonly initialGlobal: MindmapStyle
  private readonly initialHasOverride: boolean
  private readonly initialNote: MindmapStyle | null

  private readonly appearancePanel: HTMLElement
  private readonly exportPanel: HTMLElement
  private readonly appearanceFooter: HTMLElement
  private readonly controlsHost: HTMLElement
  private readonly undoBtn: HTMLButtonElement
  private inheritBtn: HTMLButtonElement | null = null
  private globalOverrideHint: HTMLElement | null = null
  private colorToggle?: { setValue(v: boolean): void }
  private exportBuilt = false
  private refreshExportUi?: () => void
  private unsubscribeStore: (() => void) | null = null
  private pendingPersist = false
  private saveTimer: number | undefined
  private closed = false

  constructor(private readonly opts: StyleInspectorOptions) {
    super()
    this.load()
    this.initialGlobal = cloneStyle(opts.store.defaults())
    this.initialHasOverride = opts.path !== null && opts.store.hasOverride(opts.path)
    this.initialNote = opts.path !== null ? cloneStyle(opts.store.styleFor(opts.path)) : null
    this.scope = opts.path === null ? 'global' : 'note'
    this.draft = cloneStyle(this.scope === 'global' ? this.initialGlobal : (this.initialNote ?? this.initialGlobal))

    this.el = opts.host.createDiv({ cls: 'om-inspector' })
    this.el.setAttribute('role', 'dialog')

    this.registerDomEvent(this.el, 'keydown', e => {
      e.stopPropagation()
      if (e.key === 'Escape') {
        e.preventDefault()
        this.close()
      }
    })

    // Narrow-viewport bottom sheet drag handle
    const grabber = this.el.createDiv({ cls: 'om-inspector-grabber' })
    this.register(bindBottomSheetGrabber({
      grabber,
      target: this.el,
      host: this.opts.host,
      cssVar: '--om-sheet-height',
      initialPct: 44,
      compactPct: 44,
      expandedPct: 72,
      toggleThresholdPct: 55,
      minPct: 16,
      maxPct: 80,
      closeBelowPct: 24,
      getBottomInset: this.opts.getBottomInset,
      allowDblClick: true,
      onClose: () => this.close(),
    }))

    // Header (Tab switch + close button)
    const header = this.el.createDiv({ cls: 'om-inspector-header' })
    let syncTabs: () => void = () => {
      this.appearancePanel.hidden = false
      this.exportPanel.hidden = true
      this.appearanceFooter.hidden = false
    }
    if (opts.exportImage) {
      const tabs = header.createDiv({ cls: 'om-segmented' })
      const styleTab = tabs.createEl('button', { text: t('style.appearance'), cls: 'om-seg-btn' })
      const exportTab = tabs.createEl('button', { text: t('style.export'), cls: 'om-seg-btn' })
      styleTab.type = 'button'
      exportTab.type = 'button'
      syncTabs = () => {
        if (this.tab === 'export') {
          this.flushPending()
          if (!this.exportBuilt) {
            this.buildExportPanel(this.exportPanel)
            this.exportBuilt = true
          } else {
            this.refreshExportUi?.()
          }
        }
        this.appearancePanel.hidden = this.tab !== 'appearance'
        this.exportPanel.hidden = this.tab !== 'export'
        this.appearanceFooter.hidden = this.tab !== 'appearance'
        styleTab.toggleClass('is-active', this.tab === 'appearance')
        exportTab.toggleClass('is-active', this.tab === 'export')
      }
      styleTab.onclick = () => { this.tab = 'appearance'; syncTabs() }
      exportTab.onclick = () => { this.tab = 'export'; syncTabs() }
    } else {
      header.createEl('strong', { text: t('style.appearance') })
    }

    const closeBtn = header.createEl('button', { cls: 'om-inspector-close' })
    closeBtn.type = 'button'
    closeBtn.setAttribute('aria-label', t('style.done'))
    setIcon(closeBtn, 'x')
    closeBtn.onclick = () => this.close()

    const body = this.el.createDiv({ cls: 'om-inspector-body' })
    this.appearancePanel = body.createDiv({ cls: 'om-inspector-panel' })
    this.exportPanel = body.createDiv({ cls: 'om-inspector-panel' })

    // Scope selector at top of Appearance
    const scopeRow = this.appearancePanel.createDiv({ cls: 'om-scope-bar' })
    if (opts.path !== null) {
      const scopeSeg = scopeRow.createDiv({ cls: 'om-segmented' })
      const noteBtn = scopeSeg.createEl('button', { text: t('style.scopeNote'), cls: 'om-seg-btn is-active' })
      const globalBtn = scopeSeg.createEl('button', { text: t('style.scopeGlobal'), cls: 'om-seg-btn' })
      noteBtn.type = 'button'
      globalBtn.type = 'button'
      const switchScope = (next: 'note' | 'global') => {
        if (this.scope === next) return
        this.flushPending()
        this.scope = next
        noteBtn.toggleClass('is-active', next === 'note')
        globalBtn.toggleClass('is-active', next === 'global')
        this.draft = cloneStyle(next === 'global' ? opts.store.defaults() : opts.store.styleFor(opts.path))
        this.renderAppearanceControls()
        this.syncScopeActions()
      }
      noteBtn.onclick = () => switchScope('note')
      globalBtn.onclick = () => switchScope('global')

      const inherit = scopeRow.createEl('button', { text: t('style.inheritGlobal'), cls: 'om-link-btn' })
      inherit.type = 'button'
      inherit.onclick = () => {
        if (this.opts.path === null) return
        this.clearTimer()
        this.pendingPersist = false
        this.opts.store.clearFile(this.opts.path)
        this.draft = cloneStyle(this.opts.store.defaults())
        this.markDirty()
        this.renderAppearanceControls()
        this.syncScopeActions()
      }
      this.inheritBtn = inherit
      this.globalOverrideHint = this.appearancePanel.createDiv({
        cls: 'om-scope-hint',
        text: t('style.globalOverrideHint'),
      })
      this.globalOverrideHint.hidden = true
    } else {
      scopeRow.createSpan({ cls: 'om-scope-label', text: t('style.scopeGlobal') })
    }

    this.controlsHost = this.appearancePanel.createDiv({ cls: 'om-inspector-sections' })
    this.renderAppearanceControls()

    // Fixed bottom footer (never scrolled out of sight)
    this.appearanceFooter = this.el.createDiv({ cls: 'om-inspector-footer' })
    const resetBtn = this.appearanceFooter.createEl('button', { text: t('style.restoreDefaults'), cls: 'om-btn-ghost' })
    resetBtn.type = 'button'
    resetBtn.onclick = () => {
      this.draft = cloneStyle(DEFAULT_STYLE)
      this.commit(true)
      this.renderAppearanceControls()
    }

    const rightActions = this.appearanceFooter.createDiv({ cls: 'om-inspector-actions' })
    this.undoBtn = rightActions.createEl('button', { text: t('style.undoChanges'), cls: 'om-btn-ghost' })
    this.undoBtn.type = 'button'
    this.undoBtn.disabled = true
    this.undoBtn.onclick = () => this.undoSessionChanges()

    const doneBtn = rightActions.createEl('button', { text: t('style.done'), cls: 'mod-cta' })
    doneBtn.type = 'button'
    doneBtn.onclick = () => this.close()

    this.syncScopeActions()
    syncTabs()
    this.unsubscribeStore = opts.store.subscribe(() => {
      if (!this.closed && this.tab === 'export') this.refreshExportUi?.()
    })
  }

  private syncScopeActions(): void {
    const hasOverride = this.opts.path !== null && this.opts.store.hasOverride(this.opts.path)
    if (this.inheritBtn) {
      this.inheritBtn.hidden = this.scope !== 'note' || !hasOverride
    }
    if (this.globalOverrideHint) {
      this.globalOverrideHint.hidden = this.scope !== 'global' || !hasOverride
    }
  }

  private markDirty(): void {
    this.undoBtn.disabled = false
  }

  private win(): Window {
    return this.el.ownerDocument?.defaultView ?? window
  }

  private clearTimer(): void {
    if (this.saveTimer !== undefined) {
      this.win().clearTimeout(this.saveTimer)
      this.saveTimer = undefined
    }
  }

  private persistDraft(): void {
    this.pendingPersist = false
    if (this.scope === 'global' || this.opts.path === null) {
      this.opts.store.applyGlobal(this.opts.path, this.draft)
    } else {
      this.opts.store.applyFile(this.opts.path, this.draft)
    }
    this.syncScopeActions()
  }

  private commit(immediate: boolean, patch?: Partial<MindmapStyle>): void {
    if (patch) Object.assign(this.draft, patch)
    this.markDirty()
    if (immediate) {
      this.clearTimer()
      this.persistDraft()
      return
    }
    this.pendingPersist = true
    this.opts.store.setPreview(this.opts.path, this.draft)
    this.clearTimer()
    this.saveTimer = this.win().setTimeout(() => {
      this.saveTimer = undefined
      if (!this.closed && this.pendingPersist) this.persistDraft()
    }, 180)
  }

  private flushPending(): void {
    this.clearTimer()
    if (this.pendingPersist) this.persistDraft()
  }

  private undoSessionChanges(): void {
    this.clearTimer()
    this.pendingPersist = false
    this.opts.store.clearPreview()
    const path = this.opts.path
    if (path !== null && this.initialHasOverride && this.initialNote) {
      this.opts.store.applyGlobal(null, this.initialGlobal)
      this.opts.store.applyFile(path, this.initialNote)
    } else {
      this.opts.store.applyGlobal(path, this.initialGlobal)
    }
    this.draft = cloneStyle(this.scope === 'global' || path === null ? this.initialGlobal : (this.initialNote ?? this.initialGlobal))
    this.undoBtn.disabled = true
    this.renderAppearanceControls()
    this.syncScopeActions()
  }

  /** Backward-compatible alias: instant-apply inspector flushes pending changes and closes cleanly. */
  cancel(): void {
    this.close()
  }

  override onunload(): void {
    if (this.closed) return
    this.closed = true
    this.unsubscribeStore?.()
    this.unsubscribeStore = null
    this.flushPending()
    this.opts.store.clearPreview()
    this.el.remove()
    this.opts.onClose?.()
  }

  close(_unused = false): void {
    this.unload()
  }

  private renderAppearanceControls(): void {
    const scrollTop = this.appearancePanel.scrollTop
    this.controlsHost.empty()

    // Section 1: Structure & Connectors
    const structSec = this.controlsHost.createDiv({ cls: 'om-insp-section' })
    structSec.createDiv({ cls: 'om-insp-heading', text: t('style.structure') })

    this.renderSvgGrid(structSec, t('tool.layout'), (['right', 'left', 'both'] as const).map(dir => ({
      label: t(DIRECTION_LABELS[dir]),
      draw: icon => drawDirectionSvg(icon, dir),
      active: this.draft.direction === dir,
      onSelect: () => this.commit(true, { direction: dir }),
    })))

    this.renderShapeGrid(structSec)

    this.renderSvgGrid(structSec, t('style.branch'), (['elbow', 'curve', 'straight'] as const).map(branch => ({
      label: t(BRANCH_LABELS[branch]),
      draw: icon => drawBranchSvg(icon, branch),
      active: this.draft.branch === branch,
      onSelect: () => this.commit(true, { branch }),
    })))

    // Section 2: Colors
    const colorSec = this.controlsHost.createDiv({ cls: 'om-insp-section' })
    colorSec.createDiv({ cls: 'om-insp-heading', text: t('style.colors') })

    const schemeBlock = colorSec.createDiv({ cls: 'om-insp-block' })
    schemeBlock.createDiv({ cls: 'om-insp-label', text: t('style.scheme') })
    const swatches = schemeBlock.createDiv({ cls: 'om-swatch-grid' })
    const schemeBtns: HTMLButtonElement[] = []
    for (const scheme of ['theme', 'blue', 'green', 'warm'] as const) {
      const btn = swatches.createEl('button', { cls: `om-swatch-card om-swatch-${scheme}` })
      btn.type = 'button'
      btn.setAttribute('aria-label', t(SCHEME_LABELS[scheme]))
      btn.toggleClass('is-active', this.draft.scheme === scheme)
      const preview = btn.createSpan({ cls: `om-swatch-preview om-swatch-${scheme}` })
      preview.createSpan({ cls: 'om-swatch-bar' })
      preview.createSpan({ cls: 'om-swatch-dot' })
      btn.createSpan({ cls: 'om-visual-text', text: t(SCHEME_LABELS[scheme]) })
      btn.onclick = () => {
        for (const b of schemeBtns) b.removeClass('is-active')
        btn.addClass('is-active')
        this.commit(true, { scheme })
      }
      schemeBtns.push(btn)
    }

    new Setting(colorSec)
      .setName(t('style.levelColors'))
      .setDesc(t('style.levelColorsDesc'))
      .addToggle(s => {
        this.colorToggle = s
        s.setValue(this.draft.colorByLevel).onChange(v => this.commit(true, { colorByLevel: v }))
      })

    this.lazyDetails(colorSec, t('style.customColors'), details => this.buildCustomColors(details))

    // Section 3: Typography & Density
    const typoSec = this.controlsHost.createDiv({ cls: 'om-insp-section' })
    typoSec.createDiv({ cls: 'om-insp-heading', text: t('style.typography') })

    const densityRow = typoSec.createDiv({ cls: 'om-insp-row' })
    densityRow.createSpan({ cls: 'om-insp-label', text: t('style.density') })
    const densitySeg = densityRow.createDiv({ cls: 'om-segmented om-segmented-compact' })
    const densityBtns: HTMLButtonElement[] = []
    let hSlider: { setValue(v: number): void } | undefined
    let vSlider: { setValue(v: number): void } | undefined
    let syncingSpacing = false
    const syncDensity = () => {
      densityBtns.forEach((btn, idx) => {
        const p = DENSITY_PRESETS[idx]!
        btn.toggleClass('is-active', this.draft.hGap === p.hGap && this.draft.vGap === p.vGap)
      })
    }
    for (const preset of DENSITY_PRESETS) {
      const btn = densitySeg.createEl('button', { text: t(preset.key), cls: 'om-seg-btn' })
      btn.type = 'button'
      btn.onclick = () => {
        this.commit(true, { hGap: preset.hGap, vGap: preset.vGap })
        syncingSpacing = true
        hSlider?.setValue(preset.hGap)
        vSlider?.setValue(preset.vGap)
        syncingSpacing = false
        syncDensity()
      }
      densityBtns.push(btn)
    }
    syncDensity()

    this.lazyDetails(typoSec, t('style.details'), details => {
      new Setting(details)
        .setName(t('style.hGap'))
        .addSlider(s => {
          hSlider = s
          s.setLimits(STYLE_LIMITS.hGap.min, STYLE_LIMITS.hGap.max, STYLE_LIMITS.hGap.step)
            .setValue(this.draft.hGap)
            .onChange(v => {
              if (syncingSpacing) return
              this.commit(false, { hGap: v })
              syncDensity()
            })
        })
      new Setting(details)
        .setName(t('style.vGap'))
        .addSlider(s => {
          vSlider = s
          s.setLimits(STYLE_LIMITS.vGap.min, STYLE_LIMITS.vGap.max, STYLE_LIMITS.vGap.step)
            .setValue(this.draft.vGap)
            .onChange(v => {
              if (syncingSpacing) return
              this.commit(false, { vGap: v })
              syncDensity()
            })
        })
    })

    let refreshHeadingSizes: (() => void) | undefined
    const fontRow = new Setting(typoSec).setName(t('style.fontScale'))
    const scaleReadout = fontRow.controlEl.createEl('output', {
      cls: 'om-size-value',
      text: `${Math.round(this.draft.fontScale * 100)}%`,
    })
    fontRow.addSlider(s => s
      .setLimits(STYLE_LIMITS.fontScale.min, STYLE_LIMITS.fontScale.max, STYLE_LIMITS.fontScale.step)
      .setValue(this.draft.fontScale)
      .onChange(v => {
        scaleReadout.textContent = `${Math.round(v * 100)}%`
        this.commit(false, { fontScale: v })
        refreshHeadingSizes?.()
      }))

    let headingGroup!: HTMLElement
    new Setting(typoSec)
      .setName(t('style.sizeByHeading'))
      .setDesc(t('style.sizeByHeadingDesc'))
      .addToggle(toggle => toggle.setValue(this.draft.sizeByHeading).onChange(value => {
        headingGroup.hidden = !value
        this.commit(true, { sizeByHeading: value })
      }))
    headingGroup = typoSec.createDiv({ cls: 'om-heading-size-group' })
    headingGroup.hidden = !this.draft.sizeByHeading
    refreshHeadingSizes = this.buildHeadingSizes(headingGroup)
    this.appearancePanel.scrollTop = scrollTop
  }

  private lazyDetails(host: HTMLElement, title: string, populate: (details: HTMLDetailsElement) => void): void {
    const details = host.createEl('details', { cls: 'om-insp-details' })
    details.createEl('summary', { text: title })
    let built = false
    details.addEventListener('toggle', () => {
      if (details.open && !built) {
        built = true
        populate(details)
      }
    })
  }

  private renderSvgGrid(
    host: HTMLElement,
    labelText: string,
    items: Array<{ label: string; draw: (icon: HTMLElement) => void; active: boolean; onSelect: () => void }>,
  ): void {
    const block = host.createDiv({ cls: 'om-insp-block' })
    block.createDiv({ cls: 'om-insp-label', text: labelText })
    const grid = block.createDiv({ cls: 'om-visual-grid' })
    const buttons: HTMLButtonElement[] = []
    for (const item of items) {
      const btn = grid.createEl('button', { cls: 'om-visual-card' })
      btn.type = 'button'
      btn.toggleClass('is-active', item.active)
      const icon = btn.createSpan({ cls: 'om-visual-icon' })
      item.draw(icon)
      btn.createSpan({ cls: 'om-visual-text', text: item.label })
      btn.onclick = () => {
        for (const b of buttons) b.removeClass('is-active')
        btn.addClass('is-active')
        item.onSelect()
      }
      buttons.push(btn)
    }
  }

  private renderShapeGrid(host: HTMLElement): void {
    const block = host.createDiv({ cls: 'om-insp-block' })
    block.createDiv({ cls: 'om-insp-label', text: t('style.shape') })
    const grid = block.createDiv({ cls: 'om-visual-grid om-visual-grid-4' })
    const buttons: HTMLButtonElement[] = []
    for (const shape of ['rounded', 'pill', 'underline', 'text'] as const) {
      const btn = grid.createEl('button', { cls: 'om-visual-card' })
      btn.type = 'button'
      btn.toggleClass('is-active', this.draft.shape === shape)
      btn.createSpan({ cls: `om-shape-preview om-shape-preview-${shape}` })
      btn.createSpan({ cls: 'om-visual-text', text: t(SHAPE_LABELS[shape]) })
      btn.onclick = () => {
        for (const b of buttons) b.removeClass('is-active')
        btn.addClass('is-active')
        this.commit(true, { shape })
      }
      buttons.push(btn)
    }
  }

  private resolveInheritedHex(cssVar: string): string | null {
    const win = this.win()
    if (typeof win.getComputedStyle !== 'function') return null
    const raw = win.getComputedStyle(this.opts.host).getPropertyValue(cssVar).trim()
    if (!raw) return null
    if (/^#[\da-f]{6}$/i.test(raw)) return raw
    if (/^#[\da-f]{3}$/i.test(raw)) {
      return '#' + raw.slice(1).split('').map(ch => ch + ch).join('')
    }
    const rgbTriplet = /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/.exec(raw)
    const rgbFn = /rgba?\(\s*(\d{1,3})[,\s]+(\d{1,3})[,\s]+(\d{1,3})/i.exec(raw)
    const m = rgbTriplet ?? rgbFn
    if (!m) return null
    const toHex = (v: string) => Math.max(0, Math.min(255, Number(v))).toString(16).padStart(2, '0')
    return `#${toHex(m[1]!)}${toHex(m[2]!)}${toHex(m[3]!)}`
  }

  private buildCustomColors(details: HTMLElement): void {
    const addColorRow = (
      labelText: string,
      initial: string,
      fallbackVar: string,
      onUpdate: (value: string | undefined) => void,
    ) => {
      const row = new Setting(details).setName(labelText)
      const hint = row.controlEl.createSpan({ cls: 'om-color-source', text: t('style.themeColor') })
      hint.hidden = !!initial

      let clearBtn!: HTMLButtonElement
      let inputEl: HTMLInputElement | null = null
      row.addColorPicker(picker => {
        inputEl = row.controlEl.querySelector('input[type=color]')
        inputEl?.toggleClass('om-color-inherited', !initial)
        if (initial) {
          picker.setValue(initial)
        } else {
          const inherited = this.resolveInheritedHex(fallbackVar)
          if (inherited) picker.setValue(inherited)
        }
        picker.onChange(next => {
          hint.hidden = true
          clearBtn.hidden = false
          inputEl?.removeClass('om-color-inherited')
          onUpdate(next)
        })
      })
      clearBtn = row.controlEl.createEl('button', { cls: 'om-color-clear' })
      clearBtn.type = 'button'
      clearBtn.setAttribute('aria-label', t('style.clearColor'))
      clearBtn.hidden = !initial
      setIcon(clearBtn, 'x')
      clearBtn.onclick = () => {
        hint.hidden = false
        clearBtn.hidden = true
        inputEl?.addClass('om-color-inherited')
        const inherited = this.resolveInheritedHex(fallbackVar)
        if (inputEl && inherited) inputEl.value = inherited
        onUpdate(undefined)
      }
    }

    addColorRow(t('style.background'), this.draft.background ?? '', '--background-primary', background => this.commit(background === undefined, { background }))
    addColorRow(t('style.edges'), this.draft.edgeColor ?? '', '--om-edge', edgeColor => this.commit(edgeColor === undefined, { edgeColor }))
    for (let i = 0; i < 6; i++) {
      addColorRow(t('style.level', i + 1), this.draft.levelColors?.[i] ?? '', `--om-level-${i + 1}`, value => {
        const levelColors = Array.from({ length: 6 }, (_, lvl) => this.draft.levelColors?.[lvl] ?? '')
        levelColors[i] = value ?? ''
        const hasAny = levelColors.some(Boolean)
        this.commit(value === undefined, { levelColors: hasAny ? levelColors : undefined, ...(value ? { colorByLevel: true } : {}) })
        if (value) this.colorToggle?.setValue(true)
      })
    }
  }

  private buildHeadingSizes(panel: HTMLElement): () => void {
    const presetRow = panel.createDiv({ cls: 'om-insp-row' })
    const presetSeg = presetRow.createDiv({ cls: 'om-segmented om-segmented-compact' })
    const presetBtns: HTMLButtonElement[] = []

    const refresh: Array<(base: ReturnType<typeof readFont>) => void> = []
    let syncing = false
    const sync = () => {
      syncing = true
      try {
        if (refresh.length > 0) {
          const base = readFont(this.el, this.draft.fontScale)
          refresh.forEach(update => update(base))
        }
        presetBtns.forEach((btn, idx) => {
          const p = HEADING_PRESETS[idx]!
          btn.toggleClass('is-active', p.sizes.every((val, i) => Math.abs((this.draft.headingSizes[i] ?? 100) - val) <= 2.5))
        })
      } finally {
        syncing = false
      }
    }

    for (const preset of HEADING_PRESETS) {
      const btn = presetSeg.createEl('button', { text: t(preset.key), cls: 'om-seg-btn' })
      btn.type = 'button'
      btn.onclick = () => {
        this.commit(true, { headingSizes: [...preset.sizes] })
        sync()
      }
      presetBtns.push(btn)
    }

    this.lazyDetails(panel, t('style.customizeHeadingSizes'), details => {
      DEFAULT_HEADING_SIZES.forEach((_, i) => {
        const row = new Setting(details).setName('H' + (i + 1))
        row.addSlider(slider => {
          slider.setLimits(75, 200, 5)
          const value = row.controlEl.createEl('output', { cls: 'om-size-value' })
          refresh.push(base => {
            const percent = Math.round((this.draft.headingSizes[i] ?? 100) / 5) * 5
            slider.setValue(percent)
            value.textContent = `${this.draft.headingSizes[i]}% · ${headingFont(base, this.draft.headingSizes[i]!).size}px`
            slider.sliderEl.setAttribute('aria-valuetext', value.textContent)
          })
          slider.onChange(percent => {
            if (syncing) return
            const headingSizes = [...this.draft.headingSizes]
            headingSizes[i] = percent
            this.commit(false, { headingSizes })
            sync()
          })
        })
      })

      new Setting(details).addButton(button => button
        .setButtonText(t('style.resetHeadingSizes'))
        .onClick(() => {
          this.commit(true, { headingSizes: [...DEFAULT_HEADING_SIZES] })
          sync()
        }))
      sync()
    })

    sync()
    return sync
  }

  private buildExportPanel(host: HTMLElement): void {
    const exportImage = this.opts.exportImage
    if (!exportImage) return

    const saved = this.opts.exportPrefs
    let format: ExportFormat = saved?.format ?? 'png'
    let background: ExportBackground = saved?.background ?? 'map'
    let page: ExportPage = saved?.page ?? 'fit'
    let scale = saved?.scale ?? 2
    let padding = saved?.padding ?? 24
    let expandAll = saved?.expandAll ?? false

    const emitPrefs = (): void => {
      this.opts.onExportPrefsChange?.({ format, background, page, scale, padding, expandAll })
    }

    const formatSeg = host.createDiv({ cls: 'om-segmented' })
    const formatBtns: HTMLButtonElement[] = []
    const dimensions = host.createDiv({ cls: 'om-export-estimate' })
    let qualitySetting!: Setting
    let pageSetting!: Setting
    let exportBtn!: HTMLButtonElement

    const syncUi = () => {
      const size = this.opts.exportSize?.(expandAll)
      const factor = format === 'svg' ? 1 : scale
      if (size && size.width > 0 && size.height > 0) {
        const w = (size.width + padding * 2) * factor
        const h = (size.height + padding * 2) * factor
        dimensions.setText(t('style.exportSize', w, h))
        dimensions.toggleClass('is-warning', format !== 'svg' && (w * h > 32_000_000 || Math.max(w, h) > 16384))
      } else {
        dimensions.setText('')
      }
      qualitySetting.settingEl.hidden = format === 'svg'
      pageSetting.settingEl.hidden = format !== 'pdf'
      exportBtn.setText(t('style.exportAs', format.toUpperCase()))
    }
    this.refreshExportUi = syncUi

    for (const fmt of ['png', 'svg', 'pdf'] as const) {
      const btn = formatSeg.createEl('button', { text: fmt.toUpperCase(), cls: 'om-seg-btn' })
      btn.type = 'button'
      btn.toggleClass('is-active', fmt === format)
      btn.onclick = () => {
        format = fmt
        formatBtns.forEach((b, i) => b.toggleClass('is-active', (['png', 'svg', 'pdf'] as const)[i] === format))
        emitPrefs()
        syncUi()
      }
      formatBtns.push(btn)
    }

    host.appendChild(dimensions)

    new Setting(host).setName(t('style.range')).addDropdown(dropdown => dropdown
      .addOption('visible', t('style.currentBranches'))
      .addOption('all', t('style.expandAll'))
      .setValue(expandAll ? 'all' : 'visible')
      .onChange(value => { expandAll = value === 'all'; emitPrefs(); syncUi() }))

    new Setting(host).setName(t('style.background')).addDropdown(dropdown => dropdown
      .addOption('map', t('style.mapBackground'))
      .addOption('white', t('style.white'))
      .addOption('transparent', t('style.transparent'))
      .setValue(background)
      .onChange(value => {
        if (value === 'map' || value === 'white' || value === 'transparent') {
          background = value
          emitPrefs()
        }
      }))

    qualitySetting = new Setting(host).setName(t('style.quality')).addDropdown(dropdown => dropdown
      .addOption('1', t('style.standard'))
      .addOption('2', t('style.high'))
      .setValue(String(scale))
      .onChange(value => { scale = Number(value); emitPrefs(); syncUi() }))

    new Setting(host).setName(t('style.padding')).addDropdown(dropdown => dropdown
      .addOption('12', t('style.compact'))
      .addOption('24', t('style.standard'))
      .addOption('48', t('style.spacious'))
      .setValue(String(padding))
      .onChange(value => { padding = Number(value); emitPrefs(); syncUi() }))

    pageSetting = new Setting(host).setName(t('style.pdfPage')).addDropdown(dropdown => dropdown
      .addOption('fit', t('style.fitPage'))
      .addOption('landscape', t('style.landscape'))
      .addOption('portrait', t('style.portrait'))
      .setValue(page)
      .onChange(value => {
        if (value === 'fit' || value === 'landscape' || value === 'portrait') {
          page = value
          emitPrefs()
        }
      }))

    const footer = host.createDiv({ cls: 'om-export-footer' })
    exportBtn = footer.createEl('button', { cls: 'mod-cta om-export-cta' })
    exportBtn.type = 'button'
    exportBtn.onclick = async () => {
      exportBtn.disabled = true
      try {
        await exportImage(format, background, scale, page, padding, expandAll)
      } finally {
        exportBtn.disabled = false
      }
    }

    syncUi()
  }
}
