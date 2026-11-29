/**
 * Pooled node DOM renderer with minimal attribute writes, Level-0 doc root support,
 * collapsed descendant count badges, and CSS-masked body buttons.
 */

import { finishRenderMath, renderMath } from 'obsidian'
import type { MindNode } from '../core/types'
import { t } from '../i18n'
import { descendantCount, sideOf, type NodeSide } from '../layout'
import type { Box, LayoutResult } from '../layout/types'
import { parseInline, tagsFor } from './inline'

interface Slot {
  el: HTMLElement
  textEl: HTMLElement
  bodyEl: HTMLButtonElement
  toggleEl: HTMLElement
  text: string | null
  searchKey: string
  isSearchMatch: boolean
  transform: string
  w: number
  h: number
  hasToggle: boolean
  collapsed: boolean
  collapsedCount: number
  left: boolean
  selected: boolean
  dragging: boolean
  dropInto: boolean
  docRoot: boolean
  hasBody: boolean
  headingAttr: string
  level: number
}

export class NodeRenderer {
  private search: ReadonlyMap<string, readonly string[]> = new Map()
  setSearch(matches: ReadonlyMap<string, readonly string[]>): void { this.search = matches }

  private readonly active = new Map<string, Slot>()
  private readonly pool: Slot[] = []
  private dragging: ReadonlySet<string> = new Set()
  private dropInto: string | null = null
  private incoming: DocumentFragment | null = null

  constructor(private readonly layer: HTMLElement) {}

  render(
    nodes: MindNode[],
    boxes: LayoutResult,
    selected: ReadonlySet<string>,
    rootSide: NodeSide = 'right',
    counts?: ReadonlyMap<string, number>,
  ): void {
    const keep = new Set<string>()
    let needsMathFinish = false

    for (const node of nodes) {
      const box = boxes.get(node.id)
      if (!box) continue
      keep.add(node.id)
      const slot = this.active.get(node.id) ?? this.acquire(node.id)
      const parentBox = node.parent ? boxes.get(node.parent.id) : undefined
      if (this.update(slot, node, box, selected.has(node.id), sideOf(box, parentBox, rootSide), counts)) {
        needsMathFinish = true
      }
    }

    for (const [id, slot] of this.active) {
      if (!keep.has(id)) {
        this.active.delete(id)
        this.release(slot)
      }
    }

    if (this.incoming) {
      this.layer.appendChild(this.incoming)
      this.incoming = null
    }

    if (needsMathFinish) {
      void finishRenderMath().catch((err: unknown) => {
        console.warn('[outline-mindmap] finishRenderMath failed', err)
      })
    }
  }

  setDragVisual(dragging: ReadonlySet<string>, into: string | null): void {
    for (const id of this.dragging) if (!dragging.has(id)) this.applyDragging(id, false)
    for (const id of dragging) if (!this.dragging.has(id)) this.applyDragging(id, true)
    this.dragging = dragging

    if (this.dropInto !== into) {
      if (this.dropInto !== null) this.applyDropInto(this.dropInto, false)
      if (into !== null) this.applyDropInto(into, true)
      this.dropInto = into
    }
  }

  setSelection(selected: ReadonlySet<string>): void {
    for (const [id, slot] of this.active) {
      const value = selected.has(id)
      if (slot.selected !== value) {
        slot.el.toggleClass('is-selected', value)
        slot.selected = value
      }
    }
  }

  setBodyIndicators(ids: ReadonlySet<string>): void {
    for (const [id, slot] of this.active) {
      const hasBody = ids.has(id)
      if (slot.hasBody !== hasBody) {
        slot.el.toggleClass('has-body', hasBody)
        slot.hasBody = hasBody
      }
    }
  }

  destroy(): void {
    for (const slot of this.active.values()) slot.el.remove()
    for (const slot of this.pool) slot.el.remove()
    this.active.clear()
    this.pool.length = 0
    this.incoming = null
    this.dragging = new Set()
    this.dropInto = null
  }

