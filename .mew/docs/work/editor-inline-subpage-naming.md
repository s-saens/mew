---
title: "Name editor subpages inline"
description: "Records /page title entry inside the child-page link, the original inline name field, IME and cancellation safeguards, caret restoration, isolated browser and static checks, the additional diagram-test fixture blocker, and the November 28 fixes for stale child-page titles and keyboard navigation across adjacent links and between link rows and headings."
created: "2026-10-30"
updated: "2026-11-28"
---

Replaced the Hotview `/page` name dialog with a focused field at the command position. Enter or the check icon creates the child page; Esc or the cancel icon returns to editing. Empty names and IME confirmation do not submit. Navigation or loss of creation access cancels unfinished entry. Current behavior is owned by the [document page contract](../development/document-pages.md) and [Documents feature](../features/projects-files-search/documents-and-document-map-management.md); user actions are documented in the [editor guide](../../../docs/guides/editor.md#basic-editing).

The field uses a local ProseMirror decoration and React portal, keeping unfinished names outside Markdown, autosave, and collaboration data. Its insertion position follows body edits. The host receives the confirmed name and retains the existing draft saving, parent promotion, link insertion, and tab handling. Slash menu selection prevents default mouse focus changes so the new field retains focus.

Review found that Enter on the focused Cancel button could submit; Enter submission now applies only to the input. Browser checks also exposed lost keystrokes immediately after cancellation beside a file link in collaboration mode. CDP breakpoints in `EditorView.focus` were used to inspect the model selection and focus call stack. Refreshing focus-dependent caret widgets after returning focus fixes immediate typing. Temporary debugger instrumentation and connections were removed.

`node --test server/editor-page-command-ui.test.ts server/editor-file-link-caret-ui.test.ts packages/editor/src/editor/slashMenuPosition.test.ts` passed all six tests. The page command fixture covered 1100px dark and 390px light layouts, with and without collaboration: inline location and focus, no dialog, viewport fit, empty-name rejection, IME Enter handling, body edits while naming, confirmation and cancellation with keyboard and buttons, immediate typing after cancellation, navigation and access-change cancellation, exclusion of unfinished names from autosave, duplicate and nested creation, and preservation of links, drafts, parent tabs, cursor, focus, and scroll during path changes. Desktop and mobile input captures were inspected.

The additional `server/editor-diagram-ui.test.ts` check did not reach its browser assertions because the installed Rolldown rejected CSS imports handled by that test's existing fixture loader. Its companion slash-menu positioning tests passed. That unrelated fixture was left unchanged. The passing file-link fixture emitted dependency `use client` warnings.

`npx tsc -b` passed. Targeted `npx oxlint` completed without errors; existing React warnings in `Editor.tsx` and `EditorPane.tsx` remain. `npm run check:docs` passed with 552 descriptions and no metadata or local-link errors. `git diff --check` passed for the task scope.

No app build, deployment, launcher execution, or server start, stop, or restart was performed. Browser checks used isolated request and collaboration doubles. Physical mobile keyboards and simultaneous remote structural changes remain unverified; the user applies the changes to the running instance.

## November 28, 2026 — Child titles in the parent editor

A child link kept the name inserted by `/page` after a frontmatter title edit. Hotview now reads the accessible target's saved title and listens for local title edits. A structural rename also updates the default link text alongside the destination. The [link display contract](../features/document-code-media-editing/links-file-references-and-attachments.md#scope) and [page rename rules](../development/document-pages.md#change-handling) cover both cases. An old label that already differs from the filename is indistinguishable from an authored alias.

All 48 focused tests passed across the page command, file-link caret, tab navigation, Markdown editing, page operations, and title previews. Isolated Chromium verified the visible and accessible link name on desktop and mobile, navigation to the child and back after another title edit, and preservation of the alias and parent source. The page-command fixture now serves its entry module at one URL so its collaboration checks use a single Yjs instance.

The TypeScript and Vite build passed. Repository lint completed with warnings. The documentation check validated the descriptions and reported 39 link errors outside the three edited pages. Verification used local fixtures and the project build. Deployment and server restart were disabled for this request.

## November 28, 2026 — Type the title in the child-page link

The former name field and its two buttons occupied more space than the link they created. The draft now uses the saved link’s bent arrow, typography, padding, and border. The title receives focus and grows with the text up to the available width. Enter creates the page and Esc cancels. See [inline child page creation](../development/document-pages.md#inline-child-page-creation).

The page-command test passed in isolated Chromium at 1100px and 390px with collaboration enabled and disabled. It compared the arrow and width before and after creation and checked long titles, Korean IME confirmation, cancellation, and parent edits. The file-link caret test and 21 slash-menu and document-page tests passed. The project build passed and lint completed with warnings. The documentation check validated all wiki descriptions and reported 39 broken links outside the edited pages. Verification used simulated mobile input and local fixtures.

## November 28, 2026 — Move the caret across child-page links

On a line of child-page links, Left and Right could take two presses to cross one item, and End could leave the caret short of the last item. The [file link contract](../features/document-code-media-editing/links-file-references-and-attachments.md#implementation-details) now specifies one step per link and the final caret position for End.

The caret browser test passed for both adjacent links and links separated by a space. It checked entry from the previous line with Down, the visible caret and model position after each Left and Right press, Home, End, Shift+End selection, and insertion after the last link. A wrapped row in a narrow viewport confirmed that End stops on the current visual line. The 26 file-link and Markdown model tests passed. The page-command and gutter browser tests also passed on rerun.

All ten desktop file-link composition cases passed in the IME browser suite. Its mobile setup still waits for the keyboard button removed by [ADR 0098](../decisions/0098-native-mobile-editor-keyboard.md), so 21 mobile cases timed out before composition began. A temporary run using the current body-tap gesture passed all 11 focused mobile cases in 390px touch Chromium, covering Korean input on either side of five links and cancellation followed by another composition.

The TypeScript and Vite build passed. The documentation check validated 802 descriptions and found 39 existing missing links outside the edited documents. Verification used local fixtures in Chromium. The changes were not deployed.

## November 28, 2026 — Keep the caret moving when an arrow key repeats

Holding Right could move the visible caret past the first two child links and then return it to the preceding heading. Chromium reproduced this loop with adjacent links in an earlier revision. The browser had moved into a caret widget while the document selection still pointed at the heading. Restoring the document selection moved the caret backward. The next revision synchronized the selection on subsequent key events, but the positions still diverged on entry. Right at the end of a link row also triggered Tiptap's link exit command, which inserted a space.

Hotview now sets the document selection on the same keydown that crosses the block boundary. File links use their existing caret slots when leaving the link. See the [file link contract](../features/document-code-media-editing/links-file-references-and-attachments.md#implementation-details).

Isolated Chromium tests held Right and Left across headings, adjacent links, and links separated by spaces in standalone and collaborative editors. Each repeated keydown reached the expected model and browser position with a visible caret and preserved the document. The test also covered holding Right at the final link and typing after an external link.

The 26 file-link and Markdown model tests, the caret test, and the page-command test passed. The line-number browser test timed out once while checking a trailing paragraph and passed on a separate run. The TypeScript and Vite build passed. Repository lint completed with warnings. The documentation check validated 802 descriptions and reported 39 existing missing links outside the edited pages. Verification was local.
