/**
 * Unified inline body card manager:
 * - Single XOR expansion state (`allExpanded` + `toggled` exceptions)
 * - Per-tree WeakMap body/hash cache & O(1) viewport pan/zoom skip
 * - Frame-budgeted progressive Markdown mounting (max 4 cards/frame nearest center)
 * - Shared BodyEditorCore with `trimLeadingBlank = true` for crisp inline editing
 */

import { Component, MarkdownRenderer, setIcon, type App, type TFile } from 'obsidian'
import { bodyPlan, inlineBodyRange, readBody, readInlineBody, rebaseBody, type BodyRange } from '../core/body'
import { applyPlan } from '../core/editplan'
import { joinLines, parse } from '../core/parser'
import type { EditPlan, MindNode, MindTree, ParseOptions } from '../core/types'
import type { DocumentBridge } from '../doc/DocumentBridge'
import { t } from '../i18n'
import type { Box, Size } from '../layout/types'
import { BodyEditorCore } from './BodyEditorCore'
import { nodeAnchorPath, readDraftMap, writeBodyDraft } from './BodyWorkspace'
import { measureTitleForWidth, type FontSpec } from './measure'
import type { InlineCardSlot } from './NodeRenderer'

export interface InlineCardHooks {
  owner: Component
  app: App
  hostEl: HTMLElement
  bridge: () => DocumentBridge
  file: () => TFile | null
  tree: () => MindTree | null
  canEdit: () => boolean
  parseOptions: () => ParseOptions
  cardWidth: () => number
  cardMaxHeight: () => number
  viewportWidth: () => number
  onRefresh: (text: string) => void
  onLayoutChange: () => void
  onSelectNode: (id: string) => void
  onEnsureNodeVisible: (id: string) => void
  onPopOutToBodyCard: (node: MindNode) => void
  onEditingChange: () => void
}

interface BodyMeta {
  text: string
  hash: number
}

interface MountedCard {
  comp: Component
  key: string
  bodyEl: HTMLElement
  scrollEl: HTMLElement
  measuredKey: string | null
  currentBodyH: number
  maxH: number
  generation: number
  onScroll: () => void
}

interface InlineEditSession {
  nodeId: string
  file: TFile
  base: string[]
  range: BodyRange
  title: string
  anchor: string
  writing: boolean
  core: BodyEditorCore
  input: HTMLTextAreaElement
  statusEl: HTMLElement
  footerEl: HTMLElement
  reloadBtn: HTMLButtonElement
  wrapEl: HTMLElement
  disposed: boolean
}

const HEIGHT_CACHE_LIMIT = 2000
const RENDER_BUDGET = 4
const MIN_BODY_H = 44
const MIN_EDIT_BODY_H = 116
const MIN_HEADER_H = 34
const CARD_PADDING_V = 18
const CARD_PADDING_H = 26
const CARD_HEADER_ACTIONS_W = 50

