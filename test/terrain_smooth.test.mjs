// Контракт сглаживания рельефа (terrainSmooth) + высоты мировых функций.
// Логика ступенчата (ElevM на центре клетки), визуал — билинейные углы.
import {
  cornerHeights, cornerHeightAt, cornerNormalAt, nearTerrain, smoothSurfaceY,
} from '../js/terrainSmooth.js';
import { FLOOR_TOP_M } from '../js/scale.js';
import { hoverRingHeightM, walkRibbonHeight } from '../js/world.js';
import { TILES } from '../js/config.js';
import { cellsOutline } from '../js/zoneShapes.js';
import { renderedSurfaceY } from '../js/terrainSmooth.js';
import { cellsBoundaryEdges } from '../js/zoneShapes.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

// 7×7: плато 0.3 на клетках x∈[1..4], y∈[1..4] — есть внутренние углы
// и чисто плоский дальний угол карты.
const W = 7, H = 7;
const elev = (x, y) => (x >= 1 && x <= 4 && y >= 1 && y <= 4 ? 0.3 : 0);
const grid = cornerHeights(W, H, elev);

console.log('1) cornerHeights: внутренность плато точна, граница — склон');
{
  check('угол (3,3) внутри плато = FLOOR+0.3',
    near(cornerHeightAt(grid, W, H, 3, 3), FLOOR_TOP_M + 0.3));
  check('угол (0,0) вне рельефа = FLOOR',
    near(cornerHeightAt(grid, W, H, 0, 0), FLOOR_TOP_M));
  // Кромка x=4: угол (5,2) касается клеток (4,1),(4,2) плато и 2 пустых → половина ступени.
  check('угол на кромке плато — половина склона',
    near(cornerHeightAt(grid, W, H, 5, 2), FLOOR_TOP_M + 0.15));
  // Кромка-угол (5,5): касается одной клетки плато (4,4) → четверть ступени.
  check('угол на углу плато — четверть склона',
    near(cornerHeightAt(grid, W, H, 5, 5), FLOOR_TOP_M + 0.075));
  check('кламп за картой не падает', Number.isFinite(cornerHeightAt(grid, W, H, -3, 99)));
  // Кромка карты: клетки за краем = плоская земля (не урезанное усреднение).
  const elev5 = (x, y) => (x >= 1 && x <= 4 && y >= 1 && y <= 4 ? 0.3 : 0);
  const g5 = cornerHeights(5, 5, elev5);
  check('кромка 5×5: угол (5,2) = половина склона (за краем — flat)',
    near(cornerHeightAt(g5, 5, 5, 5, 2), FLOOR_TOP_M + 0.15));
  check('кромка 5×5: угол (0,0) вне рельефа = FLOOR',
    near(cornerHeightAt(g5, 5, 5, 0, 0), FLOOR_TOP_M));
}

console.log('2) nearTerrain: заразность 3×3');
{
  check('клетка рельефа — near', nearTerrain(2, 2, W, H, elev));
  check('сосед плато (0,1) — near', nearTerrain(0, 1, W, H, elev));
  check('дальняя клетка (4,4)... сосед плато по диагонали — near', nearTerrain(4, 4, W, H, elev));
  check('угол карты (0,4)? — по диагонали до (1,3) — near', nearTerrain(0, 4, W, H, elev));
  const flat = () => 0;
  check('плоский мир — не near', !nearTerrain(2, 2, W, H, flat));
}

console.log('3) smoothSurfaceY: билинейная поверхность');
{
  const g = { g: grid, w: W, h: H };
  check('центр плато (3.5,3.5) = FLOOR+0.3',
    near(smoothSurfaceY(g, 3.5, 3.5), FLOOR_TOP_M + 0.3));
  check('далёкий угол (6.5,6.5) = FLOOR', near(smoothSurfaceY(g, 6.5, 6.5), FLOOR_TOP_M));
  const edge = smoothSurfaceY(g, 4.75, 3.5); // на склоне за кромкой плато
  check('за кромкой — между FLOOR и FLOOR+0.3',
    edge > FLOOR_TOP_M + 0.01 && edge < FLOOR_TOP_M + 0.299,
    `edge=${edge?.toFixed?.(4)}`);
  const center = smoothSurfaceY(g, 3.0, 3.0); // центр клетки 3: точен
  check('центр клетки плато = FLOOR+0.3', near(center, FLOOR_TOP_M + 0.3));
  check('вне сетки → null', smoothSurfaceY(g, -1, 2) === null && smoothSurfaceY(g, 99, 2) === null);
  check('без сетки → null', smoothSurfaceY(null, 1, 1) === null);
}

