// =============================================================
// C2 (фаза B «Единый рантайм-источник», docs/entity-cards.md):
// ЖИВОЙ ГРАФ РАБОТАЕТ ТОЛЬКО НА МЕТЕ. config.js подменён заглушками
// (test/c2_stub_hook.mjs): любое чтение = запись в __c2touches.
// Доказательство: загрузка живого графа + живые потоки (палитра слэбов,
// объекты, полоски HP, жидкости, носители ховера) с МЕТОЙ из
// golden-meta.json — НОЛЬ касаний config.js. Фолбэк-режим (меты нет) —
// касания появляются (фолбэк жив).
// =============================================================
import { readFileSync } from 'fs';
import { register } from 'node:module';

globalThis.__c2touches = [];
globalThis.__c2rec = (name) => {
  const touches = globalThis.__c2touches;
  function target() { touches.push(name + '()'); }
  return new Proxy(target, {
    get(t, p) {
      if (typeof p === 'symbol') { touches.push(`${name}:${String(p)}`); return () => 'stub'; }
      touches.push(`${name}.${String(p)}`);
      return globalThis.__c2rec(`${name}.${String(p)}`);
    },
    has() { touches.push(`${name}:has`); return true; },
    apply() { touches.push(`${name}()`); return undefined; },
  });
};

// Порядок: strip-query (срезать ?v=), затем c2-заглушка config.js.
register(new URL('./strip-query-hook.mjs', import.meta.url), import.meta.url);
register(new URL('./c2_stub_hook.mjs', import.meta.url), import.meta.url);

const fixture = JSON.parse(readFileSync('test/fixtures/golden-meta.json', 'utf8'));

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}

// ---- Динамика: живой граф под заглушками ----
const { groundOccupant, walkRibbonHeight, platformSurfaceM } = await import('../js/boardGeom.js'); // живой граф (PR5)
const { BoardView } = await import('../js/view3d.js');
const { isSceneObject, isMovableProp } = await import('../js/props.js');
const { footHoleSpec, platformSpecForTile, tileId } = await import('../js/propFootprint.js');
const { liquidKindAt } = await import('../js/liquidMesh.js');
const THREE = await import('../js/vendor/three.module.js');

console.log('1) загрузка живого графа без касаний config.js');
{
  const n = globalThis.__c2touches.length;
  check('импорт живых модулей: 0 касаний', n === 0,
    `касания: ${[...new Set(globalThis.__c2touches)].slice(0, 10).join(', ')}`);
}

// ---- Мир только из МЕТЫ (bridge строит ShadowWorld сам: null-клетки →
// applyCellDto (js/cellDelta.js) кладёт tile из меты; здесь то же — карта СРАЗУ из фикстуры) ----
function metaWorld() {
  const w = 6, h = 6;
  const tiles = [];
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let x = 0; x < w; x++) {
      row.push({ x, y, id: 0, tile: fixture.tiles['0'], field: null, hp: 0, destroyed: false, elevation: 0, elevM: 0 });
    }
    tiles.push(row);
  }
  tiles[1][1].tile = fixture.tiles['1']; tiles[1][1].id = 1; // камень
  tiles[2][2].tile = fixture.tiles['4']; tiles[2][2].id = 4; tiles[2][2].oid = 1; tiles[2][2].hp = 12; // ящик повреждён
  tiles[3][3].tile = fixture.tiles['2']; tiles[3][3].id = 2; tiles[3][3].field = { el: 'water', turns: 2 }; tiles[3][3].fields = [{ el: 'water', turns: 2 }, { el: 'gravity', turns: 3, gravityScale: -1 }]; // вода + гравитация
  tiles[4][4].tile = fixture.tiles['5']; tiles[4][4].id = 5; tiles[4][4].oid = 2; // бочка целая
  return {
    w, h, tiles,
    actors: [],
    meta: { elements: fixture.elements, tiles: fixture.tiles },
    get(x, y) { if (x < 0 || y < 0 || x >= w || y >= h) return null; return tiles[y][x]; },
  };
}

