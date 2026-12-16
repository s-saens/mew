#!/usr/bin/env python3
"""Generate the minimalist cute black cat Mewpet sprite pack (16 motions, 74 frames).

- 7 basic motions: 8 frames each (1024x128 PNG, 128x128 per cell)
- 9 transition motions: 2 frames each (256x128 PNG, 128x128 per cell)
- 4x supersampled CairoSVG rendering + unified Euclidean outer white rim for dark/light legibility
- Guaranteed shared ground baseline, centered horizontal mass, and consistent character volume
"""

from __future__ import annotations

import dataclasses
import io
import json
import math
from math import cos, pi, radians, sin
from pathlib import Path

import cairosvg
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import distance_transform_edt

ROOT = Path(__file__).resolve().parent
STRIPS_DIR = ROOT / "strips"
PREVIEWS_DIR = ROOT / "previews"

CELL = 128
SUPERSAMPLE = 4
RENDER_SIZE = CELL * SUPERSAMPLE  # 512x512

# Shared ground baseline in 128px logical coordinates (feet bottom = 111.5, white rim bottom ~114.2)
GROUND_Y = 111.5

# Minimal 3-color core palette (+ gentle blush/heart only in love)
FUR_HEX = "#15161c"
RIM_RGB = (245, 246, 250)  # Soft crisp white outer sticker contour
EYE_HEX = "#fff3b8"  # Warm butter-cream minimalist eyes
BLUSH_HEX = "#ff8fab"
HEART_HEX = "#ff7aa2"
RIM_WIDTH_PX = 2.6  # In 128px logical space (~1.0px at 48px display size)

BASIC_ACTIONS = ("idle", "walk", "run", "jump", "fall", "love", "struggle")
TRANSITION_ACTIONS = (
    "idle-walk",
    "walk-idle",
    "idle-run",
    "run-idle",
    "walk-run",
    "run-walk",
    "takeoff",
    "apex",
    "landing",
)
ALL_ACTIONS = BASIC_ACTIONS + TRANSITION_ACTIONS


@dataclasses.dataclass
class Leg:
    hx: float
    hy: float
    fx: float
    fy: float
    width: float = 9.8