console.log('4) cornerNormalAt: склон наклоняет нормаль, плато — вверх');
{
  const up = cornerNormalAt(grid, W, H, 3, 3);
  check('внутри плато нормаль вверх', near(up.y, 1) && near(up.x, 0) && near(up.z, 0));
  const edge = cornerNormalAt(grid, W, H, 5, 3); // кромка x=4: наклон к пустой стороне
  check('на кромке нормаль наклонена (y<1)', edge.y < 1 - 1e-6);
}

console.log('5) мировые высоты учитывают elevM (посадка/кольца)');
{
  const floorFlat = { x: 0, y: 0, elevM: 0, tile: { id: 0, solid: false, topM: 0.05 }, destroyed: false };
  const floorHill = { x: 1, y: 1, elevM: 0.3, tile: { id: 0, solid: false, topM: 0.05 }, destroyed: false };
  const stoneHill = { x: 2, y: 2, elevM: 0.3, tile: TILES.STONE, destroyed: false };
  const stoneFlat = { x: 2, y: 2, elevM: 0, tile: TILES.STONE, destroyed: false };
  check('плоский пол = FLOOR', near(walkRibbonHeight(floorFlat), FLOOR_TOP_M));
  check('пол на холме = FLOOR+0.3', near(walkRibbonHeight(floorHill), FLOOR_TOP_M + 0.3));
  check('камень на холме выше камня на ровном', walkRibbonHeight(stoneHill) - walkRibbonHeight(stoneFlat) > 0.29);
  check('hover-кольцо над холмом выше',
    hoverRingHeightM(floorHill, floorHill.tile, false) > hoverRingHeightM(floorFlat, floorFlat.tile, false));
}

console.log('6) cellsOutline: контур объединения клеток (лента зоны)');
{
  // Замкнутость петли: единичные шаги + возврат в старт (углы → поле ±0.5).
  const closed = (l) => l.length >= 3
    && l.every((p, i) => i === 0 || (Math.abs(p[0] - l[i - 1][0]) + Math.abs(p[1] - l[i - 1][1]) === 1))
    && (Math.abs(l[0][0] - l[l.length - 1][0]) + Math.abs(l[0][1] - l[l.length - 1][1]) === 1);
  // Все рёбра границы использованы ровно по одному разу.
  const boundaryE = (cells) => {
    const inSet = new Set(cells.map((c) => `${c.x},${c.y}`));
    let e = 0;
    for (const c of cells) {
      if (!inSet.has(`${c.x},${c.y - 1}`)) e++;
      if (!inSet.has(`${c.x + 1},${c.y}`)) e++;
      if (!inSet.has(`${c.x},${c.y + 1}`)) e++;
      if (!inSet.has(`${c.x - 1},${c.y}`)) e++;
    }
    return e;
  };
  const one = cellsOutline([{ x: 2, y: 3 }]);
  check('одна клетка — 1 петля из 4 углов', one.length === 1 && one[0].length === 4);
  const xs = one[0].map((p) => p[0]);
  check('углы клетки (x,y) → поле (x±0.5)', Math.max(...xs) === 2.5 && Math.min(...xs) === 1.5);
  const two = cellsOutline([{ x: 0, y: 0 }, { x: 1, y: 0 }]);
  check('две клетки — одна петля', two.length === 1 && two[0].length === 6);
  const block = cellsOutline([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }]);
  const bx = block[0].map((p) => p[0]);
  const by = block[0].map((p) => p[1]);
  check('блок 2×2 — петля-квадрат (bbox 2×2, 8 вершин с коллинеарными)',
    block.length === 1 && block[0].length === 8
    && Math.max(...bx) === 1.5 && Math.min(...bx) === -0.5
    && Math.max(...by) === 1.5 && Math.min(...by) === -0.5);
  const ring = cellsOutline([
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
    { x: 0, y: 1 }, { x: 2, y: 1 },
    { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 },
  ]);
  check('кольцо 3×3 с дыркой — 2 петли (внешняя + дырка)', ring.length === 2);
  check('пустое множество — без петель', cellsOutline([]).length === 0);

  // Регрессия щипков (диагональные касания): без направленного выбора
  // контуры двух областей сливались в один (ложный «мост» в ленте зоны)
  // или рвались на фрагменты — зависело от порядка вставки клеток.
  const diagPair = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
  check('диагональная пара (обратный порядок) — 2 замкнутые петли, без моста',
    (() => {
      const ls = cellsOutline([...diagPair].reverse());
      return ls.length === 2 && ls.every(closed) && ls.reduce((a, l) => a + l.length, 0) === 8;
    })());
  const pinchL = [{ x: 0, y: 0 }, { x: 0, y: 2 }, { x: 1, y: 0 }, { x: 1, y: 1 }];
  check('L-щипок — 2 замкнутые петли, все 12 рёбер по разу',
    (() => {
      const ls = cellsOutline(pinchL);
      return ls.length === 2 && ls.every(closed)
        && ls.reduce((a, l) => a + l.length, 0) === boundaryE(pinchL);
    })());
  const diamond = [{ x: 0, y: 1 }, { x: 1, y: 0 }];
  check('прямо-vs-разворот в щипке — 2 петли по 4 (без перемычки)',
    (() => {
      const ls = cellsOutline([...diamond].reverse());
      return ls.length === 2 && ls.every((l) => l.length === 4 && closed(l));
    })());
}

