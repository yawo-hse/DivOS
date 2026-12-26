// =============================================================
// DivOS — заливка зоны хода по петлям контура ядра С ДЫРКАМИ.
//
// UI-001: заливка триангулировала только самую большую петлю — кольца
// врагов (дырки диска PointOccR в точке тела) и другие внутренние вырезы
// контур рисовал, а заливка их не резала. Здесь петли группируются по
// вложенности (чётная глубина — внешняя область, нечётная — дырка её
// ближайшего родителя), каждая область триангулируется со своими дырками.
//
// Модуль чистый (THREE только ради ShapeUtils, без сцены/DOM) — Node-тесты.
// =============================================================

import * as THREE from './vendor/three.module.js';

function signedArea(lp) {
  let s = 0;
  for (let i = 0; i < lp.length; i++) {
    const a = lp[i], b = lp[(i + 1) % lp.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function pointInLoop(p, lp) {
  let inside = false;
  for (let i = 0, j = lp.length - 1; i < lp.length; j = i++) {
    const xi = lp[i][0], yi = lp[i][1], xj = lp[j][0], yj = lp[j][1];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Петли [[x, y], ...] → области [{ outer, holes: [...] }] по вложенности.
 * Ориентация петель не важна (определяется вложением).
 */
export function groupLoopsForFill(loops) {
  const ls = (loops || []).filter((lp) => lp && lp.length >= 3);
  const n = ls.length;
  if (!n) return [];
  const areas = ls.map((lp) => Math.abs(signedArea(lp)));
  // Родитель — наименьшая по площади петля, содержащая точку этой петли.
  const parent = new Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const p = ls[i][0];
    let best = -1;
    for (let j = 0; j < n; j++) {
      if (j === i || areas[j] <= areas[i]) continue;
      if (!pointInLoop(p, ls[j])) continue;
      if (best < 0 || areas[j] < areas[best]) best = j;
    }
    parent[i] = best;
  }
  const depth = new Array(n).fill(-1);
  const depthOf = (i) => {
    if (depth[i] >= 0) return depth[i];
    let d = 0, k = parent[i], guard = 0;
    while (k >= 0 && guard++ < n) { d++; k = parent[k]; }
    depth[i] = d;
    return d;
  };
  const groups = new Map();
  for (let i = 0; i < n; i++) if (depthOf(i) % 2 === 0) groups.set(i, { outer: ls[i], holes: [] });
  for (let i = 0; i < n; i++) {
    if (depthOf(i) % 2 === 1 && groups.has(parent[i])) groups.get(parent[i]).holes.push(ls[i]);
  }
  return [...groups.values()];
}

/** Треугольники заливки [[a, b, c], ...] (точки [x, y]) по петлям с дырками. */
export function triangulateFill(loops) {
  const out = [];
  for (const { outer, holes } of groupLoopsForFill(loops)) {
    const contour = outer.map((p) => new THREE.Vector2(p[0], p[1]));
    if (signedArea(outer) < 0) contour.reverse();
    const hs = holes.map((h) => {
      const v = h.map((p) => new THREE.Vector2(p[0], p[1]));
      if (signedArea(h) > 0) v.reverse(); // дырки — по часовой
      return v;
    });
    const tris = THREE.ShapeUtils.triangulateShape(contour, hs);
    const all = contour.concat(...hs); // после triangulateShape (он снимает дубль концов)
    for (const t of tris) out.push(t.map((idx) => [all[idx].x, all[idx].y]));
  }
  return out;
}