@dataclasses.dataclass
class Pose:
    # Torso ellipse
    bx: float
    by: float
    brx: float
    bry: float
    b_angle: float = 0.0
    # Optional plump seated haunch pad blend (0..1)
    seat_blend: float = 0.0
    # Head ellipse
    hx: float = 71.0
    hy: float = 56.0
    hrx: float = 22.4
    hry: float = 19.2
    h_angle: float = 0.0
    # Ears (relative to head)
    ear_len: float = 15.5
    ear_tilt_l: float = 0.0
    ear_tilt_r: float = 0.0
    # Eyes
    eye_mode: str = "normal"
    eye_dx: float = 0.0
    eye_dy: float = 0.0
    eye_scale_y: float = 1.0
    # 4 legs: back-far, front-far, back-near, front-near
    legs: tuple[Leg, Leg, Leg, Leg] = ()  # type: ignore[assignment]
    # Cubic Bezier tail: (p0, p1, p2, p3)
    tail: tuple[tuple[float, float], tuple[float, float], tuple[float, float], tuple[float, float]] = (
        (44.0, 96.0),
        (26.0, 95.0),
        (23.0, 74.0),
        (32.0, 62.0),
    )
    tail_width: float = 8.4
    neck_r: float = 16.5
    # Optional love extras
    blush: float = 0.0
    heart_t: float | None = None


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def smoothstep(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def lerp_pt(p: tuple[float, float], q: tuple[float, float], t: float) -> tuple[float, float]:
    return (lerp(p[0], q[0], t), lerp(p[1], q[1], t))


def lerp_leg(a: Leg, b: Leg, t: float) -> Leg:
    return Leg(
        hx=lerp(a.hx, b.hx, t),
        hy=lerp(a.hy, b.hy, t),
        fx=lerp(a.fx, b.fx, t),
        fy=lerp(a.fy, b.fy, t),
        width=lerp(a.width, b.width, t),
    )


def lerp_pose(a: Pose, b: Pose, t: float, eye_mode: str | None = None) -> Pose:
    return Pose(
        bx=lerp(a.bx, b.bx, t),
        by=lerp(a.by, b.by, t),
        brx=lerp(a.brx, b.brx, t),
        bry=lerp(a.bry, b.bry, t),
        b_angle=lerp(a.b_angle, b.b_angle, t),
        seat_blend=lerp(a.seat_blend, b.seat_blend, t),
        hx=lerp(a.hx, b.hx, t),
        hy=lerp(a.hy, b.hy, t),
        hrx=lerp(a.hrx, b.hrx, t),
        hry=lerp(a.hry, b.hry, t),
        h_angle=lerp(a.h_angle, b.h_angle, t),
        ear_len=lerp(a.ear_len, b.ear_len, t),
        ear_tilt_l=lerp(a.ear_tilt_l, b.ear_tilt_l, t),
        ear_tilt_r=lerp(a.ear_tilt_r, b.ear_tilt_r, t),
        eye_mode=eye_mode if eye_mode is not None else (b.eye_mode if t >= 0.5 else a.eye_mode),
        eye_dx=lerp(a.eye_dx, b.eye_dx, t),
        eye_dy=lerp(a.eye_dy, b.eye_dy, t),
        eye_scale_y=lerp(a.eye_scale_y, b.eye_scale_y, t),
        legs=tuple(lerp_leg(la, lb, t) for la, lb in zip(a.legs, b.legs)),  # type: ignore[arg-type]
        tail=tuple(lerp_pt(pa, pb, t) for pa, pb in zip(a.tail, b.tail)),  # type: ignore[arg-type]
        tail_width=lerp(a.tail_width, b.tail_width, t),
        neck_r=lerp(a.neck_r, b.neck_r, t),
        blush=lerp(a.blush, b.blush, t),
        heart_t=None,
    )


def rot_pt(x: float, y: float, deg: float) -> tuple[float, float]:
    r = radians(deg)
    c, s = cos(r), sin(r)
    return (x * c - y * s, x * s + y * c)


# ---------------------------------------------------------------------------
# Basic 8-frame pose generators (mathematically seamless periodic loops)
# ---------------------------------------------------------------------------

def pose_idle(i: int) -> Pose:
    t = 2.0 * pi * i / 8.0
    breath = sin(t)
    sway = cos(t)
    # Soft natural blink on frames 5-6
    if i == 5:
        eye_mode = "blink_half"
    elif i == 6:
        eye_mode = "blink_closed"
    else:
        eye_mode = "normal"

    # Plump cozy seated mochi-cat silhouette centered near x=62
    by = 88.5 - 1.1 * breath
    hy = 56.5 - 1.5 * breath
    fy = GROUND_Y - 4.8
    legs = (
        Leg(54.0, by + 10.0, 52.0, fy, 11.2),  # tucked back haunch-far
        Leg(73.0, by + 6.0, 80.5, fy, 9.6),    # front-far paw
        Leg(60.0, by + 10.0, 58.0, fy, 11.2),  # tucked back haunch-near
        Leg(69.0, by + 6.0, 71.5, fy, 9.6),    # front-near paw
    )
    tail = (
        (47.0, 99.0 - 0.5 * breath),
        (28.0, 100.0 + 1.5 * sway),
        (23.0 + 2.5 * sin(t + 0.6), 77.0 + 2.5 * sway),
        (31.0 + 4.0 * sin(t + 1.0), 62.0 + 3.0 * cos(t + 0.4)),
    )
    return Pose(
        bx=65.0,
        by=by,
        brx=22.2 + 0.5 * breath,
        bry=22.2 - 0.5 * breath,
        b_angle=4.0,
        seat_blend=1.0,
        hx=70.5,
        hy=hy,
        hrx=22.2,
        hry=19.0 + 0.3 * breath,
        h_angle=1.8 * sway,
        ear_len=15.5,
        ear_tilt_l=-2.0 + 1.5 * breath,
        ear_tilt_r=2.0 - 1.5 * breath,
        eye_mode=eye_mode,
        legs=legs,
        tail=tail,
        tail_width=8.5,
        neck_r=17.4,
    )


def _walk_foot(phase: float, hip_x: float, stride_half: float, lift_h: float, ground_center_y: float) -> tuple[float, float]:
    """4-beat smooth quadruped foot trajectory: flat stance on ground, rounded swing arc."""
    u = (phase % (2.0 * pi)) / (2.0 * pi)
    stance = 0.62
    if u < stance:
        p = u / stance
        dx = lerp(stride_half, -stride_half, p)
        dy = 0.0
    else:
        p = (u - stance) / (1.0 - stance)
        dx = lerp(-stride_half, stride_half, smoothstep(p))
        dy = -lift_h * sin(pi * p)
    return (hip_x + dx, ground_center_y + dy)


def pose_walk(i: int) -> Pose:
    t = 2.0 * pi * i / 8.0
    bob = -2.0 * cos(2.0 * t)
    fy_g = GROUND_Y - 4.7

    # 4-beat lateral walk phases: BR -> FR -> BL -> FL
    stride_h = 11.5
    lift = 8.8
    bf = _walk_foot(t + 0.0 * pi, 46.0, stride_h, lift, fy_g)
    ff = _walk_foot(t + 0.5 * pi, 74.0, stride_h, lift, fy_g)
    bn = _walk_foot(t + 1.0 * pi, 43.0, stride_h, lift, fy_g)
    fn = _walk_foot(t + 1.5 * pi, 71.0, stride_h, lift, fy_g)

    by = 82.0 + bob
    hy = 58.0 + bob * 1.15
    legs = (
        Leg(47.0, by + 8.0, bf[0], bf[1], 9.4),
        Leg(73.0, by + 6.0, ff[0], ff[1], 9.4),
        Leg(44.0, by + 8.0, bn[0], bn[1], 9.6),
        Leg(70.0, by + 6.0, fn[0], fn[1], 9.6),
    )
    tail = (
        (37.0, by - 2.0),
        (22.0, by - 5.0 + 2.0 * sin(t)),
        (19.0 + 2.5 * sin(t + 0.5), 59.0 + 3.0 * cos(t)),
        (27.0 + 4.0 * sin(t + 0.9), 47.0 + 2.5 * cos(t + 0.3)),
    )
    return Pose(
        bx=59.0,
        by=by,
        brx=25.0,
        bry=17.4,
        b_angle=-3.0 + 2.2 * sin(2.0 * t),
        seat_blend=0.0,
        hx=81.5 + 1.0 * sin(2.0 * t),
        hy=hy,
        hrx=21.6,
        hry=18.6,
        h_angle=2.0 + 2.5 * sin(t),
        ear_len=15.0,
        ear_tilt_l=-3.0 + 2.0 * sin(2.0 * t),
        ear_tilt_r=1.0 + 2.0 * sin(2.0 * t),
        eye_mode="normal",
        eye_dx=0.8,
        legs=legs,
        tail=tail,
        tail_width=8.4,
        neck_r=16.2,
    )


def pose_run(i: int) -> Pose:
    t = 2.0 * pi * i / 8.0
    stretch = cos(t)
    bob = -4.5 * sin(t) - 0.8
    fy_g = GROUND_Y - 4.7

    def gallop_front(phase: float, hip_x: float) -> tuple[float, float]:
        s = cos(phase)
        c = sin(phase)
        dx = 16.5 * s + 3.5
        lift = max(0.0, 11.0 * (-c + 0.25))
        return (hip_x + dx, min(fy_g, fy_g - lift))

    def gallop_back(phase: float, hip_x: float) -> tuple[float, float]:
        s = cos(phase)
        c = sin(phase)
        dx = -16.5 * s - 2.0
        lift = max(0.0, 11.0 * (c + 0.25))
        return (hip_x + dx, min(fy_g, fy_g - lift))

    bf = gallop_back(t + 0.35, 44.0)
    bn = gallop_back(t, 41.0)
    ff = gallop_front(t + 0.35, 74.0)
    fn = gallop_front(t, 71.0)

    by = 81.5 + bob * 0.7
    hy = 60.5 + bob * 0.85

    legs = (
        Leg(45.0, by + 7.0, bf[0], bf[1], 9.4),
        Leg(73.0, by + 5.0, ff[0], ff[1], 9.4),
        Leg(42.0, by + 7.0, bn[0], bn[1], 9.6),
        Leg(70.0, by + 5.0, fn[0], fn[1], 9.6),
    )
    tail = (
        (34.0 - 1.5 * stretch, by - 1.0),
        (24.0, by + 1.0 + 4.0 * sin(t)),
        (19.0, by - 7.0 + 5.5 * sin(t + 0.7)),
        (18.0, by - 12.0 + 6.5 * sin(t + 1.2)),
    )
    return Pose(
        bx=57.0 + 1.5 * stretch,
        by=by,
        brx=27.2 + 2.8 * stretch,
        bry=17.8 - 1.2 * stretch,
        b_angle=-5.0 + 7.0 * sin(t),
        seat_blend=0.0,
        hx=83.0 + 2.5 * stretch,
        hy=hy,
        hrx=21.8,
        hry=18.5,
        h_angle=5.0 + 3.0 * sin(t),
        ear_len=14.8,
        ear_tilt_l=-10.0 - 3.0 * stretch,
        ear_tilt_r=-6.0 - 3.0 * stretch,
        eye_mode="run",
        eye_dx=1.5,
        legs=legs,
        tail=tail,
        tail_width=8.4,
        neck_r=16.5,
    )


def pose_jump(i: int) -> Pose:
    t = 2.0 * pi * i / 8.0
    bob = 2.4 * sin(t)
    wiggle = cos(t)
    # Airborne ascending up-right (~ -28 deg), clear paws & ears!
    bx, by = 56.0, 71.0 + bob
    hx, hy = 80.5, 46.5 + bob * 0.9

    legs = (
        Leg(42.0, by + 10.0, 29.0 - 2.0 * wiggle, by + 26.0 + 2.5 * sin(t), 9.6),  # back-far trailing
        Leg(72.0, by + 2.0, 91.0 + 2.5 * wiggle, by + 0.0 + 2.5 * sin(t), 9.4),    # front-far reaching clear of head
        Leg(47.0, by + 12.0, 37.0 + 2.0 * wiggle, by + 30.0 - 2.0 * sin(t), 9.8),  # back-near trailing
        Leg(68.0, by + 5.0, 84.0 - 2.0 * wiggle, by + 11.0 - 2.0 * sin(t), 9.6),   # front-near reaching clear
    )
    tail = (
        (37.0, by + 8.0),
        (26.0, by + 16.0 + 2.5 * wiggle),
        (20.0 + 2.0 * sin(t), by + 22.0 + 2.5 * wiggle),
        (17.0 + 2.5 * sin(t + 0.6), by + 16.0 + 3.5 * wiggle),
    )
    return Pose(
        bx=bx,
        by=by,
        brx=27.0,
        bry=19.0,
        b_angle=-28.0 + 3.0 * wiggle,
        seat_blend=0.0,
        hx=hx,
        hy=hy,
        hrx=22.4,
        hry=19.2,
        h_angle=-11.0 + 2.5 * wiggle,
        ear_len=15.4,
        ear_tilt_l=-6.0 + 2.0 * sin(t),
        ear_tilt_r=-2.0 + 2.0 * sin(t),
        eye_mode="wide",
        eye_dx=1.2,
        eye_dy=-1.4,
        legs=legs,
        tail=tail,
        tail_width=8.6,
        neck_r=17.0,
    )


def pose_fall(i: int) -> Pose:
    t = 2.0 * pi * i / 8.0
    bob = 2.2 * sin(t)
    wiggle = cos(t)
    # Airborne descending down-right (~ +30 deg, smooth periodic loop!), clear ears & reaching front paws!
    bx, by = 54.0, 56.5 + bob
    hx, hy = 84.5, 70.5 + bob * 0.9

    legs = (
        Leg(40.0, by - 4.0, 29.0 - 2.0 * wiggle, by - 17.0 + 2.5 * sin(t), 9.6),  # back-far trailing up-left
        Leg(67.0, by + 14.0, 84.0 + 2.0 * wiggle, by + 35.0 + 2.0 * sin(t), 9.4), # front-far reaching down-right below chin
        Leg(43.0, by + 2.0, 32.0 + 2.0 * wiggle, by - 8.0 - 2.5 * sin(t), 9.8),   # back-near trailing
        Leg(62.0, by + 16.0, 74.0 - 2.0 * wiggle, by + 38.0 - 2.0 * sin(t), 9.6), # front-near reaching down
    )
    tail = (
        (36.0, by - 9.0),
        (25.0, by - 19.0 + 2.5 * sin(t)),
        (19.0 + 2.0 * wiggle, by - 26.0 + 2.5 * sin(t + 0.5)),
        (17.0 + 3.0 * wiggle, by - 18.0 + 3.5 * sin(t + 0.9)),
    )
    return Pose(
        bx=bx,
        by=by,
        brx=28.2,
        bry=20.0,
        b_angle=30.0 + 3.0 * sin(t),
        seat_blend=0.0,
        hx=hx,
        hy=hy,
        hrx=22.4,
        hry=19.2,
        h_angle=14.0 + 2.5 * sin(t),
        ear_len=15.6,
        ear_tilt_l=-6.0 + 2.5 * wiggle,
        ear_tilt_r=5.0 - 2.5 * wiggle,
        eye_mode="wide",
        eye_dx=1.4,
        eye_dy=1.6,
        legs=legs,
        tail=tail,
        tail_width=8.6,
        neck_r=17.0,
    )


def pose_love(i: int) -> Pose:
    t = 2.0 * pi * i / 8.0
    purr = sin(t)
    sway = cos(t)
    fy = GROUND_Y - 4.8

    squish = 2.2 * (0.5 - 0.5 * cos(2.0 * t))
    by = 89.5 + squish * 0.7
    hy = 58.0 + squish * 1.15
    legs = (
        Leg(54.0, by + 9.0, 52.0, fy, 11.4),
        Leg(73.0, by + 5.0, 80.5, fy, 9.6),
        Leg(60.0, by + 9.0, 58.0, fy, 11.4),
        Leg(69.0, by + 5.0, 71.5, fy, 9.6),
    )
    tail = (
        (47.0, 99.0),
        (27.0 + 2.0 * purr, 94.0),
        (22.0 + 6.5 * purr, 70.0),
        (30.0 + 8.5 * purr, 52.0 + 2.0 * sway),
    )
    return Pose(
        bx=65.0 + 1.0 * purr,
        by=by,
        brx=22.8 + 0.8 * squish,
        bry=21.8 - 0.8 * squish,
        b_angle=3.0 + 2.0 * purr,
        seat_blend=1.0,
        hx=70.5 + 1.8 * purr,
        hy=hy,
        hrx=22.6 + 0.6 * squish,
        hry=18.8 - 0.5 * squish,
        h_angle=5.0 * purr,
        ear_len=15.0,
        ear_tilt_l=-5.0 + 2.0 * purr,
        ear_tilt_r=5.0 + 2.0 * purr,
        eye_mode="love",
        eye_dy=0.5,
        legs=legs,
        tail=tail,
        tail_width=8.6,
        neck_r=17.4,
        blush=0.78,
        heart_t=(i + 0.5) / 8.0,
    )


def pose_struggle(i: int) -> Pose:
    t = 2.0 * pi * i / 8.0
    swing = sin(t)
    kick = cos(t)
    kick2 = sin(2.0 * t)

    # Dangling upright held by scruff (shoulders anchored near top!)
    hx = 65.0 + 1.5 * swing
    hy = 41.5 + 1.0 * abs(swing)
    bx = 63.0 + 3.5 * swing
    by = 73.0 + 1.2 * kick

    legs = (
        Leg(bx - 10.0, by + 16.0, bx - 17.0 + 6.5 * kick, by + 31.0 - 4.0 * swing, 9.6),
        Leg(bx + 12.0, by - 5.0, bx + 24.0 + 4.5 * swing, by + 5.0 - 6.0 * kick, 9.4),
        Leg(bx + 7.0, by + 16.0, bx + 12.0 - 6.5 * kick, by + 32.0 + 4.0 * swing, 9.8),
        Leg(bx - 11.0, by - 6.0, bx - 22.0 - 4.5 * swing, by + 3.0 + 5.5 * kick, 9.6),
    )
    # Tail hangs lower & swings out below left hip, clearly separated from upper kicking paw
    tail = (
        (bx - 13.0, by + 16.0),
        (bx - 27.0 - 4.0 * swing, by + 27.0),
        (bx - 33.0 - 5.0 * kick, by + 19.0 + 4.0 * swing),
        (bx - 30.0 - 6.0 * kick, by + 9.0 + 5.0 * swing),
    )
    return Pose(
        bx=bx,
        by=by,
        brx=20.0,
        bry=24.2,
        b_angle=-7.5 * swing,
        seat_blend=0.0,
        hx=hx,
        hy=hy,
        hrx=22.4,
        hry=19.0,
        h_angle=6.5 * swing,
        ear_len=14.8,
        ear_tilt_l=-14.0 + 4.0 * kick2,
        ear_tilt_r=14.0 - 4.0 * kick2,
        eye_mode="struggle",
        eye_dx=1.2 * swing,
        eye_dy=-0.5,
        legs=legs,
        tail=tail,
        tail_width=8.6,
        neck_r=16.8,
    )


# ---------------------------------------------------------------------------
# All 9 Transition Motions (EXACTLY 2 distinct key frames each)
# ---------------------------------------------------------------------------

def poses_transition(action: str) -> tuple[Pose, Pose]:
    idle0 = pose_idle(0)
    walk0 = pose_walk(0)
    run0 = pose_run(0)
    jump0 = pose_jump(0)
    fall0 = pose_fall(0)
    fy_g = GROUND_Y - 4.7

    if action == "idle-walk":
        p0 = lerp_pose(idle0, walk0, 0.34, eye_mode="normal")
        p0.hy += 1.5
        p0.h_angle += 3.0
        l = list(p0.legs)
        l[1] = Leg(l[1].hx, l[1].hy, l[1].fx + 3.5, fy_g - 5.0, l[1].width)
        p0.legs = tuple(l)  # type: ignore[assignment]
        p1 = lerp_pose(idle0, walk0, 0.74, eye_mode="normal")
        return (p0, p1)

    if action == "walk-idle":
        p0 = lerp_pose(walk0, idle0, 0.34, eye_mode="normal")
        p0.by += 1.5
        p1 = lerp_pose(walk0, idle0, 0.74, eye_mode="normal")
        l = list(p1.legs)
        l[1] = Leg(l[1].hx, l[1].hy, l[1].fx, fy_g, l[1].width)
        l[3] = Leg(l[3].hx, l[3].hy, l[3].fx, fy_g, l[3].width)
        p1.legs = tuple(l)  # type: ignore[assignment]
        return (p0, p1)

    if action == "idle-run":
        p0 = lerp_pose(idle0, run0, 0.32, eye_mode="run")
        p0.by = 89.5
        p0.hy = 67.5
        p0.brx = 25.2
        p0.bry = 18.0
        p0.ear_tilt_l = -11.0
        p0.ear_tilt_r = -7.0
        p0.legs = (
            Leg(47.0, 97.0, 43.0, fy_g, 9.6),
            Leg(74.0, 96.0, 79.0, fy_g, 9.4),
            Leg(51.0, 97.0, 48.0, fy_g, 9.6),
            Leg(70.0, 96.0, 72.0, fy_g, 9.4),
        )
        p1 = lerp_pose(idle0, run0, 0.78, eye_mode="run")
        return (p0, p1)

    if action == "run-idle":
        p0 = lerp_pose(run0, idle0, 0.36, eye_mode="normal")
        p0.b_angle = -10.0
        p0.by = 87.5
        p0.hy = 61.0
        p0.hx = 74.0
        p0.h_angle = -5.0
        p0.legs = (
            Leg(48.0, 95.0, 48.0, fy_g, 9.6),
            Leg(71.0, 94.0, 84.0, fy_g, 9.4),
            Leg(52.0, 95.0, 54.0, fy_g, 9.6),
            Leg(67.0, 94.0, 77.0, fy_g, 9.4),
        )
        p0.tail = ((42.0, 88.0), (26.0, 82.0), (21.0, 62.0), (28.0, 49.0))
        p1 = lerp_pose(run0, idle0, 0.76, eye_mode="normal")
        l = list(p1.legs)
        for k in range(4):
            l[k] = Leg(l[k].hx, l[k].hy, l[k].fx, fy_g, l[k].width)
        p1.legs = tuple(l)  # type: ignore[assignment]
        return (p0, p1)

    if action == "walk-run":
        p0 = lerp_pose(walk0, run0, 0.36, eye_mode="run")
        p0.by += 2.8
        p0.hy += 2.8
        p0.ear_tilt_l = -8.0
        p0.ear_tilt_r = -4.0
        p1 = lerp_pose(walk0, run0, 0.76, eye_mode="run")
        return (p0, p1)

    if action == "run-walk":
        p0 = lerp_pose(run0, walk0, 0.36, eye_mode="normal")
        p0.by -= 1.5
        p0.hy -= 2.0
        p1 = lerp_pose(run0, walk0, 0.76, eye_mode="normal")
        return (p0, p1)

    if action == "takeoff":
        # Frame 0: grounded cute mochi anticipation squash crouch on GROUND_Y
        p0 = Pose(
            bx=64.0,
            by=92.5,
            brx=27.0,
            bry=18.8,
            b_angle=4.0,
            seat_blend=0.82,
            hx=73.0,
            hy=69.0,
            hrx=23.4,
            hry=18.2,
            h_angle=-4.0,
            ear_len=14.8,
            ear_tilt_l=-10.0,
            ear_tilt_r=-6.0,
            eye_mode="squish",
            eye_dx=1.2,
            eye_dy=-0.8,
            legs=(
                Leg(50.0, 99.0, 46.0, fy_g, 10.6),
                Leg(73.0, 98.0, 81.0, fy_g, 9.6),
                Leg(56.0, 99.0, 54.0, fy_g, 10.6),
                Leg(69.0, 98.0, 73.0, fy_g, 9.6),
            ),
            tail=((42.0, 99.0), (26.0, 102.0), (19.0, 90.0), (22.0, 76.0)),
            tail_width=8.6,
            neck_r=17.4,
        )
        # Frame 1: explosive spring upward-right pushing off hind toes -> leads into jump[0]
        p1 = Pose(
            bx=58.0,
            by=79.0,
            brx=27.0,
            bry=19.0,
            b_angle=-23.0,
            seat_blend=0.0,
            hx=78.5,
            hy=53.5,
            hrx=22.4,
            hry=19.4,
            h_angle=-10.0,
            ear_len=15.4,
            ear_tilt_l=-5.0,
            ear_tilt_r=-1.0,
            eye_mode="wide",
            eye_dx=1.2,
            eye_dy=-1.5,
            legs=(
                Leg(44.0, 89.0, 39.0, fy_g, 9.8),
                Leg(73.0, 78.0, 90.0, 76.0, 9.4),
                Leg(48.0, 90.0, 45.0, fy_g, 9.8),
                Leg(69.0, 81.0, 84.0, 84.0, 9.6),
            ),
            tail=((40.0, 90.0), (28.0, 99.0), (20.0, 101.0), (17.0, 92.0)),
            tail_width=8.6,
            neck_r=17.0,
        )
        return (p0, p1)

    if action == "apex":
        # Frame 0: airborne crest leveling out of jump, paws tucked neatly mid-air
        p0 = Pose(
            bx=56.0,
            by=61.0,
            brx=27.4,
            bry=19.6,
            b_angle=-10.0,
            seat_blend=0.0,
            hx=82.5,
            hy=51.5,
            hrx=22.4,
            hry=19.2,
            h_angle=-3.0,
            ear_len=15.4,
            ear_tilt_l=-4.0,
            ear_tilt_r=2.0,
            eye_mode="wide",
            eye_dx=1.2,
            eye_dy=-0.2,
            legs=(
                Leg(42.0, 69.0, 32.0, 83.0, 9.6),
                Leg(72.0, 68.0, 87.0, 80.0, 9.4),
                Leg(46.0, 72.0, 39.0, 87.0, 9.8),
                Leg(68.0, 71.0, 79.0, 85.0, 9.6),
            ),
            tail=((35.0, 62.0), (23.0, 64.0), (17.0, 54.0), (18.0, 42.0)),
            tail_width=8.6,
            neck_r=17.2,
        )
        # Frame 1: airborne nose-over tilting smoothly down-right into fall[0]
        p1 = lerp_pose(p0, fall0, 0.56, eye_mode="wide")
        p1.b_angle = 16.0
        p1.h_angle = 8.0
        p1.eye_dy = 1.0
        return (p0, p1)

    if action == "landing":
        # Frame 0: soft bouncy mochi touchdown compression on GROUND_Y
        p0 = Pose(
            bx=65.0,
            by=94.0,
            brx=27.0,
            bry=17.6,
            b_angle=3.0,
            seat_blend=0.88,
            hx=72.0,
            hy=71.0,
            hrx=23.6,
            hry=17.8,
            h_angle=3.0,
            ear_len=14.6,
            ear_tilt_l=-8.0,
            ear_tilt_r=8.0,
            eye_mode="squish",
            eye_dy=1.0,
            legs=(
                Leg(51.0, 100.0, 49.0, fy_g, 11.0),
                Leg(74.0, 99.0, 83.0, fy_g, 9.6),
                Leg(58.0, 100.0, 57.0, fy_g, 11.0),
                Leg(70.0, 99.0, 73.0, fy_g, 9.6),
            ),
            tail=((45.0, 99.0), (28.0, 92.0), (22.0, 69.0), (28.0, 53.0)),
            tail_width=8.6,
            neck_r=17.4,
        )
        # Frame 1: cheerful springy rebound rising back toward seated idle[0]
        p1 = lerp_pose(p0, idle0, 0.64, eye_mode="normal")
        p1.hy = idle0.hy - 1.5
        p1.by = idle0.by - 1.0
        return (p0, p1)

    raise ValueError(f"Unknown transition action: {action}")


def build_action_poses(action: str) -> list[Pose]:
    if action == "idle":
        return [pose_idle(i) for i in range(8)]
    if action == "walk":
        return [pose_walk(i) for i in range(8)]
    if action == "run":
        return [pose_run(i) for i in range(8)]
    if action == "jump":
        return [pose_jump(i) for i in range(8)]
    if action == "fall":
        return [pose_fall(i) for i in range(8)]
    if action == "love":
        return [pose_love(i) for i in range(8)]
    if action == "struggle":
        return [pose_struggle(i) for i in range(8)]
    return list(poses_transition(action))


# ---------------------------------------------------------------------------
# SVG Layer Rendering + Unified Distance-Transform White Rim Compositing
# ---------------------------------------------------------------------------

def _svg_wrap(elements: list[str]) -> bytes:
    body = "".join(elements)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{RENDER_SIZE}" height="{RENDER_SIZE}" '
        f'viewBox="0 0 {CELL} {CELL}" stroke-linecap="round" stroke-linejoin="round">{body}</svg>'
    ).encode("utf-8")


