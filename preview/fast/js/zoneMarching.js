// =============================================================
// DivOS — общий marching squares для геометрии зон (без THREE/DOM).
// Один конвейер изолинии для zoneOutline (поле растров зоны хода),
// castZone (дальность/форма эффекта) и regionLoops (сглаженный контур).
// Таблица случаев каноническая: «внутри» (v > iso) слева от a→b.
// Общие вершины на рёбрах считаются по одинаковым формулам — концы
// сегментов соседних ячеек совпадают бит-в-бит и петли замыкаются.
// =============================================================

/**
 * Изолиния F = iso на равномерной сетке nx×ny → замкнутые петли [[x, y], ...].
 * @param {Float32Array|Float64Array} F — значения сетки (по строкам y, затем x)
 * @param {number} nx,ny — размеры сетки
 * @param {{ minX?:number, minY?:number, step?:number, iso?:number, minPoints?:number }} opts
 */
export function gridLoops(F, nx, ny, opts = {}) {
  const { minX = 0, minY = 0, step = 1, iso = 0, minPoints = 3 } = opts;
  const segs = [];
  const X = (i) => minX + i * step;
  const Y = (j) => minY + j * step;
  const lerp = (p, q, a, b) => p + (q - p) * ((iso - a) / (b - a));
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = F[j * nx + i], b = F[j * nx + i + 1];
      const c = F[(j + 1) * nx + i + 1], d = F[(j + 1) * nx + i];
      const idx = (a > iso ? 1 : 0) | (b > iso ? 2 : 0) | (c > iso ? 4 : 0) | (d > iso ? 8 : 0);
      if (idx === 0 || idx === 15) continue;
      const x0 = X(i), y0 = Y(j), x1 = X(i + 1), y1 = Y(j + 1);
      const top = () => [lerp(x0, x1, a, b), y0];
      const right = () => [x1, lerp(y0, y1, b, c)];
      const bottom = () => [lerp(x0, x1, d, c), y1];
      const left = () => [x0, lerp(y0, y1, a, d)];
      const add = (p, q) => segs.push([p(), q()]);
      const centerIn = (a + b + c + d) / 4 > iso;
      switch (idx) {
        case 1: case 14: add(left, top); break;
        case 2: case 13: add(top, right); break;
        case 3: case 12: add(left, right); break;
        case 4: case 11: add(right, bottom); break;
        case 6: case 9: add(top, bottom); break;
        case 7: case 8: add(left, bottom); break;
        case 5:
          if (centerIn) { add(top, right); add(left, bottom); }
          else { add(left, top); add(right, bottom); }
          break;
        case 10:
          if (centerIn) { add(left, top); add(right, bottom); }
          else { add(top, right); add(left, bottom); }
          break;
        default: break;
      }
    }
  }
  return chainSegments(segs, minPoints);
}

/** Сборка ориентированных сегментов изолинии в замкнутые петли. */
export function chainSegments(segs, minPoints = 3) {
  const keyOf = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
  const byKey = new Map();
  segs.forEach((s, si) => {
    for (const k of [keyOf(s[0]), keyOf(s[1])]) {
      let l = byKey.get(k);
      if (!l) { l = []; byKey.set(k, l); }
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
    let closed = false;
    for (let g = 0; g <= segs.length; g++) {
      const end = poly[poly.length - 1];
      const endKey = keyOf(end);
      if (endKey === startKey) { poly.pop(); closed = true; break; }
      let next = -1;
      for (const cand of byKey.get(endKey) || []) if (!used[cand]) { next = cand; break; }
      if (next < 0) break;
      used[next] = 1;
      const s = segs[next];
      poly.push(keyOf(s[0]) === endKey ? s[1] : s[0]);
    }
    if (closed && poly.length >= minPoints) loops.push(poly);
  }
  return loops;
}
