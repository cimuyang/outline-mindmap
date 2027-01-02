import { renderMath } from 'obsidian'
import { parseInline, tagsFor } from './inline'

/**
 * Renders inline Markdown segments (bold, italic, six-color highlights,
 * wikilink labels, inline code, sup/sub, LaTeX math, and search match spans)
 * via DOM APIs only (never innerHTML).
 */
export function renderInlineInto(
  host: HTMLElement,
  text: string,
  terms: readonly string[] = [],
): boolean {
  host.empty()
  let renderedMath = false
  const segments = parseInline(text)
  const visible = segments.map(s => s.text).join('')
  const ranges: [number, number][] = []
  for (const term of new Set(terms.map(item => parseInline(item).map(s => s.text).join('')))) {
    if (!term) continue
    let from = 0
    let at: number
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

  let offset = 0
  let rangeIndex = 0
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
        const end = Math.min(
          seg.text.length,
          range ? (marked ? range[1] : range[0]) - offset : seg.text.length,
        )
        const parent = marked ? target.createEl('mark', { cls: 'om-search-match' }) : target
        parent.appendText(seg.text.slice(start, end))
        start = end
      }
    }
    offset += seg.text.length
  }
  return renderedMath
}
