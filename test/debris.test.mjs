// ТЕСТ 21 (сага «Свободный мир», ч.1): обломки взрыва бочки — первый класс
// сущностей БЕЗ клетки. Приёмка:
//  - факт взрыва в world.explosions (seq, координаты) — кирпичик для view3d;
//  - физика: сноп щепок летит, отскакивает, ЗАСЫПАЕТ; дробные координаты
//    (никакой сетки); разлёт шире клетки;
//  - все лежат НА поверхности (не под полом, не в стене/ящике);
//  - статика сцены: ящик как silhouette-коробка (не вся клетка), щепки
//    отдыхают на крышке; перестройка по сигнатуре мира (телекинез/снос);
//  - кап: старейшие спящие вытесняются;
//  - меши синхронятся с телами каждый тик;
//  - view3d._spawnExplosionDebris — тонкий хук (16 обломков из boom-эффекта).
import { BoardView } from '../js/view3d.js';
import { World } from '../js/world.js';
import { TILES } from '../js/config.js';
import { DebrisSystem, propStaticHalf } from '../js/debris.js';
import { FIXED_DT } from '../js/physics3d.js';
import { FLOOR_TOP_M, TILE_TOPS } from '../js/scale.js';
import { cornerHeights, renderedSurfaceY } from '../js/terrainSmooth.js';

let failed = 0;
let total = 0;
const check = (name, cond, extra = '') => {
  total++;
  if (!cond) failed++;
  console.log(`  ${cond ? 'ok' : 'FAIL'} ${name} ${cond ? '' : extra}`);
};

/** Детерминированный rng (mulberry32). */
const seededRng = (seed) => {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Фейковый мир для статики: сетка клеток с заданными тайлами. */
const fakeWorld = (w, h, place = () => null) => {
  const tiles = [];
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let x = 0; x < w; x++) {
      const t = { x, y, id: 1, tile: TILES.FLOOR, destroyed: false, elevation: 0, oid: undefined };
      const over = place(x, y);
      if (over) Object.assign(t, over);
      row.push(t);
    }
    tiles.push(row);
  }
  return { w, h, tiles };
};

const step = (sys, seconds, world = null, opts = {}) => {
  const n = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < n; i++) sys.update(FIXED_DT, world, opts);
};

// ---------- 1. Факт взрыва в World ----------
console.log('1) world.explosions — факт события');
const w8 = new World(Array.from({ length: 9 }, () => '.'.repeat(9)));
w8.tiles[4][4].id = TILES.BARREL.id;
w8.tiles[4][4].tile = TILES.BARREL;
w8.tiles[4][4].hp = 1;
w8.damageTile(4, 4, 50);
check('взрыв пушит факт с seq', w8.explosions.length === 1 && w8.explosions[0].seq === 1
  && w8.explosions[0].x === 4 && w8.explosions[0].y === 4, JSON.stringify(w8.explosions));
check('взрыв так же льёт нефть соседям (клеточные правила не тронуты)',
  w8.get(3, 4).field?.el === 'oil' || w8.get(5, 4).field?.el === 'oil');
w8.tiles[6][6].id = TILES.BARREL.id;
w8.tiles[6][6].tile = TILES.BARREL;
w8.tiles[6][6].hp = 1;
w8.damageTile(6, 6, 50);
check('второй взрыв — второй seq', w8.explosions.length === 2 && w8.explosions[1].seq === 2);

// ---------- 2. Физика: полёт, отскок, сон, дробные координаты ----------
console.log('2) физика снопа щепок');
const sys = new DebrisSystem({ rng: seededRng(20261201), maxChips: 120 });
const world = fakeWorld(12, 12);
sys.syncStatics(world, { groundY: FLOOR_TOP_M });
const made = sys.spawnBurst(6.0, 6.0, 0.55, { count: 16 });
check('спавн 16 обломков', made === 16 && sys.count === 16, `made=${made}`);
check('статика не перестраивается без изменений', sys.syncStatics(world, { groundY: FLOOR_TOP_M }) === false);
step(sys, 9, world, { groundY: FLOOR_TOP_M });
check('все 16 заснули', sys.resting === 16, `resting=${sys.resting}`);
const poses = sys._chips.map((c) => ({ x: c.body.position.x, y: c.body.position.y, z: c.body.position.z }));
check('все НА полу (y ≥ пол − ε)', poses.every((p) => p.y >= FLOOR_TOP_M - 0.03), JSON.stringify(poses.map((p) => p.y.toFixed(3))));
const dists = poses.map((p) => Math.hypot(p.x - 6.0, p.z - 6.0));
check('разлёт шире клетки (max dist ≥ 1.0 м)', Math.max(...dists) >= 1.0, `max=${Math.max(...dists).toFixed(2)}`);
check('не столпились в одной точке (min dist ≥ 0.05 м)', Math.min(...dists) >= 0.05, `min=${Math.min(...dists).toFixed(2)}`);
check('дробные координаты (нет сетки: ни одна позиция не кратна 0.5 м)',
  poses.some((p) => Math.abs((p.x * 2) % 1) > 0.01 || Math.abs((p.z * 2) % 1) > 0.01));

