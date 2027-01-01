---
title: "UI style standard"
description: "Concrete visual values for every Mew screen: spacing, control and icon sizes, type, corners, surfaces, translucent blurred popups, borders, shadows, accent and status colors, primary button gradients, curved charts, interaction states, motion, and recipes for bars, search fields, lists, cards, and forms. Read before creating or restyling UI."
created: "2026-12-28"
updated: "2027-01-01"
상위파일: "ui-contracts.md"
---

Apply these values to new UI and to the parts of existing UI you change. Do not restyle unrelated screens in the same task. Pixel values assume the default root font size; Tailwind classes are shown where one exists.

Color derivation, scrollbars, tooltips, and copy belong to [UI foundations](ui-foundations.md). Menus, selection controls, and dialogs belong to [UI overlays](ui-overlays.md). Shared components such as `ActionMenu`, `SelectField`, and `DialogFrame` keep their own dimensions; use them unchanged instead of overriding them to match this page.

## Principles

- **Content first.** Give extra width to body content, lists, and work areas. Bars and controls stay small and quiet.
- **One layer of padding.** Let one container own the inset. Do not stack padding in nested containers, add decorative outer margins, or set minimum heights the content does not need.
- **Hierarchy through color and weight.** Separate levels with text color, then weight, then a 1px divider. Use a larger gap or larger text last.
- **Neutral by default.** Most of the screen uses surface and ink tokens. The accent marks the next action or the current state.
- **Dense, not cramped.** Reduce container padding before text size, line height, or hit areas. Keep focus indicators and safe areas, and do not truncate content the user needs.

These rules take precedence over external design skills such as `impeccable`.

## Spacing

Use the 4px scale with 2px and 6px half steps. Avoid other values.

| Use | Value | Class |
| --- | --- | --- |
| Icon buttons in one group; icon and its label in a tag | 4px | `gap-1` |
| Status dot, icon, and title on one line; parts of a compact card | 6px | `gap-1.5` |
| Separate controls; rows and cards in a list; blocks within one message | 8px | `gap-2`, `space-y-2` |
| Independent items, such as conversation turns or form groups | 12px | `gap-3`, `space-y-3` |
| Panel body inset, reading content | 12px | `p-3` |
| Panel body inset, card grid or dense list | 8px | `p-2` |
| Horizontal inset of a bar | 8–12px | `px-2`, `px-3` |

Use 16px (`p-4`) only for dialogs and standalone forms. Larger padding is for centered empty states.

## Control sizes

| Element | Size | Class |
| --- | --- | --- |
| Icon button | 24×24px | `h-6 w-6` |
| Icon button in a list or card, touch pointer | 32×32px | `pointer-coarse:size-8` |
| Primary icon action, such as Send | 32×32px | `h-8 w-8` |
| Inline text button | 24px high, 8px inset | `px-2 py-1 text-xs` |
| Settings text button | 28px high; 36px on touch | `min-h-7 px-2 pointer-coarse:min-h-9` |
| Dialog text button | 36px high | `min-h-9 px-3` |
| Settings field | 32px high; 36px on touch | `min-h-8 px-2.5 pointer-coarse:min-h-9` |
| Standalone form field or button, such as sign-in | 40px high | `min-h-10 px-3 text-sm` |
| Tag or attachment chip | 24px high | `h-6 px-1.5` |
| Pill tab | 28px high | `h-7 px-2` |
| Toolbar | 32px high | `h-8` |
| Tab bar, panel header, or bar containing a text field | 36px high | `h-9` |

Icons are 14px in panel headers, tags, and tabs; 16px in toolbars and action buttons; 12px for disclosure arrows and metadata. Use one icon size within a group.

## Type

| Role | Size | Weight and color |
| --- | --- | --- |
| Conversation text, body text, and main input | 14px `text-sm` | Regular, `text-ink` |
| Controls, rows, settings, tabs, and dense panels | 12px `text-xs` | Regular, `text-ink-secondary` |
| Section heading in a panel or settings | 12px `text-xs` | `font-semibold`, `text-ink` |
| Item title in a card or row | 12px `text-xs` | `font-medium`, `text-ink` |
| Dialog title | 14px `text-sm` | `font-semibold`, `text-ink` |
| Time, duration, count, and group label | 11px `text-[11px]` | Regular or `font-medium`, `text-ink-muted` |
| Badge or metadata inside a card | 10px `text-[10px]` | Regular, `text-ink-secondary` |

- Do not use text below 10px or introduce intermediate sizes such as 13px. Text above 14px is limited to standalone pages and the main heading of a detail view.
- Use `font-mono` for paths, commands, and code. Use `tabular-nums` for numbers that change or align.
- Truncate titles to one line and previews to two (`line-clamp-2`), with the full text available on opening or hover.

