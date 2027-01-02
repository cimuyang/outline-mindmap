import { Notice, Platform, type App, type Component, type TFile } from 'obsidian'
import { bodyPlan, bodyRange, readBody, rebaseBody, type BodyRange } from '../core/body'
import { applyPlan } from '../core/editplan'
import { joinLines, parse } from '../core/parser'
import type { EditPlan, MindNode, MindTree, ParseOptions } from '../core/types'
import { t } from '../i18n'
import type { DocumentBridge } from '../doc/DocumentBridge'
import { readLocalState, writeLocalState } from '../settings/localState'
import { BodyCard } from './BodyCard'

export interface BodySession {
  file: TFile
  base: string[]
  range: BodyRange
  title: string
  anchor: string
  writing: boolean
}

export interface BodyDraft {
  text: string
  title: string
  source: string
  updatedAt: number
}

const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000
const DRAFT_PREFIX = 'outline-mindmap:body-drafts:'

export interface BodyWorkspaceHooks {
  owner: Component
  app: App
  hostEl: HTMLElement
  bridge: () => DocumentBridge
  file: () => TFile | null
  tree: () => MindTree | null
  canEdit: () => boolean
  defaultDocked: () => boolean
  parseOptions: () => ParseOptions
  onRefresh: (text: string) => void
  onAfterClose: () => void
  onBeforeOpen?: () => void
  onSurfaceChange?: () => void
  onSelect: (id: string) => void
  onRevealNode?: (id: string) => void
  isFocused?: ((id: string) => boolean) | undefined
  getBottomInset?: (() => number) | undefined
}

export function nodeAnchorPath(node: MindNode): string {
  const parts: string[] = []
  let cur: MindNode | null = node
  while (cur && cur.depth > 0) {
    const sibIndex = cur.parent ? cur.parent.children.filter(c => c.text === cur!.text).indexOf(cur) : 0
    parts.push(`${cur.text}#${sibIndex}`)
    cur = cur.parent
  }
  return parts.reverse().join('/')
}

export function readDraftMap(app: App, filePath: string): Record<string, BodyDraft> {
  const raw = readLocalState(app, DRAFT_PREFIX + filePath)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const now = Date.now()
  const out: Record<string, BodyDraft> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue
    const d = v as Partial<BodyDraft>
    if (typeof d.text !== 'string' || typeof d.title !== 'string') continue
    const updatedAt = typeof d.updatedAt === 'number' ? d.updatedAt : now
    if (now - updatedAt > DRAFT_TTL_MS) continue
    out[k] = { text: d.text, title: d.title, source: typeof d.source === 'string' ? d.source : '', updatedAt }
  }
  return out
}

export function writeBodyDraft(app: App, filePath: string, anchor: string, draft: BodyDraft | null): void {
  const map = readDraftMap(app, filePath)
  if (draft === null) delete map[anchor]
  else map[anchor] = draft
  writeLocalState(app, DRAFT_PREFIX + filePath, Object.keys(map).length > 0 ? map : null)
}

export function migrateBodyDrafts(app: App, oldPath: string, newPath: string): void {
  const existing = readLocalState(app, DRAFT_PREFIX + oldPath)
  if (existing == null) return
  writeLocalState(app, DRAFT_PREFIX + newPath, existing)
  writeLocalState(app, DRAFT_PREFIX + oldPath, null)
}

export function removeBodyDrafts(app: App, path: string): void {
  writeLocalState(app, DRAFT_PREFIX + path, null)
}

/**
 * Single authoritative manager for floating, retained, and docked body cards.
 */
export class BodyWorkspace {
  activeCard: BodyCard | null = null
  activeSession: BodySession | null = null
  readonly retained = new Map<BodyCard, BodySession>()
  private openGeneration = 0

  constructor(private readonly hooks: BodyWorkspaceHooks) {}

  destroy(): void {
    this.closeAll()
  }

  bumpGeneration(): void {
    this.openGeneration++
  }

  setWritable(writable: boolean): void {
    this.activeCard?.setWritable(writable)
    for (const card of this.retained.keys()) card.setWritable(writable)
  }

  clampFloatingCards(): void {
    const hostW = this.hooks.hostEl.clientWidth
    const hostH = this.hooks.hostEl.clientHeight
    if (!hostW || !hostH) return
    const clampOne = (card: BodyCard): void => {
      if (card.pinned) return
      const curLeft = parseFloat(card.el.style.getPropertyValue('--om-card-left'))
      const curTop = parseFloat(card.el.style.getPropertyValue('--om-card-top'))
      const maxLeft = Math.max(0, hostW - (card.el.offsetWidth || 280))
      const maxTop = Math.max(0, hostH - 44)
      if (Number.isFinite(curLeft)) {
        const nextLeft = Math.max(0, Math.min(maxLeft, curLeft))
        if (nextLeft !== curLeft) card.el.setCssProps({ '--om-card-left': `${nextLeft}px` })
      }
      if (Number.isFinite(curTop)) {
        const nextTop = Math.max(0, Math.min(maxTop, curTop))
        if (nextTop !== curTop) card.el.setCssProps({ '--om-card-top': `${nextTop}px` })
      }
    }
    if (this.activeCard) clampOne(this.activeCard)
    for (const card of this.retained.keys()) clampOne(card)
  }

