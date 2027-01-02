import { Menu, Platform } from 'obsidian'
import type { MindNode, MindTree } from '../core/types'
import { t } from '../i18n'
import { descendantCount } from '../layout'

export interface MenuPosition {
  clientX: number
  clientY: number
}

export interface ContextMenuHooks {
  tree: () => MindTree | null
  selection: () => ReadonlySet<string>
  canEdit: () => boolean
  forcedLock: () => boolean
  locked: () => boolean
  hasVisibleNote: () => boolean
  nodeBodyEnabled: () => boolean
  bodyDefaultInline?: () => boolean
  allBodiesExpanded?: () => boolean
  isInlineExpanded?: (id: string) => boolean
  onToggleAllBodies?: () => void
  onToggleInlineBody?: (node: MindNode) => void
  listNodesEnabled: () => boolean
  orderedListNodesEnabled: () => boolean
  headingLevel: () => number
  canMoveBranch: (action: string) => boolean
  onNewHeading: (level: number) => void
  onBeginRename: (id: string) => void
  onBeginChild: (parentId: string, marker?: '1.' | '-') => void
  onBeginSibling: (refId: string) => void
  onOpenBody: (node: MindNode) => void
  onMoveBranch: (action: string) => void
  onFocusBranch: (id: string) => void
  onToggleCollapse: (node: MindNode) => void
  onJumpToNote: (line: number) => void
  onClipboard: (action: 'c' | 'x' | 'v', sibling?: boolean) => void
  onCopyTitle: (text: string) => void
  onDeleteSelected: () => void
  onFit: () => void
  onExpandAll: (expand: boolean) => void
  onChooseLevel: (level: number) => void
  onOpenStyle: () => void
  onToggleLock: () => void
  onOpenAsNote: () => void
  onHistory?: (dir: 'undo' | 'redo') => void
}

function showMenuAt(menu: Menu, pos: MenuPosition): void {
  if ('preventDefault' in pos) menu.showAtMouseEvent(pos as MouseEvent)
  else menu.showAtPosition({ x: pos.clientX, y: pos.clientY })
}

function addSubmenu(item: import('obsidian').MenuItem, pos: MenuPosition): Menu {
  const nested = item as typeof item & { setSubmenu?: () => Menu }
  const sub = !Platform.isMobile ? nested.setSubmenu?.() : undefined
  if (sub) return sub
  const fallback = new Menu()
  item.onClick(() => fallback.showAtPosition({ x: pos.clientX, y: pos.clientY }))
  return fallback
}

function hasCollapsedNodes(tree: MindTree): boolean {
  if (tree.root.collapsed) return true
  for (const n of tree.byId.values()) {
    if (n.collapsed || n.viewHidden) return true
  }
  return false
}

export function showCanvasMenu(
  event: MouseEvent,
  nodeId: string | undefined,
  hooks: ContextMenuHooks,
): void {
  event.preventDefault()
  showCanvasMenuAt(event, nodeId, hooks)
}

