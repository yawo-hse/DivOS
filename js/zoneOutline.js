// =============================================================
// DivOS.Web — контур зоны хода на клиенте + CanLand-паритет для hover.
// (шаг 2 плана docs/nav-refactor-plan.md, часть «дешёвый hover и контур»)
//
// Правило посадки живёт в C# (Navigation.MicroZone.CanLand: поле дисков
// минус дырки + занятость клетки). В снапшот едут ТЕ ЖЕ диски (прореженные
// PrunedDisks — объединение равно полному) и дырки; здесь из них:
//   1) zoneAllows — точное зеркало C#-правила для hover-курсора;
//   2) buildZoneOutline — белый контур тем же конвейером, что был в
//      C# BuildOutline (softmin → бинаризация → открытие → blur →
//      marching squares → сборка петель → фильтр обрывков → Chaikin ×2).
// C#-растр из живого пути уходит: пересборка контура на новую позицию
// стоит ~10 мс на JS (было 150–300 мс в WASM на основном потоке — источник
// «зависаний» и телепортов анимаций).
//
// Модуль ЧИСТЫЙ (без THREE/DOM) — тестируется в Node (test/zone_outline.test.mjs).
// Игровой логики здесь нет: только геометрия и зеркало правила.
// =============================================================

import { DEFAULT_BLOCK_HOLE_R, holeField, holeInside } from './zoneShapes.js';

/** Шаг растра изолинии (метры на поле) — как в C# Navigation.Step. */
export const STEP = 0.06;

/** Радиус круглой дырки по умолчанию (C# Navigation.HoleR). */
export const DEFAULT_HOLE_R = DEFAULT_BLOCK_HOLE_R;

/**
 * Точное зеркало C# Navigation.MicroZone.FieldAllows/PointInZone.
 * zone: { type:'circle'|'poly', cx, cy, r, disks:[{x,y,r}], holes:[{x,y}], holeR }
 * Возвращает true, если точка внутри поля зоны (правило посадки без
 * проверки занятости — её делает вызывающий по state.actors, как Combat).
 */
export function zoneAllows(zone, px, py) {
  if (!zone) return false;
  if (zone.type === 'circle') {
    return Math.hypot(px - zone.cx, py - zone.cy) <= zone.r + 1e-6;
  }
  const disks = zone.disks || [];
  let m = -Infinity;
  for (let i = 0; i < disks.length; i++) {
    const d = disks[i];
    const v = d.r - Math.hypot(px - d.x, py - d.y);
    if (v > m) m = v;
  }
  if (m <= 0) return false;
  const pads = zone.landingPads || [];
  for (let i = 0; i < pads.length; i++) {
    const pad = pads[i];
    if (holeField(pad, px, py) <= 0) continue;
    for (let j = 0; j < disks.length; j++) {
      const d = disks[j];
      if (Math.abs(d.x - pad.x) > 1e-6 || Math.abs(d.y - pad.y) > 1e-6) continue;
      if (d.r - Math.hypot(px - d.x, py - d.y) > 0) return true;
    }
  }
  const holes = zone.holes || [];
  const legacyR = zone.holeR ?? DEFAULT_HOLE_R;
  for (let i = 0; i < holes.length; i++) {
    const h = normalizeHole(holes[i], legacyR);
    if (holeField(h, px, py) > 0) return false;
  }
  return true;
}

/** Старые снапшоты — только {x,y}; новые — kind/r/halfW. */
export function normalizeHole(h, legacyR = DEFAULT_HOLE_R) {
  if (!h) return { x: 0, y: 0, kind: 'circle', r: legacyR };
  if (h.kind) return h;
  return { x: h.x, y: h.y, kind: 'circle', r: legacyR };
}

/**
 * Контур зоны из дисков и дырок: замкнутые полилинии [[x, y], ...]
 * (внешний контур + дырки). Конвейер идентичен C# Navigation.BuildOutline.
 */
