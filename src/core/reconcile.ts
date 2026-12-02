/**
 * Node identity stability across re-parses.
 * Zero obsidian dependency.
 */

import type { MindNode, MindTree } from './types'

const SIMILAR_THRESHOLD = 0.5

export interface CrossParentHint {
  movedId: string
  parentId: string | null
  index: number
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length

  let prev = new Array<number>(b.length + 1)
  let cur = new Array<number>(b.length + 1)
  for (let j = 0; j <= b.length; j++) prev[j] = j

  for (let i = 1; i <= a.length; i++) {
    cur[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min((cur[j - 1] ?? 0) + 1, (prev[j] ?? 0) + 1, (prev[j - 1] ?? 0) + cost)
    }
    const t = prev
    prev = cur
    cur = t
  }
  return prev[b.length] ?? 0
}

function isSimilar(a: string, b: string): boolean {
  const max = Math.max(a.length, b.length)
  if (max === 0) return true
  if (Math.abs(a.length - b.length) / max >= SIMILAR_THRESHOLD) return false
  return editDistance(a, b) / max < SIMILAR_THRESHOLD
}

function matchChildren(
  oldChildren: MindNode[],
  newChildren: MindNode[],
  skipOld?: ReadonlySet<MindNode>,
  skipNew?: ReadonlySet<MindNode>,
): Map<MindNode, MindNode> {
  const pairs = new Map<MindNode, MindNode>()
  const usedOld = new Set<MindNode>()

  const exact = (key: (node: MindNode) => string): void => {
    const buckets = new Map<string, { nodes: MindNode[]; index: number }>()
    for (const old of oldChildren) {
      if (usedOld.has(old) || skipOld?.has(old)) continue
      const k = key(old), bucket = buckets.get(k)
      if (bucket) bucket.nodes.push(old); else buckets.set(k, { nodes: [old], index: 0 })
    }
    for (const node of newChildren) {
      if (pairs.has(node) || skipNew?.has(node)) continue
      const bucket = buckets.get(key(node)), old = bucket?.nodes[bucket.index]
      if (old && bucket) { bucket.index++; pairs.set(node, old); usedOld.add(old) }
    }
  }
  exact(node => `${node.kind}\0${node.text}`)
  exact(node => node.text)
  for (let i = 0; i < newChildren.length; i++) {
    const node = newChildren[i]!, old = oldChildren[i]
    if (old && !pairs.has(node) && !skipNew?.has(node) && !usedOld.has(old) && !skipOld?.has(old) && isSimilar(old.text, node.text)) {
      pairs.set(node, old); usedOld.add(old)
    }
  }

  return pairs
}

function maxIdNumber(tree: MindTree): number {
  let max = 0
  for (const id of tree.byId.keys()) {
    const m = /^n(\d+)$/.exec(id)
    if (m) max = Math.max(max, Number(m[1]))
  }
  return max
}

export function reconcile(
  oldTree: MindTree | null,
  newTree: MindTree,
  hint?: CrossParentHint,
): MindTree {
  if (!oldTree) return newTree

  let counter = maxIdNumber(oldTree)
  const nextId = (): string => `n${++counter}`

  // Optional explicit cross-parent move hint (drag / promote / demote):
  // maps the moved node to its exact target position before normal sibling matching
  // so its ID, descendant IDs, collapsed states, and layout motion stay intact.
  const preMatchedNew = new Map<MindNode, MindNode>()
  const skipOld = new Set<MindNode>()
  const skipNew = new Set<MindNode>()
  if (hint) {
    const oldMoved = oldTree.byId.get(hint.movedId)
    const oldParentId = oldMoved?.parent && oldMoved.parent.depth > 0 ? oldMoved.parent.id : null
    if (oldMoved && oldParentId !== hint.parentId) {
      const targetParent = hint.parentId === null ? newTree.root : findNewParent(oldTree, newTree, hint.parentId)
      const newMoved = targetParent?.children[hint.index]
      if (newMoved && newMoved.text === oldMoved.text) {
        preMatchedNew.set(newMoved, oldMoved)
        skipOld.add(oldMoved)
        skipNew.add(newMoved)
      }
    }
  }

  newTree.byId.clear()
  newTree.root.id = oldTree.root.id
  newTree.root.collapsed = oldTree.root.collapsed

  const walk = (oldNode: MindNode | null, newNode: MindNode): void => {
    const pairs = oldNode ? matchChildren(oldNode.children, newNode.children, skipOld, skipNew) : null
    for (const child of newNode.children) {
      const matched = preMatchedNew.get(child) ?? pairs?.get(child) ?? null
      if (matched) {
        child.id = matched.id
        child.collapsed = matched.collapsed
      } else {
        child.id = nextId()
      }
      newTree.byId.set(child.id, child)
      walk(matched, child)
    }
  }
  walk(oldTree.root, newTree.root)

  return newTree
}

function findNewParent(oldTree: MindTree, newTree: MindTree, oldParentId: string): MindNode | null {
  const chain: MindNode[] = []
  let cur = oldTree.byId.get(oldParentId)
  while (cur && cur.depth > 0) {
    chain.push(cur)
    cur = cur.parent ?? undefined
  }
  chain.reverse()
  let parent = newTree.root
  for (const step of chain) {
    const match = matchChildren(step.parent?.children ?? [], parent.children).entries()
    let found: MindNode | null = null
    for (const [newChild, oldChild] of match) {
      if (oldChild === step) { found = newChild; break }
    }
    if (!found) return null
    parent = found
  }
  return parent
}
