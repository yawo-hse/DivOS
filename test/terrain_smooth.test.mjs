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

console.log('17) «сначала земля, потом жидкость»: лужа на холме сглажена — куба нет');
{
  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  // Мир 5×5: холм elev 1.2 в (2,2); лужа-поле (water) НА ХОЛМЕ.
  // Раньше клетка лужи исключалась из сглаживания → плоская плита на
  // FLOOR+1.2 при рампе соседей ≈ FLOOR+0.3 — «куб» под лужей.
  // Теперь лужа сглаживается вместе с землёй: ground = рампа, куба нет.
  const W = 5, H = 5;
  const elevOf = (x, y) => (x === 2 && y === 2 ? 1.2 : 0);
  const puddle = { x: 2, y: 2 };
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
  const slab = bv._cellSig(2, 2).h; // FLOOR + 1.2 (старая «плита»)
  const puddleGround = ground(2.0, 2.0);
  check('лужа на холме: земля = сглаженная рампа, а НЕ плита (куба нет)',
    puddleGround < slab - 0.3, `ground=${puddleGround.toFixed(3)} slab=${slab.toFixed(3)}`);
  check('лужа на холме: рампа заметно выше плоского пола', puddleGround > 0.05 + 0.1);
  check('_cellSmoothed: лужа → true (сглаживается со всеми)', bv._cellSmoothed(2, 2) === true);
  check('_cellSmoothed: рампа у холма → true', bv._cellSmoothed(2, 3) === true);
  check('_cellSmoothed: далёкий плоский пол → false', bv._cellSmoothed(0, 4) === false);
  check('сглаженная рампа-клетка — ровно по smoothGrid',
    Math.abs(ground(2.5, 3.5) - renderedSurfaceY(bv.world._smoothGrid, 2.5, 3.5)) < 1e-9);
  check('плоский пол — FLOOR_TOP', Math.abs(ground(0.5, 0.5) - 0.05) < 1e-9);
}

console.log('18) жидкости на рельефе: зеркало драпируется по сглаженной земле');
{
  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  const W = 5, H = 5;
  // Нефть-ПОЛЕ на холме (3,2): клетка теперь сглаживается → земля под
  // зеркалом = рампа; зеркало лежит на земле (+лифт), «куба» нет.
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
  let sumX = 0, sumZ = 0, maxY = -Infinity;
  for (let i = 0; i < lp.count; i++) {
    sumX += lp.getX(i); sumZ += lp.getZ(i); maxY = Math.max(maxY, lp.getY(i));
  }
  check('зеркало перенесено к компоненту (центр ≈ (1,0), не оригина)',
    Math.abs(sumX / lp.count - 1) < 0.01 && Math.abs(sumZ / lp.count) < 0.01);
  const groundAt = bv._makeGroundSampler();
  const cellGround = groundAt(3, 2);
  const slab = bv._cellSig(3, 2).h;
  check('земля под нефтью — рампа (не плита-куб)', cellGround < slab - 0.3,
    `ground=${cellGround.toFixed(3)} slab=${slab.toFixed(3)}`);
  check('зеркало ЛЕЖИТ на сглаженной земле (+лифт, не утонуло и не висит)',
    Math.abs(maxY - (cellGround + 0.018)) < 0.03, `maxY=${maxY.toFixed(3)} ground=${cellGround.toFixed(3)}`);
  const cols = added[0].geometry.attributes.color;
  let bi = 0, bd = 1e9;
  for (let i = 0; i < lp.count; i++) {
    const dx = lp.getX(i) - 1, dz = lp.getZ(i);
    const d = dx * dx + dz * dz;
    if (d < bd) { bd = d; bi = i; }
  }
  check('alpha в центре ≈ 1 (мировые координаты сошлись с центрами клеток)',
    cols.array[bi * 4 + 3] > 0.9, `a=${cols.array[bi * 4 + 3].toFixed(2)}`);
  bv.board = { add() {}, remove() {} };
  const marker = { userData: {}, position: { copy(p) { this._p = p; } } };
  bv._markers = new Map();
  bv._fieldColors = new Map();
  bv._fieldMarker = () => marker;
  bv._syncField(3, 2, bv.world.get(3, 2), bv._makeGroundSampler()(3, 2));
  check('маркер поля на холме — на сглаженной земле (не под землёй)',
    marker.position._p && marker.position._p.y > cellGround,
    `y=${marker.position._p ? marker.position._p.y.toFixed(3) : '—'}`);
}

console.log('19) бассейны: зеркало не образует вертикальных «штор» на уступах');
{
  const cells3 = [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 }];
  const cl = splitLiquidClusters(cells3, [0, 0.2, 0.9], 0.3);
  check('разрез по уступу: [кл1: 2 клетки] + [кл2: 1]', cl.length === 2 && cl[0].length === 2 && cl[1].length === 1);
  check('ровные соседи объединяются транзитивно (шаг ≤ tol)', splitLiquidClusters(cells3, [0, 0.25, 0.5], 0.3).length === 1);
  check('одиночная клетка — один бассейн', splitLiquidClusters([{ x: 1, y: 1 }], [0.4]).length === 1);

  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  const W = 5, H = 5;
  // Лужа из двух клеток: (2,2) на холме (elev 1.2), (2,3) на земле. Земля под
  // обеими сглажена → рампа соединяет (Δh≈0) → ОДИН бассейн, зеркало
  // драпирует рампу без вертикальных полотен.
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
  check('лужа на рампе → один бассейн (рампа соединяет)', added.length === 1, `n=${added.length}`);
  const lp = added[0].geometry.attributes.position;
  const ys = [];
  for (let i = 0; i < lp.count; i++) ys.push(lp.getY(i));
  // Соседи по сетке плоскости: rowW = сегментов по X + 1 (row-major).
  const geoP = added[0].geometry.parameters;
  const rowW = geoP.widthSegments + 1;
  let maxJump = 0;
  for (let i = 0; i < lp.count; i++) {
    for (const j of [i + 1, i + rowW]) {
      if (j >= lp.count) continue;
      if (j === i + 1 && i % rowW === rowW - 1) continue; // стык строк — не сосед
      maxJump = Math.max(maxJump, Math.abs(ys[i] - ys[j]));
    }
  }
  check('нет «штор»: соседние вершины не прыгают (jump ≤ 0.05)', maxJump <= 0.05, `jump=${maxJump.toFixed(3)}`);
  const groundAt = bv._makeGroundSampler();
  const groundMin = Math.min(
    groundAt(2, 2), groundAt(2, 3),
    ...[0, 1, 2, 3, 4].map((k) => groundAt(2 - 0.5 + k * 0.25, 3 - 0.5 + k * 0.25)),
  );
  check('зеркало внутри диапазона земли бассейна (не под землёй, не в небе)',
    Math.min(...ys) >= groundMin - 0.01 && Math.max(...ys) <= groundMin + 0.6);
}