  private acquire(id: string): Slot {
    const slot = this.pool.pop() ?? this.create()
    slot.el.dataset['nodeId'] = id
    slot.el.removeClass('is-hidden')
    this.active.set(id, slot)
    return slot
  }

  private release(slot: Slot): void {
    slot.el.addClass('is-hidden')
    delete slot.el.dataset['nodeId']
    if (this.pool.length < 320) this.pool.push(slot)
    else slot.el.remove()
  }

  private create(): Slot {
    const el = createDiv({ cls: 'om-node' })
    const textEl = el.createDiv({ cls: 'om-node-text' })
    const bodyEl = el.createEl('button', { cls: 'om-body-btn' })
    bodyEl.type = 'button'
    bodyEl.setAttribute('aria-label', t('node.showBody'))
    const toggleEl = el.createDiv({ cls: 'om-toggle' })
    toggleEl.setAttribute('role', 'button')
    toggleEl.setAttribute('aria-label', t('node.toggleBranch'))
    toggleEl.setAttribute('aria-expanded', 'true')
    this.incoming ??= createFragment()
    this.incoming.appendChild(el)
    return {
      el,
      textEl,
      bodyEl,
      toggleEl,
      text: null,
      searchKey: '',
      isSearchMatch: false,
      transform: '',
      w: -1,
      h: -1,
      hasToggle: true,
      collapsed: false,
      collapsedCount: 0,
      left: false,
      selected: false,
      dragging: false,
      dropInto: false,
      docRoot: false,
      hasBody: false,
      headingAttr: '',
      level: 0,
    }
  }