function hashBody(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

function estimateBodyHeight(text: string, innerW: number, font: FontSpec, maxH: number): number {
  const trimmed = text.trim()
  if (!trimmed) return MIN_BODY_H
  const avgCharW = Math.max(6, font.size * 0.62)
  const charsPerLine = Math.max(12, Math.floor(innerW / avgCharW))
  const lineH = Math.round(font.size * 0.92 * 1.55)
  let lines = 0
  for (const raw of trimmed.split('\n')) {
    const line = raw.trimEnd()
    if (/^\s*(`{3,}|~{3,})/.test(line)) { lines += 0.8; continue }
    if (!line.trim()) { lines += 0.5; continue }
    if (/!\[\[|!\[[^\]]*\]\(/.test(line)) { lines += 6; continue }
    if (/^\s*\|.*\|\s*$/.test(line)) { lines += 1.4; continue }
    let visualLen = 0
    for (let i = 0; i < line.length; i++) visualLen += line.charCodeAt(i) > 255 ? 1.6 : 1
    lines += Math.max(1, Math.ceil(visualLen / charsPerLine))
    if (lines * lineH + CARD_PADDING_V >= maxH) return maxH
  }
  return Math.min(maxH, Math.max(MIN_BODY_H, Math.ceil(lines * lineH + CARD_PADDING_V)))
}

export class InlineCardManager {
  private allExpanded = false
  private readonly toggled = new Set<string>()
  private readonly bodyCache = new WeakMap<MindTree, Map<string, BodyMeta>>()
  private readonly headerHeights = new Map<string, number>()
  private readonly measuredHeights = new Map<string, number>()
  private readonly mounted = new Map<string, MountedCard>()
  private editSession: InlineEditSession | null = null
  private measureFrame: number | null = null
  private renderFrame: number | null = null
  private readonly pendingMeasure = new Set<string>()
  private lastSyncTree: MindTree | null = null
  private lastSyncSig = ''
  private lastSlots: ReadonlyMap<string, InlineCardSlot> = new Map()
  private lastFile: TFile | null = null

  constructor(private readonly hooks: InlineCardHooks) {}

  get isAllExpanded(): boolean { return this.allExpanded }
  get hasAnyExpanded(): boolean { return this.allExpanded || this.toggled.size > 0 || this.editSession !== null }
  get editing(): boolean { return this.editSession !== null }
  get editingNodeId(): string | null { return this.editSession?.nodeId ?? null }

  private win(): Window {
    return this.hooks.hostEl.ownerDocument?.defaultView ?? window
  }

  private bodyMeta(tree: MindTree, node: MindNode): BodyMeta {
    let perTree = this.bodyCache.get(tree)
    if (!perTree) {
      perTree = new Map()
      this.bodyCache.set(tree, perTree)
    }
    let meta = perTree.get(node.id)
    if (!meta) {
      const text = readInlineBody(tree, node)
      meta = { text, hash: hashBody(text) }
      perTree.set(node.id, meta)
    }
    return meta
  }

  invalidateSync(): void {
    this.lastSyncSig = ''
    this.lastSyncTree = null
  }

  clearHeightCache(): void {
    this.measuredHeights.clear()
    this.headerHeights.clear()
    this.invalidateSync()
    for (const entry of this.mounted.values()) entry.measuredKey = null
  }

  toggleAll(): boolean {
    const next = !this.allExpanded
    this.setAllExpanded(next)
    return next
  }

  setAllExpanded(on: boolean): void {
    if (this.allExpanded === on && this.toggled.size === 0) return
    if (!on && this.editSession) void this.stopEdit(true)
    this.allExpanded = on
    this.toggled.clear()
    if (!on) this.headerHeights.clear()
    this.invalidateSync()
    this.hooks.onLayoutChange()
  }

  isExpanded(node: MindNode, inlineBodyIds: ReadonlySet<string>): boolean {
    if (node.depth === 0) return false
    if (this.editSession?.nodeId === node.id) return true
    if (this.allExpanded) return inlineBodyIds.has(node.id) && !this.toggled.has(node.id)
    return this.toggled.has(node.id)
  }

  expandedSetFor(nodes: readonly MindNode[], inlineBodyIds: ReadonlySet<string>): Set<string> {
    const out = new Set<string>()
    if (!this.hasAnyExpanded) return out
    for (const node of nodes) {
      if (this.isExpanded(node, inlineBodyIds)) out.add(node.id)
    }
    return out
  }

  headerBoxFor(id: string, box: Box): Box {
    const h = Math.min(box.h, this.headerHeights.get(id) ?? MIN_HEADER_H)
    return { x: box.x, y: box.y, w: box.w, h }
  }

  toggleNode(node: MindNode, hasInlineBody: boolean): void {
    if (node.depth === 0) return
    const expanded = this.isExpanded(node, hasInlineBody ? new Set([node.id]) : new Set())
    if (expanded) {
      this.collapseNode(node.id)
      return
    }
    if (this.allExpanded) this.toggled.delete(node.id)
    else this.toggled.add(node.id)
    this.invalidateSync()
    this.hooks.onLayoutChange()
    this.hooks.onEnsureNodeVisible(node.id)
    if (!hasInlineBody && this.hooks.canEdit()) void this.startEdit(node.id)
  }

  collapseNode(id: string): void {
    if (this.editSession?.nodeId === id) void this.stopEdit(true)
    if (this.allExpanded) this.toggled.add(id)
    else this.toggled.delete(id)
    this.invalidateSync()
    this.hooks.onLayoutChange()
  }

  resetForFile(allExpanded = false): void {
    this.cancelFrames()
    this.discardEdit()
    this.unmountAll()
    this.toggled.clear()
    this.headerHeights.clear()
    this.allExpanded = allExpanded
    this.lastSlots = new Map()
    this.lastFile = null
    this.invalidateSync()
  }

  destroy(): void {
    this.resetForFile(false)
    this.measuredHeights.clear()
  }

  flush(): Promise<boolean> {
    return this.editSession ? this.editSession.core.flush() : Promise.resolve(true)
  }

  setWritable(writable: boolean): void {
    if (!writable && this.editSession) void this.stopEdit(true)
    this.invalidateSync()
  }

  syncExternal(tree: MindTree, file: TFile): void {
    const s = this.editSession
    if (!s || s.file !== file || s.writing || s.disposed) return
    const rebased = rebaseBody(s.base, tree.lines, s.range)
    if (rebased) {
      s.range = rebased
      s.base = [...tree.lines]
      s.core.syncExternal(readBody(tree.lines, rebased))
      return
    }
    const node = tree.byId.get(s.nodeId)
    if (!s.core.dirty && node && node.text === s.title) {
      s.range = inlineBodyRange(tree, node)
      s.base = [...tree.lines]
      s.core.syncExternal(readBody(tree.lines, s.range))
    } else {
      s.core.markConflict()
    }
  }

  private effectiveWidth(): number {
    const cfgW = Math.max(200, this.hooks.cardWidth())
    const vpW = this.hooks.viewportWidth()
    return vpW > 120 ? Math.min(cfgW, Math.max(200, vpW - 64)) : cfgW
  }

  measureCard(
    node: MindNode,
    tree: MindTree,
    titleFont: FontSpec,
    baseFont: FontSpec,
    editingTitle: boolean,
  ): Size {
    const effW = this.effectiveWidth()
    const maxH = Math.max(100, this.hooks.cardMaxHeight())
    const titleSize = measureTitleForWidth(
      node.text,
      titleFont,
      Math.max(80, effW - 24 - CARD_HEADER_ACTIONS_W),
      editingTitle,
      false,
    )
    const headerH = Math.max(MIN_HEADER_H, titleSize.h + 2)
    this.headerHeights.set(node.id, headerH)
    const meta = this.bodyMeta(tree, node)
    const cached = this.measuredHeights.get(`${meta.hash}|${effW}|${maxH}`)
    const minH = this.editSession?.nodeId === node.id ? MIN_EDIT_BODY_H : MIN_BODY_H
    const bodyH = Math.min(maxH, Math.max(minH, cached ?? estimateBodyHeight(meta.text, effW - CARD_PADDING_H, baseFont, maxH)))
    return { w: effW, h: headerH + 1 + bodyH }
  }

  syncVisible(slots: ReadonlyMap<string, InlineCardSlot>, tree: MindTree, file: TFile): void {
    const canEdit = this.hooks.canEdit()
    const effW = this.effectiveWidth()
    const maxH = Math.max(100, this.hooks.cardMaxHeight())
    const editId = this.editSession?.nodeId ?? ''

    let sig = `${file.path}|${canEdit}|${effW}|${maxH}|${editId}|${slots.size}`
    for (const id of slots.keys()) sig += `,${id}`
    if (tree === this.lastSyncTree && sig === this.lastSyncSig && this.renderFrame === null) return
    this.lastSyncTree = tree
    this.lastSyncSig = sig
    this.lastSlots = slots
    this.lastFile = file

    for (const [id, entry] of [...this.mounted]) {
      const slot = slots.get(id)
      if (!slot || slot.bodyEl !== entry.bodyEl) this.unmountOne(id, entry)
    }

    const toMount: Array<{ id: string; slot: InlineCardSlot }> = []

    for (const [id, slot] of slots) {
      const isEditing = editId === id
      this.syncHeaderActions(slot.headerActionsEl, slot.node.id)

      if (isEditing) {
        const existing = this.mounted.get(id)
        if (existing) this.unmountOne(id, existing)
        const s = this.editSession!
        if (s.wrapEl.parentElement !== slot.bodyEl) {
          slot.bodyEl.empty()
          slot.bodyEl.appendChild(s.wrapEl)
        }
        slot.bodyEl.toggleClass('is-editing-body', true)
        continue
      }

      slot.bodyEl.toggleClass('is-editing-body', false)
      const meta = this.bodyMeta(tree, slot.node)
      const renderKey = `${file.path}|${meta.hash}`
      const measureKey = `${meta.hash}|${effW}|${maxH}`
      const headerH = this.headerHeights.get(id) ?? MIN_HEADER_H
      const bodyH = Math.max(MIN_BODY_H, slot.box.h - headerH - 1)
      const existing = this.mounted.get(id)

      if (existing && existing.key === renderKey) {
        existing.currentBodyH = bodyH
        existing.maxH = maxH
        this.syncScrollState(slot.bodyEl, existing.scrollEl)
        if (existing.measuredKey !== measureKey) {
          existing.measuredKey = measureKey
          this.pendingMeasure.add(id)
          this.scheduleHeightSettle()
        }
        continue
      }

      if (existing) this.unmountOne(id, existing)
      toMount.push({ id, slot })
    }

    if (toMount.length === 0) return
    const win = this.win()
    const useBudget = typeof win.requestAnimationFrame === 'function' && toMount.length > RENDER_BUDGET
    let batch = toMount
    if (useBudget) {
      const hostRect = this.hooks.hostEl.getBoundingClientRect?.()
      const cx = hostRect ? hostRect.left + hostRect.width / 2 : 0
      const cy = hostRect ? hostRect.top + hostRect.height / 2 : 0
      const ranked = toMount.map(item => {
        const rect = item.slot.bodyEl.getBoundingClientRect?.()
        const dist = rect ? Math.hypot(rect.left + rect.width / 2 - cx, rect.top + rect.height / 2 - cy) : 0
        return { item, dist }
      })
      ranked.sort((a, b) => a.dist - b.dist)
      batch = ranked.slice(0, RENDER_BUDGET).map(r => r.item)
    }
    for (const item of batch) {
      this.mountCard(item.id, item.slot, tree, file, effW, maxH, canEdit)
    }
    if (useBudget && this.renderFrame === null) {
      this.renderFrame = win.requestAnimationFrame(() => {
        this.renderFrame = null
        const nextTree = this.lastSyncTree
        const nextFile = this.lastFile
        const nextSlots = this.lastSlots
        if (nextFile && nextTree) {
          this.invalidateSync()
          this.syncVisible(nextSlots, nextTree, nextFile)
        }
      })
    }
  }

  private mountCard(
    id: string,
    slot: InlineCardSlot,
    tree: MindTree,
    file: TFile,
    effW: number,
    maxH: number,
    canEdit: boolean,
  ): void {
    const meta = this.bodyMeta(tree, slot.node)
    const renderKey = `${file.path}|${meta.hash}`
    const measureKey = `${meta.hash}|${effW}|${maxH}`
    const headerH = this.headerHeights.get(id) ?? MIN_HEADER_H
    const bodyH = Math.max(MIN_BODY_H, slot.box.h - headerH - 1)
    const comp = this.hooks.owner.addChild(new Component())
    const scrollEl = slot.bodyEl.createDiv({ cls: 'om-inline-card-scroll markdown-rendered' })
    const onScroll = (): void => { this.syncScrollState(slot.bodyEl, scrollEl) }
    scrollEl.addEventListener('scroll', onScroll, { passive: true })

    if (!meta.text.trim()) {
      scrollEl.createDiv({
        cls: 'om-inline-card-empty',
        text: t(canEdit ? 'card.doubleClickEdit' : 'body.empty'),
      })
      this.measuredHeights.set(measureKey, MIN_BODY_H)
    }

    const entry: MountedCard = {
      comp,
      key: renderKey,
      bodyEl: slot.bodyEl,
      scrollEl,
      measuredKey: meta.text.trim() ? null : measureKey,
      currentBodyH: bodyH,
      maxH,
      generation: 1,
      onScroll,
    }
    this.mounted.set(id, entry)

    if (!meta.text.trim()) return
    const target = createDiv()
    const gen = entry.generation
    void MarkdownRenderer.render(this.hooks.app, meta.text, target, file.path, comp)
      .then(() => {
        const cur = this.mounted.get(id)
        if (!cur || cur !== entry || cur.generation !== gen) return
        scrollEl.empty()
        scrollEl.appendChild(target)
        cur.measuredKey = measureKey
        this.syncScrollState(slot.bodyEl, scrollEl)
        this.pendingMeasure.add(id)
        this.scheduleHeightSettle()
      })
      .catch(() => {
        const cur = this.mounted.get(id)
        if (!cur || cur !== entry || cur.generation !== gen) return
        scrollEl.setText(meta.text)
        cur.measuredKey = measureKey
        this.pendingMeasure.add(id)
        this.scheduleHeightSettle()
      })
  }

  async startEdit(nodeId: string): Promise<void> {
    if (!this.hooks.canEdit()) return
    const file = this.hooks.file()
    const tree = this.hooks.tree()
    if (!file || !tree) return
    const node = tree.byId.get(nodeId)
    if (!node || node.depth === 0) return

    if (this.editSession) {
      if (this.editSession.nodeId === nodeId) {
        this.editSession.input.focus({ preventScroll: true })
        return
      }
      await this.stopEdit(true)
    }

    const latestTree = this.hooks.tree()
    const latestFile = this.hooks.file()
    if (!latestTree || !latestFile || latestFile !== file) return
    const latestNode = latestTree.byId.get(nodeId)
    if (!latestNode || latestNode.depth === 0) return

    if (this.allExpanded) this.toggled.delete(nodeId)
    else this.toggled.add(nodeId)

    const range = inlineBodyRange(latestTree, latestNode)
    const source = readBody(latestTree.lines, range)
    const anchor = nodeAnchorPath(latestNode)
    const recovered = readDraftMap(this.hooks.app, file.path)[anchor]
    const draftText = recovered && recovered.title === latestNode.text ? recovered.text : undefined

    const wrapEl = createDiv({ cls: 'om-inline-card-editor' })
    const input = wrapEl.createEl('textarea', { cls: 'om-inline-card-input' })
    input.setAttribute('placeholder', t('card.placeholder'))

    const footerEl = wrapEl.createDiv({ cls: 'om-inline-card-footer' })
    const statusEl = footerEl.createSpan({ cls: 'om-inline-card-status' })
    statusEl.setAttribute('aria-live', 'polite')
    const reloadBtn = footerEl.createEl('button', { text: t('body.keepDraftReload') })
    reloadBtn.type = 'button'
    reloadBtn.hidden = true
    footerEl.hidden = true

    let session!: InlineEditSession
    const core = new BodyEditorCore({
      initialText: source,
      draft: draftText,
      writable: true,
      trimLeadingBlank: true,
      getWindow: () => this.win(),
      canWrite: () => this.hooks.file() === file && this.hooks.canEdit() && !session.disposed,
      write: async rawValue => {
        if (this.hooks.file() !== file || !this.hooks.canEdit()) throw new Error(t('body.locked'))
        const current = await this.hooks.bridge().readText(file)
        const parsed = parse(current, this.hooks.parseOptions())
        const rebased = rebaseBody(session.base, parsed.lines, session.range)
        if (!rebased) throw new Error(t('body.sourceChanged'))
        session.base = parsed.lines
        session.range = rebased
        const plan: EditPlan = bodyPlan(rebased, rawValue)
        session.writing = true
        try {
          await this.hooks.bridge().applyPlan(file, session.base, plan, parsed.eol)
          session.base = applyPlan(session.base, plan)
          session.range = { ...rebased, end: rebased.start + plan[0]!.lines.length }
          if (this.hooks.file() === file) this.hooks.onRefresh(joinLines(session.base, parsed.eol))
        } finally {
          session.writing = false
        }
      },
      draftChanged: value => {
        writeBodyDraft(this.hooks.app, file.path, anchor, value === null ? null : {
          text: value,
          title: session.title,
          source: readBody(session.base, session.range),
          updatedAt: Date.now(),
        })
      },
      onStatus: status => {
        if (status === 'saved' && !core.isConflict) {
          footerEl.hidden = true
          reloadBtn.hidden = true
          return
        }
        footerEl.hidden = false
        const keyMap = {
          saved: 'body.saved',
          unsaved: 'body.unsaved',
          saving: 'body.saving',
          synced: 'body.synced',
          conflict: 'body.conflict',
          draft: 'body.draftRestored',
        } as const
        statusEl.setText(t(keyMap[status]))
      },
      onConflict: () => {
        footerEl.hidden = false
        reloadBtn.hidden = false
      },
      onSynced: () => {
        reloadBtn.hidden = true
        footerEl.hidden = true
      },
    })

    session = { nodeId, file, base: [...latestTree.lines], range, title: latestNode.text, anchor, writing: false, core, input, statusEl, footerEl, reloadBtn, wrapEl, disposed: false }
    core.bind(input)
    if (draftText !== undefined && recovered && recovered.source !== source) core.markConflict()

    reloadBtn.addEventListener('pointerdown', e => e.preventDefault())
    reloadBtn.addEventListener('click', () => {
      if (core.dirty) core.flushDraft()
      const current = this.hooks.tree()
      const targetNode = current?.byId.get(session.nodeId)
      if (current && targetNode) {
        session.base = [...current.lines]
        session.range = inlineBodyRange(current, targetNode)
        core.resetFromSource(readBody(current.lines, session.range))
        reloadBtn.hidden = true
        footerEl.hidden = true
      }
    })

    input.addEventListener('keydown', e => {
      e.stopPropagation()
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        void this.stopEdit(true)
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void core.flush()
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault()
        void this.stopEdit(true)
      }
    })
    input.addEventListener('blur', () => {
      if (session.disposed || this.editSession !== session) return
      this.win().setTimeout(() => {
        if (session.disposed || this.editSession !== session) return
        const active = this.hooks.hostEl.ownerDocument?.activeElement
        if (active && session.wrapEl.contains(active)) return
        void this.stopEdit(true)
      }, 0)
    })

    this.editSession = session
    this.invalidateSync()
    this.hooks.onEditingChange()
    this.hooks.onLayoutChange()
    this.hooks.onEnsureNodeVisible(nodeId)
    input.focus({ preventScroll: true })
    const end = input.value.length
    input.setSelectionRange?.(end, end)
  }

  async stopEdit(flush: boolean): Promise<boolean> {
    const session = this.editSession
    if (!session) return true
    if (flush) await session.core.flush()
    if (this.editSession !== session) return true
    session.disposed = true
    session.core.dispose()
    session.wrapEl.remove()
    this.editSession = null
    this.invalidateSync()
    this.hooks.onEditingChange()
    this.hooks.onLayoutChange()
    return true
  }

  private discardEdit(): void {
    const session = this.editSession
    if (!session) return
    session.disposed = true
    session.core.dispose()
    session.wrapEl.remove()
    this.editSession = null
  }

  private syncHeaderActions(host: HTMLElement, nodeId: string): void {
    if (host.dataset['actionsKey'] === nodeId) return
    host.dataset['actionsKey'] = nodeId
    host.empty()

    const addBtn = (icon: string, label: string, onClick: () => void): void => {
      const btn = host.createEl('button', { cls: 'om-inline-card-action' })
      btn.type = 'button'
      btn.setAttribute('aria-label', label)
      setIcon(btn, icon)
      btn.addEventListener('pointerdown', e => {
        e.stopPropagation()
        if (e.pointerType !== 'touch') e.preventDefault()
      })
      btn.addEventListener('click', e => {
        e.stopPropagation()
        onClick()
      })
    }

    addBtn('panel-right-open', t('card.popOut'), () => {
      const latest = this.hooks.tree()?.byId.get(nodeId)
      if (latest) this.hooks.onPopOutToBodyCard(latest)
    })
    addBtn('chevron-up', t('card.collapse'), () => this.collapseNode(nodeId))
  }

  private syncScrollState(bodyEl: HTMLElement, scrollEl: HTMLElement): void {
    const sh = scrollEl.scrollHeight || 0
    const ch = scrollEl.clientHeight || 0
    const st = scrollEl.scrollTop || 0
    const overflow = sh > ch + 2
    bodyEl.toggleClass('has-overflow', overflow)
    scrollEl.toggleClass('can-scroll-up', overflow && st > 2)
    scrollEl.toggleClass('can-scroll-down', overflow && st + ch < sh - 2)
  }

  private scheduleHeightSettle(): void {
    if (this.measureFrame !== null) return
    const win = this.win()
    if (typeof win.requestAnimationFrame !== 'function') {
      this.flushHeightSettle()
      return
    }
    this.measureFrame = win.requestAnimationFrame(() => {
      this.measureFrame = null
      this.flushHeightSettle()
    })
  }

  private flushHeightSettle(): void {
    if (this.pendingMeasure.size === 0) return
    let needsRelayout = false
    for (const id of [...this.pendingMeasure]) {
      this.pendingMeasure.delete(id)
      const entry = this.mounted.get(id)
      if (!entry || !entry.measuredKey) continue
      const measured = entry.scrollEl.scrollHeight || 0
      if (measured <= 0) continue
      const nextH = Math.min(entry.maxH, Math.max(MIN_BODY_H, Math.ceil(measured + 2)))
      const prevCached = this.measuredHeights.get(entry.measuredKey)
      if (this.measuredHeights.size >= HEIGHT_CACHE_LIMIT) this.measuredHeights.clear()
      this.measuredHeights.set(entry.measuredKey, nextH)
      this.syncScrollState(entry.bodyEl, entry.scrollEl)
      if (Math.abs(nextH - entry.currentBodyH) > 6 && prevCached !== nextH) needsRelayout = true
    }
    if (needsRelayout) this.hooks.onLayoutChange()
  }

  private cancelFrames(): void {
    const win = this.win()
    if (this.measureFrame !== null) {
      win.cancelAnimationFrame?.(this.measureFrame)
      this.measureFrame = null
    }
    if (this.renderFrame !== null) {
      win.cancelAnimationFrame?.(this.renderFrame)
      this.renderFrame = null
    }
    this.pendingMeasure.clear()
  }

  private unmountOne(id: string, entry: MountedCard): void {
    entry.generation++
    this.pendingMeasure.delete(id)
    entry.scrollEl.removeEventListener('scroll', entry.onScroll)
    this.hooks.owner.removeChild(entry.comp)
    entry.bodyEl.empty()
    entry.bodyEl.toggleClass('has-overflow', false)
    entry.bodyEl.toggleClass('is-editing-body', false)
    this.mounted.delete(id)
  }

  private unmountAll(): void {
    for (const [id, entry] of [...this.mounted]) this.unmountOne(id, entry)
  }
}
