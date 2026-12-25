// =============================================================
// DivOS — тест диагностики зоны хода (кнопка «📋» → буфер обмена).
// Контракт: BoardView._collectZoneDiagnostics собирает ПОЛНЫЙ снапшот
// (зона/walkKeys, источник и углы сетки рельефа, сырые петли, лента+заливка
// с провалами под поверхность, клетки bbox, объекты сцены), а
// zoneDebug.copyZoneSnapshot доступен как API. Регресс: на честном рендере
// (холм в зоне и холм-дырка) under === 0 — сам снапшот валиден.
// =============================================================
import { BoardView } from '../js/view3d.js?v=m193';
import { cornerHeights } from '../js/terrainSmooth.js';
import { TILES } from '../js/config.js';
import { installZoneDebugGlobal } from '../js/zoneDebug.js?v=m193';
import * as THREE from '../js/vendor/three.module.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const W = 16, H = 16;
const mkView = (hillElev) => {
  const tiles = [];
  for (let y = 0; y < H; y++) {
    const row = [];
    for (let x = 0; x < W; x++) row.push({ x, y, tile: TILES.FLOOR, hp: 30, destroyed: false, oid: 0, elevM: 0 });
    tiles.push(row);
  }
  // Холм-плато 4×4: кольца 0.4/0.8/1.2/1.6 (как двор с курганом).
  const cx = 8, cy = 8;
  for (let y = cy - 2; y <= cy + 1; y++) {
    for (let x = cx - 2; x <= cx + 1; x++) {
      const d = Math.max(Math.abs(x - cx + 0.5), Math.abs(y - cy + 0.5));
      tiles[y][x].elevM = hillElev * (1 - d / 2.2);
    }
  }
  const world = { w: W, h: H, tiles, get(x, y) { return this.tiles[y]?.[x] ?? null; } };
  world._smoothGrid = { g: cornerHeights(W, H, (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? tiles[y][x].elevM : 0)), w: W, h: H };
  const bv = Object.create(BoardView.prototype);
  bv.world = world;
  bv.mode = 'tactical';
  bv.board = new THREE.Group(); bv.scene = new THREE.Group();
  bv._slabs = []; bv._tileOf = new Map(); bv._wallDecor = new THREE.Group();
  bv._objects = new THREE.Group(); bv._objMeshes = new Map();
  bv._liquids = new THREE.Group(); bv._liquidMeshes = []; bv._waterMeshes = []; bv._liquidKey = '';
  bv._slabKey = null; bv._propSlides = new Map();
  bv._fieldColors = new Map(); bv._fieldMeshes = new Map(); bv._markers = new Map();
  bv._textures = {};
  bv._geos = { sphere: new THREE.SphereGeometry(0.3, 8, 6), cylinder: new THREE.CylinderGeometry(0.3, 0.3, 1, 8) };
  bv._makeTerrainTexture = () => null; bv._makeStoneTexture = () => null;
  bv._makeWoodTexture = () => null; bv._makeFoliageTexture = () => null;
  bv._makeWaterTexture = () => null; bv._makeOilTexture = () => null;
  bv._makeBarrelMaterial = () => new THREE.MeshLambertMaterial();
  bv._makeCrystalMaterial = () => new THREE.MeshLambertMaterial();
  bv._makeOilMaterial = () => new THREE.MeshLambertMaterial();
  bv._makeIceMaterial = () => new THREE.MeshLambertMaterial();
  bv._rebuildSlabs();
  bv._moveHl = new THREE.Group(); bv._moveJumpHl = new THREE.Group();
  bv._moveHlKey = null; bv._moveHighlightJump = false;
  bv._movePlatformCosts = null; bv._moveJumpKeys = []; bv._moveClimbKeys = []; bv._moveHlSet = new Set();
  return { bv, world };
};

const zoneFor = (keys) => ({
  type: 'platform', terrain: true, ruleCore: true,
  walkKeys: keys, platformCosts: new Map(), jumpKeys: [], climbKeys: [],
  landingPads: [], loops: null,
});

const keysAll = [], keysNoHill = [];
for (let y = 4; y <= 12; y++) {
  for (let x = 4; x <= 12; x++) {
    keysAll.push(`${x},${y}`);
    if (Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5)) > 2) keysNoHill.push(`${x},${y}`);
  }
}

