import { Platform, setIcon } from 'obsidian'
import { t, type MsgKey } from '../i18n'
import {
  FLOATING_TOC_LIMITS,
  FLOATING_TOC_STYLES,
  type FloatingTocDensity,
  type FloatingTocPosition,
  type FloatingTocSettings,
  type FloatingTocStyle,
  type FloatingTocTrigger,
} from './types'

const STYLE_LABELS: Record<FloatingTocStyle, MsgKey> = {
  clean: 'toc.styleClean',
  rail: 'toc.styleRail',
  editorial: 'toc.styleEditorial',
  prism: 'toc.stylePrism',
}

export interface PresetGridHandle {
  sync(style: FloatingTocStyle): void
}

/**
 * Renders the 2x2 grid of 4 visually distinct style preset cards.
 */
export function renderTocPresetGrid(
  host: HTMLElement,
  active: FloatingTocStyle,
  onSelect: (style: FloatingTocStyle) => void,
): PresetGridHandle {
  const grid = host.createDiv({ cls: 'om-toc-preset-grid' })
  const cards = new Map<FloatingTocStyle, HTMLButtonElement>()

  for (const style of FLOATING_TOC_STYLES) {
    const card = grid.createEl('button', {
      cls: 'om-toc-preset-card',
      attr: { type: 'button', 'data-preset': style },
    })
    const thumb = card.createDiv({ cls: 'om-toc-preset-thumb' })
    const list = thumb.createDiv({ cls: 'om-toc-p-list' })
    list.createSpan({ cls: 'om-toc-p-line is-l1' })
    list.createSpan({ cls: 'om-toc-p-line is-l2 is-active' })
    list.createSpan({ cls: 'om-toc-p-line is-l3' })

    const rail = thumb.createDiv({ cls: 'om-toc-p-rail' })
    rail.createSpan({ cls: 'om-toc-p-mark is-m1' })
    rail.createSpan({ cls: 'om-toc-p-mark is-m2 is-active' })
    rail.createSpan({ cls: 'om-toc-p-mark is-m3' })

    card.createSpan({ cls: 'om-toc-preset-name', text: t(STYLE_LABELS[style]) })
    card.addEventListener('click', () => onSelect(style))
    cards.set(style, card)
  }

  const sync = (current: FloatingTocStyle): void => {
    for (const [style, card] of cards) {
      const selected = style === current
      card.toggleClass('is-active', selected)
      card.setAttribute('aria-pressed', String(selected))
    }
  }
  sync(active)
  return { sync }
}

export interface TocStylePopoverHooks {
  settings: () => FloatingTocSettings
  onChange: (patch: Partial<FloatingTocSettings>, persistNow: boolean) => void
  onReset: () => void
  onClose: () => void
}

/**
 * Live non-blocking customizer attached to the Floating TOC panel.
 * Deliberately avoids aria-label/title on containers and inputs so Obsidian
 * never spawns distracting hover tooltips.
 */
export class TocStylePopover {
  readonly el: HTMLElement
  private readonly presetGrid: PresetGridHandle
  private readonly posBtns = new Map<FloatingTocPosition, HTMLButtonElement>()
  private readonly triggerBtns = new Map<FloatingTocTrigger, HTMLButtonElement>()
  private readonly depthBtns = new Map<number, HTMLButtonElement>()
  private readonly densityBtns = new Map<FloatingTocDensity, HTMLButtonElement>()
  private readonly minHeadingBtns = new Map<number, HTMLButtonElement>()
  private readonly widthInput: HTMLInputElement
  private readonly widthValue: HTMLElement
  private readonly pillBtns: {
    showDepthSlider: HTMLButtonElement
    wrapText: HTMLButtonElement
    showProgress: HTMLButtonElement
    showHeadingBadge: HTMLButtonElement
    showOnMobile: HTMLButtonElement
  }