  async flushAll(): Promise<void> {
    for (const card of this.retained.keys()) await card.flush()
    if (this.activeCard) await this.activeCard.flush()
  }

  async closeActive(): Promise<void> {
    const card = this.activeCard
    if (!card) return
    await card.flush()
    this.retained.delete(card)
    this.hooks.owner.removeChild(card)
    if (this.activeCard === card) {
      this.activeCard = null
      this.activeSession = null
    }
    this.syncDockClass()
    this.hooks.onAfterClose()
  }

  closeAll(): void {
    for (const card of this.retained.keys()) this.hooks.owner.removeChild(card)
    this.retained.clear()
    this.openGeneration++
    if (this.activeCard) this.hooks.owner.removeChild(this.activeCard)
    this.activeCard = null
    this.activeSession = null
    this.syncDockClass()
  }

  syncDockClass(): void {
    let hasPinned = this.activeCard?.pinned === true
    if (!hasPinned) {
      for (const card of this.retained.keys()) {
        if (card.pinned) { hasPinned = true; break }
      }
    }
    this.hooks.hostEl.toggleClass('om-body-pinned', hasPinned)
    this.hooks.onSurfaceChange?.()
  }

  private setCardPinned(card: BodyCard, pinned: boolean): void {
    if (pinned) {
      if (this.activeCard && this.activeCard !== card && this.activeCard.pinned) this.activeCard.setPinned(false)
      for (const other of this.retained.keys()) {
        if (other !== card && other.pinned) other.setPinned(false)
      }
    }
    this.syncDockClass()
  }

  syncAll(tree: MindTree, file: TFile): void {
    if (this.activeCard && this.activeSession) {
      this.syncOne(this.activeCard, this.activeSession, tree, file)
    }
    for (const [card, session] of this.retained) {
      this.syncOne(card, session, tree, file)
    }
  }

  private syncOne(card: BodyCard, session: BodySession, tree: MindTree, file: TFile): void {
    if (session.file !== file || session.writing) return
    const range = rebaseBody(session.base, tree.lines, session.range)
    if (range) {
      session.range = range
      session.base = [...tree.lines]
      card.update(readBody(tree.lines, range))
      return
    }
    const node = [...tree.byId.values()].find(n => n.titleLine === session.range.start - 1 && n.text === session.title)
    if (!card.dirty && node && session.base.slice(0, node.titleLine + 1).every((line, i) => line === tree.lines[i])) {
      session.range = bodyRange(tree, node)
      session.base = [...tree.lines]
      card.update(readBody(tree.lines, session.range))
    } else {
      card.markConflict()
    }
  }

  followSelection(node: MindNode | null): void {
    if (!node || node.depth === 0) return
    if (this.activeCard?.pinned && !this.activeCard.retained &&
        this.activeSession?.range.start !== node.titleLine + 1) {
      void this.open(node, true, false)
    }
  }

