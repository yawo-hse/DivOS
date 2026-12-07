#!/usr/bin/env python3
"""DivOS — точка входа генератора GLB-моделей новых персонажей.

Создаёт 7 низкополигональных гуманоидов (и слизня) с головными уборами,
одеждой, аксессуарами, оружием в руках, щитами и обувью. Каждая модель
экспортируется как валидный glTF 2.0 GLB и проверяется повторной загрузкой.

Вызывается GitHub Action (.github/workflows/generate-characters.yml) для
материализации assets/characters/custom/<id>.glb. MCP-плагин GitHub не
умеет заливать бинарные файлы напрямую (UTF-8 кодировка ломает байты
0x80-0xFF), поэтому GLB генерируются в CI из этого текстового генератора.

Персонажи:
  slug            — Слизень-гуманоид (глазные стебельки, раковина, кинжал)
  goblin-shaman   — Гоблин-шаман (костяной головной убор, жезл с черепом)
  goblin-archer   — Гоблин-лучник (капюшон, колчан, лук, ботинки)
  orc-warrior     — Орк-воин (рогатый шлем, нагрудник, двуручный топор)
  crusader        — Крестоносец (great helm, сюрко, меч, каплевидный щит)
  skeleton-pirate — Скелет-пират (треуголка, повязка, палаш, баклер)
  wood-elf        — Лесной эльф (худи, плащ, колчан, эльфийский лук)

Использование:
  python3 tools/build_characters.py
  DIVOS_CHAR_OUT=/tmp/glbs python3 tools/build_characters.py
"""
import os
import struct
import sys

import trimesh

from charlib import Builder
from char_builders_a import BUILDERS_A
from char_builders_b import BUILDERS_B

OUT_GLB = os.environ.get("DIVOS_CHAR_OUT", "assets/characters/custom")
os.makedirs(OUT_GLB, exist_ok=True)

CHARACTERS = []
CHARACTERS.extend((cid, *spec) for cid, spec in BUILDERS_A.items())
CHARACTERS.extend((cid, *spec) for cid, spec in BUILDERS_B.items())


def validate_glb(path):
    """Перезагружает GLB через trimesh — ловит структурные ошибки."""
    r = trimesh.load(path, force="scene")
    n = len(r.geometry) if hasattr(r, "geometry") else 1
    raw = open(path, "rb").read()
    magic = raw[:4]
    total = struct.unpack("<I", raw[8:12])[0]
    assert magic == b"glTF", f"плохая магия: {magic}"
    assert total == len(raw), f"длина не совпадает: заявлено {total}, файл {len(raw)}"
    return len(raw), n


def main():
    results = []
    for cid, name, height, builder in CHARACTERS:
        b = builder()
        glb_path = os.path.join(OUT_GLB, f"{cid}.glb")
        b.export(glb_path)
        size, ngeom = validate_glb(glb_path)
        results.append((cid, name, height, size, ngeom))
        print(f"  {cid:18s}  {size:7d} B  {ngeom:3d} mesh  — {name}")
    print(f"\nСгенерировано {len(results)} моделей в {OUT_GLB}")
    bad = sum(1 for r in results if r[3] < 50000)
    if bad:
        print(f"ПРЕДУПРЕЖДЕНИЕ: {bad} моделей меньше 50 KB (порог HERO_GLB_MIN_BYTES)", file=sys.stderr)
    return results


if __name__ == "__main__":
    main()
