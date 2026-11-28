#!/usr/bin/env python3
"""
Build normalized 16-motion Mewpet sprite strips from raw generated sheets:
- Extracts clean cat silhouettes on pure white background
- Flattens body fill to pure flat black (#050507) with minimal shading while preserving golden eyes
- Normalizes cross-motion scale, horizontal centering, and consistent floor baseline
- Renders a uniform crisp anti-aliased pure white (#FFFFFF) outer outline (visible in dark mode)
  at 2x supersampling (256x256 -> 128x128)
- Outputs RGBA PNG strips, skin.json, manifest.json, and dark/light contact sheets
"""

import json
import math
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
import scipy.ndimage as ndi

ROOT = Path(__file__).resolve().parent
RAW_DIR = ROOT / "raw"
STRIPS_DIR = ROOT / "strips"
PREVIEWS_DIR = ROOT / "previews"

STRIPS_DIR.mkdir(parents=True, exist_ok=True)
PREVIEWS_DIR.mkdir(parents=True, exist_ok=True)

FRAME_SIZE = 128
SS = 2  # 2x supersampling for crisp outlines
SS_SIZE = FRAME_SIZE * SS  # 256
OUTLINE_RADIUS_128 = 3.2   # ~1.2px at 48px display size, crisp on dark mode
OUTLINE_AA_128 = 0.85
GROUND_Y_128 = 120.0       # black paw bottom; white outline extends to ~123.5

# (sheet_file, expected_rows, expected_cols, {row_index: (motion_name, mode, duration_ms)})
# modes:
#   'ground'      : align each frame's bottom to GROUND_Y_128 (steady standing/walking)
#   'ground_rel'  : preserve row's natural vertical flight offset, align row bottom to GROUND_Y_128
#   'air'         : preserve row's natural vertical motion, center vertically around 64
#   'dangle'      : anchor top of head consistently across all frames (scruff-held)
SHEET_SPEC = [
    ("sheet_walk_run.jpg", 2, 8, {
        0: ("walk", "ground", 880),
        1: ("run", "ground_rel", 420),
    }),
    ("sheet_idle_love.jpg", 4, 8, {
        0: ("idle", "ground", 1600),
        3: ("love", "ground", 960),
    }),
    ("sheet_jump_fall.jpg", 2, 8, {
        0: ("jump", "air", 560),
        1: ("fall", "air", 560),
    }),
    ("sheet_struggle.jpg", 1, 8, {
        0: ("struggle", "dangle", 640),
    }),
    ("sheet_trans_ground1.jpg", 3, 4, {
        0: ("idle-walk", "ground", 240),
        1: ("walk-idle", "ground", 240),
        2: ("idle-run", "ground_rel", 240),
    }),
    ("sheet_trans_ground2.jpg", 4, 4, {
        0: ("run-idle", "ground_rel", 260),
        1: ("walk-run", "ground_rel", 220),
        3: ("run-walk", "ground_rel", 220),
    }),
    ("sheet_trans_air.jpg", 3, 4, {
        0: ("takeoff", "ground_rel", 240),
        1: ("apex", "air", 200),
        2: ("landing", "ground_rel", 240),
    }),
]

MOTION_ORDER = [
    "idle", "walk", "run", "jump", "fall", "love", "struggle",
    "idle-walk", "walk-idle", "idle-run", "run-idle", "walk-run", "run-walk",
    "takeoff", "apex", "landing",
]


