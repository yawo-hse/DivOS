// =============================================================
// DivOS — силуэты препятствий и площадок прыжка/лазания (метры на поле).
// Общий источник для дырок контура (zoneOutline) и 3D-подсветки (view3d).
// Чистый модуль без THREE/DOM — тестируется из Node.
// =============================================================
import { footHoleSpec, platformSpecForTile } from './propFootprint.js';

/** Радиус круглой дырки по умолчанию (C# Navigation.HoleR). */
export const DEFAULT_BLOCK_HOLE_R = 0.62;

function sdRoundBox(px, py, hx, hy, r) {
  const qx = Math.abs(px) - hx + r;
  const qy = Math.abs(py) - hy + r;
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
}

function sdBox(px, py, hx, hy) {
  const qx = Math.abs(px) - hx;
  const qy = Math.abs(py) - hy;
  return Math.max(qx, qy);
}

/** Положительное значение — точка внутри «дырки» (вырезается из зоны). */
export function holeField(h, px, py) {
  if (!h) return 0;
  const kind = h.kind || 'circle';
  const lx = px - h.x;
  const ly = py - h.y;
  if (kind === 'roundRect') {
    return -(sdRoundBox(lx, ly, h.halfW, h.halfH, h.cornerR ?? 0));
  }
  if (kind === 'square') {
    return -(sdBox(lx, ly, h.halfW, h.halfH));
  }
  const r = h.r ?? DEFAULT_BLOCK_HOLE_R;
  return r - Math.hypot(lx, ly);
}

export function holeInside(h, px, py) {
  return holeField(h, px, py) > 0;
}

/**
 * Дырка в контуре хода под клетку/врага (центр клетки = целое bx, by на поле).
 * @param {object|null} tile — config TILES.*
 * @param {{enemy?: boolean, leak?: boolean}} flags
 */
export function holeForTile(tile, bx, by, flags = {}) {
  const cx = bx;
  const cy = by;
  if (flags.enemy) {
    return { x: cx, y: cy, kind: 'circle', r: 0.35 };
  }
  if (flags.leak) {
    return { x: cx, y: cy, kind: 'circle', r: DEFAULT_BLOCK_HOLE_R };
  }
  const foot = footHoleSpec(tile);
  if (foot) return { x: cx, y: cy, ...foot };
  return { x: cx, y: cy, kind: 'circle', r: DEFAULT_BLOCK_HOLE_R };
}

/** Форма площадки наверху jump/climb (board-координаты, центр клетки bx,by). */
export function platformSpec(tile) {
  return platformSpecForTile(tile);
}

/** Площадки прыжка для zoneAllows (паритет C# LandingPads). */
export function landingPadsFromJumpCells(cells, getTile) {
  const out = [];
  for (const c of cells || []) {
    const tile = getTile(c.x, c.y);
    if (!tile?.jumpable) continue;
    out.push({ x: c.x, y: c.y, ...platformSpecForTile(tile) });
  }
  return out;
}

/** Площадки лазания в зоне хода (паритет C# LandingPads для climb). */
export function landingPadsFromClimbCells(cells, getTile) {
  const out = [];
  for (const c of cells || []) {
    const tile = getTile(c.x, c.y);
    if (!tile) continue;
    out.push({ x: c.x, y: c.y, ...platformSpecForTile(tile) });
  }
  return out;
}

export function landingPadsFromHoleDtos(dtos) {
  return (dtos || []).map((h) => ({
    x: h.x, y: h.y, kind: h.kind, r: h.r,
    halfW: h.halfW, halfH: h.halfH, cornerR: h.cornerR,
  }));
}

