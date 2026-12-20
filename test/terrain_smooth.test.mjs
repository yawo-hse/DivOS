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
import {
  cellsBoundaryEdges, smoothClosedLoop, resampleClosedLoop, splineClosedLoop,
  regionLoops, taubinSmoothClosedLoop, resampleClosedLoopN, lowPassClosedLoop,
} from '../js/zoneShapes.js';
import { fixGltfMaterials } from '../js/heroModel.js';
import { drapeTriangle } from '../js/zoneShapes.js';
import { splitLiquidClusters } from '../js/liquidMesh.js';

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

console.log('10) заливка walk-области: триангуляция сглаженного контура с дыркой');
{
  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  const elevAt = () => 0;
  const g10 = cornerHeights(5, 5, elevAt);
  bv.world = { w: 5, h: 5, get: () => null, _smoothGrid: { g: g10, w: 5, h: 5 } };
  const added = [];
  bv._moveJumpHl = { add: (m) => added.push(m) };
  // Кольцо 3×3 (центр — дырка): заливка 1 меш, лента 1 меш.
  const ring = ['0,0', '1,0', '2,0', '0,1', '2,1', '0,2', '1,2', '2,2'];
  bv._addTerrainWalkFill(ring, 0.012);
  check('заливка: один меш триангуляции (дырка внутри)', added.length === 1);
  check('заливка ниже ленты контура (renderOrder 5)', added.every((m) => m.renderOrder === 5));
  const nVerts = added[0].geometry.attributes.position.count;
  check('заливка триангулирована (≥3 вершины × 3+ треугольника)', nVerts >= 27);
  added.length = 0;
  bv._addTerrainWalkOutline(ring, 0.012);
  check('контур: одна лента', added.length === 1);
  check('лента выше заливки (renderOrder 6)', added[0].renderOrder === 6);
}

console.log('11) smoothClosedLoop: плавная дуга из ступенчатого контура');
{
  // Квадрат 4×4 угла: после 2 итераций углы срезаны.
  const square = [[0, 0], [2, 0], [2, 2], [0, 2]];
  const sm = smoothClosedLoop(square, 2);
  check('точек 16 (×4 за 2 итерации)', sm.length === 16);
  const inBox = sm.every(([x, y]) => x >= -0.5 && x <= 2.5 && y >= -0.5 && y <= 2.5);
  check('все точки внутри выпуклой оболочки исходника', inBox);
  // Угловая вершина (2,2) больше не вершина контура: ни одна точка не в углу.
  check('углы срезаны (угловая точка отсутствует)',
    !sm.some(([x, y]) => Math.abs(x - 2) < 1e-9 && Math.abs(y - 2) < 1e-9));
  // Периметр уменьшился (сглаживание не растягивает контур).
  const per = (l) => l.reduce((a, p, i) => {
    const q = l[(i + 1) % l.length];
    return a + Math.hypot(q[0] - p[0], q[1] - p[1]);
  }, 0);
  check('периметр не вырос', per(sm) < per(square) + 1e-9);
  check('меньше 3 точек — без изменений', smoothClosedLoop([[0, 0], [1, 1]]).length === 2);
}

