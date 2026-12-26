---
title: "Hotview Input and Block Rendering Contract"
description: "Covers Hotview page sizing, Yrs XML bindings, paged source collaboration and navigation, Worker prefetch and exact-source render caching, image carousel grouping on paste, table widths and Hotview's per-block Markdown serialization and line number caches, Pretext height prediction, scroll tracking after plugin reattachment and offscreen block ranges, preservation guarantees for ordinary and IME composition input at file link boundaries, selection, collaboration, navigation, and font changes, and verification methods."
created: 2026-10-19
updated: 2026-12-26
---

# Hotview Input and Block Rendering Contract

Hotview indexes Markdown documents of at least 1,000,000 UTF-16 code units into pages. The toolbar arrows and slider switch pages. Each page except the last also has a Next page button after the editable content. Once a line starts at least 100,000 UTF-16 code units from the page start, the index looks for an unindented block after a blank line, an ATX heading or a bullet item. It skips standalone triple dashes and tracks fenced code, comments and initial metadata. Long tables can exceed the target. It is a line scanner, not a full Markdown parser. Complex nested constructs and cross-page references may render differently.

Each page mounts a Tiptap editor. Edits splice the resulting Markdown into the full source and shift subsequent offsets. Separators remain outside the edited page. If the serialized prefix through the edited line matches the source, the editor preserves the untouched suffix verbatim. Otherwise the page can be normalized. Search, selection and undo are page-local. Changing pages resets undo. Authorized paged editors join [Yrs source rooms](collaboration.md#paged-source-rooms). Local changes trim the matching prefix and suffix without splitting a surrogate pair. Each edit uses an absolute UTF-16 offset. Incoming edits update the affected page and shift later offsets. Edits spanning separators rebuild the page index. Each pane tracks its own synchronized source so a shared tab echo cannot apply an edit twice. Use [Plain](../features/document-code-media-editing/code-text-editing-and-document-search.md) for whole-document source operations. [ADR 0278](../decisions/0278-paged-hotview.md) records the tradeoffs.

[ADR 0290](../decisions/0290-hotview-page-rendering.md) describes the page size and rendering tradeoffs. On mount, ordinary pages render immediately. After 100 ms, the editor requests the next page from the latest buffer and prepares its Markdown body in a module Worker. Mounts with at least 128,000 and fewer than 2,000,000 UTF-16 code units can wait for the Worker. A missing Worker, load error or five-second timeout falls back to local rendering. The Worker only converts Markdown to HTML. The editor runs DOM normalization, extension hooks and schema parsing.

[PreparedMarkdown](../../../packages/editor/src/editor/preparedMarkdown.ts) shares up to three HTML results across editor instances in the same browser context. Keys are exact body strings of at least 16,384 UTF-16 code units. Keys and values together occupy at most 2,000,000 code units. Edits cannot reuse HTML for a different body. When changing Markdown syntax, update the shared rules and compare the Worker output against the Tiptap parser.

Hotview reuses the initial parse when the first synchronization effect sees the same source and editor. It skips the column width parser for cells without explicit widths in tables without a colgroup. HTML widths still use Tiptap's parser.

Hotview separates computation for changed blocks from the DOM displayed onscreen while retaining the full ProseMirror document and existing Markdown storage format. It is based on the [adoption decision](../decisions/0016-hotview-pretext-windowing.md) and [pre-adoption measurements](../research/editor-input-performance.md). Performance comparisons and verification results are kept in [post-adoption measurements](../research/hotview-pretext-performance.md).

## Input and Serialization

[IncrementalMarkdown](../../../packages/editor/src/editor/incrementalMarkdown.ts) is installed after `tiptap-markdown` initialization. It uses the existing node and mark renderers and state constructor, without importing private package paths or separately duplicating Markdown rules.

- Caches unchanged top-level ProseMirror nodes and block boundary state. Editing one paragraph reserializes only that block and neighbors whose boundaries changed. Each node has at most 8 boundary variants.
- Retains the completed document string for only the most recent document. Repeated queries for the same document do not rebuild the entire output.
- Preserves separation between adjacent lists, empty paragraphs and the final newline, and storage formats for code, tables, and HTML. Custom renderers that also modify preceding output fall back to the existing full serialization.
- Images that share one source paragraph become adjacent blocks. The whitespace between them is not saved as a blank `<br/>` paragraph.
- Clipboard `Fragment` retains the existing serialization path. When a selected line range is requested, completed preceding blocks are reused and only the prefix of the relevant block is rendered.
- `onUpdate` save notifications continue to be delivered synchronously. Latency is not hidden by delaying saves or dropping some input. Reserialization is skipped when React returns the body just emitted. Lightweight transactions that align the browser cursor on either side of links are retained, and line number and body analysis reuse caches during these transactions.
- Cancelable, non-composition `insertText` occurring inside the cursor widget at a [file link boundary](../../../packages/editor/src/editor/file-link.ts) is applied as a model transaction in `beforeinput`. This prevents input loss where characters remain only in widget DOM ignored by ProseMirror, and keeps the widget's zero-width characters out of the source. This handling does not apply during composition or to read-only input.

- When IME composition starts in the same cursor widget, explicit stored marks retain surrounding formatting and exclude the file link mark. ProseMirror then starts its normal composition in the document DOM outside the widget. Cursor alignment waits until composition ends so ongoing preedit text stays in editable content. The handler preserves the native composition lifecycle and leaves the document unchanged until text is entered.

[LineFocus](../../../packages/editor/src/editor/lineFocus.ts) stores line numbers in plugin state. Initially loaded source uses a Markdown line map to account for spacing, comments, and blank lines; after edits, numbers are updated using cached blocks' contributions to the source. Cursor movement and viewport updates do not rerun line number analysis. External body replacement resets source mapping with explicit `source` metadata even if the model or saved string is identical. Local echoes and changes to the number of property rows pass `offset` metadata to reuse the existing body cache.

## Pretext and the DOM Display Range

[VirtualBlocks](../../../packages/editor/src/editor/virtualBlocks.ts) uses the screen height plus an overscan of 700px above and below when there are at least 120 top-level blocks. Editing DOM for offscreen blocks is omitted starting with initial EditorView creation.

[BlockRanges](../../../packages/editor/src/editor/blockRanges.ts) represents each contiguous hidden run with one spacer. Its height includes collapsed internal margins and its position span equals the sum of the hidden node sizes. The full page stays in ProseMirror. The projection applies only during root view reconciliation for registered editors. If the installed ProseMirror version lacks the required descriptor method, each hidden block keeps its own placeholder. Materialize hidden positions before looking up their DOM nodes. A large visible list or table still renders all its children.

Uses `prepare`, `layout`, and the rich inline API from [Pretext 1.0.0](https://github.com/chenglou/pretext) to predict paragraph and heading heights. Preparation results are associated with nodes and font, letter spacing, and line wrapping settings, and are reused when width changes. Inline differences such as code and links are reflected, but initial heights for tables, media, and complex blocks are estimates. Actual heights and margins are measured after display to correct them.

Scroll and resize handling is batched per frame. ProseMirror can replace plugin views without replacing the editor. Each attachment reactivates frame scheduling on the retained controller. Each node view keeps its entry in the measurement or placeholder map until that node view is destroyed. Table of contents jumps in windowed documents scroll immediately so the destination stays mounted. [Viewport tracking](ui-editor-input.md) leaves the retained caret offscreen while the user reads. Actual heights are measured, and positions are corrected relative to the first visible block to reduce scroll jumps. Font loading, width changes, and theme changes update the height cache. Positions are not searched again from the document start for each node, and ProseMirror decorations for line numbers and file link cursors are also limited to the display range. Drag copies sharing the same node object also have separate DOM and retention ranges for each document position.

## Preserving Editing and Navigation

- The block containing the cursor and the entire selection remain mounted. Long range selections or Select All can create substantial DOM to ensure accurate copying and browser selection.
- When a separate input such as a DB cell or title has focus, its block is also retained to preserve the unsaved draft. Playing HTML audio and video are also retained, and the display range is recalculated when focus or playback ends.
- The position undergoing IME composition is tracked through transaction mapping and retained until composition ends. Full composition behavior with an actual OS Korean keyboard requires hands-on verification.
- Displayed blocks use the existing code, table, image, and media node views. Existing views are cleaned up when hidden and recreated when displayed again. Playback positions of paused video and audio and internal state of unfocused iframes are not preserved.
- Hotview groups consecutive rendered image blocks into a horizontal scroll carousel. If the first image’s carousel track mounts after the other pasted images, they join it as soon as it appears. Images keep their aspect ratios and share a height of 40% of the viewport, capped at 320 px. A separate block ends the group. Single images retain their resize handles and saved widths. Grouping leaves Markdown and collaboration nodes unchanged.
- Source line navigation from the table of contents, search, or a return from Plain to Hotview does not depend on searching the entire DOM. It finds the model position, creates the target block with `materializeVirtualPosition`, and then queries its coordinates.
- In unpaged Hotview, undo, redo and [Yrs editor bindings](collaboration.md#direct-editor-bindings) operate on the entire document. Transactions that change the display range are excluded from save and undo history.
- Closing the editor cleans up RAF, scroll/resize, font, theme, composition, focus, and playback observers.

Items and rows inside a huge list or table that forms a single top-level block are not virtualized separately. The browser's built-in Find in Page can see only mounted text, so use Mew's document search to search the entire document. Offscreen text also does not remain in the accessibility tree.

## Verification

Verification runs in isolated fixtures without building the app or starting a server.

```bash
node --test packages/editor/src/editor/incrementalMarkdown.test.ts packages/editor/src/editor/lineFocus.test.ts packages/editor/src/editor/virtualBlocks.test.ts
node --test server/editor-virtual-blocks-ui.test.ts server/yrs-paged-ui.test.ts src/utils/hotview-pages.test.ts
MEW_BENCH_SAMPLES=20 node server/editor-performance-benchmark.mjs
```

`server/editor-ime-ui.test.ts` sends trusted Chromium composition updates and commits through CDP. It checks Hotview, Plain, and code before and after selection-menu actions and keyboard reopening, file-link boundaries on mobile and desktop, adjacent links, surrounding bold formatting, cancellation and reentry, and Hotview code blocks. The [IME input work record](../work/editor-ime-input.md) records debugger evidence, verification, and physical-device limits.

Unit tests verify exact matches with the existing native serializer, changed-block recomputation, line number preservation, display ranges, selection, IME, focus, playback positions, cleanup, and position distinctions between copies of the same node object. UI tests verify input, undo, copying, table of contents, search, source line navigation, restoration of table and image node views for hidden blocks, and preservation of DB title drafts while scrolling and saving on blur, across desktop and mobile and local and Yrs editing. Performance figures are based on ASCII input in synthetic Markdown and do not guarantee field INP or performance on actual mobile devices.