Text color carries rank: `ink` for content, `ink-secondary` for controls and supporting text, `ink-muted` for metadata, hints, and placeholders.

## Corners

| Element | Radius | Class |
| --- | --- | --- |
| Buttons, fields, badges, and small inline boxes | 4px | `rounded` |
| Tags, attachment chips, and bordered list rows | 6px | `rounded-md` |
| Cards, message bubbles, and anchored popups | 8px | `rounded-lg` |
| Primary icon action; container drawn around it | 12px; inner radius plus the gap | `rounded-xl` |
| Pill tabs, search fields, floating round buttons, and status dots | Full | `rounded-full` |

A rounded container's radius equals its inner control's radius plus the space between them. A message bubble has one square corner on its speaker's side. Docked panels, bars, and full-width rows have square corners.

## Surfaces, borders, and shadows

| Layer | Surface |
| --- | --- |
| Panel body, tab bar, and wells inside a card | `surface-deep` |
| Toolbars, cards, and fields | `surface`; for fields in light themes, see [resting fills](#resting-fills-in-light-themes) |
| User message, selected control, and tag in dark themes | `surface-raised` |
| Hover on a raised surface | `surface-hover` |

- Separate regions with a 1px `border-edge` line. Use `border-edge-strong` around form fields and secondary buttons, and `border-edge-bright` around anchored popups and on hovered cards.
- Give a box either a border or a contrasting surface. Use both only for cards, form fields, and anchored popups.
- Docked and inline elements have no shadow. Use `shadow-xl` for anchored popups, `shadow-lg` for small floating buttons, `shadow-md` for brief notices and lifted drag items, and `shadow-sm` for the active floating tab.
- Use tokens instead of literal colors. Popups follow the rules below.

### Resting fills in light themes

In light themes, an element at rest is as bright as its background or brighter. Fills that mix in the text color look like gray patches, especially on a tinted or gradient background.

| Element | Light | Dark |
| --- | --- | --- |
| Tag or attachment chip | `bg-surface-deep/75` with an `edge-strong` border | `bg-surface-raised`, no border |
| Dropdown, form field | `bg-surface-deep/75` with an `edge-strong` border | `bg-surface` with an `edge-strong` border |
| Graph node, card on a canvas or gradient | `bg-surface-deep/50` with an `edge-strong` border | `bg-surface/75` with an `edge-strong` border |

- These rules take precedence over the general surface table in light themes, including inside popups.
- Keep the border: on a plain white background it is the only visible edge.
- Use a darker fill only to show state or quantity: hover, a selected list row, an unselected tab, the unfilled part of a progress bar, or the `bg-ink/5` search field.
- Do not use the opaque `surface-solid` tokens for these elements. Mark a selected node with an `accent` border, not a different fill.

### Tabs

The selected tab is the brighter one in every theme; unselected tabs recede.

| Theme | Selected | Unselected |
| --- | --- | --- |
| Light | `bg-surface-deep/90 text-ink` with an `edge-bright` border and `shadow-sm` | `bg-ink/8 text-ink-secondary`, no visible border |
| Dark | `bg-surface-raised/95 text-ink` with an `edge-bright` border and `shadow-sm` | `bg-surface-deep/90 text-ink-secondary` with an `edge` border |

- In light themes, hovering an unselected tab lightens it to `bg-ink/5` with `text-ink`. Do not darken it.
- Keep a transparent 1px border on borderless tabs so that selecting one does not change its size.
- Use the same light and dark order for neutral segmented controls. Docked tab bars follow it without the pill shape or shadow.
- `packages/ui/src/tab-styles.ts` owns these classes for docked and pill tabs. Reuse them instead of repeating the colors.

## Popups

Popups are translucent over a strongly blurred view of the screen behind them. Their tint is the theme's own background, so a popup reads as part of the screen instead of a separate white or black sheet.

| Type | Use | Surface |
| --- | --- | --- |
| Panel popup | Conversations, pickers, search, and other content opened inside one panel | Theme background tint at 55% over a 16px blur, covering the whole panel. Content sits directly on it, without an outer box, border, corner radius, or shadow |
| App popup | Dialogs, managers, and confirmations opened above the whole app | A container on a 50% black scrim: the 70% tint over a 16px blur, an `edge-bright` border, a 12px radius, and `shadow-2xl`. Phones use the full-screen form below |
| Anchored popup | Menus, selection lists, tooltips, and small detail popups | Theme background tint at 70% over a 16px blur, an `edge-bright` border, an 8px radius, and `shadow-xl`. In dark themes, add an 8% `ink` layer over the tint so the popup stands out |

Choose by where the popup belongs, not by its size. A borderless popup must have a panel's edges around it; a popup that floats above several panels needs its own container.

Below 768px, every app popup covers the screen like a panel popup: the 55% tint and blur, with no scrim, container border, radius, or shadow. Content starts at the top, and a short question stays in the middle. The media viewer keeps its black background.

Settings that users keep open while they work, such as the full Settings screen, belong in a dock panel on desktop and in a full-screen popup on phones.

Build the tint in this way:

- Use `surface-deep` as the base color with `--theme-background-image` over it. Solid themes have no image, so the base color alone is the tint. Never use plain white or black.
- Align the gradient to the viewport with the same size and position as the page background, so its colors continue across the popup's edge. Do not restart the gradient inside each popup.
- Put the blur on the popup itself and the tint on a separate layer below the content, such as `::before`. Apply the 55% or 70% opacity to that layer only.

Elements inside a popup are slightly translucent too:

| Element | Surface |
| --- | --- |
| Main input or floating control | 75% tint |
| Card, response, or grouped content | `bg-surface/75` with an `edge` border |
| Pill tab | See [Tabs](#tabs) |
| Search field | `bg-ink/5` |
| List | No fill; see [Lists and search](#lists-and-search) |
| Hovered row or icon button | `bg-ink/10`; rows use an 8px radius |

- Blur once, on the outer layer. Inner elements use a translucent fill without their own `backdrop-filter`.
- Keep text, icons, and the filled primary button opaque. Never set `opacity` on a container to make it translucent.
- Keep code blocks, media, and documents on an opaque surface when content behind them would hurt reading. Use `ink` or `ink-soft` for text that must be read, and leave `ink-muted` for optional metadata: a vivid button behind the blur can lower the contrast of `ink-secondary` and `ink-muted` below 4.5:1. Raise the tint's opacity if essential text still falls below that.
- Center the content of a panel popup at a readable width, up to 576px (`max-w-xl`) for lists and pickers, with an 8–12px side inset. Pressing the empty backdrop, or the scrim around an app popup, closes it.

Shared CSS implements this. Use `mew-popup-backdrop` for panel popups, `DialogFrame` for app popups, and `mew-overlay-surface` for anchored popups; do not set a popup background, blur, or gradient in one component. Composition differs slightly for anchored popups: they draw the gradient at 40% on the popup itself, because a separate layer would scroll with long lists, so their opacity rises to about 80% where the gradient is strongest. The main input inside a popup and other nested controls follow the [current overlay implementation](ui-foundations.md#theme-colors-and-derived-accents).

## Lists and search

Lists of sessions, files, results, and other items share one pattern: a pill search field above plain rows, on the panel or popup background.

| Part | Style |
| --- | --- |
| Column | Up to 576px wide and centered when it is the main content; 8px between the search field and the list; `text-xs` |
| Search field | 36px high, `rounded-full bg-ink/5 px-0.5`, no border; transparent input with an `ink-secondary` placeholder |
| Search buttons | 32px round buttons with 16px icons; search on the left, clear on the right only when there is text. The search icon turns `accent` when there is text; hover uses `bg-accent/10 text-accent` |
| Row | Full width, 10px side and 8px vertical inset, 2px between lines, no card, fill, or border. In a panel or app popup, the hover fill has an 8px radius (`rounded-lg`) |
| Row content | Optional icon and one-line title in `ink`; optional preview of up to two lines in `ink-secondary`; time or metadata in `ink-muted` |
| No results | Centered `ink-muted` text with a 12px vertical inset |
| Error | 4px radius, `border-danger/40 bg-surface/90 text-danger`, above the list |

Use a one-line row with a 6px vertical inset in menus and dense sidebars. Use a bordered `rounded-md` row only when the row holds its own controls or can be reordered. The rectangular bordered field remains the style for forms.

## Accent and status colors

Use the accent for:

- The primary action: a filled button with the [accent gradient](#primary-button-gradient) and `text-ink-on-accent`. Show one per view or decision.
- An enabled toggle or selected option: `text-accent`, with `bg-accent/15` when it needs a fill.
- An item being edited, a reply reference, or a drop target: a 5–10% accent fill, with a dashed accent border for the drop target.
- Progress and keyboard focus.

Do not use it for headings, decoration, ordinary icons, or neutral hover.

Show status with a 5–6px dot, and add a text or accessible label. `BUBBLE_DOT` in `src/components/agent-bubble-state.ts` owns the shared mapping: orange for waiting on approval, blue for running, `danger` for failed, `ink-muted` for canceled, and `success` for done. Use `danger` text for errors and destructive actions; reserve filled danger buttons for the final confirmation.

### Primary button gradient

Every filled accent button, including icon buttons such as Send, has a slight vertical gradient. Use the shared `mew-accent-button` class: it also keeps `ink-on-accent` text over a base button's muted and hover colors. Other colored variants of a muted button need an important utility such as `!text-danger-strong`. The top is always the lighter end.

| Theme | Top | Bottom |
| --- | --- | --- |
| Light | Accent mixed with 12% white | Accent |
| Dark | Accent | Accent mixed with 12% black |

```css
/* Light */
background: linear-gradient(to bottom, color-mix(in srgb, var(--color-accent) 88%, white), var(--color-accent));
/* Dark */
background: linear-gradient(to bottom, var(--color-accent), color-mix(in srgb, var(--color-accent) 88%, black));
```

- On hover, replace `--color-accent` with `--color-accent-strong` in the same gradient.
- Mix 12%. Contrast behind centered 12px text must stay at 4.5:1 or higher; seven of the eight presets meet this in buttons 24–36px high. Paper falls to about 4.4:1, so use 8% there and for any custom theme that misses the limit.
- Leave toggles, selected options, tags, progress bars, status dots, and danger buttons flat.
- Define the gradient once in shared CSS and reuse it. Existing buttons still use flat `bg-accent` until that style is added.

## Charts and graphs

Draw lines as smooth curves instead of straight segments with sharp corners.

- **Line and area charts:** use monotone cubic interpolation, such as `curveMonotoneX` in D3 or `type="monotone"` in Recharts. The curve passes through every data point and adds no peaks or dips between them. Do not use a loose spline that overshoots, and do not smooth or average the data to soften the line.
- **Area fill:** follow the same curve as its line.
- **Connectors between nodes:** use Bézier curves, or round each bend with an 8px radius when the route must stay horizontal and vertical. Use a smaller radius when a segment is too short.
- **Line ends and joins:** use `stroke-linecap="round"` and `stroke-linejoin="round"`.
- **Bars:** round the value end by 4px, or by half the bar width when it is narrower than 8px. Keep the end on the axis square.

Keep straight or stepped lines when the shape carries meaning: values that hold until the next change, thresholds, axes, and grid lines. Break the line where data is missing instead of curving across the gap.

## Interaction states

| State | Style |
| --- | --- |
| Rest | Icon and secondary buttons have no fill; `text-ink-secondary`, or `text-ink-muted` for minor actions |
| Hover | A surface at least one step above the container, with `text-ink`; use `bg-ink/10` on translucent backgrounds |
| Selected | `bg-surface-raised text-ink` for rows; use `text-accent` for toggles and the [tab colors](#tabs) for tabs and segmented controls |
| Focus | `focus-visible:outline-2 outline-accent`; inset by 2px on full-width rows and clipped containers |
| Disabled | `opacity-40` |
| Dragging | Dashed accent placeholder and a lifted item with `shadow-md` |

Text fields follow the [caret-only focus rule](ui-foundations.md#text-field-focus). Hover must not move, resize, or add a border to an element.

## Motion

- Use 150–200ms. Fade with `ease-out`; move, resize, and reorder with `cubic-bezier(0.22, 1, 0.36, 1)`.
- Animate only a change of state or position. Do not add entrance effects to static content.
- Pulse only the dot for ongoing work.
- Provide `motion-reduce:transition-none` or `motion-reduce:animate-none` for every animation.

## Recipes

| Pattern | Composition |
| --- | --- |
| Toolbar | 32px high, `surface`, bottom `edge` border, 12px side inset; title or status on the left, 24px icon buttons with 4px gaps on the right |
| Panel or settings header | 36px high, bottom `edge` border; title, flexible space, then a 24px close button |
| Card | 8px radius, `surface`, `edge` border, 8px inset, 6px internal gap; title row, content, then metadata |
| Card grid | 8px inset and gaps; columns fill the available width |
| Message | `surface-raised` for the user and bordered translucent `surface` for the response; 12px side and 8px vertical inset; 12px between turns |
| Anchored popup content | 4px vertical inset for rows or 12px for other content |
| Settings group | 12px semibold heading, 8px internal spacing, top `edge` border between groups; no card around each group |
| Main input | One rounded container holding the text and its controls; settings on the left, primary action at the lower right |
| Empty state | Centered 12–14px `ink-muted` text and at most one action; no illustration |

## Narrow panels and touch

- Respond to the panel's width with container queries, because a docked panel can be narrow on a wide screen.
- Below about 340px, reduce gaps and control insets first, then control sizes and text by one step. Keep text at 10px or larger.
- On touch pointers, enlarge the hit area, not the icon or text.
- Keep the primary action visible. Truncate labels or move secondary actions into a menu before wrapping a bar.

## Review

Check the changed screen at a narrow panel width, at 390px mobile width, and in light and dark themes:

1. Every spacing, size, radius, and text value appears on this page or belongs to a shared component.
2. One primary action stands out; everything else is neutral.
3. Removing any border, fill, or gap would lose a distinction the user needs.
4. Popups continue the theme background's colors, show the blurred screen behind them, blur only once, and keep text readable over busy content.
5. Hover, focus, disabled, empty, and error states follow the tables above.
