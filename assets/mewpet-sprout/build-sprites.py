#!/usr/bin/env python3
"""Draw the "Kongssak" pixel-art Mewpet skin procedurally.

One 32x32 logical pixel grid per frame, scaled x4 (nearest) to 128x128 cells.
Body size is fixed for every frame; poses only move legs, arms, sprout, face and
a 1px squash/stretch. Ground poses keep the foot outline on the bottom row.

Run: python3 assets/mewpet-sprout/build-sprites.py
"""

import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent
N, SCALE = 32, 4
FLOOR = 30  # bottom foot pixel row; outline lands on row 31

PALETTE = {
    1: (52, 38, 40),     # outline
    2: (250, 238, 205),  # body
    3: (226, 206, 160),  # body shade
    4: (40, 30, 32),     # eyes / mouth
    5: (238, 140, 70),   # feet
    6: (196, 104, 52),   # back foot
    7: (120, 196, 80),   # sprout
    8: (242, 150, 150),  # cheek
    9: (210, 86, 86),    # mouth inside
}

YY, XX = np.mgrid[0:N, 0:N] + 0.5


def capsule(p0, p1, r):
    (x0, y0), (x1, y1) = p0, p1
    dx, dy = x1 - x0, y1 - y0
    t = np.clip(((XX - x0) * dx + (YY - y0) * dy) / max(dx * dx + dy * dy, 1e-9), 0, 1)
    return (XX - x0 - t * dx) ** 2 + (YY - y0 - t * dy) ** 2 <= r * r


def dilate(mask):
    out = mask.copy()
    out[1:] |= mask[:-1]; out[:-1] |= mask[1:]
    out[:, 1:] |= mask[:, :-1]; out[:, :-1] |= mask[:, 1:]
    return out


def paint(grid, mask, color):
    """Paint a part with its own 1px outline (painter's order gives inner lines)."""
    grid[dilate(mask) & ~mask] = 1
    grid[mask] = color


def frame(by=0, sq=0, lean=0, legs=((-1, 0), (1, 0)), arms=(70, 110), sprout=0,
          eyes='dot', mouth='o', cheeks=False):
    """legs: (foot x offset, lift) back then front. arms: degrees (0=right, 90=down) front then back.
    by: body y shift (neg = up). sq: +1 squash (wider/shorter), -1 stretch. lean: body x shift over hips."""
    g = np.zeros((N, N), np.uint8)
    hx = 15.5
    cx, cy = hx + lean, 19.0 + by
    rx, ry = 10.5 + 0.5 * sq, 8.0 - 0.5 * sq
    bottom = cy + ry

    # legs (back one darker), behind body
    for i, (fx, lift) in enumerate(legs):
        lx = hx - 2 + 4 * i
        foot = (lx + fx, FLOOR + 0.5 - lift)
        m = capsule((lx + lean * 0.7, bottom - 2), foot, 1.0) | capsule(foot, (foot[0] + 1.2, foot[1]), 1.0)
        paint(g, m, 6 if i == 0 else 5)

    def arm(angle, shoulder):
        a = math.radians(angle)
        return capsule(shoulder, (shoulder[0] + 2.5 * math.cos(a), shoulder[1] + 2.5 * math.sin(a)), 1.0)
    # arms are side nubs behind the body: only the part sticking out shows
    paint(g, arm(arms[1], (cx - rx + 1.5, cy + 1)), 3)
    paint(g, arm(arms[0], (cx + rx - 1.5, cy + 1)), 2)
    body = ((XX - cx) / rx) ** 2 + ((YY - cy) / ry) ** 2 <= 1
    paint(g, body, 2)
    g[body & (YY > cy + ry * 0.55)] = 3
    # sprout: stem + leaf, sway = tip offset
    top = cy - ry
    base = (cx - 2, top + 0.8)
    tip = (base[0] + sprout, top - 2.4)
    leaf = (tip[0] + (2.4 if sprout >= 0 else -2.4), tip[1] - 0.8)
    paint(g, capsule(base, tip, 0.55) | capsule(tip, leaf, 0.85), 7)
    # face (facing right), eyes far apart and uneven for the dopey look
    e1, e2 = (int(cx + 1), int(cy - 2)), (int(cx + 7), int(cy - 3))
    for x, y in (e1, e2):
        if eyes == 'dot':
            g[y:y + 2, x] = 4
        elif eyes == 'blink':
            g[y + 1, x - 1:x + 1] = 4
        elif eyes == 'happy':  # ^ ^
            g[y + 1, x - 1] = 4; g[y, x] = 4; g[y + 1, x + 1] = 4
    mx, my = int(cx + 3), int(cy + 1)
    if mouth == 'o':
        g[my, mx:mx + 2] = 4
    elif mouth == 'open':
        g[my, mx:mx + 2] = 4; g[my + 1, mx:mx + 2] = 9; g[my + 2, mx:mx + 2] = 4
    elif mouth == 'line':
        g[my, mx:mx + 3] = 4
    elif mouth == 'wavy':
        g[my + 1, mx - 1] = 4; g[my, mx] = 4; g[my + 1, mx + 1] = 4; g[my, mx + 2] = 4
    if cheeks:
        g[my, e1[0] - 2:e1[0]] = 8; g[my - 1, e2[0] + 1:e2[0] + 3] = 8
    return g