  private static renderTextInto(host: HTMLElement, text: string, terms: readonly string[] = []): boolean {
    host.empty()
    let renderedMath = false
    const segments = parseInline(text)
    const visible = segments.map(s => s.text).join('')
    const ranges: [number, number][] = []
    for (const term of new Set(terms.map(item => parseInline(item).map(s => s.text).join('')))) {
      if (!term) continue
      let from = 0, at: number
      while ((at = visible.indexOf(term, from)) >= 0) {
        ranges.push([at, at + term.length])
        from = at + term.length
      }
    }
    ranges.sort((a, b) => a[0] - b[0])
    const merged: [number, number][] = []
    for (const range of ranges) {
      const last = merged.at(-1)
      if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1])
      else merged.push([...range])
    }
    let offset = 0, rangeIndex = 0
    for (const seg of segments) {
      let target = host
      let colorHost: HTMLElement | null = null
      for (const { tag, cls } of tagsFor(seg).reverse()) {
        target = target.createEl(tag, cls ? { cls } : undefined)
        if (tag === 'span' && !cls && (seg.color || seg.background)) {
          colorHost = target
        }
      }
      if (colorHost) {
        if (seg.color) colorHost.style.color = seg.color
        if (seg.background) colorHost.style.backgroundColor = seg.background
      }
      if (seg.math) {
        try {
          const math = renderMath(seg.text, false)
          math.addClass('om-math')
          math.setAttribute('data-om-formula', seg.text)
          target.appendChild(math)
          renderedMath = true
        } catch {
          target.appendText(`$${seg.text}$`)
        }
      } else {
        let start = 0
        while (start < seg.text.length) {
          while (merged[rangeIndex] && merged[rangeIndex]![1] <= offset + start) rangeIndex++
          const range = merged[rangeIndex]
          const marked = range !== undefined && range[0] <= offset + start
          const end = Math.min(seg.text.length, range ? (marked ? range[1] : range[0]) - offset : seg.text.length)
          const parent = marked ? target.createEl('mark', { cls: 'om-search-match' }) : target
          parent.appendText(seg.text.slice(start, end))
          start = end
        }
      }
      offset += seg.text.length
    }
    return renderedMath
  }

  private applyDragging(id: string, on: boolean): void {
    const slot = this.active.get(id)
    if (!slot || slot.dragging === on) return
    slot.el.classList.toggle('is-dragging', on)
    slot.dragging = on
  }

  private applyDropInto(id: string, on: boolean): void {
    const slot = this.active.get(id)
    if (!slot || slot.dropInto === on) return
    slot.el.classList.toggle('is-drop-into', on)
    slot.dropInto = on
  }

  private update(
    slot: Slot,
    node: MindNode,
    box: Box,
    selected: boolean,
    side: NodeSide,
    counts?: ReadonlyMap<string, number>,
  ): boolean {
    let renderedMath = false
    const terms = this.search.get(node.id)
    const searchKey = terms ? JSON.stringify(terms) : ''
    const isMatch = terms !== undefined
    if (slot.isSearchMatch !== isMatch) {
      slot.el.toggleClass('is-search-match', isMatch)
      slot.isSearchMatch = isMatch
    }
    if (slot.text !== node.text || slot.searchKey !== searchKey) {
      renderedMath = NodeRenderer.renderTextInto(slot.textEl, node.text, terms)
      slot.text = node.text
      slot.searchKey = searchKey
    }

    const transform = `translate(${box.x}px, ${box.y}px)`
    if (slot.transform !== transform || slot.w !== box.w || slot.h !== box.h) {
      slot.el.setCssStyles({ transform, width: `${box.w}px`, height: `${box.h}px` })
      slot.transform = transform
      slot.w = box.w
      slot.h = box.h
    }

    const docRoot = node.depth === 0
    if (slot.docRoot !== docRoot) {
      slot.el.toggleClass('is-doc-root', docRoot)
      slot.docRoot = docRoot
    }

    const hasToggle = node.children.length > 0
    if (slot.hasToggle !== hasToggle) {
      slot.toggleEl.toggleClass('is-hidden', !hasToggle)
      slot.hasToggle = hasToggle
    }
    if (hasToggle && slot.collapsed !== node.collapsed) {
      slot.toggleEl.classList.toggle('is-collapsed', node.collapsed)
      slot.toggleEl.setAttribute('aria-expanded', String(!node.collapsed))
      slot.collapsed = node.collapsed
    }
    const count = hasToggle && node.collapsed ? (counts?.get(node.id) ?? descendantCount(node)) : 0
    if (slot.collapsedCount !== count) {
      if (count > 0) slot.toggleEl.dataset['count'] = count > 99 ? '99+' : String(count)
      else delete slot.toggleEl.dataset['count']
      slot.collapsedCount = count
    }

    const left = side === 'left'
    if (slot.left !== left) {
      slot.el.classList.toggle('is-left', left)
      slot.left = left
    }

    const headingAttr = node.depth === 0 ? '0' : node.kind === 'heading' ? String(node.depth) : '0'
    if (slot.headingAttr !== headingAttr) {
      slot.el.dataset['heading'] = headingAttr
      slot.headingAttr = headingAttr
    }

    const level = node.depth === 0 ? 0 : ((node.depth - 1) % 6) + 1
    if (slot.level !== level) {
      if (slot.level > 0) slot.el.removeClass(`om-l${slot.level}`)
      if (level > 0) slot.el.addClass(`om-l${level}`)
      slot.level = level
    }

    if (slot.selected !== selected) {
      slot.el.classList.toggle('is-selected', selected)
      slot.selected = selected
    }

    const dragging = this.dragging.has(node.id)
    if (slot.dragging !== dragging) {
      slot.el.classList.toggle('is-dragging', dragging)
      slot.dragging = dragging
    }
    const dropInto = this.dropInto === node.id
    if (slot.dropInto !== dropInto) {
      slot.el.classList.toggle('is-drop-into', dropInto)
      slot.dropInto = dropInto
    }
    return renderedMath
  }
}
