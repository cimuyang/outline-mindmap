import { Notice, Platform, type App } from 'obsidian'
import { t } from '../i18n'
import { imagePdf } from './imagePdf'

export class ExportSizeError extends Error {}

const SVG = 'http://www.w3.org/2000/svg'

export function isLightColor(cssColor: string): boolean {
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[\s,/]+([\d.]+))?/i.exec(cssColor)
  if (!m) return false
  const a = m[4] !== undefined ? Math.min(1, Math.max(0, Number(m[4]))) : 1
  if (a < 0.01) return true
  const r = Number(m[1]) * a + 255 * (1 - a)
  const g = Number(m[2]) * a + 255 * (1 - a)
  const b = Number(m[3]) * a + 255 * (1 - a)
  return (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255 > 0.65
}

/** Inline MathJax <use> glyph definitions referenced inside a cloned SVG so formulas remain vectors. */
function inlineMathSymbols(doc: Document, mathSvg: SVGSVGElement): void {
  const uses = Array.from(mathSvg.querySelectorAll('use'))
  if (!uses.length) return
  let defs = mathSvg.querySelector('defs')
  if (!defs) {
    defs = doc.createElementNS(SVG, 'defs')
    mathSvg.insertBefore(defs, mathSvg.firstChild)
  }
  const copied = new Set<string>()
  for (const use of uses) {
    const href = use.getAttribute('href') ?? use.getAttribute('xlink:href')
    if (!href || !href.startsWith('#')) continue
    const id = href.slice(1)
    if (copied.has(id)) continue
    const source = doc.getElementById(id)
    if (source) {
      defs.appendChild(source.cloneNode(true))
      copied.add(id)
    }
  }
}

