---
id: "mew-editor-code"
parent: "mew-editor"
title: "Code and text editing and in-document search"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-17"
status_hash: "4d8fe6026b3341576de674bb4b2ae85cd1124f3eb3638b2e33e15d8697ed1fc1"
files: ["src/components/InlineAgent.tsx", "packages/editor/src/editor/inlineAgent.ts", "src/components/EditorPane.tsx", "src/hooks/useTabs.ts", "src/components/CodePane.tsx", "src/utils/codeSearch.ts", "src/utils/code-search-panel.ts", "src/utils/code-pinch-zoom.ts", "packages/editor/src/editor/EditorSearchBar.tsx"]
commits: []
description: "Large Markdown source editing, syntax and diagnostics, Find/Replace, and document search controls. Covers inline agent prompts in CodeMirror and Hotview, mobile keyboard activation, editor-local font zoom, floating auxiliary keys, and tab gestures that preserve horizontal scrolling."
상위파일:
  - "MOC.md"
  - "_document-code-media-editing.md"
---

## Requirements

- Edit code and plain text and navigate within the open document.
- Large Markdown files open in Plain with Markdown syntax highlighting and larger headings. CodeMirror renders visible lines even within one long list or table. For the [large file threshold and Hotview behavior](../../development/hotview-rendering.md), see the rendering contract. Select Hotview for rendered tables or live Markdown collaboration.
- For large local Markdown buffers, apply CodeMirror changes to slices of the previous source. The tab still receives a complete string for autosave. External replacements reset the source cache.

### Scope

- Displays line numbers, syntax highlighting, and diagnostics for supported formats.
- Provides in-document find and replace, undo, and redo.
- On mobile, pinch out or in with two fingers to enlarge or shrink text and line numbers in code and plain text. This also applies to read-only files.