def stride(f, n=8, amp=3, lift=1):
    """Biped foot offsets: planted foot slides back linearly, swinging foot lifts."""
    out = []
    for leg in range(2):
        p = ((f / n) + leg * 0.5) % 1.0
        if p < 0.5:  # stance: front -> back
            out.append((round(amp - 4 * amp * p), 0))
        else:        # swing: back -> front, lifted
            out.append((round(-amp + 4 * amp * (p - 0.5)), lift))
    return tuple(out)


def walk(f):
    swing = math.cos(2 * math.pi * f / 8)
    return frame(by=-1 if f % 4 == 2 else 0, legs=stride(f, amp=3, lift=1), lean=1,
                 arms=(70 - 35 * swing, 110 + 35 * swing), sprout=(0, 0, 1, 1, 0, 0, 1, 1)[f])


def run(f):
    legs = stride(f, amp=4, lift=2)
    air = f % 4 == 2
    if air:  # flight: both feet off the floor
        legs = tuple((x, max(l, 1)) for x, l in legs)
    swing = math.cos(2 * math.pi * f / 8)
    return frame(by=(0, -1, -2, -1)[f % 4], sq=1 if f % 4 == 0 else 0, legs=legs, lean=2,
                 arms=(60 - 60 * swing, 120 + 60 * swing), sprout=-2, mouth='open')


IDLE = [frame(sq=sq, sprout=sp, eyes=e) for sq, sp, e in
        [(0, 0, 'dot'), (0, 0, 'dot'), (1, 1, 'dot'), (1, 1, 'dot'),
         (0, 0, 'dot'), (0, -1, 'blink'), (1, -1, 'dot'), (1, 0, 'dot')]]
WALK = [walk(f) for f in range(8)]
RUN = [run(f) for f in range(8)]
# airborne: body raised as far as legs are tucked so the volume stays identical
JUMP = [frame(by=-2, sq=-1, legs=((-3, 3), (-1, 3)), arms=(-30 - 20 * (f % 2), 210 + 20 * (f % 2)),
              sprout=(-1, -2)[f % 2], mouth='open') for f in range(8)]
FALL = [frame(by=-2, sq=-1, lean=1, legs=((1, 1 - f % 2), (3, f % 2)), arms=(-50 + 20 * (f % 2), 230 - 20 * (f % 2)),
              sprout=(1, 2)[f % 2], mouth='wavy') for f in range(4)]
FALL += [frame(sq=1, legs=((-2, 0), (2, 0)), arms=(20, 160), sprout=2, mouth='o', eyes='blink'),
         frame(sq=1, legs=((-2, 0), (2, 0)), arms=(40, 140), sprout=1, mouth='o', eyes='blink'),
         frame(legs=((-1, 0), (1, 0)), sprout=0, mouth='o'),
         frame(legs=((-1, 0), (1, 0)), sprout=1)]
LOVE = [frame(sq=sq, lean=l, eyes='happy', cheeks=True, mouth='line', sprout=sp, arms=(40, 140)) for sq, l, sp in
        [(0, -1, -1), (1, -1, 0), (1, 0, 1), (0, 1, 1), (0, 1, 1), (1, 1, 0), (1, 0, -1), (0, -1, -1)]]
STRUGGLE = [frame(by=-3, sq=-1, legs=((-1 + f % 2, f % 2), (1 - f % 2, 1 - f % 2)),
                  arms=(-45 + 25 * (f % 2), 225 - 25 * (f % 2)), sprout=(-1, 0, 1, 0)[f % 4],
                  mouth='wavy', eyes='blink' if f == 5 else 'dot') for f in range(8)]

