<div align="center">

# Outline Mindmap

**Your Markdown notes, effortlessly alive as a mind map.**

[中文说明](readme-zh.md) · [Download](https://github.com/cimuyang/outline-mindmap/releases/latest) · [Overview](demo1.png) · [Changelog](#recent-updates) · Obsidian 1.7.2+

<br>

![An Obsidian note alongside its editable outline mind map](demo.webp)

</div>

<br>

No proprietary syntax. No hidden markers cluttering your files.  
**Edit the map, edit the note**—rearrange a branch and its paragraphs travel with it. Open a **body card** right beside any heading to write in flow without losing sight of the big picture. Clean, understated, and instant—your notes stay pure Markdown from start to finish.

---

## Highlights

- **Pure Markdown, zero pollution**  
  No YAML injection, no custom properties, no hidden comments. Every style, viewport, and view preference lives inside the plugin’s own data folder—your `.md` files remain untouched and portable anywhere.

- **Bidirectional sync & cursor following**  
  Your note and mind map share a single source of truth. Click any node to scroll and highlight its heading in the note; move your cursor in the editor—or scroll in Reading view—and **Follow note cursor in mindmap** smoothly brings the active branch into view while preserving your current zoom level. Each edit patches only the affected lines with atomic undo.

- **Floating Table of Contents (`Floating TOC`)**  
  A sleek, in-place blooming edge rail alongside both Editing and Reading views with live progress tracking and a one-click `↩` jump-back anchor. Includes 4 curated styles (**Clean / Rail / Editorial / Mindmap**, with live mirroring of your note’s mindmap scheme and custom H1–H6 level colors), an in-panel live customizer, a cross-note depth slider, keyboard search (`↑` / `↓` / `Enter`), right-click **Focus this branch in mindmap**, and a **Minimalist directory mode** showing only a pure heading list.

- **Decorative Note Root (`Level 0`)**  
  Optionally display the note title as a clean unifying root node (**Show note name as root node**) that gathers all top-level headings without modifying your Markdown file.

- **Spotlight search & branch focus**  
  Press `Mod + F` (or click the search button) to search headings, list items, and collapsed branches right on the canvas. Use **Focus selected branch** to hoist any subtree with Finder-style breadcrumbs, and press `Esc` to return smoothly.

- **Refined & Inline Body Cards (Issue #14)**  
  A crisp monochrome document button sits inside nodes with body text (reserving width on demand), while empty nodes show a detached hover-only add pill on desktop with zero collision against collapse toggles. Open bodies as an **Inline card**, **Floating card**, or **Docked panel**; expand or collapse all bodies in one click from the fold dropdown, blank-canvas context menu, or command palette. Double-click a card body to edit inline (or its header to rename in place), customize default card width and maximum height, and scroll smoothly inside selected cards with strict scroll containment, hover micro-scrollbars, and dynamic edge fade masks.

- **Instant-apply Appearance Inspector & crisp export**  
  Non-blocking floating inspector (and a compact, draggable bottom sheet on narrow sidebars) with live visual previews for 3 layout directions, 4 node shapes (including frameless **Text**), 3 connector styles, 4 color palettes, level-based and custom colors, spacing presets (**Compact** / **Comfortable** / **Spacious**), and **H1–H6** size presets (**Refined** / **Standard** / **Presentation**). Every tweak applies immediately with one-click **Undo changes** and **Reset defaults**, plus **PNG, SVG, or PDF** export.

- **Minimal unified HUD & collapsed counters**  
  Streamlined 5-action top toolbar that adapts cleanly beside focus breadcrumbs and in-canvas search without overlapping on narrow panes, plus a toggleable corner zoom readout (`- 100% +`). Collapsed branches show descendant count badges (`99+` cap), and dragging near viewport edges auto-pans smoothly.

- **Built for 1,000-node outlines, desktop & mobile**  
  Powered by offscreen text measurement, DOM node pooling, CSS-masked buttons (zero extra SVG bloat), single-path SVG connectors, adaptive viewport culling above 400 visible nodes, frame-budgeted progressive card rendering, and per-tree caching—plus a leaner `data.json` with device-local viewport storage and sparse style diffs. Refined touch support with single-finger canvas panning anywhere, pinch-to-zoom, long-press lift-to-drag, an adaptive bottom action pill, soft-keyboard avoidance, and configurable default read-only locking (on for mobile by default).

<details>
<summary>View interface & feature overview screenshot</summary>
<br>

![Outline Mindmap interface and feature overview](demo1.png)

*Note: The overview image and demo above were captured on an earlier release; features added in v1.3.12–v1.4.0 (including Inline Body Cards, Floating TOC, mobile safe-area & touch polish, and customizable mouse wheel gestures) are described below.*

</details>

---

## Quick Start

Once the plugin is enabled, get into flow in under a minute:

1. **Open a map**  
   Open any note with headings and click the mind map icon in the left ribbon—or press `Ctrl/⌘ + P` and run **Open mindmap in sidebar**—to view note and map side by side. Run **Open mindmap** to open a full canvas tab in the main workspace.

2. **Stay effortlessly in sync (plus Floating TOC)**  
   As you type or move your cursor in the note, the sidebar map centers the active branch while keeping your zoom untouched. Hover the subtle edge rail beside any note to bloom the Floating TOC right under your cursor—click to jump, hit `↩` to return, open its palette icon to style live, or right-click a heading to focus that branch in the mindmap. Conversely, click any map node to jump to the note, or drag branches to reorganize paragraphs automatically.

3. **Outline without touching the mouse**  
   Select a node and press `Enter` for a sibling, `Tab` for a child, `F2` (or double-click) to rename, `Shift + Enter` to finish editing, or `Esc` to cancel cleanly. Press `Ctrl/⌘ + F` to jump to any node, and `Ctrl/⌘ + Z` anytime for single-step undo.

4. **Write right inside Body cards**  
   Enable **Body cards → Enable node body cards** in settings and pick **Inline in node**, **Floating card**, or **Docked panel** as the default opening mode. Click the document icon (or hover an empty node on desktop) to read or edit that section in Markdown—or expand/collapse all bodies from the toolbar fold dropdown, blank-canvas context menu, or command palette. Inside inline cards, double-click the body to edit or the header to rename, and use the hover buttons to pop out or collapse.

5. **Style & export in place**  
   Right-click empty canvas space to create any heading level (`H1–H6`), fit, fold, or open **Appearance & export** (also on the top-left toolbar). Tweak shapes, presets, and colors with instant live updates, or switch to the **Export** tab for PNG, SVG, or PDF.

---

## When It Shines

- **Long-form writing & research drafts**  
  Keep your note beside the map—or work in a map tab with a docked body panel. Sketch the argument visually, drag sections until the narrative flows, and let every paragraph follow cleanly without manual cut-and-paste.

- **Deep writing inside huge outlines**  
  Focus on a single chapter with **Focus selected branch** so distractions fade away, navigate cleanly via the top breadcrumb trail, and keep two or three **retained body cards** open side by side to cross-check passages.

- **Book notes & structured study**  
  Enable list nodes and **Color by level** to see an entire book or course at a glance—complete with highlights and `$...$` formulas. Move your cursor through reading notes and watch the map follow automatically.

- **Presentations, reviews & sharing**  
  Pick **Presentation** or **Refined** H1–H6 presets, filter visibility down to H2 or H3 from the toolbar fold dropdown, and export a high-resolution transparent PNG, vector SVG, or fitted PDF in one click.

- **Frictionless brainstorming & cross-note reuse**  
  Right-click empty canvas space to spawn any heading level (`H1–H6`), or double-click to start quickly and branch with `Enter` and `Tab`. Copy or cut whole branches (`Ctrl/⌘ + C/V`) into another note—internal Obsidian links rebase automatically.

---

## Feature Guide

> Below, `Mod` means `Ctrl` on Windows/Linux and `⌘` on macOS.

### Views, Following & Search

| Goal | How |
| --- | --- |
| **Read & edit side by side** | Click the left ribbon icon or run **Open mindmap in sidebar**. Clicking a node scrolls and highlights its heading in any visible note; moving the editor cursor centers the active branch while preserving your current zoom level. |
| **Main-workspace canvas** | Run **Open mindmap**. Configure **Main-area map** (**Follow current note**, **Keep current note**, or **One map per note**) independently from **Sidebar map** under **Views & following**. |
| **Swap note ⇄ map in place** | Choose **Open as mindmap** from the note’s **⋯** menu, file explorer context menu, or tab menu; choose **Open as note** in the map’s **⋯** menu to return (restoring Reading/Editing view). Per-note memory is enabled by default. |
| **In-canvas Search (`Mod + F`)** | Click the toolbar search icon or press `Mod + F` to filter and highlight matching nodes (automatically expanding collapsed branches; also searches body text when Body cards are enabled) and step cleanly with `Enter` / `Shift + Enter`. |
| **Subtree Focus Mode** | Right-click a node → **Focus this branch** (or run **Focus selected branch**) to hoist just that branch. Jump to any ancestor via the top capsule breadcrumbs or press `Esc` to exit. |
| **Obsidian search integration** | Opening a remembered mindmap note from global Obsidian search expands and highlights matches; body-text matches show an excerpt bar with a **View in note** button. |

### Canvas, Keyboard & Context Menus

| Action | How |
| --- | --- |
| **Pan & zoom** | Drag empty space or scroll to pan; `Mod + Wheel` zooms at the cursor and `Shift + Wheel` scrolls horizontally — all three gestures are customizable under **Settings → Interaction & hotkeys → Mouse wheel gestures**. Single-finger panning anywhere with smooth momentum inertia and pinch-zoom on touch screens. Wide panes also show a subtle `- 100% +` corner indicator (click `%` to reset to `100%`; toggleable in settings). |
| **Arrow navigation** | `↑` / `↓` move between siblings; `←` / `→` adapt to each branch’s growth direction to step into children or collapse/return to parent. |
| **Create nodes** | `Enter` adds a sibling; `Tab` adds a child; double-click empty canvas space for a new H1 root, or right-click empty canvas → **New heading by level (`H1–H6`)**. |
| **Rename & cancel** | Double-click a node or press `F2` to edit its raw Markdown title. `Enter` / `Tab` while typing commits and creates the next node; `Shift + Enter` finishes; `Esc` cancels cleanly. |
| **Drag with auto-pan** | Drop onto top/bottom edges to reorder, center to nest as child, or empty canvas to make a root (edge dragging smoothly auto-pans large maps). Crossing level 6 converts seamlessly between headings and lists. |
| **Collapsed badges** | Collapsed parent nodes display a descendant count badge (`1`–`99+`) directly on the toggle pill so large folded branches remain informative at a glance. |
| **Clipboard & menus** | `Mod + Click` selects multiple nodes. `Mod + C` / `Mod + X` copies or cuts complete Markdown branches; `Mod + V` pastes as child, `Mod + Shift + V` as sibling (auto-rebasing internal links). Context menus adapt cleanly for blank canvas, Level-0 root, single nodes, and multi-select. |
| **Mobile touch editing** | Selecting a node on touch devices reveals a bottom action pill (**Edit**, **Child**, **Sibling**, **Body**/**Focus**, **Fold/Unfold**, and **More**; or one-tap **Unlock**, **Body**, **Focus**, and **Fold/Unfold** when locked). Long-press a node to lift-drag or open its menu; editing auto-zooms the node into the upper viewport above the virtual keyboard. |
| **Read-only lock & atomic undo** | Click the toolbar lock to lock per note (desktop Reading view auto-locks edits while mobile always allows manual unlocking), or configure **Lock mindmaps by default** (**Off** / **Mobile only** / **Always on**). `Mod + Z` / `Mod + Shift + Z` (`Mod + Y`) provide single-step undo/redo even in standalone map tabs. |

### Floating Table of Contents

- **In-place blooming & dual-mode tracking**: Works seamlessly in both Editing (Source / Live Preview) and Reading views, tracking the active heading, ancestor chain, and reading progress line. Hovering or clicking the edge rail blooms the card right under your pointer and locks its top anchor for the open session—so dragging the level slider or filtering headings never causes vertical jumps or flicker. Click `↩` after any jump to return to your prior scroll spot.
- **Four curated styles & live customizer**: Click the palette icon inside the TOC header to customize appearance and behavior live:
  - **Clean** *(default)* — crisp floating card with restrained accent active state and hover-revealed chevrons;
  - **Rail** — translucent frosted edge card with a continuous vertical axis line and sharp accent bar indicator;
  - **Editorial** — warm paper tint paired with serif typography and H1 section dividers;
  - **Mindmap** — mirrors the active note’s `StyleStore` palette (both color schemes and custom H1–H6 **Color by level** colors) in real time.
  - **Live controls**: Side (**Left / Right**), trigger (**Hover / Click / Pinned**), heading depth (**H2–H6**), density, panel width, minimum heading threshold, level slider visibility, title wrapping, progress bar, and H1–H6 tags.
- **Cross-note level slider & keyboard search**: Drag the header level slider to fold or unfold heading levels across notes (remembered globally while adapting cleanly to shallower notes). Click the search icon (or run **Search in floating table of contents**) and use `↑` / `↓` + `Enter` to jump without leaving the keyboard.
- **Context menu & Minimalist directory mode**: Right-click any item to **Focus this branch in mindmap**, **Open mindmap in sidebar**, copy wikilinks/titles, or fold/unfold sections (in-TOC menu actions keep the card open for continuous work). Turn on **Floating table of contents → Minimalist directory mode** in settings to hide header controls, progress, and slider for a distraction-free heading list (while keeping **Appearance & layout** and **Return to previous position** accessible from the item context menu).
- **Commands**: Assign hotkeys to **Toggle floating table of contents**, **Pin or unpin floating table of contents**, and **Search in floating table of contents**.

### Body Cards

- **Enable & open**: Turn on **Body cards → Enable node body cards** in settings. Nodes with body text show a quiet monochrome document button with on-demand spacing; empty nodes reserve no extra width and reveal a detached hover-only add pill on desktop (zero overlap with collapse toggles, hidden on touch/locked views). Open via the button, the mobile action pill, context menu, or command.
- **Three default modes & custom card size**: Choose **Inline in node**, **Floating card**, or **Docked panel** under **Body cards → Default opening mode**, and set default inline card dimensions under **Inline card size** (**Compact** / **Standard** / **Spacious** presets or exact `px` values, `300 × 220 px` default).
- **Inline cards & Expand All**: Expand any node inline, or toggle **Expand all bodies / Collapse all bodies** from the toolbar fold dropdown, blank-canvas context menu, or command palette (**Expand or collapse all bodies**). Double-click a card body to edit inline (auto-trims leading blank line in the editor while preserving it on writeback) or double-click its header to rename cleanly inside the header strip. Selected scrollable cards strictly trap wheel scrolling with hover-only `4px` arrowless micro-scrollbars and dynamic top/bottom fade masks. Hover header actions let you pop out to a floating/docked card or collapse.
- **Safe editing & multi-card comparison**: Both inline and panel editors share an IME-safe debounced autosave engine (`Mod + S` saves now, `Esc` flushes and closes) with conflict detection and local draft recovery; locking switches any active editor back to preview. Use **Keep card open** for side-by-side comparison; **Dock panel** docks on the right on desktop and as a draggable, tap-to-resize, pull-to-close bottom sheet on mobile (opening existing bodies in preview mode without popping up the keyboard).

### Markdown Parsing & Inline Rendering

- **Structure**: Parses `#` through `######` headings by default (ignoring YAML frontmatter and `#` inside fenced code blocks). Toggle **Show unordered list items as nodes** (`-`, `*`, `+`), **Show ordered list items as nodes** (`1.`, `1)`), and **Default format at level 7+** independently under **Outline structure**.
- **Inline syntax**: Renders **bold**, *italic*, ***bold italic***, ~~strikethrough~~, `` `inline code` ``, `<sup>`/`<sub>`, readable labels for `[[wiki|alias]]` and `[text](url)` links, and `$...$` MathJax inline formulas.
- **Default & six-color highlights**: Supports standard `==highlight==` plus six theme-matched color highlights:  
  `==🔴Red==` · `==🟠Orange==` · `==🟡Yellow==` · `==🟢Green==` · `==🔵Blue==` · `==🟣Purple==`

### Appearance & Export

- **Instant-Apply Appearance Inspector** (Toolbar palette → **Appearance**)  
  Updates apply live to the canvas and persist seamlessly, with **Undo changes** to revert the current editing session or **Reset defaults** anytime:
  - **Structure & connectors**: Visual cards for direction (**Branches right**, **Branches left**, **Both sides**), node shape (**Rounded**, **Pill**, **Underline**, **Text**), and connectors (**Elbow**, **Curve**, **Straight**).
  - **Colors**: Four vivid preview scheme cards (**Follow theme**, **Blue**, **Green**, **Warm**), **Color by level**, and expandable **Custom colors** (canvas background, connectors, Levels 1–6).
  - **Typography & density**: **Compact / Comfortable / Spacious** spacing presets (plus fine-grained horizontal/vertical spacing), base font scale, and **Size headings by level** with **Refined / Standard / Presentation** presets and H1–H6 sliders (75%–200%).
  - **Scope & narrow panes**: Switch between **This note** and **Global** (or **Use global** to clear overrides). On narrow sidebars (`≤ 650px`), the inspector docks as a compact, draggable bottom sheet (double-tap the top grabber to toggle height).
- **Export** (Toolbar palette → **Export**)  
  Choose **Current branches** or **Expand all**, select **Map background**, **White**, or **Transparent**, configure quality, padding, and PDF page layout (**Fit map**, **A4 landscape**, **A4 portrait**), and export crisp **PNG, SVG, or PDF** files.

<details>
<summary>All settings & diagnostic commands</summary>
<br>

| Section | Setting | Description & default |
| --- | --- | --- |
| **Outline structure** | Show note name as root node | Off by default. Displays the note title as a decorative Level-0 root unifying top-level headings. |
| **Outline structure** | Show unordered list items as nodes | Off by default. Parses `-`, `*`, and `+` bulleted list items into mindmap nodes. |
| **Outline structure** | Show ordered list items as nodes | Off by default. Parses `1.`, `1)` numbered list items into mindmap nodes. |
| **Outline structure** | Default format at level 7+ | Defaults to **Bulleted list** (or **Numbered list**) when both list modes are enabled; hidden cleanly until both list modes are on. |
| **Outline structure** | Blank lines between headings | Off by default. Keeps 3 blank lines between adjacent headings when adding or moving nodes. |
| **Views & following** | Main-area map | Defaults to **Keep current note**; also supports **Follow current note** and **One map per note**. |
| **Views & following** | Sidebar map | Defaults to **Follow current note**; switch to **Keep current note** to pin the sidebar view. |
| **Views & following** | Remember "Open as mindmap" | On by default. Stores per-note view preferences in plugin `data.json` only. |
| **Body cards** | Enable node body cards | Off by default. Reveals clean document buttons and interactive Markdown body cards on nodes. |
| **Body cards** | Default opening mode | Shown when Body cards are enabled. Defaults to **Floating card**; also supports **Inline in node** and **Docked panel**. |
| **Body cards** | Inline card size | Shown when Body cards are enabled. Presets (**Compact** / **Standard** / **Spacious**) and compact `width × maxHeight px` pill (`300 × 220 px` default). |
| **Floating table of contents** | Enable floating table of contents | On by default. Displays a floating outline rail beside notes; customize style, position, and level slider live from its palette button. |
| **Floating table of contents** | Minimalist directory mode | Shown when Floating TOC is enabled. Off by default. Hides header buttons, progress bar, and slider for a pure heading list. |
| **Interaction & hotkeys** | Click node to jump to note | On by default. Clicking a node scrolls and highlights its heading in any visible note. |
| **Interaction & hotkeys** | Follow note cursor in mindmap | On by default. Keeps current zoom and centers the active branch as the editor cursor moves or Reading view scrolls. |
| **Interaction & hotkeys** | Mouse wheel gestures | Quick presets plus independent **Wheel**, **Ctrl / ⌘ + Wheel**, and **Shift + Wheel** selectors (defaults: **Scroll vertically**, **Zoom canvas**, **Scroll horizontally**). |
| **Interaction & hotkeys** | Lock mindmaps by default | Defaults to **Mobile only** (**Off** / **Mobile only** / **Always on**); supports per-note manual override anytime. |
| **Interaction & hotkeys** | Show canvas zoom indicator | On by default. Displays a subtle `- 100% +` readout in the bottom-left corner on wide panes. |
| **Interaction & hotkeys** | Graceful animation | On by default. Animates layout changes smoothly (auto-disabled above 250 nodes or reduced motion). |
| **Interaction & hotkeys** | Customize hotkeys | Opens Obsidian’s Hotkeys filtered to Outline Mindmap commands. |
| **Interaction & hotkeys** | Reset saved canvas positions | Clears locally saved main-area and sidebar viewport positions across all notes. |

**Diagnostic commands** (via command palette): **Performance report** (measures layout, first render, and repaint timings) · **Follow report** (shows and copies the recent note-following trail for troubleshooting).

</details>

---

## Recent Updates

- **1.4.0** — Inline Body Cards (Issue #14), viewport memory fixes, minimalist UI polish & lean storage:
  - **Inline Body Cards & Expand All (Issue #14)**: Added **Inline in node** as a 3rd default opening mode alongside customizable **Inline card size** (`300 × 220 px` default, Compact/Standard/Spacious presets). Unified full-article card view into **Expand all bodies / Collapse all bodies** in the toolbar fold dropdown, blank-canvas context menu, and command palette—keeping the floating toolbar uncluttered.
  - **Natural inline editing & scroll containment**: Shared `BodyEditorCore` (IME-safe debounced autosave, draft recovery, conflict detection) now powers both inline and panel editors. Double-click a card body to edit inline (auto-trims leading blank lines while preserving them on writeback) or double-click a card header to rename strictly within the header strip. Selected scrollable cards strictly trap wheel scrolling (no scroll-chaining at top/bottom edges) with `4px` arrowless hover micro-scrollbars and dynamic top/bottom fade masks. Connectors stay laser-straight at true vertical center `y + h / 2`.
  - **Viewport memory & sidebar opening fixes**: Stored main-area and sidebar viewports independently, prevented hidden/unmeasured panes from shifting initial maps to the bottom-right, added readable top-left/top-right anchoring for narrow sidebars, guarded `restore()` against tiny edge slivers, suppressed silent cursor-follow panning during tab/note switches, soft-clamped comfort panning to tree bounds, and added **Reset saved canvas positions**.
  - **Cleaner controls, tooltips & lean `data.json`**: Empty nodes now use a detached hover-only add pill with zero toggle overlap; locking switches active editors back to preview; fixed permanently visible inline conflict reload buttons; removed stray Obsidian hover tooltips from inputs, resize grips, color pickers, and sliders; compacted Settings card-size and wheel-preset layouts; added body-text search in `Mod + F`; added frame-budgeted progressive card rendering (4 cards/frame) and per-tree caching; moved device viewports to local storage (100-note LRU, rounded coordinates) and compacted `data.json` with sparse style diffs.
- **1.3.16** — Unified mobile safe-area & keyboard engine, Floating TOC anti-flicker/anti-misfire, customizable mouse wheel gestures (Issue #13) & visual polish:
  - **Zero overlap across iOS & Android**: Unified `MobileInsetTracker` dynamically measures Obsidian’s floating/native bottom navbar, top headers, landscape safe areas, and exact `visualViewport` overlap against the host container—eliminating bottom bar collisions, Android main-tab double keyboard offsets (overlapping inline edit pills / clipped Body Cards), and desktop narrow split-pane false triggers without double-counting Home Indicator padding;
  - **Full-height mobile Body Card editing & keyboard-synced focus**: Mobile pinned Body Cards drop `min-height: 220px` and fill the full space above the soft keyboard when typing; inline node editing automatically re-centers cleanly above the edit pill after the keyboard opens or resizes the pane;
  - **Floating TOC anti-flicker & anti-misfire**: Decoupled `measureEl` (`view.contentEl`) from `targetEl` (`.om-toc`) to eliminate the 60fps ResizeObserver flicker loop; aligned active heading probe thresholds (`132px` mobile / `96px` desktop) past jump landing margins with an `850ms` jump lock (released immediately on manual scroll) so clicked headings never snap back; added `10px` rail tap-slop guard, narrower mobile rail hit padding, and outward swipe-to-dismiss;
  - **Customizable mouse wheel gestures (Issue #13)**: Independently configure plain **Wheel**, **Ctrl / ⌘ + Wheel**, and **Shift + Wheel** (**Scroll vertically** / **Zoom canvas** / **Scroll horizontally**, with one-click reset), plus `deltaMode` line/page normalization, cached wheel rects, and macOS OS-swapped `Shift + Wheel` support;
  - **Fluid physics, swipe isolation & visual craft**: Blocked inner-canvas horizontal swipes from accidentally opening Obsidian Mobile side drawers (preserving 24px edge swipes); tuned pan threshold (`10px`) and long-press lift (`360ms`); added single-finger touch momentum inertia, smooth zoom button animations, exception-safe pointer capture, full-width narrow-pane (`≤520px`) search row, unified frosted-glass floating HUDs, optical double-ring selection halo, tinted collapse toggles, rounded SVG connectors, dark-mode palette polish, smart floating Body Card flipping & `Esc` close, inherited swatch reset, Focus Mode fold scoping, and calm expand/collapse.
- **1.3.14** — Mobile touch overhaul & core polish:
  - **Touch gestures & adaptive action bar**: Single-finger panning anywhere on the canvas, atomic two-finger pinch-zoom & pan, and `280ms` node long-press to lift-drag or open context menus; selecting a node reveals a bottom glass pill (**Edit**, **Child**, **Sibling**, **Body**/**Focus**, **Fold/Unfold**, **More**, or one-tap **Unlock**); inline editing auto-zooms into the upper viewport, avoids the virtual keyboard, and respects IME composition;
  - **Default lock policy & reliable mobile unlock**: Added **Lock mindmaps by default** (**Off** / **Mobile only** / **Always on**); mobile mindmaps are never hard-locked by background Reading-view tabs and can always be unlocked reliably;
  - **On-demand Body Card spacing & mobile sheet**: Only nodes with body text reserve icon width—eliminating unintended two-line wrapping on mobile; mobile Body Cards dock as a draggable/pull-to-close bottom sheet and open existing bodies in preview mode without popping up the keyboard;
  - **Mobile Floating TOC**: Available on narrow phone screens (**Show on mobile**), isolates touch and mouse events so repeated taps always expand cleanly, closes via a non-passthrough backdrop without triggering the keyboard, adds a top utility bar in Minimalist mode, and clears mobile top/bottom bars;
  - **Fixes & architecture cleanup**: Fixed Focus Mode exports, 400+ node culled exports, async MathJax export timing, semi-transparent fill detection on white PDF export, pooled `has-body` resets, Focus/heading-filtered search, 2-space unordered list nesting, and trailing blank line cleanup on deletion, while unifying sheet grabber logic and aligning UI modules with Obsidian’s `Component` lifecycle and styling APIs.
- **1.3.13** — Added **Floating Table of Contents** (enabled by default) plus Reading-mode & settings polish:
  - **In-place blooming & fluid physics**: Expands right under your pointer from the edge rail with a session-locked top anchor (zero slider flicker), zero-DOM-churn rail tracking on long notes, scrollbar clearance, and `↩` jump-back anchor;
  - **4 curated styles with real mindmap sync**: **Clean / Rail / Editorial / Mindmap**—where **Mindmap** mirrors each note’s live palette and custom H1–H6 level colors;
  - **Live customizer & Minimalist mode**: In-panel popover, cross-note level slider, `↑` / `↓` / `Enter` keyboard search, right-click mindmap branch focus, and **Minimalist directory mode**;
  - **Additional polish**: Reading-view scroll sync for **Follow note cursor**, always-visible softly dimmed sub-settings, hidden native scrollbars, and zero stray hover tooltips.
- **1.3.12** — Major UX & performance polish:
  - Enabled **Follow note cursor in mindmap** by default with zoom-preserving comfort centering;
  - Added decorative **Level-0 Note Root**, **Spotlight Canvas Search (`Mod + F`)**, **Subtree Focus Mode** with breadcrumbs, **Collapsed Descendant Count Badges**, **Drag Auto-Pan**, blank-canvas **H1–H6 creation menu**, and default body mode selection;
  - Redesigned **Appearance & Export Inspector** with instant-apply mode, **Undo changes**, live SVG/scheme cards, **H1–H6** presets, lazy panel sections, and a draggable bottom sheet for narrow panes;
  - Replaced external body FAB and dots with pooled CSS-masked node buttons (zero flicker, zero orphan icons), fixed docked-close layout restoration and settings scroll jumping, added toggleable corner zoom readout, and added viewport culling for 400+ node outlines.
- **1.3.11** — Fixed default highlights so both default and all six named colors match the native theme; added per-level H1–H6 heading sizes with live preview.
- **1.3.10** — Added four assignable branch movement commands, **Text only** nodes, and six-color highlights; improved title wrapping while renaming.

<br>

[Release History](https://github.com/cimuyang/outline-mindmap/releases) · [MIT License](LICENSE)
