#!/usr/bin/env python3
"""DivOS — сборщики персонажей, часть 1 (slug, гоблины, орк).
Импортирует примитивы и гуманоидный каркас из charlib."""
import numpy as np
from charlib import (Builder, humanoid, add_boots, box, cyl, sph, cone, torus)


def build_slug():
    b = Builder()
    skin = (0.45, 0.75, 0.55)
    P = humanoid(b, skin=skin, height=1.55, torso_color=skin,
                 leg_color=(0.38, 0.65, 0.48), arm_color=skin, skin_rough=0.55)
    s = P["s"]
    b.add(sph(0.17 * s, skin, subdivisions=3, roughness=0.5, name="slug_head"),
          pos=(0, P["head_y"] + 0.10 * s, 0))
    for sx in (-0.08 * s, 0.08 * s):
        b.add(cyl(0.018 * s, 0.12 * s, skin, roughness=0.5, name="eyestalk"),
              pos=(sx, P["head_y"] + 0.26 * s, 0))
        b.add(sph(0.035 * s, (0.98, 0.95, 0.85), name="eyebulb"),
              pos=(sx, P["head_y"] + 0.33 * s, 0))
        b.add(sph(0.014 * s, (0.05, 0.05, 0.05), name="pupil"),
              pos=(sx, P["head_y"] + 0.33 * s, 0.03 * s))
    shell = (0.78, 0.62, 0.32)
    b.add(sph(0.22 * s, shell, subdivisions=3, roughness=0.45, name="shell_hump"),
          pos=(0, P["torso_y"] + 0.10 * s, P["back_z"] - 0.10 * s))
    b.add(torus(0.18 * s, 0.015 * s, (0.55, 0.42, 0.20), sides=20, roughness=0.45,
                name="shell_ridge"),
          pos=(0, P["torso_y"] + 0.10 * s, P["back_z"] - 0.10 * s), rot=(np.pi / 2, 0, 0))
    for dy in (0.0, 0.08 * s):
        b.add(sph(0.04 * s, (0.55, 0.85, 0.60), roughness=0.2, name="drip"),
              pos=(0.16 * s, P["shoulder_y"] - dy, 0.02 * s))
    blade_h = 0.26 * s
    b.add(box((0.018 * s, blade_h, 0.06 * s), (0.60, 0.62, 0.58), metallic=0.85,
              roughness=0.35, name="dagger_blade"),
          pos=(P["hand_r"][0], P["hand_r"][1] - blade_h / 2 - 0.04 * s, P["hand_r"][2]))
    b.add(box((0.05 * s, 0.05 * s, 0.03 * s), (0.30, 0.18, 0.10), name="dagger_grip"),
          pos=(P["hand_r"][0], P["hand_r"][1] - 0.01 * s, P["hand_r"][2]))
    for sx in (-0.10 * s, 0.10 * s):
        b.add(cone(0.07 * s, 0.05 * s, (0.38, 0.65, 0.48), roughness=0.5, name="foot_blob"),
              pos=(sx, P["foot_y"] + 0.02 * s, 0.04 * s))
    return b