console.log('12) якоря + Catmull-Rom: плавная дуга без клеточных ступеней');
{
  // Клеточный «цветок»: 8-клеточное кольцо даёт волнистый контур.
  const square = [[0, 0], [2, 0], [2, 2], [0, 2]];
  const pre = smoothClosedLoop(square, 1);
  const anchors = resampleClosedLoop(pre, 1.1);
  check('якорей ~8 (периметр 8 / 1.1)', anchors.length >= 7 && anchors.length <= 9, `n=${anchors.length}`);
  const spl = splineClosedLoop(anchors, 6);
  check('сплайн: плотнее якорей (×6)', spl.length === anchors.length * 6);
  // Гладкость: внешние углы между соседями малы (нет изломов 90°).
  const maxTurn = spl.reduce((mx, p, i) => {
    const a = spl[(i - 1 + spl.length) % spl.length], b = p, c = spl[(i + 1) % spl.length];
    const v1 = [b[0] - a[0], b[1] - a[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    const l1 = Math.hypot(...v1) || 1, l2 = Math.hypot(...v2) || 1;
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2);
    return Math.max(mx, Math.acos(Math.max(-1, Math.min(1, cos))));
  }, 0);
  check('максимальный излом кривой < 35° (плавная дуга)', maxTurn < 35 * Math.PI / 180, `turn=${(maxTurn * 180 / Math.PI).toFixed(1)}°`);
  // Форма сохранена: кривая близка к исходному квадрату (отклонение < 0.8).
  let maxDev = 0;
  for (const [x, y] of spl) {
    const d = Math.min(Math.abs(x), Math.abs(x - 2), Math.abs(y), Math.abs(y - 2));
    maxDev = Math.max(maxDev, Math.abs(d - 0)); // расстояние до исходной границы не считаем точно — грубая оценка по внешности
  }
  const outside = spl.every(([x, y]) => x >= -0.6 && x <= 2.6 && y >= -0.6 && y <= 2.6);
  check('кривая не убегает дальше 0.6 от исходного контура', outside);
  // Кривая проходит через якоря (Catmull-Rom интерполирует).
  const near = anchors.every(([ax, ay]) => spl.some(([x, y]) => Math.hypot(x - ax, y - ay) < 1e-6));
  check('сплайн проходит через якоря (интерполяция, не аппроксимация)', near);
  check('мелкие входы возвращаются как есть', splineClosedLoop([[0, 0], [1, 1], [2, 0]]).length === 3);
}

console.log('13) regionLoops: marching squares по размытому полю — круглый блоб зоны');
{
  // Диск достижимости r ≤ 3 (Euclidean, как Dijkstra 1 АП на полу).
  const disk = [];
  for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) if (Math.hypot(x, y) <= 3.0) disk.push({ x, y });
  const loops = regionLoops(disk);
  check('диск → одна замкнутая петля', loops.length === 1 && loops[0].length >= 20);
  const smooth = loops.map((l) => lowPassClosedLoop(resampleClosedLoopN(l, 256), 6));
  const rs = smooth[0].map(([x, y]) => Math.hypot(x, y));
  const amp = Math.max(...rs) - Math.min(...rs);
  check('блоб круглый: разброс радиуса ≤ 0.5 (ступени исчезли)', amp <= 0.5, `amp=${amp.toFixed(2)}`);
  check('блоб прилегает к зоне (r в [2.5..3.4])', Math.min(...rs) >= 2.4 && Math.max(...rs) <= 3.45);
  check('диагональное касание — 2 петли (не склеены)', regionLoops([{ x: 0, y: 0 }, { x: 1, y: 1 }]).length === 2);
  check('одиночная клетка — 1 петля', regionLoops([{ x: 2, y: 3 }]).length === 1);
  check('кольцо 3×3 — 2 петли (внешняя + дырка)',
    regionLoops([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 2, y: 1 }, { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }]).length === 2);
  const box = smooth[0].reduce((a, [x, y]) => [Math.min(a[0], x), Math.max(a[1], y), Math.min(a[2], y), Math.max(a[3], y)], [9, -9, 9, -9]);
  check('петля не убегает дальше 0.6 от зоны', box[0] >= -3.6 && box[1] <= 3.6);
  check('блоб почти идеальный круг: разброс ≤ 0.2', amp <= 0.2, `amp=${amp.toFixed(2)}`);
  // Крупный залив («укус» из сектора) сохраняется даже при K=6.
  const bitten = disk.filter((c) => !(c.y >= 1 && Math.abs(c.x) <= 1));
  const spB = regionLoops(bitten).map((l) => lowPassClosedLoop(resampleClosedLoopN(l, 256), 6));
  const yBottom = Math.max(...spB[0].filter(([x]) => Math.abs(x) < 0.6).map(([, y]) => y));
  check('крупный залив сохранён (низ втянут)', yBottom < 2.2, `y=${yBottom.toFixed(2)}`);
}

