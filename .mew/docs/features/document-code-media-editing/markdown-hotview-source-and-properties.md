---
id: "mew-editor-markdown"
parent: "mew-editor"
title: "Markdown Hotview, source, and document properties"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-19"
status_hash: "2741d359b18c61eecb53b8ce0ba2862f0f42c088d7d02cf55c88a23d1d44a98e"
files: ["packages/editor/src/editor/FrontmatterSelect.tsx", "server/frontmatter-options.ts", "src/hooks/useTabs.ts", "src/components/EditorPane.tsx", "src/components/markdown-error-boundary.tsx", "packages/editor/src/Editor.tsx", "packages/editor/src/editor/FrontmatterPanel.tsx", "src/components/TableOfContents.tsx"]
commits: []
description: "Markdown Hotview and Plain editing contract covering toolbar publishing, line-number selection and live block reordering, document properties, source saving, copying, media insertion, parent navigation, backlink popups, performance, and mobile input."
상위파일:
  - "MOC.md"
  - "_document-code-media-editing.md"
---

## Requirements

- Edit Markdown in both the rendered body and source.

### Scope

- Repeated Hotview computations use per-block caches, and with 120 or more top-level blocks, Pretext height prediction avoids creating DOM for off-screen content. Cursor, selection, and IME positions and the full editing and collaboration model are preserved.
- Provides Hotview/Plain switching, headings, lists, checkboxes, quotes, collapsible toggles, code blocks, and emphasis.
- Typing `| ` at the beginning of a line creates a blockquote (saved as standard Markdown `> `). Typing `> ` at the beginning of a line creates a collapsible toggle block (`<details open><summary>…</summary>…</details>` in Markdown) whose chevron folds or unfolds child lines; read-only views toggle locally without modifying saved content.
- Click or tap a body line number to select its block. Drag the number above or below another block to preview the new order. The grabbed block and its neighbors slide into place while the pointer moves. With reduced motion enabled, they change positions immediately. A list item carries its nested content. Release to commit one undoable move, or press Esc to restore the original order.
- On mobile, Hotview and Plain auxiliary keys remain visible before focus and after blur or keyboard dismissal. The file-size/selection status row sits below the keys and above the Dock or keyboard. The body continues behind the floating keys down to status, and gaps pass touches through to the document. Trailing scroll padding keeps the final cursor line reachable above the keys. Embedded hosts retain their explicit visibility option. See [Mobile auxiliary key bar](../../development/ui-editor-input.md#mobile-auxiliary-key-bar).
- Hotview code blocks preserve original line breaks, spaces, and tabs. Long lines do not wrap automatically and scroll horizontally within the block, with the same behavior on mobile and in read-only mode. The copy button remains fixed at the block's upper right.
- Typing `[] ` or `[ ] ` at the beginning of a line creates a checkbox line. Click to toggle completion, press Enter to continue the list, or return to a normal paragraph from an empty item.
- Provides frontmatter property editing, a document table of contents, and list indentation.
- A block-style YAML mapping at the start of a document is shown as properties even without `title`. Body and property edits preserve the absence of `title` until a title is entered; the empty title control has no source line number.
- The toolbar uses a page with a star for Hotview and code brackets for Plain. The eye opens [publishing settings](../appearance-accounts-operations/accounts-roles-feature-permissions-and-guest-sharing.md#public-file-and-folder-links) for the owner in either view of an editable workspace file. External files and diffs omit this control.
- The editor's upper-left floating navigation shows Back, Forward, Parent File when declared or when the containing page folder has a representative, and Backlinks in that order. These controls are available in Markdown Hotview and Plain. Parent metadata stays in source frontmatter and stays hidden from regular property rows.
- Date properties use the same shared calendar as the task panel to select or clear a single date. Direct year and month changes and keyboard navigation are supported, and stored values retain `YYYY-MM-DD`.
- The shared date picker calendar switches months with horizontal touch swipes while retaining the selected value. Vertical scrolling and date tapping remain supported.
- The frontmatter title and each property row also display their Markdown source line numbers.
- Property field indentation is limited to 12px, including the handle icon and right margin.
- Property rows retain a minimum height of 32px and 4px spacing between rows regardless of type. Single-line values are vertically centered at the same height, while rows expand to fit wrapped multi-select values.
- Single-select and multi-select popups support search, entering a new name, and pressing Enter to create and select an option together. Option lists are shared among fields with the same name in the same project, including Documents and Files. Store the registry in the actual project's `.mew/frontmatter-options.json`; existing Documents-local registries merge under the [document metadata contract](../../development/architecture.md#project-owned-document-metadata).
- Use the handle to the left of a property to reorder it, and the type menu to assign document link, single-select, multi-select, date, text, or number. Each type entry displays a type icon to the left of its name.
- Preserve the visible cursor line or the body line being read when switching between Hotview and Plain.

- On mobile, tapping an editable Hotview, Plain, or code body focuses it immediately and lets the browser open the keyboard. There is no floating keyboard button or separate activation step. Moving the cursor or using auxiliary keys does not force keyboard dismissal; native selection and the existing selection menu remain available. See [Mobile Editor and Keyboard](../../development/ui-editor-input.md#mobile-editor-and-keyboard).

- When the mobile keyboard opens, reduce the editor height to keep the tapped cursor line and the status bar showing the selected character count and file size above the keyboard.

### Drawing insertion

In editable project Markdown, type `/paint` or `/그림` and choose **Drawing Editor** to open the shared [drawing board](../terminals-agents-automation/agent-drawing-editor.md). Saving inserts a transparent PNG through the current document's `EditorApi.uploadAsset`; it needs document upload permission and does not call agent drawing APIs. Document context has no SVG history picker or persisted editable original. Read-only documents, hosts without the renderer, and external server-file tabs do not offer this command.

Selecting the command removes its slash text and records an insertion position. Map that position through subsequent transactions while the board or upload is open, so moving the caret does not redirect the image. Closing without saving restores focus at that position and leaves the rest of the document intact. Upload failures keep the board and drawing available for retry. A path, API, editor, or editability change invalidates the session; a late upload cannot insert into a different document. The host owns the popup and the editor package owns insertion, as recorded in [ADR 0115](../../decisions/0115-hotview-drawing.md).

### Voice recording

In editable project Markdown, type `/voice` (or `/녹음`) and choose **Voice recording**. The local block offers Start, elapsed time while recording, Stop, and Cancel. Start requests the editing browser's microphone; inserting a block alone never requests access. Recording requires supported `getUserMedia`/`MediaRecorder` APIs, browser consent, and HTTPS or a browser-trusted loopback origin. Denied permission, missing devices, unsupported APIs, empty recordings, recorder errors, and recordings exceeding 25 MiB show recoverable errors. External server-file tabs disable the command through the host's `allowVoiceRecording` option.

Stop waits for the final audio chunk, releases microphone tracks, and offers local playback while uploading through the current document's `EditorApi.uploadAsset`. Successful uploads replace that location with the existing audio node, saved as `<audio src="…" controls></audio>`. Reopening, source mode, read-only playback, collaboration, and attachment authorization use the existing media contract. Use the browser-supported container (WebM/Opus, MP4, Ogg/Opus, or its default) and a matching filename extension; playback compatibility depends on the receiving browser.

The unfinished block is a local ProseMirror decoration, excluded from Markdown and collaboration state. It maps through document edits rather than following the caret. Only one recording session is active per editor. Cancel, removal of its anchor, path/API/editor changes, loss of editability, and unmount invalidate the session and release tracks, timers, and local playback URLs. Late permission results release their tracks; late uploads cannot insert into a different context. Upload failure retains local playback and the recording for Retry without recording again. Reloading or leaving the editor discards an unfinished recording; canceled uploads may leave an unreferenced asset under the existing upload lifecycle.

The [editor package contract](../../development/packages.md#editor-package) owns host integration. [ADR 0131](../../decisions/0131-hotview-voice-recording.md) records the API and browser policy choice; the [remote access contract](../../development/remote-access.md#microphone-permission) owns host headers, nested Mewlink delegation, and separate user-managed application. Actual checks and device limits belong to the [work record](../../work/hotview-voice-recording.md).

### Touch zoom

- Two-finger pinching in the Hotview body adjusts document text from 8 to 40px and scales line height without resizing the workspace toolbar or page. Gutter numbers retain their existing 11px size. Markdown Plain uses the [CodeMirror touch zoom contract](code-text-editing-and-document-search.md#touch-zoom). Read-only documents support the same reading gesture.
- Keep the reading position near the pinch midpoint. A pinch must not edit content, change selection or undo history, or trigger autosave. Ordinary one-finger scrolling, selection, and input retain their existing behavior.
- Zoom lasts until the editor is recreated and remains temporary display state; it is not saved to the Markdown source or account font preferences. The [workspace touch policy](../appearance-accounts-operations/panel-layout-mobile-and-state-restoration.md#touch-zoom) suppresses native page pinch zoom while leaving editor handlers available.

### Copying and cutting

- Hotview keyboard, native selection, and context-menu copy/cut provide readable `text/plain` without heading, emphasis, link, quote, or code-fence syntax. Supported destinations also receive the existing rich HTML, retaining headings, emphasis, links, lists, and tables. Read-only documents allow copying.
- Plain text retains paragraph boundaries, hard breaks, literal punctuation, code whitespace, list indentation, ordered numbers, and checkbox state (`☐` / `☑`). Bullets use `•`; whole tables and cell ranges use tabs between columns and newlines between rows, with empty placeholders for merged-cell spans to keep values in their logical columns. Within one cell, copy only the selected text.
- Plain mode and code files continue to copy source verbatim. Explicit table export actions retain their formats. Copying does not change the saved Markdown; cut still deletes only after a successful clipboard write.
- Clipboard serialization and fallback ownership follow the [editor package contract](../../development/packages.md). The choice and alternatives are recorded in [ADR 0119](../../decisions/0119-readable-hotview-clipboard.md).

### Boundaries and limitations

- Supported Markdown syntax and save rules follow the editing guide and editor implementation contract.
- Do not convert the entire file format into arbitrary rich text.

### Detailed contracts

- [Editing guide](../../../../docs/guides/editor.md)
- [Hotview Input and Block Rendering](../../development/hotview-rendering.md) — Caching, visible range, navigation restoration, and limitations for large single lists, tables, and long selections.

<!-- mew:implementation:start -->
## Implementation details

- Apply `white-space: pre` and `overflow-wrap: normal` to code block `pre` and retain the existing `overflow-x: auto`. Use the `.tiptap.ProseMirror pre` selector to override Tiptap's default `pre-wrap` injected later. Keep existing line wrapping behavior for regular body text and inline code.

- The Parent File ↑ button opens the first accessible parent directly. See the [Graph and Backlink Engine](../../development/document-graph.md#backlinks) for target order and failure behavior.

- The Backlinks button in the floating navigation uses a shared popup to list titles and paths. It queries through the host's optional `EditorApi.fetchBacklinks` and uses the editor's file link handling. Navigation scope, permissions, state handling, and reverse indexing follow the [Graph and Backlink Engine](../../development/document-graph.md#backlinks).

- Read YAML block and inline arrays/objects and multiline strings in frontmatter as complete properties. When saving the body or other properties, preserve unchanged original YAML and comments to prevent task tags and assignee lists from being reset. Apply explicit changes to values, keys, and types and field deletions as requested. The detailed save contract follows the [Editor Package](../../development/packages.md).

- Changed the shared calendar's date display to segmented year, month, and day inputs. The same `DateField` handles direct editing of single dates and both ends of a date range, automatic segment navigation, preservation of invalid dates, and read-only mode. Keep the calendar open during direct input.

- Handle horizontal touch and pen swipes on the shared `DateCalendar` date grid as month navigation. Vertical scrolling and cancellation do not change the month, and date clicks after a swipe are blocked.

- Replaced the date property's native browser calendar with the shared `DateCalendar` in single-date mode. The task panel retains the same component's date-range selection mode. The detailed contract follows the [Editor Package](../../development/packages.md).

- Reposition the focused cursor after mobile viewport or editor height changes, and restore the height when the keyboard closes. The detailed contract follows [Mobile Editor and Keyboard](../../development/ui-editor-input.md#mobile-editor-and-keyboard).

- Provides Hotview/Plain switching, headings, lists, checkboxes, quotes, collapsible toggles, code blocks, and emphasis.
- `packages/editor/src/editor/blockquote.ts` maps the Hotview blockquote input rule to `| ` while keeping standard `> ` Markdown parsing and serialization. `packages/editor/src/editor/toggle.ts` registers shared `Toggle`, `ToggleSummary`, and `ToggleContent` nodes on both client and collaboration server (`serverExtensions.ts`), handling `> ` input, Enter/Backspace/arrow navigation, read-only local folding, `<details>` Markdown round-trips, `LineFocus` source line numbering, and `clipboardTextSerializer` readable text.
- Position the slash insertion menu above or below the input location based on the screen space available excluding the mobile keyboard. Detailed behavior follows [Basic Editing](../../../../docs/guides/editor.md#basic-editing).

- Isolate Hotview initialization and rendering errors within the document and provide recovery in source mode.
- View switching passes the source line number and its vertical position on screen, and uses the existing restoration observer to maintain the position during editor initialization and delayed rendering. Stop restoration on user input.
- When switching to Hotview from frontmatter title or property lines or surrounding blank lines, restore only the scroll position of the corresponding property area. Do not convert the property panel outside the body into a ProseMirror cursor position, preventing an invalid selection position from scrolling the entire app down.
- Detailed behavior follows [Basic Editing](../../../../docs/guides/editor.md#basic-editing).

- Register the same `TaskList` and `TaskItem` schemas for checklists on the client and collaboration server. Markdown saving, nesting, line numbering, and copying contracts follow the [Editor Package](../../development/packages.md).
- Align list line numbers in the same left gutter as regular paragraphs, regardless of nesting depth. Lists containing internal file links also retain the body line height.
- Align property line numbers with the x-coordinate of title and body line numbers, and move handles and field contents right to prevent overlap. Provide mouse and touch reordering; a type menu accessible by right-click, click, and keyboard, with field deletion at the bottom; adding and deleting selection options; and restoration of types and options after reopening the document. The storage format follows the [Editor Package](../../development/packages.md).
- Always show line numbers for the first line of an empty document and consecutive empty paragraphs. Use separate pseudo-elements for the input hint and line numbers, and retain the existing `<br/>` save contract for intermediate empty paragraphs. Save the final empty input paragraph as a single trailing newline and use the immediately following source line number. Deleting a blank line after a bulleted list or checklist leaves no extra blank lines or skipped numbers.
- Show source line numbers for horizontal rules in the same left gutter as the body.
- Hotview line numbers show the starting Markdown line of the current body content and update immediately after edits in the middle, changes to the final empty paragraph, and frontmatter changes. Calculation and update contracts follow the [Editor Package](../../development/packages.md).

- Single-select and multi-select fields use custom lists that support searching and creating options. Shared storage, compatibility with existing documents, refetching, and failure handling follow the [Editor Package](../../development/packages.md).
- While the body loads, show a translucent black overlay and a centered indicator in the editor area and block editing.
- Keep tab switching available and remove the overlay on success or failure.
- The detailed contract follows [Editor Body Loading](../../development/ui-editor-input.md#editor-body-loading).

- Insert a Mermaid flowchart with `/diagram`. In Hotview, show the code by default and open a diagram popup with the image icon button. Retain the standard `mermaid` code fence.

<!-- mew:implementation:end -->

<!-- mew:validation:start -->
## Verification

- `packages/editor/src/utils/clipboardText.test.ts` and `prosemirrorContext.test.ts` cover readable text, rich HTML, Markdown save preservation, merged-table alignment, selection mapping, and safe cut behavior. `server/editor-context-menu-ui.test.ts` checks native copy events and context-menu copies in editable/read-only Hotview and Plain at desktop/mobile widths. See the [implementation record](../../work/editor-readable-copy.md) for results and limitations.

- `server/mobile-editor-keyboard-ui.test.ts` covers immediate native body focus, typing at the selection, repeated cursor taps without blur, absence of a floating button or keyboard suppression, viewport changes, and excluded views in Hotview, Markdown Plain, and code at mobile and desktop widths, with and without the keyboard API. `server/editor-context-menu-ui.test.ts` covers selection menus without changing native keyboard policy. Physical OS keyboard behavior still requires device verification.

- 2026-10-29: `server/editor-code-block-scroll-ui.test.ts` verified preservation of the original two lines, spaces, and tabs in dark and light themes at 1100px and 390px; internal horizontal scrolling for long lines while retaining the editor width; copy button position; regular paragraph wrapping; and read-only mode. Scope and check results follow the [Work Record](../../work/editor-code-block-scroll.md).

- 2026-10-14: Reproduced and fixed an issue where switching from Plain to Hotview in the property area scrolled the app down to an incorrect body cursor position. `server/editor-view-switch-ui.test.ts` passed checks for preserving the view, restoring body lines, and preserving source text on PC and mobile, for guest and logged-in users, and with delayed collaboration initialization. Existing error isolation and source recovery checks in `server/editor-collab-ui.test.ts` also passed. Application to the running app will be checked after the user builds it.

- 2026-10-08: Backlink analysis, actual API, and PC/mobile UI checks passed for hiding the property row; directly opening a single parent; selecting among multiple parents; empty and failure states; external parent path resolution; and parent permission filtering.

- 2026-10-08: `server/document-backlinks.test.ts`, `server/document-backlinks-access.test.ts`, and `server/document-backlinks-ui.test.ts` passed checks for excluding parent files, external references, reflecting changes, API permissions, and popup behavior, keyboard operation, closing, retrying, request cancellation, and opening external document tabs on PC/mobile in both themes. Graph analysis and API permissions, shared overlay unit checks and back navigation UI, and full type, lint, and documentation checks also passed. In additional regression checks, `server/frontmatter-ui.test.ts` failed due to an existing mismatch between `guide.md`/`../guide.md` expectations, and `server/overlay-layer-ui.test.ts` failed due to a mismatch in the expected dock divider click area before opening the popup.

- 2026-10-08: Temporary browser validation using the existing frontmatter UI fixture confirmed a row height of 32px for text, link, single-select/multi-select, and date fields, row spacing of 4px, and read-only height on PC (1280px) and mobile (390px). Targeted lint, documentation description, and documentation allowlist checks also passed. The existing full frontmatter UI regression check stopped due to a mismatch between the expected link path `guide.md` and the actual `../guide.md`.

- 2026-10-05: `server/date-calendar-ui.test.ts` and `server/frontmatter-ui.test.ts` verified direct segment input, automatic navigation, keeping a single popup open, correction of reversed date ranges, preservation of nonexistent dates, deletion, and read-only mode on PC and mobile. Existing `server/date-field-ui.test.ts` and targeted lint also passed. The full type check failed due to an unused variable error in `server/task-schedule-ui.test.ts` outside this work's scope.

- 2026-10-05: `server/frontmatter-ui.test.ts` passed checks using actual mobile touch for left/right month navigation, preserving the selected value, vertical gestures, cancellation, and subsequent date taps, along with PC regression checks. Lint for the changed calendar also passed. The full type check failed due to task Gantt and tag code errors outside this work's scope.

- 2026-10-05: `server/frontmatter-ui.test.ts` passed checks for opening the shared calendar, selecting and saving dates, and closing with Esc on PC and mobile. `server/date-field-ui.test.ts` and lint for the changed UI code also passed. Task UI checks could not be completed because task save code undergoing concurrent changes rejected input and timed out.

- Use `server/editor-keyboard-ui.test.ts` to check that line 28 remains visible in the keyboard-reduced viewport, repeated resizing works, the status bar and auxiliary keys do not overlap, input works, height is restored, and desktop and reading scroll positions are preserved. The OS keyboard itself requires checking on a physical device.

- The following items are user verification criteria, not results of tests run during this documentation cleanup:
  - Check that body content, properties, and list structure are preserved after switching between Hotview and source mode.

- Regression validation:
  - `server/editor-collab-ui.test.ts` injects initialization and rendering errors into the actual collaborative editor to check that the app remains usable, source recovery works, other documents can be opened, body content is preserved, and unnecessary saves are prevented on desktop and mobile.
  - This test does not reproduce the conditions that originally caused a specific user's error.

- Use `server/editor-pane-ui.test.ts` to verify desktop and mobile loading indicators, cache refetching, consecutive switches, and removal of the loading state for empty documents and after failures.

- Use `server/frontmatter-options.test.ts` to verify shared option storage, project and field isolation, concurrent additions, deletion and prevention of restoration from stale seeds, permissions, invalid input, and preservation of a corrupted ledger.
- `server/frontmatter-ui.test.ts` also verifies direct input, creation and selection in the selection popup, duplicate prevention, shared lists in other documents, reopening, and value preservation on save failure on PC and mobile.
- Use `server/frontmatter-ui.test.ts` and `packages/editor/src/utils/frontmatter.test.ts` to verify PC and touch reordering, type switching and value preservation, saving and reopening options and single-select/multi-select fields, opening internal links, displaying external links, Esc, back navigation, outside presses, menu boundaries in both themes, and read-only mode.
- Use `packages/editor/src/editor/markdownBehavior.test.ts` to verify checklist completion states, nesting, Markdown save round trips, and body preservation when mixed with regular lists. `server/editor-line-numbers-ui.test.ts` verifies `[] ` input, completion toggling, continuing with Enter and exiting empty items, Tab nesting, and checkbox/line number layout in both themes on PC and mobile.
- Use `server/editor-line-numbers-ui.test.ts` to verify line 1 in an empty document, nonoverlapping input hints, consecutive empty paragraph numbers, `<br/>` saving, and restoration of line 1 after deleting everything on PC and mobile.
- Use `packages/editor/src/editor/lineFocus.test.ts` and `server/editor-line-numbers-ui.test.ts` to verify line numbers for insertions and deletions in the middle, the final empty paragraph, multiline lists, code, horizontal rules, and property changes.
- Use `server/editor-view-switch-ui.test.ts` to verify view preservation after switching to Hotview from the property area, delayed collaboration initialization, repeated view switching, preservation of source line 180, reading positions with the cursor offscreen, and source preservation on PC and mobile for guest and logged-in users.

- Use `server/editor-diagram-ui.test.ts` to verify default code display and the image button popup on desktop and mobile, Esc, closing, focus restoration, and syntax errors and recovery. `packages/editor/src/serverExtensions.test.ts` verifies round-trip preservation of Mermaid fences through the collaboration schema.

- Use `packages/editor/src/editor/slashMenuPosition.test.ts` to verify placement below, placement above in a keyboard-reduced viewport, viewport movement, height/width limits on narrow screens, and shrinking search results. Keyboard animations on physical devices require user verification.

- Use `packages/editor/src/editor/toggle.test.ts`, `packages/editor/src/serverExtensions.test.ts`, and `server/editor-toggle-ui.test.ts` to verify `| ` blockquote input, `> ` toggle creation, Enter/Backspace/arrow navigation, collapse/expand in editable and read-only modes on desktop and mobile in both themes, `<details>` Markdown and collaboration round-trips, source line numbers, and readable clipboard copy.

<!-- mew:validation:end -->

- 2026-10-03: Verified deletion and recreation of the final empty paragraph after bulleted, ordered, and checklist items, the final source newline, and line numbers after rereading. PC and mobile Backspace regression checks, 132 editor and memo collaboration checks, the full type check, and lint for changed code passed.