console.log('Д1) снапшот: зона+walkKeys, syncKey, источник сетки');
{
  const { bv, world } = mkView(1.6);
  bv._syncMoveHighlight(zoneFor(keysAll), keysAll, [], [], { externalZone: true });
  const d = bv._collectZoneDiagnostics();
  check('снапшот не пуст', !!d);
  check('zone: type/terrain/ruleCore', d.zone?.type === 'platform' && d.zone.terrain === true && d.zone.ruleCore === true);
  check('zone.walkCount = 81', d.zone?.walkCount === 81, `got ${d.zone?.walkCount}`);
  check('zone.walkKeys отсортированы', Array.isArray(d.zone?.walkKeys) && d.zone.walkKeys[0] === '10,10');
  check('syncKey непуст', typeof d.syncKey === 'string' && d.syncKey.length > 10);
  check('grid.src = local (без ядра в тесте)', d.grid?.src === 'local', `got ${d.grid?.src}`);
  check('grid.corners: (W+1)² углов', d.grid?.corners?.length === (W + 1) * (W + 1), `got ${d.grid?.corners?.length}`);
  check('grid: максимум углов у вершины холма', Math.max(...d.grid.corners) > 1.2 && Math.max(...d.grid.corners) < 1.65, `max=${Math.max(...d.grid.corners).toFixed(3)}`);
  check('terrainZone=true', d.terrainZone === true);
  check('build в снапшоте', 'build' in d && 'ts' in d && 'world' in d);
}

console.log('Д2) контур и лента: сырые петли + честная драпировка (холм В зоне)');
{
  const { bv } = mkView(1.6);
  bv._syncMoveHighlight(zoneFor(keysAll), keysAll, [], [], { externalZone: true });
  const d = bv._collectZoneDiagnostics();
  const loops = d.outline?.loopsRaw;
  check('loopsRaw: 1 петля (холм в зоне)', Array.isArray(loops) && loops.length === 1, `got ${loops?.length}`);
  check('loopsRaw: ≥8 точек, ≤512', loops[0].length >= 8 && loops[0].length <= 512, `n=${loops[0].length}`);
  check('ribbonPts: координаты поля [x,y,y,surf]', Array.isArray(d.outline.ribbonPts) && d.outline.ribbonPts.length >= 8
    && d.outline.ribbonPts.every((p) => p.length === 4 && Number.isFinite(p[0]) && Number.isFinite(p[2])));
  check('РЕГРЕСС: лента не проваливается под поверхность (under=0)', d.outline.ribbonUnder === 0, `under=${d.outline.ribbonUnder} worst=${d.outline.ribbonWorstUnder}`);
  check('заливка: >1000 вершин', d.fill?.verts > 1000, `verts=${d.fill?.verts}`);
  check('РЕГРЕСС: заливка не проваливается (under=0)', d.fill?.under === 0, `under=${d.fill?.under}`);
}

console.log('Д3) холм-дырка (не проходим): снапшот видит 2 петли и честную ленту');
{
  const { bv } = mkView(3.0);
  bv._syncMoveHighlight(zoneFor(keysNoHill), keysNoHill, [], [], { externalZone: true });
  const d = bv._collectZoneDiagnostics();
  check('loopsRaw: 2 петли (внешняя + дырка холма)', d.outline?.loopsRaw?.length === 2, `got ${d.outline?.loopsRaw?.length}`);
  check('РЕГРЕСС: лента честна (under=0)', d.outline?.ribbonUnder === 0, `under=${d.outline?.ribbonUnder}`);
  check('РЕГРЕСС: заливка честна (under=0)', d.fill?.under === 0, `under=${d.fill?.under}`);
  check('cells: клетки холма вне зоны есть в bbox-дампе', d.cells.some((c) => c.startsWith('8,8:0:')));
}