export function showCanvasMenuAt(
  pos: MenuPosition,
  nodeId: string | undefined,
  hooks: ContextMenuHooks,
): void {
  const tree = hooks.tree()
  if (!tree) return

  const menu = new Menu()
  const editable = hooks.canEdit()
  const target = !nodeId ? undefined : (nodeId === tree.root.id ? tree.root : tree.byId.get(nodeId))

  // 1. Blank canvas menu
  if (!target) {
    menu.addItem(item => item
      .setTitle(t('menu.newH1'))
      .setIcon('heading-1')
      .setDisabled(!editable)
      .onClick(() => hooks.onNewHeading(1)))

    menu.addItem(item => {
      item.setTitle(t('menu.newHeadingLevel')).setIcon('heading').setDisabled(!editable)
      const sub = addSubmenu(item, pos)
      const levelKeys = ['menu.heading1', 'menu.heading2', 'menu.heading3', 'menu.heading4', 'menu.heading5', 'menu.heading6'] as const
      for (let lvl = 1; lvl <= 6; lvl++) {
        sub.addItem(entry => entry
          .setTitle(t('menu.headingLevelItem', lvl, t(levelKeys[lvl - 1]!)))
          .onClick(() => hooks.onNewHeading(lvl)))
      }
    })

    menu.addItem(item => item
      .setTitle(t('menu.pasteNewBranch'))
      .setIcon('clipboard-paste')
      .setDisabled(!editable)
      .onClick(() => hooks.onClipboard('v')))

    if (editable && hooks.onHistory) {
      const onHistory = hooks.onHistory
      menu.addSeparator()
      menu.addItem(item => item.setTitle(t('menu.undo')).setIcon('undo-2').onClick(() => onHistory('undo')))
      menu.addItem(item => item.setTitle(t('menu.redo')).setIcon('redo-2').onClick(() => onHistory('redo')))
    }

    menu.addSeparator()
    menu.addItem(item => item.setTitle(t('tool.fit')).setIcon('maximize').onClick(() => hooks.onFit()))
    const hasCollapsed = hasCollapsedNodes(tree)
    menu.addItem(item => item
      .setTitle(t(hasCollapsed ? 'tool.expand' : 'tool.collapse'))
      .setIcon(hasCollapsed ? 'chevrons-up-down' : 'chevrons-down-up')
      .onClick(() => hooks.onExpandAll(hasCollapsed)))

    menu.addItem(item => {
      item.setTitle(t('menu.headingRange')).setIcon('layers')
      const sub = addSubmenu(item, pos)
      sub.addItem(entry => entry
        .setTitle(t('menu.allLevels'))
        .setChecked(hooks.headingLevel() === 0)
        .onClick(() => hooks.onChooseLevel(0)))
      sub.addSeparator()
      for (let lvl = 1; lvl <= 6; lvl++) {
        sub.addItem(entry => entry
          .setTitle(t('command.level', lvl))
          .setChecked(hooks.headingLevel() === lvl)
          .onClick(() => hooks.onChooseLevel(lvl)))
      }
    })

    menu.addSeparator()
    if (hooks.nodeBodyEnabled() && hooks.onToggleAllBodies) {
      const expanded = hooks.allBodiesExpanded?.() ?? false
      menu.addItem(item => item
        .setTitle(t(expanded ? 'menu.collapseAllBodies' : 'menu.expandAllBodies'))
        .setIcon(expanded ? 'chevrons-down-up' : 'sticky-note')
        .onClick(() => hooks.onToggleAllBodies?.()))
    }
    menu.addItem(item => item.setTitle(t('tool.style')).setIcon('palette').onClick(() => hooks.onOpenStyle()))
    menu.addItem(item => item
      .setTitle(t(hooks.locked() ? 'tool.unlock' : 'tool.lock'))
      .setIcon(hooks.locked() ? 'lock-open' : 'lock')
      .setDisabled(hooks.forcedLock())
      .onClick(() => hooks.onToggleLock()))
    menu.addItem(item => item.setTitle(t('menu.openAsNote')).setIcon('file-text').onClick(() => hooks.onOpenAsNote()))
    showMenuAt(menu, pos)
    return
  }

  const selection = hooks.selection()

  // 2. Multi-selection menu (2+ nodes)
  if (selection.size > 1) {
    const count = selection.size
    menu.addItem(item => item.setTitle(t('menu.copySelected', count)).setIcon('copy').onClick(() => hooks.onClipboard('c')))
    menu.addItem(item => item.setTitle(t('menu.cutSelected', count)).setIcon('scissors').setDisabled(!editable).onClick(() => hooks.onClipboard('x')))
    menu.addSeparator()
    menu.addItem(item => item.setTitle(t('menu.deleteSelected', count)).setIcon('trash-2').setDisabled(!editable).onClick(() => hooks.onDeleteSelected()))
    showMenuAt(menu, pos)
    return
  }

  // 3. Level-0 Decorative Document Root menu
  if (target.depth === 0) {
    menu.addItem(item => item.setTitle(t('menu.newH1')).setIcon('plus').setDisabled(!editable).onClick(() => hooks.onNewHeading(1)))
    menu.addItem(item => item.setTitle(t('menu.pasteAsH1')).setIcon('clipboard-paste').setDisabled(!editable).onClick(() => hooks.onClipboard('v')))
    menu.addSeparator()
    const hasCollapsed = target.collapsed || hasCollapsedNodes(tree)
    menu.addItem(item => item
      .setTitle(t(hasCollapsed ? 'tool.expand' : 'tool.collapse'))
      .setIcon(hasCollapsed ? 'chevrons-up-down' : 'chevrons-down-up')
      .onClick(() => hooks.onExpandAll(hasCollapsed)))
    menu.addItem(item => item.setTitle(t('menu.copyNoteTitle')).setIcon('copy').onClick(() => hooks.onCopyTitle(target.text)))
    menu.addItem(item => item.setTitle(t('tool.fit')).setIcon('maximize').onClick(() => hooks.onFit()))
    showMenuAt(menu, pos)
    return
  }

  // 4. Single node menu (cleanly grouped, no buried "More" drawer)
  menu.addItem(item => item.setTitle(t('menu.editTitle')).setIcon('pencil').setDisabled(!editable).onClick(() => hooks.onBeginRename(target.id)))
  if (hooks.nodeBodyEnabled()) {
    if (hooks.onToggleInlineBody) {
      const expanded = hooks.isInlineExpanded?.(target.id) ?? false
      menu.addItem(item => item
        .setTitle(t(expanded ? 'menu.inlineCollapse' : 'menu.inlineExpand'))
        .setIcon(expanded ? 'chevron-up' : 'sticky-note')
        .onClick(() => hooks.onToggleInlineBody?.(target)))
      if (!(hooks.bodyDefaultInline?.())) {
        menu.addItem(item => item
          .setTitle(t('menu.body'))
          .setIcon('file-text')
          .onClick(() => hooks.onOpenBody(target)))
      }
    } else {
      menu.addItem(item => item
        .setTitle(t('menu.body'))
        .setIcon('file-text')
        .onClick(() => hooks.onOpenBody(target)))
    }
  }
  menu.addItem(item => item.setTitle(t('menu.addChild')).setIcon('corner-down-right').setDisabled(!editable).onClick(() => hooks.onBeginChild(target.id)))
  menu.addItem(item => item.setTitle(t('menu.addSibling')).setIcon('plus').setDisabled(!editable).onClick(() => hooks.onBeginSibling(target.id)))
  if (hooks.listNodesEnabled() || hooks.orderedListNodesEnabled()) {
    menu.addItem(item => {
      item.setTitle(t('menu.addListChild')).setIcon('list').setDisabled(!editable)
      const sub = addSubmenu(item, pos)
      if (hooks.listNodesEnabled()) {
        sub.addItem(entry => entry.setTitle(t('menu.addUnordered')).onClick(() => hooks.onBeginChild(target.id, '-')))
      }
      if (hooks.orderedListNodesEnabled()) {
        sub.addItem(entry => entry.setTitle(t('menu.addOrdered')).onClick(() => hooks.onBeginChild(target.id, '1.')))
      }
    })
  }

  menu.addSeparator()
  menu.addItem(item => {
    item.setTitle(t('menu.moveBranch')).setIcon('arrow-up-down').setDisabled(!editable)
    const sub = addSubmenu(item, pos)
    for (const [act, key] of [
      ['move-up', 'menu.moveUp'],
      ['move-down', 'menu.moveDown'],
      ['move-promote', 'menu.movePromote'],
      ['move-demote', 'menu.moveDemote'],
    ] as const) {
      sub.addItem(entry => entry
        .setTitle(t(key))
        .setDisabled(!hooks.canMoveBranch(act))
        .onClick(() => hooks.onMoveBranch(act)))
    }
  })
  menu.addItem(item => item.setTitle(t('menu.focusBranch')).setIcon('focus').onClick(() => hooks.onFocusBranch(target.id)))
  if (target.children.length > 0) {
    menu.addItem(item => item
      .setTitle(t(target.collapsed ? 'menu.expandBranch' : 'menu.collapseBranch'))
      .setIcon(target.collapsed ? 'chevrons-up-down' : 'chevrons-down-up')
      .onClick(() => hooks.onToggleCollapse(target)))
  }
  if (hooks.hasVisibleNote()) {
    menu.addItem(item => item.setTitle(t('menu.jumpToNote')).setIcon('locate-fixed').onClick(() => hooks.onJumpToNote(target.titleLine)))
  }

  menu.addSeparator()
  menu.addItem(item => item.setTitle(t('menu.copy')).setIcon('copy').onClick(() => hooks.onClipboard('c')))
  menu.addItem(item => item.setTitle(t('menu.cut')).setIcon('scissors').setDisabled(!editable).onClick(() => hooks.onClipboard('x')))
  menu.addItem(item => {
    item.setTitle(t('menu.paste')).setIcon('clipboard-paste').setDisabled(!editable)
    const sub = addSubmenu(item, pos)
    sub.addItem(entry => entry.setTitle(t('menu.pasteAsChild')).onClick(() => hooks.onClipboard('v', false)))
    sub.addItem(entry => entry.setTitle(t('menu.pasteAsSibling')).onClick(() => hooks.onClipboard('v', true)))
  })
  menu.addItem(item => item.setTitle(t('menu.copyTitle')).setIcon('type').onClick(() => hooks.onCopyTitle(target.text)))

  menu.addSeparator()
  const desc = descendantCount(target)
  menu.addItem(item => item
    .setTitle(desc > 0 ? t('menu.deleteWithChildren', desc) : t('menu.delete'))
    .setIcon('trash-2')
    .setDisabled(!editable)
    .onClick(() => hooks.onDeleteSelected()))

  showMenuAt(menu, pos)
}