  async open(node: MindNode, restore = true, focus = true): Promise<void> {
    const file = this.hooks.file()
    const tree = this.hooks.tree()
    if (!file || !tree || node.depth === 0) return

    for (const [card, session] of this.retained) {
      if (session.file === file && session.range.start === node.titleLine + 1) {
        card.el.parentElement?.appendChild(card.el)
        if (focus) card.el.querySelector('textarea')?.focus({ preventScroll: true })
        return
      }
    }

    const request = ++this.openGeneration
    const nodeId = node.id
    const isNarrow = Platform.isMobile || (this.hooks.hostEl.clientWidth > 0 && this.hooks.hostEl.clientWidth <= 650)
    const wasPinned = isNarrow ? true : (this.activeCard ? this.activeCard.pinned : this.hooks.defaultDocked())

    this.hooks.onBeforeOpen?.()
    if (this.activeCard && !await this.activeCard.flush()) return
    if (this.hooks.file() !== file || !this.hooks.tree() || request !== this.openGeneration) return
    if (!focus && this.hooks.isFocused && !this.hooks.isFocused(nodeId)) return
    const currentTree = this.hooks.tree()!
    const currentNode = currentTree.byId.get(nodeId)
    if (!currentNode || currentNode.depth === 0) return
    node = currentNode

    if (this.activeCard && this.activeSession && this.activeCard.retained) {
      this.activeCard.setPinned(false)
      this.retained.set(this.activeCard, this.activeSession)
    } else if (this.activeCard) {
      this.hooks.owner.removeChild(this.activeCard)
    }
    this.activeCard = null
    this.activeSession = null
    if (!wasPinned) this.syncDockClass()

    const range = bodyRange(currentTree, node)
    const anchor = nodeAnchorPath(node)
    const session: BodySession = {
      file,
      base: [...currentTree.lines],
      range,
      title: node.text,
      anchor,
      writing: false,
    }
    this.activeSession = session

    const source = readBody(session.base, range)
    const drafts = readDraftMap(this.hooks.app, file.path)
    let recovered: BodyDraft | undefined = drafts[anchor]
    if (!recovered) {
      const legacy = readLocalState(this.hooks.app, `outline-mindmap:body-draft:${file.path}:${node.titleLine}`)
      if (legacy && typeof legacy === 'object' && 'text' in legacy && typeof (legacy as BodyDraft).text === 'string') {
        recovered = legacy as BodyDraft
      }
    }
    const draft = restore && recovered && recovered.title === node.text ? recovered.text : undefined
    const startInPreview = Platform.isMobile && source.trim().length > 0 && draft === undefined

    const card = new BodyCard(
      this.hooks.hostEl,
      this.hooks.app,
      file.path,
      node.text,
      source,
      this.hooks.canEdit(),
      {
        draft: value => {
          writeBodyDraft(this.hooks.app, file.path, session.anchor, value === null ? null : {
            text: value,
            title: session.title,
            source: readBody(session.base, session.range),
            updatedAt: Date.now(),
          })
          // Clear legacy line-keyed draft if any.
          writeLocalState(this.hooks.app, `outline-mindmap:body-draft:${file.path}:${node.titleLine}`, null)
        },
        close: () => {
          this.retained.delete(card)
          this.hooks.owner.removeChild(card)
          if (this.activeCard === card) {
            this.activeCard = null
            this.activeSession = null
          }
          this.syncDockClass()
          this.hooks.onAfterClose()
        },
        reload: () => {
          const latest = this.hooks.tree()
          const target = latest && [...latest.byId.values()].find(n => n.titleLine === session.range.start - 1 && n.text === session.title)
          this.retained.delete(card)
          this.hooks.owner.removeChild(card)
          if (this.activeCard === card) {
            this.activeCard = null
            this.activeSession = null
          }
          this.syncDockClass()
          if (target) void this.open(target, false)
          else new Notice(t('body.nodeChanged'))
        },
        write: async value => {
          if (this.hooks.file() !== file || !this.hooks.canEdit()) {
            throw new Error(t('body.locked'))
          }
          const current = await this.hooks.bridge().readText(file)
          const parsed = parse(current, this.hooks.parseOptions())
          const rebased = rebaseBody(session.base, parsed.lines, session.range)
          if (!rebased) throw new Error(t('body.sourceChanged'))
          session.base = parsed.lines
          session.range = rebased
          const plan: EditPlan = bodyPlan(rebased, value)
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
        onDockChange: pinned => this.setCardPinned(card, pinned),
      },
      draft,
      startInPreview,
      this.hooks.getBottomInset,
    )

    this.activeCard = card
    this.hooks.owner.addChild(card)
    card.setPinned(wasPinned)
    this.syncDockClass()

    if (wasPinned && isNarrow && this.hooks.onRevealNode) {
      const revealId = node.id
      const win = this.hooks.hostEl.ownerDocument?.defaultView ?? window
      win.requestAnimationFrame?.(() => {
        if (this.activeCard === card) this.hooks.onRevealNode?.(revealId)
      })
    }

    card.registerDomEvent(card.el, 'pointerdown', () => {
      for (const element of Array.from(this.hooks.hostEl.querySelectorAll<HTMLElement>('.om-body-card'))) {
        element.removeClass('is-front')
      }
      card.el.addClass('is-front')
    })

    if (focus) {
      if (!startInPreview) card.el.querySelector('textarea')?.focus({ preventScroll: true })
      this.hooks.onSelect(node.id)
    }
    if (draft !== undefined && recovered && recovered.source !== source) card.markConflict()

    const anchorEl = Array.from(this.hooks.hostEl.querySelectorAll<HTMLElement>('.om-node'))
      .find(el => el.dataset['nodeId'] === node.id)
    if (anchorEl) {
      const rect = anchorEl.getBoundingClientRect()
      const host = this.hooks.hostEl.getBoundingClientRect()
      const cardW = Math.min(420, Math.max(280, host.width - 24))
      const rightX = rect.right - host.left + 12
      const leftX = rect.left - host.left - cardW - 12
      const targetLeft = rightX + cardW <= host.width - 12
        ? rightX
        : leftX >= 12
          ? leftX
          : Math.max(12, Math.min(rightX, host.width - cardW - 12))
      const maxTop = Math.max(56, host.height - Math.min(300, Math.max(180, Math.round(host.height * 0.55))))
      card.el.setCssProps({
        '--om-card-left': `${Math.max(12, targetLeft)}px`,
        '--om-card-top': `${Math.max(56, Math.min(rect.top - host.top, maxTop))}px`,
      })
    }
  }
}
