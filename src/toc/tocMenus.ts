import { Menu, Notice, type TFile } from 'obsidian'
import { t } from '../i18n'
import type { TocHeading } from './headings'

export interface TocMoreMenuContext {
  headings: readonly TocHeading[]
  collapsedLines: ReadonlySet<number>
  file: TFile | null
  jumpEdge: (edge: 'top' | 'bottom') => void
  toggleCollapseAll: () => void
  openSidebarMindmap: (file: TFile) => Promise<unknown>
  keepOpen: (action: () => void) => () => void
  showProtectedMenu: (menu: Menu, event: MouseEvent) => void
}

export interface TocItemMenuContext {
  file: TFile | null
  collapsedLines: ReadonlySet<number>
  minimalMode: boolean
  hasPreviousAnchor: boolean
  clipboardWrite: (text: string) => Promise<void> | undefined
  focusHeadingInMindmap: (file: TFile, line: number) => Promise<void>
  openSidebarMindmap: (file: TFile) => Promise<unknown>
  toggleBranch: (line: number) => void
  returnToAnchor: () => void
  openStylePopover: () => void
  keepOpen: (action: () => void) => () => void
  showProtectedMenu: (menu: Menu, event: MouseEvent) => void
}

export function openTocMoreMenu(ctx: TocMoreMenuContext, event: MouseEvent): void {
  const menu = new Menu()
  menu.addItem(item => item
    .setTitle(t('toc.scrollTop'))
    .setIcon('arrow-up-to-line')
    .onClick(ctx.keepOpen(() => ctx.jumpEdge('top'))))
  menu.addItem(item => item
    .setTitle(t('toc.scrollBottom'))
    .setIcon('arrow-down-to-line')
    .onClick(ctx.keepOpen(() => ctx.jumpEdge('bottom'))))

  const parents = ctx.headings.filter(h => h.hasChildren)
  if (parents.length > 0) {
    const allCollapsed = parents.every(h => ctx.collapsedLines.has(h.line))
    menu.addSeparator()
    menu.addItem(item => item
      .setTitle(t(allCollapsed ? 'toc.expandAll' : 'toc.collapseAll'))
      .setIcon(allCollapsed ? 'chevrons-up-down' : 'chevrons-down-up')
      .onClick(ctx.keepOpen(() => ctx.toggleCollapseAll())))
  }

  if (ctx.file) {
    const file = ctx.file
    menu.addSeparator()
    menu.addItem(item => item
      .setTitle(t('toc.openMindmap'))
      .setIcon('network')
      .onClick(() => void ctx.openSidebarMindmap(file)))
  }

  ctx.showProtectedMenu(menu, event)
}

export function openTocItemMenu(
  ctx: TocItemMenuContext,
  event: MouseEvent,
  heading: TocHeading,
): void {
  const file = ctx.file
  if (!file) return

  const menu = new Menu()
  menu.addItem(item => item
    .setTitle(t('toc.menuFocusMindmap'))
    .setIcon('crosshair')
    .onClick(() => void ctx.focusHeadingInMindmap(file, heading.line)))
  menu.addItem(item => item
    .setTitle(t('toc.menuOpenMindmap'))
    .setIcon('network')
    .onClick(() => void ctx.openSidebarMindmap(file)))

  menu.addSeparator()
  menu.addItem(item => item
    .setTitle(t('toc.menuCopyLink'))
    .setIcon('link')
    .onClick(ctx.keepOpen(() => {
      const text = `[[${file.basename}#${heading.plainText}]]`
      void ctx.clipboardWrite(text)?.then(
        () => new Notice(t('notice.copiedHeadingLink')),
        () => undefined,
      )
    })))
  menu.addItem(item => item
    .setTitle(t('toc.menuCopyTitle'))
    .setIcon('copy')
    .onClick(ctx.keepOpen(() => {
      void ctx.clipboardWrite(heading.plainText)?.then(
        () => new Notice(t('notice.copiedHeadingTitle')),
        () => undefined,
      )
    })))

  if (heading.hasChildren) {
    const collapsed = ctx.collapsedLines.has(heading.line)
    menu.addSeparator()
    menu.addItem(item => item
      .setTitle(t(collapsed ? 'toc.menuExpand' : 'toc.menuCollapse'))
      .setIcon(collapsed ? 'chevrons-up-down' : 'chevrons-down-up')
      .onClick(ctx.keepOpen(() => ctx.toggleBranch(heading.line))))
  }

  if (ctx.minimalMode) {
    if (ctx.hasPreviousAnchor) {
      menu.addSeparator()
      menu.addItem(item => item
        .setTitle(t('toc.returnAnchor'))
        .setIcon('undo-2')
        .onClick(ctx.keepOpen(() => ctx.returnToAnchor())))
    }
    menu.addSeparator()
    menu.addItem(item => item
      .setTitle(t('toc.appearance'))
      .setIcon('palette')
      .onClick(ctx.keepOpen(() => ctx.openStylePopover())))
  }

  ctx.showProtectedMenu(menu, event)
}