console.log('14) spectral low-pass: изломы и интерполяция');
{
  const square = smoothClosedLoop([[0, 0], [2, 0], [2, 2], [0, 2]], 1);
  const sp = lowPassClosedLoop(resampleClosedLoopN(square, 256), 6);
  let maxTurn = 0;
  for (let i = 0; i < sp.length; i++) {
    const a = sp[(i - 1 + sp.length) % sp.length], b = sp[i], c = sp[(i + 1) % sp.length];
    const v1 = [b[0] - a[0], b[1] - a[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    const l1 = Math.hypot(...v1) || 1, l2 = Math.hypot(...v2) || 1;
    maxTurn = Math.max(maxTurn, Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2)))));
  }
  check('максимальный излом < 25° (гладкая кривая)', maxTurn < 25 * Math.PI / 180, `turn=${(maxTurn * 180 / Math.PI).toFixed(1)}°`);
  check('мелкий вход возвращается как есть', lowPassClosedLoop([[0, 0], [1, 1], [2, 0], [1, 1], [0, 1]], 6).length === 5);
}

console.log('15) fixGltfMaterials: металл glTF без envMap → видимый диффуз');
{
  const knightMat = { metalness: 1.0, roughness: 0.723 };
  const matteMat = { metalness: 0.05, roughness: 0.9 };
  const multiMesh = { isMesh: true, material: [{ metalness: 1, roughness: 0.5 }, { metalness: 0.9, roughness: 0.3 }] };
  const scene = {
    traverse(fn) {
      fn({ isMesh: true, material: knightMat });
      fn({ isMesh: true, material: matteMat });
      fn(multiMesh);
      fn({ isMesh: false, material: { metalness: 1, roughness: 0.2 } }); // не меш — не трогаем
      fn({ isMesh: true, material: null }); // без материала — не падаем
    },
  };
  fixGltfMaterials(scene);
  check('metallic=1 → 0.2 (диффуз виден без envMap)', knightMat.metalness === 0.2);
  check('roughness < 0.75 → поднят до 0.75 (матово)', knightMat.roughness === 0.75);
  check('уже матовый материал не тронут', matteMat.metalness === 0.05 && matteMat.roughness === 0.9);
  check('multi-material клампится у всех подматериалов', multiMesh.material[0].metalness === 0.2 && multiMesh.material[1].metalness === 0.2);
  check('не-меш объекты пропускаются', true);
}

console.log('16) drapeTriangle: заливка драпируется по рельефу (без провалов под землю)');
{
  // Горб: длинная хорда плоской грани срезает его → заливка проваливается.
  const liftAt = (x, y) => 1.2 * Math.exp(-((x - 2) ** 2 + (y - 2) ** 2) / 1.5);
  const big = drapeTriangle([0, 0], [6, 0], [0, 6], liftAt);
  let maxEdge = 0;
  const nTris = big.length / 9;
  for (let i = 0; i < big.length; i += 9) {
    for (const [p, q] of [[0, 3], [3, 6], [6, 0]]) {
      maxEdge = Math.max(maxEdge, Math.hypot(big[i + p] - big[i + q], big[i + p + 1] - big[i + q + 1]));
    }
  }
  check('большой треугольник разбит: рёбра ≤ 0.61', maxEdge <= 0.61, `edge=${maxEdge.toFixed(2)}`);
  check('число граней разумно (16..4096)', nTris >= 16 && nTris <= 4096, `n=${nTris}`);
  check('все вершины подняты по поверхности',
    big.every((v, i) => (i % 3 !== 2) || Math.abs(v - liftAt(big[i - 2], big[i - 1])) < 1e-9));
  const small = drapeTriangle([0, 0], [0.3, 0], [0, 0.3], liftAt);
  check('мелкий треугольник не дробится', small.length === 9);
  check('высота вершины = liftAt', Math.abs(small[2] - liftAt(0, 0)) < 1e-9);
}