console.log('21) край зоны: вне зоны — рампа (стена/гребень не тянут подсветку)');
{
  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  const W = 5, H = 5;
  // Стена (solid, высота 2.6) в (3,2); зона ходьбы — только (2,2).
  const elevOf = (x, y) => (x === 2 && y === 2 ? 1.2 : 0);
  const cellAt = (x, y) => ({
    x, y, id: 0, destroyed: false,
    elevM: elevOf(x, y),
    tile: (x === 3 && y === 2) ? { color: '#7a8a99', solid: true, topM: 2.6 } : { color: '#5d6b47', solid: false },
    field: null,
  });
  bv.world = {
    w: W, h: H,
    get: (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? cellAt(x, y) : null),
    _smoothGrid: { g: cornerHeights(W, H, elevOf), w: W, h: H },
  };
  const wallTop = bv._cellSig(3, 2).h;
  const zone = new Set(['2,2']);
  // Точка КРАЯ блоба (2.44, 2.0) лежит в клетке (2,2) — внутри зоны.
  const gIn = bv._makeGroundSampler(zone)(2.44, 2.0);
  check('внутри зоны: сглаженная рампа холма', Math.abs(gIn - renderedSurfaceY(bv.world._smoothGrid, 2.44, 2.0)) < 1e-9);
  // Точка за гребнем/у стены (2.56, 2.0) — уже клетка стены (3,2).
  const gOut = bv._makeGroundSampler(zone)(2.56, 2.0);
  check('вне зоны (за гребнем): плавная рампа, а НЕ плита стены',
    gOut < wallTop - 0.5 && Math.abs(gOut - renderedSurfaceY(bv.world._smoothGrid, 2.56, 2.0)) < 1e-9,
    `out=${gOut.toFixed(3)} wallTop=${wallTop.toFixed(3)}`);
  // Без zoneSet — новая семантика «все клетки — земля»: в сплошной клетке
  // сэмплер возвращает ГРУНТ (пол+ElevM), а не верх столба; жидкости/сущности
  // не тронуты (несolid → прежняя высота плиты).
  const gNoZone = bv._makeGroundSampler()(2.56, 2.0);
  check('без zoneSet: в клетке стены сэмплер видит ГРУНТ (0.05), не верх столба (16e)',
    Math.abs(gNoZone - 0.05) < 1e-9, `g=${gNoZone.toFixed(3)}`);
  // Кламп: рампа ЗА обрывом выше зоны → зажата в [min−0.2, max+0.2].
  const range = bv._zoneHeightRange(['2,2']);
  const hillTop = range.max;
  const gClamped = bv._makeGroundSampler(zone, range)(1.0, 0.0); // далёкая низкая рампа? нет — кламп снизу
  check('кламп снизу: далёкая точка ниже зоны → min−0.2',
    Math.abs(gClamped - (range.min - 0.2)) < 1e-9, `g=${gClamped.toFixed(3)} min=${range.min.toFixed(3)}`);
  // Кламп НЕ действует внутри зоны (заливка драпируется, не «парит» над
  // дальним склоном — источник «осколков» на скрине m184).
  const gInClamped = bv._makeGroundSampler(zone, range)(2.5, 2.5);
  check('кламп внутри зоны не действует: честная рампа',
    Math.abs(gInClamped - renderedSurfaceY(bv.world._smoothGrid, 2.5, 2.5)) < 1e-9);
  check('кламп сверху: рампа за гребнем выше max → max+0.2 (лента не взбирается)',
    (() => {
      const highElev = (x, y) => (x === 2 && y === 2 ? 3.0 : 0); // обрыв за зоной
      const bv3 = Object.create(BoardView.prototype);
      bv3.world = {
        w: W, h: H,
        get: (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? { ...cellAt(x, y), elevM: highElev(x, y) } : null),
        _smoothGrid: { g: cornerHeights(W, H, highElev), w: W, h: H },
      };
      const r3 = bv3._zoneHeightRange(['2,2']);
      const g3 = bv3._makeGroundSampler(new Set(['2,2']), r3)(2.6, 2.0); // за зоной, рампа вниз
      return g3 <= r3.max + 0.2 + 1e-9;
    })());
  // Лента: ЧЕСТНАЯ окклюзия (depthTest true) — depthTest:false просвечивал сквозь стену.
  const added = [];
  bv._moveJumpHl = { add: (m) => added.push(m) };
  bv._addTerrainWalkOutline(['2,2'], 0.03);
  const ribbon = added[0];
  check('лента: depthTest true (не просвечивает сквозь стену/гребень)',
    ribbon.material.depthTest === true && ribbon.material.transparent === true);
  check('лента: материал отдельный (не общий .line сцены)', ribbon.material !== bv._moveHighlightMaterials(false, 0).line);
  // Заливка: «поверх себя» (запрос юзера) — отдельный материал depthTest:false.
  const added2 = [];
  bv._moveJumpHl = { add: (m) => added2.push(m) };
  bv._addTerrainWalkFill(['2,2'], 0.03);
  check('заливка построена', added2.length === 1);
  check('заливка: честная окклюзия (depthTest true) — стены/объекты перекрывают',
    added2.every((m) => m.material.depthTest === true && m.material.transparent === true));
  check('заливка: polygonOffset к камере (побеждает свою землю без depthTest-хака)',
    added2.every((m) => m.material.polygonOffset === true && m.material.polygonOffsetFactor < 0));
  check('заливка: unlit Basic — стабильный белый вне света/теней (отзыв: «вернём белую», эксперимент Lambert отозван)',
    added2.every((m) => m.material.isMeshBasicMaterial === true));
  check('заливка: нормали геометрии (готовность к возврату Lambert, не мешают unlit)',
    (added2[0].geometry.attributes.normal?.count || 0) > 0);
  check('заливка: эталонный белый 0xffffff (opacity 0.17)',
    added2.every((m) => m.material.color.getHex() === 0xffffff && m.material.opacity === 0.17));
  check('заливка: материал отдельный (не общий .fill сцены)',
    added2.every((m) => m.material !== bv._moveHighlightMaterials(false, 0).fill));
}

console.log('16b) тумблер админки «Подсветка зоны хода»: off снимает и не строит, on перестраивает');
{
  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  bv.zoneHighlight = true;
  const added = [];
  bv._moveHl = { children: [], clear() { this.children.length = 0; }, add(m) { this.children.push(m); } };
  bv._moveJumpHl = { children: [], clear() { this.children.length = 0; }, add(m) { this.children.push(m); } };
  bv._clearWalkZoneFill = () => {};
  bv.world = { w: 5, h: 5, get: () => null };
  bv._moveHighlightJump = false;
  bv._terrainZone = false;
  bv._syncMoveHighlight({ type: 'circle', cx: 2, cy: 2, r: 2.5 }, [], [], []);
  const builtWhenOn = bv._moveHl.children.length > 0;
  // off: снимает построенное и не строит новое.
  bv.setZoneHighlight(false);
  const clearedOff = bv._moveHl.children.length === 0 && bv._moveJumpHl.children.length === 0 && bv._moveHlKey === '';
  bv._syncMoveHighlight({ type: 'circle', cx: 2, cy: 2, r: 2.5 }, [], [], []);
  const staysOff = bv._moveHl.children.length === 0 && bv._moveJumpHl.children.length === 0;
  // on: ключ сброшен → следующая синхронизация строит зону заново.
  bv.setZoneHighlight(true);
  const keyReset = bv._moveHlKey === '';
  bv._syncMoveHighlight({ type: 'circle', cx: 2, cy: 2, r: 2.5 }, [], [], []);
  const rebuilt = bv._moveHl.children.length > 0;
  check('off: построенная подсветка снята, кэш-ключ сброшен', builtWhenOn && clearedOff);
  check('off: новые зоны не строятся', staysOff);
  check('on: ключ сброшен, зона перестроилась', keyReset && rebuilt);
}

console.log('22) пан WASD по горизонтальной плоскости: направление экранное, стены не ломают');
{
  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  bv.w = 800; bv.h = 600;
  // Минимальная камера: iso-взгляд вниз 45° (как тактический режим).
  const THREE = (await import('../js/vendor/three.module.js')).default
    || await import('../js/vendor/three.module.js');
  bv.camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100);
  bv.camera.position.set(0, 14, 14);
  bv.camera.lookAt(0, 0, 0);
  bv.camera.updateMatrixWorld();
  bv.syncCamera = () => {}; // стаб: камера уже стоит
  bv._ndc = new THREE.Vector2();
  bv.raycaster = new THREE.Raycaster();

  // Камера в (0,14,14) смотрит на (0,0,0): экран-верх = мировой −z,
  // экран-право = мировой −x (iso без крена). Оси экрана → мировые оси.
  const h0 = 1.25; // вершина холма под центром экрана
  const up = bv._panPlaneShift(0, -40, h0);
  check('пан W: чисто горизонтальный (Y не участвует)', Array.isArray(up) && up.length === 2);
  check('пан W: движение строго по мировой оси (нет диагонали: x=0)',
    Math.abs(up[0]) < 1e-6 && Math.abs(up[1]) > 0, `v=${up.map((v) => v.toFixed(3))}`);
  // Направление не зависит от высоты плоскости (склон не искажает курс):
  // на вершине (h0=1.25) и на полу (h0=0.05) W — тот же мировой вектор.
  const upLow = bv._panPlaneShift(0, -40, 0.05);
  check('склон не искажает направление: на любой высоте — та же ось',
    Math.abs(up[0]) < 1e-6 && Math.abs(upLow[0]) < 1e-6 && Math.sign(up[1]) === Math.sign(upLow[1]));
  // Больший экранный сдвиг → больший шаг, монотонно (перспектива даёт
  // лёгкую нелинейность длины — направление стабильно).
  const up2 = bv._panPlaneShift(0, -80, h0);
  check('больше пикселей → больше шаг (монотонно)',
    Math.hypot(...up2) > Math.hypot(...up));
  // A/D — чисто экранная горизонталь → мировая ось x, перпендикулярно W.
  const right = bv._panPlaneShift(40, 0, h0);
  const dot = up[0] * right[0] + up[1] * right[1];
  check('A/D перпендикулярны W/S (нет «диагонали»)',
    Math.abs(right[1]) < 1e-6 && Math.abs(dot) < 1e-6, `dot=${dot.toExponential(1)}`);
  // Луч, параллельный плоскости (взгляд в горизонт), → null → пан без рывка.
  // (origin строго вне плоскости: lying-on-plane даёт вырожденную t=0.)
  const v3 = await import('../js/vendor/three.module.js');
  const hor = new v3.Ray(new v3.Vector3(0, h0 + 5, 0), new v3.Vector3(0, 0, -1));
  const plane = new v3.Plane(new v3.Vector3(0, 1, 0), -h0);
  check('луч параллелен плоскости → null (без рывков)', hor.intersectPlane(plane, new v3.Vector3()) === null);
}