/** Binary search the end offset on the same visual line as `start` in O(log n) layout reads. */
function findLineEnd(range: Range, item: Node, start: number, total: number): number {
  range.setStart(item, start)
  range.setEnd(item, Math.min(total, start + 1))
  const baseTop = range.getBoundingClientRect().top
  let lo = start + 1
  let hi = total
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1
    range.setStart(item, Math.max(start, mid - 1))
    range.setEnd(item, mid)
    const rect = range.getBoundingClientRect()
    if (Math.abs(rect.top - baseTop) <= 1) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Capture visible branches in map coordinates, independent of pan and zoom. */
export async function exportMap(
  content: HTMLElement,
  name: string,
  format: 'svg' | 'png' | 'pdf',
  background: string,
  density = 2,
  page: 'fit' | 'landscape' | 'portrait' = 'fit',
  padding = 24,
  app?: App,
): Promise<void> {
  const doc = content.ownerDocument
  const win = doc.defaultView ?? window
  const nodes = Array.from(content.querySelectorAll<HTMLElement>('.om-node[data-node-id]:not(.is-hidden)'))
  if (!nodes.length) throw new Error('Empty mindmap')
  const origin = content.getBoundingClientRect()
  const scale = new DOMMatrixReadOnly(win.getComputedStyle(content).transform).a || 1
  const x = (value: number) => (value - origin.left) / scale
  const y = (value: number) => (value - origin.top) / scale
  const boxes = nodes.map(node => node.getBoundingClientRect())
  const left = Math.floor(Math.min(...boxes.map(box => x(box.left)))) - padding
  const top = Math.floor(Math.min(...boxes.map(box => y(box.top)))) - padding
  const width = Math.ceil(Math.max(...boxes.map(box => x(box.right)))) - left + padding
  const height = Math.ceil(Math.max(...boxes.map(box => y(box.bottom)))) - top + padding

  const whitePaper = format === 'pdf' && (!background || background === '#fff' || background === '#ffffff')

  function element<K extends keyof SVGElementTagNameMap>(
    tag: K, attributes: Record<string, string | number>, parent?: SVGElement,
  ): SVGElementTagNameMap[K] {
    const el = doc.createElementNS(SVG, tag)
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value))
    parent?.appendChild(el)
    return el
  }

  const svg = element('svg', { width, height, viewBox: [left, top, width, height].join(' ') })
  if (background) element('rect', { x: left, y: top, width, height, fill: background }, svg)
  const path = content.querySelector('.om-edges')
  if (path) {
    const style = win.getComputedStyle(path)
    const stroke = whitePaper && isLightColor(style.stroke) ? '#9aa0a6' : style.stroke
    element('path', {
      d: path.getAttribute('d') ?? '', fill: 'none', stroke,
      'stroke-width': style.strokeWidth, 'stroke-linecap': style.strokeLinecap,
    }, svg)
  }

  for (const [index, node] of nodes.entries()) {
    const box = boxes[index]!
    const style = win.getComputedStyle(node)
    const bx = x(box.left), by = y(box.top), w = box.width / scale, h = box.height / scale
    const fill = whitePaper && !isLightColor(style.backgroundColor) ? '#f6f8fa' : style.backgroundColor
    const stroke = whitePaper && isLightColor(style.borderTopColor) ? '#d0d7de' : style.borderTopColor
    element('rect', {
      x: bx, y: by, width: w, height: h, rx: Math.min(parseFloat(style.borderRadius) || 0, h / 2),
      fill,
      stroke: parseFloat(style.borderTopWidth) ? stroke : 'none',
      'stroke-width': parseFloat(style.borderTopWidth) || 0,
    }, svg)
    if (parseFloat(style.borderBottomWidth) && style.borderBottomColor !== style.borderTopColor) {
      element('line', {
        x1: bx, x2: bx + w, y1: by + h, y2: by + h,
        stroke: whitePaper && isLightColor(style.borderBottomColor) ? '#d0d7de' : style.borderBottomColor,
        'stroke-width': style.borderBottomWidth,
      }, svg)
    }
    const label = node.querySelector('.om-node-text')
    if (!label) continue
    for (const formula of Array.from(label.querySelectorAll<HTMLElement>('[data-om-formula]'))) {
      const rect = formula.getBoundingClientRect()
      const mathSvg = formula.querySelector('svg')
      const font = win.getComputedStyle(formula)
      const ink = whitePaper && isLightColor(font.color) ? '#1f2328' : font.color
      if (mathSvg) {
        const glyphs = mathSvg.cloneNode(true) as SVGSVGElement
        inlineMathSymbols(doc, glyphs)
        const unresolvedUse = Array.from(glyphs.querySelectorAll('use')).some(use => {
          const href = use.getAttribute('href') ?? use.getAttribute('xlink:href')
          return href?.startsWith('#') && !glyphs.querySelector(href)
        })
        if (!unresolvedUse) {
          glyphs.setAttribute('x', String(x(rect.left)))
          glyphs.setAttribute('y', String(y(rect.top)))
          glyphs.setAttribute('width', String(rect.width / scale))
          glyphs.setAttribute('height', String(rect.height / scale))
          glyphs.setAttribute('color', ink)
          svg.appendChild(glyphs)
          continue
        }
      }
      const fallback = element('text', {
        x: x(rect.left), y: y(rect.bottom), fill: ink,
        'font-family': 'monospace', 'font-size': font.fontSize, textLength: rect.width / scale,
        lengthAdjust: 'spacingAndGlyphs',
      }, svg)
      fallback.textContent = formula.dataset.omFormula ?? ''
    }

    const walker = doc.createTreeWalker(label, NodeFilter.SHOW_TEXT)
    const range = doc.createRange()
    for (let item = walker.nextNode(); item; item = walker.nextNode()) {
      const value = item.textContent ?? ''
      const parent = item.parentElement
      if (!parent || !value || parent.closest('[data-om-formula]')) continue
      const font = win.getComputedStyle(parent)
      const ink = whitePaper && isLightColor(font.color) ? '#1f2328' : font.color
      let textBackground = 'transparent'
      for (let ancestor: HTMLElement | null = parent; ancestor && ancestor !== label; ancestor = ancestor.parentElement) {
        if (ancestor.matches('.om-search-match')) continue
        const color = win.getComputedStyle(ancestor).backgroundColor
        if (color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') { textBackground = color; break }
      }
      range.selectNodeContents(item)
      const lines = range.getClientRects()
      const draw = (text: string, rect: DOMRect) => {
        if (!rect.width || !rect.height) return
        const baseline = y(rect.bottom) - (rect.height / scale - parseFloat(font.fontSize)) / 2
          - parseFloat(font.fontSize) * 0.16
        if (textBackground !== 'transparent') {
          element('rect', {
            x: x(rect.left), y: y(rect.top), width: rect.width / scale,
            height: rect.height / scale, rx: 2, fill: textBackground,
          }, svg)
        }
        const el = element('text', {
          x: x(rect.left), y: baseline, fill: ink, 'font-family': font.fontFamily,
          'font-size': font.fontSize, 'font-weight': font.fontWeight, 'font-style': font.fontStyle,
          'text-decoration': font.textDecorationLine,
        }, svg)
        el.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve')
        el.textContent = text
      }
      if (lines.length === 1) {
        draw(value, lines[0]!)
        continue
      }
      let start = 0
      while (start < value.length) {
        const end = findLineEnd(range, item, start, value.length)
        range.setStart(item, start)
        range.setEnd(item, end)
        draw(value.slice(start, end), range.getBoundingClientRect())
        start = end
      }
    }
  }

  let blob = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' })
  if (format !== 'svg') {
    if (width * height * density ** 2 > 32_000_000 || Math.max(width, height) * density > 16384) {
      throw new ExportSizeError('PNG dimensions exceed the export limit')
    }
    const source = URL.createObjectURL(blob)
    try {
      const image = createEl('img')
      image.src = source
      await image.decode()
      const canvas = createEl('canvas')
      canvas.width = width * density
      canvas.height = height * density
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Canvas is unavailable')
      if (format === 'pdf') {
        context.fillStyle = '#fff'
        context.fillRect(0, 0, canvas.width, canvas.height)
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(value => value ? resolve(value) : reject(new Error('Image encoding failed')),
          format === 'pdf' ? 'image/jpeg' : 'image/png', 0.96))
      if (format === 'pdf') blob = imagePdf(blob, canvas.width, canvas.height, page, density)
    } finally {
      URL.revokeObjectURL(source)
    }
  }

  if (Platform.isMobile && app) {
    const safe = name.replace(/[\\/:*?"<>|]/g, '_') || 'mindmap'
    const outPath = await app.fileManager.getAvailablePathForAttachment(`${safe}.${format}`)
    await app.vault.createBinary(outPath, await blob.arrayBuffer())
    new Notice(t('notice.exportedFile', outPath))
    return
  }

  const url = URL.createObjectURL(blob)
  const link = doc.body.createEl('a')
  link.href = url
  link.download = name + '.' + format
  try {
    link.click()
  } finally {
    link.remove()
    win.setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}
