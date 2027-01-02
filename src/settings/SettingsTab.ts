/**
 * Plugin settings and clean 5-section SettingsTab.
 * All preferences are stored in plugin data.json; notes are never modified.
 */

import { Notice, PluginSettingTab, Setting, type App, type Plugin, type TFile, type WorkspaceLeaf } from 'obsidian'
import { t, type MsgKey } from '../i18n'
import type { FileHistory } from '../doc/FileHistory'
import {
  DEFAULT_FLOATING_TOC,
  normalizeFloatingToc,
  type FloatingTocSettings,
} from '../toc/types'
import type { SearchState } from '../view/search'
import { normalizeOpenAsData, type NoteMode, type OpenAsData } from './OpenAsStore'
import {
  DEFAULT_WHEEL_BINDINGS,
  normalizeViewPreferences,
  normalizeWheelAction,
  normalizeWheelBindings,
  type ViewPreferenceData,
  type ViewPreferences,
  type WheelAction,
  type WheelBindings,
} from './ViewPreferences'
import { compactStyleData, defaultStyleData, normalizeStyleData, type StyleData, type StyleStore } from './StyleStore'

export { DEFAULT_WHEEL_BINDINGS, type WheelAction, type WheelBindings }

export type DefaultLockMode = 'off' | 'mobile' | 'always'
export type BodyDefaultMode = 'inline' | 'floating' | 'docked'

export const CARD_SIZE_LIMITS = {
  width: { min: 200, max: 560, step: 10 },
  maxHeight: { min: 100, max: 600, step: 10 },
} as const

export const CARD_SIZE_PRESETS = [
  { key: 'settings.cardPresetCompact', width: 240, maxHeight: 160 },
  { key: 'settings.cardPresetStandard', width: 300, maxHeight: 220 },
  { key: 'settings.cardPresetSpacious', width: 380, maxHeight: 320 },
] as const

export interface MindmapSettings {
  showDocRoot: boolean
  nodeBody: boolean
  bodyDefaultMode: BodyDefaultMode
  cardWidth: number
  cardMaxHeight: number
  clickToJump: boolean
  followCursor: boolean
  wheel: WheelBindings
  showZoomIndicator: boolean
  defaultLock: DefaultLockMode
  lockFile: boolean
  mapMode: 'follow' | 'fixed' | 'independent'
  gracefulAnimation: boolean
  strictLineBreak: boolean
  orderedListNodes: boolean
  deepListMarker: '-' | '1.'
  listNodes: boolean
  rememberOpenAs: boolean
  floatingToc: FloatingTocSettings
  styles: StyleData
  openAs: OpenAsData
  views: ViewPreferenceData
}

export const DEFAULT_SETTINGS: MindmapSettings = {
  showDocRoot: false,
  nodeBody: false,
  bodyDefaultMode: 'floating',
  cardWidth: 300,
  cardMaxHeight: 220,
  clickToJump: true,
  followCursor: true,
  wheel: { ...DEFAULT_WHEEL_BINDINGS },
  showZoomIndicator: true,
  defaultLock: 'mobile',
  lockFile: false,
  mapMode: 'fixed',
  gracefulAnimation: true,
  strictLineBreak: false,
  listNodes: false,
  orderedListNodes: false,
  deepListMarker: '-',
  rememberOpenAs: true,
  floatingToc: { ...DEFAULT_FLOATING_TOC },
  styles: defaultStyleData(),
  openAs: {},
  views: {},
}

function clampCardDim(raw: unknown, fallback: number, limits: { min: number; max: number }): number {
  return typeof raw === 'number' && Number.isFinite(raw)
    ? Math.min(limits.max, Math.max(limits.min, Math.round(raw)))
    : fallback
}