def build_goblin_shaman():
    b = Builder()
    skin = (0.55, 0.78, 0.35)
    P = humanoid(b, skin=skin, height=1.30, torso_color=(0.36, 0.28, 0.18),
                 leg_color=(0.30, 0.22, 0.14), arm_color=skin, skin_rough=0.75)
    s = P["s"]
    b.add(sph(0.12 * s, skin, subdivisions=3, name="gob_head"),
          pos=(0, P["head_y"] + 0.04 * s, 0))
    for sx, d in ((-1, -0.2), (1, 0.2)):
        b.add(cone(0.05 * s, 0.14 * s, skin, name="ear"),
              pos=(sx * 0.13 * s, P["head_y"] + 0.06 * s, 0), rot=(0, 0, d))
    skull = (0.92, 0.88, 0.78)
    b.add(sph(0.07 * s, skull, subdivisions=3, name="skull_cap"),
          pos=(0, P["head_y"] + 0.18 * s, 0))
    for sx in (-0.03 * s, 0.03 * s):
        b.add(sph(0.022 * s, (0.05, 0.05, 0.05), name="skull_eye"),
              pos=(sx, P["head_y"] + 0.19 * s, 0.055 * s))
    for sx in (-0.06 * s, 0.06 * s):
        b.add(cone(0.012 * s, 0.06 * s, (0.85, 0.80, 0.70), name="horn"),
              pos=(sx, P["head_y"] + 0.16 * s, 0.07 * s), rot=(np.pi, 0, 0))
    b.add(cyl(0.18 * s, 0.16 * s, (0.40, 0.32, 0.20), name="loincloth"),
          pos=(0, P["hip_y"] - 0.05 * s, 0))
    for i in range(6):
        a = (i / 6) * np.pi
        b.add(sph(0.018 * s, (0.20, 0.16, 0.12), name="bead"),
              pos=(np.cos(a) * 0.14 * s, P["torso_y"] + P["torso_h"] / 2 - 0.02 * s,
                   np.sin(a) * 0.11 * s))
    for sx in (-0.10 * s, 0.10 * s):
        b.add(box((0.10 * s, 0.04 * s, 0.16 * s), skin, name="gob_foot"),
              pos=(sx, P["foot_y"] + 0.02 * s, 0.02 * s))
        for tz, _c in ((0.09 * s, 0), (0.13 * s, 1)):
            b.add(cone(0.012 * s, 0.03 * s, (0.20, 0.18, 0.10), name="claw"),
                  pos=(sx, P["foot_y"] + 0.02 * s, tz), rot=(np.pi, 0, 0))
    staff_h = 1.05 * s
    b.add(cyl(0.022 * s, staff_h, (0.32, 0.22, 0.12), name="staff_wood"),
          pos=(P["hand_r"][0] + 0.03 * s, P["hand_r"][1] + staff_h / 2 - 0.10 * s, 0.04 * s))
    b.add(sph(0.06 * s, skull, subdivisions=3, name="staff_skull"),
          pos=(P["hand_r"][0] + 0.03 * s, P["hand_r"][1] + staff_h - 0.10 * s, 0.04 * s))
    b.add(sph(0.028 * s, (0.30, 0.95, 0.55), name="orb"),
          pos=(P["hand_r"][0] + 0.03 * s, P["hand_r"][1] + staff_h - 0.10 * s, 0.08 * s))
    return b


def build_goblin_archer():
    b = Builder()
    skin = (0.60, 0.80, 0.40)
    P = humanoid(b, skin=skin, height=1.32, torso_color=(0.32, 0.26, 0.16),
                 leg_color=(0.28, 0.20, 0.12), arm_color=skin, skin_rough=0.75)
    s = P["s"]
    b.add(sph(0.11 * s, skin, subdivisions=3, name="gob_head"),
          pos=(0, P["head_y"] + 0.03 * s, 0))
    for sx, d in ((-1, -0.25), (1, 0.25)):
        b.add(cone(0.045 * s, 0.13 * s, skin, name="ear"),
              pos=(sx * 0.12 * s, P["head_y"] + 0.05 * s, 0), rot=(0, 0, d))
    hood = (0.28, 0.40, 0.18)
    b.add(sph(0.14 * s, hood, subdivisions=3, name="hood_back"),
          pos=(0, P["head_y"] + 0.05 * s, -0.04 * s))
    b.add(cone(0.13 * s, 0.18 * s, hood, name="hood_top"),
          pos=(0, P["head_y"] + 0.16 * s, -0.02 * s))
    quiv = (0.36, 0.24, 0.14)
    b.add(cyl(0.05 * s, 0.28 * s, quiv, name="quiver"),
          pos=(-0.12 * s, P["shoulder_y"] - 0.06 * s, P["back_z"] - 0.06 * s), rot=(0.2, 0.1, 0))
    for i in range(4):
        b.add(cyl(0.005 * s, 0.34 * s, (0.55, 0.42, 0.22), name="arrow_shaft"),
              pos=(-0.12 * s, P["shoulder_y"] + 0.08 * s - i * 0.01 * s, P["back_z"] - 0.06 * s),
              rot=(0.2, 0.1, 0))
        b.add(cone(0.012 * s, 0.03 * s, (0.70, 0.70, 0.72), metallic=0.8, name="arrow_head"),
              pos=(-0.12 * s, P["shoulder_y"] + 0.25 * s - i * 0.01 * s, P["back_z"] - 0.06 * s),
              rot=(0.2, 0.1, 0))
    b.add(cyl(0.165 * s, 0.04 * s, (0.22, 0.16, 0.10), name="belt"),
          pos=(0, P["hip_y"] + 0.02 * s, 0))
    b.add(box((0.04 * s, 0.04 * s, 0.02 * s), (0.65, 0.55, 0.20), metallic=0.7, name="buckle"),
          pos=(0, P["hip_y"] + 0.02 * s, 0.17 * s))
    add_boots(b, P, color=(0.24, 0.16, 0.10))
    bow = (0.55, 0.40, 0.20)
    b.add(torus(0.20 * s, 0.012 * s, bow, sides=18, name="bow_limbs"),
          pos=(P["hand_l"][0], P["hand_l"][1] + 0.05 * s, 0.05 * s), rot=(0, np.pi / 2, 0))
    b.add(cyl(0.003 * s, 0.40 * s, (0.95, 0.95, 0.92), name="bowstring"),
          pos=(P["hand_l"][0], P["hand_l"][1] + 0.05 * s, 0.05 * s))
    return b


