#!/usr/bin/env python3
"""DivOS — реестр сборщиков персонажей, часть 2.

Содержит BUILDERS_B — словарь id → (имя, рост, функция-сборщик).
Импортирует функции-сборщики из отдельных модулей."""
from char_crusader import build_crusader

BUILDERS_B = {
    "crusader": ("Крестоносец", 1.78, build_crusader),
}
