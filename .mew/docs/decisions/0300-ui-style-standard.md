---
title: "One UI style standard with concrete values"
description: "Replaces the approximate density guidance with a UI style standard whose values come from the agent screen, applied to new and changed UI without a bulk restyle."
created: "2026-12-28"
updated: "2026-12-28"
status: accepted
applicationStatus: "Popup backgrounds and tabs applied to the app; other existing screens unchanged"
---

# One UI style standard with concrete values

## Context

The shared guidance covered density in broad ranges (8–12px padding and 4–8px gaps) and left corners, type sizes, control sizes, shadows, and motion undefined. Screens could follow it and still look unrelated: Git used six text sizes from 9px to 14px, and component styles used 3, 5, 7, 9, 10, and 14px corners beside the common 4, 6, and 8px. The user prefers the agent screen and wants other design work to match it.

## Decision

- Make [UI style standard](../development/ui-style.md) the owner of spacing, sizes, type, corners, surfaces, accent use, states, and motion. It replaces the density section in UI foundations.
- Take the values from the agent screen as of 2026-12-28: its panel, tabs, conversation, composer, session grid, and settings. State them as rules that stand without opening that code. Where the screen varied, keep the dominant value and leave exceptions out.
- Make popups translucent over a blur in every theme, following the agent conversation popup, and use the agent history search field and rows for lists. The user chose both on 2026-12-28.
- Give filled accent buttons a slight gradient, toward a lighter accent in light themes and a darker one in dark themes, as the user requested on 2026-12-28. This departs from the flat buttons on the agent screen.
- Draw chart lines and connectors as smooth curves, as the user requested on 2026-12-28. Use monotone interpolation so that smoothing does not invent values.
- After reviewing example screens on 2026-12-28, the user chose a 12% button gradient, an 8px hover radius for popup list rows, and brighter translucent cards on light canvases. Paper keeps an 8% gradient for text contrast.
- Fill resting tags, dropdowns, fields, and nodes in light themes with a bright translucent tint. The user found fills darker than the background distracting; darker fills remain for state and quantity. Nodes and canvas cards use 50% opacity because 75% looked too stark; smaller elements keep 75%.
- Make the selected tab brighter than unselected tabs in every theme. In light themes this reverses the current agent popup tabs, whose selected tab is darker.
- Tint popups with the theme background, including its gradient, aligned to the viewport. The user found flat white or black tints made a panel look detached, and asked for a more transparent tint with a stronger blur. Popups that cover a whole panel use a 55% tint and other popups 70%, both over a 16px blur. This replaces the earlier 55% black scrim and 6px blur.
- Keep borderless full-area popups inside panels. Popups above the whole app keep a container on a dim scrim, because without one they were hard to tell from the screen behind them. On phones every popup covers the screen without a container. The user set this rule on 2026-12-28 after trying borderless app popups.
- Keep color derivation, tooltips, scrollbars, copy, and shared overlay components with their current owners.
- Apply the standard to new UI and to the parts being changed. Do not restyle existing screens in bulk.

## Alternatives and rationale

Naming the agent screen as a reference would leave each reader to infer the rules from a large component, and the standard would shift whenever that screen changed. Turning every value into a new CSS token would touch many components without a visual gain; the existing color tokens and Tailwind scale already express the values.

## Consequences

The shared overlay CSS applies the popup backgrounds in every theme, so popups in solid dark themes are no longer opaque. Controls nested in popups stay opaque. Shared tab classes apply the selected-tab rule to docked, pill, and segmented tabs.

Existing screens, including parts of the agent screen, still contain values outside the standard until someone changes them. No automated check enforces it. A deliberate change to the agent screen's visual style must update the standard in the same task.