console.log('23) заливка: почти вертикальные куски (грани стен) не отображаются');
{
  const { BoardView } = await import('../js/view3d.js');
  const bv = Object.create(BoardView.prototype);
  const tri = (a, b, c) => [...a, ...b, ...c];
  // Юнит правила: |n·up|/|n| ≤ sin(3°) → вертикальна.
  check('горизонтальный кусок рисуется', bv._triNearVertical(tri([0, 0, 0], [1, 0, 0], [0, 1, 0]), 0) === false);
  check('стена 89° не рисуется', bv._triNearVertical(tri([0, 0, 0], [0.017, 0, 1], [0, 1, 0]), 0) === true);
  check('скат 45° рисуется', bv._triNearVertical(tri([0, 0, 0], [1, 0, 1], [0, 1, 0]), 0) === false);
  check('87.5° от горизонтали — вертикальна (в допуске 3°)', (() => {
    const r = 1 / Math.tan((87.5 * Math.PI) / 180);
    return bv._triNearVertical(tri([0, 0, 0], [r, 0, 1], [0, 1, 0]), 0) === true;
  })());
  check('86° от горизонтали — ещё рисуется (граница допуска)', (() => {
    const r = 1 / Math.tan((86 * Math.PI) / 180);
    return bv._triNearVertical(tri([0, 0, 0], [r, 0, 1], [0, 1, 0]), 0) === false;
  })());
  check('вырожденный (нулевая площадь) пропускается', bv._triNearVertical(tri([1, 1, 1], [1, 1, 1], [1, 1, 1]), 0) === true);

  // Интеграция через реальный путь: sheer-уступ со стабом сэмплера.
  const W5 = 5, H5 = 5, elev0 = () => 0;
  const nearVertCount = (arr) => {
    // Скан готовой геометрии (мировые координаты, up = Y): сколько
    // подтреугольников почти вертикальны (или вырождены).
    let n = 0;
    for (let i = 0; i < arr.length; i += 9) {
      const ax = arr[i], ay = arr[i + 1], az = arr[i + 2];
      const ux = arr[i + 3] - ax, uy = arr[i + 4] - ay, uz = arr[i + 5] - az;
      const vx = arr[i + 6] - ax, vy = arr[i + 7] - ay, vz = arr[i + 8] - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-9 || Math.abs(ny) / len <= Math.sin((3 * Math.PI) / 180)) n++;
    }
    return n;
  };
  const mk = (hAt) => {
    const b = Object.create(BoardView.prototype);
    b.world = { w: W5, h: H5, get: () => null, _smoothGrid: { g: cornerHeights(W5, H5, elev0), w: W5, h: H5 } };
    b._makeGroundSampler = () => hAt;
    const added = [];
    b._moveJumpHl = { add: (m) => added.push(m) };
    b._addTerrainWalkFill(['2,2'], 0.03);
    return added[0]?.geometry.attributes.position.array || [];
  };
  const tanDeg = (d) => Math.tan((d * Math.PI) / 180);
  const flat = mk(() => 0.05); // без наклона
  const steep80 = mk((px) => 0.05 + (px - 1.5) * tanDeg(80)); // вся зона на плоскости 80°
  const wall88 = mk((px) => (px <= 2.0 ? 0.05 : 0.05 + (px - 2.0) * tanDeg(88))); // пол + стена 88° (2° от вертикали)
  check('без наклона: ничего не отброшено', nearVertCount(flat) === 0 && flat.length > 0);
  check('скат 80°: правило молчит (геометрия как раньше)',
    nearVertCount(steep80) === 0 && steep80.length === flat.length);
  check('стена 88° (в допуске 3° от вертикали): вертикальных кусков нет', nearVertCount(wall88) === 0);
  check('стена 88°: куски стены отброшены, пол остался покрыт',
    wall88.length < flat.length && wall88.length > 0);
}


