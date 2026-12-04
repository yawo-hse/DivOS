#!/usr/bin/env python3
"""DivOS — сборщики персонажей, часть 2 (крестоносец, скелет-пират, эльф).
Импортирует примитивы и гуманоидный каркас из charlib."""
import numpy as np
from charlib import (Builder, humanoid, add_boots, box, cyl, sph, cone, torus)


def build_crusader():
    b = Builder()
    P = humanoid(b, skin=(0.95, 0.80, 0.70), height=1.78, torso_color=(0.55, 0.50, 0.42),
                 leg_color=(0.50, 0.45, 0.38), arm_color=(0.55, 0.50, 0.42), skin_rough=0.6)
    s = P["s"]
    helm = (0.62, 0.62, 0.66)
    b.add(box((0.26 * s, 0.30 * s, 0.26 * s), helm, metallic=0.85, roughness=0.3, name="great_helm"),
          pos=(0, P["head_y"] + 0.10 * s, 0))
    b.add(box((0.04 * s, 0.14 * s, 0.005 * s), (0.75, 0.15, 0.15), name="helm_cross_v"),
          pos=(0, P["head_y"] + 0.10 * s, 0.13 * s))
    b.add(box((0.10 * s, 0.04 * s, 0.005 * s), (0.75, 0.15, 0.15), name="helm_cross_h"),
          pos=(0, DUMMY_PLACEHOLDER_NEEDS_FIX)