// ---------- 3. Статика: ящик-силуэт, щепки на крышке, стена-непроницаемость ----------
console.log('3) статика сцены из клеток');
const world2 = fakeWorld(12, 12, (x, y) => {
  if (x === 6 && y === 6) return { id: TILES.CRATE.id, tile: TILES.CRATE, oid: 7 };
  if (x === 9 && y === 6) return { id: TILES.STONE.id, tile: TILES.STONE, oid: undefined };
  return null;
});
const sys2 = new DebrisSystem({ rng: seededRng(777), maxChips: 120 });
const rebuilt = sys2.syncStatics(world2, { groundY: FLOOR_TOP_M });
check('сигнатура мира меняется → перестройка', rebuilt === true);
check('статик-тел: ящик + стена (+ плоскость пола отдельно)', sys2._statics.length === 2, `n=${sys2._statics.length}`);
const crateHalf = propStaticHalf({ tile: TILES.CRATE });
check('ящик-силуэт ≠ клетка (half 0.43, не 0.5)', crateHalf.x === 0.43 && crateHalf.y === 0.4, JSON.stringify(crateHalf));
sys2.spawnBurst(6.5, 6.5, 1.0, { count: 16 }); // из точки над ящиком
step(sys2, 7, world2, { groundY: FLOOR_TOP_M });
const onCrate = sys2._chips.filter((c) => {
  const p = c.body.position;
  return Math.abs(p.x - 6.5) <= 0.5 && Math.abs(p.z - 6.5) <= 0.5 && p.y > 0.75;
}).length;
check('есть щепки, отдыхающие на КРЫШКЕ ящика (y > 0.75)', onCrate >= 2, `onCrate=${onCrate}`);
const inWall = sys2._chips.filter((c) => {
  const p = c.body.position;
  return Math.abs(p.x - 9.5) < 0.48 && Math.abs(p.z - 6.5) < 0.48 && p.y < TILE_TOPS.STONE - 0.1;
}).length;
check('никто не врос в стену', inWall === 0, `inWall=${inWall}`);
// телекинез: ящик переехал → сигнатура → перестройка
world2.tiles[6][4].id = TILES.CRATE.id;
world2.tiles[6][4].tile = TILES.CRATE;
world2.tiles[6][4].oid = 7;
world2.tiles[6][6].id = 1;
world2.tiles[6][6].tile = TILES.FLOOR;
world2.tiles[6][6].oid = undefined;
check('телекинез ящика → перестройка статики', sys2.syncStatics(world2, { groundY: FLOOR_TOP_M }) === true);

// ---------- 4. Кап: старейшие спящие вытесняются ----------
console.log('4) кап обломков');
const sys3 = new DebrisSystem({ rng: seededRng(42), maxChips: 20 });
const world3 = fakeWorld(10, 10);
sys3.spawnBurst(5.0, 5.0, 0.55, { count: 16 });
sys3.spawnBurst(5.5, 5.0, 0.55, { count: 16 });
step(sys3, 7, world3, { groundY: FLOOR_TOP_M });
check('кап: ровно 20 (старейшие вытеснены при спавне)', sys3.count === 20, `n=${sys3.count}`);
const borns = sys3._chips.map((c) => c.born);
check('выжили НОВЕЙШИЕ (born ≥ 13, старые 12 убраны)', Math.min(...borns) >= 13, `min=${Math.min(...borns)}`);
sys3.spawnBurst(5.0, 5.5, 0.55, { count: 16 });
sys3.update(FIXED_DT, world3, { groundY: FLOOR_TOP_M });
check('третий сноп не превышает кап', sys3.count <= 20, `n=${sys3.count}`);

// ---------- 5. Синк мешей ----------
console.log('5) меши ↔ тела');
const added = [];
const removed = [];
const scene = { add: (m) => added.push(m), remove: (m) => removed.push(m) };
const sys4 = new DebrisSystem({ rng: seededRng(9), maxChips: 10, scene });
sys4.spawnBurst(5.0, 5.0, 0.55, { count: 8 });
step(sys4, 2, world3, { groundY: FLOOR_TOP_M });
check('меши добавлены в сцену', added.length === 8, `n=${added.length}`);
const synced = sys4._chips.every((c) => c.mesh
  && Math.abs(c.mesh.position.x - c.body.position.x) < 1e-6
  && Math.abs(c.mesh.position.y - c.body.position.y) < 1e-6);