def _render_svg(elements: list[str]) -> np.ndarray:
    png_bytes = cairosvg.svg2png(
        bytestring=_svg_wrap(elements),
        output_width=RENDER_SIZE,
        output_height=RENDER_SIZE,
    )
    img = Image.open(io.BytesIO(png_bytes)).convert("RGBA")
    return np.asarray(img, dtype=np.float32) / 255.0


def _ear_path(side: int, ear_len: float, tilt_deg: float) -> str:
    """Soft rounded triangular cat ear in head-local coordinates."""
    bx1 = side * 4.0
    by1 = -16.8
    bx2 = side * 18.8
    by2 = -9.5
    mx, my = (bx1 + bx2) * 0.5, (by1 + by2) * 0.5
    dx, dy = rot_pt(side * 4.0, -ear_len, tilt_deg)
    ax, ay = mx + dx, my + dy
    t1x, t1y = lerp(bx1, ax, 0.78), lerp(by1, ay, 0.78)
    t2x, t2y = lerp(bx2, ax, 0.78), lerp(by2, ay, 0.78)
    return (
        f"M {bx1:.2f} {by1:.2f} "
        f"Q {lerp(bx1, ax, 0.45) - side * 1.4:.2f} {lerp(by1, ay, 0.55):.2f} {t1x:.2f} {t1y:.2f} "
        f"Q {ax:.2f} {ay:.2f} {t2x:.2f} {t2y:.2f} "
        f"Q {lerp(bx2, ax, 0.45) + side * 1.8:.2f} {lerp(by2, ay, 0.55):.2f} {bx2:.2f} {by2:.2f} Z"
    )


