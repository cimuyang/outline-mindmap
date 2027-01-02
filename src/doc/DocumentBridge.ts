/**
 * 唯一接触 Obsidian 文件 API 的地方。见 操作手册.md 第 4.2、4.4 节。
 *
 * 职责：
 * - 把 EditPlan 写回文件，按「是否在编辑器中打开」选择写入路径
 * - 防回环：区分「自己写的」与「用户敲的」
 * - 文件变更 → 16ms 防抖 + rAF 合并 → 回调
 *
 * 不做解析、不做渲染、不持有树。
 */

import {
  MarkdownView,
  TFile,
  type App,
  type Component,
  type Editor,
} from 'obsidian'
import { applyPlan as applyPlanToLines } from '../core/editplan'
import { joinLines, splitLines } from '../core/parser'
import type { EditPlan } from '../core/types'
import { t } from '../i18n'
import { planToChanges } from './changes'
import { cmOf, NoteRevealer } from './reveal'
import { FileHistory, type HistoryDirection } from './FileHistory'

export interface DocumentChange {
  file: TFile
  text: string
  /** true 表示这次变更是本插件自己写进去的，视图可以据此跳过滚动 / 抢焦点之类的副作用。 */
  selfOriginated: boolean
}

/** FNV-1a 32-bit over LF-normalized text so Windows CRLF files match CM6 LF editor.getValue(). */
function hashText(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    if (ch === 13 && text.charCodeAt(i + 1) === 10) continue
    h ^= ch
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** 防抖窗口。不要改成 setTimeout(300)——那是肉眼可见的延迟。 */
const DEBOUNCE_MS = 16
/** 待确认的自写 hash 保留条数。一个防抖窗口内最多也就连打这么几次。 */
const PENDING_LIMIT = 16

export class DocumentBridge {
  private file: TFile | null = null
  private timer: number | null = null
  private frame: number | null = null
  /**
   * 本插件刚写进去的内容的 hash。
   *
   * 是【一串】而不是一个：M5 的连续按键会在一次防抖窗口里连着写好几次，
   * 只记最后一次的话，前几次的回声会被当成「用户改的」，把视图打回旧状态。
   */
  private pending: { path: string; hashes: number[] } | null = null
  private readonly revealer: NoteRevealer
  private readonly unsubscribeHistory: () => void
  private changeVersion = 0

  constructor(
    private readonly app: App,
    private readonly onChange: (change: DocumentChange) => void,
    private readonly history = new FileHistory<TFile>(),
    private readonly canWrite: (file: TFile) => boolean = () => true,
    private readonly getWindow: () => Window = () => window,
  ) {
    this.revealer = new NoteRevealer(app)
    this.unsubscribeHistory = history.subscribe((file, text) => {
      if (this.file !== file) return
      this.changeVersion++
      this.pending = null
      this.onChange({ file, text, selfOriginated: false })
    })
  }

  /**
   * 注册文件监听。交给 owner.registerEvent 托管，owner 卸载时自动解绑。
   *
   * owner 一般是【视图】而不是插件——视图关掉监听就该跟着没，挂在插件上会一直留到卸载插件。
   */
  start(owner: Component): void {
    owner.registerEvent(
      this.app.workspace.on('editor-change', (_editor, info) => {
        if (info.file) this.schedule(info.file)
      }),
    )
    owner.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (f instanceof TFile) this.schedule(f)
      }),
    )
  }

  /** 设定当前关注的文件；其余文件的变更一律忽略。 */
  setFile(file: TFile | null): void {
    this.changeVersion++
    this.file = file
    this.cancelScheduled()
    this.pending = null
    // 换笔记了，上一篇里的高亮该跟着走
    this.clearHighlight()
  }

  /** 事件监听由 owner.registerEvent 托管，这里清掉未触发的定时器和残留的高亮。 */
  dispose(): void {
    this.changeVersion++
    this.unsubscribeHistory()
    this.cancelScheduled()
    this.clearHighlight()
  }

  // ── 写入（第 4.4 节）────────────────────────────────────────

  /**
   * 应用一个 EditPlan。
   *
   * `base` 是生成 plan 时的行快照（`MindTree.lines`）。写入前会逐行核对被触及的范围
   * 是否仍与 base 一致——不一致说明文件在别处被改过，行号已失效，此时【放弃写入并抛错】，
   * 宁可让用户重来一次，也绝不按错的行号动他的笔记。
   *
   * @param reveal 写完之后把编辑器滚到这一行并高亮（0-based，写入【之后】的行号）。
   *   不传就不滚。见 `revealAfterWrite` 里的陷阱 16。
   */
  async applyPlan(
    file: TFile,
    base: string[],
    plan: EditPlan,
    eol: '\n' | '\r\n',
    reveal?: number,
  ): Promise<void> {
    if (plan.length === 0) return
    this.changeVersion++

    // 排队：`vault.process` 是异步的，两次写入撞在一起时后一次的 base 会失效。
    // 视图那边是同步连打的（连按 10 次回车），这条队列是它的安全网。
    try {
      await this.history.run(file, () => this.write(file, base, plan, eol, reveal))
    } catch (err) {
      this.pending = null
      throw err
    }
  }

  private async write(
    file: TFile,
    base: string[],
    plan: EditPlan,
    eol: '\n' | '\r\n',
    reveal?: number,
  ): Promise<void> {
    this.assertWritable(file)
    const nextText = joinLines(applyPlanToLines(base, plan), eol)
    this.remember(file, hashText(nextText))

    const editor = this.editorFor(file)
    if (editor) {
      this.history.clear(file)
      const current = splitLines(editor.getValue())
      assertUnchanged(base, current)
      // 一个用户操作 = 一个事务，保证 Ctrl+Z 一次撤销（陷阱 15）
      const changes = planToChanges(current, plan, eol)
      const cm = cmOf(editor)
      if (reveal === undefined && cm && typeof cm.scrollSnapshot === 'function') {
        const position = (pos: { line: number; ch: number }): number => cm.state.doc.line(pos.line + 1).from + pos.ch
        const mapped = cm.state.changes(changes.map(change => ({
          from: position(change.from), to: position(change.to), insert: change.text,
        })))
        cm.dispatch({ changes: mapped, effects: cm.scrollSnapshot().map(mapped) ?? [], scrollIntoView: false })
      } else editor.transaction({ changes })
      this.revealAfterWrite(file, editor, reveal)
      return
    }

    let before = ''
    let after = ''
    await this.app.vault.process(file, (data) => {
      this.assertWritable(file)
      // An editor may have opened while the asynchronous file operation waited.
      if (this.editorFor(file)) throw new Error(t('error.editorOpened'))
      const current = splitLines(data)
      if (base.length !== current.length || base.some((line, i) => line !== current[i])) {
        throw new Error(t('error.fileChangedCancel'))
      }
      before = data
      after = joinLines(applyPlanToLines(current, plan), eol)
      return after
    })
    this.history.record(file, before, after)
  }

  /**
   * Editor-owned history stays in the editor. File history is shared and serialized
   * with edits; exact-content checks prevent undo from overwriting external changes.
   */
  historyStep(file: TFile, direction: HistoryDirection): Promise<'ok' | 'empty' | 'conflict'> {
    return this.history.run(file, async () => {
      this.assertWritable(file)
      const editor = this.editorFor(file)
      if (editor) {
        this.history.clear(file)
        if (direction === 'undo') editor.undo()
        else editor.redo()
        this.pending = null
        this.history.publish(file, editor.getValue())
        return 'ok'
      }
      const entry = this.history.peek(file, direction)
      if (!entry) return 'empty'
      const expected = direction === 'undo' ? entry.after : entry.before
      const replacement = direction === 'undo' ? entry.before : entry.after
      let conflict = false
      await this.app.vault.process(file, (data) => {
        this.assertWritable(file)
        if (this.editorFor(file) || data !== expected) {
          conflict = true
          return data
        }
        return replacement
      })
      this.pending = null
      if (conflict) {
        this.history.clear(file)
        this.history.publish(file, await this.readText(file))
        return 'conflict'
      }
      this.history.commit(file, direction, entry)
      this.history.publish(file, replacement)
      return 'ok'
    })
  }

  /** 记住刚写出去的内容 hash。只留最近几条，够覆盖一个防抖窗口里的连打就行。 */
  private remember(file: TFile, hash: number): void {
    if (!this.pending || this.pending.path !== file.path) {
      this.pending = { path: file.path, hashes: [] }
    }
    this.pending.hashes.push(hash)
    if (this.pending.hashes.length > PENDING_LIMIT) this.pending.hashes.shift()
  }

  /**
   * 读取文件当前内容——用于【变更事件之后】（editor-change / modify、重新解析、写失败重同步）。
   *
   * 编辑器里的内容可能尚未落盘，此时必须读编辑器——`cachedRead` 会读到旧的。
   * 叶子被延迟卸载时没有编辑器，读磁盘就是对的：Obsidian 卸载视图前会先落盘。
   *
   * 【刚切到一篇笔记时不要用它，用 `loadText`】（issue #5）。
   */
  async readText(file: TFile): Promise<string> {
    const editor = this.editorFor(file)
    return editor ? editor.getValue() : await this.app.vault.cachedRead(file)
  }

  /** Recovery must wait for already queued edits before replacing the optimistic tree. */
  settledText(file: TFile): Promise<string> {
    return this.history.run(file, () => this.readText(file))
  }

  /**
   * 读取文件内容——用于【刚切到这篇笔记】的首次装入。只读磁盘，不看编辑器。
   *
   * 切换笔记时 Obsidian 先把 `view.file` 改成新的一篇，再异步读盘、装进编辑器；而
   * `active-leaf-change` / `file-open` 是从文件列表那一路同步排出来的，常常抢在读盘完成之前
   * 送到。这个窗口里按路径能找到编辑器，里面装的却还是【上一篇】的正文——照读就把上一篇
   * 画在了新笔记的标题下；整篇装入走的是 `cm.setState`，不发 `editor-change`，此后没有任何
   * 事件来纠正它。磁盘上的那篇不存在这个窗口。
   *
   * 代价：这篇若在别的标签页里有不到 2 秒的未保存改动，导图会晚 2 秒看到——Obsidian 自动保存
   * 后 `modify` 事件走 `readText` 补上。
   */
  loadText(file: TFile): Promise<string> {
    return this.app.vault.cachedRead(file)
  }

  // ── 定位跳转与高亮（M4）──────────────────────────────────────

  /**
   * 把当前可见的笔记滚动到某一行并高亮，【不抢键盘焦点、也不打开任何东西】。
   *
   * 焦点这件事有两个坑，都在这里绕开了：
   * - 只滚【已经看得见】的笔记，绝不新开标签页、不分栏、不切前台；
   * - 滚动只发 CM 的 scrollIntoView 效果，不设置选区（设了选区 = 光标进了编辑器）。
   *
   * @param line 0-based 行号（`MindNode.titleLine`）
   */
  revealLine(file: TFile, line: number): void {
    const view = this.visibleViewFor(file)
    if (!view) return
    this.revealer.revealInView(view, file, line, { align: 'center' })
  }

  /**
   * 写入之后让笔记跟着当前节点走（M11）。
   */
  private revealAfterWrite(file: TFile, editor: Editor, line: number | undefined): void {
    if (line === undefined || line < 0) return
    this.revealer.revealEditorLine(file, editor, line)
  }

  /** 清掉本插件加的行高亮。 */
  clearHighlight(): void {
    this.revealer.clear()
  }

  /**
   * 【此刻屏幕上真的看得见】的那个 Markdown 视图，否则 null。
   *
   * 跳转是一个纯粹的「顺带」动作：笔记就在旁边开着，点节点时让它滚到对应行，很自然；
   * 笔记没开着（或压在别的标签页后面）时却替用户开一个 / 切一个，就变成了抢地方——
   * 「打开为导图」之后尤其明显，那正是用户表示「我现在只想编辑导图」的时候。
   * 所以这里【只认已经露着的笔记】：不开、不分栏、不 reveal、不切前台。
   *
   * 顺带一提，藏起来的编辑器也确实滚不动：没上过屏的 CodeMirror 还没量过布局，
   * `scrollIntoView` 那一下本来就是空放。
   */
  private visibleViewFor(file: TFile): MarkdownView | null {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      if (leaf.isDeferred || leaf.getViewState().state?.['file'] !== file.path) continue
      const view = leaf.view
      if (view instanceof MarkdownView && view.containerEl.isShown()) return view
    }
    return null
  }

  /**
   * 【已经加载好】的编辑器。活动文件绝不能走 vault.modify（陷阱 2）。
   *
   * 叶子被延迟卸载时这里返回 null，写入于是走 `vault.process`——那是对的：
   * 视图都没建起来，本来就没有编辑器事务可言，它下次加载时从磁盘读。
   */
  private editorFor(file: TFile): Editor | null {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view
      if (view instanceof MarkdownView && view.file === file &&
          leaf.getViewState().state?.['file'] === file.path) return view.editor
    }
    return null
  }

  /** A visible Reading view takes precedence over an editor of the same note. */
  noteMode(file: TFile): 'source' | 'preview' | null {
    let mode: 'source' | 'preview' | null = null
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view
      if (!(view instanceof MarkdownView) || view.file !== file || !view.containerEl.isShown()) continue
      if (view.getMode() === 'preview') return 'preview'
      mode = 'source'
    }
    return mode
  }

  isReading(file: TFile): boolean {
    return this.noteMode(file) === 'preview'
  }

  private assertWritable(file: TFile): void {
    if (!this.canWrite(file)) throw new Error(t('error.mapLocked'))
  }

  // ── 读取与防抖（第 4.2 节）──────────────────────────────────

  private schedule(file: TFile): void {
    if (!this.file || file.path !== this.file.path) return
    if (this.timer !== null) return
    const win = this.getWindow()
    this.timer = win.setTimeout(() => {
      this.timer = null
      this.frame = win.requestAnimationFrame(() => {
        this.frame = null
        void this.emit()
      })
    }, DEBOUNCE_MS)
  }

  private cancelScheduled(): void {
    if (this.timer === null && this.frame === null) return
    const win = this.getWindow()
    if (this.timer !== null) win.clearTimeout(this.timer)
    if (this.frame !== null) win.cancelAnimationFrame(this.frame)
    this.timer = null
    this.frame = null
  }

  private async emit(): Promise<void> {
    const file = this.file
    if (!file) return
    const version = this.changeVersion
    // A burst of branch commands updates the view before queued disk writes finish.
    const text = await this.settledText(file)
    if (this.file !== file || version !== this.changeVersion) return

    // 文件当前内容正好等于我们写过的某一份 → 这是自己的回声。
    // 命中即整串作废：比它早的那几份都已经被覆盖，留着也没意义了。
    let selfOriginated = false
    if (this.pending && this.pending.path === file.path) {
      const hash = hashText(text)
      if (this.pending.hashes.includes(hash)) {
        selfOriginated = true
        this.pending = null
      }
    }
    this.onChange({ file, text, selfOriginated })
  }
}

/** Verify document lines match the snapshot before applying an EditPlan. */
function assertUnchanged(base: string[], current: string[]): void {
  if (base.length !== current.length || base.some((line, i) => line !== current[i])) {
    throw new Error(t('error.fileChangedRetry'))
  }
}
