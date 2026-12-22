# Shell-ховер против галереи #226 (#224, эксперимент)

> Прогон: 2026-12-22, `node tools/hover-bug-gallery-shell.mjs`.
> Кейсы и пороги марша — см. `MANIFEST.md`. Метрики shell честнее по построению:
> «ус» невозможен (все точки в оболочке ≤ 0.43 от центра), «похороны» — только
> по fp-шуму. Поэтому меряем РИСКИ ПАРАДИГМЫ: пустое кольцо (band=0), соседский
> разрыв (gap), раздутые сплэты (растяжение-грейз), и смотрим кадры глазами.

| Кейс | Марш (#226) | Shell: band | gap | крупных сплэтов | whisker | Вердикт | Кадр |
|---|---|---|---|---|---|---|---|
| G1-us-wall-tight | ус +0.52 | 113 | 0.08 | 0 | 0.34 | **ЗАКРЫТ** | `cases-shell/G1-us-wall-tight.png` |
| G2-us-corner-crate-facade | ус +0.52 | 165 | 0.09 | 0 | 0.40 | **ЗАКРЫТ** | `cases-shell/G2-us-corner-crate-facade.png` |
| G3-corner-crate-face-cascade | под полом 142 + разрыв 0.78 + парус 0.78 | 152 | 0.15 | 0 | 0.37 | **ЗАКРЫТ** | `cases-shell/G3-corner-crate-face-cascade.png` |
| G4-corner-crate-side-edge | под полом 205 + разрыв 0.75 + парус 0.75 | 104 | 0.04 | 0 | 0.32 | **ЗАКРЫТ** | `cases-shell/G4-corner-crate-side-edge.png` |
| G5-us-slot-crate-wall | ус +0.55 | 25 | 0.09 | 0 | 0.20 | **ЗАКРЫТ** | `cases-shell/G5-us-slot-crate-wall.png` |
| G6-sail-crate-by-wall | парус 0.40 | 164 | 0.05 | 0 | 0.38 | **ЗАКРЫТ** | `cases-shell/G6-sail-crate-by-wall.png` |
| G7-us-slot-two-crates | ус +0.53 | 55 | 0.16 | 0 | 0.28 | **ЗАКРЫТ** | `cases-shell/G7-us-slot-two-crates.png` |
| G8-sail-stacked-crates | парус 0.30 | 163 | 0.08 | 0 | 0.13 | **ЗАКРЫТ** | `cases-shell/G8-sail-stacked-crates.png` |
| G9-us-corner-crate-in-corner | ус +0.52 + парус 0.34 | 156 | 0.10 | 0 | 0.41 | **ЗАКРЫТ** | `cases-shell/G9-us-corner-crate-in-corner.png` |
| DF1-edge-corner-plane | — | 123 | 0.15 | 0 | 0.31 | **ЗАКРЫТ** | `cases-shell/DF1-edge-corner-plane.png` |
| DF2-wall-grazing-surface | — | 140 | 0.04 | 0 | 0.41 | **ЗАКРЫТ** | `cases-shell/DF2-wall-grazing-surface.png` |

## Замечания

- Полоса shell уже марша по охвату: оболочка 0.43 не достаёт дальше радиуса — окно перехода = радиусу (у марша было 0.57). Это семантика парадигмы, не дефект.
- Дев-фидбек dev-green-86 (скрины юзера) закрыт двумя фиксами: (1) «()» у края доски — у shell не было фолбэка плоскости земли (у pick он есть): DF1; (2) вырождение кольца на стене при камере вдоль плоскости грани — добавлен ПОВЕРХНОСТНЫЙ проход (сетка 20×20 в касательной плоскости, лучи вдоль −n) при |n·view| < 0.35: DF2.
- Кадры: жёлтое = полоса (0.35..0.43), тёмно-золотое = заливка (0..0.35) — визуально соответствует марш-маркеру.