def extract_components(img_path: Path, expected_rows: int, expected_cols: int):
    im = Image.open(img_path).convert("RGB")
    arr = np.array(im, dtype=np.float32)
    h, w, _ = arr.shape
    lum = arr.mean(axis=2)
    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]

    # Core cat mask: dark silhouette OR warm golden eye
    is_eye_candidate = (r - b > 24) & (r > 60) & (lum < 235)
    core = (lum < 80) | is_eye_candidate
    lbl, n = ndi.label(core)
    sizes = np.bincount(lbl.ravel())[1:]

    items = []
    for cid, area in enumerate(sizes, start=1):
        if area < 500:
            continue
        ys, xs = np.where(lbl == cid)
        items.append({
            "cid": cid,
            "area": int(area),
            "x0": int(xs.min()),
            "x1": int(xs.max()),
            "y0": int(ys.min()),
            "y1": int(ys.max()),
            "cx": float(xs.mean()),
            "cy": float(ys.mean()),
        })

    expected_total = expected_rows * expected_cols
    if len(items) != expected_total:
        raise RuntimeError(
            f"{img_path.name}: expected {expected_total} components, found {len(items)}"
        )

    # Sort into rows by cy, then within each row by cx
    items.sort(key=lambda d: d["cy"])
    rows = []
    for r_idx in range(expected_rows):
        row = items[r_idx * expected_cols : (r_idx + 1) * expected_cols]
        row.sort(key=lambda d: d["cx"])
        rows.append(row)

    return arr, lbl, rows


def build_clean_cat_rgba(arr: np.ndarray, lbl: np.ndarray, comp: dict) -> dict:
    """Return tightly cropped high-res RGBA of pure-black flat cat + vivid golden eye."""
    h, w, _ = arr.shape
    pad = 8
    x0 = max(0, comp["x0"] - pad)
    x1 = min(w - 1, comp["x1"] + pad)
    y0 = max(0, comp["y0"] - pad)
    y1 = min(h - 1, comp["y1"] + pad)

    sub_rgb = arr[y0 : y1 + 1, x0 : x1 + 1]
    sub_core = (lbl[y0 : y1 + 1, x0 : x1 + 1] == comp["cid"])

    # Fill only tiny enclosed holes (e.g. bright glint inside golden eye, < 180px),
    # never large gaps between legs or tail.
    filled = ndi.binary_fill_holes(sub_core)
    holes = filled & (~sub_core)
    if holes.any():
        hlbl, hn = ndi.label(holes)
        hsizes = np.bincount(hlbl.ravel())[1:]
        for hid, hsize in enumerate(hsizes, start=1):
            if hsize < 180:
                sub_core |= (hlbl == hid)

    # Slightly dilate by 1px to capture anti-aliased edge transition cleanly
    rim = ndi.binary_dilation(sub_core, iterations=1)
    lum = sub_rgb.mean(axis=2)
    r, g, b = sub_rgb[:, :, 0], sub_rgb[:, :, 1], sub_rgb[:, :, 2]

    # Smooth alpha: solid inside core, anti-aliased on 1px rim
    alpha = np.zeros_like(lum, dtype=np.float32)
    edge_alpha = np.clip((240.0 - lum) / 160.0, 0.0, 1.0)
    alpha[rim] = edge_alpha[rim]
    # Keep inner core fully opaque (after eroding 1px so outer edge stays smoothly anti-aliased)
    inner = ndi.binary_erosion(sub_core, iterations=1)
    alpha[inner] = 1.0
    # Ensure golden eye pixels inside core are 100% opaque
    is_eye = sub_core & (r - b > 20) & (r > 55)
    alpha[is_eye] = 1.0

    # Pure flat black body (#050507) + clean vibrant golden eye
    out = np.zeros((sub_rgb.shape[0], sub_rgb.shape[1], 4), dtype=np.uint8)
    out[:, :, 0] = 5
    out[:, :, 1] = 5
    out[:, :, 2] = 7

    # Preserve golden eye (slightly clean saturation/brightness for 48px legibility)
    if is_eye.any():
        # Include 1px anti-alias ring around golden eye blending naturally into black
        eye_blend = ndi.binary_dilation(is_eye, iterations=1) & sub_core
        eye_r = np.clip(sub_rgb[:, :, 0] * 1.06, 0, 255)
        eye_g = np.clip(sub_rgb[:, :, 1] * 1.03, 0, 255)
        eye_b = np.clip(sub_rgb[:, :, 2] * 0.88, 0, 255)
        # Only transfer warm pixels where R > B + 12 (keeps dark pupil purely black!)
        warm = eye_blend & ((r - b) > 12) & (r > 40)
        out[warm, 0] = eye_r[warm].astype(np.uint8)
        out[warm, 1] = eye_g[warm].astype(np.uint8)
        out[warm, 2] = eye_b[warm].astype(np.uint8)

    out[:, :, 3] = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)

    # Exact bounding box of opaque silhouette inside crop
    ys, xs = np.where(sub_core)
    return {
        "rgba": out,
        "area": int(sub_core.sum()),
        "crop_x0": x0,
        "crop_y0": y0,
        "local_x0": int(xs.min()),
        "local_x1": int(xs.max()),
        "local_y0": int(ys.min()),
        "local_y1": int(ys.max()),
        "local_cx": float(xs.mean()),
        "local_cy": float(ys.mean()),
        "raw_y0": y0 + int(ys.min()),
        "raw_y1": y0 + int(ys.max()),
        "raw_h": int(ys.max() - ys.min() + 1),
        "raw_w": int(xs.max() - xs.min() + 1),
    }


