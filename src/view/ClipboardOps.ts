import type { App } from 'obsidian'
import { copyBranches, pastePlan, selectedBranches } from '../core/clipboard'
import { removeSubtree } from '../core/tree'
import type { EditPlan, MindNode, MindTree, ParseOptions } from '../core/types'
import { t } from '../i18n'

export interface ClipboardState {
  text: string
  path: string
}

let sharedClipboard: ClipboardState | null = null

export function rebaseClipboardLinks(app: App, text: string, source: string, target: string): string {
  let fence: string | null = null
  return text.split('\n').map(line => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (marker) {
      if (!fence) fence = marker
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null
      return line
    }
    if (fence) return line
    return line.replace(
      /(`+)([^`]*?)\1|!?\[\[([^\]]+)\]\]|!?\[([^\]]*)\]\(([^\s)]+)\)/g,
      (all, ticks: string | undefined, _code: string, wiki: string | undefined, alias: string, url: string) => {
        if (ticks) return all
        const raw = wiki?.split('|')[0] ?? url
        if (!raw || /^(?:[a-z]+:|#|\/)/i.test(raw)) return all
        const hash = raw.indexOf('#')
        const link = hash < 0 ? raw : raw.slice(0, hash)
        const subpath = hash < 0 ? '' : raw.slice(hash)
        let decoded = link
        try { decoded = decodeURIComponent(link) } catch { return all }
        const file = app.metadataCache.getFirstLinkpathDest(decoded, source)
        if (!file) return all
        const caption = wiki?.includes('|') ? wiki.slice(wiki.indexOf('|') + 1) : wiki ? undefined : alias
        return (all.startsWith('!') ? '!' : '') + app.fileManager.generateMarkdownLink(file, target, subpath, caption)
      },
    )
  }).join('\n')
}

export interface ClipboardHooks {
  app: App
  docWindow: () => Window
  filePath: () => string | null
  tree: () => MindTree | null
  selection: () => ReadonlySet<string>
  selectedNode: () => MindNode | null
  canEdit: () => boolean
  parseOptions: () => ParseOptions
  applyEdit: (plan: EditPlan) => void
  onError: (err: unknown) => void
}

export async function runClipboardAction(
  hooks: ClipboardHooks,
  action: 'c' | 'x' | 'v',
  sibling = false,
): Promise<void> {
  const tree = hooks.tree()
  const path = hooks.filePath()
  if (!tree || !path) return
  const nav = hooks.docWindow().navigator
  try {
    if (action === 'c' || action === 'x') {
      const sel = hooks.selection()
      // Level-0 decorative doc root only supports copying its note title, never subtree cut/copy.
      const nonRootIds = new Set([...sel].filter(id => id !== tree.root.id))
      if (action === 'c' && sel.size === 1 && sel.has(tree.root.id)) {
        await nav.clipboard.writeText(tree.root.text)
        return
      }
      if (action === 'x' && !hooks.canEdit()) return
      const nodes = selectedBranches(tree, nonRootIds)
      if (!nodes.length) return
      const text = copyBranches(tree, nonRootIds)
      await nav.clipboard.writeText(text)
      sharedClipboard = { text, path }
      if (action === 'x') {
        if (hooks.filePath() !== path || hooks.tree() !== tree) {
          throw new Error(t('clipboard.updatedCopied'))
        }
        hooks.applyEdit(removeSubtree(tree, nodes.map(n => n.id)))
      }
      return
    }

    if (!hooks.canEdit()) return
    const selected = hooks.selectedNode()
    const target = selected && selected.depth === 0 ? null : selected
    const text = await nav.clipboard.readText()
    if (!text.trim()) return
    if (hooks.filePath() !== path || hooks.tree() !== tree) {
      throw new Error(t('clipboard.updatedReapply'))
    }
    if (!hooks.canEdit()) return
    const content = sharedClipboard?.text === text && sharedClipboard.path !== path
      ? rebaseClipboardLinks(hooks.app, text, sharedClipboard.path, path)
      : text
    const plan = pastePlan(tree, target, content, hooks.parseOptions(), selected?.depth === 0 ? false : sibling)
    if (selected && !sibling && selected.depth > 0) selected.collapsed = false
    hooks.applyEdit(plan)
  } catch (error) {
    hooks.onError(error)
  }
}
