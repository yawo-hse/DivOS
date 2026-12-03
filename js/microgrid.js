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

/** Клетка микро-координаты. */
export function cellOfMicro(m) { return Math.floor(m / MICRO); }

/** Клетка микро-позиции. */
export function cellOf(mx, my) { return { x: Math.floor(mx / MICRO), y: Math.floor(my / MICRO) }; }

/** Индекс внутри клетки (0..2). */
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
