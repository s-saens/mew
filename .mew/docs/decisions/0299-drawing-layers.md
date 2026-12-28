---
title: "Drawing board layers as ordered runs in the version 1 document"
description: "Adds named, hideable, and reorderable layers to the drawing board through optional version 1 fields, keeping the flat object list in paint order and treating drawings without layers as one implicit layer."
created: "2026-12-28"
updated: "2026-12-28"
status: accepted
extends:
  - 0008-agent-vector-drawing.md
---

# Drawing board layers as ordered runs in the version 1 document

## Context

The drawing board ordered individual objects but could not hide or restack a set of them together. Rendering, hit testing, snapping, and both export paths read one flat object list, and saved SVG history must remain editable.

## Decision

- Add an optional `layers` list (`id`, `name`, `visible`, bottom to top) and an optional `layerId` on each object. Documents without `layers` have one implicit layer and keep their existing serialized form.
- Keep `objects` in paint order, with every layer as one contiguous run. Model functions restore this order whenever objects or layers change.
- Exclude hidden layers from display, selection, snapping, and visual export. Retain them in the editing metadata.
- Keep each group within one layer. Grouping across layers moves its members to the topmost of those layers.

## Alternatives and rationale

Nesting objects inside layers would require a new format version and changes to every reader of the flat list. Listing each object as a layer would make freehand drawings unmanageable, because every stroke is an object. Optional fields limit the change to ordering and one visibility filter.

## Consequences

An earlier Mew version can open a drawing with layers, but it shows hidden objects and drops the layer data when saving. Layers have no lock, opacity, or blend mode. A document holds up to 200 layers. Current behavior belongs to the [drawing board contract](../features/terminals-agents-automation/agent-drawing-editor.md#layers).
