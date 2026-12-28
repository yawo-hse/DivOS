// @ts-check
// =============================================================
// DivOS — контур «зоны каста» (дальность заклинания в метрах, с высотой).
//
// Правило живёт в C# (Combat.PlanCast → CastDistM): евклид в 3D от
// кастера (точка стояния cx, cy на высоте z — World.SpellZOf) до точки
// клика на ОТРИСОВАННОМ рельефе (Surface.HeightAt) ≤ r; клетка — на карте.
// Ядро шлёт в снимке CastZone {cx, cy, r, z}. Здесь — зеркало ЭТОЙ ЖЕ
// формулы для контура: высота точки — renderedSurfaceY по сетке углов ядра
// (golden-контракт SurfaceTests ↔ terrain_smooth), дистанции сверены общим
// golden (SpellHeightMetersTests ↔ test/cast_zone.test.mjs).
// Контур — marching squares по непрерывному полю
//   f(p) = min(r − dist3(p), sdКарты(p))
// (без бинаризации/blur: поле гладкое, интерполяция точная), обрезка картой
// входит в поле — прямые кромки.
//
// PR9: тем же полем рисуется честная зона эффекта (шар взрыва, полоса
// луча) — spellGeoField/spellGeoLoops, геометрия из Combat.PlanCast.
//
// Модуль ЧИСТЫЙ (без THREE/DOM) — тестируется в Node.
// =============================================================

import { renderedSurfaceY } from './terrainSmooth.js';
import { gridLoops } from './zoneMarching.js';

/** @typedef {{ g: Float64Array | number[], w: number, h: number }} SmoothGrid */
/** @typedef {{ cx: number, cy: number, r: number, z?: number }} CastZone */
/** @typedef {{ kind: 'disk' | 'strip' | 'ray', x0: number, y0: number, x1?: number, y1?: number, z0?: number, z1?: number, r: number }} SpellGeo */
/** @typedef {{ fx: number, fy: number, fz?: number }} RelocateSrc */
/** @typedef {[number, number]} FieldPoint */

/** Верх плиты пола, м — высота ровного поля (C# Surface.FloorTopM). */
export const FLOOR_Z = 0.05;

/** Шаг растра контура, м. */
export const CAST_STEP = 0.08;

/** Высота точки поля для заклинаний (C# World.SpellZ). grid — getSmoothGrid(world) или null (ровно).
 * @param {SmoothGrid | null | undefined} grid
 * @param {number} px
 * @param {number} py
 * @returns {number}
 */
export function spellZ(grid, px, py) {
  const h = grid ? renderedSurfaceY(grid, px, py) : null;
  return h == null ? FLOOR_Z : h;
}

/** Дистанция заклинания, м (C# World.SpellDist): из (ax, ay, az) до точки рельефа (bx, by).
 * @param {SmoothGrid | null | undefined} grid
 * @param {number} ax
 * @param {number} ay
 * @param {number} az
 * @param {number} bx
 * @param {number} by
 * @returns {number}
 */
export function spellDist(grid, ax, ay, az, bx, by) {
  const dz = spellZ(grid, bx, by) - az;
  return Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay) + dz * dz);
}

/** Поле зоны: > 0 — точка допустима (в дальности и на карте).
 * @param {CastZone} zone
 * @param {SmoothGrid | null | undefined} grid
 * @param {number} w
 * @param {number} h
 * @param {number} px
 * @param {number} py
 * @returns {number}
 */
export function castZoneField(zone, grid, w, h, px, py) {
  const range = zone.r - spellDist(grid, zone.cx, zone.cy, zone.z ?? FLOOR_Z, px, py);
  const edge = Math.min(px + 0.5, w - 0.5 - px, py + 0.5, h - 0.5 - py);
  return Math.min(range, edge);
}

/**
 * Контур зоны каста: замкнутые петли [[x, y], ...] в координатах поля.
 * zone: {cx, cy, r, z}; grid — сетка рельефа (getSmoothGrid) или null.
 * @param {CastZone | null | undefined} zone
 * @param {number} w
 * @param {number} h
 * @param {SmoothGrid | null} [grid]
 * @param {number} [step]
 * @returns {FieldPoint[][]}
 */
export function castZoneLoops(zone, w, h, grid = null, step = CAST_STEP) {
  if (!zone || !(zone.r > 0) || !Number.isFinite(zone.cx) || !Number.isFinite(zone.cy)) return [];
  return fieldLoops(
    (x, y) => castZoneField(zone, grid, w, h, x, y),
    [zone.cx - zone.r, zone.cy - zone.r, zone.cx + zone.r, zone.cy + zone.r], w, h, step,
  );
}

// ---- PR9: честная геометрия эффекта (Combat.PlanCast → SpellGeo) ----
// disk  — шар R м (3D) вокруг точки удара (x0, y0, z0): то же поле, что зона каста;
// strip — полоса полуширины r от кастера (x0, y0) до конца луча (x1, y1):
//         проекция на луч в (0, длина], поперёк ≤ r (Combat.GeoContains);
// ray   — траектория снаряда-линии (контура нет, только линия).

/** Поле геометрии: > 0 — точка внутри (и на карте).
 * @param {SpellGeo} geo
 * @param {SmoothGrid | null | undefined} grid
 * @param {number} w
 * @param {number} h
 * @param {number} px
 * @param {number} py
 * @returns {number}
 */