  constructor(host: HTMLElement, private readonly hooks: TocStylePopoverHooks) {
    const initial = hooks.settings()
    this.el = host.createDiv({ cls: 'om-toc-popover' })
    this.el.setAttribute('role', 'dialog')

    this.el.addEventListener('keydown', e => {
      e.stopPropagation()
      if (e.key === 'Escape') {
        e.preventDefault()
        this.hooks.onClose()
      }
    })
    this.el.addEventListener('pointerdown', e => e.stopPropagation())

    const header = this.el.createDiv({ cls: 'om-toc-pop-header' })
    header.createSpan({ cls: 'om-toc-pop-title', text: t('toc.appearance') })
    const resetBtn = header.createEl('button', {
      cls: 'om-toc-pop-reset',
      text: t('toc.resetStyle'),
      attr: { type: 'button' },
    })
    resetBtn.addEventListener('click', () => {
      this.hooks.onReset()
      this.sync()
    })

    const closeBtn = header.createEl('button', {
      cls: 'om-toc-pop-close',
      attr: { type: 'button' },
    })
    setIcon(closeBtn, 'x')
    closeBtn.addEventListener('click', () => this.hooks.onClose())

    const body = this.el.createDiv({ cls: 'om-toc-pop-body' })

    this.presetGrid = renderTocPresetGrid(body, initial.style, style => {
      this.hooks.onChange({ style }, true)
      this.sync()
    })

    this.addSegmented(
      body,
      t('toc.pos'),
      [
        ['left', t('toc.posLeft')],
        ['right', t('toc.posRight')],
      ] as const,
      this.posBtns,
      position => this.hooks.onChange({ position }, true),
    )

    const triggerOptions: Array<readonly [FloatingTocTrigger, string]> = Platform.isMobile
      ? [
          ['click', t('toc.triggerClick')],
          ['pinned', t('toc.triggerPinned')],
        ]
      : [
          ['hover', t('toc.triggerHover')],
          ['click', t('toc.triggerClick')],
          ['pinned', t('toc.triggerPinned')],
        ]
    this.addSegmented(
      body,
      t('toc.trigger'),
      triggerOptions,
      this.triggerBtns,
      trigger => this.hooks.onChange({ trigger }, true),
    )

    this.addSegmented(
      body,
      t('toc.maxDepth'),
      [2, 3, 4, 5, 6].map(d => [d, `H${d}`] as const),
      this.depthBtns,
      maxDepth => this.hooks.onChange({ maxDepth }, true),
    )

    const gridTwo = body.createDiv({ cls: 'om-toc-pop-grid2' })
    this.addSegmented(
      gridTwo,
      t('toc.density'),
      [
        ['compact', t('toc.densityCompact')],
        ['comfortable', t('toc.densityComfortable')],
      ] as const,
      this.densityBtns,
      density => this.hooks.onChange({ density }, true),
    )

    this.addSegmented(
      gridTwo,
      t('toc.minHeadings'),
      [1, 2, 3, 5].map(n => [n, String(n)] as const),
      this.minHeadingBtns,
      minHeadings => this.hooks.onChange({ minHeadings }, true),
    )

    // Width slider
    const widthBlock = body.createDiv({ cls: 'om-toc-pop-block' })
    const widthTop = widthBlock.createDiv({ cls: 'om-toc-pop-row' })
    widthTop.createSpan({ cls: 'om-toc-pop-label', text: t('toc.width') })
    this.widthValue = widthTop.createSpan({ cls: 'om-toc-pop-val' })
    this.widthInput = widthBlock.createEl('input', {
      cls: 'om-toc-pop-slider',
      attr: {
        type: 'range',
        min: String(FLOATING_TOC_LIMITS.width.min),
        max: String(FLOATING_TOC_LIMITS.width.max),
        step: String(FLOATING_TOC_LIMITS.width.step),
      },
    })
    this.widthInput.addEventListener('input', () => {
      const width = Number(this.widthInput.value)
      this.widthValue.setText(`${width}px`)
      this.hooks.onChange({ width }, false)
    })
    this.widthInput.addEventListener('change', () => {
      const width = Number(this.widthInput.value)
      this.hooks.onChange({ width }, true)
    })

    // Feature pills
    const pillsRow = body.createDiv({ cls: 'om-toc-pop-pills' })
    this.pillBtns = {
      showDepthSlider: this.makePill(pillsRow, t('toc.depthSlider'), () => {
        this.hooks.onChange({ showDepthSlider: !this.hooks.settings().showDepthSlider }, true)
        this.sync()
      }),
      wrapText: this.makePill(pillsRow, t('toc.wrapText'), () => {
        this.hooks.onChange({ wrapText: !this.hooks.settings().wrapText }, true)
        this.sync()
      }),
      showProgress: this.makePill(pillsRow, t('toc.showProgress'), () => {
        this.hooks.onChange({ showProgress: !this.hooks.settings().showProgress }, true)
        this.sync()
      }),
      showHeadingBadge: this.makePill(pillsRow, t('toc.showBadge'), () => {
        this.hooks.onChange({ showHeadingBadge: !this.hooks.settings().showHeadingBadge }, true)
        this.sync()
      }),
      showOnMobile: this.makePill(pillsRow, t('toc.showOnMobile'), () => {
        this.hooks.onChange({ showOnMobile: !this.hooks.settings().showOnMobile }, true)
        this.sync()
      }),
    }

    this.sync()
  }

