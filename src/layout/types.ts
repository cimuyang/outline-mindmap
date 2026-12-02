/**
 * Layout layer types. Zero obsidian or DOM dependency.
 */

import type { MindNode } from '../core/types'

export interface Size {
  w: number
  h: number
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export type LayoutDirection = 'right' | 'left' | 'both'
export type BranchStyle = 'straight' | 'curve' | 'elbow'

export interface LayoutOptions {
  direction: LayoutDirection
  /** Horizontal gap from parent outer edge to child near edge. */
  hGap: number
  /** Vertical gap between sibling subtrees. */
  vGap: number
  /** Vertical gap between top-level roots. */
  rootGap: number
  /** Measure a node's rendered box size. */
  measure: (node: MindNode) => Size
  /** When true, render tree.root (Level-0 note title) as the single top root. */
  includeRoot?: boolean
  /** When set, isolate layout to this single node and its descendants (Focus Mode). */
  focusRootId?: string | null
}

export const DEFAULT_LAYOUT: Omit<LayoutOptions, 'measure'> = {
  direction: 'right',
  hGap: 48,
  vGap: 12,
  rootGap: 40,
}

/** nodeId -> Box. Descendants of collapsed nodes are omitted. */
export type LayoutResult = Map<string, Box>