export function spellGeoField(geo, grid, w, h, px, py) {
  const edge = Math.min(px + 0.5, w - 0.5 - px, py + 0.5, h - 0.5 - py);
  if (geo.kind === 'disk') {
    return Math.min(geo.r - spellDist(grid, geo.x0, geo.y0, geo.z0 ?? FLOOR_Z, px, py), edge);
  }
  if (geo.kind === 'strip') {
    const vx = (geo.x1 ?? geo.x0) - geo.x0, vy = (geo.y1 ?? geo.y0) - geo.y0, len = Math.hypot(vx, vy);
    if (!(len > 1e-9)) return -1;
    const ux = vx / len, uy = vy / len, rx = px - geo.x0, ry = py - geo.y0;
    const along = rx * ux + ry * uy, across = Math.abs(rx * uy - ry * ux);
    return Math.min(geo.r - across, along, len - along, edge);
  }
  return -1;
}

/** Контур геометрии (disk/strip) — замкнутые петли; ray — [].
 * @param {SpellGeo | null | undefined} geo
 * @param {number} w
 * @param {number} h
 * @param {SmoothGrid | null} [grid]
 * @param {number} [step]
 * @returns {FieldPoint[][]}
 */
export function spellGeoLoops(geo, w, h, grid = null, step = CAST_STEP) {
  if (!geo || (geo.kind !== 'disk' && geo.kind !== 'strip') || !(geo.r > 0)) return [];
  const r = geo.r;
  const x1 = geo.x1 ?? geo.x0, y1 = geo.y1 ?? geo.y0;
  const xs = geo.kind === 'disk' ? [geo.x0] : [geo.x0, x1];
  const ys = geo.kind === 'disk' ? [geo.y0] : [geo.y0, y1];
  return fieldLoops(
    (x, y) => spellGeoField(geo, grid, w, h, x, y),
    [Math.min(...xs) - r, Math.min(...ys) - r, Math.max(...xs) + r, Math.max(...ys) + r], w, h, step,
  );
}

/** Ось луча/траектории (strip, ray): открытая ломаная с шагом ≤ step.
 * @param {SpellGeo | null | undefined} geo
 * @param {number} [step]
 * @returns {[number, number, number][]}
 */
export function spellGeoAxis(geo, step = 0.1) {
  if (!geo || (geo.kind !== 'strip' && geo.kind !== 'ray')) return [];
  const x1 = geo.x1 ?? geo.x0, y1 = geo.y1 ?? geo.y0;
  const dx = x1 - geo.x0, dy = y1 - geo.y0, len = Math.hypot(dx, dy);
  if (!(len > 1e-6)) return [];
  const n = Math.max(1, Math.ceil(len / step));
  /** @type {[number, number, number][]} */
  const pts = [];
  const z0 = Number.isFinite(geo.z0) ? /** @type {number} */ (geo.z0) : 0.05, z1 = Number.isFinite(geo.z1) ? /** @type {number} */ (geo.z1) : z0;
  for (let i = 0; i <= n; i++) pts.push([geo.x0 + dx * i / n, geo.y0 + dy * i / n, z0 + (z1 - z0) * i / n]);
  return pts;
}

// ---- PR11: «Перестановка» — сфера RELOCATE_M вокруг точки взятия ----

/** Радиус сферы «Перестановки», м (C# Config SPELLS relocate.Range). */
export const RELOCATE_M = 9;

/** Контур сферы у пола: точки рельефа не дальше R (3D) от точки взятия. src: {fx, fy, fz}.
 * @param {RelocateSrc | null | undefined} src
 * @param {number} w
 * @param {number} h
 * @param {SmoothGrid | null} [grid]
 * @param {number} [r]
 * @param {number} [step]
 * @returns {FieldPoint[][]}
 */
export function relocateFloorLoops(src, w, h, grid = null, r = RELOCATE_M, step = CAST_STEP) {
  if (!src || !Number.isFinite(src.fx) || !Number.isFinite(src.fy)) return [];
  return castZoneLoops({ cx: src.fx, cy: src.fy, r, z: Number.isFinite(src.fz) ? /** @type {number} */ (src.fz) : FLOOR_Z }, w, h, grid, step);
}

/** Радиус сечения сферы горизонтальной плоскостью на высоте hz (0 — плоскость вне сферы).
 * @param {RelocateSrc | null | undefined} src
 * @param {number} hz
 * @param {number} [r]
 * @returns {number}
 */
export function relocateRingRadius(src, hz, r = RELOCATE_M) {
  const dz = hz - (Number.isFinite(src?.fz) ? /** @type {number} */ (src?.fz) : FLOOR_Z);
  return Math.abs(dz) >= r ? 0 : Math.sqrt(r * r - dz * dz);
}

/**
 * Marching squares по непрерывному полю f (> 0 — внутри) в рамке bbox
 * [minX, minY, maxX, maxY] ∩ карта; петли [[x, y], ...].
 * @param {(x: number, y: number) => number} f
 * @param {[number, number, number, number]} bbox
 * @param {number} w
 * @param {number} h
 * @param {number} [step]
 * @returns {FieldPoint[][]}
 */
export function fieldLoops(f, bbox, w, h, step = CAST_STEP) {
  const minX = Math.max(-0.5, bbox[0]) - 2 * step;
  const minY = Math.max(-0.5, bbox[1]) - 2 * step;
  const maxX = Math.min(w - 0.5, bbox[2]) + 2 * step;
  const maxY = Math.min(h - 0.5, bbox[3]) + 2 * step;
  if (maxX <= minX || maxY <= minY) return [];
  const nx = Math.ceil((maxX - minX) / step) + 1;
  const ny = Math.ceil((maxY - minY) / step) + 1;
  const F = new Float64Array(nx * ny);
  let any = false;
  for (let j = 0; j < ny; j++) {
    const py = minY + j * step;
    for (let i = 0; i < nx; i++) {
      const v = f(minX + i * step, py);
      F[j * nx + i] = v;
      if (v > 0) any = true;
    }
  }
  if (!any) return [];
  return gridLoops(F, nx, ny, { minX, minY, step, iso: 0, minPoints: 3 });
}
