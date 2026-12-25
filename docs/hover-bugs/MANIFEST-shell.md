# Shell-ховер против галереи #226 (#224, эксперимент)

> Прогон: 2026-12-23, `node tools/hover-bug-gallery-shell.mjs`.
> Кейсы и пороги марша — см. `MANIFEST.md`. Метрики shell честнее по построению:
> «ус» невозможен (все точки в оболочке ≤ 0.43 от центра), «похороны» — только
> по fp-шуму. Поэтому меряем РИСКИ ПАРАДИГМЫ: пустое кольцо (band=0), соседский
> разрыв (gap), раздутые сплэты (растяжение-грейз), и смотрим кадры глазами.

| Кейс | Марш (#226) | Shell: band | gap | whisker | Вердикт | Кадр |
|---|---|---|---|---|---|---|---|
| G1-us-wall-tight | ус +0.52 | 134 | 0.22 | 0.28 | **ЗАКРЫТ** | `cases-shell/G1-us-wall-tight.png` |
| G2-us-corner-crate-facade | ус +0.52 | 170 | 0.18 | 0.42 | **ЗАКРЫТ** | `cases-shell/G2-us-corner-crate-facade.png` |
| G3-corner-crate-face-cascade | под полом 142 + разрыв 0.78 + парус 0.78 | 286 | 0.16 | 0.37 | **ЗАКРЫТ** | `cases-shell/G3-corner-crate-face-cascade.png` |
| G4-corner-crate-side-edge | под полом 205 + разрыв 0.75 + парус 0.75 | 215 | 0.13 | 0.33 | **ЗАКРЫТ** | `cases-shell/G4-corner-crate-side-edge.png` |
| G5-us-slot-crate-wall | ус +0.55 | 19 | 0.13 | 0.14 | **ЗАКРЫТ** | `cases-shell/G5-us-slot-crate-wall.png` |
| G6-sail-crate-by-wall | парус 0.40 | 182 | 0.16 | 0.43 | **ЗАКРЫТ** | `cases-shell/G6-sail-crate-by-wall.png` |
| G7-us-slot-two-crates | ус +0.53 | 33 | 0.12 | 0.16 | **ЗАКРЫТ** | `cases-shell/G7-us-slot-two-crates.png` |
| G8-sail-stacked-crates | парус 0.30 | 133 | 0.15 | 0.16 | **ЗАКРЫТ** | `cases-shell/G8-sail-stacked-crates.png` |
| G9-us-corner-crate-in-corner | ус +0.52 + парус 0.34 | 159 | 0.19 | 0.42 | **ЗАКРЫТ** | `cases-shell/G9-us-corner-crate-in-corner.png` |
| DF1-edge-corner-plane | — | 194 | 0.23 | 0.32 | **ЗАКРЫТ** | `cases-shell/DF1-edge-corner-plane.png` |
| DF2-wall-grazing-surface | — | 154 | 0.06 | 0.41 | **ЗАКРЫТ** | `cases-shell/DF2-wall-grazing-surface.png` |

## Замечания

- Полоса shell уже марша по охвату: оболочка 0.43 не достаёт дальше радиуса — окно перехода = радиусу (у марша было 0.57). Это семантика парадигмы, не дефект.
- Дев-фидбек dev-green-86 (скрины юзера) закрыт двумя фиксами: (1) «()» у края доски — у shell не было фолбэка плоскости земли (у pick он есть): DF1; (2) вырождение кольца на стене при камере вдоль плоскости грани — добавлен ПОВЕРХНОСТНЫЙ проход (сетка 20×20 в касательной плоскости, лучи вдоль −n) при |n·view| < 0.35: DF2.
- Кадры: жёлтое = полоса (0.35..0.43), тёмно-золотое = заливка (0..0.35) — визуально соответствует марш-маркеру.
