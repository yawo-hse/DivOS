knight.glb — KayKit Adventurers (CC0), Kay Lousberg
В игре: assets/characters/kaykit/knight.glb (~3.5 MB или ~950 KB — оба норм).

Если герой остаётся «примитивным» — файл, скорее всего, обрезан.
Проверка в терминале из корня проекта:
  wc -c assets/characters/kaykit/knight.glb
Должно быть сотни КБ–несколько МБ, НЕ 16384.

Скачать заново (любой способ):
1) Браузер: https://kitpile.com/en/assets/knight-18 → Download → сохранить как knight.glb сюда.
2) curl — только GitHub raw (jsDelivr иногда отдаёт битый JSON при том же размере):
  curl -fL -o assets/characters/kaykit/knight.glb \
    "https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/raw/main/addons/kaykit_character_pack_adventures/Characters/gltf/Knight.glb"

Запуск игры — только через http (не file://): python3 -m http.server из корня проекта.