console.log('Д4) клетки bbox + объекты сцены (холм-проп? ящик?)');
{
  const { bv } = mkView(1.6);
  bv._syncMoveHighlight(zoneFor(keysAll), keysAll, [], [], { externalZone: true });
  // Фейковый меш ящика возле зоны (коллектор читает только _objMeshes+userData).
  const fakeCrate = {
    isMesh: true,
    userData: { obj: 'crate', cellX: 5, cellY: 5, oid: 7 },
    geometry: { boundingSphere: { radius: 0.4 }, computeBoundingSphere() {} },
  };
  bv._objMeshes.set('crate:5,5', fakeCrate);
  const d = bv._collectZoneDiagnostics();
  check('cells: elev холма в дампе (8,8 elev>1)', d.cells.some((c) => /^8,8:0:[01]\.\d/.test(c)), d.cells.filter((c) => c.startsWith('8,8')).join(' '));
  check('objects: ящик найден (obj/x/y/oid/r)', d.objects.some((o) => o.obj === 'crate' && o.x === 5 && o.y === 5 && o.oid === 7 && o.r === 0.4));
  check('objects: вне bbox не попадает', !d.objects.some((o) => o.x === 0 && o.y === 0));
}

console.log('Д7) РЕГРЕСС снапшота 📋: core-грид при _smoothGrid=null — лента/заливка драпируются');
{
  // Прод-сценарий снапшота юзера (dev-fast-101): рельеф живёт в ЯДРЕ
  // (_coreHeightGrid), сырой world._smoothGrid = null → сэмплер, читавший
  // _smoothGrid напрямую, давал fill yMin=yMax=0.08, ленту 0.188 и
  // ribbonUnder=183 на склоне до 0.83. Заливка обязана драпироваться.
  const { bv } = mkView(0);
  // Холм-плато 1.5 м у восточного края зоны (как «Курган»: плато у стены).
  for (let y = 5; y <= 8; y++) for (let x = 11; x <= 12; x++) bv.world.tiles[y][x].elevM = 1.5;
  bv.world._smoothGrid = null; // прод: локальный сырой грид отсутствует
  const elevAt = (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? bv.world.tiles[y][x].elevM : 0);
  bv.world._coreHeightGrid = { ver: 1, w: W + 1, h: H + 1, data: cornerHeights(W, H, elevAt) };
  bv._syncMoveHighlight(zoneFor(keysAll), keysAll, [], [], { externalZone: true });
  const d = bv._collectZoneDiagnostics();
  check('Д7: grid.src = core', d.grid?.src === 'core', `got ${d.grid?.src}`);
  check('Д7: заливка ДРАПИРУЕТСЯ (yMax > 1.2, не плоская 0.08)', d.fill?.yMax > 1.2, `yMin=${d.fill?.yMin} yMax=${d.fill?.yMax}`);
  check('Д7: заливка не плоская (yMax > yMin)', d.fill?.yMax > d.fill?.yMin);
  check('Д7: лента на поверхности (under=0)', d.outline?.ribbonUnder === 0, `under=${d.outline?.ribbonUnder}`);
  check('Д7: заливка на поверхности (under=0)', d.fill?.under === 0, `under=${d.fill?.under}`);
}

console.log('Д8) РЕГРЕСС кэша зоны: грид появился ПОСЛЕ первой отрисовки — зона перестраивается');
{
  const { bv, world } = mkView(0); // плоский мир, без грида
  bv._syncMoveHighlight(zoneFor(keysAll), keysAll, [], [], { externalZone: true });
  const keyBefore = bv._moveHlKey;
  const flatBefore = bv._collectZoneDiagnostics().fill;
  check('Д8: до грида key содержит #gv:n', keyBefore.includes('#gv:n'), keyBefore.slice(-12));
  check('Д8: до грида заливка плоская (yMin=yMax)', flatBefore.yMin === flatBefore.yMax, `${flatBefore.yMin}/${flatBefore.yMax}`);
  // Приехал грид ядра (холм 1.5) — walkKeys НЕ изменились.
  for (let y = 5; y <= 8; y++) for (let x = 11; x <= 12; x++) world.tiles[y][x].elevM = 1.5;
  const elevAt = (x, y) => (x >= 0 && y >= 0 && x < W && y < H ? world.tiles[y][x].elevM : 0);
  world._coreHeightGrid = { ver: 1, w: W + 1, h: H + 1, data: cornerHeights(W, H, elevAt) };
  bv._syncMoveHighlight(zoneFor(keysAll), keysAll, [], [], { externalZone: true });
  const d = bv._collectZoneDiagnostics();
  check('Д8: key изменился (#gv:1)', bv._moveHlKey.includes('#gv:1') && bv._moveHlKey !== keyBefore, bv._moveHlKey.slice(-8));
  check('Д8: заливка ПЕРЕСТРОИЛАСЬ драпированной (yMax > 1.2)', d.fill?.yMax > 1.2, `yMax=${d.fill?.yMax}`);
  check('Д8: заливка на поверхности (under=0)', d.fill?.under === 0, `under=${d.fill?.under}`);
  // Повторный синк без изменений — кэш стабилен (key не растёт).
  const key2 = bv._moveHlKey;
  bv._syncMoveHighlight(zoneFor(keysAll), keysAll, [], [], { externalZone: true });
  check('Д8: повторный синк — кэш стабилен', bv._moveHlKey === key2);
}

