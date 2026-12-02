import type { MindNode, MindTree } from './types'

export function showHeadingLevel(tree: MindTree, level: number): void {
  for (const n of tree.byId.values()) {
    n.viewHidden = n.parent !== tree.root && (n.kind === 'list' || n.depth > level)
    n.collapsed = n.children.length > 0 && n.children.every(c => c.kind === 'list' || c.depth > level)
  }
}

export function clearHeadingFilter(tree: MindTree): void {
  for (const n of tree.byId.values()) delete n.viewHidden
}

/**
 * Non-destructive heading level filter: keeps a per-branch local-reveal override set
 * so expanding one node during a level filter only expands that node's direct children
 * instead of wiping out the active filter or destroying manual fold state elsewhere.
 */
export function applyHeadingFilter(
  tree: MindTree,
  level: number,
  revealedIds: ReadonlySet<string>,
  manualCollapsed: ReadonlySet<string>,
): void {
  const walk = (node: MindNode, parentRevealed: boolean): void => {
    const isTop = node.parent === tree.root
    const within = isTop || (node.kind === 'heading' && node.depth <= level)
    node.viewHidden = !(within || parentRevealed)
    if (node.children.length === 0) {
      node.collapsed = false
      return
    }
    const showChildrenLocally = revealedIds.has(node.id)
    const manual = manualCollapsed.has(node.id)
    if (within) {
      // Visible heading within limit: collapsed if user manually folded it, OR if all children would be hidden and not locally revealed.
      const allFiltered = node.children.every(c => c.kind === 'list' || c.depth > level)
      node.collapsed = manual || (allFiltered && !showChildrenLocally)
    } else if (parentRevealed) {
      // Temporarily revealed direct child beyond limit: keep collapsed by default unless explicitly revealed.
      node.collapsed = !showChildrenLocally
    } else {
      node.collapsed = true
    }
    for (const c of node.children) walk(c, !node.collapsed && showChildrenLocally)
  }
  for (const top of tree.root.children) walk(top, false)
}