export function buildZoneOutline(disks, holes, holeR = DEFAULT_HOLE_R) {
  if (!disks || !disks.length) return [];
  const legacyR = holeR ?? DEFAULT_HOLE_R;
  const shaped = (holes || []).map((h) => normalizeHole(h, legacyR));

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const d of disks) {
    if (d.x - d.r - 1 < minX) minX = d.x - d.r - 1;
    if (d.y - d.r - 1 < minY) minY = d.y - d.r - 1;
    if (d.x + d.r + 1 > maxX) maxX = d.x + d.r + 1;
    if (d.y + d.r + 1 > maxY) maxY = d.y + d.r + 1;
  }
  const nx = Math.ceil((maxX - minX) / STEP) + 1;
  const ny = Math.ceil((maxY - minY) / STEP) + 1;

  // СКАНЛАЙН: диск ∩ строка растра = интервал по X (центр клетки — точка
  // пробы). Интервалы строки СЛИВАЮТСЯ перед записью (перекрывающиеся диски
  // не переписывают одни клетки десятки раз): стоимость ~ периметр зоны,
  // а не клетки×диски — сборка контура ~ единицы мс на реальной зоне.
  const IN = new Uint8Array(nx * ny);
  const spans = []; // переиспользуемый буфер пар [ix0, ix1]
  for (let iy = 0; iy < ny; iy++) {
    const py = minY + iy * STEP;
    const base = iy * nx;
    spans.length = 0;
    for (let k = 0; k < disks.length; k++) {
      const d = disks[k];
      const dy = py - d.y;
      const s2 = d.r * d.r - dy * dy;
      if (s2 <= 0) continue;
      const s = Math.sqrt(s2);
      let ix0 = Math.ceil((d.x - s - minX) / STEP);
      let ix1 = Math.floor((d.x + s - minX) / STEP);
      if (ix0 < 0) ix0 = 0;
      if (ix1 > nx - 1) ix1 = nx - 1;
      if (ix0 <= ix1) spans.push(ix0, ix1);
    }
    if (spans.length > 2) {
      // сортировка пар по старту (чётные позиции), затем слияние перекрытий
      const order = [];
      for (let k = 0; k < spans.length; k += 2) order.push(k);
      order.sort((p, q) => spans[p] - spans[q]);
      const flat = [];
      for (const p of order) flat.push(spans[p], spans[p + 1]);
      for (let k = 0; k < flat.length; k++) spans[k] = flat[k];
    }
    let w = 0;
    for (let k = 0; k < spans.length; k += 2) {
      const s0 = spans[k], s1 = spans[k + 1];
      if (w > 0 && s0 <= spans[w - 1] + 1) {
        if (s1 > spans[w - 1]) spans[w - 1] = s1;
      } else {
        spans[w] = s0; spans[w + 1] = s1; w += 2;
      }
    }
    for (let k = 0; k < w; k += 2) {
      for (let ix = spans[k]; ix <= spans[k + 1]; ix++) IN[base + ix] = 1;
    }
    if (shaped.length) {
      for (let ix = 0; ix < nx; ix++) {
        const px = minX + ix * STEP;
        for (let k = 0; k < shaped.length; k++) {
          if (holeInside(shaped[k], px, py)) {
            IN[base + ix] = 0;
            break;
          }
        }
      }
    }
  }

  // Морфология: открытие (эрозия×2 + дилатация×2, 4-соседство) — рвёт
  // тонкие седловые мостики между внешним контуром и дырками
  const er = new Uint8Array(nx * ny);
  const tmp = new Uint8Array(nx * ny);
  er.set(IN);
  // внутренность без проверок границ (края — отдельным медленным путём;
  // эрозия не выходит за IN, дилатация не растёт наружу за пределы сетки)
  for (let pass = 0; pass < 2; pass++) {
    for (let iy = 1; iy < ny - 1; iy++) {
      const row = iy * nx;
      for (let ix = 1; ix < nx - 1; ix++) {
        const i = row + ix;
        tmp[i] = (er[i] && er[i - 1] && er[i + 1] && er[i - nx] && er[i + nx]) ? 1 : 0;
      }
    }
    for (let iy = 0; iy < ny; iy++) {
      const row = iy * nx;
      const edgeY = iy === 0 || iy === ny - 1;
      for (let ix = 0; ix < nx; ix++) {
        if (!edgeY && ix > 0 && ix < nx - 1) continue;
        const i = row + ix;
        tmp[i] = (er[i]
          && (ix > 0 ? er[i - 1] : 0) && (ix < nx - 1 ? er[i + 1] : 0)
          && (iy > 0 ? er[i - nx] : 0) && (iy < ny - 1 ? er[i + nx] : 0)) ? 1 : 0;
      }
    }
    er.set(tmp);
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let iy = 1; iy < ny - 1; iy++) {
      const row = iy * nx;
      for (let ix = 1; ix < nx - 1; ix++) {
        const i = row + ix;
        tmp[i] = (er[i] || er[i - 1] || er[i + 1] || er[i - nx] || er[i + nx]) ? 1 : 0;
      }
    }
    for (let iy = 0; iy < ny; iy++) {
      const row = iy * nx;
      const edgeY = iy === 0 || iy === ny - 1;
      for (let ix = 0; ix < nx; ix++) {
        if (!edgeY && ix > 0 && ix < nx - 1) continue;
        const i = row + ix;
        tmp[i] = (er[i]
          || (ix > 0 && er[i - 1]) || (ix < nx - 1 && er[i + 1])
          || (iy > 0 && er[i - nx]) || (iy < ny - 1 && er[i + nx])) ? 1 : 0;
      }
    }
    er.set(tmp);
  }

  // blur 3×3: переходы линейны — saddles устойчивы, контуры замкнуты.
  // Разделимые скользящие суммы: H[i]=Σ 3 клеток строки, затем F2=Σ 3 строк H /
  // Σ 3 строк счётчиков. Суммы целочисленные до единственного деления — вывод
  // бит-в-бит совпадает с прямым 3×3 (включая краевое деление на меньшее n).
  const F2 = new Float64Array(nx * ny);
  {
    const Hs = new Int32Array(nx * ny);
    const Hc = new Int32Array(nx * ny);
    for (let iy = 0; iy < ny; iy++) {
      const row = iy * nx;
      for (let ix = 0; ix < nx; ix++) {
        const v = er[row + ix];
        const l = ix > 0 ? er[row + ix - 1] : 0;
        const r = ix < nx - 1 ? er[row + ix + 1] : 0;
        Hs[row + ix] = l + v + r;
        Hc[row + ix] = (ix > 0 ? 1 : 0) + 1 + (ix < nx - 1 ? 1 : 0);
      }
    }
    for (let iy = 0; iy < ny; iy++) {
      const row = iy * nx;
      const up = iy > 0 ? row - nx : -1;
      const dn = iy < ny - 1 ? row + nx : -1;
      for (let ix = 0; ix < nx; ix++) {
        const s = Hs[row + ix] + (up >= 0 ? Hs[up + ix] : 0) + (dn >= 0 ? Hs[dn + ix] : 0);
        const n = Hc[row + ix] + (up >= 0 ? Hc[up + ix] : 0) + (dn >= 0 ? Hc[dn + ix] : 0);
        F2[row + ix] = s / n;
      }
    }
  }

  // marching squares: сегменты изолинии 0.5 (седла — по знаку центра)
  const segs = [];
  for (let iy = 0; iy < ny - 1; iy++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = F2[iy * nx + ix], b = F2[iy * nx + ix + 1];
      const c = F2[(iy + 1) * nx + ix + 1], d = F2[(iy + 1) * nx + ix];
      const idx = (a > 0.5 ? 1 : 0) | (b > 0.5 ? 2 : 0) | (c > 0.5 ? 4 : 0) | (d > 0.5 ? 8 : 0);
      if (idx === 0 || idx === 15) continue;
      const x0 = minX + ix * STEP, y0 = minY + iy * STEP;
      const top = [x0 + STEP * ((a - 0.5) / (a - b)), y0];
      const right = [x0 + STEP, y0 + STEP * ((b - 0.5) / (b - c))];
      const bottom = [x0 + STEP * ((d - 0.5) / (d - c)), y0 + STEP];
      const left = [x0, y0 + STEP * ((a - 0.5) / (a - d))];
      const add = (p, q) => segs.push([p, q]);
      const centerIn = (a + b + c + d) / 4 > 0.5;
      switch (idx) {
        case 1: case 14: add(left, top); break;
        case 2: case 13: add(top, right); break;
        case 3: case 12: add(left, right); break;
        case 4: case 11: add(right, bottom); break;
        case 6: case 9: add(top, bottom); break;
        case 7: case 8: add(left, bottom); break;
        case 5: if (centerIn) { add(top, right); add(left, bottom); } else { add(left, top); add(right, bottom); } break;
        case 10: if (centerIn) { add(left, top); add(right, bottom); } else { add(top, right); add(left, bottom); } break;
      }
    }
  }

  // сборка сегментов в замкнутые полилинии (сегменты произвольно ориентированы)
  const keyOf = (p) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`;
  const starts = new Map(), ends = new Map();
  for (let si = 0; si < segs.length; si++) {
    const kp = keyOf(segs[si][0]), kq = keyOf(segs[si][1]);
    let a = starts.get(kp); if (!a) { a = []; starts.set(kp, a); }
    a.push(si);
    let b = ends.get(kq); if (!b) { b = []; ends.set(kq, b); }
    b.push(si);
  }
  const used = new Set();
  const loops = [];
  for (let si = 0; si < segs.length; si++) {
    if (used.has(si)) continue;
    used.add(si);
    const startKey = keyOf(segs[si][0]);
    const poly = [segs[si][0], segs[si][1]];
    let closed = false;
    for (let g = 0; g < 30000; g++) {
      const endKey = keyOf(poly[poly.length - 1]);
      if (poly.length > 2 && endKey === startKey) { poly.pop(); closed = true; break; }
      let nsi = -1, pt = null;
      const lst = starts.get(endKey);
      if (lst) for (const cand of lst) if (!used.has(cand)) { nsi = cand; pt = segs[cand][1]; break; }
      if (nsi < 0) {
        const lst2 = ends.get(endKey);
        if (lst2) for (const cand of lst2) if (!used.has(cand)) { nsi = cand; pt = segs[cand][0]; break; }
      }
      if (nsi < 0) break;
      used.add(nsi);
      poly.push(pt);
    }
    if (closed && poly.length >= 10) {
      // шумовые петли (обрывки) — отбросить по bbox
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const p of poly) {
        if (p[0] < bx0) bx0 = p[0];
        if (p[1] < by0) by0 = p[1];
        if (p[0] > bx1) bx1 = p[0];
        if (p[1] > by1) by1 = p[1];
      }
      if (bx1 - bx0 > 0.25 || by1 - by0 > 0.25) loops.push(poly);
    }
  }

  // фильтр выбросов: точки контура сидят на изолинии (F2 ≈ 0.5)
  const sampleF2 = (px, py) => {
    const gx = (px - minX) / STEP, gy = (py - minY) / STEP;
    const ix = Math.max(0, Math.min(nx - 2, Math.floor(gx)));
    const iy = Math.max(0, Math.min(ny - 2, Math.floor(gy)));
    const fx = Math.max(0, Math.min(1, gx - ix)), fy = Math.max(0, Math.min(1, gy - iy));
    const a = F2[iy * nx + ix], b = F2[iy * nx + ix + 1];
    const c = F2[(iy + 1) * nx + ix + 1], d = F2[(iy + 1) * nx + ix];
    return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + d * (1 - fx) * fy + c * fx * fy;
  };
  const cleaned = [];
  for (const pts of loops) {
    const kept = pts.filter((p) => { const v = sampleF2(p[0], p[1]); return v > 0.42 && v < 0.58; });
    cleaned.push(kept.length >= 10 ? kept : pts);
  }

  // Chaikin ×2 — скругления всех углов
  const result = [];
  for (const pts of cleaned) {
    let cur = pts;
    for (let it = 0; it < 2; it++) {
      const out = new Array(cur.length * 2);
      for (let i = 0; i < cur.length; i++) {
        const a = cur[i], b = cur[(i + 1) % cur.length];
        out[i * 2] = [a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25];
        out[i * 2 + 1] = [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75];
      }
      cur = out;
    }
    result.push(cur);
  }
  return result;
}

// Прогрев JIT при загрузке модуля: сборки на мини-зоне И на реалистичном
// размере сетки (~10 м, как зона бюджета 4) компилируют и оптимизируют
// горячие циклы (сканлайн → морфология → blur → marching squares → Chaikin),
// чтобы первая РЕАЛЬНАЯ сборка после пуша не платила за интерпретатор.
// Чистая функция без DOM — побочных эффектов нет.
try {
  const warm = [
    [{ x: 0, y: 0, r: 0.9 }, { x: 1.5, y: 0, r: 0.9 }, { x: 0.7, y: 1.2, r: 0.9 }],
    [{ x: 0, y: 0, r: 2.0 }, { x: 1.8, y: 0.9, r: 1.2 }, { x: -1.4, y: 1.1, r: 1.0 }],
  ];
  for (let i = 0; i < 2; i++) {
    buildZoneOutline(warm[i], i === 1 ? [{ x: 0.3, y: 0.4 }] : [], DEFAULT_HOLE_R);
  }
  // реалистичный размер: доминирующий стартовый диск r≈4.85 +boundary-диски
  const big = [{ x: 7, y: 7, r: 4.85 }];
  for (let a = 0; a < 24; a++) {
    const ang = a * Math.PI / 12;
    big.push({ x: 7 + Math.cos(ang) * 3.7, y: 7 + Math.sin(ang) * 3.7, r: 1.2 });
  }
  const bigHoles = [];
  for (let i = 0; i < 12; i++) bigHoles.push({ x: 4.5 + (i % 4) * 0.8, y: 9.5 + Math.floor(i / 4) * 0.8 });
  buildZoneOutline(big, bigHoles, DEFAULT_HOLE_R);
} catch {
  // прогрев не влияет на корректность: любая ошибка здесь — только потеря
  // оптимизации первой сборки
}
