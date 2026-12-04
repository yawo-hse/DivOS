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
          pos=(0, P["head_y"] + 0.12 * s, 0.13 * s))
    b.add(cone(0.04 * s, 0.18 * s, (0.78, 0.20, 0.18), name="plume"),
          pos=(0, P["head_y"] + 0.28 * s, 0), rot=(0.15, 0, 0))
    for sx in (-0.24 * s, 0.24 * s):
        b.add(sph(0.08 * s, helm, subdivisions=3, metallic=0.85, name="pauldron"),
              pos=(sx, P["shoulder_y"], 0))
    b.add(box((0.32 * s, 0.72 * s, 0.04 * s), (0.90, 0.88, 0.82), name="tabard"),
          pos=(0, P["torso_y"] - 0.08 * s, P["chest_z"] + 0.03 * s))
    b.add(box((0.05 * s, 0.22 * s, 0.005 * s), (0.70, 0.12, 0.12), name="tabard_cross_v"),
          pos=(0, P["torso_y"] - 0.08 * s, P["chest_z"] + 0.06 * s))
    b.add(box((0.16 * s, 0.05 * s, 0.005 * s), (0.70, 0.12, 0.12), name="tabard_cross_h"),
          pos=(0, P["torso_y"] + 0.04 * s, P["chest_z"] + 0.06 * s))
    b.add(cyl(0.17 * s, 0.05 * s, (0.30, 0.22, 0.14), name="belt"),
          pos=(0, P["hip_y"] + 0.01 * s, 0))
    for sx in (-0.10 * s, 0.10 * s):
        b.add(cyl(0.075 * s, 0.36 * s, helm, metallic=0.85, name="greave"),
              pos=(sx, P["foot_y"] + 0.22 * s, 0))
        b.add(box((0.12 * s, 0.06 * s, 0.22 * s), helm, metallic=0.85, name="sabaton"),
              pos=(sx, P["foot_y"] + 0.03 * s, 0.04 * s))
    blade_h = 0.70 * s
    b.add(box((0.025 * s, blade_h, 0.07 * s), (0.82, 0.83, 0.86), metallic=0.95, roughness=0.15,
              name="sword_blade"),
          pos=(P["hand_r"][0], P["hand_r"][1] - blade_h / 2 - 0.04 * s, P["hand_r"][2]))
    b.add(box((0.16 * s, 0.03 * s, 0.025 * s), (0.20, 0.15, 0.06), metallic=0.6, name="sword_guard"),
          pos=(P["hand_r"][0], P["hand_r"][1] - 0.02 * s, P["hand_r"][2]))
    b.add(cyl(0.022 * s, 0.10 * s, (0.30, 0.18, 0.10), name="sword_grip"),
          pos=(P["hand_r"][0], P["hand_r"][1] + 0.05 * s, P["hand_r"][2]))
    b.add(sph(0.035 * s, (0.20, 0.15, 0.06), metallic=0.6, name="sword_pommel"),
          pos=(P["hand_r"][0], P["hand_r"][1] + 0.11 * s, P["hand_r"][2]))
    shield = (0.45, 0.55, 0.30)
    b.add(cone(0.20 * s, 0.50 * s, shield, sections=4, name="kite_shield"),
          pos=(P["hand_l"][0] - 0.08 * s, P["hand_l"][1] - 0.10 * s, 0.04 * s), rot=(0, 0, np.pi))
    b.add(box((0.03 * s, 0.30 * s, 0.005 * s), (0.78, 0.16, 0.16), name="shield_cross"),
          pos=(P["hand_l"][0] - 0.08 * s, P["hand_l"][1] - 0.10 * s, 0.15 * s))
    return b


def build_skeleton_pirate():
    b = Builder()
    bone = (0.92, 0.88, 0.74)
    P = humanoid(b, skin=bone, height=1.72, torso_color=(0.18, 0.12, 0.10),
                 leg_color=(0.20, 0.14, 0.10), arm_color=bone, skin_rough=0.6)
    s = P["s"]
    b.add(sph(0.13 * s, bone, subdivisions=3, name="skull"),
          pos=(0, P["head_y"] + 0.05 * s, 0))
    for sx in (-0.05 * s, 0.05 * s):
        b.add(sph(0.035 * s, (0.05, 0.05, 0.05), name="eye_socket"),
              pos=(sx, P["head_y"] + 0.07 * s, 0.10 * s))
    b.add(box((0.10 * s, 0.06 * s, 0.005 * s), (0.08, 0.08, 0.08), name="eyepatch"),
          pos=(0.05 * s, DUMMY