// =============================================================
// DivOS — силуэты препятствий и площадок прыжка/лазания (метры на поле).
// Общий источник для дырок контура (zoneOutline) и 3D-подсветки (view3d).
// Чистый модуль без THREE/DOM — тестируется из Node.
// =============================================================
import { footHoleSpec, platformSpecForTile } from './propFootprint.js';
import { gridLoops } from './zoneMarching.js';

/** Радиус круглой дырки по умолчанию (C# Navigation.HoleR). */
export const DEFAULT_BLOCK_HOLE_R = 0.62;

/** Знаковая площадь замкнутой петли [x, y]. */
export function signedArea(lp) {
  let s = 0;
  for (let i = 0; i < lp.length; i++) {
    const a = lp[i], b = lp[(i + 1) % lp.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/** Точка [x, y] внутри замкнутой петли (ray casting). */
export function pointInLoop(p, lp) {
  let inside = false;
  for (let i = 0, j = lp.length - 1; i < lp.length; j = i++) {
    const xi = lp[i][0], yi = lp[i][1], xj = lp[j][0], yj = lp[j][1];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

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

/** Цепочка направленных рёбер границы клеток в целочисленной сетке (углы (x,y)). */
function cellBoundaryEdges(cells) {
  const inside = new Set((cells || []).map((c) => `${c.x},${c.y}`));
  const edges = [];
  for (const key of inside) {
    const [x, y] = key.split(',').map(Number);
    if (!inside.has(`${x},${y - 1}`)) edges.push([[x, y], [x + 1, y]]);
    if (!inside.has(`${x + 1},${y}`)) edges.push([[x + 1, y], [x + 1, y + 1]]);
    if (!inside.has(`${x},${y + 1}`)) edges.push([[x + 1, y + 1], [x, y + 1]]);
    if (!inside.has(`${x - 1},${y}`)) edges.push([[x, y + 1], [x, y]]);
  }
  return { inside, edges };
}

/**
 * Контур объединения клеток (граница множества) — замкнутые полилинии в
 * координатах поля (угол клетки (x,y) ↔ поле (x±0.5)).
 */
export function cellsOutline(cells) {
  const { inside, edges } = cellBoundaryEdges(cells);
  if (!inside.size) return [];
  const from = new Map();
  edges.forEach(([a], i) => {
    const k = `${a[0]},${a[1]}`;
    if (!from.has(k)) from.set(k, []);
    from.get(k).push(i);
  });
  const used = new Uint8Array(edges.length);
  const loops = [];
  for (let i = 0; i < edges.length; i++) {
    if (used[i]) continue;
    const loop = [];
    const start = edges[i][0];
    let cur = i;
    for (let guard = 0; cur !== undefined && !used[cur] && guard <= edges.length; guard++) {
      used[cur] = 1;
      loop.push([edges[cur][0][0] - 0.5, edges[cur][0][1] - 0.5]);
      const pt = edges[cur][1];
      if (pt[0] === start[0] && pt[1] === start[1]) break;
      const cands = (from.get(`${pt[0]},${pt[1]}`) || []).filter((e) => !used[e]);
      if (!cands.length) { cur = undefined; break; }
      if (cands.length === 1) { cur = cands[0]; continue; }
      const dx0 = pt[0] - edges[cur][0][0], dy0 = pt[1] - edges[cur][0][1];
      let best = cands[0], bestScore = -Infinity;
      for (const e of cands) {
        const dx = edges[e][1][0] - pt[0], dy = edges[e][1][1] - pt[1];
        const score = (dx0 * dy - dy0 * dx) * 4 + (dx0 * dx + dy0 * dy);
        if (score > bestScore) { bestScore = score; best = e; }
      }
      cur = best;
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** Рёбра границы объединения клеток в координатах поля (единичной длины). */
export function cellsBoundaryEdges(cells) {
  return cellBoundaryEdges(cells).edges
    .map(([a, b]) => [[a[0] - 0.5, a[1] - 0.5], [b[0] - 0.5, b[1] - 0.5]]);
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
  const cum = cumulativeLengths(P);
  const total = cum[n];
  if (!(total > 1e-9)) return P.slice();
  return sampleByArc(P, cum, total, Math.max(8, Math.round(total / spacing)));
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
  const r2max = (sigma * 2.5) ** 2;
  const twoSigma2 = 2 * sigma * sigma;
  for (let j = 0; j < ny; j++) {
    const py = minY + j * step;
    for (let i = 0; i < nx; i++) {
      const px = minX + i * step;
      // Гауссово размытие заполненности: f ≈ 1 в глубине области, 0.5 на
      // границе (±σ) — ступени клеток исчезают, углы округляются.
      let v = 0;
      for (const c of C) {
        const dx = px - c.x, dy = py - c.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= r2max) v += Math.exp(-d2 / twoSigma2);
      }
      f[j * nx + i] = v;
    }
  }
  return gridLoops(f, nx, ny, { minX, minY, step, iso, minPoints: 4 });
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
  const cum = cumulativeLengths(P);
  const total = cum[count];
  if (!(total > 1e-9)) return P.slice();
  return sampleByArc(P, cum, total, n);
}

/** Накопленные длины дуг замкнутой полилинии (длина = count + 1, конец = периметр). */
function cumulativeLengths(P) {
  const n = P.length;
  const cum = [0];
  for (let i = 0; i < n; i++) {
    const a = P[i], b = P[(i + 1) % n];
    cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  return cum;
}

/**
 * Сэмплирование замкнутой ломаной по накопленной длине дуги:
 * `count` равномерных точек строго внутри периметра.
 */
export function sampleByArc(P, cum, total, count) {
  const n = P.length;
  const out = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const d = Math.min((k * total) / count, total - 1e-9);
    while (j < n - 1 && cum[j + 1] < d) j++;
    const a = P[j], b = P[(j + 1) % n];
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
