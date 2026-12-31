---
id: "mew-editor-references"
parent: "mew-editor"
title: "Links, file references, and attachments"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-31"
status_hash: "7de6eaf2f2c15edc7c1f36bdcbbfd8639072863ca76586cd4dcc07f7c56c6cc2"
files: ["packages/editor/src/editor/LinkTooltip.tsx", "packages/editor/src/editor/file-link.ts", "packages/editor/src/editor/editor.css", "packages/editor/src/ResizableImage.tsx", "packages/editor/src/MediaNodes.ts", "src/components/EditorPane.tsx", "src/utils/editor-image-url.ts", "packages/editor/src/editor/image-source-context.ts", "packages/editor/src/Editor.tsx", "packages/editor/src/editor/uploadInsertion.ts", "packages/editor/src/types.ts"]
commits: []
description: "Markdown links, file references, and attachments in the editor. Covers live child-page titles, arrow key navigation between text blocks and inline links, tab navigation, file mentions across Documents and the workspace, relative image paths, the 50vw minimum for automatically sized images, Hotview media preparation, image replacement, audio and video embeds, multi-file upload selection and ordered insertion, large-file confirmation, upload progress, permissions, portable document assets, link repair after moves, Git behavior, and playback restrictions."
상위파일:
  - "MOC.md"
  - "_document-code-media-editing.md"
---

## Requirements

- Connect links, project files, images, and attachments to documents.

### Scope