console.log('Д5) пустые состояния не роняют коллектор');
{
  const { bv } = mkView(1.6);
  check('без зоны/walkKeys: снапшот с zone=null', (() => {
    const d = bv._collectZoneDiagnostics();
    return !!d && d.zone === null
      && (d.outline.loopsRaw === null || d.outline.loopsRaw.length === 0);
  })());
  const { bv: bv2 } = mkView(1.6);
  bv2.world.tiles = null;
  check('без tiles: null (не исключение)', bv2._collectZoneDiagnostics() === null);
}

console.log('Д6) API: zoneDebug.copyZoneSnapshot доступен глобально');
{
  const api = { push() {}, entries() { return []; }, clear() {}, display() { return []; }, downloadJsonl() {} };
  globalThis.localStorage = { getItem() { return null; }, setItem() {} };
  globalThis.window = { __divos: {} };
  globalThis.document = undefined;
  let registered = null;
  const realWindow = globalThis.window;
  // installZoneDebugGlobal ставит window.__divosZoneDebug.
  installZoneDebugGlobal();
  registered = realWindow.__divosZoneDebug;
  check('api.copyZoneSnapshot — функция', typeof registered?.copyZoneSnapshot === 'function');
  check('без view: {ok:false, error}', await registered.copyZoneSnapshot().then((r) => r.ok === false && !!r.error));
  delete globalThis.window;
  delete globalThis.localStorage;
}

console.log('Д7) повторный init моста: __divos с getter-only zoneDebug — без исключения');
{
  // Регресс прода: «Не удалось запустить игру: Attempted to assign to
  // readonly property» при запуске уровня со стартового экрана. Второй
  // init() моста вызывает installZoneDebugGlobal(), когда window.__divos
  // от первого init уже есть, а его zoneDebug — только геттер: присваивание
  // в strict-модуле бросало TypeError и роняло запуск.
  globalThis.localStorage = { getItem() { return null; }, setItem() {} };
  globalThis.window = {};
  window.__divos = { get zoneDebug() { return window.__divosZoneDebug; } };
  let threw = null;
  try { installZoneDebugGlobal(); installZoneDebugGlobal(); } catch (err) { threw = err; }
  check('getter-only __divos.zoneDebug: не бросает', threw === null, threw ? String(threw.message || threw) : '');
  check('…и геттер отдаёт актуальный api', typeof window.__divos.zoneDebug?.copyZoneSnapshot === 'function');
  // Замороженный хэндл — тоже не роняет.
  window.__divos = Object.freeze({});
  threw = null;
  try { installZoneDebugGlobal(); } catch (err) { threw = err; }
  check('frozen __divos: не бросает', threw === null, threw ? String(threw.message || threw) : '');
  check('window.__divosZoneDebug выставлен', typeof window.__divosZoneDebug?.copyZoneSnapshot === 'function');
  delete globalThis.window;
  delete globalThis.localStorage;
}

console.log(failed ? `\n✖ ДИАГНОСТИКА ЗОНЫ ПРОВАЛЕНО: ${failed}` : '\nДИАГНОСТИКА ЗОНЫ ПРОЙДЕНА ✔');
process.exit(failed ? 1 : 0);