/** Замкнутая полилиния контура площадки в координатах поля. */
export function platformLoop(cx, cy, spec, seg = 28) {
  const kind = spec.kind || 'circle';
  if (kind === 'circle') {
    const r = spec.r ?? 0.36;
    const pts = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return pts;
  }
  const hw = spec.halfW ?? 0.41;
  const hh = spec.halfH ?? 0.41;
  const cr = Math.min(spec.cornerR ?? 0.05, hw, hh);
  const pts = [];
  const push = (x, y) => pts.push([x, y]);
  const edgeSeg = Math.max(2, Math.floor(seg / 8));
  const arcSeg = Math.max(4, Math.floor(seg / 4));
  const arc = (ox, oy, a0, a1) => {
    for (let i = 0; i <= arcSeg; i++) {
      const a = a0 + (a1 - a0) * (i / arcSeg);
      push(ox + Math.cos(a) * cr, oy + Math.sin(a) * cr);
    }
  };
  for (let i = 0; i <= edgeSeg; i++) push(cx + hw, cy - hh + cr + ((2 * (hh - cr)) * i) / edgeSeg);
  arc(cx + hw - cr, cy + hh - cr, 0, Math.PI / 2);
  for (let i = 0; i <= edgeSeg; i++) push(cx + hw - cr - ((2 * (hw - cr)) * i) / edgeSeg, cy + hh);
  arc(cx - hw + cr, cy + hh - cr, Math.PI / 2, Math.PI);
  for (let i = 0; i <= edgeSeg; i++) push(cx - hw, cy + hh - cr - ((2 * (hh - cr)) * i) / edgeSeg);
  arc(cx - hw + cr, cy - hh + cr, Math.PI, Math.PI * 1.5);
  for (let i = 0; i <= edgeSeg; i++) push(cx - hw + cr + ((2 * (hw - cr)) * i) / edgeSeg, cy - hh);
  arc(cx + hw - cr, cy - hh + cr, Math.PI * 1.5, Math.PI * 2);
  return pts;
}

/** Площадка заливки: Shape-подобный контур для триангуляции (Vector2 list в board XY). */
export function platformFillContour(cx, cy, spec) {
  return platformLoop(cx, cy, spec, 32);
}
/**
 * Контур объединения клеток (граница множества) — замкнутые полилинии в
 * координатах поля (угол клетки (x,y) ↔ поле (x±0.5)). Дырки и диагональные
 * касания дают отдельные петли — корректно для ленты и even-odd.
 */