def _silhouette_elements(p: Pose) -> list[str]:
    els: list[str] = []

    # 1. Curved rounded tail
    t0, t1, t2, t3 = p.tail
    els.append(
        f'<path d="M {t0[0]:.2f} {t0[1]:.2f} C {t1[0]:.2f} {t1[1]:.2f} {t2[0]:.2f} {t2[1]:.2f} {t3[0]:.2f} {t3[1]:.2f}" '
        f'fill="none" stroke="{FUR_HEX}" stroke-width="{p.tail_width:.2f}"/>'
    )

    # 2. Four stubby rounded capsule legs
    for leg in p.legs:
        els.append(
            f'<path d="M {leg.hx:.2f} {leg.hy:.2f} L {leg.fx:.2f} {leg.fy:.2f}" '
            f'fill="none" stroke="{FUR_HEX}" stroke-width="{leg.width:.2f}"/>'
        )

    # 3. Torso (plump bean or seated mochi)
    els.append(
        f'<ellipse cx="{p.bx:.2f}" cy="{p.by:.2f}" rx="{p.brx:.2f}" ry="{p.bry:.2f}" '
        f'fill="{FUR_HEX}" transform="rotate({p.b_angle:.2f} {p.bx:.2f} {p.by:.2f})"/>'
    )

    # Extra plump seated mochi base pad when sitting
    if p.seat_blend > 0.05:
        srx = 22.8 * p.seat_blend + 16.0 * (1.0 - p.seat_blend)
        sry = 11.4 * p.seat_blend + 7.0 * (1.0 - p.seat_blend)
        sy = GROUND_Y - sry + 0.2
        sx = lerp(p.bx, 64.5, p.seat_blend)
        els.append(f'<ellipse cx="{sx:.2f}" cy="{sy:.2f}" rx="{srx:.2f}" ry="{sry:.2f}" fill="{FUR_HEX}"/>')

    # 4. Seamless smooth neck bridge between torso and head
    nx = lerp(p.bx, p.hx, 0.56)
    ny = lerp(p.by, p.hy, 0.54)
    els.append(f'<circle cx="{nx:.2f}" cy="{ny:.2f}" r="{p.neck_r:.2f}" fill="{FUR_HEX}"/>')

    # 5. Round chibi head + soft rounded cat ears
    els.append(f'<g transform="translate({p.hx:.2f} {p.hy:.2f}) rotate({p.h_angle:.2f})">')
    els.append(f'<path d="{_ear_path(-1, p.ear_len, p.ear_tilt_l)}" fill="{FUR_HEX}"/>')
    els.append(f'<path d="{_ear_path(1, p.ear_len, p.ear_tilt_r)}" fill="{FUR_HEX}"/>')
    els.append(f'<ellipse cx="0" cy="0" rx="{p.hrx:.2f}" ry="{p.hry:.2f}" fill="{FUR_HEX}"/>')
    els.append("</g>")

    return els