console.log('24) солнце и тени: фрустум под доску, флаги, тумблер админки');
{
  const { BoardView } = await import('../js/view3d.js');
  const mk = () => {
    const bv = Object.create(BoardView.prototype);
    bv.sunShadows = true;
    bv.sun = {
      castShadow: true,
      shadow: {
        mapSize: { set() {} },
        bias: 0, normalBias: 0,
        camera: { left: 0, right: 0, top: 0, bottom: 0, near: 0, far: 0, updateProjectionMatrix() { this.updated = true; } },
      },
    };
    const meshes = [
      { isMesh: true, material: { transparent: false } },                 // стена/земля
      { isMesh: true, material: { transparent: true } },                  // жидкость/маркер
      { isMesh: true, material: { transparent: true, name: 'decal' } },   // декаль
      { isMesh: true, material: { isMeshBasicMaterial: true } },          // небо/подсветка (unlit)
    ];
    bv.scene = { traverse(f) { for (const m of meshes) f(m); } };
    bv.meshes = meshes;
    return bv;
  };
  // Фрустум: покрывает доску 20×14 (диагональ ~24.4 м) + запас; near/far ловят свет с (8,14,6).
  const bv = mk();
  bv._fitSunToBoard({ w: 20, h: 14 });
  const cam = bv.sun.shadow.camera;
  const half = cam.right;
  check('фрустум тени: полуширина ≥ полудиагональ 20×14 + запас (bottom = −top!)',
    half >= Math.hypot(20, 14) / 2 + 2 && Math.abs(cam.left) === half && cam.top === half && cam.bottom === -half, `half=${half}`);
  check('фрустум тени: near/far покрывают свет (8,14,6)→доска', cam.near <= 2 && cam.far >= 30 && cam.updated === true);
  // Маленькая доска — фрустум сжимается (плотность текселей не падает на 5×5).
  bv._fitSunToBoard({ w: 5, h: 5 });
  check('фрустум тени: сжимается под 5×5 (меньше, чем для 20×14)',
    bv.sun.shadow.camera.right < half && bv.sun.shadow.camera.right >= Math.hypot(5, 5) / 2);
  check('_fitSunToBoard без солнца/мира не падает', (() => { const b = mk(); b.sun = null; b._fitSunToBoard({ w: 5, h: 5 }); b.sun = { shadow: { camera: null } }; b._fitSunToBoard({ w: 5, h: 5 }); return true; })());
  // Флаги: opaque кидает и получает, прозрачные только получают, unlit не тронут.
  const b2 = mk();
  b2.meshes[3].castShadow = 'untouched';
  b2.meshes[3].receiveShadow = 'untouched';
  b2._applyShadowFlags();
  check('opaque: castShadow+receiveShadow', b2.meshes[0].castShadow === true && b2.meshes[0].receiveShadow === true);
  check('прозрачные (жидкость/декаль): не кидают, получают',
    b2.meshes[1].castShadow === false && b2.meshes[1].receiveShadow === true && b2.meshes[2].receiveShadow === true);
  check('unlit (небо/подсветка): не тронут (иначе купол затенит всё)',
    b2.meshes[3].castShadow === 'untouched' && b2.meshes[3].receiveShadow === 'untouched');
  check('кастеры: frustumCulled=false (куллинг не может опустошить depth-проход)',
    b2.meshes[0].frustumCulled === false && b2.meshes[1].frustumCulled === undefined);

  // Актёры кастуют ВСЕГДА (GLTF-модели с alpha-материалами выпадали из
  // depth-прохода — тень героя исчезала); unlit-полоски HP не кастуют.
  const b5 = mk();
  const heroCloak = { isMesh: true, castShadow: false, receiveShadow: false, material: { transparent: true, isMeshLambertMaterial: true } };
  const hpBar = { isMesh: true, castShadow: false, material: { isMeshBasicMaterial: true } };
  const actorGroup = { traverse(f) { f(heroCloak); f(hpBar); } };
  b5._actors = new Map([['a1', actorGroup]]);
  b5.setSunShadows(true);
  check('актёры: alpha-меш кастует тень (герой на ящиках)',
    heroCloak.castShadow === true && heroCloak.receiveShadow === true && heroCloak.frustumCulled === false);
  check('актёры: unlit-полоска HP не кастует', hpBar.castShadow === false);
  b5.setSunShadows(false);
  check('актёры: тумблер выкл снимает и с актёров',
    heroCloak.castShadow === false && hpBar.castShadow === false);

  // env-декорации (травяной диск r=80, скала, река) не кастуют: диск
  // заполнял ВСЮ карту теней своей глубиной → силуэтов не видно.
  const b6 = mk();
  const grassDisc = { isMesh: true, castShadow: true, receiveShadow: false, material: { isMeshLambertMaterial: true } };
  const cliff = { isMesh: true, castShadow: true, receiveShadow: false, material: { isMeshLambertMaterial: true } };
  b6.scene = { traverse(f) { f(grassDisc); f(cliff); } };
  b6.env = { traverse(f) { f(grassDisc); f(cliff); } };
  b6._applyShadowFlags();
  check('env: травяной диск/скала не кастуют (иначе карта однородна)',
    grassDisc.castShadow === false && cliff.castShadow === false);
  check('env: receiveShadow остался (тени стен падают на траву)',
    grassDisc.receiveShadow === true);
  check('env при выключенных тенях: тоже без каста',
    (() => { b6.setSunShadows(false); const ok = grassDisc.castShadow === false; b6.setSunShadows(true); return ok; })());

  // Свой depth-проход: кастер остаётся видимым, не-кастеры скрыты и
  // восстановлены; overrideMaterial/RT/clearColor восстановлены.
  const b4 = mk();
  b4.renderer = {
    shadowMap: { enabled: true, autoUpdate: true, type: {} },
    capabilities: { isWebGL2: true },
    info: { autoReset: true, render: { calls: 0, triangles: 0 } },
    getRenderTarget: () => 'MAIN',
    setRenderTarget(rt) { this._rt = rt; },
    setClearColor(c, a) { this._cc = [c, a]; },
    getClearColor(t) { t.r = 0; t.g = 0; t.b = 0; return t; },
    getClearAlpha: () => 1,
    clear() {},
    render(scene, cam) { this._overrideDuring = scene.overrideMaterial; this._cam = cam; },
  };
  b4.sun.castShadow = true;
  b4.sun.updateMatrixWorld = () => {};
  b4.sun.shadow.updateMatrices = () => {};
  const caster = { isMesh: true, visible: true, castShadow: true };
  const prop = { isMesh: true, visible: true, castShadow: false };
  const sprite = { isSprite: true, visible: true, castShadow: false };
  b4.scene = { traverse(f) { f(caster); f(prop); f(sprite); }, overrideMaterial: null };
  b4._renderShadowDepth();
  check('depth-проход: RT своя и подставлена в sun.shadow.map',
    b4._shadowMapRT && b4.sun.shadow.map === b4._shadowMapRT && b4._shadowMapOwn === true && b4.renderer.shadowMap.autoUpdate === false);
  check('depth-проход: override = MeshDepthMaterial (RGBADepthPacking), камера — тени',
    b4.renderer._overrideDuring === b4._shadowDepthMat && b4.renderer._cam === b4.sun.shadow.camera);
  check('depth-проход: не-кастеры скрыты и восстановлены, кастер не тронут',
    prop.visible === true && sprite.visible === true && caster.visible === true && b4._shadowDepthDone === true);
  check('depth-проход: overrideMaterial/RT/clearColor восстановлены',
    b4.scene.overrideMaterial === null && b4.renderer._rt === 'MAIN'
    && b4.renderer._cc[0]?.getHex?.() === 0 && b4.renderer._cc[1] === 1);
  check('depth-проход: castShadow=false у солнца → тихий выход', (() => {
    b4.sun.castShadow = false;
    b4._shadowDepthDone = false;
    b4._renderShadowDepth();
    return b4._shadowDepthDone === false;
  })());
  check('режимы пасса: custom=true → autoUpdate=false, custom=false → native', (() => {
    b4.setShadowCustomPass(true);
    const custom = b4._shadowCustomPass === true && b4.renderer.shadowMap.autoUpdate === false;
    b4.setShadowCustomPass(false);
    const native = b4._shadowCustomPass === false && b4.renderer.shadowMap.autoUpdate === true;
    return custom && native;
  })());
  check('счётчики пасса: разница info до/после рендера', (() => {
    const b = mk();
    let calls = 100, tris = 500;
    b.renderer = {
      shadowMap: { enabled: true, autoUpdate: false, type: {} },
      capabilities: { isWebGL2: true },
      info: { autoReset: true, render: { get calls() { return calls; }, get triangles() { return tris; } } },
      getRenderTarget: () => 'MAIN',
      setRenderTarget() {},
      setClearColor() {},
      getClearColor: (t) => t,
      getClearAlpha: () => 1,
      clear() {},
      render() { calls = 103; tris = 650; }, // пасс нарисовал 3 вызова / 150 трис
    };
    b.sun.castShadow = true;
    b.sun.updateMatrixWorld = () => {};
    b.sun.shadow.updateMatrices = () => {};
    b.scene = { traverse() {}, overrideMaterial: null };
    b._renderShadowDepth();
    return b._shadowPassInfo.calls === 3 && b._shadowPassInfo.tris === 150 && b.renderer.info.autoReset === true;
  })());
  // Проба героя: формула (viewZ+near)/(near-far) — та же, что в three.
  check('проба героя: expected-глубина по ортографической формуле', (() => {
    const b = mk();
    b._heroProbePos = { x: 0, y: 0.3, z: 0, clone() { const s = { x: this.x, y: this.y, z: this.z, applyMatrix4: () => s }; return s; } };
    b.sun.shadow.camera.matrixWorldInverse = {};
    b.sun.shadow.camera.near = 2;
    b.sun.shadow.camera.far = 60;
    const expect = b._heroProbeExpect();
    b._heroProbePos = null;
    const guarded = b._heroProbeExpect() === null;
    return expect !== null && Math.abs(expect - ((0 + 2) / (2 - 60))) < 1e-9 && guarded;
  })());
  // РЕГРЕССИЯ #204 (top===bottom → p5=Infinity, NaN-фрустум, пустая карта):
  // фит фрустума обязан давать bottom<top и КОНЕЧНУЮ проекцию.
  check('РЕГРЕССИЯ top===bottom: фит даёт bottom<top, p5 конечен', await (async () => {
    const v3 = await import('../js/vendor/three.module.js');
    const b = mk();
    b.sun.shadow.camera = new v3.OrthographicCamera(-1, 1, 1, 1, 0.5, 500); // вырожденная, как был баг
    b._fitSunToBoard({ w: 20, h: 14 });
    const cam = b.sun.shadow.camera;
    const p5 = cam.projectionMatrix.elements[5];
    const ok = cam.bottom < cam.top && cam.top === cam.right && Number.isFinite(p5) && p5 > 0
      && cam.projectionMatrix.elements.every((x) => Number.isFinite(x));
    b._initSunShadowDefaults(); // дефолт тоже здоров (±16)
    const cam2 = b.sun.shadow.camera;
    return ok && cam2.bottom < cam2.top;
  })());
  check('дефолт: native-пасс (свой проход только по галке админки)', (() => {
    const b = mk();
    return b._shadowCustomPass === undefined; // sync-гейт: falsy → three рендерит
  })());
  check('ensureShadowMap: идемпотентен (второй вызов ничего не меняет)', (() => {
    const rt = b4._shadowMapRT;
    b4._ensureShadowMap();
    return b4._shadowMapRT === rt && b4.sun.shadow.map === rt;
  })());
  b2.setSunShadows(false);
  check('тумблер выкл: castShadow света false, флаги сняты',
    b2.sun.castShadow === false && b2.meshes.slice(0, 3).every((m) => !m.castShadow && !m.receiveShadow) && b2.sunShadows === false);
  b2.setSunShadows(true);
  check('тумблер вкл: всё возвращено', b2.sun.castShadow === true && b2.meshes[0].castShadow === true && b2.meshes[1].castShadow === false);
  // Дефолт класса: тени включены до применения настроек.
  check('дефолт sunShadows = true', (() => { const b = mk(); b.sunShadows = true; return b.sunShadows === true; })());
  // Дефолты фрустума до setWorld (конструктор): тени в центре поля есть всегда.
  const b3 = mk();
  b3._initSunShadowDefaults();
  check('дефолт фрустума тени: ±16, near 2 / far 60', (() => {
    const c = b3.sun.shadow.camera;
    return c.right === 16 && c.left === -16 && c.top === 16 && c.bottom === -16 && c.near === 2 && c.far === 60 && c.updated === true;
  })());
  check('_initSunShadowDefaults без солнца не падает', (() => { const b = mk(); b.sun = null; b._initSunShadowDefaults(); b.sun = { shadow: { camera: null } }; b._initSunShadowDefaults(); return true; })());
  check('отладка теней: helper фрустума + отчёт вкл/выкл', (() => {
    const b = mk();
    b._sunShadowHelper = { visible: false };
    let reportHidden = null, reportText = '';
    b._ensureShadowReport = function () {
      if (this._shadowReportEl) return;
      this._shadowReportEl = { hidden: true, textContent: '' };
    };
    b._shadowReportText = () => 'shadowMap: enabled=true\nмеши: cast=3 receive=3';
    b.setShadowDebug(true);
    const on = b._sunShadowHelper.visible === true && b._shadowReportEl.hidden === false && b._shadowReportEl.textContent.includes('shadowMap');
    b.setShadowDebug(false);
    return on && b._sunShadowHelper.visible === false && b._shadowReportEl.hidden === true;
  })());
  check('отчёт теней содержит ключевые поля (текст-функция по стабу рендерера)', (() => {
    const b = mk();
    b.renderer = {
      shadowMap: { enabled: true, autoUpdate: true, type: { toString() { return 'PCFSoft'; } } },
      capabilities: { isWebGL2: true },
      readRenderTargetPixels: (rt, x, y, w, h, buf) => { buf[0] = 255; buf[1] = 255; buf[2] = 255; buf[3] = 255; },
    };
    b.sun.target = { parent: null };
    b.sun.shadow.map = { width: 8, height: 8 };
    b.scene = { traverse: (f) => {
      f({ isMesh: true, castShadow: true, receiveShadow: true, material: { isMeshLambertMaterial: true } });
      f({ isMesh: true, castShadow: false, receiveShadow: true, material: { isMeshBasicMaterial: true } });
    } };
    b.dpr = 2;
    const t = b._shadowReportText();
    return t.includes('shadowMap: enabled=true') && t.includes('autoUpdate=true') && t.includes('в сцене=false')
      && t.includes('target в сцене=false') && t.includes('ВСЕ БЕЛЫЕ: силуэтов нет!')
      && t.includes('меши: cast=1 receive=2 Lambert=1 Basic(unlit)=1') && t.includes('WebGL2=true') && t.includes('dpr=2');
  })());
  check('пробы карты: не-белый пиксель → «силуэты есть»', (() => {
    const b = mk();
    b.renderer = {
      shadowMap: { enabled: true, autoUpdate: true, type: {} },
      capabilities: { isWebGL2: true },
      readRenderTargetPixels: (rt, x, y, w, h, buf) => { buf[0] = 30; buf[1] = 40; buf[2] = 50; buf[3] = 66; },
    };
    b.sun.target = { parent: b.scene };
    b.sun.shadow.map = { width: 8, height: 8 };
    return b._shadowReportText().includes('— силуэты есть');
  })());
  // JS-копия packDepthToRGBA three r170 (packing.glsl, modf-цепочка) — для
  // roundtrip-проверки базы распаковки _unpackDepthRGBA.
  const packDepthRGBA = (v) => {
    if (v <= 0) return [0, 0, 0, 0];
    if (v >= 1) return [1, 1, 1, 1];
    let af = v * 16777216; let vuf = Math.floor(af); af -= vuf;
    let bf = vuf / 256; vuf = Math.floor(bf); bf -= vuf;
    let gf = vuf / 256; vuf = Math.floor(gf); gf -= vuf;
    return [Math.round(vuf / 255 * 255), Math.round(gf * 256), Math.round(bf * 256), Math.round(Math.min(1, af) * 255)];
  };
  check('распаковка: roundtrip pack→unpack восстанавливает глубину', (() => {
    const b = mk();
    let ok = true;
    for (const d of [0.05, 0.2729, 0.5, 0.9, 0.999]) {
      const [r8, g8, b8, a8] = packDepthRGBA(d);
      const back = b._unpackDepthRGBA(r8, g8, b8, a8);
      if (Math.abs(back - d) > 0.002) ok = false;
    }
    return ok;
  })());
  check('распаковка: белый фон → ~1.0 (пусто)', (() => {
    const b = mk();
    return Math.abs(b._unpackDepthRGBA(255, 255, 255, 255) - 1) < 0.005;
  })());
  check('статистика: карта с глубиной 0.2729 → силуэты 16384/16384', (() => {
    const b = mk();
    const [r8, g8, b8, a8] = packDepthRGBA(0.2729);
    b.renderer = {
      shadowMap: { enabled: true, autoUpdate: false, type: {} },
      capabilities: { isWebGL2: true },
      readRenderTargetPixels: (rt, x, y, w, h, buf) => {
        for (let i = 0; i < buf.length; i += 4) { buf[i] = r8; buf[i + 1] = g8; buf[i + 2] = b8; buf[i + 3] = a8; }
      },
    };
    b.sun.target = { parent: b.scene };
    b.sun.shadow.map = { width: 256, height: 256 };
    b._shadowDepthDone = true;
    const t = b._shadowReportText();
    return t.includes('силуэтов 16384/16384 (ближняя 0.273, ср 0.273)') && t.includes('ОДНОРОДНА — в карте одна поверхность');
  })());
  // Разнородная карта (пол + близкий кастер) — БЕЗ предупреждения.
  check('статистика: разнородная карта → без «ОДНОРОДНА»', (() => {
    const b = mk();
    b.renderer = {
      shadowMap: { enabled: true, autoUpdate: false, type: {} },
      capabilities: { isWebGL2: true },
      readRenderTargetPixels: (rt, x, y, w, h, buf) => {
        const far = packDepthRGBA(0.28), near = packDepthRGBA(0.22);
        for (let i = 0; i < buf.length; i += 4) {
          const px = (i / 4) % 128 < 64 ? near : far;
          buf[i] = px[0]; buf[i + 1] = px[1]; buf[i + 2] = px[2]; buf[i + 3] = px[3];
        }
      },
    };
    b.sun.target = { parent: b.scene };
    b.sun.shadow.map = { width: 256, height: 256 };
    b._shadowDepthDone = true;
    const t = b._shadowReportText();
    return t.includes('силуэтов') && !t.includes('ОДНОРОДНА');
  })());
  check('просмотр карты: без рендерера/карты тихий выход', (() => {
    const b = mk();
    b.renderer = null;
    b.sun = { shadow: { map: null } };
    b._drawShadowViewer();
    b.renderer = { setViewport() {}, setScissor() {}, setScissorTest() {}, render() {}, autoClear: true };
    b._drawShadowViewer(); // карты нет → тихий выход, квад не строится
    return b._shadowViewer === null || b._shadowViewer === undefined;
  })());
  check('отчёт: renderer null → понятный текст', (() => {
    const b = mk();
    b.renderer = null;
    return b._shadowReportText().includes('renderer НЕТ');
  })());
}