export function normalizeSettings(raw: unknown): MindmapSettings {
  const o = (raw ?? {}) as Record<string, unknown>
  const bool = (key: keyof MindmapSettings, fallback: boolean): boolean =>
    typeof o[key] === 'boolean' ? o[key] : fallback
  const defaultLock: DefaultLockMode =
    o['defaultLock'] === 'off' || o['defaultLock'] === 'mobile' || o['defaultLock'] === 'always'
      ? o['defaultLock']
      : DEFAULT_SETTINGS.defaultLock
  const bodyDefaultMode: BodyDefaultMode =
    o['bodyDefaultMode'] === 'inline' || o['bodyDefaultMode'] === 'floating' || o['bodyDefaultMode'] === 'docked'
      ? o['bodyDefaultMode']
      : DEFAULT_SETTINGS.bodyDefaultMode
  return {
    showDocRoot: bool('showDocRoot', DEFAULT_SETTINGS.showDocRoot),
    nodeBody: bool('nodeBody', DEFAULT_SETTINGS.nodeBody),
    bodyDefaultMode,
    cardWidth: clampCardDim(o['cardWidth'], DEFAULT_SETTINGS.cardWidth, CARD_SIZE_LIMITS.width),
    cardMaxHeight: clampCardDim(o['cardMaxHeight'], DEFAULT_SETTINGS.cardMaxHeight, CARD_SIZE_LIMITS.maxHeight),
    clickToJump: bool('clickToJump', DEFAULT_SETTINGS.clickToJump),
    followCursor: bool('followCursor', DEFAULT_SETTINGS.followCursor),
    wheel: normalizeWheelBindings(o['wheel']),
    showZoomIndicator: bool('showZoomIndicator', DEFAULT_SETTINGS.showZoomIndicator),
    defaultLock,
    mapMode: o['mapMode'] === 'follow' || o['mapMode'] === 'fixed' || o['mapMode'] === 'independent'
      ? o['mapMode'] : o['independentMaps'] === true ? 'independent' : 'fixed',
    lockFile: bool('lockFile', DEFAULT_SETTINGS.lockFile),
    gracefulAnimation: bool('gracefulAnimation', DEFAULT_SETTINGS.gracefulAnimation),
    strictLineBreak: bool('strictLineBreak', DEFAULT_SETTINGS.strictLineBreak),
    deepListMarker: o['deepListMarker'] === '1.' ? '1.' : '-',
    orderedListNodes: bool('orderedListNodes', DEFAULT_SETTINGS.orderedListNodes),
    listNodes: bool('listNodes', DEFAULT_SETTINGS.listNodes),
    rememberOpenAs: bool('rememberOpenAs', DEFAULT_SETTINGS.rememberOpenAs),
    floatingToc: normalizeFloatingToc(o['floatingToc']),
    styles: normalizeStyleData(o['styles']),
    openAs: normalizeOpenAsData(o['openAs']),
    views: normalizeViewPreferences(o['views']),
  }
}

/**
 * Produce a lean plain object for data.json:
 * - per-file styles stored as sparse diffs vs defaults
 * - default `locked: false` omitted from view entries
 * - local device viewports stripped when stored in LocalViewportStore
 */
export function compactSettingsForSave(
  settings: MindmapSettings,
  stripLocalViewports = false,
): Record<string, unknown> {
  const views: Record<string, Record<string, unknown>> = {}
  for (const [path, entry] of Object.entries(settings.views)) {
    if (!path || !entry) continue
    const next: Record<string, unknown> = {}
    if (entry.locked) next['locked'] = true
    if (entry.lockOverride !== undefined) next['lockOverride'] = entry.lockOverride
    if (entry.level !== undefined) next['level'] = entry.level
    if (!stripLocalViewports && entry.viewport) next['viewport'] = { ...entry.viewport }
    if (!stripLocalViewports && entry.sidebarViewport) next['sidebarViewport'] = { ...entry.sidebarViewport }
    if (Object.keys(next).length > 0) views[path] = next
  }
  return {
    ...settings,
    wheel: { ...settings.wheel },
    floatingToc: { ...settings.floatingToc },
    styles: compactStyleData(settings.styles),
    openAs: { ...settings.openAs },
    views,
  }
}

export interface MindmapHost {
  readonly fileHistory: FileHistory<TFile>
  readonly settings: MindmapSettings
  readonly styles: StyleStore
  readonly preferences: ViewPreferences
  saveSettings(): Promise<void>
  reloadMindmaps(): void
  refreshViewUi?(): void
  refreshMapMode?(): void
  refreshFloatingToc?(): void
  openAsNote(leaf: WorkspaceLeaf, file: TFile, mode?: NoteMode): Promise<void>
  openSearchResult(leaf: WorkspaceLeaf, file: TFile, state: SearchState, mode?: NoteMode): Promise<void>
}