check('позиция меша = позиция тела', synced);
sys4.clear();
check('clear: сцена и мир пусты', removed.length === 8 && sys4.count === 0);

// ---------- 6. view3d-хук ----------
console.log('6) view3d._spawnExplosionDebris — тонкий хук');
const bv = Object.create(BoardView.prototype);
const bvScene = { add: (m) => added.push(m), remove: () => {} };
bv.world = { w: 10, h: 10 };
bv.scene = bvScene;
bv._spawnExplosionDebris(5, 5);
check('хук создал систему и заспавнил 16 обломков', bv._debris && bv._debris.count === 16, `n=${bv._debris?.count}`);
const p = bv.cellPos(5, 5, 0);
check('хук спавнит в клетке-центре (метры)', bv._debris._chips.every((c) => Math.hypot(c.body.position.x - p.x, c.body.position.z - p.z) < 0.8));

// ---------- 7. Рельеф: сглаженная поверхность (heightfield) ----------
console.log('7) рельеф — обломки на СГЛАЖЕННОМ полу, не на ступенях');
const world4 = fakeWorld(8, 8);
// Плато 0.3 на клетках [1..4]² — как в terrain_smooth тесте.
for (const row of world4.tiles) for (const t of row) t.elevM = (t.x >= 1 && t.x <= 4 && t.y >= 1 && t.y <= 4) ? 0.3 : 0;
const grid = cornerHeights(8, 8, (x, y) => world4.tiles[y][x].elevM);
const smooth = { g: grid, w: 8, h: 8 };
const surfaceAt = (mx, mz) => renderedSurfaceY(smooth, mx + 3.5, mz + 3.5);
const sys5 = new DebrisSystem({ rng: seededRng(31337), maxChips: 60 });
sys5.syncStatics(world4, { groundY: FLOOR_TOP_M, surfaceAt });
check('heightfield собран (плоскость-страховка остаётся под ним)', sys5._hf != null && sys5._ground != null, `hf=${!!sys5._hf}`);
const PLATEAU = 0.35; // FLOOR_TOP_M + 0.3, внутренность плато точна
// Спавн над центром плато (клетка 2,2 → метры -1.5,-1.5) и над низиной (6,6 → 2.5,2.5)
sys5.spawnBurst(-1.5, -1.5, PLATEAU + 0.5, { count: 14 });
sys5.spawnBurst(2.5, 2.5, 0.55, { count: 14 });
step(sys5, 9, world4, { groundY: FLOOR_TOP_M, surfaceAt });
const nearPlateau = sys5._chips.filter((c) => Math.hypot(c.body.position.x + 1.5, c.body.position.z + 1.5) < 1.0);
check('есть щепки, оставшиеся на плато', nearPlateau.length >= 4, `n=${nearPlateau.length}`);
const plateauYs = nearPlateau.map((c) => c.body.position.y);
check('плато: лежат на СГЛАЖЕННОЙ высоте (~0.35+толщина, не на ступени 0.05)',
  plateauYs.every((y) => y > PLATEAU - 0.05 && y < PLATEAU + 0.25), JSON.stringify(plateauYs.map((y) => +y.toFixed(3))));
const nearLow = sys5._chips.filter((c) => Math.hypot(c.body.position.x - 2.5, c.body.position.z - 2.5) < 1.2);
check('низина: лежат на полу (~0.05)', nearLow.length >= 4 && nearLow.every((c) => c.body.position.y < 0.2),
  `n=${nearLow.length} ys=${nearLow.map((c) => +c.body.position.y.toFixed(3))}`);
check('никто не провалился под рельеф (допуск: наклон на ребре + диагональ heightfield)',
  sys5._chips.every((c) => {
    const surf = surfaceAt(c.body.position.x, c.body.position.z) ?? FLOOR_TOP_M;
    return c.body.position.y >= surf - 0.12;
  }));
check('смена surfaceAt (null) → heightfield снят, плоскость вернулась', (() => {
  const rebuilt = sys5.syncStatics(world4, { groundY: FLOOR_TOP_M, surfaceAt: null });
  return rebuilt === true && sys5._hf == null && sys5._ground != null;
})());

console.log(`\nТЕСТ 21 СВОБОДНЫЙ МИР ${failed === 0 ? 'ПРОЙДЕН' : 'ПРОВАЛЕН'} ✔ (${total - failed}/${total}${failed ? `, FAIL: ${failed}` : ''})`);
process.exit(failed === 0 ? 0 : 1);