def render_frame_with_outline(cat_rgba: np.ndarray, scale: float, dx_128: float, dy_128: float) -> Image.Image:
    """
    Place scaled cat into 256x256 supersampled canvas, add mathematically smooth
    pure white outer outline via Euclidean distance transform, then 2x2 box-downsample to 128x128.
    """
    src_im = Image.fromarray(cat_rgba, mode="RGBA")
    new_w = max(1, int(round(src_im.width * scale * SS)))
    new_h = max(1, int(round(src_im.height * scale * SS)))
    # Premultiplied bilinear resize prevents dark/transparent haloing and ringing
    arr = np.array(src_im, dtype=np.float32)
    a = arr[:, :, 3:4] / 255.0
    pm = np.concatenate([arr[:, :, :3] * a, arr[:, :, 3:4]], axis=2)
    pm_im = Image.fromarray(np.clip(pm, 0, 255).astype(np.uint8), mode="RGBA")
    pm_rs = np.array(pm_im.resize((new_w, new_h), Image.Resampling.BILINEAR), dtype=np.float32)

    canvas_pm = np.zeros((SS_SIZE, SS_SIZE, 4), dtype=np.float32)
    px = int(round(dx_128 * SS))
    py = int(round(dy_128 * SS))

    # Safe clipped paste
    sx0 = max(0, -px)
    sy0 = max(0, -py)
    tx0 = max(0, px)
    ty0 = max(0, py)
    cw = min(new_w - sx0, SS_SIZE - tx0)
    ch = min(new_h - sy0, SS_SIZE - ty0)
    if cw > 0 and ch > 0:
        canvas_pm[ty0 : ty0 + ch, tx0 : tx0 + cw] = pm_rs[sy0 : sy0 + ch, sx0 : sx0 + cw]

    cat_a = np.clip(canvas_pm[:, :, 3] / 255.0, 0.0, 1.0)
    cat_rgb = np.zeros((SS_SIZE, SS_SIZE, 3), dtype=np.float32)
    nz = cat_a > 1e-4
    cat_rgb[nz] = np.clip(canvas_pm[nz, :3] / cat_a[nz, None], 0.0, 255.0)

    # Distance from solid cat mask (at alpha >= 0.45)
    solid = cat_a >= 0.45
    dist = ndi.distance_transform_edt(~solid)

    r_ss = OUTLINE_RADIUS_128 * SS
    aa_ss = OUTLINE_AA_128 * SS
    # Smooth white silhouette alpha extending r_ss outside the cat
    outline_a = np.clip((r_ss + aa_ss - dist) / aa_ss, 0.0, 1.0)
    outline_a = np.maximum(outline_a, cat_a)

    # Alpha-composite cat OVER pure white (#FFFFFF) outline layer
    white_rgb = np.full((SS_SIZE, SS_SIZE, 3), 255.0, dtype=np.float32)
    out_a = cat_a + outline_a * (1.0 - cat_a)
    out_pm_rgb = cat_rgb * cat_a[:, :, None] + white_rgb * outline_a[:, :, None] * (1.0 - cat_a[:, :, None])

    # Exact 2x2 box averaging (zero ringing!)
    ss_pm = np.concatenate([out_pm_rgb, (out_a * 255.0)[:, :, None]], axis=2)
    ds_pm = ss_pm.reshape(FRAME_SIZE, SS, FRAME_SIZE, SS, 4).mean(axis=(1, 3))

    ds_a = np.clip(ds_pm[:, :, 3] / 255.0, 0.0, 1.0)
    ds_out = np.zeros((FRAME_SIZE, FRAME_SIZE, 4), dtype=np.uint8)
    ds_nz = ds_pm[:, :, 3] >= 1.0
    ds_out[ds_nz, :3] = np.clip(ds_pm[ds_nz, :3] / ds_a[ds_nz, None], 0, 255).astype(np.uint8)
    ds_out[:, :, 3] = np.clip(np.round(ds_pm[:, :, 3]), 0, 255).astype(np.uint8)
    ds_out[ds_out[:, :, 3] == 0, :3] = 0
    return Image.fromarray(ds_out, mode="RGBA")


