// =============================================================
// DivOS — микро-сетка 3×3 внутри клетки («невидимая сетка», уровень 2)
// Позиции актёров получают разрешение в треть клетки: mx = 3*cell + ix,
// ix ∈ {0,1,2}. «Метры» = микрошаги: 1 узел = 1/3 м (CELL_M = 1).
// Занятость клеток, поля, поиск пути и ИИ остаются клеточными —
// микро-позиция уточняет, ГДЕ внутри клетки стоит актёр.
// =============================================================
import { CELL_M } from './scale.js';

/** Микро-узлов на клетку по каждой оси. */
export const MICRO = 3;

/** Длина микрошага в метрах. */
export const MICRO_STEP_M = CELL_M / MICRO;

/** Центральный узел клетки (ix=iy=1). */
export function toMicro(cellX, cellY) {
  return { mx: cellX * MICRO + 1, my: cellY * MICRO + 1 };
}

/** Микро-узел с индексом (ix, iy) внутри клетки; индексы клампятся 0..2. */
export function microAt(cellX, cellY, ix, iy) {
  const cx = Math.max(0, Math.min(MICRO - 1, ix));
  const cy = Math.max(0, Math.min(MICRO - 1, iy));
  return { mx: cellX * MICRO + cx, my: cellY * MICRO + cy };
}

/** Дробная точка поля → микро-позиция внутри клетки (cellX, cellY),
 *  БЕЗ квантования в узел — непрерывная посадка (уровень 2.1): герой
 *  встаёт ровно в точку клика, а не в один из узлов 3×3.
 *  Кламп по границам ТАЙЛА [c−½, c+½) чуть-чуть внутрь — якорная
 *  клетка (round дробной позиции, единая сетка) всегда остаётся (cellX, cellY). */
export function clampMicroInCell(cellX, cellY, fx, fy) {
  const EPS = 1e-3;
  // Точка внутри тайла [c−½, c+½) — как есть; за границей — чуть внутрь,
  // чтобы якорь round(fx) был ровно (cellX/cellY).
  const cl = (v, c) => {
    if (v < c - 0.5) return c - 0.5 + EPS;
    if (v > c + 0.5 - EPS) return c + 0.5 - EPS;
    return v;
  };
  const fxc = cl(fx, cellX), fyc = cl(fy, cellY);
  return { mx: fxc * MICRO + 1, my: fyc * MICRO + 1 };
}

/** Клетка микро-координаты — по ДРОБНОЙ ПОЗИЦИИ на поле (единая сетка,
 *  2026-12-25): узел/позиция m стоит в board = (m-1)/MICRO, якорь =
 *  round(board) — тайл c = [c−½, c+½), там его меш (cellPos). Узлы
 *  3c, 3c+1, 3c+2 (c−⅓, c, c+⅓) — клетка c. Был floor — полклетки сдвига. */
export function cellOfMicro(m) { return Math.floor((m - 1) / MICRO + 0.5); }

/** Клетка микро-позиции. */
export function cellOf(mx, my) {
  return { x: cellOfMicro(mx), y: cellOfMicro(my) };
}

/** Индекс узла на решётке (m mod 3; центр = 1). Только для ЦЕЛОЧИСЛЕННЫХ
 *  узлов; для непрерывных позиций якорь даёт cellOf. */
export function inCellIndex(m) { return ((m % MICRO) + MICRO) % MICRO; }

/** Микро-координата → дробная координата поля (в клетках, м): ix=1 — центр клетки. */
export function microToBoard(m) { return (m - 1) / MICRO; }

/** Микро-позиция → дробная точка поля (fx, fy). */
export function microToBoardPoint(mx, my) {
  return { fx: (mx - 1) / MICRO, fy: (my - 1) / MICRO };
}

/** Дробная точка поля → микро-узел внутри клетки (cellX, cellY):
 *  индекс квантуется ближайшим узлом и клампится в границы клетки. */
export function quantizeMicroInCell(cellX, cellY, fx, fy) {
  const ix = Math.max(0, Math.min(MICRO - 1, Math.round((fx - cellX) * MICRO) + 1));
  const iy = Math.max(0, Math.min(MICRO - 1, Math.round((fy - cellY) * MICRO) + 1));
  return microAt(cellX, cellY, ix, iy);
}

/** Расстояние между микро-позициями в микрошагах (эвклид). */
export function distMicro(ax, ay, bx, by) { return Math.hypot(ax - bx, ay - by); }

/** Расстояние между микро-позициями в метрах. */
export function distMeters(ax, ay, bx, by) { return distMicro(ax, ay, bx, by) * MICRO_STEP_M; }
