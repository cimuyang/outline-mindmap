export class FakeClassList {
  readonly values = new Set<string>()

  add(...classes: string[]): void {
    for (const cls of classes) if (cls) this.values.add(cls)
  }

  remove(...classes: string[]): void {
    for (const cls of classes) this.values.delete(cls)
  }

  toggle(cls: string, force?: boolean): boolean {
    const on = force ?? !this.values.has(cls)
    if (on) this.values.add(cls)
    else this.values.delete(cls)
    return on
  }

  contains(cls: string): boolean {
    return this.values.has(cls)
  }
}

export interface FakeDocument {
  defaultView: unknown
  createDocumentFragment?: () => FakeElement
}

export interface FakeEvent {
  type: string
  target: FakeElement
  defaultPrevented: boolean
  preventDefault(): void
  stopPropagation(): void
  stopImmediatePropagation(): void
  [key: string]: unknown
}

export type FakeEventHandler = { handle(event: FakeEvent): void }['handle']

const FALLBACK_VIEW = {
  devicePixelRatio: 1,
  setTimeout: () => 0,
  clearTimeout: () => {},
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
}

export class FakeElement {
  get ownerDocument(): FakeDocument {
    return {
      defaultView: typeof window !== 'undefined' ? window : FALLBACK_VIEW,
      createDocumentFragment: () => new FakeElement('#fragment', true),
    }
  }
  set ownerDocument(value: FakeDocument) {
    Object.defineProperty(this, 'ownerDocument', { value, configurable: true, writable: true })
  }
  readonly classList = new FakeClassList()
  readonly dataset: Record<string, string> = {}
  readonly children: Array<FakeElement | string> = []
  readonly styles: Record<string, string> = {}
  readonly attributes: Record<string, string> = {}
  readonly captures = new Set<number>()
  readonly captureCalls: number[] = []
  readonly listeners = new Map<string, Array<{ callback: FakeEventHandler; capture: boolean }>>()
  shown = true
  parent: FakeElement | null = null

  constructor(readonly tagName = 'div', readonly fragment = false) {}

  hidden = false
  value = ''
  readOnly = false
  disabled = false
  selectionStart = 0
  selectionEnd = 0
  scrollTop = 0
  offsetWidth = 360
  offsetHeight = 260
  offsetLeft = 0
  offsetTop = 0
  clientWidth = 800
  clientHeight = 600
  parentElement: FakeElement | null = null

  get style() {
    const styles = this.styles
    return {
      setProperty(k: string, v: string) { styles[k] = v },
      removeProperty(k: string) { delete styles[k] },
      get width() { return styles['width'] ?? '' },
      set width(v: string) { styles['width'] = v },
      get height() { return styles['height'] ?? '' },
      set height(v: string) { styles['height'] = v },
      get color() { return styles['color'] ?? '' },
      set color(v: string) { styles['color'] = v },
      get backgroundColor() { return styles['backgroundColor'] ?? '' },
      set backgroundColor(v: string) { styles['backgroundColor'] = v },
    }
  }

  get parentNode(): FakeElement | null { return this.parent }