export function cellsOutline(cells) {
  const inside = new Set((cells || []).map((c) => `${c.x},${c.y}`));
  if (!inside.size) return [];
  // Направленные рёбра границы (обход CCW: внутренность слева).
  const edges = [];
  const from = new Map();
  const push = (a, b) => {
    const i = edges.length;
    edges.push([a, b]);
    const k = `${a[0]},${a[1]}`;
    if (!from.has(k)) from.set(k, []);
    from.get(k).push(i);
  };
  for (const key of inside) {
    const [x, y] = key.split(',').map(Number);
    if (!inside.has(`${x},${y - 1}`)) push([x, y], [x + 1, y]);
    if (!inside.has(`${x + 1},${y}`)) push([x + 1, y], [x + 1, y + 1]);
    if (!inside.has(`${x},${y + 1}`)) push([x + 1, y + 1], [x, y + 1]);
    if (!inside.has(`${x - 1},${y}`)) push([x, y + 1], [x, y]);
  }
  const used = new Array(edges.length).fill(false);
  const loops = [];
  for (let i = 0; i < edges.length; i++) {
    if (used[i]) continue;
    const loop = [];
    const start = edges[i][0];
    let cur = i;
    let guard = 0;
    while (cur !== undefined && !used[cur] && guard++ <= edges.length) {
      used[cur] = true;
      loop.push([edges[cur][0][0] - 0.5, edges[cur][0][1] - 0.5]); // угол → поле
      const pt = edges[cur][1];
      if (pt[0] === start[0] && pt[1] === start[1]) break;
      const k = `${pt[0]},${pt[1]}`;
      const cands = (from.get(k) || []).filter((e) => !used[e]);
      if (!cands.length) { cur = undefined; break; }
      cur = cands.length === 1
        ? cands[0]
        : pickBranchEdge({ d: [pt[0] - edges[cur][0][0], pt[1] - edges[cur][0][1]], p: pt }, cands, edges);
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/**
 * Выбор продолжения в вершине ветвления (диагональное касание областей):
 * «объятие внутренности» — сначала максимальный поворот ВПРАВО (cross,
 * внутренность справа при обходе), при равенстве — «прямо» вместо разворота
 * (dot). Иначе порядок вставки клеток может слить контуры двух областей
 * через общую вершину (ложный мост в ленте зоны) или оставить разрыв.
 */
function pickBranchEdge(din, candEdges, edges) {
  let best = candEdges[0];
  let bestScore = -Infinity;
  for (const e of candEdges) {
    const [bx, by] = edges[e][1]; // конец кандидата (старт равен текущей точке)
    const dx = bx - din.p[0], dy = by - din.p[1];
    const cross = din.d[0] * dy - din.d[1] * dx; // поворот (y-down)
    const dot = din.d[0] * dx + din.d[1] * dy;   // прямо лучше разворота
    const score = cross * 4 + dot;
    if (score > bestScore) { bestScore = score; best = e; }
  }
  return best;
}

/**
 * Рёбра границы объединения клеток (в координатах поля, единичной длины):
 * каждое ребро — сторона клетки, не имеющей соседа с той стороны. Контур
 * из рёбер не зависит от трассировки петель — «длинных» или перпендикулярных
 * друг другу сегментов не бывает по построению.
 */
export function cellsBoundaryEdges(cells) {
  const inside = new Set((cells || []).map((c) => `${c.x},${c.y}`));
  const edges = [];
  for (const key of inside) {
    const [x, y] = key.split(',').map(Number);
    if (!inside.has(`${x},${y - 1}`)) edges.push([[x, y], [x + 1, y]]);
    if (!inside.has(`${x + 1},${y}`)) edges.push([[x + 1, y], [x + 1, y + 1]]);
    if (!inside.has(`${x},${y + 1}`)) edges.push([[x + 1, y + 1], [x, y + 1]]);
    if (!inside.has(`${x - 1},${y}`)) edges.push([[x, y + 1], [x, y]]);
  }
  return edges.map(([a, b]) => [[a[0] - 0.5, a[1] - 0.5], [b[0] - 0.5, b[1] - 0.5]]);
}

/**
 * Сглаживание замкнутой полилинии (Chaikin, срезание углов): ступенчатый
 * контур клеточной зоны превращается в плавную дугу, как кольцо классической
 * зоны. Точки остаются внутри выпуклой оболочки исходного контура.
 */
export function smoothClosedLoop(pts, iterations = 2) {
  let cur = (pts || []).map((p) => [p[0], p[1]]);
  if (cur.length < 3) return cur;
  for (let it = 0; it < iterations; it++) {
    const n = cur.length;
    const next = [];
    for (let i = 0; i < n; i++) {
      const a = cur[i], b = cur[(i + 1) % n];
      next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
      next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    cur = next;
  }
  return cur;
}

/**
 * Равномерная передискретизация замкнутой полилинии по длине дуги:
 * якоря для сплайна через равные интервалы — мелкие ступени (< spacing)
 * в якоря не попадают и исчезают из итоговой кривой.
 */
export function resampleClosedLoop(pts, spacing) {
  const P = pts || [];
  const n = P.length;
  if (n < 3 || !(spacing > 0)) return P.slice();
  const cum = [0];
  for (let i = 0; i < n; i++) {
    const a = P[i], b = P[(i + 1) % n];
    cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[n];
  if (!(total > 1e-9)) return P.slice();
  const count = Math.max(8, Math.round(total / spacing));
  const out = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const d = Math.min(k * total / count, total - 1e-9); // строго внутри периметра
    while (j < n - 1 && cum[j + 1] < d) j++;
    const a = P[j], b = P[(j + 1) % n];
    const segLen = cum[j + 1] - cum[j];
    const t = segLen > 1e-9 ? Math.min(1, Math.max(0, (d - cum[j]) / segLen)) : 0;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

/**
 * Замкнутый Catmull-Rom сплайн через якоря: C1-гладкая дуга, проходящая
 * через опорные точки (форма сохраняется, ступени сглаживаются).
 */
export function splineClosedLoop(anchors, samplesPerSeg = 6) {
  const P = anchors || [];
  const n = P.length;
  if (n < 4) return P.slice();
  const out = [];
  for (let i = 0; i < n; i++) {
    const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    for (let j = 0; j < samplesPerSeg; j++) {
      const t = j / samplesPerSeg, t2 = t * t, t3 = t2 * t;
      out.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  return out;
}

/**
 * Гладкая граница области из клеток: marching squares по полю
 * «конусов» (f(p) = max по клеткам 1 − d/reach, изолиния iso).
 * Клеточная квантованность сглаживается ядром (волны-«лепестки»
 * периодом ~1 м исчезают), граница честна в пределах ~полклетки.
 * Возвращает замкнутые петли в координатах поля (как cellsOutline).
 */
export function regionLoops(cells, { step = 0.25, iso = 0.5, sigma = 0.4, margin = 1.6 } = {}) {
  const C = cells || [];
  if (!C.length) return [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of C) {
    minX = Math.min(minX, c.x - 0.5); maxX = Math.max(maxX, c.x + 0.5);
    minY = Math.min(minY, c.y - 0.5); maxY = Math.max(maxY, c.y + 0.5);
  }
  minX -= margin; minY -= margin; maxX += margin; maxY += margin;
  const nx = Math.max(2, Math.ceil((maxX - minX) / step) + 1);
  const ny = Math.max(2, Math.ceil((maxY - minY) / step) + 1);
  const f = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const py = minY + j * step;
    for (let i = 0; i < nx; i++) {
      const px = minX + i * step;
      // Гауссово размытие заполненности: f ≈ 1 в глубине области, 0.5 на
      // границе (±σ) — скалиопы клеточных ступеней исчезают, углы округляются
      // (визуально как идеальный круг классической зоны, но по форме зоны).
      let v = 0;
      const r2max = (sigma * 2.5) ** 2;
      for (const c of C) {
        const dx = px - c.x, dy = py - c.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2max) continue;
        v += Math.exp(-d2 / (2 * sigma * sigma));
      }
      f[j * nx + i] = v;
    }
  }
  // Сегменты marching squares (16 случаев, седла — по среднему центра).
  const segs = [];
  const lerp = (x0, y0, v0, x1, y1, v1) => {
    const t = (iso - v0) / (v1 - v0);
    return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
  };
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = f[j * nx + i], b = f[j * nx + i + 1], c = f[(j + 1) * nx + i + 1], d = f[(j + 1) * nx + i];
      const x0 = minX + i * step, y0 = minY + j * step, x1 = x0 + step, y1 = y0 + step;
      const idx = (a > iso ? 8 : 0) | (b > iso ? 4 : 0) | (c > iso ? 2 : 0) | (d > iso ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      // Точки на рёбрах квада: top(t), right(r), bottom(b), left(l)
      const t = () => lerp(x0, y0, a, x1, y0, b);
      const r = () => lerp(x1, y0, b, x1, y1, c);
      const btm = () => lerp(x1, y1, c, x0, y1, d);
      const l = () => lerp(x0, y1, d, x0, y0, a);
      const add = (p, q) => segs.push([p, q]);
      switch (idx) {
        case 1: case 14: add(l(), btm()); break;
        case 2: case 13: add(btm(), r()); break;
        case 3: case 12: add(l(), r()); break;
        case 4: case 11: add(t(), r()); break;
        case 6: case 9: add(t(), btm()); break;
        case 7: case 8: add(l(), t()); break;
        case 5: {
          const centerAvg = (a + b + c + d) / 4;
          if (centerAvg > iso) { add(l(), t()); add(btm(), r()); }
          else { add(l(), btm()); add(t(), r()); }
          break;
        }
        case 10: {
          const centerAvg = (a + b + c + d) / 4;
          if (centerAvg > iso) { add(l(), btm()); add(t(), r()); }
          else { add(l(), t()); add(btm(), r()); }
          break;
        }
      }
    }
  }
  // Ориентация сегментов по полю: «внутри» (выше iso) слева от a→b.
  // Кейсы таблицы сами по себе не согласованы — на общем ребре оба квадa
  // могли отдавать перекрёсток «концом», и цепь рвалась. Нормализация делает
  // сборку петель замкнутой гарантированно.
  const sample = (x, y) => {
    const gx = Math.max(0, Math.min(nx - 1.001, (x - minX) / step));
    const gy = Math.max(0, Math.min(ny - 1.001, (y - minY) / step));
    const i = Math.floor(gx), j = Math.floor(gy);
    const tx = gx - i, ty = gy - j;
    return (f[j * nx + i] * (1 - tx) + f[j * nx + i + 1] * tx) * (1 - ty)
      + (f[(j + 1) * nx + i] * (1 - tx) + f[(j + 1) * nx + i + 1] * tx) * ty;
  };
  const eps = step * 0.05;
  for (let i = 0; i < segs.length; i++) {
    const [a, b] = segs[i];
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    // «Лево» от направления в y-down координатах: (dy, -dx).
    const lx = mx + dy * eps, ly = my - dx * eps;   // кандидат «внутри слева»
    const rx = mx - dy * eps, ry = my + dx * eps;   // справа
    if (sample(lx, ly) < sample(rx, ry)) segs[i] = [b, a]; // внутри должно быть слева
  }
  // Сборка сегментов в замкнутые петли.
  const key = (p) => `${Math.round(p[0] * 1000)}|${Math.round(p[1] * 1000)}`;
  const from = new Map();
  segs.forEach(([a, b], i) => {
    const k = key(a);
    if (!from.has(k)) from.set(k, []);
    from.get(k).push(i);
  });
  const used = new Array(segs.length).fill(false);
  const loops = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    const loop = [];
    let cur = i;
    let guard = 0;
    while (cur !== undefined && !used[cur] && guard++ <= segs.length) {
      used[cur] = true;
      const [a, b] = segs[cur];
      loop.push([a[0], a[1]]);
      const k = key(b);
      if (k === key(segs[i][0])) break;
      const cands = (from.get(k) || []).filter((e) => !used[e]);
      cur = cands.length ? cands[0] : undefined;
    }
    if (loop.length >= 4) loops.push(loop);
  }
  return loops;
}

/**
 * Taubin-сглаживание замкнутой полилинии (λ/μ): убирает высокочастотные
 * скалиопы (период ~1 м), сохраняя форму без усадки (λ > 0, μ < 0).
 */
export function taubinSmoothClosedLoop(pts, iterations = 12, lambda = 0.6, mu = -0.53) {
  let cur = (pts || []).map((p) => [p[0], p[1]]);
  const n = cur.length;
  if (n < 6) return cur;
  for (let it = 0; it < iterations; it++) {
    const k = it % 2 === 0 ? lambda : mu;
    const next = new Array(n);
    for (let i = 0; i < n; i++) {
      const p = cur[i], a = cur[(i - 1 + n) % n], b = cur[(i + 1) % n];
      next[i] = [
        p[0] + k * 0.5 * (a[0] + b[0] - 2 * p[0]),
        p[1] + k * 0.5 * (a[1] + b[1] - 2 * p[1]),
      ];
    }
    cur = next;
  }
  return cur;
}

/**
 * Передискретизация замкнутой полилинии ровно в N точек по длине дуги
 * (для спектральной фильтрации: равномерный шаг — строго периодический
 * сигнал, DFT корректен).
 */
export function resampleClosedLoopN(pts, n = 256) {
  const P = pts || [];
  const count = P.length;
  if (count < 3 || !(n >= 8)) return P.slice();
  const cum = [0];
  for (let i = 0; i < count; i++) {
    const a = P[i], b = P[(i + 1) % count];
    cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[count];
  if (!(total > 1e-9)) return P.slice();
  const out = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const d = Math.min(k * total / n, total - 1e-9);
    while (j < count - 1 && cum[j + 1] < d) j++;
    const a = P[j], b = P[(j + 1) % count];
    const segLen = cum[j + 1] - cum[j];
    const t = segLen > 1e-9 ? Math.min(1, Math.max(0, (d - cum[j]) / segLen)) : 0;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

/**
 * Низкочастотная фильтрация замкнутой кривой (DFT, первые keep гармоник):
 * убивает ВСЕ высокочастотные волны (клеточные ступени, алиасинг сглаживания)
 * разом; крупные заливы/мысы (период ≥ периметр/keep) сохраняются. Кривая
 * остаётся замкнутой и проходит «по среднему» исходной границы.
 */
export function lowPassClosedLoop(pts, keep = 10) {
  const P = pts || [];
  const n = P.length;
  if (n < 8) return P.slice();
  const K = Math.max(1, Math.min(keep, Math.floor(n / 3)));
  const out = [];
  for (let i = 0; i < n; i++) {
    let x = 0, y = 0;
    for (let k = 0; k <= K; k++) {
      // косинусная/синусная проекции гармоник k (вес ×2 для k>0: −K..K без нуля)
      let cx = 0, sx = 0, cy = 0, sy = 0;
      for (let j = 0; j < n; j++) {
        const ph = (2 * Math.PI * k * j) / n;
        const c = Math.cos(ph), sn = Math.sin(ph);
        cx += P[j][0] * c; sx += P[j][0] * sn;
        cy += P[j][1] * c; sy += P[j][1] * sn;
      }
      cx /= n; sx /= n; cy /= n; sy /= n;
      const ph = (2 * Math.PI * k * i) / n;
      const w = k === 0 ? 1 : 2;
      x += w * (cx * Math.cos(ph) + sx * Math.sin(ph));
      y += w * (cy * Math.cos(ph) + sy * Math.sin(ph));
    }
    out.push([x, y]);
  }
  return out;
}

/**
 * Драпировка треугольника заливки по рельефу: рекурсивное разбиение на 4
 * (середины рёбер), пока максимальное ребро > step. Длинная хорда плоской
 * грани срезает горб кусочно-билинейной поверхности — заливка проваливается
 * под землю (тёмные угловатые пятна внутри зоны, границы = рёбра грани).
 * Возвращает плоский массив [x, y, h, …] вершин подтриугольников; высота
 * каждой вершины = liftAt(x, y) (отрисованная поверхность + подъём).
 */
export function drapeTriangle(a, b, c, liftAt, step = 0.55, depthMax = 4) {
  const out = [];
  const rec = (p, q, r, depth) => {
    const maxEdge = Math.max(
      Math.hypot(q[0] - p[0], q[1] - p[1]),
      Math.hypot(r[0] - q[0], r[1] - q[1]),
      Math.hypot(p[0] - r[0], p[1] - r[1]),
    );
    if (depth >= depthMax || maxEdge <= step) {
      for (const v of [p, q, r]) out.push(v[0], v[1], liftAt(v[0], v[1]));
      return;
    }
    const mid = (u, v) => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
    const pq = mid(p, q), qr = mid(q, r), rp = mid(r, p);
    rec(p, pq, rp, depth + 1);
    rec(pq, q, qr, depth + 1);
    rec(rp, qr, r, depth + 1);
    rec(pq, qr, rp, depth + 1);
  };
  rec(a, b, c, 0);
  return out;
}