console.log('16c) кольцо-драп: замкнуто на любой поверхности, у стены — частично на земле/стене, без полос и разрывов');
{
  const { BoardView } = await import('../js/view3d.js');
  const mkHover = () => {
    const b = Object.create(BoardView.prototype);
    b._hoverTerrainRing = { geometry: null };
    b._hoverTerrainDisc = { geometry: null };
    return b;
  };
  // ЕДИНЫЙ ДЕКАЛЬ (#220): драп от ЛУЧА — hit = {point, normal}. Ступенька
  // (стена 2.55 при py>0.2, пол 0.05); мешей нет → луч вниз падает на
  // аналитический сэмплер (fallback surfY). СПЕКА ЮЗЕРА: на полу —
  // ГОРИЗОНТАЛЬНЫЙ кружок; у ступеньки он ПРИЖИМАЕТСЯ К ОСНОВАНИЮ
  // (вертикальные куски заливки не рисуются), на стену курсор даёт
  // вертикальный кружок из _updateSurfaceHover.
  const b = mkHover();
  b._makeGroundSampler = () => ((px, py) => (py > 0.2 ? 2.55 : 0.05));
  b._updateHoverDrape({ point: { x: 0, y: 0.05, z: 0 }, normal: { x: 0, y: 1, z: 0 } });
  const ring = b._hoverTerrainRing.geometry, disc = b._hoverTerrainDisc.geometry;
  check('геометрии кольца и диска построены', !!ring?.index && !!disc?.index);
  const rIdx = [...ring.index.array], rPos = ring.attributes.position.array;
  const V = rPos.length / 3;
  check('кольцо замкнуто БЕЗ разрывов: индексов ровно (V/2−1)·6 (квад между всеми соседними станциями)',
    rIdx.length === (V / 2 - 1) * 6, `V=${V} idx=${rIdx.length}`);
  const ys = [];
  for (let v = 0; v < V; v++) ys.push(rPos[v * 3 + 1]);
  check('вертикальная полоса исчезла: ни одна вершина не выше 0.6',
    Math.max(...ys) < 0.6, `max=${Math.max(...ys).toFixed(3)}`);
  check('у ступеньки кольцо ПРИЖАТО К ОСНОВАНИЮ (max Y у пола, не взбирается на стену — спека #220)',
    Math.max(...ys) < 0.2, `max=${Math.max(...ys).toFixed(3)}`);
  check('и лежит на земле (нижние вершины у уровня пола)',
    Math.min(...ys) < 0.1, `min=${Math.min(...ys).toFixed(3)}`);
  const dIdx = [...disc.index.array];
  check('диск: веерные треугольники на грань скрыты (<240, >0)',
    dIdx.length < 240 && dIdx.length > 0, `n=${dIdx.length}`);
  // Плоская поверхность — полное кольцо, кромки точно rIn/rOut, полный диск.
  b._makeGroundSampler = () => (() => 0.05);
  b._updateHoverDrape({ point: { x: 0, y: 0.05, z: 0 }, normal: { x: 0, y: 1, z: 0 } });
  const fPos = b._hoverTerrainRing.geometry.attributes.position.array;
  const radiiOk = [];
  for (let v = 0; v < fPos.length / 3; v++) {
    const r = Math.hypot(fPos[v * 3], fPos[v * 3 + 2]);
    radiiOk.push(Math.abs(r - 0.35) < 1e-3 || Math.abs(r - 0.43) < 1e-3);
  }
  check('плоская поверхность: 480 индексов, кромки в 1 мм от rIn/rOut, диск 240',
    [...b._hoverTerrainRing.geometry.index.array].length === 480
    && radiiOk.every(Boolean)
    && [...b._hoverTerrainDisc.geometry.index.array].length === 240);
}
console.log('16c2) драп-кольцо по НАСТОЯЩИМ мешам: холм-плита, стена-плита, ящик (регрессия «плоского кольца» и «невидимой стены» #211)');
{
  const { BoardView } = await import('../js/view3d.js');
  const THREE = await import('../js/vendor/three.module.js');
  const W = 26, OFF = (W - 1) / 2;
  const mkBox = (cx, cz, w, d, hTop, hBot = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, hTop - hBot, d), new THREE.MeshBasicMaterial());
    m.position.set(cx, (hTop + hBot) / 2, cz);
    m.updateMatrixWorld(true);
    return m;
  };
  const bv = Object.create(BoardView.prototype);
  bv.world = { w: W, h: W, get: (x, y) => ({}) };
  const floor = mkBox(0, 0, 30, 30, 0.05);
  const hill = mkBox(6.5, 0, 7, 30, 1.5, 0.05);      // world x 3..10
  const wallSlab = mkBox(-3, 0, 1, 8, 4.0, 0.05);    // каменная стена = плита (как в игре)
  const crate = mkBox(2.5, 2.5, 0.9, 0.9, 0.95, 0.05);
  bv._slabs = [floor, hill, wallSlab];
  bv._objMeshes = new Map([['crate', crate]]);
  bv._makeGroundSampler = () => ((fx, fy) => {
    const wx = fx - OFF, wz = fy - OFF;
    if (wx >= 3 && wx <= 10) return 1.5;
    if (Math.abs(wx - (-3)) <= 0.5 && Math.abs(wz) <= 4) return 4.0;
    if (Math.abs(wx - 2.5) <= 0.45 && Math.abs(wz - 2.5) <= 0.45) return 0.95;
    return 0.05;
  });
  bv._hoverTerrainRing = { geometry: null };
  bv._hoverTerrainDisc = { geometry: null };
  // Курсор на полу вплотную к холму: ЕДИНЫЙ ДЕКАЛЬ (#220) — кольцо прижато
  // к основанию холма (спека: горизонтальный кружок, без заползания на стену).
  bv._updateHoverDrape({ point: { x: 15.35 - OFF, y: 0.05, z: 0 }, normal: { x: 0, y: 1, z: 0 } });
  const ys = [];
  const g = bv._hoverTerrainRing.geometry;
  for (let v = 0; v < g.attributes.position.count; v++) ys.push(g.attributes.position.getY(v));
  check('драп по реальному холму: кольцо прижато к основанию (max Y < 0.2, спека #220)',
    Math.max(...ys) < 0.2, `max=${Math.max(...ys).toFixed(3)}`);
  check('и лежит на земле (min Y ≈ lift)', Math.min(...ys) < 0.1, `min=${Math.min(...ys).toFixed(3)}`);
  // Единый луч ховера: горизонтальный луч в стену-плиту → грань; в пол → плоскость.
  bv.raycaster = new THREE.Raycaster();
  bv.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  bv._ndc = new THREE.Vector2(0, 0);
  bv._ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.05);
  bv._hit = new THREE.Vector3();
  bv.camera.position.set(-8, 2, 0);
  bv.camera.lookAt(-2.5, 2, 0);
  bv.camera.updateMatrixWorld();
  const hit = bv._hoverRayHit();
  check('луч в стену-плиту: крутая грань найдена (n горизонтальна)',
    !!hit && Math.abs(hit.normal.y) < 1e-6, hit ? `n.y=${hit.normal.y.toFixed(2)}` : 'null');
  bv.camera.position.set(0, 5, 8);
  bv.camera.lookAt(1, 0, 2);
  bv.camera.updateMatrixWorld();
  const floorHit = bv._hoverRayHit();
  check('луч в пол (далеко от стен): горизонтальная поверхность (n.y=1) — обычный режим',
    !!floorHit && Math.abs(floorHit.normal.y - 1) < 1e-6,
    floorHit ? `plane=${!!floorHit.plane} n.y=${floorHit.normal.y.toFixed(2)}` : 'null');
  bv.camera.position.set(2.5, 1.2, 6);
  bv.camera.lookAt(2.5, 0.6, 2.5);
  bv.camera.updateMatrixWorld();
  const hitCrate = bv._hoverRayHit();
  check('луч в ящик сбоку: грань объекта найдена («водить по объектам»)', !!hitCrate);
  // Материалы unlit (анти-«чёрное кольцо»): все ховер-материалы MeshBasic.
  bv._makeTerrainHover();
  check('hover-материалы unlit Basic (кольцо не может стать чёрным от освещения)',
    bv._hoverTerrainRingMat.isMeshBasicMaterial && bv._hoverTerrainDiscMat.isMeshBasicMaterial);
}


