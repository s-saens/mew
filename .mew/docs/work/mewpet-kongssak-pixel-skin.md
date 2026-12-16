---
title: "Add the Kongssak pixel-art Mewpet skin"
description: "Records the procedurally drawn Kongssak (콩싹이) pixel-art Mewpet skin pack with seven 8-frame basic motions and nine 2-frame transitions, its stride metadata, local installation, and verification."
created: "2026-12-16"
updated: "2026-12-16"
---

Added `assets/mewpet-sprout/`, a user-registered skin pack for a dopey round sprout creature named 콩싹이 (`kongssak`). It is not a built-in skin; the [Mewpet feature contract](../features/appearance-accounts-operations/mewpet-mascot-notifications-and-breaks.md#per-skin-motion-settings) is unchanged.

- `build-sprites.py` draws every frame on a 32×32 pixel grid and scales it ×4 (nearest) into 128×128 cells. Body size is fixed across all frames; poses change only legs, arm nubs, sprout, face, and a 1px squash or stretch. Ground poses keep the foot outline on the bottom row. The build fails if any frame touches the side or top cell edge.
- Seven basic motions use 8 frames each (1024×128 PNG); nine transitions use 2 frames each (256×128 PNG).
- Walk and run are biped cycles where the planted foot slides back linearly. `motion.stride` (`walk` 48, `run` 64 px per cycle at 128px cells) matches that slide so the feet do not skate.
- Regenerate with `python3 assets/mewpet-sprout/build-sprites.py`. It rewrites `strips/` and `skin.json`.

Verification:

- `node --test assets/mewpet-sprout/verify-sprites.test.mjs`: 2 tests passed (frame counts, strip dimensions, motion parsing, and saving and listing through `MewpetSkinStore`).
- Checked contact sheets visually and confirmed that ground frames share the bottom foot row.
- Installed it into the local skin store (`.data/mewpet/skins`) with `MewpetSkinStore.save`. It was not checked in the running UI, and the app was not built.