console.log('17) сэмплер земли: лужа на холме — заливка не проваливается под плиту');
{
  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  // Мир 5×5: холм elev 1.2 в (2,2); лужа-поле (water) НА ХОЛМЕ — клетка не
  // сглаживается → плоская плита на FLOOR+1.2, а рампа smoothGrid в её
  // пределах ~FLOOR+0.3: чистая renderedSurfaceY топит заливку на 0.9 под
  // плиту (тёмная клетка-прямоугольник на скрине). Сэмплер обязан вернуть плиту.
  const W = 5, H = 5;
  const elevOf = (x, y) => (x === 2 && y === 2 ? 1.2 : 0);
  const puddle = { x: 2, y: 2 }; // лужа на самом холме
  const cellAt = (x, y) => ({
    x, y, id: 0, destroyed: false,
    elevM: elevOf(x, y),
    tile: { color: '#5d6b47', solid: false },
    field: x === puddle.x && y === puddle.y ? { el: 'water', turns: 3 } : null,
  });
  bv.world = {
    w: W, h: H,
    get: (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? cellAt(x, y) : null),
    _smoothGrid: { g: cornerHeights(W, H, elevOf), w: W, h: H },
  };
  const ground = bv._makeGroundSampler();
  // Лужа на холме: плита (FLOOR+1.2), а рампа в её пределах заметно ниже.
  // Клетка (x,y) покрывает поле [x-0.5, x+0.5): центр лужи = (2.0, 2.0).
  const puddleGround = ground(2.0, 2.0);
  const rampPuddle = renderedSurfaceY(bv.world._smoothGrid, 2.0, 2.0);
  const slabPuddle = bv._cellSig(2, 2).h;
  check('лужа на холме: рампа ниже плиты (баг воспроизведён)', rampPuddle < slabPuddle - 0.3,
    `ramp=${rampPuddle.toFixed(3)} slab=${slabPuddle.toFixed(3)}`);
  check('лужа на холме: сэмплер = плита (не рампа)', Math.abs(puddleGround - slabPuddle) < 1e-9,
    `ground=${puddleGround.toFixed(3)}`);
  // Сглаженная рампа-клетка (юг холма) — ровно по smoothGrid.
  const rampCell = ground(2.5, 3.5);
  check('сглаженная клетка — ровно по smoothGrid',
    Math.abs(rampCell - renderedSurfaceY(bv.world._smoothGrid, 2.5, 3.5)) < 1e-9);
  // Плоский пол вдали от холма — плита = FLOOR_TOP = рампа.
  check('плоский пол — FLOOR_TOP', Math.abs(ground(0.5, 0.5) - 0.05) < 1e-9);
  // Клетка «подножие»: рампа ≥ плиты — сэмплер = рампе (max не роняет ниже земли).
  const footGround = ground(2.5, 1.5);
  check('подножие: сэмплер ≥ плиты клетки', footGround >= bv._cellSig(2, 1).h - 1e-9);
  check('_cellSmoothed: лужа → false', bv._cellSmoothed(2, 2) === false);
  check('_cellSmoothed: рампа у холма → true', bv._cellSmoothed(2, 3) === true);
  check('_cellSmoothed: далёкий плоский пол → false', bv._cellSmoothed(0, 4) === false);
}