TRANSITIONS = {
    'run-walk': [frame(by=-1, lean=2, legs=((-3, 0), (3, 1)), arms=(20, 160), sprout=-1), WALK[0]],
    'walk-run': [frame(lean=1, sq=1, legs=((-3, 0), (2, 1)), arms=(10, 170), sprout=-1), frame(by=-1, lean=2, legs=((-4, 1), (3, 0)), arms=(0, 180), sprout=-2, mouth='open')],
    'run-idle': [frame(sq=1, lean=-1, legs=((1, 0), (4, 0)), arms=(-20, 200), sprout=2, mouth='wavy'), frame(sq=1, legs=((-1, 0), (1, 0)), sprout=1)],
    'idle-run': [frame(sq=1, by=1, lean=1, legs=((-2, 0), (1, 0)), arms=(40, 140), eyes='blink'), frame(by=-1, lean=2, legs=((-4, 1), (2, 0)), arms=(0, 180), sprout=-2, mouth='open')],
    'walk-idle': [frame(lean=1, legs=((-2, 0), (1, 1)), arms=(50, 130)), frame(sq=1, legs=((-1, 0), (1, 0)))],
    'idle-walk': [frame(by=-1, legs=((-1, 0), (1, 0)), arms=(60, 120), sprout=1), frame(lean=1, legs=((-2, 0), (2, 1)), arms=(40, 140))],
    'takeoff': [frame(sq=1, by=1, legs=((-2, 0), (2, 0)), arms=(40, 140), eyes='blink', sprout=1), frame(by=-2, sq=-1, legs=((-2, 1), (0, 0)), arms=(-40, 220), sprout=-1, mouth='open')],
    'landing': [frame(sq=1, by=1, legs=((-2, 0), (2, 0)), arms=(0, 180), sprout=2, mouth='o', eyes='blink'), frame(legs=((-1, 0), (1, 0)), sprout=1)],
    'apex': [frame(by=-2, legs=((-2, 3), (0, 3)), arms=(-10, 190), mouth='o'), frame(by=-2, sq=-1, lean=1, legs=((0, 2), (2, 1)), arms=(-40, 220), sprout=1, mouth='wavy')],
}
BASIC = {'idle': IDLE, 'walk': WALK, 'run': RUN, 'jump': JUMP, 'fall': FALL, 'love': LOVE, 'struggle': STRUGGLE}

DURATIONS = {'idle': 1600, 'walk': 960, 'run': 480, 'jump': 480, 'fall': 640, 'love': 960, 'struggle': 480,
             'run-walk': 200, 'walk-run': 180, 'run-idle': 260, 'idle-run': 220, 'walk-idle': 240, 'idle-walk': 240,
             'takeoff': 240, 'landing': 240, 'apex': 200}
# planted foot travels 2*amp logical px per half cycle -> 4*amp per cycle, x4 to 128px cells
STRIDE = {'walk': 4 * 3 * SCALE, 'run': 4 * 4 * SCALE}


def rgba(g):
    img = np.zeros((N, N, 4), np.uint8)
    for k, c in PALETTE.items():
        img[g == k] = (*c, 255)
    return Image.fromarray(img, 'RGBA').resize((N * SCALE, N * SCALE), Image.NEAREST)


def strip(frames):
    out = Image.new('RGBA', (N * SCALE * len(frames), N * SCALE))
    for i, g in enumerate(frames):
        out.paste(rgba(g), (i * N * SCALE, 0))
    return out


def main():
    (ROOT / 'strips').mkdir(exist_ok=True)
    sprites = {}
    for name, frames in {**BASIC, **TRANSITIONS}.items():
        for i, g in enumerate(frames):  # keep a transparent gutter so nothing clips at the cell edge
            assert not (g[0].any() or g[:, 0].any() or g[:, -1].any()), f'{name} frame {i} clips'
        strip(frames).save(ROOT / 'strips' / f'{name}.png', optimize=True)
        sprites[name] = {'file': f'strips/{name}.png', 'frames': len(frames)}
    skin = {'id': 'kongssak', 'name': '콩싹이', 'order': 20,
            'motion': {'durations': DURATIONS, 'enabled': {k: True for k in sprites}, 'movementSpeed': 1, 'stride': STRIDE},
            'sprites': sprites}
    (ROOT / 'skin.json').write_text(json.dumps(skin, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