  setCssProps(props: Record<string, string>): void {
    Object.assign(this.styles, props)
  }

  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start
    this.selectionEnd = end
  }

  hasClass(cls: string): boolean {
    return this.classList.contains(cls)
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = []
    const cls = selector.startsWith('.') ? selector.slice(1).split('.')[0] : null
    const visit = (node: FakeElement): void => {
      for (const child of node.children) {
        if (typeof child === 'string') continue
        if ((cls && child.classList.contains(cls)) || child.tagName === selector) out.push(child)
        visit(child)
      }
    }
    visit(this)
    return out
  }

  private appendElement(tag: string, options?: { cls?: string; text?: string; attr?: Record<string, string> }): FakeElement {
    const child = new FakeElement(tag)
    if (options?.cls) child.classList.add(...options.cls.split(/\s+/))
    if (options?.text) child.appendText(options.text)
    for (const [k, v] of Object.entries(options?.attr ?? {})) child.setAttribute(k, v)
    this.appendChild(child)
    return child
  }

  createEl(tag: string, options?: { cls?: string; text?: string; attr?: Record<string, string> }): FakeElement {
    return this.appendElement(tag, options)
  }

  createDiv(options?: { cls?: string; text?: string }): FakeElement {
    return this.appendElement('div', options)
  }

  createSpan(options?: { cls?: string; text?: string }): FakeElement {
    return this.appendElement('span', options)
  }

  createSvg(tag: string, options?: { cls?: string; attr?: Record<string, string> }): FakeElement {
    const child = this.appendElement(tag, options)
    for (const [key, value] of Object.entries(options?.attr ?? {})) child.setAttribute(key, value)
    return child
  }

  addEventListener(type: string, callback: FakeEventHandler, options?: boolean | { capture?: boolean }): void {
    const capture = typeof options === 'boolean' ? options : options?.capture === true
    const list = this.listeners.get(type) ?? []
    list.push({ callback, capture })
    this.listeners.set(type, list)
  }

  removeEventListener(type: string, callback: FakeEventHandler, options?: boolean | { capture?: boolean }): void {
    const capture = typeof options === 'boolean' ? options : options?.capture === true
    this.listeners.set(type, (this.listeners.get(type) ?? [])
      .filter(listener => listener.callback !== callback || listener.capture !== capture))
  }

  dispatch(type: string, input: Record<string, unknown> = {}): FakeEvent {
    let stopped = false, immediate = false
    const event: FakeEvent = { ...input, type, target: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true },
      stopPropagation() { stopped = true }, stopImmediatePropagation() { stopped = immediate = true } }
    const path: FakeElement[] = [this]
    for (let el = this.parent; el; el = el.parent) path.push(el)
    const invoke = (el: FakeElement, capture: boolean) => {
      for (const listener of el.listeners.get(type) ?? []) {
        if (listener.capture === capture && !immediate) listener.callback(event)
      }
    }
    for (const el of [...path].reverse()) { invoke(el, true); if (stopped) return event }
    for (const el of path) { invoke(el, false); if (stopped) break }
    return event
  }

  setAttribute(name: string, value: string): void { this.attributes[name] = value }
  getAttribute(name: string): string | null {
    if (name.startsWith('data-')) return this.dataset[name.slice(5).replace(/-([a-z])/g, (_all, c: string) => c.toUpperCase())] ?? null
    return this.attributes[name] ?? null
  }
  closest(selector: string): FakeElement | null {
    const classes = selector.split(',').map(part => part.trim().slice(1))
    if (classes.some(cls => this.classList.contains(cls))) return this
    for (let el = this.parent; el; el = el.parent) {
      const current = el
      if (classes.some(cls => current.classList.contains(cls))) return current
    }
    return null
  }
  setPointerCapture(id: number): void { this.captures.add(id); this.captureCalls.push(id) }
  hasPointerCapture(id: number): boolean { return this.captures.has(id) }
  releasePointerCapture(id: number): void { this.captures.delete(id) }
  getBoundingClientRect(): { left: number; top: number } { return { left: 0, top: 0 } }
  focus(): void {}
  select(): void {}
  isShown(): boolean { return this.shown }

  appendChild(child: FakeElement): FakeElement {
    if (child.fragment) {
      for (const nested of [...child.children]) {
        if (typeof nested !== 'string') nested.parent = this
        this.children.push(nested)
      }
      child.children.length = 0
      return child
    }
    child.parent = this
    child.parentElement = this
    this.children.push(child)
    return child
  }

  appendText(text: string): void {
    this.children.push(text)
  }

  setText(text: string): void {
    this.empty()
    this.appendText(text)
  }

  empty(): void {
    this.children.length = 0
  }

  addClass(...classes: string[]): void {
    this.classList.add(...classes)
  }

  removeClass(...classes: string[]): void {
    this.classList.remove(...classes)
  }

  toggleClass(cls: string, force: boolean): void {
    this.classList.toggle(cls, force)
  }

  setCssStyles(styles: Record<string, string>): void {
    Object.assign(this.styles, styles)
  }

  remove(): void {
    if (!this.parent) return
    const index = this.parent.children.indexOf(this)
    if (index >= 0) this.parent.children.splice(index, 1)
    this.parent = null
    this.parentElement = null
  }
}

export function findByClass(root: FakeElement, cls: string): FakeElement[] {
  const found: FakeElement[] = []
  const visit = (node: FakeElement): void => {
    if (node.classList.contains(cls)) found.push(node)
    for (const child of node.children) if (typeof child !== 'string') visit(child)
  }
  visit(root)
  return found
}

export function textOf(root: FakeElement): string {
  return root.children
    .map((child) => (typeof child === 'string' ? child : textOf(child)))
    .join('')
}