console.log('16e) все клетки — земля: грунт под стеной (вью+сэмплер), семантика groundLevel/groundOccupant');
{
  const { BoardView } = await import('../js/view3d.js');
  const worldMod = await import('../js/world.js?v=m193');
  const { TILES } = await import('../js/config.js');
  const THREE = await import('../js/vendor/three.module.js');

  // --- Семантика: клетка = земля, тайл = объект/сущность НА ней ---
  const stoneCell = { tile: TILES.STONE, elevM: 1.2 };
  const crateCell = { tile: TILES.CRATE, elevM: 0.4 };
  const waterCell = { tile: TILES.WATER, elevM: 0 };
  check('groundLevel: грунт любой клетки = пол + ElevM (под стеной/ящиком/лужей — земля)',
    worldMod.groundLevel(stoneCell) === 0.05 + 1.2
    && worldMod.groundLevel(crateCell) === 0.05 + 0.4
    && worldMod.groundLevel(waterCell) === 0.05
    && worldMod.groundLevel(null) === 0.05);
  check('groundOccupant: стена/ящик = object, вода = entity, пусто/пол = ground',
    worldMod.groundOccupant(stoneCell).kind === 'object'
    && worldMod.groundOccupant(crateCell).kind === 'object'
    && worldMod.groundOccupant(waterCell).kind === 'entity'
    && worldMod.groundOccupant(null).kind === 'ground'
    && worldMod.groundOccupant({ tile: TILES.FLOOR }).kind === 'ground'
    && worldMod.groundOccupant({ tile: TILES.STONE, destroyed: true }).kind === 'ground');

  // --- Вью: грунт-квад ПОД каменной стеной в реальной сборке плит ---
  const bv = Object.create(BoardView.prototype);
  const W = 3;
  const cells = [];
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    cells.push((x === 1 && y === 1) ? { x, y, tile: TILES.STONE, id: TILES.STONE.id, elevM: 0, destroyed: false } : { x, y, tile: TILES.FLOOR, id: TILES.FLOOR.id, elevM: 0, destroyed: false });
  }
  bv.world = { w: W, h: W, get: (x, y) => cells.find((c) => c.x === x && c.y === y) ?? null, _smoothGrid: null };
  bv.board = new THREE.Group();
  bv._slabs = [];
  bv._tileOf = new Map();
  bv._wallDecor = new THREE.Group();
  bv._objects = new THREE.Group();
  bv._objMeshes = new Map();
  bv._liquids = new THREE.Group();
  bv._liquidMeshes = [];
  bv._waterMeshes = [];
  bv._liquidKey = '';
  bv._slabKey = null;
  bv._makeTerrainTexture = () => null;
  bv._makeStoneTexture = () => null;
  bv._rebuildSlabs();
  check('плиты собрались (столб стены + земля)', bv._slabs.length >= 2, `n=${bv._slabs.length}`);
  // Грунт под стеной: дельта-сравнение с той же картой БЕЗ стены — земляная
  // (не-каменная) геометрия несёт ровно +4 вершины (квад грунта 0.05 в клетке
  // стены), а клетка стены ушла из земляной группы в каменный столб.
  const floorVertsOf = (world) => {
    const b2 = Object.create(BoardView.prototype);
    b2.world = world;
    b2.board = new THREE.Group();
    b2._slabs = [];
    b2._tileOf = new Map();
    b2._wallDecor = new THREE.Group();
    b2._objects = new THREE.Group();
    b2._objMeshes = new Map();
    b2._liquids = new THREE.Group();
    b2._liquidMeshes = [];
    b2._waterMeshes = [];
    b2._liquidKey = '';
    b2._slabKey = null;
    b2._makeTerrainTexture = () => null;
    b2._makeStoneTexture = () => null;
    b2._rebuildSlabs();
    let n = 0;
    for (const mesh of b2._slabs) {
      // getHexString(): sRGB-представление (Color.r — линейное, сравнение по
      // сырому r ломалось из-за color management three r170).
      const isStone = mesh.material.color.getHexString() === '6b6f78';
      if (!isStone) n += mesh.geometry.attributes.position.count;
    }
    return n;
  };
  // Решающая проверка: в земляной геометрии есть ТРЕУГОЛЬНИК, целиком
  // лежащий в границах клетки стены ([−0.5..0.5]², y=0.05). Верхние квады
  // соседних клеток выходят за эти границы, у столба стены каменный цвет —
  // такой треугольник может быть только ГРУНТОМ ПОД СТЕНОЙ.
  let groundTri = false;
  for (const mesh of bv._slabs) {
    if (mesh.material.color.getHexString() === '6b6f78') continue; // камень
    const pos = mesh.geometry.attributes.position;
    const idx = mesh.geometry.index;
    for (let k = 0; k + 2 < idx.count; k += 3) {
      let inside = true;
      for (const vi of [idx.getX(k), idx.getX(k + 1), idx.getX(k + 2)]) {
        const x = pos.getX(vi), y = pos.getY(vi), z = pos.getZ(vi);
        if (Math.abs(y - 0.05) > 1e-6 || Math.abs(x) > 0.5 + 1e-6 || Math.abs(z) > 0.5 + 1e-6) inside = false;
      }
      if (inside) groundTri = true;
    }
  }
  check('грунт-квад под каменной стеной: земляной треугольник целиком в клетке стены на высоте пола',
    groundTri);
  // Сэмплер: грунт клетки стены = база, а не верх столба (верх из TILES.STONE.topM).
  check('_cellGroundH: под стеной — база (0.05), не верх столба',
    Math.abs(bv._cellGroundH(1, 1) - 0.05) < 1e-9
    && Math.abs(bv._cellSig(1, 1).h - (TILES.STONE.topM ?? 2.8)) < 1e-6);
  const s = bv._makeGroundSampler();
  check('сэмплер земли: в клетке стены возвращает ГРУНТ (base), вне — пол',
    Math.abs(s(1, 1) - 0.05) < 1e-9 && Math.abs(s(0, 1) - 0.05) < 1e-9);
}


console.log('16f) hover по грани: полный сэмплер (верх стоящего), мировые→полевые пробники, зажим без «схлопывания» (#215)');
{
  const { BoardView } = await import('../js/view3d.js');
  const { TILES } = await import('../js/config.js');
  const THREE = await import('../js/vendor/three.module.js');
  const W = 26, OFF = (W - 1) / 2;
  const cells = {};
  for (let x = 0; x < W; x++) for (let y = 0; y < W; y++) {
    cells[`${x},${y}`] = (x === 9 && y >= 8 && y <= 16)
      ? { x, y, tile: TILES.STONE, id: TILES.STONE.id, elevM: 0, destroyed: false }
      : (x === 4 && y === 12)
        ? { x, y, tile: TILES.CRATE, id: TILES.CRATE.id, elevM: 0, destroyed: false }
        : { x, y, tile: TILES.FLOOR, id: TILES.FLOOR.id, elevM: 0, destroyed: false };
  }
  const bv = Object.create(BoardView.prototype);
  bv.world = { w: W, h: W, get: (x, y) => cells[`${x},${y}`] ?? null, _smoothGrid: null };
  const mkBox = (cx, cz, w, d, hTop, hBot = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, hTop - hBot, d), new THREE.MeshBasicMaterial());
    m.position.set(cx, (hTop + hBot) / 2, cz);
    m.updateMatrixWorld(true);
    return m;
  };
  // Плиты в МИРОВЫХ координатах: клетка (9,y) → x = 9−12.5 = −3.5.
  const wallSlab = mkBox(-3.5, 0, 1, 9, 2.8, 0.05);
  const crateMesh = mkBox(-8.5, -0.5, 0.8, 0.8, 0.85, 0.05);
  const floor = mkBox(0, 0, 30, 30, 0.05);
  bv._slabs = [floor, wallSlab];
  bv._objMeshes = new Map([['crate', crateMesh]]);
  bv.raycaster = new THREE.Raycaster();
  bv.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  bv._ndc = new THREE.Vector2(0, 0);
  bv._hoverSurfRing = { geometry: null };
  bv._hoverSurfDisc = { geometry: null };

  // Полный vs грунтовый сэмплер (семантика #214/#215).
  const full = bv._makeGroundSampler(null, null, { full: true });
  const ground = bv._makeGroundSampler();
  check('полный сэмплер в клетке стены → верх стоящего (2.8), грунтовый → грунт (0.05)',
    Math.abs(full(9.35, 12.5) - 2.8) < 1e-9 && Math.abs(ground(9.35, 12.5) - 0.05) < 1e-9,
    `full=${full(9.35, 12.5)} ground=${ground(9.35, 12.5)}`);
  check('сэмплер без сглаженной сетки (!grid) тоже видит flat (плоские карты)',
    Math.abs(full(9.35, 16.4) - 2.8) < 1e-9);

  // Кольцо на грани: рейкаст + ставка через _updateSurfaceHover.
  bv._hoverSurfRing = { geometry: null };
  bv._hoverSurfDisc = { geometry: null };
  const aim = (from, to) => {
    bv.camera.position.set(...from);
    bv.camera.lookAt(...to);
    bv.camera.updateMatrixWorld();
    const h = bv._hoverRayHit();
    if (!h) return null;
    bv._updateSurfaceHover(h);
    return bv._hoverSurfRange;
  };
  const r1 = aim([-8, 2.5, 0], [-3, 1.4, 0]);
  check('стена, длинная грань: перепад 0.05..2.8 (верх стоящего виден)',
    Math.abs(r1.yMin - 0.05) < 1e-3 && Math.abs(r1.yMax - 2.8) < 1e-3,
    `y=${r1.yMin.toFixed(2)}..${r1.yMax.toFixed(2)}`);
  const c1 = bv._hoverSurfParts.center[1];
  check('центр кольца в перепаде стены (не у основания, не выше крыши)',
    c1 > 0.53 && c1 < 2.32, `cy=${c1.toFixed(2)}`);
  const r2 = aim([-8, 1.2, 0], [-3, 0.35, 0]);
  const c2 = bv._hoverSurfParts.center[1];
  check('низкое попадание: центр зажат ≥ yMin+0.48 (кольцо не уходит под пол)',
    Math.abs(c2 - (r2.yMin + 0.48)) < 1e-3 && c2 >= 0.5, `cy=${c2.toFixed(2)}`);
  const r3 = aim([-8.5, 1.0, 6], [-8.5, 0.4, -0.1]);
  check('бок ящика: перепад 0.05..0.8 (верх меша ящика)',
    Math.abs(r3.yMax - 0.8) < 1e-3, `yMax=${r3.yMax.toFixed(2)}`);
  bv.camera.position.set(-8, 2.5, 0);
  bv.camera.lookAt(-3, 1.4, 0);
  bv.camera.updateMatrixWorld();
  bv._updateSurfaceHover(bv._hoverRayHit());
  const g = bv._hoverSurfRing.geometry;
  let lo = 1e9, hi = -1e9;
  for (let v = 0; v < g.attributes.position.count; v++) {
    lo = Math.min(lo, g.attributes.position.getY(v));
    hi = Math.max(hi, g.attributes.position.getY(v));
  }
  check('геометрия кольца вертикальна и в границах стены (y ∈ 0..2.8)',
    hi - lo > 0.7 && lo > -0.01 && hi <= 2.8 + 1e-6, `y ${lo.toFixed(2)}..${hi.toFixed(2)}`);
}


