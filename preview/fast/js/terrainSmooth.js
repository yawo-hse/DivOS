// ============================================================
// Сглаживание рельефа (визуальный слой): билинейные углы поверх
// ступеней ElevM. Логика остаётся ступенчатой (ElevM в центре
// клетки), геометрия/стопы интерполируются между углами сетки.
// Угол (cx,cy) = среднее «базы» (FLOOR_TOP + elevM) 4 смежных
// клеток → внутренность плато точна, границы дают склон.
// ============================================================
import { FLOOR_TOP_M } from './scale.js';

/** Сетка углов (w+1)×(h+1) из elevAt(x,y) → метры рельефа клетки.
 * Клетки за краем карты считаются плоской землёй (elev 0) — иначе кромка
 * у рельефа вблизи границы искусственно вздыбливается (усреднение по
 * урезанному множеству). */
export function cornerHeights(w, h, elevAt) {
  const g = new Float64Array((w + 1) * (h + 1));
  for (let cy = 0; cy <= h; cy++) {
    for (let cx = 0; cx <= w; cx++) {
      let sum = 0;
      for (const [ox, oy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
        const gx = cx + ox, gy = cy + oy;
        const elev = (gx < 0 || gy < 0 || gx >= w || gy >= h) ? 0 : elevAt(gx, gy);
        sum += FLOOR_TOP_M + elev;
      }
      g[cy * (w + 1) + cx] = sum / 4;
    }
  }
  return g;
}

/** Высота угла с клампом индексов (края карты тянутся внутрь). */
export function cornerHeightAt(g, w, h, cx, cy) {
  const x = Math.max(0, Math.min(w, cx));
  const y = Math.max(0, Math.min(h, cy));
  return g[y * (w + 1) + x];
}

/** Нормаль угла: центральные разности сетки (гладкое затенение склонов). */
export function cornerNormalAt(g, w, h, cx, cy) {
  const hl = cornerHeightAt(g, w, h, cx - 1, cy);
  const hr = cornerHeightAt(g, w, h, cx + 1, cy);
  const hd = cornerHeightAt(g, w, h, cx, cy - 1);
  const hu = cornerHeightAt(g, w, h, cx, cy + 1);
  const len = Math.hypot(hl - hr, 2, hd - hu) || 1;
  return { x: (hl - hr) / len, y: 2 / len, z: (hd - hu) / len };
}

/** В 3×3-окрестности клетки есть рельеф (заразность сглаживания до плит). */
export function nearTerrain(x, y, w, h, elevAt) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const gx = x + dx, gy = y + dy;
      if (gx < 0 || gy < 0 || gx >= w || gy >= h) continue;
      if (elevAt(gx, gy) > 0) return true;
    }
  }
  return false;
}

/**
 * Сглаженная поверхность пола в дробных координатах клетки (билинейная
 * интерполяция углов). null — вне сетки/рельефа нет (стопы по логике).
 */
export function smoothSurfaceY(grid, x, y) {
  if (!grid) return null;
  const { g, w, h } = grid;
  if (x < -0.5 || y < -0.5 || x > w + 0.5 || y > h + 0.5) return null;
  // Угол (cx,cy) стоит в поле в (cx-0.5, cy-0.5): клетка под точкой —
  // floor(p + 0.5), доля внутри клетки — p - (cell - 0.5). Смещение обязано
  // совпадать с _rebuildSlabs (углы квадов = CH(x..x+1)), иначе стопы
  // «плывут» на полклетки относительно видимой поверхности.
  const cx = Math.min(w, Math.max(0, Math.floor(x + 0.5)));
  const cy = Math.min(h, Math.max(0, Math.floor(y + 0.5)));
  const tx = Math.min(1, Math.max(0, x - (cx - 0.5)));
  const ty = Math.min(1, Math.max(0, y - (cy - 0.5)));
  const h00 = cornerHeightAt(g, w, h, cx, cy);
  const h10 = cornerHeightAt(g, w, h, cx + 1, cy);
  const h01 = cornerHeightAt(g, w, h, cx, cy + 1);
  const h11 = cornerHeightAt(g, w, h, cx + 1, cy + 1);
  return (h00 * (1 - tx) + h10 * tx) * (1 - ty) + (h01 * (1 - tx) + h11 * tx) * ty;
}