console.log('7) renderedSurfaceY: разбиение как в рендере (2 треугольника, диагональ D–B)');
{
  // ДИАГОНАЛЬная особенность (угол плато): разрыв билинейной vs треугольников
  // возникает только когда E(x-1,y-1)+E(x+1,y+1) ≠ E(x+1,y-1)+E(x-1,y+1);
  // для осевых ступеней поверхности совпадают (правило диагональных углов).
  const W2 = 7, H2 = 7;
  const elevStep = (x, y) => (x <= 2 && y <= 2 ? 0.3 : 0);
  const g2 = cornerHeights(W2, H2, elevStep);
  const grid2 = { g: g2, w: W2, h: H2 };
  const bil = smoothSurfaceY(grid2, 2.3, 3.1); // билинейная (идеальная поверхность)
  const ren = renderedSurfaceY(grid2, 2.3, 3.1); // отрисованная (треугольники)
  check('отрисованная ≠ билинейной у угла плато (разрыв есть)',
    Math.abs(bil - ren) > 1e-4, `bil=${bil?.toFixed(4)} ren=${ren?.toFixed(4)}`);
  check('разрыв ≤ |hA+hC−hB−hD|/4 ≤ 0.075', Math.abs(bil - ren) <= 0.075 + 1e-9);
  // Осевая ступень — вырожденный случай: поверхности совпадают.
  const elevAxis = (x, y) => (x <= 3 ? 0.3 : 0);
  const grid3 = { g: cornerHeights(W2, H2, elevAxis), w: W2, h: H2 };
  check('осевая ступень: отрисованная == билинейной',
    near(renderedSurfaceY(grid3, 3.7, 3.3), smoothSurfaceY(grid3, 3.7, 3.3), 1e-9));
  // Центр клетки лежит НА диагонали D–B: значения совпадают и равны (hB+hD)/2.
  const cx3 = 3, cy3 = 3;
  const cH = (a, b) => cornerHeightAt(g2, W2, H2, a, b);
  const hB = cH(cx3 + 1, cy3), hD = cH(cx3, cy3 + 1);
  check('центр клетки = (hB+hD)/2 (на диагонали)',
    near(renderedSurfaceY(grid2, cx3, cy3), (hB + hD) / 2, 1e-9));
  check('вне сетки → null', renderedSurfaceY(grid2, 99, 0) === null && renderedSurfaceY(null, 1, 1) === null);
}

console.log('8) флеш-квад зоны == триангуляции земли (копланарность, регрессия «висящих квадов»)');
{
  const { BoardView } = await import('../js/view3d.js');
  const W3 = 7, H3 = 7;
  const elevD = (x, y) => (x <= 2 && y <= 2 ? 0.3 : 0); // диагональный разрыв у угла (2,2)
  const g3 = cornerHeights(W3, H3, elevD);
  const grid3 = { g: g3, w: W3, h: H3 };
  const bv = Object.create(BoardView.prototype);
  bv.world = { w: W3, h: H3, _smoothGrid: grid3 };
  const added = [];
  bv._moveJumpHl = { add: (m) => added.push(m) };
  bv._addTerrainFlushQuad(2, 3, 0.012, {});
  const mesh = added[0];
  const pos = mesh.geometry.attributes.position.array;
  const idx = [...mesh.geometry.index.array];
  check('флеш-квад — 2 треугольника (6 индексов)', idx.length === 6);
  // Обратное преобразование cellPos: поле = мир + (N-1)/2 (TILE = 1 м).
  const f = (wx, wz) => ({ x: wx + (W3 - 1) / 2, y: wz + (H3 - 1) / 2 });
  let okV = true;
  for (let i = 0; i < 4; i++) {
    const fp = f(pos[i * 3], pos[i * 3 + 2]);
    const want = renderedSurfaceY(grid3, fp.x, fp.y) + 0.012;
    if (Math.abs(pos[i * 3 + 1] - want) > 1e-6) okV = false; // геометрия float32
  }
  check('вершины квада лежат на отрисованной поверхности (+lift)', okV);
  // Центроид треугольника плоскости лежит в плоскости: грани квада совпадают
  // с треугольниками рендера ⟺ не могут «висеть» ни в одной точке клетки.
  let okC = true;
  for (const t of [[0, 1, 2], [0, 2, 3]]) {
    let cx = 0, cy = 0, cz = 0;
    for (const i of t) { cx += pos[i * 3]; cy += pos[i * 3 + 1]; cz += pos[i * 3 + 2]; }
    cx /= 3; cy /= 3; cz /= 3;
    const fp = f(cx, cz);
    if (Math.abs(renderedSurfaceY(grid3, fp.x, fp.y) + 0.012 - cy) > 1e-6) okC = false; // float32
  }
  check('грани квада копланарны треугольникам земли (центроид в плоскости)', okC);
}

