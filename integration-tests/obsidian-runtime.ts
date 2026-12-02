import { vi } from 'vitest'
import { FakeElement, type FakeEventHandler } from './fake-dom'

export interface EventTargetLike {
  addEventListener(type: string, callback: FakeEventHandler, capture?: boolean): void
  removeEventListener(type: string, callback: FakeEventHandler, capture?: boolean): void
}

export interface MockLeaf {
  app?: unknown
}

export interface MockView {
  setEphemeralState(state: unknown): void
}

export type SettingElement = FakeElement & { _toggle?: (v?: boolean) => void }

export interface MockToggle {
  setValue(v: boolean): MockToggle
  onChange(fn: (v: boolean) => void): MockToggle
}

export interface MockSlider {
  sliderEl: FakeElement
  setLimits(): MockSlider
  setValue(): MockSlider
  onChange(): MockSlider
}

export interface MockDropdown {
  addOption(): MockDropdown
  setValue(): MockDropdown
  onChange(): MockDropdown
}

export interface MockButton {
  setButtonText(): MockButton
  onClick(): MockButton
}

export interface MockColorPicker {
  setValue(): MockColorPicker
  onChange(): MockColorPicker
}

export interface MockMenuItem {
  title?: string
  _click?: () => void
  setTitle(title: string): MockMenuItem
  setIcon(): MockMenuItem
  setDisabled(): MockMenuItem
  setChecked(): MockMenuItem
  onClick(fn: () => void): MockMenuItem
  setSubmenu(): Menu
}

export const renderMath = vi.fn((source: string, display: boolean): HTMLElement => {
  if (source === String.raw`\bad`) throw new Error('invalid formula')
  const el = new FakeElement(display ? 'div' : 'span')
  el.appendText(`⟦${source}⟧`)
  return el as unknown as HTMLElement
})

export const finishRenderMath = vi.fn(async (): Promise<void> => {})

export class TFile {
  constructor(public path = 'test.md') {}
  get extension(): string { return this.path.split('.').at(-1) ?? '' }
  get basename(): string { return this.path.split('/').at(-1)!.replace(/\.[^.]+$/, '') }
}
export class Component {
  cleanups: (() => void)[] = []
  children: Component[] = []
  register(fn: () => void): void { this.cleanups.push(fn) }
  addChild<T extends Component>(child: T): T { this.children.push(child); return child }
  removeChild(child: Component): void {
    const idx = this.children.indexOf(child)
    if (idx >= 0) this.children.splice(idx, 1)
    child.unload()
  }
  load(): void {}
  onunload(): void {}
  registerDomEvent(el: EventTargetLike, type: string, callback: FakeEventHandler, capture?: boolean): void {
    el.addEventListener(type, callback, capture)
    this.register(() => el.removeEventListener(type, callback, capture))
  }
  registerEvent(_event: unknown): void {}
  unload(): void {
    for (const fn of [...this.cleanups].reverse()) fn()
    this.cleanups.length = 0
    for (const child of [...this.children]) child.unload()
    this.children.length = 0
    this.onunload()
  }
}
export class ItemView extends Component {
  app: unknown
  contentEl = new FakeElement()
  containerEl = new FakeElement()
  constructor(public leaf: MockLeaf) { super(); this.app = leaf.app }
  getState(): Record<string, unknown> { return {} }
  async setState(_state: unknown, _result: unknown): Promise<void> {}
  onPaneMenu(): void {}
}
export class FileView extends ItemView {
  file: TFile | null = null
}
export class MarkdownView extends FileView {
  editor: unknown = null
  constructor(leaf: MockLeaf = { app: {} }) { super(leaf) }
  getMode(): string { return 'source' }
  setEphemeralState(_state: unknown): void {}
  getEphemeralState(): Record<string, unknown> { return {} }
}
export class WorkspaceLeaf {
  view: MockView | undefined = undefined
  constructor(public app: unknown) {}
  setEphemeralState(state: unknown): void { this.view?.setEphemeralState(state) }
}
export class Plugin extends Component {
  constructor(public app: unknown) { super() }
  async loadData(): Promise<null> { return null }
  async saveData(_data: unknown): Promise<void> {}
  registerView(_type: string, _create: unknown): void {}
  registerEditorExtension(_extension: unknown): void {}
  registerMarkdownPostProcessor(_fn: unknown): void {}
  addSettingTab(_tab: unknown): void {}
  addRibbonIcon(..._args: unknown[]): void {}
  addCommand(_command: unknown): void {}
}
export class PluginSettingTab {
  containerEl = new FakeElement('div')
  constructor(public app?: unknown, public plugin?: unknown) {}
  display(): void {}
}
export class Modal {}
export class Setting {
  settingEl: SettingElement = new FakeElement('div')
  controlEl = this.settingEl.createDiv({ cls: 'setting-item-control' })
  constructor(containerEl?: FakeElement) { containerEl?.appendChild?.(this.settingEl) }
  setName(name = ''): this { this.settingEl.dataset['name'] = name; return this }
  setDesc(): this { return this }
  setHeading(): this { return this }
  setClass(cls: string): this { this.settingEl.addClass(cls); return this }
  addToggle(cb: (c: MockToggle) => void): this {
    let val = false
    const c: MockToggle = {
      setValue: (v: boolean) => { val = v; return c },
      onChange: (fn: (v: boolean) => void) => {
        this.settingEl._toggle = (v = !val) => { val = v; fn(v) }
        return c
      },
    }
    cb(c); return this
  }
  addSlider(cb: (c: MockSlider) => void): this {
    const c: MockSlider = { sliderEl: new FakeElement('input'), setLimits: () => c, setValue: () => c, onChange: () => c }
    cb(c); return this
  }
  addDropdown(cb: (c: MockDropdown) => void): this {
    const c: MockDropdown = { addOption: () => c, setValue: () => c, onChange: () => c }
    cb(c); return this
  }
  addButton(cb: (c: MockButton) => void): this {
    const c: MockButton = { setButtonText: () => c, onClick: () => c }
    cb(c); return this
  }
  addColorPicker(cb: (c: MockColorPicker) => void): this {
    const c: MockColorPicker = { setValue: () => c, onChange: () => c }
    cb(c); return this
  }
}
export class Menu {
  static last: Menu | null = null
  items: MockMenuItem[] = []
  private hideCbs: Array<() => void> = []
  constructor() { Menu.last = this }
  addItem(cb: (item: MockMenuItem) => void): this {
    const item: MockMenuItem = {
      setTitle: (title: string) => { item.title = title; return item },
      setIcon: () => item,
      setDisabled: () => item,
      setChecked: () => item,
      onClick: (fn: () => void) => { item._click = fn; return item },
      setSubmenu: () => new Menu(),
    }
    cb(item)
    this.items.push(item)
    return this
  }
  addSeparator(): this { return this }
  onHide(cb: () => void): this { this.hideCbs.push(cb); return this }
  hide(): void { for (const cb of [...this.hideCbs]) cb() }
  showAtPosition(): this { return this }
  showAtMouseEvent(): this { return this }
}
export class Notice { constructor(public message: string) {} }
export const MarkdownRenderer = { render: async () => {} }
export const Platform = { isMobile: false }
export const moment = { locale: () => 'zh' }
export const loadMathJax = async (): Promise<void> => {}
export const setIcon = (): void => {}

export const requireApiVersion = vi.fn((_version: string) => true)