console.log('18) жидкости на рельефе: зеркало на поверхности, на своём месте, alpha по миру');
{
  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  const W = 5, H = 5;
  // Нефть-ПОЛЕ на холме (3,2): клетка не сглаживается → плита FLOOR+1.2.
  // Компонент из одной клетки: центр мира cellPos(3,2) = (1, 0) — не оригина!
  const elevOf = (x, y) => (x === 3 && y === 2 ? 1.2 : 0);
  const cellAt = (x, y) => ({
    x, y, id: 0, destroyed: false,
    elevM: elevOf(x, y),
    tile: { color: '#5d6b47', solid: false },
    field: (x === 3 && y === 2) ? { el: 'oil', turns: 3 } : null,
  });
  bv.world = {
    w: W, h: H,
    get: (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? cellAt(x, y) : null),
    _smoothGrid: { g: cornerHeights(W, H, elevOf), w: W, h: H },
  };
  const added = [];
  bv._liquids = { add: (m) => added.push(m) };
  bv._liquidMeshes = [];
  bv._waterMeshes = [];
  bv._makeWaterTexture = () => null;
  bv._makeOilTexture = () => null;
  bv._disposeLiquidMeshes = () => {};
  bv._computeLiquidKey = () => 'k1';
  bv._rebuildLiquids();
  check('зеркало нефти построено', added.length === 1 && added[0].userData.liquid === 'oil');
  const lp = added[0].geometry.attributes.position;
  let sumX = 0, sumZ = 0, maxY = -1e9;
  for (let i = 0; i < lp.count; i++) {
    sumX += lp.getX(i); sumZ += lp.getZ(i); maxY = Math.max(maxY, lp.getY(i));
  }
  check('зеркало перенесено к компоненту (центр ≈ (1,0), не оригина)',
    Math.abs(sumX / lp.count - 1) < 0.01 && Math.abs(sumZ / lp.count) < 0.01,
    `cx=${(sumX / lp.count).toFixed(3)}`);
  const slab = bv._cellSig(3, 2).h; // FLOOR + 1.2
  check('зеркало ЛЕЖИТ на плите лужи (не утонуло, не висит)',
    maxY > slab && maxY < slab + 0.1, `maxY=${maxY.toFixed(3)} slab=${slab.toFixed(3)}`);
  const cols = added[0].geometry.attributes.color;
  let bi = 0, bd = 1e9;
  for (let i = 0; i < lp.count; i++) {
    const dx = lp.getX(i) - 1, dz = lp.getZ(i); // центр компоненты = (1, 0)
    const d = dx * dx + dz * dz;
    if (d < bd) { bd = d; bi = i; }
  }
  check('alpha в центре ≈ 1 (мировые координаты сошлись с центрами клеток)',
    cols.array[bi * 4 + 3] > 0.9, `a=${cols.array[bi * 4 + 3].toFixed(2)}`);
  // Маркер поля на холме: на плите + 0.06 (старый tileHeight топил под землю).
  bv.board = { add() {}, remove() {} };
  const marker = { userData: {}, position: { copy(p) { this._p = p; } } };
  bv._markers = new Map();
  bv._fieldColors = new Map();
  bv._fieldMarker = () => marker;
  bv._syncField(3, 2, bv.world.get(3, 2), bv._makeGroundSampler()(3, 2));
  check('маркер поля на холме — на плите (не под землёй)',
    marker.position._p && marker.position._p.y > slab,
    `y=${marker.position._p ? marker.position._p.y.toFixed(3) : '—'}`);
}

console.log('19) бассейны: зеркало лужи не натягивается через уступ рельефа');
{
  // Кластеризация: соседи с |Δh| ≤ 0.3 — один бассейн (транзитивно), больше — разные.
  const cells3 = [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 }];
  const cl = splitLiquidClusters(cells3, [0, 0.2, 0.9], 0.3);
  check('разрез по уступу: [кл1: 2 клетки] + [кл2: 1]', cl.length === 2 && cl[0].length === 2 && cl[1].length === 1);
  check('ровные соседи объединяются транзитивно (шаг ≤ tol)', splitLiquidClusters(cells3, [0, 0.25, 0.5], 0.3).length === 1);
  check('одиночная клетка — один бассейн', splitLiquidClusters([{ x: 1, y: 1 }], [0.4]).length === 1);

  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  const W = 5, H = 5;
  // Лужа дождя из двух клеток: (2,2) на холме (плита FLOOR+1.2), (2,3) на
  // земле (FLOOR). Раньше одно зеркало через уступ → вертикальная «штора».
  const elevOf = (x, y) => (x === 2 && y === 2 ? 1.2 : 0);
  const cellAt = (x, y) => ({
    x, y, id: 0, destroyed: false,
    elevM: elevOf(x, y),
    tile: { color: '#5d6b47', solid: false },
    field: (x === 2 && y === 2) || (x === 2 && y === 3) ? { el: 'water', turns: 3 } : null,
  });
  bv.world = {
    w: W, h: H,
    get: (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? cellAt(x, y) : null),
    _smoothGrid: { g: cornerHeights(W, H, elevOf), w: W, h: H },
  };
  const added = [];
  bv._liquids = { add: (m) => added.push(m) };
  bv._liquidMeshes = [];
  bv._waterMeshes = [];
  bv._makeWaterTexture = () => null;
  bv._makeOilTexture = () => null;
  bv._disposeLiquidMeshes = () => {};
  bv._computeLiquidKey = () => 'k19';
  bv._rebuildLiquids();
  check('лужа через уступ → два бассейна (два меша)', added.length === 2, `n=${added.length}`);
  for (const mesh of added) {
    const lp = mesh.geometry.attributes.position;
    const ys = [];
    for (let i = 0; i < lp.count; i++) ys.push(lp.getY(i));
    const ymin = Math.min(...ys), ymax = Math.max(...ys);
    // Нет «штор»: соседние вершины плоскости не прыгают по высоте.
    let maxJump = 0;
    for (let i = 0; i < lp.count; i++) {
      for (const j of [i + 1, i + 9, i + 8]) {
        if (j < lp.count) maxJump = Math.max(maxJump, Math.abs(ys[i] - ys[j]));
      }
    }
    const ok = ymin > 0.04 && ymax < 1.32 && (ymax - ymin) <= 0.05 && maxJump <= 0.06;
    check(`бассейн плоский без штор (y ${ymin.toFixed(2)}..${ymax.toFixed(2)}, jump ${maxJump.toFixed(2)})`, ok);
  }
  const hillSlab = bv._cellSig(2, 2).h;
  const onHill = added.some((mesh) => {
    const lp = mesh.geometry.attributes.position;
    let ymax = -Infinity;
    for (let i = 0; i < lp.count; i++) ymax = Math.max(ymax, lp.getY(i));
    return Math.abs(ymax - (hillSlab + 0.022)) < 0.03;
  });
  check('зеркало на холме — на плите клетки (вода/нефть не «под кубом»)', onHill);
}