def _face_elements(p: Pose) -> list[str]:
    els: list[str] = [f'<g transform="translate({p.hx:.2f} {p.hy:.2f}) rotate({p.h_angle:.2f})">']

    # 3/4 facing-right eye positions (chunky, super-cute minimalist eyes readable at 48px!)
    ex_l = -1.8 + p.eye_dx
    ex_r = 12.8 + p.eye_dx
    ey = 2.0 + p.eye_dy

    if p.eye_mode == "love":
        for ex, w in ((ex_l, 5.0), (ex_r, 4.5)):
            els.append(
                f'<path d="M {ex - w:.2f} {ey + 2.4:.2f} Q {ex:.2f} {ey - 5.2:.2f} {ex + w:.2f} {ey + 2.4:.2f}" '
                f'fill="none" stroke="{EYE_HEX}" stroke-width="3.4"/>'
            )
    elif p.eye_mode == "blink_closed":
        for ex, w in ((ex_l, 4.8), (ex_r, 4.3)):
            els.append(
                f'<path d="M {ex - w:.2f} {ey + 0.4:.2f} Q {ex:.2f} {ey + 3.4:.2f} {ex + w:.2f} {ey + 0.4:.2f}" '
                f'fill="none" stroke="{EYE_HEX}" stroke-width="3.2"/>'
            )
    elif p.eye_mode == "blink_half":
        for ex, rx in ((ex_l, 5.1), (ex_r, 4.6)):
            els.append(f'<ellipse cx="{ex:.2f}" cy="{ey + 1.0:.2f}" rx="{rx:.2f}" ry="2.7" fill="{EYE_HEX}"/>')
    elif p.eye_mode == "squish":
        for ex, rx in ((ex_l, 5.3), (ex_r, 4.8)):
            els.append(f'<ellipse cx="{ex:.2f}" cy="{ey + 0.6:.2f}" rx="{rx:.2f}" ry="3.9" fill="{EYE_HEX}"/>')
    elif p.eye_mode == "run":
        for ex, rx in ((ex_l, 5.2), (ex_r, 4.7)):
            els.append(
                f'<ellipse cx="{ex:.2f}" cy="{ey:.2f}" rx="{rx:.2f}" ry="5.6" fill="{EYE_HEX}" '
                f'transform="rotate(-7 {ex:.2f} {ey:.2f})"/>'
            )
    elif p.eye_mode == "wide":
        for ex, rx in ((ex_l, 5.5), (ex_r, 5.0)):
            els.append(f'<ellipse cx="{ex:.2f}" cy="{ey:.2f}" rx="{rx:.2f}" ry="6.4" fill="{EYE_HEX}"/>')
    elif p.eye_mode == "struggle":
        for ex, rx in ((ex_l, 5.7), (ex_r, 5.2)):
            els.append(f'<ellipse cx="{ex:.2f}" cy="{ey:.2f}" rx="{rx:.2f}" ry="6.2" fill="{EYE_HEX}"/>')
    else:
        for ex, rx in ((ex_l, 5.1), (ex_r, 4.6)):
            els.append(
                f'<ellipse cx="{ex:.2f}" cy="{ey:.2f}" rx="{rx:.2f}" ry="{6.0 * p.eye_scale_y:.2f}" fill="{EYE_HEX}"/>'
            )

    if p.blush > 0.01:
        els.append(f'<ellipse cx="{ex_l - 4.8:.2f}" cy="{ey + 6.6:.2f}" rx="3.8" ry="2.2" fill="{BLUSH_HEX}" opacity="{p.blush:.2f}"/>')
        els.append(f'<ellipse cx="{ex_r + 4.0:.2f}" cy="{ey + 6.6:.2f}" rx="3.2" ry="2.0" fill="{BLUSH_HEX}" opacity="{p.blush:.2f}"/>')

    els.append("</g>")
    return els