export class MindmapSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    plugin: Plugin,
    private readonly host: MindmapHost,
  ) {
    super(app, plugin)
  }

  private readonly visibilitySyncs: Array<() => void> = []

  private syncVisibility(): void {
    for (const sync of this.visibilitySyncs) sync()
  }

  private groups(): SettingsGroup[] {
    const s = this.host.settings
    const structureItems: SettingsRow[] = [
      this.toggle('settings.showDocRoot', 'settings.showDocRootDesc', 'showDocRoot', () => this.host.reloadMindmaps()),
      this.toggle('settings.listNodes', 'settings.listNodesDesc', 'listNodes', () => {
        this.host.reloadMindmaps()
        this.syncVisibility()
      }),
      this.toggle('settings.orderedListNodes', 'settings.orderedListNodesDesc', 'orderedListNodes', () => {
        this.host.reloadMindmaps()
        this.syncVisibility()
      }),
      {
        name: t('settings.deepFormat'),
        desc: t('settings.deepFormatDesc'),
        sub: true,
        active: () => s.listNodes && s.orderedListNodes,
        render: row => {
          row.addDropdown(dropdown => dropdown
            .addOption('-', t('settings.unordered'))
            .addOption('1.', t('settings.ordered'))
            .setValue(s.deepListMarker)
            .onChange(async value => {
              s.deepListMarker = value === '1.' ? '1.' : '-'
              await this.host.saveSettings()
            }))
        },
      },
      this.toggle('settings.strictLineBreak', 'settings.strictLineBreakDesc', 'strictLineBreak', () => this.host.reloadMindmaps()),
    ]

    const bodyItems: SettingsRow[] = [
      this.toggle('settings.nodeBody', 'settings.nodeBodyDesc', 'nodeBody', () => {
        this.host.reloadMindmaps()
        this.host.refreshViewUi?.()
        this.syncVisibility()
      }),
      {
        name: t('settings.bodyDefaultMode'),
        desc: t('settings.bodyDefaultModeDesc'),
        sub: true,
        active: () => s.nodeBody,
        render: row => {
          this.addSegmented(
            row,
            [
              { value: 'inline', label: t('settings.bodyInline') },
              { value: 'floating', label: t('settings.bodyFloating') },
              { value: 'docked', label: t('settings.bodyDocked') },
            ] as const,
            () => s.bodyDefaultMode,
            async value => {
              s.bodyDefaultMode = value
              await this.host.saveSettings()
            },
          )
        },
      },
      {
        name: t('settings.cardSize'),
        desc: t('settings.cardSizeDesc'),
        sub: true,
        active: () => s.nodeBody,
        render: row => {
          row.settingEl.addClass('om-card-size-setting')
          const inline = row.controlEl.createDiv({ cls: 'om-card-size-inline' })
          const presetBar = inline.createDiv({ cls: 'om-segmented om-segmented-compact om-settings-seg' })
          const pill = inline.createDiv({ cls: 'om-card-dim-pill' })

          let widthInput!: HTMLInputElement
          let heightInput!: HTMLInputElement
          const presetBtns: HTMLButtonElement[] = []

          const syncPresets = (): void => {
            presetBtns.forEach((btn, idx) => {
              const p = CARD_SIZE_PRESETS[idx]!
              btn.toggleClass('is-active', s.cardWidth === p.width && s.cardMaxHeight === p.maxHeight)
            })
          }

          const applyDims = (w: number, h: number): void => {
            s.cardWidth = clampCardDim(w, s.cardWidth, CARD_SIZE_LIMITS.width)
            s.cardMaxHeight = clampCardDim(h, s.cardMaxHeight, CARD_SIZE_LIMITS.maxHeight)
            widthInput.value = String(s.cardWidth)
            heightInput.value = String(s.cardMaxHeight)
            syncPresets()
            this.host.refreshViewUi?.()
            void this.host.saveSettings()
          }

          for (const preset of CARD_SIZE_PRESETS) {
            const btn = presetBar.createEl('button', {
              cls: 'om-seg-btn',
              text: t(preset.key),
              attr: { type: 'button' },
            })
            btn.addEventListener('click', () => applyDims(preset.width, preset.maxHeight))
            presetBtns.push(btn)
          }

          const makeDimInput = (
            value: number,
            limits: { min: number; max: number; step: number },
            title: string,
            onCommit: (next: number) => void,
          ): HTMLInputElement => {
            const input = pill.createEl('input', {
              cls: 'om-card-dim-input',
              attr: {
                type: 'number',
                min: String(limits.min),
                max: String(limits.max),
                step: String(limits.step),
                placeholder: title,
              },
            })
            input.value = String(value)
            input.addEventListener('change', () => {
              const parsed = Number(input.value)
              if (Number.isFinite(parsed)) onCommit(parsed)
              else input.value = String(value)
            })
            return input
          }

          widthInput = makeDimInput(s.cardWidth, CARD_SIZE_LIMITS.width, t('settings.cardWidth'), w => applyDims(w, s.cardMaxHeight))
          pill.createSpan({ cls: 'om-card-dim-sep', text: '×' })
          heightInput = makeDimInput(s.cardMaxHeight, CARD_SIZE_LIMITS.maxHeight, t('settings.cardMaxHeight'), h => applyDims(s.cardWidth, h))
          pill.createSpan({ cls: 'om-card-dim-unit', text: 'px' })
          syncPresets()
        },
      },
    ]

    const tocItems: SettingsRow[] = [
      {
        name: t('settings.tocEnabled'),
        desc: t('settings.tocEnabledDesc'),
        render: row => {
          row.addToggle(control => control.setValue(s.floatingToc.enabled).onChange(async value => {
            s.floatingToc.enabled = value
            this.host.refreshFloatingToc?.()
            this.syncVisibility()
            await this.host.saveSettings()
          }))
        },
      },
      {
        name: t('settings.tocMinimal'),
        desc: t('settings.tocMinimalDesc'),
        sub: true,
        active: () => s.floatingToc.enabled,
        render: row => {
          row.addToggle(control => control.setValue(s.floatingToc.minimalMode).onChange(async value => {
            s.floatingToc.minimalMode = value
            this.host.refreshFloatingToc?.()
            await this.host.saveSettings()
          }))
        },
      },
    ]

    return [
      { type: 'group', heading: t('settings.structure'), items: structureItems },
      {
        type: 'group',
        heading: t('settings.openMode'),
        items: [
          {
            name: t('settings.mainArea'),
            desc: t('settings.mainAreaDesc'),
            render: row => {
              this.addSegmented(
                row,
                [
                  { value: 'follow', label: t('settings.followShort') },
                  { value: 'fixed', label: t('settings.fixedShort') },
                  { value: 'independent', label: t('settings.independentMapsShort') },
                ] as const,
                () => s.mapMode,
                async mode => {
                  s.mapMode = mode
                  this.host.refreshMapMode?.()
                  await this.host.saveSettings()
                },
              )
            },
          },
          {
            name: t('settings.lockFile'),
            desc: t('settings.lockFileDesc'),
            render: row => {
              this.addSegmented(
                row,
                [
                  { value: 'follow', label: t('settings.follow') },
                  { value: 'fixed', label: t('settings.fixed') },
                ] as const,
                () => (s.lockFile ? 'fixed' : 'follow'),
                async value => {
                  s.lockFile = value === 'fixed'
                  this.host.refreshMapMode?.()
                  await this.host.saveSettings()
                },
              )
            },
          },
          this.toggle('settings.rememberOpenAs', 'settings.rememberOpenAsDesc', 'rememberOpenAs'),
        ],
      },
      { type: 'group', heading: t('settings.bodyGroup'), items: bodyItems },
      { type: 'group', heading: t('settings.tocGroup'), items: tocItems },
      {
        type: 'group',
        heading: t('settings.interaction'),
        items: [
          this.toggle('settings.clickToJump', 'settings.clickToJumpDesc', 'clickToJump'),
          this.toggle('settings.followCursor', 'settings.followCursorDesc', 'followCursor'),
          {
            name: t('settings.wheel'),
            desc: t('settings.wheelDesc'),
            render: row => {
              row.settingEl.addClass('om-wheel-setting')
              const presetBar = row.controlEl.createDiv({ cls: 'om-segmented om-segmented-compact om-wheel-presets' })
              const grid = row.settingEl.createDiv({ cls: 'om-wheel-grid' })
              const slots: Array<{ key: keyof WheelBindings; label: MsgKey }> = [
                { key: 'plain', label: 'settings.wheelPlain' },
                { key: 'ctrl', label: 'settings.wheelCtrl' },
                { key: 'shift', label: 'settings.wheelShift' },
              ]
              const options: Array<{ value: WheelAction; label: MsgKey }> = [
                { value: 'pan-y', label: 'settings.wheelPanY' },
                { value: 'zoom', label: 'settings.wheelZoom' },
                { value: 'pan-x', label: 'settings.wheelPanX' },
              ]
              const wheelPresets: Array<{ label: MsgKey; bindings: WheelBindings }> = [
                { label: 'settings.wheelPresetScroll', bindings: { plain: 'pan-y', ctrl: 'zoom', shift: 'pan-x' } },
                { label: 'settings.wheelPresetZoom', bindings: { plain: 'zoom', ctrl: 'pan-y', shift: 'pan-x' } },
              ]
              const selects = new Map<keyof WheelBindings, HTMLSelectElement>()
              const presetBtns: HTMLButtonElement[] = []
              let resetBtn!: HTMLButtonElement

              const isSameBindings = (a: WheelBindings, b: WheelBindings): boolean =>
                a.plain === b.plain && a.ctrl === b.ctrl && a.shift === b.shift

              const syncState = (): void => {
                resetBtn.hidden = isSameBindings(s.wheel, DEFAULT_WHEEL_BINDINGS)
                presetBtns.forEach((btn, idx) => {
                  btn.toggleClass('is-active', isSameBindings(s.wheel, wheelPresets[idx]!.bindings))
                })
              }

              for (const preset of wheelPresets) {
                const btn = presetBar.createEl('button', {
                  cls: 'om-seg-btn',
                  text: t(preset.label),
                  attr: { type: 'button' },
                })
                btn.addEventListener('click', () => {
                  s.wheel = { ...preset.bindings }
                  for (const [k, sel] of selects) sel.value = s.wheel[k]
                  syncState()
                  this.host.refreshViewUi?.()
                  void this.host.saveSettings()
                })
                presetBtns.push(btn)
              }

              for (const slot of slots) {
                const wrap = grid.createDiv({ cls: 'om-wheel-slot' })
                wrap.createSpan({ cls: 'om-wheel-key', text: t(slot.label) })
                const select = wrap.createEl('select', {
                  cls: 'dropdown om-wheel-select',
                })
                for (const opt of options) {
                  select.createEl('option', { text: t(opt.label), attr: { value: opt.value } })
                }
                select.value = s.wheel[slot.key]
                select.addEventListener('change', () => {
                  const next = normalizeWheelAction(select.value, DEFAULT_WHEEL_BINDINGS[slot.key])
                  s.wheel = { ...s.wheel, [slot.key]: next }
                  syncState()
                  this.host.refreshViewUi?.()
                  void this.host.saveSettings()
                })
                selects.set(slot.key, select)
              }

              resetBtn = grid.createEl('button', {
                cls: 'om-wheel-reset',
                text: t('settings.wheelReset'),
                attr: { type: 'button' },
              })
              resetBtn.addEventListener('click', () => {
                s.wheel = { ...DEFAULT_WHEEL_BINDINGS }
                for (const [k, sel] of selects) sel.value = s.wheel[k]
                syncState()
                this.host.refreshViewUi?.()
                void this.host.saveSettings()
              })
              syncState()
            },
          },
          {
            name: t('settings.defaultLock'),
            desc: t('settings.defaultLockDesc'),
            render: row => {
              this.addSegmented(
                row,
                [
                  { value: 'off', label: t('settings.defaultLockOff') },
                  { value: 'mobile', label: t('settings.defaultLockMobile') },
                  { value: 'always', label: t('settings.defaultLockAlways') },
                ] as const,
                () => s.defaultLock,
                async value => {
                  s.defaultLock = value
                  this.host.refreshViewUi?.()
                  await this.host.saveSettings()
                },
              )
            },
          },
          this.toggle('settings.showZoomIndicator', 'settings.showZoomIndicatorDesc', 'showZoomIndicator', () => this.host.refreshViewUi?.()),
          this.toggle('settings.gracefulAnimation', 'settings.gracefulAnimationDesc', 'gracefulAnimation'),
          {
            name: t('settings.hotkeys'),
            desc: t('settings.hotkeysDesc'),
            render: row => {
              row.addButton(button => button
                .setButtonText(t('settings.configure'))
                .onClick(() => this.openHotkeys()))
            },
          },
          {
            name: t('settings.clearViewports'),
            desc: t('settings.clearViewportsDesc'),
            render: row => {
              row.addButton(button => button
                .setButtonText(t('settings.clearViewportsBtn'))
                .onClick(() => {
                  this.host.preferences?.clearAllViewports?.()
                  new Notice(t('notice.viewportsCleared'))
                }))
            },
          },
        ],
      },
    ]
  }

  private addSegmented<V extends string>(
    row: Setting,
    options: ReadonlyArray<{ value: V; label: string }>,
    current: () => V,
    onPick: (value: V) => Promise<void> | void,
  ): void {
    const seg = row.controlEl.createDiv({ cls: 'om-segmented om-segmented-compact om-settings-seg' })
    const btns: Array<{ value: V; el: HTMLButtonElement }> = []
    const sync = (): void => {
      const active = current()
      for (const b of btns) {
        const isActive = b.value === active
        b.el.toggleClass('is-active', isActive)
        b.el.setAttribute('aria-pressed', String(isActive))
      }
    }
    for (const opt of options) {
      const btn = seg.createEl('button', {
        cls: 'om-seg-btn',
        text: opt.label,
        attr: { type: 'button' },
      })
      btn.addEventListener('click', () => {
        if (current() === opt.value) return
        void onPick(opt.value)
        sync()
      })
      btns.push({ value: opt.value, el: btn })
    }
    sync()
  }

  override getSettingDefinitions() {
    return this.groups()
  }

  private openHotkeys(): void {
    type HotkeyPage = { searchComponent?: { inputEl: HTMLInputElement } }
    const settings = (this.app as App & { setting?: { openTabById?: (id: string) => HotkeyPage | undefined } }).setting
    const page = settings?.openTabById?.('hotkeys')
    const input = page?.searchComponent?.inputEl
    if (input) {
      input.value = 'Outline Mindmap'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.focus()
    } else {
      new Notice(t('notice.hotkeyHint'))
    }
  }

  override display(): void {
    this.containerEl.empty()
    this.visibilitySyncs.length = 0
    for (const group of this.groups()) {
      new Setting(this.containerEl).setName(group.heading).setHeading()
      for (const item of group.items) {
        const row = new Setting(this.containerEl).setName(item.name).setDesc(item.desc)
        if (item.sub) row.settingEl.addClass('om-sub-setting')
        item.render(row)
        const active = item.active
        if (active) {
          this.visibilitySyncs.push(() => { row.settingEl.hidden = !active() })
        }
      }
    }
    this.syncVisibility()
  }

  private toggle(name: MsgKey, desc: MsgKey, key: BooleanSettingKey, afterChange?: () => void): SettingsRow {
    return {
      name: t(name),
      desc: t(desc),
      render: row => {
        row.addToggle(control => control.setValue(this.host.settings[key]).onChange(async value => {
          this.host.settings[key] = value
          afterChange?.()
          await this.host.saveSettings()
        }))
      },
    }
  }
}

interface SettingsRow {
  name: string
  desc: string
  sub?: boolean
  active?: () => boolean
  render(row: Setting): void
}

interface SettingsGroup {
  type: 'group'
  heading: string
  items: SettingsRow[]
}

type BooleanSettingKey = {
  [K in keyof MindmapSettings]: MindmapSettings[K] extends boolean ? K : never
}[keyof MindmapSettings]