/**
 * ЕДИНЫЙ ВЛАДЕЛЕЦ сглаженной сетки мира (ч.4 саги «Свободный мир» —
 * переезд из визуального слоя view3d в общий модуль): строит и кеширует
 * сетку на world (world._smoothGrid), валидирует по сигнатуре elevM всех
 * клеток. Все потребители поверхности — рендер (view3d), стопы
 * (actorFootY), обломки (debris.surfaceAt), ховер — читают ОДНУ
 * поверхность; C#-зеркало (DivOS.Core/Surface.cs) держит те же golden-значения.
 * null — рельефа нет (плоский мир: плоскость FLOOR_TOP).
 */
export function getSmoothGrid(world) {
  // Инфраструктура саги: сетка углов из ЯДРА (снапшот, Surface.CornerHeight —
  // golden-контракт с cornerHeights). Приоритет: физика/рендер живут на
  // данных ядра — двойное зеркало алгоритма исчезает (дрейф при тюнинге
  // terrainSmooth больше не требует двойных коммитов золотых значений).
  // Fallback — локальный расчёт (pure-JS режим без Core).
  const core = world?._coreHeightGrid;
  if (core?.data?.length) {
    if (world._coreGridVer === core.ver && world._coreSmoothGrid) return world._coreSmoothGrid;
    const gw = core.w, gh = core.h;
    // Формат как у cornerHeights: ПЛОСКИЙ массив, index = cy*(gw)+cx.
    const g = new Array(gw * gh);
    for (let i = 0; i < g.length; i++) g[i] = core.data[i];
    world._coreGridVer = core.ver;
    world._coreSmoothGrid = { g, w: gw - 1, h: gh - 1 };
    return world._coreSmoothGrid;
  }
  // Явно выставленная сетка сильнее отсутствия tiles (миры-стабы тестов,
  // ручные подставы): уважаем её, иначе потребители getSmoothGrid теряли бы
  // рельеф, заданный напрямую.
  if (!world || !world.tiles) return world?._smoothGrid ?? null;
  const w = world.w, h = world.h;
  let sig = `${w}|${h}`;
  let any = false;
  for (const row of world.tiles) {
    for (const t of row) {
      const e = t?.elevM || 0;
      sig += `|${e}`;
      if (e > 0) any = true;
    }
  }
  if (world._smoothGridSig === sig) return world._smoothGrid;
  world._smoothGridSig = sig;
  if (!any) {
    world._smoothGrid = null;
    return null;
  }
  const elevAt = (x, y) => (x < 0 || y < 0 || x >= w || y >= h) ? 0 : (world.get(x, y)?.elevM || 0);
  world._smoothGrid = { g: cornerHeights(w, h, elevAt), w, h };
  return world._smoothGrid;
}

/**
 * Высота ОТРИСОВАННОГО пола: пол рендерится двумя треугольниками с
 * диагональю D(0,1)–B(1,0) (как в _rebuildSlabs), а не идеальной билинейной
 * поверхностью. На изгибе диагонали разница до |hA+hC−hB−hD|/4 (~7.5 см на
 * ступени 0.3) — всё, что следует билинейной поверхности с малым лифтом
 * (кольцо ховера, стопы актёров), ныряет под землю. Единая правда для
 * визуальных посадок на рельеф; логический ElevM не трогается.
 */
export function renderedSurfaceY(grid, x, y) {
  if (!grid) return null;
  const { g, w, h } = grid;
  if (x < -0.5 || y < -0.5 || x > w + 0.5 || y > h + 0.5) return null;
  const cx = Math.min(w, Math.max(0, Math.floor(x + 0.5)));
  const cy = Math.min(h, Math.max(0, Math.floor(y + 0.5)));
  const xi = Math.min(1, Math.max(0, x - (cx - 0.5)));
  const yi = Math.min(1, Math.max(0, y - (cy - 0.5)));
  const H = (a, b) => cornerHeightAt(g, w, h, a, b);
  const hA = H(cx, cy), hB = H(cx + 1, cy), hC = H(cx + 1, cy + 1), hD = H(cx, cy + 1);
  // Треугольник A,B,D (ξ+η ≤ 1) и D,C,B (ξ+η ≥ 1) — плоскости через углы клетки.
  if (xi + yi <= 1) return hA + (hB - hA) * xi + (hD - hA) * yi;
  return hC + (hD - hC) * (1 - xi) + (hB - hC) * (1 - yi);
}