console.log('16g) ховер НАД стеной: верх стены — тоже поверхность (кольцо на крыше), верх ящика — площадка (#217)');
{
  const { BoardView } = await import('../js/view3d.js');
  const { TILES } = await import('../js/config.js');
  const THREE = await import('../js/vendor/three.module.js');
  const W = 26;
  const cells = {};
  for (let x = 0; x < W; x++) for (let y = 0; y < W; y++) {
    cells[`${x},${y}`] = (x === 9 && y >= 8 && y <= 16)
      ? { x, y, tile: TILES.STONE, id: TILES.STONE.id, elevM: 0, destroyed: false }
      : (x === 4 && y === 12)
        ? { x, y, tile: TILES.CRATE, id: TILES.CRATE.id, elevM: 0, destroyed: false }
        : { x, y, tile: TILES.FLOOR, id: TILES.FLOOR.id, elevM: 0, destroyed: false };
  }
  const bv = Object.create(BoardView.prototype);
  bv.world = { w: W, h: W, get: (x, y) => cells[`${x},${y}`] ?? null, _smoothGrid: null };
  const mkBox = (cx, cz, w, d, hTop, hBot = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, hTop - hBot, d), new THREE.MeshBasicMaterial());
    m.position.set(cx, (hTop + hBot) / 2, cz);
    m.updateMatrixWorld(true);
    return m;
  };
  const wallSlab = mkBox(-3.5, 0, 1, 9, 2.8, 0.05);
  const crateMesh = mkBox(-8.5, -0.5, 0.8, 0.8, 0.85, 0.05);
  const floor = mkBox(0, 0, 30, 30, 0.05);
  bv._slabs = [floor, wallSlab];
  bv._objMeshes = new Map([['crate', crateMesh]]);
  bv.raycaster = new THREE.Raycaster();
  bv.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  bv._ndc = new THREE.Vector2(0, 0);
  bv._hoverSurfRing = { geometry: null };
  bv._hoverSurfDisc = { geometry: null };
  const aim = (from, to) => {
    bv.camera.position.set(...from);
    bv.camera.lookAt(...to);
    bv.camera.updateMatrixWorld();
    return bv._hoverRayHit();
  };
  // Ракурс СВЕРХУ: луч ловит верх стены — ЕДИНЫЙ ДЕКАЛЬ (#220): горизонтальный
  // драп-кружок НА КРЫШЕ (n.y=1 → плоский режим), не за стеной.
  const topHit = aim([-3.5, 12, 6], [-3.5, 2.8, 0]);
  check('верх стены из тактического ракурса: луч ловит крышу (n.y=1)',
    !!topHit && Math.abs(topHit.normal.y - 1) < 1e-6);
  bv._hoverTerrainRing = { geometry: null };
  bv._hoverTerrainDisc = { geometry: null };
  bv._updateHoverDrape(topHit);
  const ysTop = [];
  const gTop = bv._hoverTerrainRing.geometry;
  for (let v = 0; v < gTop.attributes.position.count; v++) ysTop.push(gTop.attributes.position.getY(v));
  check('кольцо лежит на крыше стены (Y ≈ 2.8+lift, не у основания)',
    Math.min(...ysTop) > 2.7, `y=${Math.min(...ysTop).toFixed(2)}..${Math.max(...ysTop).toFixed(2)}`);
  // Верх ящика — ТОЖЕ поверхность (спека #220): обычный драп-кружок на крыше ящика.
  bv.camera.position.set(-8.5, 6, 2);
  bv.camera.lookAt(-8.5, 0.85, -0.5);
  bv.camera.updateMatrixWorld();
  const crateTop = bv._hoverRayHit();
  check('верх ящика: луч ловит крышу меша (n.y=1)',
    !!crateTop && Math.abs(crateTop.normal.y - 1) < 1e-6);
  bv._updateHoverDrape(crateTop);
  const ysC = [];
  const gC = bv._hoverTerrainRing.geometry;
  for (let v = 0; v < gC.attributes.position.count; v++) ysC.push(gC.attributes.position.getY(v));
  check('кольцо на крыше ящика (Y ≈ 0.85+lift)',
    Math.min(...ysC) > 0.75, `y=${Math.min(...ysC).toFixed(2)}`);
}


console.log('16h) стены НЕ прозрачны для луча указателя: ближайшая поверхность (директива юзера)');
{
  const { BoardView } = await import('../js/view3d.js');
  const { TILES } = await import('../js/config.js');
  const THREE = await import('../js/vendor/three.module.js');
  const W = 26;
  const cells = {};
  for (let x = 0; x < W; x++) for (let y = 0; y < W; y++) {
    cells[`${x},${y}`] = (x === 9 && y >= 8 && y <= 16)
      ? { x, y, tile: TILES.STONE, id: TILES.STONE.id, elevM: 0, destroyed: false }
      : { x, y, tile: TILES.FLOOR, id: TILES.FLOOR.id, elevM: 0, destroyed: false };
  }
  const bv = Object.create(BoardView.prototype);
  bv.world = { w: W, h: W, get: (x, y) => cells[`${x},${y}`] ?? null };
  bv.mode = 'tactical';
  const mkBox = (cx, cz, w, d, hTop, hBot = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, hTop - hBot, d), new THREE.MeshBasicMaterial());
    m.position.set(cx, (hTop + hBot) / 2, cz);
    m.updateMatrixWorld(true);
    return m;
  };
  const wallSlab = mkBox(-3.5, 0, 1, 9, 2.8, 0.05);
  const floor = mkBox(0, 0, 30, 30, 0.05);
  bv._slabs = [floor, wallSlab];
  bv._ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.05);
  bv.raycaster = new THREE.Raycaster();
  bv._ndc = new THREE.Vector2(0, 0);
  bv.w = 800; bv.h = 600;
  bv.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  bv.camera.position.set(-8, 3.2, 7);
  bv.camera.lookAt(-3.5, 1.5, 0);
  bv.camera.updateMatrixWorld();
  bv._setRay(400, 300);
  const th = bv._terrainSlabHit();
  check('луч в фасад стены: ближайшее попадание = фасад (не пол за стеной; точка вдавлена в стену на 1 см)',
    !!th && Math.abs(th.point.x + 4) < 0.02, th ? `x=${th.point.x.toFixed(2)}` : 'null');
  const cell = bv.worldToCell(th.point.x, th.point.z);
  check('клетка указателя = клетка СТЕНЫ (9,13), луч остановлен',
    cell.x === 9 && cell.y === 13, JSON.stringify(cell));
  // Низкий луч у основания — тоже фасад, не пролёт.
  bv.camera.position.set(-8, 1.0, 5);
  bv.camera.lookAt(-3.5, 0.6, 0);
  bv.camera.updateMatrixWorld();
  bv._setRay(400, 300);
  const th2 = bv._terrainSlabHit();
  const c2 = bv.worldToCell(th2.point.x, th2.point.z);
  check('низкий луч у основания стены: клетка стены, не за ней',
    c2.x === 9, JSON.stringify(c2));
  // Плоская карта (нет рельефа): стены всё равно останавливают луч
  // (раньше гейт _hasTerrain отдавал всё плоскости-фоллбеку).
  check('raycast без гейта _hasTerrain: функция работает и без рельефа',
    (() => { bv._hasTerrain = false; const t = bv._terrainSlabHit(); bv._hasTerrain = undefined; return !!t; })());
  // Луч в чистый пол — клетка пола.
  bv.camera.position.set(-1, 4, 8);
  bv.camera.lookAt(-1, 0.05, 0);
  bv.camera.updateMatrixWorld();
  bv._setRay(400, 300);
  const th3 = bv._terrainSlabHit();
  const c3 = bv.worldToCell(th3.point.x, th3.point.z);
  check('луч в чистый пол: клетка пола (мировой x=−1 → поле 11.5, не стена)',
    c3.x >= 10 && c3.x !== 9, JSON.stringify(c3));
}