- Provides link insertion and editing, file mentions, multi-file uploads and drops, multi-media pasting, and resizing.
- Hotview opens the [agent media preparation dialog](../terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#media-preparation) for media from the picker, clipboard or drop after large-file confirmation. The upload uses the confirmed bytes without a second compression pass. Cancel discards the batch.
- In editable project Markdown, enlarge a photo and select the pencil, or use the pencil on a video. Saving a managed PNG, JPEG or WebP [replaces the file](../../decisions/0246-attachment-image-replacement.md) for all references and preserves Markdown, alt text, title and width. Other changed media uploads replace the selected embed's source link.
- In editable mobile Hotview, **Attach file** uses the same multi-file picker as **Upload File** in the slash menu. Both embed images, audio, and video based on the upload's media type and insert links for other files, uploading multiple selected, dropped, or pasted files sequentially and inserting them in order (separating consecutive inline links with a space) without shifting mobile focus away from outside the body. The paperclip inserts at the cursor or the start of the selection.
- Apply the [large-file confirmation](../../../../docs/guides/editor.md#uploading-large-files) before uploading a selected, dropped, or pasted file. Canceling leaves the document without a link to that file.
- Show each pending file’s name and [PercentIndicator](../../development/ui-recovery-feedback.md#percent-indicator), including images, video, audio, and other files. Keep the indicator visible while the server completes the request.
- Hotview `@` searches the current file's scope, including collapsed folders. From Documents, type a filename or workspace-relative path such as `@src/main.ts` to link to other workspace files. Matching ignores case and uses a name prefix or, for queries containing `/`, a path prefix. Up to eight permitted results appear, with local matches first.
- Internal file links are distinguished as inline items with icons and backgrounds. Subdocuments of the current document and other internal documents retain the same border, with leading icons distinguished as a down-and-right arrow and a document icon, respectively. Files outside the configured Docs folder display a diagonal arrow on the right of the existing item. External URLs remain underlined hyperlinks.
- In Hotview, a link to a child page in Documents shows the child's current title when its Markdown label matches the child’s filename without the extension. For a folder representative, the default label is the folder name. Opening the parent reads the saved title, and edits in another pane update the label as you type. A missing title or unreadable target falls back to the saved link text. Custom labels keep their wording. Displaying a title leaves the parent's Markdown untouched. See the [page rename rules](../../development/document-pages.md#change-handling).
- The display text of internal file links in Hotview cannot be edited directly. A regular click on an internal document link, including subdocuments, opens it in the same tab without a tooltip and adds it to that tab's visit history. Ctrl/Cmd+click opens a new tab, which does not inherit the previous tab's visit history. Even if another tab displays the same document, same-tab navigation stays in the originating tab and does not merge document visit histories.
- Use Ctrl+L to pass the selected file path and line range to the target input.

### Boundaries and limitations

- Inserting a YouTube node and allowing actual playback are separate; deployment CSP restrictions remain.
- Viewing an attachment also requires file permissions for the attachment itself.
- New uploads into project Markdown use the project's `assets/` directory. The server returns an encoded path relative to the document. Documents tabs use their owning workspace root even when the Documents folder is nested. Uploading does not stage the asset or commit it. Keep the file with the document when sharing the project. Existing Mew asset URLs retain their original targets. [Decision 0233](../../decisions/0233-portable-document-attachments.md).
- Moving or renaming a document, attachment, or containing folder in Mew updates relative links in editable Markdown. Server File Explorer also updates these links for moves within the active project. See [file move handling](../../development/document-pages.md#change-handling).

### Detailed contracts

- [Editing guide](../../../../docs/guides/editor.md) · [Per-tab document navigation contract](../../development/ui-editor-input.md#editor-tab-visits-and-document-navigation) · [Attachment permissions](../../development/access-control.md)

<!-- mew:implementation:start -->
## Implementation details

- Provides link insertion and editing, file mentions, file uploads and drops, image pasting, and resizing.
- `fetchFileCandidates(signal)` in `createEditorApi(project)` retrieves permitted file paths from the existing full-tree API. It queries once when the `@` menu opens and filters candidates locally during typing. Closing the menu or changing the document scope cancels pending queries and ignores late responses. If no candidates are available during the query, a loading indicator is shown; on failure, candidates from the tree already loaded by the host are retained. Hotview stores a relative link, encoding spaces, parentheses, `#`, and `?`. For non-Markdown results outside Documents, it uses the filename with extension without reading the file body. Document links use the title when available.
- Hotview in Documents and [agent input](../terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) share `useFileMentionSearch`. A nonempty query triggers `GET /api/search/files` with `scopes=root` after 60 ms without input. The server returns up to 50 permitted matches from its catalog. Local candidates remain selectable. A new query, closing the menu or changing scopes cancels pending work. Permission changes discard and reload the results. Hotview skips files already under the configured Documents root and converts other matches to paths relative to that root.
- The default action for internal document and subdocument links switches the document in the current tab. Matching back and forward icon buttons navigate document visits in the current tab. They are pinned to the upper-left edge of the editor body, separate from the upper-right file tools. A direction is disabled when no entry is available; opening another document after going back clears forward history. A new tab opened with Ctrl/Cmd+click starts with both back and forward disabled. The recent visit order for tab selection and closing, and document navigation history, follow the [shared UI contract](../../development/ui-editor-input.md#editor-tab-visits-and-document-navigation).
- Internal file links are displayed at a compact height without vertical padding, preserving text and icon sizes and body line height, and wrapping within the sentence flow. Only the Hotview display changes; the existing Markdown format is preserved.
- Internal file links render as non-editable regions, with the cursor and partial selections snapped to link boundaries. Deleting the entire link and editing surrounding text remain supported. Link names and targets can be edited in source mode.
- Even in a paragraph containing only an internal file link, clicking either side of the link or the blank space to its right on the same line places a visible cursor outside the link for typing. The small cursor positions before and after the link are Hotview decorations; no spaces, hidden characters, or HTML are added to Markdown.
- At an internal file link boundary, Left or Right moves across the whole link in one keypress. Between links, each press crosses the next link in that direction, even when one plain space separates the links in Markdown. Holding either arrow moves the caret between a heading or paragraph and a row of links in document order. Leaving the last file link with Right preserves the Markdown, including at the end of the document. End moves to the end of the current visual line, after its last link if the line ends with one. Shift+arrow selects the entire link.
- Cursor position decorations set `ignoreSelection` so the caret does not return inside the link or disappear after the browser's asynchronous `selectionchange` processing. Actual document selection positions and surrounding input use the existing editing model.
- The host injects the current file's absolute path and configured Docs root. If the target resolved from relative paths, URL encoding, queries, and anchors is outside Docs, an upper-right arrow is displayed. If a Markdown target inside Docs is a subpath of the current document, the leading icon uses Iconoir `LongArrowDownRight`. All internal file links retain the same 1px border, background, and icon size. `_폴더이름.md`, `MOC.md`, and `_MOC.md` use their containing folder as the subpath base; a standalone `name.md` uses `name/`. Links to the document itself, sibling and parent documents, and attachments retain the existing border. This display updates when the link target, document path, or Docs settings change and is not stored in Markdown.
- Internal links have a trailing outer margin of 2px. Wrapped links display left and right borders and rounded corners only at the overall start and end, leaving intermediate boundaries between wrapped lines open.
- Relative link paths are preserved even when `..` traverses outside the project root. Absolute paths and local `file://` links are also resolved, and targets outside the project open through the existing server file API and `@fs:` tabs. Files in other projects, hidden files, and system files readable by the server OS appear in the same editor and media viewer. External Markdown and SVG files start in Hotview, and relative links within external Markdown open relative to the file's actual folder. Server file feature permissions and OS access permissions are still checked.
- Detailed display behavior follows the [editing guide](../../../../docs/guides/editor.md#links-and-attachments).

- Relative `src` values in Markdown images are resolved against the document folder and project scope. `EditorPane` injects `EditorApi.resolveImageUrl`, and the Hotview image node view uses React context to convert only the display URL to `/api/raw` or `/api/fs/raw`. The original `src` and size attributes are preserved in collaboration and Markdown storage, and URLs are recalculated even when only the document path changes while the body stays the same. Existing upload API, HTTP(S), data, and blob URLs are not reinterpreted. The existing raw API owns file access permission checks.

- For images without a specified width, Hotview limits height to `40vh` unless that would make the image narrower than `50vw`. The minimum width takes priority even for small originals. All images preserve their aspect ratio and fit within the available text column. Explicit widths override automatic sizing. Resizing the window leaves Markdown and size attributes unchanged.

<!-- mew:implementation:end -->

<!-- mew:validation:start -->
## Verification

- `packages/editor/src/editor/uploadInsertion.test.ts` and `server/mobile-editor-keyboard-ui.test.ts` verify `multiple` file-picker selection on mobile **Attach file** and desktop `/upload`, sequential multi-file uploads, ordered insertion with inline link spacing, multi-image paste, multi-file drop, concurrent edit position tracking, large-file confirmation filtering, partial failure retention, and preservation of mobile non-focus state (`focus = false`). Uploads and document hosts use isolated test doubles.

- `server/editor-file-mentions-ui.test.ts` verifies candidate queries for deep folders absent from the explorer on desktop and mobile, one tree request per menu opening, workspace file links from a custom Documents root, switching between Documents and regular project scopes and blocking late responses, link storage with titles and special-character paths, and fallback to existing candidates on query failure. File and tree APIs use isolated test doubles.

- 2026-10-22: `editor-tab-navigation-ui.test.ts` verified regular/Control/Meta clicks, subdocuments, relative paths, same-tab back/forward navigation, forward history branching, new-tab initialization, MRU closing, independent histories for duplicate document tabs, single selection, and individual closing at 1280px in dark theme and 390px in light theme. The 11 state checks in `editor-tab-navigation.test.ts` and `editor-tab-navigation-state-ui.test.ts` and regressions for external links, backlinks, tab caching, tab dragging, and docking also passed. Draft preservation on save failure, delayed-response races, document renaming/deletion, tab movement, and restoration boundaries were verified, and type, lint, and documentation checks also passed (including existing lint warnings). APIs, files, and accounts use isolated test doubles; actual macOS key input, builds, and application to the server were not verified.

- The following items are user verification criteria, not results of tests run during this documentation cleanup:
  - Verify that references open the correct files and lines, and that image resizing, attachment saving, and permission blocking remain intact.
  - Verify that regular clicks on internal document and subdocument links switch documents in the same tab, while Ctrl/Cmd+click opens a new tab. Verify per-tab back/forward navigation, disabled controls at both ends, empty history in new tabs, and clearing of forward history when navigating to a new document after going back.
- Use `packages/editor/src/editor/markdownBehavior.test.ts` and `server/editor-line-numbers-ui.test.ts` to verify distinctions among subdocuments, regular internal documents, and files outside Docs, along with shared borders, distinct subdocument icons, arrows for files outside Docs, and Markdown preservation in both themes on desktop and mobile.
- Use `packages/editor/src/editor/markdownBehavior.test.ts` to verify that the cursor cannot enter internal links, that entire links can be selected and deleted, that surrounding text can be entered, that external link text can be edited, and that Markdown survives round-trip saving.
- In `server/editor-file-link-caret-ui.test.ts`, navigate back and forth with both arrow keys across standalone links, links within body text, and adjacent links on desktop and mobile, then wait two rendering frames and verify that the caret is on the correct side outside the link and has a height greater than 0. Also verify preservation of link names and Markdown without hidden characters after English and Korean input.
- In `server/editor-line-numbers-ui.test.ts`, verify a visible caret and English and Korean input after clicking either side of a standalone link or the blank space to its right on desktop and mobile, along with preservation of the link name and Markdown.
- `server/editor-line-numbers-ui.test.ts` checks that internal links do not increase list line height, that long names wrap, that nested list line numbers align, and that source text is preserved in both themes on desktop and mobile.
- `server/editor-external-links-ui.test.ts` verifies rendering of Markdown from other projects and subsequent relative links, and opening system text files and `file://` links on desktop and mobile. `fuzzy.test.ts` and `editor-files.test.ts` verify traversal outside the root, absolute paths, encoding, and tab scope.
- Check internal file links' inline backgrounds, wrapping of long names, and light/dark themes, and verify that external link underlines, Markdown round-trip saving, and link editing behavior remain intact.

- `src/utils/editor-image-url.test.ts` checks README, Documents, parent-folder, outside-project, and space-encoded paths, and preservation of existing upload and external URLs. `server/editor-relative-images-ui.test.ts` checks loading of 2 README images and 4 introduction images in actual Hotview, switching between documents with identical body content on desktop and mobile, and edit saves that preserve relative paths.

- `server/editor-relative-images-ui.test.ts` checks that a tall image stays at half the viewport width even above `40vh`. It also checks original aspect ratios, container heights, alignment of subsequent line numbers, and unchanged Markdown for default images and images with specified widths as the window width changes from 1200px → 390px → 1200px.

<!-- mew:validation:end -->