def _heart_elements(heart_t: float) -> list[str]:
    x = 100.0 + 4.5 * sin(2.0 * pi * heart_t)
    y = 43.0 - 20.0 * heart_t
    scale = 0.68 * (sin(pi * heart_t) ** 0.55)
    alpha = min(1.0, sin(pi * heart_t) * 1.65)
    if scale < 0.05 or alpha < 0.05:
        return []
    d = "M 0 5.5 C -11 -2.5 -6 -11 0 -5 C 6 -11 11 -2.5 0 5.5 Z"
    return [
        f'<g transform="translate({x:.2f} {y:.2f}) scale({scale:.3f})" opacity="{alpha:.3f}">'
        f'<path d="{d}" fill="{HEART_HEX}" stroke="#f5f6fa" stroke-width="3.2"/>'
        f'<path d="{d}" fill="{HEART_HEX}"/>'
        "</g>"
    ]


def alpha_over(dst: np.ndarray, src: np.ndarray) -> np.ndarray:
    """Porter-Duff src-over-dst in straight float32 RGBA [0..1]."""
    sa = src[..., 3:4]
    da = dst[..., 3:4]
    out_a = sa + da * (1.0 - sa)
    safe_a = np.where(out_a > 1e-6, out_a, 1.0)
    out_rgb = (src[..., :3] * sa + dst[..., :3] * da * (1.0 - sa)) / safe_a
    out = np.zeros_like(dst)
    out[..., :3] = np.where(out_a > 1e-6, out_rgb, 0.0)
    out[..., 3:4] = out_a
    return out