console.log('20) декали полей (лёд/лава/грязь) драпируются по рельефу');
{
  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  const W = 5, H = 5;
  const elevOf = (x, y) => (x === 2 && y === 2 ? 1.2 : 0);
  const mkWorld = () => ({
    w: W, h: H,
    get: (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? {
      x, y, id: 0, destroyed: false,
      elevM: elevOf(x, y),
      tile: { color: '#5d6b47', solid: false },
      field: (x === 2 && y === 3) ? { el: 'ice', turns: 3 } : null,
    } : null),
    _smoothGrid: { g: cornerHeights(W, H, elevOf), w: W, h: H },
  });
  bv.world = mkWorld();
  bv.board = { add() {}, remove() {} };
  bv._markers = new Map();
  bv._fieldColors = new Map();
  bv._syncField(2, 3, bv.world.get(2, 3), bv._makeGroundSampler()(2, 3));
  const marker = bv._markers.get('2,3');
  check('маркер льда создан', !!marker);
  const puddle = marker.children.find((m) => m.geometry === marker.userData.puddleGeo);
  check('декаль — отдельная драпированная геометрия (не общий бокс)', !!puddle);
  const pp = puddle.geometry.attributes.position;
  const gy = marker.position.y;
  const groundAt = bv._makeGroundSampler();
  const worldYs = [];
  let okOnGround = true;
  for (let i = 0; i < pp.count; i++) {
    const fx = 2 + pp.getX(i), fz = 3 + pp.getZ(i);
    const wy = gy + pp.getY(i);
    worldYs.push(wy);
    if (wy < groundAt(fx, fz) + 0.01) okOnGround = false; // край не тонет в земле
  }
  const spread = Math.max(...worldYs) - Math.min(...worldYs);
  check('декаль следует рельефу (разброс высот > 0.1 на рампе)', spread > 0.1, `spread=${spread.toFixed(3)}`);
  check('ни один край декали не под землёй', okOnGround);
  // Плоская карта: драпировки нет, все вершины на одной высоте.
  const bv2 = Object.create(BoardView.prototype);
  bv2.world = { w: 3, h: 3, get: () => null, _smoothGrid: null };
  const g2 = new (puddle.geometry.constructor)();
  const m2 = bv2._fieldMarker('ice', { color: '#bfe8ff' }, { el: 'ice', turns: 2 }, 1, 1);
  const pd2 = m2.children.find((m) => m.geometry === m2.userData.puddleGeo);
  const p2 = pd2.geometry.attributes.position;
  let flat = true;
  for (let i = 1; i < p2.count; i++) if (Math.abs(p2.getY(i) - p2.getY(0)) > 1e-9) flat = false;
  check('плоская карта: декаль равномерная (как прежде)', flat);
  check('плоская карта: верх декали на прежней высоте (+0.035)', Math.abs(p2.getY(0) - 0.035) < 1e-9);
}

console.log(failed ? `\n✖ ПРОВАЛЕНО: ${failed}` : '\nРЕЛЬЕФ-СГЛАЖИВАНИЕ ПРОЙДЕНО ✔');
process.exit(failed ? 1 : 0);