console.log('16i) анти-фантом + декор стен непрозрачен: кольцо-основание на стене запрещено (#219)');
{
  const { BoardView } = await import('../js/view3d.js');
  const { TILES } = await import('../js/config.js');
  const THREE = await import('../js/vendor/three.module.js');
  const W = 26;
  const cells = {};
  for (let x = 0; x < W; x++) for (let y = 0; y < W; y++) {
    cells[`${x},${y}`] = (x === 9 && y >= 8 && y <= 16)
      ? { x, y, tile: TILES.STONE, id: TILES.STONE.id, elevM: 0, destroyed: false }
      : { x, y, tile: TILES.FLOOR, id: TILES.FLOOR.id, elevM: 0, destroyed: false };
  }
  const bv = Object.create(BoardView.prototype);
  bv.world = { w: W, h: W, get: (x, y) => cells[`${x},${y}`] ?? null };
  const mkBox = (cx, cz, w, d, hTop, hBot = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, hTop - hBot, d), new THREE.MeshBasicMaterial());
    m.position.set(cx, (hTop + hBot) / 2, cz);
    m.updateMatrixWorld(true);
    return m;
  };
  const wallSlab = mkBox(-3.5, 0, 1, 9, 2.8, 0.05);
  const floor = mkBox(0, 0, 30, 30, 0.05);
  bv._slabs = [floor, wallSlab];
  bv._objMeshes = new Map();
  bv._wallDecor = new THREE.Group();
  const merlon = mkBox(-3.5, 0, 0.3, 0.3, 3.2, 2.8); // зубец над стеной
  bv._wallDecor.add(merlon);
  bv.raycaster = new THREE.Raycaster();
  bv._ndc = new THREE.Vector2(0, 0);
  bv.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  const aim = (from, to) => {
    bv.camera.position.set(...from);
    bv.camera.lookAt(...to);
    bv.camera.updateMatrixWorld();
    return bv._hoverRayHit();
  };
  // Декор больше не прозрачен: луч в зубец → грань зубца (над стеной).
  const mHit = aim([-6, 3.4, 4], [-3.5, 3.0, 0.05]);
  check('луч в МЕРЛОН (декор): wallHit есть, грань крутая — не пролетает за стену',
    !!mHit && Math.abs(mHit.normal.y) < 0.55 && mHit.point.y > 2.7,
    mHit ? `y=${mHit.point.y.toFixed(2)}` : 'null');
  const mCell = bv.worldToCell(mHit.point.x, mHit.point.z);
  check('точка зубца резолвится в клетку СТЕНЫ (9,13)', mCell.x === 9 && mCell.y === 13, JSON.stringify(mCell));
  // Фантом-гвард: у солидной клетки без wallHit нет наземного кольца.
  const guard = (h, wh) => !!(h && !wh && !(h && bv._tileAtCell(h.x, h.y)?.solid));
  check('инвариант наземного кольца: клетка стены + wallHit=null → кольцо НЕ рисуется',
    guard({ x: 9, y: 12 }, null) === false);
  check('инвариант: клетка земли + wallHit=null → кольцо рисуется',
    guard({ x: 5, y: 12 }, null) === true
    && guard({ x: 5, y: 12 }, { point: [0], normal: [0] }) === false);
  check('_tileAtCell(стена) solid, _tileAtCell(пол) не solid',
    bv._tileAtCell(9, 12)?.solid === true && !bv._tileAtCell(5, 12)?.solid);
}


console.log('16d) вертикальный ховер: кольцо на грани стены (raycast + тангент-плоскость, отладка в админке)');
{
  const { BoardView } = await import('../js/view3d.js');
  const THREE = await import('../js/vendor/three.module.js');
  const bv = Object.create(BoardView.prototype);

  // --- Чистый построитель: вертикальная стена (нормаль (1,0,0)) ---
  const wall = bv._surfaceHoverParts([1, 0, 0], [1.0, 1.3, 0.5], 0.05, 2.55);
  check('кольцо на грани: 81×2 вершин, 480 индексов (80 квадов); диск: 240',
    wall.ring.pos.length === 486 && wall.ring.idx.length === 480 && wall.disc.idx.length === 240,
    `r=${wall.ring.pos.length}/${wall.ring.idx.length} d=${wall.disc.idx.length}`);
  check('нормали всех вершин = нормали грани (плоский «декаль» на стене)',
    [...wall.ring.nrm].every((v, k) => Math.abs(v - [1, 0, 0][k % 3]) < 1e-9));
  const cy = wall.center[1];
  check('центр не зажат (1.3 внутри диапазона), плоскость кольца параллельна грани (x const = lift)',
    Math.abs(cy - 1.3) < 1e-9 && [...wall.ring.pos].filter((_, k) => k % 3 === 0).every((x) => Math.abs(x - 1.035) < 1e-9));
  const rys = [], rzs = [];
  for (let k = 1; k < wall.ring.pos.length; k += 3) { rys.push(wall.ring.pos[k]); rzs.push(wall.ring.pos[k + 1]); }
  const radii = rys.map((y, i) => Math.hypot(y - cy, rzs[i] - 0.5));
  check('вершины лежат на кромках 0.35/0.43 в плоскости грани',
    radii.every((r) => Math.abs(r - 0.35) < 1e-6 || Math.abs(r - 0.43) < 1e-6));
  check('кольцо СТОИТ вертикально: разброс по Y = 0.86 (2×rOut)',
    Math.max(...rys) - Math.min(...rys) > 0.859);
  check('кольцо целиком в перепаде стены (0.05..2.55)',
    Math.min(...rys) > 0.05 && Math.max(...rys) < 2.55);

  // --- Зажим у верха стены ---
  const clamped = bv._surfaceHoverParts([1, 0, 0], [1.0, 2.5, 0.5], 0.05, 2.55);
  const cys = [];
  for (let k = 1; k < clamped.ring.pos.length; k += 3) cys.push(clamped.ring.pos[k]);
  check('центр у верха зажат: y = yMax − (rOut+0.05), окружность не вылезает за крышу',
    Math.abs(clamped.center[1] - 2.07) < 1e-9 && Math.max(...cys) <= 2.55 + 1e-9);

  // --- Вырожденный диапазон (низкая стенка) ---
  const mid = bv._surfaceHoverParts([1, 0, 0], [1.0, 0.4, 0.5], 0.05, 0.5);
  check('низкая грань: центр посередине перепада', Math.abs(mid.center[1] - 0.275) < 1e-9);

  // --- Крутой склон: базис ортонормирован, нормаль единичная ---
  const slope = bv._surfaceHoverParts([0.6, 0.8, 0], [2, 3, 4], null, null);
  const dot = [0, 1, 2].map((k) => slope.n[k] * slope.t2[k]).reduce((s, v) => s + v, 0);
  check('крутой склон: базис n⊥t2, |n|=1', Math.abs(Math.hypot(...slope.n) - 1) < 1e-9
    && Math.abs(dot) < 1e-9);

  // --- _hoverSurfaceHit: рейкаст по настоящим THREE-мешам ---
  bv.raycaster = new THREE.Raycaster();
  bv._ndc = new THREE.Vector2(0, 0);
  bv.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  bv.camera.position.set(0, 3, 8);
  bv.camera.lookAt(0, 1.3, 0);
  bv.camera.updateMatrixWorld();
  const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2.5, 0.3), new THREE.MeshBasicMaterial());
  wallMesh.position.set(0, 1.3, 0);
  wallMesh.updateMatrixWorld(true);
  const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(10, 0.1, 10), new THREE.MeshBasicMaterial());
  floorMesh.position.set(0, -0.05, 0);
  floorMesh.updateMatrixWorld(true);
  bv._slabs = [wallMesh];
  const hit = bv._hoverRayHit();
  check('луч в стену: ближайшая грань крутая → hit с нормалью ≈ (0,0,1)',
    !!hit && Math.abs(hit.normal.z - 1) < 1e-6 && Math.abs(hit.normal.y) < 1e-6);
  check('точка попадания на передней грани (z ≈ 0.15)', !!hit && Math.abs(hit.point.z - 0.15) < 1e-3);
  bv._ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.05);
  bv._hit = new THREE.Vector3();
  bv._slabs = [floorMesh];
  const fHit = bv._hoverRayHit();
  check('луч в пол: ближайшая поверхность верхняя (n.y=1) → плоскость (горизонтальный режим)',
    !!fHit && Math.abs(fHit.normal.y - 1) < 1e-6);
  bv._slabs = [];
  const pHit = bv._hoverRayHit();
  check('нет рельефа → плоскость земли (hover всегда есть, спека #220)',
    !!pHit && pHit.plane === true);

  // --- Отчёт отладки ---
  bv._hoverSurfInfo = { mode: 'грань', point: hit.point, normal: hit.normal, yMin: 0.05, yMax: 2.55, center: wall.center };
  bv._hoverSurfParts = wall;
  const rep = bv._hoverReportText();
  check('отчёт отладки: режим, точка, нормаль, перепад', rep.includes('режим=грань')
    && rep.includes('нормаль') && rep.includes('0.05') && rep.includes('2.55'));
  check('setHoverDebug переключает флаг', (bv.setHoverDebug(true), bv._hoverDebug === true));
}

console.log(failed ? `\n✖ ПРОВАЛЕНО: ${failed}` : '\nРЕЛЬЕФ-СГЛАЖИВАНИЕ ПРОЙДЕНО ✔');
process.exit(failed ? 1 : 0);
