import { vi } from 'vitest'
import { FakeElement } from './fake-dom'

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
  registerDomEvent(el: any, type: string, callback: any, capture?: boolean): void {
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
  app: any
  contentEl = new FakeElement()
  containerEl = new FakeElement()
  constructor(public leaf: any) { super(); this.app = leaf.app }
  getState(): Record<string, unknown> { return {} }
  async setState(_state: unknown, _result: unknown): Promise<void> {}
  onPaneMenu(): void {}
}
export class FileView extends ItemView {
  file: TFile | null = null
}
export class MarkdownView extends FileView {
  editor: unknown = null
  constructor(leaf: any = { app: {} }) { super(leaf) }
  getMode(): string { return 'source' }
  setEphemeralState(_state: unknown): void {}
  getEphemeralState(): Record<string, unknown> { return {} }
}
export class WorkspaceLeaf {
  view: any
  constructor(public app: any) {}
  setEphemeralState(state: unknown): void { this.view.setEphemeralState(state) }
}
export class Plugin extends Component {
  constructor(public app: any) { super() }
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
  constructor(public app?: any, public plugin?: any) {}
  display(): void {}
}
export class Modal {}
export class Setting {
  settingEl = new FakeElement('div')
  controlEl = this.settingEl.createDiv({ cls: 'setting-item-control' })
  constructor(containerEl?: FakeElement) { containerEl?.appendChild?.(this.settingEl) }
  setName(name = ''): this { this.settingEl.dataset['name'] = name; return this }
  setDesc(): this { return this }
  setHeading(): this { return this }
  setClass(cls: string): this { this.settingEl.addClass(cls); return this }
  addToggle(cb: (c: any) => void): this {
    let val = false
    const c = {
      setValue: (v: boolean) => { val = v; return c },
      onChange: (fn: (v: boolean) => void) => {
        ;(this.settingEl as any)._toggle = (v = !val) => { val = v; fn(v) }
        return c
      },
    }
    cb(c); return this
  }
  addSlider(cb: (c: any) => void): this {
    const c = { sliderEl: new FakeElement('input'), setLimits: () => c, setValue: () => c, onChange: () => c }
    cb(c); return this
  }
  addDropdown(cb: (c: any) => void): this {
    const c = { addOption: () => c, setValue: () => c, onChange: () => c }
    cb(c); return this
  }
  addButton(cb: (c: any) => void): this {
    const c = { setButtonText: () => c, onClick: () => c }
    cb(c); return this
  }
  addColorPicker(cb: (c: any) => void): this {
    const c = { setValue: () => c, onChange: () => c }
    cb(c); return this
  }
}
export class Menu {
  static last: Menu | null = null
  items: Array<{ title?: string; _click?: () => void; [k: string]: any }> = []
  private hideCbs: Array<() => void> = []
  constructor() { Menu.last = this }
  addItem(cb: (item: any) => void): this {
    const item: { title?: string; _click?: () => void; [k: string]: any } = {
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