def main():
    extracted = {}  # motion_name -> {mode, duration_ms, frames: [...]}
    for sheet_file, exp_rows, exp_cols, row_map in SHEET_SPEC:
        arr, lbl, rows = extract_components(RAW_DIR / sheet_file, exp_rows, exp_cols)
        for row_idx, (motion_name, mode, duration_ms) in row_map.items():
            frames = [build_clean_cat_rgba(arr, lbl, comp) for comp in rows[row_idx]]
            extracted[motion_name] = {
                "sheet": sheet_file,
                "row": row_idx,
                "mode": mode,
                "duration_ms": duration_ms,
                "frames": frames,
            }

    # Compute uniform mass-preserving scale per motion:
    # Start from a reference target sqrt(area), then clamp globally so EVERY single frame
    # across all 16 motions fits comfortably inside 112x112 (leaving >= 8px on all edges
    # for the 3.2px white outline + safe transparent margin).
    max_inner_box = 110.0  # black silhouette max width/height in 128px frame
    row_med_sqrt = {}
    for name, info in extracted.items():
        row_med_sqrt[name] = float(np.median([math.sqrt(f["area"]) for f in info["frames"]]))

    # Find largest target_sqrt_area such that NO frame in ANY motion exceeds max_inner_box
    max_ratio = 0.0
    limiting_frame = None
    for name, info in extracted.items():
        ref = row_med_sqrt[name]
        for fi, f in enumerate(info["frames"]):
            ratio = max(f["raw_w"], f["raw_h"]) / ref
            if ratio > max_ratio:
                max_ratio = ratio
                limiting_frame = (name, fi, f["raw_w"], f["raw_h"], ref)

    target_sqrt_area = max_inner_box / max_ratio
    print(f"Target sqrt(area) = {target_sqrt_area:.2f}px (limiting: {limiting_frame})")
    # Check typical horizontal cat width for walk/idle
    walk_scale = target_sqrt_area / row_med_sqrt["walk"]
    walk_w = np.median([f["raw_w"] for f in extracted["walk"]["frames"]]) * walk_scale
    walk_h = np.median([f["raw_h"] for f in extracted["walk"]["frames"]]) * walk_scale
    print(f"At this scale, walk cat = {walk_w:.1f}w x {walk_h:.1f}h px inside 128x128")

    # Wait: if struggle (very tall narrow pose ~2.8:1) is limiting by a huge margin,
    # check if scaling struggle slightly (e.g. 0.88x) lets all normal cats be much bigger & crisper at 48px!
    non_struggle_ratio = max(
        max(f["raw_w"], f["raw_h"]) / row_med_sqrt[name]
        for name, info in extracted.items()
        if name != "struggle"
        for f in info["frames"]
    )
    struggle_ratio = max(
        max(f["raw_w"], f["raw_h"]) / row_med_sqrt["struggle"]
        for f in extracted["struggle"]["frames"]
    )
    print(f"max_ratio non-struggle={non_struggle_ratio:.3f}, struggle={struggle_ratio:.3f}")

    # Let normal motions fill nicely (~104px wide for walk/run!) and cap struggle height to 112px
    target_sqrt_normal = min(110.0 / non_struggle_ratio, 54.0)
    print(f"Using target_sqrt_normal = {target_sqrt_normal:.2f}px")

    manifest_motions = []
    skin_sprites = {}
    skin_durations = {}
    skin_enabled = {}

    for name in MOTION_ORDER:
        info = extracted[name]
        frames = info["frames"]
        mode = info["mode"]

        scale = target_sqrt_normal / row_med_sqrt[name]
        # Ensure every frame in this motion fits inside 112x112
        max_dim = max(max(f["raw_w"], f["raw_h"]) * scale for f in frames)
        if max_dim > 112.0:
            scale *= 112.0 / max_dim

        # Compute vertical alignment
        row_raw_max_y = max(f["raw_y1"] for f in frames)
        row_raw_min_y = min(f["raw_y0"] for f in frames)
        row_span_h = (row_raw_max_y - row_raw_min_y) * scale

        strip = Image.new("RGBA", (FRAME_SIZE * len(frames), FRAME_SIZE), (0, 0, 0, 0))
        frame_bounds = []

        for fi, f in enumerate(frames):
            # Horizontal: center bounding box cleanly around x=64
            box_cx = (f["local_x0"] + f["local_x1"]) * 0.5
            dx = (FRAME_SIZE * 0.5) - box_cx * scale

            if mode == "ground":
                dy = GROUND_Y_128 - (f["local_y1"] * scale)
            elif mode == "ground_rel":
                # Preserve natural vertical height above row floor
                raw_offset_above_floor = row_raw_max_y - f["raw_y1"]
                dy = (GROUND_Y_128 - raw_offset_above_floor * scale) - (f["local_y1"] * scale)
                # Prevent top clipping if a leap goes very high
                top_y = dy + f["local_y0"] * scale
                if top_y < 7.0:
                    dy += (7.0 - top_y)
            elif mode == "dangle":
                # Keep top of head/ears firmly anchored at y=9 across all 8 frames
                dy = 9.0 - (f["local_y0"] * scale)
            else:  # 'air'
                # Center the row's full vertical travel around y=62
                target_row_top = max(8.0, (FRAME_SIZE - row_span_h) * 0.5 - 2.0)
                raw_offset_from_top = f["raw_y0"] - row_raw_min_y
                dy = (target_row_top + raw_offset_from_top * scale) - (f["local_y0"] * scale)

            # Safety clamp inside [6..121] so outline (3.2px) never clips canvas
            left_x = dx + f["local_x0"] * scale
            right_x = dx + f["local_x1"] * scale
            if left_x < 6.0:
                dx += 6.0 - left_x
            elif right_x > 121.0:
                dx -= right_x - 121.0

            top_y = dy + f["local_y0"] * scale
            bot_y = dy + f["local_y1"] * scale
            if top_y < 6.0:
                dy += 6.0 - top_y
            if bot_y > 121.0:
                dy -= bot_y - 121.0

            rendered = render_frame_with_outline(f["rgba"], scale, dx, dy)
            strip.paste(rendered, (fi * FRAME_SIZE, 0))

            # Verify final RGBA bounds (including white outline!)
            ra = np.array(rendered)[:, :, 3]
            ys, xs = np.where(ra > 16)
            bx0, by0, bx1, by1 = int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())
            if bx0 < 1 or by0 < 1 or bx1 > 126 or by1 > 126:
                print(f"  WARN {name}[{fi}] tight margin: [{bx0},{by0},{bx1},{by1}]")
            frame_bounds.append([bx0, by0, bx1, by1])

        out_path = STRIPS_DIR / f"{name}.png"
        strip.save(out_path, format="PNG", optimize=True)

        w_avg = np.mean([b[2] - b[0] + 1 for b in frame_bounds])
        h_avg = np.mean([b[3] - b[1] + 1 for b in frame_bounds])
        y1_max = max(b[3] for b in frame_bounds)
        print(
            f"  {name:10s}: {len(frames)}f {strip.width:4d}x{strip.height} "
            f"scale={scale:.3f} avg={w_avg:5.1f}x{h_avg:5.1f} maxY={y1_max:3d}"
        )

        skin_sprites[name] = {"file": f"strips/{name}.png", "frames": len(frames)}
        skin_durations[name] = info["duration_ms"]
        skin_enabled[name] = True
        manifest_motions.append({
            "name": name,
            "frames": len(frames),
            "durationMs": info["duration_ms"],
            "mode": mode,
            "strip": f"strips/{name}.png",
            "frameSize": [FRAME_SIZE, FRAME_SIZE],
            "stripSize": [strip.width, strip.height],
            "scale": round(scale, 4),
            "bounds": frame_bounds,
        })

    # Write skin.json (compatible with MewpetSkinStore)
    skin_json = {
        "id": "black-cat-outline",
        "name": "검은 고양이 (화이트 테두리)",
        "order": 10,
        "motion": {
            "durations": skin_durations,
            "enabled": skin_enabled,
            "movementSpeed": 1,
        },
        "sprites": skin_sprites,
    }
    (ROOT / "skin.json").write_text(json.dumps(skin_json, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    manifest = {
        "id": skin_json["id"],
        "name": skin_json["name"],
        "frameSize": FRAME_SIZE,
        "outlinePx128": OUTLINE_RADIUS_128,
        "groundLineY": GROUND_Y_128,
        "motions": manifest_motions,
    }
    (ROOT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Build dark-mode and light-mode contact sheets for visual inspection
    build_contact_sheet(manifest_motions, PREVIEWS_DIR / "contact-dark.png", bg=(18, 20, 24), fg=(230, 234, 240), grid=(44, 48, 56))
    build_contact_sheet(manifest_motions, PREVIEWS_DIR / "contact-light.png", bg=(246, 247, 249), fg=(25, 28, 34), grid=(214, 218, 224))
    print("Done! Contact sheets saved to previews/contact-dark.png and previews/contact-light.png")


def build_contact_sheet(motions, out_path: Path, bg, fg, grid):
    cols = 8
    row_h = 152
    width = cols * FRAME_SIZE + 16
    height = len(motions) * row_h + 16
    sheet = Image.new("RGBA", (width, height), bg + (255,))
    draw = ImageDraw.Draw(sheet)

    for r_idx, m in enumerate(motions):
        y_top = 8 + r_idx * row_h
        label = f"{m['name']}  ({m['frames']}f · {m['durationMs']}ms)"
        draw.text((10, y_top + 4), label, fill=fg + (255,))
        strip = Image.open(ROOT / m["strip"]).convert("RGBA")
        for f_idx in range(m["frames"]):
            x_left = 8 + f_idx * FRAME_SIZE
            y_cell = y_top + 20
            draw.rectangle([x_left, y_cell, x_left + FRAME_SIZE - 1, y_cell + FRAME_SIZE - 1], outline=grid + (255,))
            # Floor guide line
            draw.line([x_left, y_cell + int(GROUND_Y_128), x_left + FRAME_SIZE - 1, y_cell + int(GROUND_Y_128)], fill=(180, 90, 90, 90))
            cell = strip.crop((f_idx * FRAME_SIZE, 0, (f_idx + 1) * FRAME_SIZE, FRAME_SIZE))
            sheet.alpha_composite(cell, (x_left, y_cell))

    sheet.convert("RGB").save(out_path, format="PNG", optimize=True)


if __name__ == "__main__":
    main()