  sync(): void {
    const s = this.hooks.settings()
    this.presetGrid.sync(s.style)
    for (const [k, btn] of this.posBtns) btn.toggleClass('is-active', k === s.position)
    for (const [k, btn] of this.triggerBtns) btn.toggleClass('is-active', k === s.trigger)
    for (const [k, btn] of this.depthBtns) btn.toggleClass('is-active', k === s.maxDepth)
    for (const [k, btn] of this.densityBtns) btn.toggleClass('is-active', k === s.density)
    for (const [k, btn] of this.minHeadingBtns) btn.toggleClass('is-active', k === s.minHeadings)
    this.widthInput.value = String(s.width)
    this.widthValue.setText(`${s.width}px`)
    this.syncPill(this.pillBtns.showDepthSlider, s.showDepthSlider)
    this.syncPill(this.pillBtns.wrapText, s.wrapText)
    this.syncPill(this.pillBtns.showProgress, s.showProgress)
    this.syncPill(this.pillBtns.showHeadingBadge, s.showHeadingBadge)
    this.syncPill(this.pillBtns.showOnMobile, s.showOnMobile)
  }

  destroy(): void {
    this.el.remove()
  }

  private syncPill(btn: HTMLButtonElement, active: boolean): void {
    btn.toggleClass('is-active', active)
    btn.setAttribute('aria-pressed', String(active))
  }

  private addSegmented<K extends string | number>(
    parent: HTMLElement,
    label: string,
    options: ReadonlyArray<readonly [K, string]>,
    store: Map<K, HTMLButtonElement>,
    onPick: (value: K) => void,
  ): void {
    const block = parent.createDiv({ cls: 'om-toc-pop-block' })
    block.createDiv({ cls: 'om-toc-pop-label', text: label })
    const seg = block.createDiv({ cls: 'om-segmented om-segmented-compact' })
    for (const [value, text] of options) {
      const btn = seg.createEl('button', {
        cls: 'om-seg-btn',
        text,
        attr: { type: 'button' },
      })
      btn.addEventListener('click', () => {
        onPick(value)
        this.sync()
      })
      store.set(value, btn)
    }
  }

  private makePill(parent: HTMLElement, label: string, onClick: () => void): HTMLButtonElement {
    const btn = parent.createEl('button', {
      cls: 'om-toc-pop-pill',
      text: label,
      attr: { type: 'button' },
    })
    btn.addEventListener('click', onClick)
    return btn
  }
}