def build_orc_warrior():
    b = Builder()
    skin = (0.62, 0.70, 0.55)
    P = humanoid(b, skin=skin, height=1.92, torso_color=(0.42, 0.46, 0.40),
                 leg_color=(0.30, 0.28, 0.22), arm_color=skin, skin_rough=0.7)
    s = P["s"]
    b.add(sph(0.14 * s, skin, subdivisions=3, name="orc_head"),
          pos=(0, P["head_y"] + 0.05 * s, 0))
    for sx in (-0.05 * s, 0.05 * s):
        b.add(cone(0.015 * s, 0.06 * s, (0.92, 0.90, 0.82), name="tusk"),
              pos=(sx, P["head_y"] - 0.06 * s, 0.10 * s), rot=(0, 0, np.pi))
    helm = (0.38, 0.38, 0.42)
    b.add(sph(0.16 * s, helm, subdivisions=3, metallic=0.85, roughness=0.35, name="helm_dome"),
          pos=(0, P["head_y"] + 0.06 * s, 0))
    b.add(box((0.34 * s, 0.04 * s, 0.30 * s), helm, metallic=0.85, name="helm_rim"),
          pos=(0, P["head_y"] - 0.05 * s, 0))
    for sx in (-0.10 * s, 0.10 * s):
        b.add(cone(0.035 * s, 0.16 * s, (0.20, 0.20, 0.24), metallic=0.85, name="helm_horn"),
              pos=(sx, P["head_y"] + 0.18 * s, 0), rot=(0, 0, -sx * 4))
    for sx in (-0.24 * s, 0.24 * s):
        b.add(sph(0.09 * s, helm, subdivisions=3, metallic=0.8, name="pauldron"),
              pos=(sx, P["shoulder_y"], 0))
    b.add(box((0.22 * s, 0.30 * s, 0.06 * s), (0.45, 0.45, 0.48), metallic=0.8, name="chestplate"),
          pos=(0, P["torso_y"] + 0.02 * s, P["chest_z"] + 0.02 * s))
    b.add(cyl(0.20 * s, 0.05 * s, (0.25, 0.18, 0.12), name="belt"),
          pos=(0, P["hip_y"] + 0.01 * s, 0))
    b.add(box((0.06 * s, 0.05 * s, 0.025 * s), (0.60, 0.50, 0.20), metallic=0.7, name="buckle"),
          pos=(0, P["hip_y"] + 0.01 * s, 0.20 * s))
    for i in range(5):
        a = (i / 5) * np.pi - np.pi / 2
        b.add(box((0.04 * s, 0.18 * s, 0.015 * s), (0.35, 0.35, 0.38), metallic=0.7, name="tasset"),
              pos=(np.cos(a) * 0.16 * s, P["hip_y"] - 0.08 * s, np.sin(a) * 0.12 * s), rot=(0, -a, 0))
    add_boots(b, P, color=(0.20, 0.16, 0.12), metallic=0.4, roughness=0.5, tall=0.06 * P["s"])
    axe_h = 1.10 * s
    b.add(cyl(0.028 * s, axe_h, (0.38, 0.26, 0.16), name="axe_handle"),
          pos=(P["hand_r"][0] + 0.02 * s, P["hand_r"][1] + axe_h / 2 - 0.05 * s, 0.04 * s))
    blade_top_y = P["hand_r"][1] + axe_h - 0.10 * s
    b.add(box((0.04 * s, 0.22 * s, 0.18 * s), (0.70, 0.72, 0.74), metallic=0.9, roughness=0.25,
              name="axe_blade"),
          pos=(P["hand_r"][0] + 0.14 * s, blade_top_y, 0.04 * s))
    b.add(box((0.04 * s, 0.22 * s, 0.18 * s), (0.70, 0.72, 0.74), metallic=0.9, roughness=0.25,
              name="axe_blade2"),
          pos=(P["hand_r"][0] - 0.10 * s, blade_top_y, 0.04 * s))
    return b


BUILDERS_A = {
    "slug": ("Слизень", 1.55, build_slug),
    "goblin-shaman": ("Гоблин-шаман", 1.30, build_goblin_shaman),
    "goblin-archer": ("Гоблин-лучник", 1.32, build_goblin_archer),
    "orc-warrior": ("Орк-воин", 1.92, build_orc_warrior),
}