def render_pose(p: Pose) -> Image.Image:
    sil = _render_svg(_silhouette_elements(p))
    sil_a = sil[..., 3]

    rim_radius = RIM_WIDTH_PX * SUPERSAMPLE
    dist = distance_transform_edt(sil_a < 0.5)
    rim_a = np.clip((rim_radius + 1.2 - dist) / 2.2, 0.0, 1.0).astype(np.float32)

    rim_layer = np.zeros_like(sil)
    rim_layer[..., 0] = RIM_RGB[0] / 255.0
    rim_layer[..., 1] = RIM_RGB[1] / 255.0
    rim_layer[..., 2] = RIM_RGB[2] / 255.0
    rim_layer[..., 3] = rim_a

    comp = alpha_over(rim_layer, sil)
    face = _render_svg(_face_elements(p))
    comp = alpha_over(comp, face)

    if p.heart_t is not None:
        h_els = _heart_elements(p.heart_t)
        if h_els:
            heart = _render_svg(h_els)
            comp = alpha_over(comp, heart)

    arr_u8 = np.clip(np.round(comp * 255.0), 0, 255).astype(np.uint8)
    hi = Image.fromarray(arr_u8, mode="RGBA")
    return hi.resize((CELL, CELL), Image.Resampling.LANCZOS)


