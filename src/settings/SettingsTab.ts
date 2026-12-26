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
import { defaultStyleData, normalizeStyleData, type StyleData, type StyleStore } from './StyleStore'

export { DEFAULT_WHEEL_BINDINGS, type WheelAction, type WheelBindings }

export type DefaultLockMode = 'off' | 'mobile' | 'always'

export interface MindmapSettings {
  showDocRoot: boolean
  nodeBody: boolean
  bodyDefaultMode: 'floating' | 'docked'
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

export function normalizeSettings(raw: unknown): MindmapSettings {
  const o = (raw ?? {}) as Record<string, unknown>
  const bool = (key: keyof MindmapSettings, fallback: boolean): boolean =>
    typeof o[key] === 'boolean' ? o[key] : fallback
  const defaultLock: DefaultLockMode =
    o['defaultLock'] === 'off' || o['defaultLock'] === 'mobile' || o['defaultLock'] === 'always'
      ? o['defaultLock']
      : DEFAULT_SETTINGS.defaultLock
  return {
    showDocRoot: bool('showDocRoot', DEFAULT_SETTINGS.showDocRoot),
    nodeBody: bool('nodeBody', DEFAULT_SETTINGS.nodeBody),
    bodyDefaultMode: o['bodyDefaultMode'] === 'docked' ? 'docked' : 'floating',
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
        this.syncVisibility()
      }),
      {
        name: t('settings.bodyDefaultMode'),
        desc: t('settings.bodyDefaultModeDesc'),
        sub: true,
        active: () => s.nodeBody,
        render: row => {
          row.addDropdown(dropdown => dropdown
            .addOption('floating', t('settings.bodyFloating'))
            .addOption('docked', t('settings.bodyDocked'))
            .setValue(s.bodyDefaultMode)
            .onChange(async value => {
              s.bodyDefaultMode = value === 'docked' ? 'docked' : 'floating'
              await this.host.saveSettings()
            }))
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
              row.addDropdown(dropdown => dropdown
                .addOption('follow', t('settings.follow'))
                .addOption('fixed', t('settings.fixed'))
                .addOption('independent', t('settings.independentMaps'))
                .setValue(s.mapMode)
                .onChange(async mode => {
                  if (mode !== 'follow' && mode !== 'fixed' && mode !== 'independent') return
                  s.mapMode = mode
                  this.host.refreshMapMode?.()
                  await this.host.saveSettings()
                }))
            },
          },
          {
            name: t('settings.lockFile'),
            desc: t('settings.lockFileDesc'),
            render: row => {
              row.addDropdown(dropdown => dropdown
                .addOption('follow', t('settings.follow'))
                .addOption('fixed', t('settings.fixed'))
                .setValue(s.lockFile ? 'fixed' : 'follow')
                .onChange(async value => {
                  s.lockFile = value === 'fixed'
                  this.host.refreshMapMode?.()
                  await this.host.saveSettings()
                }))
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
              const grid = row.controlEl.createDiv({ cls: 'om-wheel-grid' })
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
              const selects = new Map<keyof WheelBindings, HTMLSelectElement>()
              let resetBtn!: HTMLButtonElement

              const isDefault = (): boolean =>
                s.wheel.plain === DEFAULT_WHEEL_BINDINGS.plain &&
                s.wheel.ctrl === DEFAULT_WHEEL_BINDINGS.ctrl &&
                s.wheel.shift === DEFAULT_WHEEL_BINDINGS.shift

              const syncReset = (): void => {
                resetBtn.hidden = isDefault()
              }

              for (const slot of slots) {
                const wrap = grid.createDiv({ cls: 'om-wheel-slot' })
                wrap.createSpan({ cls: 'om-wheel-key', text: t(slot.label) })
                const select = wrap.createEl('select', {
                  cls: 'dropdown om-wheel-select',
                  attr: { 'aria-label': t(slot.label) },
                })
                for (const opt of options) {
                  select.createEl('option', { text: t(opt.label), attr: { value: opt.value } })
                }
                select.value = s.wheel[slot.key]
                select.addEventListener('change', () => {
                  const next = normalizeWheelAction(select.value, DEFAULT_WHEEL_BINDINGS[slot.key])
                  s.wheel = { ...s.wheel, [slot.key]: next }
                  syncReset()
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
                syncReset()
                this.host.refreshViewUi?.()
                void this.host.saveSettings()
              })
              syncReset()
            },
          },
          {
            name: t('settings.defaultLock'),
            desc: t('settings.defaultLockDesc'),
            render: row => {
              row.addDropdown(dropdown => dropdown
                .addOption('off', t('settings.defaultLockOff'))
                .addOption('mobile', t('settings.defaultLockMobile'))
                .addOption('always', t('settings.defaultLockAlways'))
                .setValue(s.defaultLock)
                .onChange(async value => {
                  if (value !== 'off' && value !== 'mobile' && value !== 'always') return
                  s.defaultLock = value
                  this.host.refreshViewUi?.()
                  await this.host.saveSettings()
                }))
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
        ],
      },
    ]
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
          this.visibilitySyncs.push(() => { row.settingEl.toggleClass('is-dimmed', !active()) })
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
