#!/usr/bin/env python3
"""DivOS — общая библиотека для генератора персонажей.
Примитивы (box/cyl/sph/cone/tor), PBR-материал, гуманоидный каркас,
ботинки. Используется tools/build_characters.py и tools/char_builders_*.py."""
import numpy as np
import trimesh
from trimesh.visual.material import PBRMaterial
from trimesh.visual.texture import TextureVisuals
from trimesh.transformations import translation_matrix, rotation_matrix


def mat(color, metallic=0.0, roughness=0.85, name="mat"):
    r, g, b = (float(c) for c in color)
    return TextureVisuals(
        material=PBRMaterial(
            name=name,
            baseColorFactor=[r, g, b, 1.0],
            metallicFactor=metallic,
            roughnessFactor=roughness,
            doubleSided=False,
        )
    )


def _vis(g, color, metallic, roughness, name):
    g.visual = mat(color, metallic, roughness, name)
    return g


def box(extents, color, metallic=0.0, roughness=0.85, name="box"):
    return _vis(trimesh.creation.box(extents=list(extents)), color, metallic, roughness, name)


def cyl(radius, height, color, sections=14, metallic=0.0, roughness=0.85, name="cyl"):
    g = trimesh.creation.cylinder(radius=radius, height=height, sections=sections)
    # Выравниваем ось цилиндра с Z на Y (перпендикулярно земле)
    g.apply_transform(rotation_matrix(-np.pi / 2, [1, 0, 0]))
    return _vis(g, color, metallic, roughness, name)


def sph(radius, color, subdivisions=2, metallic=0.0, roughness=0.85, name="sph"):
    return _vis(trimesh.creation.icosphere(radius=radius, subdivisions=subdivisions),
                color, metallic, roughness, name)


def cone(radius, height, color, sections=14, metallic=0.0, roughness=0.85, name="cone"):
    g = trimesh.creation.cone(radius=radius, height=height, sections=sections)
    # Выравниваем остриё конуса с +Z на +Y
    g.apply_transform(rotation_matrix(-np.pi / 2, [1, 0, 0]))
    return _vis(g, color, metallic, roughness, name)


def torus(major, tube, color, sides=16, metallic=0.0, roughness=0.85, name="torus"):
    g = trimesh.creation.torus(major_radius=major, minor_radius=tube,
                               major_sections=sides, minor_sections=sides)
    # Выравниваем плоскость тора с XY на XZ (ось симметрии вдоль Y)
    g.apply_transform(rotation_matrix(-np.pi / 2, [1, 0, 0]))
    return _vis(g, color, metallic, roughness, name)


def tf(pos=(0, 0, 0), rot=(0, 0, 0)):
    m = translation_matrix(list(pos))
    rx, ry, rz = rot
    if rx:
        m = m @ rotation_matrix(rx, [1, 0, 0])
    if ry:
        m = m @ rotation_matrix(ry, [0, 1, 0])
    if rz:
        m = m @ rotation_matrix(rz, [0, 0, 1])
    return m


class Builder:
    def __init__(self):
        self.scene = trimesh.Scene()
        self.n = 0

    def add(self, geom, pos=(0, 0, 0), rot=(0, 0, 0), name=None):
        self.n += 1
        node = name or f"node_{self.n}"
        self.scene.add_geometry(geom, node_name=node, transform=tf(pos, rot))
        return self

    def export(self, path):
        b = self.scene.export(file_type="glb")
        with open(path, "wb") as f:
            f.write(b)
        return b


def humanoid(b, skin=(0.95, 0.78, 0.66), height=1.7, skin_rough=0.7,
             torso_color=None, leg_color=None, arm_color=None):
    s = height / 1.7
    foot_y = 0.04 * s
    shin_h = 0.42 * s
    thigh_h = 0.42 * s
    torso_h = 0.55 * s
    neck_y = foot_y + shin_h + thigh_h + torso_h
    leg_c = leg_color or skin
    hip_y = foot_y + shin_h + thigh_h
    knee_y = foot_y + shin_h
    for sx in (-0.10 * s, 0.10 * s):
        b.add(cyl(0.075 * s, thigh_h, leg_c, roughness=skin_rough, name="thigh"),
              pos=(sx, knee_y + thigh_h / 2, 0))
        b.add(cyl(0.06 * s, shin_h, leg_c, roughness=skin_rough, name="shin"),
              pos=(sx, foot_y + shin_h / 2, 0))
    tcol = torso_color or skin
    torso_y = hip_y + torso_h / 2
    b.add(box((0.30 * s, torso_h, 0.20 * s), tcol, roughness=skin_rough, name="torso"),
          pos=(0, torso_y, 0))
    arm_c = arm_color or skin
    sh_y = hip_y + torso_h - 0.04 * s
    upper_h = 0.30 * s
    fore_h = 0.28 * s
    for sx, side in ((-0.20 * s, "L"), (0.20 * s, "R")):
        b.add(cyl(0.055 * s, upper_h, arm_c, roughness=skin_rough, name=f"upperarm{side}"),
              pos=(sx, sh_y - upper_h / 2, 0))
        elbow_y = sh_y - upper_h
        b.add(cyl(0.05 * s, fore_h, arm_c, roughness=skin_rough, name=f"forearm{side}"),
              pos=(sx, elbow_y - fore_h / 2, 0))
        wrist_y = elbow_y - fore_h
        b.add(box((0.07 * s, 0.10 * s, 0.045 * s), (0.95, 0.80, 0.70), name=f"hand{side}"),
              pos=(sx, wrist_y - 0.05 * s, 0.01 * s))
    b.add(cyl(0.05 * s, 0.06 * s, skin, roughness=skin_rough, name="neck"),
          pos=(0, neck_y + 0.03 * s, 0))
    return {
        "s": s, "height": height, "foot_y": foot_y, "knee_y": knee_y, "hip_y": hip_y,
        "torso_y": torso_y, "torso_h": torso_h, "sh_y": sh_y, "neck_y": neck_y,
        "head_y": neck_y + 0.07 * s,
        "hand_r": (0.20 * s, sh_y - upper_h - fore_h - 0.05 * s, 0.01 * s),
        "hand_l": (-0.20 * s, sh_y - upper_h - fore_h - 0.05 * s, 0.01 * s),
        "upper_h": upper_h, "fore_h": fore_h,
        "chest_z": 0.10 * s, "back_z": -0.10 * s, "shoulder_y": sh_y,
    }


def add_boots(b, P, color=(0.20, 0.14, 0.10), metallic=0.0, roughness=0.6, tall=0.0):
    s = P["s"]
    for sx in (-0.10 * s, 0.10 * s):
        b.add(box((0.11 * s, 0.06 * s, 0.20 * s), color, metallic=metallic,
                  roughness=roughness, name="boot_sole"),
              pos=(sx, P["foot_y"] + 0.03 * s, 0.03 * s))
        boot_h = 0.16 * s + tall
        b.add(cyl(0.072 * s, boot_h, color, metallic=metallic,
                  roughness=roughness, name="boot_shaft"),
              pos=(sx, P["foot_y"] + 0.06 * s + boot_h / 2 + 0.10 * s, 0))
