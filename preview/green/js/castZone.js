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
// Модуль ЧИСТЫЙ (без THREE/DOM) — тестируется в Node.
// =============================================================

import { renderedSurfaceY } from './terrainSmooth.js';

/** Верх плиты пола, м — высота ровного поля (C# Surface.FloorTopM). */
export const FLOOR_Z = 0.05;

/** Шаг растра контура, м. */
export const CAST_STEP = 0.08;

/** Высота точки поля для заклинаний (C# World.SpellZ). grid — getSmoothGrid(world) или null (ровно). */
export function spellZ(grid, px, py) {
  const h = grid ? renderedSurfaceY(grid, px, py) : null;
  return h == null ? FLOOR_Z : h;
}

/** Дистанция заклинания, м (C# World.SpellDist): из (ax, ay, az) до точки рельефа (bx, by). */
export function spellDist(grid, ax, ay, az, bx, by) {
  const dz = spellZ(grid, bx, by) - az;
  return Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay) + dz * dz);
}

/** Поле зоны: > 0 — точка допустима (в дальности и на карте). */
export function castZoneField(zone, grid, w, h, px, py) {
  const range = zone.r - spellDist(grid, zone.cx, zone.cy, zone.z ?? FLOOR_Z, px, py);
  const edge = Math.min(px + 0.5, w - 0.5 - px, py + 0.5, h - 0.5 - py);
  return Math.min(range, edge);
}

/**
 * Контур зоны каста: замкнутые петли [[x, y], ...] в координатах поля.
 * zone: {cx, cy, r, z}; grid — сетка рельефа (getSmoothGrid) или null.
 */
export function castZoneLoops(zone, w, h, grid = null, step = CAST_STEP) {
  if (!zone || !(zone.r > 0) || !Number.isFinite(zone.cx) || !Number.isFinite(zone.cy)) return [];
  const minX = Math.max(-0.5, zone.cx - zone.r) - 2 * step;
  const minY = Math.max(-0.5, zone.cy - zone.r) - 2 * step;
  const maxX = Math.min(w - 0.5, zone.cx + zone.r) + 2 * step;
  const maxY = Math.min(h - 0.5, zone.cy + zone.r) + 2 * step;
  if (maxX <= minX || maxY <= minY) return [];
  const nx = Math.ceil((maxX - minX) / step) + 1;
  const ny = Math.ceil((maxY - minY) / step) + 1;
  const X = (i) => minX + i * step;
  const Y = (j) => minY + j * step;
  const F = new Float64Array(nx * ny);
  let any = false;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v = castZoneField(zone, grid, w, h, X(i), Y(j));
      F[j * nx + i] = v;
      if (v > 0) any = true;
    }
  }
  if (!any) return [];

  const segs = [];
  const lerp = (p, q, a, b) => p + (q - p) * (a / (a - b));
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = F[j * nx + i], b = F[j * nx + i + 1];
      const c = F[(j + 1) * nx + i + 1], d = F[(j + 1) * nx + i];
      const idx = (a > 0 ? 1 : 0) | (b > 0 ? 2 : 0) | (c > 0 ? 4 : 0) | (d > 0 ? 8 : 0);
      if (idx === 0 || idx === 15) continue;
      // Точки на рёбрах считаются из ОБЩИХ вершин одинаково для обеих
      // соседних ячеек — концы сегментов совпадают бит-в-бит.
      const top = () => [lerp(X(i), X(i + 1), a, b), Y(j)];
      const right = () => [X(i + 1), lerp(Y(j), Y(j + 1), b, c)];
      const bottom = () => [lerp(X(i), X(i + 1), d, c), Y(j + 1)];
      const left = () => [X(i), lerp(Y(j), Y(j + 1), a, d)];
      const add = (p, q) => segs.push([p(), q()]);
      const centerIn = (a + b + c + d) / 4 > 0;
      switch (idx) {
        case 1: case 14: add(left, top); break;
        case 2: case 13: add(top, right); break;
        case 3: case 12: add(left, right); break;
        case 4: case 11: add(right, bottom); break;
        case 6: case 9: add(top, bottom); break;
        case 7: case 8: add(left, bottom); break;
        case 5: if (centerIn) { add(top, right); add(left, bottom); } else { add(left, top); add(right, bottom); } break;
        case 10: if (centerIn) { add(left, top); add(right, bottom); } else { add(top, right); add(left, bottom); } break;
        default: break;
      }
    }
  }

  // Сборка сегментов в замкнутые петли.
  const keyOf = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
  const byKey = new Map();
  segs.forEach((s, si) => {
    for (const k of [keyOf(s[0]), keyOf(s[1])]) {
      let l = byKey.get(k); if (!l) { l = []; byKey.set(k, l); }
      l.push(si);
    }
  });
  const used = new Uint8Array(segs.length);
  const loops = [];
  for (let si = 0; si < segs.length; si++) {
    if (used[si]) continue;
    used[si] = 1;
    const startKey = keyOf(segs[si][0]);
    const poly = [segs[si][0], segs[si][1]];
    for (let g = 0; g < 200000; g++) {
      const end = poly[poly.length - 1];
      const endKey = keyOf(end);
      if (endKey === startKey) { poly.pop(); break; }
      let next = -1;
      for (const cand of byKey.get(endKey) || []) if (!used[cand]) { next = cand; break; }
      if (next < 0) break;
      used[next] = 1;
      const s = segs[next];
      poly.push(keyOf(s[0]) === endKey ? s[1] : s[0]);
    }
    if (poly.length >= 3) loops.push(poly);
  }
  return loops;
}