function partialView(world) {
  const bv = Object.create(BoardView.prototype);
  bv.canvas = null;
  bv.world = world;
  bv.mode = 'tactical';
  bv.board = new THREE.Group();
  bv.scene = new THREE.Group();
  bv._slabs = []; bv._tileOf = new Map();
  bv._wallDecor = new THREE.Group();
  bv._objects = new THREE.Group(); bv._objMeshes = new Map();
  bv._propBars = new Map(); bv._propBarGroup = null;
  bv._liquids = new THREE.Group(); bv._liquidMeshes = []; bv._waterMeshes = []; bv._liquidKey = '';
  bv._slabKey = null;
  bv._propSlides = new Map();
  bv._fieldColors = new Map(); bv._fieldMeshes = new Map(); bv._markers = new Map();
  bv._textures = {};
  bv._geos = { sphere: new THREE.SphereGeometry(0.3, 8, 6), cylinder: new THREE.CylinderGeometry(0.3, 0.3, 1, 8), ring: new THREE.RingGeometry(0.3, 0.36, 24) };
  bv._makeTerrainTexture = () => null; bv._makeStoneTexture = () => null;
  bv._makeWoodTexture = () => null; bv._makeFoliageTexture = () => null;
  bv._makeWaterTexture = () => null; bv._makeOilTexture = () => null;
  bv._makeBarrelMaterial = () => new THREE.MeshLambertMaterial();
  bv._makeCrystalMaterial = () => new THREE.MeshLambertMaterial();
  bv._makeOilMaterial = () => new THREE.MeshLambertMaterial();
  bv._makeIceMaterial = () => new THREE.MeshLambertMaterial();
  bv._ensurePropBodies = () => null; // физика пропов — не про config.js (prop_bodies.test.mjs покрывает отдельно)
  bv.cellPos = (x, y) => ({ x: x - 2.5, y: 0.05, z: y - 2.5 });
  bv._objsVer = 0;
  return bv;
}

console.log('2) живые потоки на мете: 0 касаний config.js');
{
  globalThis.__c2touches.length = 0;
  const w = metaWorld();
  const bv = partialView(w);

  check('liquidKindAt(вода) по карточке', liquidKindAt(w.get(3, 3)) === 'water');
  check('liquidKindAt(пол) = null', liquidKindAt(w.get(0, 0)) === null);
  check('isSceneObject(ящик) по карточке', isSceneObject(w.get(2, 2)) === true);
  check('isSceneObject(камень) = false', isSceneObject(w.get(1, 1)) === false);
  check('isMovableProp(ящик) по карточке', isMovableProp(w.get(2, 2)) === true);
  check('platformSurfaceM(ящик) = platformM меты', Math.abs(platformSurfaceM(fixture.tiles['4']) - fixture.tiles['4'].platformM) < 1e-9);
  check('footHoleSpec(бочка) по карточке', footHoleSpec(fixture.tiles['5'])?.kind === 'circle' && Math.abs(footHoleSpec(fixture.tiles['5']).r - 0.38) < 1e-9);
  check('platformSpecForTile(ящик) по карточке', platformSpecForTile(fixture.tiles['4'])?.kind === 'roundRect');
  check('groundOccupant(камень) = object', groundOccupant(w.get(1, 1)).kind === 'object');
  check('walkRibbonHeight(камень) = standM ?? пол+0.12', Math.abs(walkRibbonHeight(w.get(1, 1)) - (fixture.tiles['1'].standM ?? 0.17)) < 1e-9);
  check('tileId честный', tileId(w.get(2, 2)) === 4);

  // палитра слэбов + объекты + полоски HP:
  bv._rebuildSlabs();
  const sig = bv._cellSig(0, 0);
  check('палитра пола из меты', sig.color === fixture.tiles['0'].color,
    `sig=${sig.color} fixture=${fixture.tiles['0'].color}`);
  const sigCrate = bv._cellSig(2, 2);
  check('ящик — ровное основание (sceneObject)', Math.abs(sigCrate.h - 0.05) < 1e-9);
  bv._rebuildObjects();
  const crateMesh = bv._objMeshes.get('oid:1');
  check('меш ящика создан из меты (oid-ключ)', !!crateMesh);
  bv._syncPropHpBars();
  const bar = bv._propBars.get('oid:1');
  check('полоска HP ящика из меты (hp 12/30)', !!bar && Math.abs(bar.scale.x - 12 / 30) < 1e-6);
  const barBarrel = bv._propBars.get('oid:2');
  check('целая бочка — без полоски', barBarrel == null);

  const n = globalThis.__c2touches.length;
  check('ЖИВЫЕ ПОТОКИ: 0 касаний config.js', n === 0,
    `касания: ${[...new Set(globalThis.__c2touches)].slice(0, 10).join(', ')}`);
}

console.log('3) фолбэк-режим (меты нет): касания появляются — фолбэк жив');
{
  globalThis.__c2touches.length = 0;
  const w = metaWorld();
  w.meta = null; // ранние кадры / headless
  const bv = partialView(w);
  bv._rebuildSlabs();
  bv._cellSig(0, 0);
  const n = globalThis.__c2touches.length;
  check('без меты носители читают config.js (фолбэк)', n > 0);
}

if (failed === 0) {
  console.log('\nC2: ЖИВОЙ ГРАФ НА МЕТЕ, config.js = ФИКСТУРА + ФОЛБЭК ✔');
  process.exit(0);
} else {
  console.error(`\nОШИБКА: ${failed} проверок не прошли`);
  process.exit(1);
}
