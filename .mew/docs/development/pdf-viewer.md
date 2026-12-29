---
title: "PDF Rendering, Ink Annotation, and Saving Contract"
created: 2026-09-15
updated: "2026-12-29"
description: "Defines the contracts for revision-pinned PDF.js range loading, prioritized rendering, canvas reuse and virtualization, mobile touch pinch-to-zoom, color inversion, fullscreen, compact floating tools following the UI style standard, conditional saving to the original file, draft lifetime, file limits, and verification; includes required agent build verification and user-owned server lifecycle operations."
상위파일: "MOC.md"
---

[Usage](../../../docs/guides/editor.md#reading-and-annotating-pdfs) · [ADR 0147](../history/decisions/0147-mew-canvas-pdf-and-ink-annotations.md)

## Execution and Rendering

`MediaViewer` lazy-loads `pdf-viewer.tsx` only in PDF tabs. It uses the installed PDF.js display API instead of the browser's built-in PDF iframe. The PDF.js worker parses PDFs, while app-created Canvas and text layers handle display and ink annotations. No other PDF UI framework or CDN is used.

- `pdf-runtime.ts` starts the PDF.js worker and requests the first 256 KiB from `/api/pdf` or `/api/fs/pdf` in parallel. The same response supplies the revision and edit permission. Small PDFs open from those bytes alone. For a partial response, `PDFDataRangeTransport` supplies the first bytes and fetches subsequent ranges through the workspace client with the original revision. Check the returned revision, bounds and byte count before handing a chunk to PDF.js. A failed read stops the load and offers a retry without discarding ink. Automatic full-file prefetch and streaming stay disabled. First-page byte requirements depend on document structure. Saving requires the entire original.
- Only visible pages and one page before and after are mounted. Page offsets are calculated using a cumulative height array and binary search. Before a page is visited, its size is estimated from the first page; it is then corrected using the visited page's actual size, rotation, CropBox, and UserUnit. When preceding page sizes are corrected, zoom changes, or the split pane width changes, the current reading page is preserved before paint.
- The document queue paints the reading page first, then other visible pages, then the neighbors in scroll order. A canceled page read releases the queue immediately. PDF.js schedules display continuations on animation frames. Text extraction starts separately when a page becomes visible. The viewer keeps its text nodes while the adjacent page stays mounted so selections can span pages. Native scrolling updates the React view when the reading page, visible range or pane size changes.
- A single canvas is limited to 4 million pixels, 8192 pixels per side, and DPR 2. Reserve space for partial pages and neighbors so crossing a boundary usually leaves the raster resolution unchanged. Split the 16 million pixel budget across page slots, with 40% for paper and 30% each for completed and live ink. The completed layer allocates pixels only for annotated pages. The live layer allocates on the first pen or highlighter stroke and releases its buffer when switching tools. The paper's CSS size stays fixed when resolution is capped.
- In selection mode the unused live layer budget allows up to four recently viewed paper canvases totaling at most 4 million pixels. Reuse requires the same document, page, scale and pixel ratio. Changing tools or closing the document releases the cache. Replacement work buffers and PDF.js decoding memory are separate from this budget.
- Leaving a page cancels its tasks and releases the operator list and ink buffers. Unmounting the viewer aborts requests and destroys the document and worker. Scroll saving and restoration connect `.pdf-scroll` and `.pdf-pages` to `EditorPane`'s existing [UI contract](ui-contracts.md) and `scrollMemory`.
- `pdf-assets-plugin.ts` serves the installed PDF.js version's minified worker, CJK CMaps, standard fonts, WASM/JS decoders, ICC, and licenses at `/pdf-assets/<version>/`. Development middleware and production asset emission use the same file set. The server must apply the new viewer and assets together.
- CSP retains `frame-ancestors 'none'` and `object-src 'none'`. `'wasm-unsafe-eval'` in `script-src` allows WASM compilation for local image decoders; JavaScript `'unsafe-eval'` is not added. No UI is provided for executing PDF scripts or form actions.

## Floating Tools and PDF Fullscreen

Zoom and pen width are selected from the shared `SelectField`'s custom lists. The current zoom level set with zoom buttons also remains in the option list. Lists are portaled to body in a regular editor pane and to the PDF root in fullscreen, avoiding clipping by the floating bar's transform and overflow or the fullscreen boundary. Fullscreen exit is also registered in the shared overlay stack, so Esc or Back closes the dropdown first and exits fullscreen on the next input. Navigating the list alone does not change zoom or width.

Navigation, saving, ink, color, and fullscreen controls are collected in one translucent floating bar centered near the bottom over the document without a CSS `transform`, using the shared `mew-overlay-surface` (70% theme tint, 16px blur, viewport-aligned gradient), a 1px `edge-bright` border, `8px` corners, and `4px` inner padding under the [UI style standard](ui-style.md). Icon buttons provide a 24px target on desktop and 32px for coarse pointers with 16px icons, `4px` corners, and shared `HoverTipLayer` tooltips (`data-tip`, portaled to the PDF root in fullscreen). The primary Save button uses the shared `.mew-accent-button` vertical gradient (`12%` mix, or `8%` on Paper and low-contrast custom themes). In narrow panes, redundant zoom buttons and save text are reduced, and the ink row scrolls horizontally. Space equal to the tool height is reserved at the end of the body so the last content remains readable without being covered. Status and save errors also appear inside the bar.

Two-finger touch pinch-to-zoom on `.pdf-scroll` scales `.pdf-pages` live via GPU transform around the gesture midpoint while keeping native workspace page zoom suppressed, then commits the rounded 25–400% zoom and exact scroll anchor in `useLayoutEffect` before paint so PDF.js rerenders crisply without jumping. Starting a pinch cancels any brand-new touch stroke started just before the second finger landed, consumes the remaining finger until all touches lift, and restores the preview on `touchcancel`. Single-finger panning and desktop `Ctrl/Cmd+wheel` browser zoom remain unchanged.

`use-pdf-fullscreen.ts` requests `requestFullscreen` only on the **div inside the PDF**. It does not target the entire document or app root for fullscreen. If unsupported or denied, it switches the persistently mounted `pdf-stage` dialog to the top layer with `showModal`. This escapes ancestor pane transforms and overflow and the app's high z-index, and blocks input to external UI. This fallback does not guarantee hiding the browser address bar.

Entering and exiting fullscreen does not recreate the viewer DOM or PDF worker. Existing page position correction and drafts are preserved. It handles the exit button, Esc, and native fullscreenchange, keeps Tab focus inside the PDF, and returns focus to the entry button on exit. On unmount, it cleans up fullscreen, modal state, and event listeners owned by this viewer. The large-download confirmation dialog is portaled to the PDF root outside the floating bar so it is not clipped by blur/transform or displayed outside fullscreen.

Verification in `server/pdf-viewer-ui.test.ts` includes native fullscreen, blocked app UI hit-testing, Esc, preservation of the same worker and draft, fallback after mobile API rejection, focus, the exit button, and reopening. API references are [MDN Fullscreen](https://developer.mozilla.org/en-US/docs/Web/API/Element/requestFullscreen) and [modal top layer](https://developer.mozilla.org/en-US/docs/Web/API/HTMLDialogElement/showModal).

## Color Inversion

The `pdf.invertColors` toggle in the floating toolbar is viewer-local state and defaults to off. It communicates its active state through `aria-pressed` and is available in read-only mode. CSS `filter: invert(1)` is applied to `.pdf-inverted .pdf-page` to invert the white paper, PDF content, text selection, completed ink, and current stroke together after compositing. Tool UI and color swatches retain their original colors. Per-page filters preserve virtualization and Canvas pixel budgets without triggering PDF reparsing or Canvas rerendering. PDF bytes, ink colors, and saved drafts do not change, and the state persists through fullscreen, zoom, scrolling, and saving while the viewer remains mounted.

## Ink Annotations and Saving

Input uses Pointer Events, pointer capture, and coalesced events. During movement, only the current-stroke Canvas updates per frame, without updating React state. Coordinates are stored in PDF coordinates using `PageViewport.convertToPdfPoint`, and completed strokes are simplified with a tolerance of 0.25 screen pixels. The pen draws rounded vector lines, the highlighter draws transparent yellow lines, and the eraser deletes newly drawn strokes as whole strokes. Single-point input and pointer cancellation are also preserved.

PDF saving is explicit. PDF-LIB runs in a separate worker to add `/Ink`, `/InkList`, color, width, opacity, vector `/AP` appearance streams, and print flags. Original pages are not converted to images. Original text, page sizes, rotation, and annotations from other tools are preserved. Saving the PDF and downloading a copy use the same serialization path. Saving to the original file does not create a Git commit.

- The original-file save API accepts `PUT`, `Content-Type: application/pdf`, `If-Match: <opening revision>`, and a binary body. It checks existing authentication and guest file permissions before and after upload. External paths are restricted to manager/owner, and `archives` in the resolved path is read-only. Symbolic links pointing outside the project or to blocked directories are rejected.
- The maximum upload size is **100MiB**. Reading is not subject to this upload limit. Annotated large documents can be downloaded as copies if browser memory permits.
- The version consists of device/inode/size/mtimeNs/ctimeNs. Range requests are pinned to the same version to prevent mixing chunks from before and after a change. Saving without a version returns 428; a change conflict returns 409.
- Writes are serialized per resolved path. Data is written to a temporary file in the same folder, permission bits are preserved, and fsync is performed; the version is then rechecked before replacement by rename. Failed temporary files are removed. This is not a distributed transaction that also locks the extremely short race window in which another OS process can write between the final check and rename.
- During saving, viewers of the same document in the same window share an edit lock. On success, they reopen the new original and remove saved strokes from the draft. On failure, the draft is retained. Documents whose original bytes have already been obtained can download an annotated copy even after a conflict. If the original changes while some Ranges remain unreceived, the entire old original cannot be recovered.

## Drafts and Lifetime

`mew:pdf-draft:<계정>:<PDF URL>` contains only the version and vector strokes. The PDF content is not copied to localStorage. Drafts are separated by project URL and account, and split views in the same window share an in-memory draft. Writes are batched for 250ms after stroke completion, flushed on unmount and pagehide, and a beforeunload warning is provided when unsaved ink exists. Undo retains the most recent 50 operations.

Drafts are important data under the [browser storage contract](browser-storage.md) and are excluded from cache cleanup. Storage blocking and quota errors appear on screen. If a recovered draft's version differs from the current original, it is neither applied nor deleted automatically; an explicit discard-draft button is provided. Drafts permitted by storage survive refreshes and tab reopening. Real-time ink merging across separate browser windows is not supported.

## Supported Features

- Page navigation, fit to width, 25–400% zoom, text selection and copying, pen color and width, highlighter, erasing new ink, undo/redo, saving to the original file, and downloading a copy.
- Saved annotations are displayed as part of the original PDF and cannot be edited again with this viewer's eraser or undo. Other PDF tools can handle them as standard annotations.
- Password entry and reading are supported for password-protected PDFs, but resaving ink annotations in encrypted, digitally signed, or certified PDFs is not supported. This is not a tool for preserving digital signatures and adding incremental signatures.
- Full-document search, OCR, a table of contents panel, link/form interactions, and real-time collaborative ink annotations are not provided.

## Verification

- `src/utils/pdf-render.test.ts` checks queue priority, cancellation, stable budgets and cache eviction.
- `src/utils/pdf-geometry.test.ts`: page position lookup across 10,000 pages, mixed sizes, pixel/per-side budgets, and stroke simplification.
- `src/utils/pdf-annotations.test.ts`: standard annotations, appearance streams, point input, rejection of invalid coordinates, and preservation of the original, existing annotations, rotation, and CropBox.
- `server/pdf.test.ts`: version conditions, Range, concurrent writes, atomic replacement, permission modes, and preservation of the original on error.
- `server/pdf-access.test.ts`: guest viewing/editing through the actual API, external file roles, archives, path traversal, and symbolic links.
- `server/pdf-assets.test.ts`: output of the worker, CJK resources, fonts, decoders, and licenses matching the installed version.
- `server/pdf-viewer-ui.test.ts`: checks a single-request 500-page document, jumps across distant pages, paper reuse, lazy ink and text layers, large-file range failures and recovery during opening and saving, virtualization, ink, undo/redo, draft recovery after tab reopening/refresh, PDF saving, copy download after conflicts, mobile pinch zoom above 100% with unchanged viewport scale, mobile/dark/light UI, and read-only behavior in actual Chromium with production CSP. APIs and files are isolated fixtures. Measured times depend on fixtures and host load and do not guarantee performance for actual scanned documents or mobile devices.

Actual iOS/Android pen devices and the full range of large scans, CJK fonts, and complex vector documents require separate device validation. After implementation changes, run the required build under the [execution rules](getting-started.md); agents must not start, stop, or restart servers.

API references: [PDF.js display API](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib.html), [PDF.js Canvas examples](https://mozilla.github.io/pdf.js/examples/), [PDF-LIB save API](https://pdf-lib.js.org/docs/api/classes/pdfdocument).