# ---------------------------------------------------------------------------
# Metrics, Contact Sheets & Manifest Export
# ---------------------------------------------------------------------------

def frame_metrics(img: Image.Image) -> dict[str, float]:
    arr = np.asarray(img)
    alpha = arr[..., 3]
    mask = alpha >= 16
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return {"area": 0.0, "sqrt_area": 0.0, "min_x": 0.0, "max_x": 0.0, "min_y": 0.0, "max_y": 0.0, "com_x": 0.0}
    area = float(mask.sum())
    return {
        "area": area,
        "sqrt_area": math.sqrt(area),
        "min_x": float(xs.min()),
        "max_x": float(xs.max()),
        "min_y": float(ys.min()),
        "max_y": float(ys.max()),
        "com_x": float(xs.mean()),
    }


def save_contact_sheet(strips: dict[str, list[Image.Image]], bg: tuple[int, int, int], text_rgb: tuple[int, int, int], out_path: Path) -> None:
    label_w = 128
    pad = 10
    cols = 8
    rows = len(ALL_ACTIONS)
    width = label_w + cols * (CELL + pad) + pad
    height = rows * (CELL + pad) + pad
    canvas = Image.new("RGB", (width, height), bg)
    draw = ImageDraw.Draw(canvas)
    font = ImageFont.load_default()
    line_rgb = (60, 68, 86) if bg[0] < 128 else (210, 214, 222)

    for row, action in enumerate(ALL_ACTIONS):
        y0 = pad + row * (CELL + pad)
        draw.text((12, y0 + 54), f"{action}\n({len(strips[action])}f)", fill=text_rgb, font=font)
        floor_y = y0 + int(round(GROUND_Y))
        draw.line([(label_w, floor_y), (width - pad, floor_y)], fill=line_rgb, width=1)
        for col, frame in enumerate(strips[action]):
            x0 = label_w + col * (CELL + pad)
            canvas.paste(frame, (x0, y0), frame)

    canvas.save(out_path, optimize=True)


def main() -> None:
    STRIPS_DIR.mkdir(parents=True, exist_ok=True)
    PREVIEWS_DIR.mkdir(parents=True, exist_ok=True)

    strips: dict[str, list[Image.Image]] = {}
    report: dict[str, dict[str, float | int]] = {}

    for action in ALL_ACTIONS:
        poses = build_action_poses(action)
        frames = [render_pose(p) for p in poses]
        strips[action] = frames

        strip = Image.new("RGBA", (CELL * len(frames), CELL), (0, 0, 0, 0))
        for idx, frame in enumerate(frames):
            strip.paste(frame, (idx * CELL, 0))
        strip.save(STRIPS_DIR / f"{action}.png", optimize=True)

        ms = [frame_metrics(f) for f in frames]
        diff = 0.0
        if len(frames) == 2:
            a0 = np.asarray(frames[0], dtype=np.float32)
            a1 = np.asarray(frames[1], dtype=np.float32)
            diff = float(np.mean(np.abs(a0 - a1)))
        report[action] = {
            "frames": len(frames),
            "avg_sqrt_area": round(sum(m["sqrt_area"] for m in ms) / len(ms), 2),
            "min_x": int(min(m["min_x"] for m in ms)),
            "max_x": int(max(m["max_x"] for m in ms)),
            "min_y": int(min(m["min_y"] for m in ms)),
            "max_y": int(max(m["max_y"] for m in ms)),
            "avg_com_x": round(sum(m["com_x"] for m in ms) / len(ms), 1),
            "transition_diff": round(diff, 2),
        }

    idle_vol = float(report["idle"]["avg_sqrt_area"])
    print(f"{'action':12s} {'f':>2s} {'sqrtA':>6s} {'vol%':>6s} {'bbox':>17s} {'comX':>5s} {'diff':>6s}")
    for action in ALL_ACTIONS:
        r = report[action]
        vol_pct = (float(r["avg_sqrt_area"]) / idle_vol - 1.0) * 100.0
        r["vol_delta_pct"] = round(vol_pct, 2)
        bbox = f"({r['min_x']:2d},{r['min_y']:2d})-({r['max_x']:3d},{r['max_y']:3d})"
        print(
            f"{action:12s} {r['frames']:2d} {r['avg_sqrt_area']:6.2f} {vol_pct:+5.1f}% "
            f"{bbox:>17s} {r['avg_com_x']:5.1f} {r['transition_diff']:6.2f}"
        )

    save_contact_sheet(strips, (16, 18, 26), (226, 232, 240), PREVIEWS_DIR / "contact-dark.png")
    save_contact_sheet(strips, (246, 247, 250), (30, 41, 59), PREVIEWS_DIR / "contact-light.png")

    skin_manifest = {
        "id": "simple-black-cat",
        "name": "심플 검은고양이",
        "order": 12,
        "motion": {
            "durations": {
                "idle": 1200,
                "walk": 680,
                "run": 360,
                "jump": 560,
                "fall": 560,
                "love": 840,
                "struggle": 600,
                "idle-walk": 220,
                "walk-idle": 220,
                "idle-run": 200,
                "run-idle": 240,
                "walk-run": 180,
                "run-walk": 200,
                "takeoff": 220,
                "apex": 180,
                "landing": 220,
            },
            "enabled": {action: True for action in ALL_ACTIONS},
            "movementSpeed": 1,
            "stride": {
                "walk": 46,
                "run": 88,
            },
        },
        "sprites": {
            action: {
                "file": f"strips/{action}.png",
                "frames": 8 if action in BASIC_ACTIONS else 2,
            }
            for action in ALL_ACTIONS
        },
    }
    (ROOT / "skin.json").write_text(json.dumps(skin_manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (ROOT / "quality-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