- On mobile, tapping an editable Hotview, Plain, or code body focuses it immediately and lets the browser open the keyboard. There is no floating keyboard button or separate activation step. Moving the cursor or using auxiliary keys does not force keyboard dismissal; native selection and the existing selection menu remain available. See [Mobile Editor and Keyboard](../../development/ui-editor-input.md#mobile-editor-and-keyboard).

- When the mobile keyboard opens, reduce the editor height to keep the tapped cursor line and the status bar showing the selected character count and file size above the keyboard.
- The mobile Plain editor displays the shared auxiliary keys before editor focus and after blur or keyboard dismissal. The file-size and selection status row sits below the auxiliary keys and above the Dock or keyboard. The body continues behind the floating keys, and gaps between buttons remain available for document interaction. Trailing scroll space keeps the final cursor line reachable above the keys. Esc, Tab, Ctrl, Shift, and undo and redo for editable files appear as individual rounded translucent floating buttons without an enclosing bar surface. The arrow keys sit at the far right in an inverted T, with Up above Left/Down/Right. Layout and focus follow [Mobile auxiliary key bar](../../development/ui-editor-input.md#mobile-auxiliary-key-bar). Horizontal scrolling in the body does not switch tabs; only swiping left or right on the auxiliary-key area selects the previous or next tab. Markdown Plain follows the same rules.

### Boundaries and limitations


- Language-specific support is limited to extensions that are actually registered.
- Project-wide search is covered by the project and search features.

### Detailed contracts

- [Editing guide](../../../../docs/guides/editor.md)

### Inline agent prompts

In editable code, Plain and Hotview, users with agent access can type `/ai` at a word boundary after whitespace or at the start of a line, then press Space. A lone `"` at the start of a line or after indentation works the same way. Closing quotes, composition events, multiple cursors and nonempty selections keep their normal behavior. The editor consumes the shortcut and keeps the indentation.

The floating input follows the cursor above or below the line, stays within the visual viewport and scrolls internally when space is limited. It has no file or line header: a text input with a close button sits above the controls. Its bottom row reuses the agent composer's runtime icon, model, [quota battery](../terminals-agents-automation/linked-accounts-subscriptions-and-usage.md), effort and send controls on the same surface color. The borderless panel uses a smaller corner radius than other dialogs. Shift+Enter adds a line. Esc dismisses the top overlay and closing the prompt returns focus to the editor. Switching files or views discards the prompt.

Enter or the send button starts the [inline agent request](../terminals-agents-automation/agent-sets-and-tab-creation.md#scope). CodeMirror supplies the line and column. Hotview supplies the source line when available and up to 120 characters of rendered text on each side to locate the insertion point. If the document changes, the previous cursor snapshot cannot submit a request.

### In-document search for code and plain text

- `Ctrl+F`·`Cmd+F` opens a find row at the top of the editor. It groups the search query, current result and total result count, case-sensitive, whole-word, and regular expression options, and Previous, Next, Select All, and Close actions.
- The replace row is collapsed by default and expands when needed. Replace input and actions are hidden for read-only files. At widths of 480px or less, search options remain inside the input, while the result count, Previous, Next, Select All, and Close move to the next row.
- Search options are buttons that indicate their pressed state. Icon buttons use translated accessible names and shared tooltips.
- Search results are counted up to 10,000 matches; beyond that, `+` is appended to the total result count. Search navigation, Select All, replace, undo, and keyboard handling inside the search input retain existing CodeMirror search behavior.
- Select All selects each match individually, up to 1,000 matches. Beyond that, the button is disabled and its tooltip shows the limit. Changing the UI language preserves the search query, replacement string, and expanded state of the replace row.

### Touch zoom

- In the CodeMirror file body and line number area, including Markdown Plain, the font size adjusts from 8 to 40px based on the ratio of the distance between two fingers. The toolbar and overall browser zoom remain unchanged.
- Scrolling is adjusted to preserve the reading position between the fingers. One-finger scrolling, text selection, and keyboard editing retain their existing behavior.
- Pinching does not change the body, selection, or undo history, or trigger autosave. Lifting the remaining finger after a pinch does not move the cursor either.
- The workspace suppresses native page pinch zoom while preserving this editor-local font resizing. Ctrl/Cmd+wheel and browser keyboard zoom are outside that touch policy; see [workspace touch zoom](../appearance-accounts-operations/panel-layout-mobile-and-state-restoration.md#touch-zoom).
- The size persists only in the open editor. If the editor is recreated, such as when switching files or toggling read-only mode, it returns to the default 14px.

<!-- mew:implementation:start -->
## Implementation details

- Reposition the focused cursor after mobile viewport or editor height changes, and restore the height when the keyboard closes. The detailed contract follows [Mobile Editor and Keyboard](../../development/ui-editor-input.md#mobile-editor-and-keyboard).
- `EditorPane` enables the shared `MobileKeyBar` in `CodePane` and keeps the body visible behind the keys down to the status bar. Modifier keys use CodeMirror's existing keymaps and collaborative undo. Panel swipes are owned by [Panel layout and mobile](../appearance-accounts-operations/panel-layout-mobile-and-state-restoration.md).

- Displays line numbers, syntax highlighting, and diagnostics for supported formats.
- `src/utils/codeSearch.ts` connects the dedicated panel in `src/utils/code-search-panel.ts` to the CodeMirror search extension. Search and replace commands and state use CodeMirror, while panel layout, options, and result counts are displayed through the Mew UI.
- The CodeMirror extension in `src/utils/code-pinch-zoom.ts` handles touch events and font size in the scroll area. It allows default one-finger scrolling and handles only pinching in the editor, cleaning up events and pending frames when the editor is removed.

- While the body loads, show a translucent black overlay and a centered indicator in the editor area and block editing.
- Keep tab switching available and remove the overlay on success or failure.
- The detailed contract follows [Editor Body Loading](../../development/ui-editor-input.md#editor-body-loading).

<!-- mew:implementation:end -->

<!-- mew:validation:start -->
## Verification

- `server/mobile-editor-keyboard-ui.test.ts` covers immediate native body focus, typing at the selection, repeated cursor taps without blur, absence of a floating button or keyboard suppression, viewport changes, and excluded views in Hotview, Markdown Plain, and code at mobile and desktop widths, with and without the keyboard API. `server/editor-context-menu-ui.test.ts` covers selection menus without changing native keyboard policy. Physical OS keyboard behavior still requires device verification.

- `server/code-search-ui.test.ts` passed at 680px with Midnight and Korean, 390px with Rose and English, and 320px with Ocean and Japanese. Checks covered expanding find and replace, result counts, search options, recovery from regular expression errors, Previous, Next, Select All, IME input, keyboard navigation and closing, single and all replacements and undo, read-only mode, and preservation of input and expanded state after language changes. Horizontal overflow, button heights of at least 24px, shared tooltips, blocking Esc propagation, the `10000+` display for 10,001 results, the Select All limit, and continued navigation were also verified.

- `server/code-pinch-zoom-ui.test.ts` verifies mobile touch zoom, size limits, preservation of reading position, browser zoom, body, selection, and undo history, read-only and plain-text support, and Markdown Plain support. It also checks one-finger input, cancellation, event cleanup after editor removal, and desktop scrolling. Safari and Chrome behavior on actual phones requires real-device checks.

- Use `server/editor-keyboard-ui.test.ts` to check that line 28 remains visible in the keyboard-reduced viewport, repeated resizing works, the status bar and auxiliary keys do not overlap, input works, height is restored, and desktop and reading scroll positions are preserved. The OS keyboard itself requires checking on a physical device.

- The following items are user verification criteria, not results of tests run during this documentation cleanup:
  - Check highlighting, diagnostics, find locations, and undo after edits in supported files.

- Use `server/editor-pane-ui.test.ts` to verify desktop and mobile loading indicators, cache refetching, consecutive switches, and removal of the loading state for empty documents and after failures.

<!-- mew:validation:end -->
