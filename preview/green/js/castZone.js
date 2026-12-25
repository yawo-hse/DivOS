// =============================================================
// DivOS — контур «зоны каста» (дальность заклинания в метрах).
//
// Правило живёт в C# (Combat.PlanCast: евклид от точки стояния кастера
// до точки клика ≤ Range м; клетка должна быть на карте). Ядро шлёт в
// снимке круг CastZone {cx, cy, r} (Combat.CastZone); здесь — только
// геометрия контура: окружность ∩ прямоугольник карты (клетки центрами
// в целых координатах: поле [−½, W−½] × [−½, H−½]).
//
// Модуль ЧИСТЫЙ (без THREE/DOM) — тестируется в Node.
// =============================================================

/** Окружность (cx, cy, r) как замкнутая полилиния из n точек (против часовой в координатах поля). */
export function circleLoop(cx, cy, r, n = 160) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

/** Отсечение выпуклого многоугольника прямоугольником (Сазерленд — Ходжмен). */
export function clipToRect(poly, x0, y0, x1, y1) {
  const edges = [
    (p) => p[0] >= x0, (p) => p[0] <= x1, (p) => p[1] >= y0, (p) => p[1] <= y1,
  ];
  const cut = [
    (a, b) => { const t = (x0 - a[0]) / (b[0] - a[0]); return [x0, a[1] + (b[1] - a[1]) * t]; },
    (a, b) => { const t = (x1 - a[0]) / (b[0] - a[0]); return [x1, a[1] + (b[1] - a[1]) * t]; },
    (a, b) => { const t = (y0 - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, y0]; },
    (a, b) => { const t = (y1 - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, y1]; },
  ];
  let out = poly;
  for (let e = 0; e < 4 && out.length; e++) {
    const inside = edges[e];
    const src = out; out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[i], b = src[(i + 1) % src.length];
      const ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(cut[e](a, b));
    }
  }
  return out;
}

/**
 * Контур зоны каста: окружность радиуса r вокруг (cx, cy), обрезанная
 * картой w×h. Пустой массив — зоны нет.
 * @returns {Array<Array<[number, number]>>} петли (одна) в координатах поля
 */
export function castZoneLoops(zone, w, h, n = 160) {
  if (!zone || !(zone.r > 0) || !Number.isFinite(zone.cx) || !Number.isFinite(zone.cy)) return [];
  const loop = clipToRect(circleLoop(zone.cx, zone.cy, zone.r, n), -0.5, -0.5, w - 0.5, h - 0.5);
  return loop.length >= 3 ? [loop] : [];
}