console.log('9) cellsBoundaryEdges: рёбра границы (лента зоны без трассировки)');
{
  const count = (cells) => cellsBoundaryEdges(cells).length;
  check('одна клетка — 4 ребра', count([{ x: 1, y: 1 }]) === 4);
  check('полоса 1×2 — 6 рёбер', count([{ x: 0, y: 0 }, { x: 1, y: 0 }]) === 6);
  check('блок 2×2 — 8 рёбер', count([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }]) === 8);
  check('кольцо 3×3 с дыркой — 16 рёбер (12 внешних + 4 дырки)', count([
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
    { x: 0, y: 1 }, { x: 2, y: 1 },
    { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 },
  ]) === 16);
  // Все рёбра единичной длины и согласованы с контуром cellsOutline.
  const edges = cellsBoundaryEdges([{ x: 0, y: 0 }, { x: 1, y: 1 }]);
  check('диагональная пара — 8 единичных рёбер',
    edges.length === 8 && edges.every(([[ax, ay], [bx, by]]) => Math.abs(bx - ax) + Math.abs(by - ay) === 1));
}

console.log('10) мягкая заливка зоны ходьбы (flush-квады без контуров)');
{
  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  const elevAt = (x, y) => (x === 2 && y === 2 ? 0.3 : 0);
  const g10 = cornerHeights(5, 5, elevAt);
  const cells = {
    0: { x: 0, y: 0, id: 0, elevM: 0, tile: { id: 0, solid: false }, destroyed: false },
    1: { x: 1, y: 0, id: 0, elevM: 0, tile: { id: 0, solid: false }, destroyed: false },
    2: { x: 2, y: 0, id: 2, elevM: 0, tile: { id: 2, solid: false }, destroyed: false }, // вода — пропустить
    3: { x: 3, y: 0, id: 4, elevM: 0, tile: { id: 4, solid: true }, destroyed: false },  // ящик — пропустить
    4: { x: 4, y: 0, id: 0, elevM: 0, tile: { id: 0, solid: false }, destroyed: false },
  };
  bv.world = { w: 5, h: 5, get: (x, y) => cells[y * 5 + x] || null, _smoothGrid: { g: g10, w: 5, h: 5 } };
  const added = [];
  bv._moveJumpHl = { add: (m) => added.push(m) };
  bv._movePlatformCosts = new Map([
    ['0,0', { ap: 1, mode: 'walk' }],
    ['1,0', { ap: 2, mode: 'walk' }],
    ['2,0', { ap: 1, mode: 'walk' }],
    ['3,0', { ap: 1, mode: 'climb' }],
    ['4,0', { ap: 3, mode: 'walk' }],
  ]);
  bv._addTerrainWalkFill(['0,0', '1,0', '2,0', '3,0', '4,0'], 0.012);
  check('заливка: 3 квада (вода и ящик пропущены)', added.length === 3);
  check('заливка ниже ленты контура (renderOrder 5)', added.every((m) => m.renderOrder === 5));
  // Градиент АП: разные tier — разные материалы (ap1/ap2/ap3).
  const mats = new Set(added.map((m) => m.material));
  check('градиент АП — разные материалы по tier', mats.size === 3);
}

console.log(failed ? `\n✖ ПРОВАЛЕНО: ${failed}` : '\nРЕЛЬЕФ-СГЛАЖИВАНИЕ ПРОЙДЕНО ✔');
process.exit(failed ? 1 : 0);
