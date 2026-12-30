---
id: "mew-agent-drawing"
parent: "mew-agents"
title: "Agent Drawing Board"
status: "implemented"
created: "2026-10-16"
updated: "2026-12-30"
description: "Defines the compact single-row drawing toolbar, new drawings, the handoff to media preparation for attached images, transparent previews and PNG exports, touch coordinates at different workspace zoom levels, freehand and Bézier pens with point-level draft undo, opt-in grid and object snapping, transformations, named layers with visibility and ordering, drag-to-adjust number fields, the shaded area outside the canvas, fonts, and layout-independent shortcuts. Covers agent SVG history, document image insertion without agent permissions, storage and access boundaries, isolated loading and render-error recovery, geometry caching, and verification criteria."
files: ["src/components/drawing/DrawingEditor.tsx", "src/components/drawing/DrawingLayers.tsx", "src/components/drawing/model.ts", "src/components/drawing/geometry.ts", "src/components/drawing/svg.ts", "server/agent-drawings.ts", "src/components/AgentPanel.tsx"]
상위파일: "_terminals-agents-automation.md"
---

A vector editor for explaining context to an agent with shapes, text, and annotations on screenshots. Open it from **Add** (`+`) → **Draw a picture** inside the input or with `Ctrl/Cmd+Alt+D` in the input. **Save** retains an SVG history entry for re-editing and adds the same drawing to the current input as a PNG attachment. The pencil in a photo preview opens [media preparation](agent-input-mentions-skills-and-attachments.md#media-preparation). Saving an attachment edit does not create an SVG history entry. Send the message using the existing Send button.

Editable project Markdown also opens the shared board through Hotview's `/paint` or `/그림` command. Saving there inserts a PNG at the command position through the document's existing upload API. This context does not access agent drawing history or require agent feature permission. See the [Hotview contract](../document-code-media-editing/markdown-hotview-source-and-properties.md#drawing-insertion) and [ADR 0115](../../decisions/0115-hotview-drawing.md).

## Scope and Entry Points

The drawing board supports individual editing inside a popup. It does not provide real-time collaborative editing or editing-state synchronization across devices. The same drawing board is used for new messages and editing queued messages, and the saved PNG is attached to the input from which the drawing board was opened. The drawing board cannot be opened in CLI command mode or while attachments are uploading.

If there are unsaved changes, choose **Keep editing** or the red **Close** button before closing; focus starts on **Keep editing**. Duplicate saves and closing are blocked while saving. Switching root projects or hiding the panel closes the drawing board, and saves or uploads that finish late are not attached to another project or another queued message. Previewing, deleting, and sending regular attachments follow the [Input and Attachment Contract](agent-input-mentions-skills-and-attachments.md).

Both entry points use `DeferredDrawingEditor` with a local error boundary around the lazy drawing module. Loading shows a closable dialog. A failed chunk download, module evaluation, or React render shows a drawing-specific alert with **Close**, **Refresh**, and conditional server-restart guidance after an update. Closing preserves the surrounding document and agent input; the app does not refresh automatically. A failed drawing render can discard its in-memory drawing. Reopening does not guarantee recovery because the browser and React can retain a rejected import; refresh after correcting the underlying problem. Shared application fallback behavior follows [runtime error recovery](../../development/browser-startup.md#workspace-initialization).

## Workspace and Grid

The drawing tools occupy one 32px row above the canvas. The dialog keeps the color controls beside the horizontally scrollable tool list. In the embedded image editor, drawing and view controls share one horizontally scrollable row. Both layouts use 24px buttons and 14px icons without separate group backgrounds.

Draw while panning the workspace without setting a canvas width or height in advance. The origin `(0, 0)` is marked with a crosshair and axes. Positive X points right and positive Y points down, with units in workspace-coordinate px. Zooming the view does not change these coordinate values. On the board and in attachment previews, strokes follow the touch, pen, or mouse position at every workspace zoom level.

When editing a finite canvas (such as an opened image or bounded drawing), hovering the canvas border edges or corners switches to resize cursors (`ew-resize`, `ns-resize`, `nwse-resize`, `nesw-resize`) and highlights the active edge. Dragging any edge or corner resizes the canvas interactively while keeping the opposite edge/corner and all objects stationary in world space (holding `Shift` on a corner preserves aspect ratio; holding `Alt` bypasses object edge snapping). Shrinking the canvas smaller than underlying images or objects crops overflowing content live on screen via clipping and exports only the active canvas bounds in SVG and PNG output. Canvas resizes support single-step Undo/Redo.

**Go to Origin** or `0` centers the origin on the screen at the current zoom level. `Ctrl/Cmd+0` returns to a centered origin at 100%. `1` fits all objects in the view, and `2` fits the selected objects. The zoom range is 5–1600%. The wheel pans the view, and `Ctrl/Cmd/Alt+휠` zooms around the pointer. The pan tool, Space+drag, middle-button drag, two-finger panning, and pinching are also supported.

The canvas background is transparent and shows the theme surface. An opaque shade mixed from the theme foreground covers the area outside a finite canvas, including its grid dots, so the canvas edge stays visible in every theme. New strokes use the theme's foreground color captured when the board opens; saved colors remain explicit. Saved SVGs and PNGs retain transparency and exclude the grid, origin, guides, selection indicators, and outside shade.

New drawings show a 20px grid with both snap modes off. Toggle grid visibility and snapping independently in **Snap Settings** (the magnet button). Set spacing to 2–1000px. Grid snapping rounds to the nearest grid point even when the grid is hidden. Enable **Snap to Objects** independently to align shape creation, curve nodes, movement, and resize pointers with other objects' edges and centers. **Object Snap Distance** sets a 1–24 screen-pixel tolerance, initially 6px, independent of zoom. Nearby object anchors take precedence over the grid on each axis; alignment guides appear during gestures. The selection and its group members are excluded as targets. Holding Alt bypasses both snap modes. Freehand strokes always follow the pointer without snapping. If grid dots become too dense when zooming out, only the display spacing increases. Grid and snap options survive SVG history restoration and support undo/redo.

## Drawing and Images

| Tool | Operation |
| --- | --- |
| Rectangle `R` | Drag to set two corners. Hold Shift to make a square. |
| Ellipse `O` | Drag to set the bounding rectangle. Hold Shift to make a circle. |
| Line `L` | Drag from the start point to the end point. Hold Shift to snap the direction to 45° increments. |
| Pen `B` | Draw continuously with a mouse, touch, or stylus. Releasing finishes one stroke and keeps the pen active. A tap creates a dot. Each stroke is one undo step. |
| Curve pen `P` | Click to add points, and click and drag to create curve direction handles. While drawing, Undo and Redo step through individual points and their handles. Finish with Enter, a double-click, or **Finish Curve**. With at least three points, click the first point to finish as a closed path. |
| Text `T` | Click the desired position and enter multiple lines. Finish by clicking outside, pressing Esc, or pressing Ctrl/Cmd+Enter. Double-click the text to edit it again. |

Paste a screenshot or image from the clipboard, or drop a file onto the canvas to create an image object. PNG, JPEG, WebP, GIF, and AVIF are supported, with a limit of 20 MiB per file. On initial placement, the displayed longer side is limited to 1600px, and the original bytes are preserved as a data URL. Images support moving, transforming, rotating, grouping, and layer operations alongside other objects. Clipboard support depends on the image clipboard data provided by the OS and browser.

The canvas exposes **Stroke Width** beside the lower controls for drawing tools and stroke-bearing selections. Changes set the next stroke's width and apply to the current selection. The upper tool group scrolls horizontally when space is limited, keeping color controls available on narrow screens.

## Selection and Transforms

Click an object with the selection tool `V`. Shift+click adds or removes objects from the selection. Drag an empty area to select all objects fully enclosed by the box. Selecting an object in a group selects the entire group.

A selection displays a bounding box, eight resize handles, and a rotation handle above it. Corner handles adjust both axes; edge midpoint handles adjust one axis. Shift+resize preserves proportions, and Shift+rotate snaps to 15° increments. A single rotated object is resized along its own axes. Multiple objects transform together relative to a shared bounding box.

Horizontal and vertical text stretching is preserved as scale factors independent of font size. Characters and line spacing stretch together, and the size does not revert when saving or editing again.

Use `Ctrl/Cmd+G` to group and `Ctrl/Cmd+Shift+G` to ungroup. A group acts as a single unit for selection, movement, and layering. The current document format represents groups through each object's `groupId` and does not create a nested group tree. `Ctrl/Cmd+[` and `]` send objects backward or forward one step; adding Shift sends them to the back or front. These commands reorder objects within their layer and preserve relative order within the selection.

## Layers

Open **Layers** from the last button in the view controls. The panel lists layers from top to bottom and stays open while you draw. A new drawing has one layer. New shapes, strokes, text, images, and pasted objects go on top of the highlighted layer; duplicates stay on the layer of their source.

| Action | Control |
| --- | --- |
| Choose the layer to draw on | Click its name |
| Show or hide | Eye button |
| Reorder | Drag the handle, or focus it and press Up or Down |
| Rename | Double-click the name, or focus it and press F2 |
| Add above the highlighted layer / Delete it with its objects | `+` / Trash button; the last layer cannot be deleted |
| Move the selection to the highlighted layer | Move button |

Hidden objects are not displayed, selected, snapped to, fitted, or exported. Saved SVG metadata keeps them, so reopening the drawing from history restores hidden layers. Drawing on or moving objects to a hidden layer shows it again. Grouping objects from several layers moves them to the topmost of those layers. Every layer change is one undo step.

## Right-Click Properties and Colors

Right-click an object to enter position, width, height, rotation, and stroke width directly in the shared `ActionMenu`, and to copy, paste, duplicate, group, change layers, or delete. You can also open it with `Shift+F10` or the keyboard Menu key. The X/Y fields are pixel values from the origin to the **center of the selection bounding box**. Width and height are the unrotated dimensions for a single object and the shared bounding box dimensions for multiple objects. Numeric input is applied on Enter or focus change; Esc cancels the value being entered.

Every number field on the board, including stroke width, font size, and snap settings, also changes by dragging. Press the field and drag right to increase or left to decrease the value by one per two pixels; hold Shift for steps of ten. The result updates live within the field's limits, and one drag is one undo step. A click without dragging selects the value for typing.

Fill is represented by a colored circle, and stroke by a colored line icon. Open the palette using an icon or `F` or `X`. The eight default colors are dark gray, white, red, orange, green, teal, blue, and purple, in that order. While the palette is open, use `1~8` to select a color, `0` for transparency, and `9` to open the existing shared `ColorPicker`. Colors changed with no objects selected become the defaults for new objects.

Property and color changes for multiple objects apply to the entire selection. When text and shapes are selected together, the properties menu shows only colors. When only text is selected, you can also edit the font, font size, and regular/bold weight. Selection, movement, and transform handles are also available for mixed selections.

Choose a font from the shared `SelectField` options or enter a Google Fonts font name directly. System fonts are used locally. For Google fonts, the name, weight, and characters used are included in the Google Fonts request to download only the required glyphs. Downloaded fonts are embedded as data URLs in the `@font-face` of the preview and saved SVG, so displaying the finished SVG or PNG requires no external requests. Downloads are required when selecting a new Google font, adding characters, or saving again in a new browser session. If a font cannot be downloaded, an error is displayed and saving does not complete.

## Keyboard Shortcuts

Canvas shortcuts use physical US keyboard positions when the browser reports them. For example, the R key selects the rectangle tool even with Korean input active (ㄱ). Text fields keep normal typing behavior.

The keys below apply when the drawing editor has focus and no text or numeric field is being edited. When the color palette is open, number keys prioritize color selection.

| Action | Key |
| --- | --- |
| Open drawing editor | `Ctrl/Cmd+Alt+D` in the agent input field |
| Select / Pan | `V` / `H`, drag while holding Space |
| Rectangle / Ellipse / Line / Freehand pen / Curve pen / Text | `R` / `O` / `L` / `B` / `P` / `T` |
| Select all / Add to selection | `Ctrl/Cmd+A` / Shift+click |
| Copy / Cut / Paste | `Ctrl/Cmd+C` / `X` / `V` |
| Duplicate / Delete | `Ctrl/Cmd+D` / Delete·Backspace |
| Undo / Redo | `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z`·`Ctrl/Cmd+Y` |
| Group / Ungroup | `Ctrl/Cmd+G` / `Ctrl/Cmd+Shift+G` |
| Send backward / Bring forward | `Ctrl/Cmd+[` / `Ctrl/Cmd+]` |
| Send to back / Bring to front | `Ctrl/Cmd+Shift+[` / `Ctrl/Cmd+Shift+]` |
| Move 1px / Move 10px | Arrow keys / Shift+arrow keys |
| Constrain proportions or direction / Temporarily disable snapping | Shift+drag / Alt+drag |
| Fill / Stroke palette | `F` / `X` |
| Default palette colors / Transparent / Custom color | `1~8` / `0` / `9` |
| Toggle grid display / Toggle snapping | Apostrophe / Shift+apostrophe |
| Origin / Fit all / Fit selection | `0` / `1` / `2` |
| Origin at 100% / Zoom in or out | `Ctrl/Cmd+0` / `+`·`-` |
| Finish curve | Enter·double-click |
| Object menu / Shortcut list | Shift+F10·Menu key / `?` |
| Save | `Ctrl/Cmd+S` |

Esc closes open menus, property editing, palettes, or auxiliary panels, finishes text entry, or cancels a curve in progress. If a selection remains, it is cleared first; closing the popup is handled at the final stage. Text copy and paste within the editor retain normal input behavior.

## Saving, History, and Attachments

**Save** creates a transparent SVG with 24px of padding around the outer bounds of all objects, including stroke widths. It does not crop to the visible area or origin position. The SVG's `<metadata id="mew-drawing">` contains the version, objects, layers, and grid settings as XML-escaped JSON, and images and downloaded fonts are embedded as well. View position, selection, and undo history are not saved. In document context, the SVG is used only for local PNG conversion; no SVG history record is created.

In agent context, the browser converts the same SVG to PNG and uploads the PNG through the existing attachment flow after the SVG is saved successfully. Document context uploads through the document API without persisting that SVG. The PNG defaults to 2× resolution, scaled down based on limits of 8192px per side and approximately 16.8 megapixels. If saving, conversion, or attachment fails, the drawing and error remain available for retry. If only attachment fails after the SVG is saved, retrying with the same drawing and name reuses the existing export to reduce duplicate history entries.

| Data | Location and lifetime |
| --- | --- |
| Editable original | `.mew/temp/drawings/<uuid>.svg` in the current root project |
| History entry name, save time, and byte count | `<uuid>.json` in the same folder |
| PNG for agent input | `.mew/temp/assets/` in the current root project; existing attachment lifetime applies |
| Unsaved document, selection, view position, undo/redo | Memory of the open drawing editor |

New SVG, JSON, and PNG files are saved only under `.mew/temp/`. Existing history in `.mew/drawings/` and attachments in `.mew/assets/` continue to be read without being moved or deleted. To exclude them from Git, add `.mew/temp` to the project's `.gitignore`.

The Mew repository also excludes existing untracked user drawings in `.mew/drawings/` from Git, preserving them at their original paths. It does not delete tracked drawings or attachments or change their storage locations in bulk.

Each agent-context save adds a new UUID history entry. Select an entry by name and time from **Drawing History** at the top to restore the SVG's editing metadata and edit it again. The list reads only small JSON files, so it does not parse entire SVGs containing screenshots each time. Agent drawing history is saved at the `.workspace` root; no nested `.mew` is created under Documents. Removing an attachment tag does not delete the original SVG or PNG from disk. Hotview drawing uploads follow the document API's existing project scope and temporary-attachment storage instead.

## APIs and Access Boundaries

| Request | Input | Response |
| --- | --- | --- |
| `GET /api/agent/drawings` | Optional `projectRoot` query parameter | `{ drawings, projectRoot }` |
| `GET /api/agent/drawings/:id` | UUID, optional `projectRoot` query parameter | History entry properties, `svg`, and `projectRoot` |
| `POST /api/agent/drawings` | `{ svg, name, projectRoot? }` | HTTP 201, record attributes and `projectRoot` |

History entry properties are `id`, `name`, `createdAt`, project-relative `path`, and `bytes`. The server uses the requesting account's active root and rejects the request with 409 if the supplied `projectRoot` differs. The existing `POST /api/upload-into` for PNGs also checks the optional `projectRoot`.

All drawing APIs require login, agent feature permission, and file permissions for `.mew/drawings`. Listing and retrieval require read permission; saving requires edit permission. Read restrictions on individual SVGs are also checked. SVGs are accepted up to 32 MiB and names up to 120 characters. Symbolic links for the storage folder, symbolic or hard links for files, invalid UUIDs, and path traversal are rejected.

The server allows only editor-generated SVG tags and attributes, raster image data URLs, and data fonts. It does not save scripts, event attributes, external references, external CSS, or arbitrary HTML. Re-editing reads only Mew's editing metadata and does not execute arbitrary external SVGs as editable documents. [Access Control](../../development/access-control.md) owns the shared permission policy.

## Implementation Modules

| Module | Responsibility |
| --- | --- |
| `model.ts` | Versioned documents, objects, layers, and grid; normalization, grouping, and paint order; undo history of up to 80 states |
| `geometry.ts` | Coordinate conversion, selection bounds, actual shape hit testing, movement, resizing, rotation, and curve calculations |
| `freehand.ts` / `snapping.ts` | Bounded stroke sampling and cubic smoothing / static sorted edge and center targets, screen-space tolerance, and alignment guides |
| `DrawingObjectView.tsx` | Per-object SVG rendering and memoization |
| `deferred-drawing-editor.tsx` | Shared lazy entry point, closable loading dialog, and local error recovery |
| `DrawingEditor.tsx` | Tools, selection, pointer gestures, panning, keyboard handling, and popup lifecycle |
| `DrawingInspector.tsx` | Property editing using shared menus, select fields, and color pickers; draggable number fields |
| `DrawingLayers.tsx` | Layer panel: visibility, order, names, and the active layer |
| `live-edit.ts` | Groups the updates of a number or layer drag into one undo step |
| `svg.ts` | SVG serialization, editing metadata restoration, and PNG conversion |
| `fonts.ts` | Google Fonts subset downloads, caching, and font embedding |
| `storage.ts` / `server/agent-drawings.ts` | Authenticated transport / Per-project validation, history storage, and retrieval |
| `AgentPanel.tsx` | Lazy-loaded entry point and integration with existing input and queue attachments |
| `EditorPane.tsx` / `packages/editor/src/Editor.tsx` | Lazy-loaded document context / host-injected renderer, mapped insertion position, and document upload lifecycle |

Drag previews are applied once per frame using `requestAnimationFrame`, and a single document snapshot is committed when the gesture ends. Intermediate pointer movement states are not added to undo history. Document object coordinates are separate from the viewport; internal object X/Y coordinates indicate the top-left corner before rotation. Center coordinates in the properties menu are calculated from the selection bounds. `objects` always stays in paint order, with each layer as one contiguous run; add objects through `addObjects` and change the stack through `setLayers` to preserve this. Read `visibleObjects` for rendering, hit testing, snapping, and export. The format decision is recorded in [ADR 0299](../../decisions/0299-drawing-layers.md). New object types require corresponding implementations in the document model, geometry calculations, renderer, and SVG conversion. The rationale for technical choices is documented in [ADR 0008](../../decisions/0008-agent-vector-drawing.md).

Undo during a drag cancels the change in progress first and does not remove the previously committed object. Normalization during document restoration and export is capped at 5,000 objects and 10,000 path points per object. Actual editing latency for large documents has not been measured separately.

The editor maps client coordinates through the inverse screen transform of the root SVG before applying the drawing’s pan and zoom. It measures the stage in local CSS pixels, including fractional dimensions. Live and completed strokes use the same mapping for every pointer sample.

Freehand collects coalesced pointer samples outside React state, updates its preview at most once per frame, and smooths the completed stroke into the existing path format. Sampling spacing follows zoom and decimates long strokes before the 10,000-point limit. Geometry caches path extrema by immutable point-array identity and rotation, size, and closure; translating unchanged paths reuses those extrema. Object snap targets and movement bounds are prepared once per gesture. These optimizations do not establish a real-device latency target; local measurements and checks are recorded in [Drawing board integration](../../work/hotview-drawing-tools.md).

## Acceptance Criteria and Verification

The following are user acceptance criteria; this list itself does not establish that verification is complete.

- Edit shapes, lines, freehand strokes, curves, multiline text, and screenshots in one drawing, and change grid visibility, spacing, object snapping, and its tolerance.
- Open the board from both Hotview aliases, save a transparent image at the original mapped insertion position, retry failed uploads, and reject late results after a document or project change.
- Object pixel coordinates remain unchanged after returning to the origin, zooming, or panning, and resizing, rotation, grouping, and layer order remain consistent for rotated objects and multiple selections.
- Palette number keys, transparency, custom colors, and Google fonts apply to the entire selection, and mixed-selection menus show only colors.
- Undo, redo, copy, and paste preserve objects, images, and groups, and a single drag is undone in one step.
- Saved SVGs can be re-edited from history, PNGs can be attached to new input and queue edits, and they do not get mixed into other input after project switches or upload failures.
- On desktop and mobile, popups, properties menus, shared selects, and palettes stay within the screen and do not obscure text input.

2026-10-16: Drawing model, font, save API, and actual AgentPanel browser checks were run serially alongside existing agent input, queue attachment, and shared translation checks; 32 passed. `npx tsc -b`, linting of changed files, document description/link checks, and diff checks also passed.

Tools, actual Bézier curves, snapping, multiple selection, grouping, layers, rotation, numeric sizing, text scaling, palettes, panning, and zooming were checked in isolated Chromium at 1100/390px screen sizes. Checks also covered font embedding with mocked Google Fonts responses, synthetic screenshot pasting, SVG re-editing, retries after PNG attachment failures, duplicate history prevention, and isolation across project switches. Actual Google Fonts service access, mobile OS clipboards and keyboards, and application to the production server were not verified. No build or server restart was performed.

2026-12-28: Layers, draggable number fields, the outside shade, and the red **Close** button passed isolated Chromium checks at 1100, 390, and 320px, including touch dragging of a number field. Drawing model, SVG, save API, image-editing, and media-preparation tests also passed. `server/agent-drawing-ui.test.ts` stops at an agent-composer assertion before it opens the board; it stops at the same point with the previous drawing code. The project build was skipped as requested, and nothing was checked on a physical device.
