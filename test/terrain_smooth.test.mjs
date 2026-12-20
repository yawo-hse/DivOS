// Контракт сглаживания рельефа (terrainSmooth) + высоты мировых функций.
// Логика ступенчата (ElevM на центре клетки), визуал — билинейные углы.
import {
  cornerHeights, cornerHeightAt, cornerNormalAt, nearTerrain, smoothSurfaceY,
} from '../js/terrainSmooth.js';
import { FLOOR_TOP_M } from '../js/scale.js';
import { hoverRingHeightM, walkRibbonHeight } from '../js/world.js';
import { TILES } from '../js/config.js';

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
  const edge = smoothSurfaceY(g, 5.5, 3.5); // клетка сразу за кромкой: середина склона
  check('за кромкой — между FLOOR и FLOOR+0.3',
    edge > FLOOR_TOP_M + 0.01 && edge < FLOOR_TOP_M + 0.3);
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

console.log(failed ? `\n✖ ПРОВАЛЕНО: ${failed}` : '\nРЕЛЬЕФ-СГЛАЖИВАНИЕ ПРОЙДЕНО ✔');
process.exit(failed ? 1 : 0);
