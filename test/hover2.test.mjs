// ТЕСТ 17 (#220): ЕДИНЫЙ ХОВЕР ОТ УКАЗАТЕЛЯ — полный кадр sync() на
// STARTER_MAP. Спека юзера: ховер генерируется ВСЕГДА у указателя на
// БЛИЖАЙШЕЙ поверхности (кроме наведения на акторов — тогда скрывается);
// ровный пол — горизонтальный кружок, вертикальная грань стены/ящика —
// ровный кружок в плоскости грани; переход пол↔стена непрерывен («перелаз»);
// работает даже за краем карты (плоскость земли).
import { BoardView } from '../js/view3d.js';
import { STARTER_MAP, TILES } from '../js/config.js';
import * as THREE from '../js/vendor/three.module.js';

// Минимальная клеточная сетка из STARTER_MAP (без удалённого JS-ядра World).
function makeStarterWorld() {
  const CHAR_TILE = {
    '.': 0, '0': 0, '#': 1, '1': 1, '~': 2, '2': 2, 'o': 3, '3': 3,
    'c': 4, '4': 4, 'b': 5, '5': 5, '*': 6, '6': 6, 'i': 7, '7': 7,
    '=': 8, '8': 8, '^': 9, '9': 9, 'L': 10, 'l': 10, 'H': 11, 'h': 11,
  };
  const byId = new Map(Object.values(TILES).map((t) => [t.id, t]));
  const w = STARTER_MAP[0].length, h = STARTER_MAP.length;
  let nextPropId = 1;
  const tiles = [];
  for (let y = 0; y < h; y++) {
    const row = [];
    for (let x = 0; x < w; x++) {
      const id = CHAR_TILE[STARTER_MAP[y][x]] ?? 0;
      const tile = byId.get(id) ?? TILES.FLOOR;
      const cell = {
        x, y, id, tile, fields: null, field: null, hp: tile.hp ?? 0, destroyed: false,
        elevation: 0, elevM: 0, oid: undefined,
      };
      if (tile.movable) cell.oid = nextPropId++;
      row.push(cell);
    }
    tiles.push(row);
  }
  const get = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? null : tiles[y][x]);
  const canWalk = (x, y) => { const c = get(x, y); return !!c && !c.destroyed && !c.tile?.solid; };
  return { w, h, tiles, get, canWalk };
}

let failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`  ${cond ? 'OK  ' : 'FAIL'} ${name}${cond ? '' : ` ${extra}`}`);
  if (!cond) failed++;
};

// ── Стенд: реальная сборка плит/объектов STARTER_MAP, меши «в сцене» ──
const world = makeStarterWorld();
const bv = Object.create(BoardView.prototype);
bv.world = world;
bv.mode = 'tactical';
bv.board = new THREE.Group();
bv.scene = new THREE.Group();
bv._slabs = []; bv._tileOf = new Map();
bv._wallDecor = new THREE.Group();
bv._objects = new THREE.Group(); bv._objMeshes = new Map();
bv._liquids = new THREE.Group(); bv._liquidMeshes = []; bv._waterMeshes = []; bv._liquidKey = '';
bv._slabKey = null;
bv._propSlides = new Map();
bv._slabsVer = 0; bv._objsVer = 0; bv._decorVer = 0;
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
bv._slabsVer++; bv._objsVer++;
bv.raycaster = new THREE.Raycaster();
bv._hoverRay = new THREE.Raycaster();
bv._ndc = new THREE.Vector2(0, 0);
bv.w = 800; bv.h = 600;
bv.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
bv._ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.05);
bv._hit = new THREE.Vector3();
// маркеры/оверлеи (sync рисует их через instanced-меши)
const stubInst = { material: { color: { set() {} } }, instanceMatrix: { needsUpdate: false }, count: 0 };
bv._moveInst = stubInst; bv._spellInst = stubInst; bv._aoeInst = stubInst;
bv._syncActors = () => {}; bv._syncPropMeshes = () => {}; bv._syncFx = () => {};
bv._syncLabel = () => {}; bv._applyShadowFlags = () => {};
// как в игре: матрицы мешей актуальны (сцена обновляет их на рендере)
bv._objMeshes.forEach((m) => m.updateMatrixWorld?.(true));
bv._slabs.forEach((m) => m.updateMatrixWorld?.(true));
bv._wallDecor.updateMatrixWorld(true);
// маркер ховера — реальным билдером (в конструкторе его создаёт this.*)
bv._hover = new THREE.Group();
bv._hoverTerrain = bv._makeTerrainHover();
bv.scene.add(bv._hoverTerrain);
bv._hoverRingKey = null;

// Кадр целиком — как игра: state → sync().
const state = {
  time: 0, dt: 0.016, weather: 'clear', actors: [], flashes: [],
  moveZone: null, moveHoverKeys: [], moveJumpKeys: [], moveClimbKeys: [],
  externalZone: false, spellTiles: [], aoeTiles: [], label: null, targeting: false,
};
const aim = (wx, wy, wz) => {
  // тактическая камера: (0,7,8) смотрит в точку указателя; NDC в центре.
  bv.camera.position.set(0, 7, 8);
  bv.camera.lookAt(wx, wy, wz);
  bv.camera.updateMatrixWorld();
  bv._ndc.set(0, 0);
};
const frame = (hover) => { state.hover = hover; bv.sync(state); };

console.log('17) ЕДИНЫЙ ХОВЕР ОТ УКАЗАТЕЛЯ: ближайшая поверхность, полный кадр sync (спека #220)');
{
  // ── 1. Ровный пол: горизонтальный драп-кружок, белый ──
  aim(-0.5, 0.05, -0.5); // клетка (9,6), мир (−0.5,−0.5)
  frame({ x: 9, y: 6, fx: 9, fy: 6 });
  check('пол: горизонтальный драп-кружок виден (единый маркер)',
    bv._hoverTerrain.visible === true);
  check('пол: кружок ПЛОСКИЙ (разброс Y < 1 см)', (() => {
    const g = bv._hoverTerrainRing.geometry;
    let lo = 1e9, hi = -1e9;
    for (let v = 0; v < g.attributes.position.count; v++) {
      lo = Math.min(lo, g.attributes.position.getY(v));
      hi = Math.max(hi, g.attributes.position.getY(v));
    }
    return hi - lo < 0.01;
  })());
  check('пол: БЕЛЫЙ (в зоне доходимости)', bv._hoverSurfInfo?.gray === false);
  check('пол: режим «поверхность»', bv._hoverSurfInfo?.mode === 'поверхность');

  // ── 2. Фасад стены: вертикальный кружок в плоскости грани, серый ──
  aim(-8.5, 1.4, -0.5);
  frame({ x: 0, y: 6, fx: 0, fy: 6 });
  check('стена (фасад): вертикальное кольцо в плоскости грани (единый маркер)',
    bv._hoverTerrain.visible === true
    && (() => {
      const n = bv._hoverTerrainRing.geometry.attributes.normal;
      let side = 0;
      for (let v = 0; v < n.count; v++) if (Math.abs(n.getY(v)) < 0.5) side++;
      return side === n.count;
    })());
  check('стена (фасад): нормаль грани горизонтальная (n.y < 0.55)',
    Math.abs(bv._hoverSurfInfo?.normal?.y ?? 1) < 0.55,
    `n=(${bv._hoverSurfInfo?.normal?.x?.toFixed(2)},${bv._hoverSurfInfo?.normal?.y?.toFixed(2)})`);
  check('стена (фасад): кружок в плоскости грани — все вершины на x грани ±2 см',
    (() => {
      const g = bv._hoverTerrainRing.geometry;
      const xs = [];
      for (let v = 0; v < g.attributes.position.count; v++) xs.push(g.attributes.position.getX(v));
      const x0 = xs[0];
      return xs.every((x) => Math.abs(x - x0) < 0.02);
    })());
  check('стена (фасад): центр кружка на высоте попадания (не у основания)',
    Math.abs(bv._hoverSurfInfo?.center?.[1] - 1.4) < 0.5,
    `cy=${bv._hoverSurfInfo?.center?.[1]?.toFixed(2)}`);
  check('стена (фасад): БЕЛЫЙ — цвет по клетке, ориентация грани не влияет (#224 п.2)',
    bv._hoverSurfInfo?.gray === false);

  // ── 3. Верх стены: горизонтальный драп на крыше ──
  aim(-9, 2.8, -0.5);
  frame({ x: 0, y: 6, fx: 0, fy: 6 });
  check('верх стены: кружок на крыше (большинство вершин на Y ≈ 2.8; дуга у края может заворачивать на фасад — вариант A)',
    bv._hoverTerrain.visible === true
    && (() => {
      const g = bv._hoverTerrainRing.geometry;
      let on = 0;
      for (let v = 0; v < g.attributes.position.count; v++) {
        if (g.attributes.position.getY(v) > 2.7) on++;
      }
      return on >= g.attributes.position.count / 2;
    })());

  // ── 4/5. Ящик: бок = вертикальный кружок, верх = горизонтальный ──
  aim(2.5, 0.45, -1.0); // настоящий объект клетки (12,5): грань z=−1.0
  frame({ x: 12, y: 5, fx: 12, fy: 5 });
  check('ящик (бок): вертикальное кольцо на грани, тайл Ящик',
    bv._hoverTerrain.visible === true && bv._hoverSurfInfo?.mode === 'грань'
    && bv._hoverSurfInfo?.tile === 'Ящик');
  check('ящик (бок): БЕЛЫЙ — вертикальная грань прыгаемой клетки в зоне (#224 п.2)',
    bv._hoverSurfInfo?.gray === false);
  // занятая прыжковая клетка (враг стоит) → СЕРЫЙ (цвет по клетке, #224 п.2)
  aim(2.5, 0.45, -1.0);
  state.actors = [{ x: 12, y: 5, name: 'враг' }];
  frame({ x: 12, y: 5, fx: 12, fy: 5, pickDirect: true });
  state.actors = [];
  check('ящик (бок, jump-клетка занята): СЕРЫЙ',
    bv._hoverSurfInfo?.gray === true);
  aim(2.5, 0.8, -1.5);
  frame({ x: 12, y: 5, fx: 12, fy: 5 });
  check('ящик (верх): горизонтальный драп на крыше ящика',
    bv._hoverTerrain.visible === true && bv._hoverSurfInfo?.mode === 'поверхность'
    && bv._hoverSurfInfo?.tile === 'Ящик');

  // ── 5b. ПОЛ ВПЛОТНУЮ К ЯЩИКУ (#221, «два языка и два полукруга»): ──
  // кольцо прижато к основанию ящика — БЕЗ взлёта на крышку (языков нет),
  // вершины не заходят в след ящика глубже кромки.
  aim(2.5, 0.05, -0.7); // 0.3 от фасада ящика (z=−1.0), след ящика z −2.0..−1.0
  frame({ x: 12, y: 4, fx: 12, fy: 4 });
  check('пол у ящика: горизонтальный драп виден',
    bv._hoverTerrain.visible === true);
  // #224: обтекание соседних объектов (бочка — наклонные нормали на 0.6+)
  // легально; запрет остаётся на КРЫШКУ ЯЩИКА — ни одной вершины на ней.
  check('пол у ящика: огибает фасад/соседей, но НЕ взлетает на крышку ящика (нет вершин на крышке 0.83)',
    (() => {
      for (const m of [bv._hoverTerrainRing, bv._hoverTerrainDisc]) {
        const g = m.geometry;
        if (!g?.attributes?.position) continue;
        for (let v = 0; v < g.attributes.position.count; v++) {
          const p = g.attributes.position, n = g.attributes.normal;
          if (p.getY(v) > 0.8 && n.getY(v) > 0.5
            && p.getX(v) > 2.05 && p.getX(v) < 2.95
            && p.getZ(v) > -2.05 && p.getZ(v) < -0.95) return false;
        }
      }
      return true;
    })(), `maxY=${(() => {
      let hi = -1e9, hm = '', hv = -1;
      for (const m of [bv._hoverTerrainRing, bv._hoverTerrainDisc]) {
        const g = m.geometry; if (!g?.attributes?.position) continue;
        for (let v = 0; v < g.attributes.position.count; v++) {
          const y = g.attributes.position.getY(v);
          if (y > hi) { hi = y; hm = m === bv._hoverTerrainRing ? 'ring' : 'disc'; hv = v; }
        }
      }
      const g = (hm === 'ring' ? bv._hoverTerrainRing : bv._hoverTerrainDisc).geometry;
      const d = hm ? ` @${hm}v${hv} r=${g.attributes.aRadius?.getX(hv)?.toFixed(2) ?? '-'} p=[${['x','y','z'].map((a, k) => g.attributes.position.getComponent(hv, k).toFixed(2))}] n=[${['x','y','z'].map((a, k) => g.attributes.normal.getComponent(hv, k).toFixed(2))}]` : '';
      return hi.toFixed(2) + d;
    })()}`);
  check('пол у ящика: лента прижата к основанию — вершины не глубже фасада (z ≥ −1.15)',
    (() => {
      let lo = 1e9;
      for (let v = 0; v < bv._hoverTerrainRing.geometry.attributes.position.count; v++) {
        lo = Math.min(lo, bv._hoverTerrainRing.geometry.attributes.position.getZ(v));
      }
      return lo >= -1.15;
    })());
  check('пол у ящика: диск срезан у грани — клин на крышку не индексирован',
    (() => {
      const idx = bv._hoverTerrainDisc.geometry.index;
      return idx && idx.count < 240 && idx.count > 0;
    })(), `n=${bv._hoverTerrainDisc.geometry.index?.count ?? 'null'}`);

  // ── 6. За краем карты: луч ловит плоскость земли — ховер есть ВСЕГДА ──
  aim(-20, 3, -14);
  frame(null);
  check('за краем карты: кружок виден (ховер у указателя всегда)',
    bv._hoverTerrain.visible === true);
  check('за краем карты: точка далеко от карты (плоскость), серый',
    (bv._hoverSurfInfo?.point?.x ?? 0) < -12 && bv._hoverSurfInfo?.gray === true);

  // ── 7. Актёр: ховер СКРЫВАЕТСЯ (единственное скрытие) ──
  aim(-0.5, 0.05, -0.5);
  frame({ x: 9, y: 6, fx: 9, fy: 6, pickDirect: true, kind: 'actor' });
  check('актёр: маркер скрыт', bv._hoverTerrain.visible === false);
  check('актёр: режим «актор»', bv._hoverSurfInfo?.mode === 'актор');

  // ── 8. Курсор вне канваса: скрыт ──
  bv._pointerOnCanvas = false;
  aim(-0.5, 0.05, -0.5);
  frame({ x: 9, y: 6, fx: 9, fy: 6 });
  check('вне канваса: маркер скрыт', bv._hoverTerrain.visible === false);
  bv._pointerOnCanvas = true;

  // ── 9. Перелаз стена↔пол: непрерывность, ни NaN, маркер всегда есть ──
  let bad = 0;
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    aim(-9 + t * 1.5, 1.07 * (1 - t) + 0.05 * t, -1.0);
    frame({ x: 0, y: 6, fx: 0, fy: 6 });
    const vis = bv._hoverTerrain.visible;
    const geo = bv._hoverTerrain.visible ? bv._hoverTerrainRing.geometry : bv._hoverTerrainRing.geometry;
    let nan = false;
    if (geo) {
      const p = geo.attributes.position;
      for (let v = 0; v < p.count; v++) {
        if (!Number.isFinite(p.getX(v)) || !Number.isFinite(p.getY(v)) || !Number.isFinite(p.getZ(v))) nan = true;
      }
    }
    if (!vis || nan) bad++;
  }
  check('перелаз стена↔пол: 21 луч — маркер всегда виден, без NaN', bad === 0, `проблем=${bad}`);

  // ── 10. Устойчивость: маркер скрыт по умолчанию (до первого кадра) ──
  const b2 = Object.create(BoardView.prototype);
  b2._hoverTerrain = b2._makeTerrainHover();
  check('билдер: маркер скрыт по умолчанию', b2._hoverTerrain.visible === false);
  // РЕГРЕСС #221 («вертикальные поверхности плюют на ховер»): в #220 дети
  // маркера создавались с visible=false НАВСЕГДА — группа включалась,
  // а дети оставались скрытыми. Видимость управляется ТОЛЬКО группой.
  check('маркер: ДЕТИ видимы (скрытие только группой — регресс #220)',
    b2._hoverTerrainRing.visible === true && b2._hoverTerrainDisc.visible === true);
  // Отзыв юзера (после m183): «ховер виден поверх персонажа» — маркер
  // обязан честно прятаться за актёрами/стенами. polygonOffset против
  // цфайта с поверхностью, на которую маркер лег вплотную.
  check('маркер: depthTest true у кольца и диска — окклюзия персонажем/стеной (отзыв юзера)',
    b2._hoverTerrainRingMat.depthTest === true && b2._hoverTerrainDiscMat.depthTest === true
    && b2._hoverTerrainRingMat.side === THREE.DoubleSide);
  check('маркер: polygonOffset против цфайта с поверхностью',
    b2._hoverTerrainRingMat.polygonOffset === true && b2._hoverTerrainRingMat.polygonOffsetFactor < 0
    && b2._hoverTerrainRingMat.polygonOffsetUnits < 0);

  // ── 11. Материалы unlit (кольцо не может стать чёрным от освещения) ──
  check('материалы ховера: SDF-шейдер (unlit через uniform), честная окклюзия',
    bv._hoverTerrainRingMat?.isShaderMaterial && bv._hoverTerrainDiscMat?.isShaderMaterial
    && bv._hoverTerrainRingMat.depthTest === true && bv._hoverTerrainDiscMat.depthTest === true
    && bv._hoverTerrainRingMat.uniforms.uInner.value === 0.35
    && bv._hoverTerrainRingMat.uniforms.uOuter.value === 0.43);
  // Геометрия декалей не отсекается фрустумом по устаревшей сфере (маркер
  // виден целиком всегда) — _setHoverGeometry ставит frustumCulled=false.
  check('маркер: frustumCulled=false после построения геометрии',
    bv._hoverTerrainRing.frustumCulled === false && bv._hoverTerrainDisc.frustumCulled === false);
}

// ── 12. SHELL-цвет на фасаде стены: детерминированный (без мерцания белый/серый) ──
// Отзыв юзера: провод мышью вдоль одной стены давал белый в одних точках и
// серый в других — точка фасада лежит ровно на границе клеток, Math.round
// флёпал с точностью BVH. Теперь грань резолвится в две клетки (front —
// основание, валидность ходьбы; back — тело, прыжок/лазание) детерминированно.
{
  // Второй стенд, чтобы не портить режим первого (там shell выключен).
  const b3 = Object.create(BoardView.prototype);
  b3.world = world;
  b3.mode = 'tactical';
  b3.board = new THREE.Group();
  b3.scene = new THREE.Group();
  b3._slabs = []; b3._tileOf = new Map();
  b3._wallDecor = new THREE.Group();
  b3._objects = new THREE.Group(); b3._objMeshes = new Map();
  b3._liquids = new THREE.Group(); b3._liquidMeshes = []; b3._waterMeshes = []; b3._liquidKey = '';
  b3._slabKey = null;
  b3._propSlides = new Map();
  b3._fieldColors = new Map(); b3._fieldMeshes = new Map(); b3._markers = new Map();
  b3._textures = {};
  b3._geos = { sphere: new THREE.SphereGeometry(0.3, 8, 6), cylinder: new THREE.CylinderGeometry(0.3, 0.3, 1, 8) };
  b3._makeTerrainTexture = () => null; b3._makeStoneTexture = () => null;
  b3._makeWoodTexture = () => null; b3._makeFoliageTexture = () => null;
  b3._makeWaterTexture = () => null; b3._makeOilTexture = () => null;
  b3._makeBarrelMaterial = () => new THREE.MeshLambertMaterial();
  b3._makeCrystalMaterial = () => new THREE.MeshLambertMaterial();
  b3._makeOilMaterial = () => new THREE.MeshLambertMaterial();
  b3._makeIceMaterial = () => new THREE.MeshLambertMaterial();
  b3._rebuildSlabs();
  b3.raycaster = new THREE.Raycaster();
  b3._hoverRay = new THREE.Raycaster();
  b3._ndc = new THREE.Vector2(0, 0);
  b3.w = 800; b3.h = 600;
  b3.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  b3._ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.05);
  b3._hit = new THREE.Vector3();
  const stubInst = { material: { color: { set() {} } }, instanceMatrix: { needsUpdate: false }, count: 0 };
  b3._moveInst = stubInst; b3._spellInst = stubInst; b3._aoeInst = stubInst;
  b3._syncActors = () => {}; b3._syncPropMeshes = () => {}; b3._syncFx = () => {};
  b3._syncLabel = () => {}; b3._applyShadowFlags = () => {};
  b3._objMeshes.forEach((m) => m.updateMatrixWorld?.(true));
  b3._slabs.forEach((m) => m.updateMatrixWorld?.(true));
  b3._wallDecor.updateMatrixWorld(true);
  b3._hover = new THREE.Group();
  b3._hoverTerrain = b3._makeTerrainHover();
  b3.scene.add(b3._hoverTerrain);
  b3._hoverRingKey = null;
  // SHELL-режим: заглушка ловит цвет.
  b3._hoverShellMode = true;
  let shellColor = null;
  b3._hoverShell = { update() {}, hide() {}, info: null, setColor(c) { shellColor = c; } };

  const state3 = {
    time: 0, dt: 0.016, weather: 'clear', actors: [], flashes: [],
    moveZone: null, moveHoverKeys: [], moveJumpKeys: [], moveClimbKeys: [],
    externalZone: false, spellTiles: [], aoeTiles: [], label: null, targeting: false,
  };
  const aim3 = (wx, wy, wz) => {
    b3.camera.position.set(0, 7, 8);
    b3.camera.lookAt(wx, wy, wz);
    b3.camera.updateMatrixWorld();
    b3._ndc.set(0, 0);
  };
  const frame3 = (hover) => { state3.hover = hover; b3.sync(state3); };
  const facePoints = [];
  // Провод вдоль ОДНОГО фасада (стена (0,6), грань x=-9): пять высот.
  // aim z=-0.15 → hit z≈-0.63 — внутри клетки ряда 6, не на рёбрах стен.
  // hit x = -9.0000 ровно на границе клеток — та самая линия флёпа round.
  for (const wy of [0.7, 1.1, 1.5, 1.9, 2.3]) {
    aim3(-8.5, wy, -0.15);
    frame3({ x: 0, y: 6, fx: 0, fy: 6 });
    if (b3._hoverSurfInfo?.mode === 'грань') facePoints.push({ wy, cell: b3._hoverSurfInfo.cell, gray: b3._hoverSurfInfo.gray });
  }
  check('shell: провод по фасаду попал в грань на всех высотах', facePoints.length === 5,
    `n=${facePoints.length}`);
  const cellsSet = new Set(facePoints.map((p) => `${p.cell?.x},${p.cell?.y}`));
  check('shell: клетка основания вдоль фасада ОДНА (без флёпа round)',
    cellsSet.size === 1, `cells=[${[...cellsSet].join(';')}]`);
  // Зона, содержащая основание (герой доходит до подножия всей стены) → белый ВЕЗДЕ.
  state3.moveZone = { contains: () => true };
  const graysTrue = [];
  for (const wy of [0.7, 1.1, 1.5, 1.9, 2.3]) {
    aim3(-8.5, wy, -0.15);
    frame3({ x: 0, y: 6, fx: 0, fy: 6 });
    graysTrue.push(b3._hoverSurfInfo?.gray);
  }
  check('shell: доходимая стена — белый на ВСЕЙ высоте (не мерцает)',
    graysTrue.length === 5 && graysTrue.every((g) => g === false), `grays=${graysTrue}`);
  // Зона пустая (основание недостижимо) и стенка не climb/jump → серый ВЕЗДЕ.
  state3.moveZone = { contains: () => false };
  state3.moveJumpKeys = []; state3.moveClimbKeys = [];
  const graysFalse = [];
  for (const wy of [0.7, 1.1, 1.5, 1.9, 2.3]) {
    aim3(-8.5, wy, -0.15);
    frame3({ x: 0, y: 6, fx: 0, fy: 6 });
    graysFalse.push(b3._hoverSurfInfo?.gray);
  }
  check('shell: недоходимая стена — серый по всему фасаду',
    graysFalse.length === 5 && graysFalse.every((g) => g === true), `grays=${graysFalse}`);
  // Лазание: клетка ТЕЛА стены в climbKeys → белый, хотя зона пустая.
  const bodyKey = `${b3._hoverSurfInfo?.bodyCell?.x},${b3._hoverSurfInfo?.bodyCell?.y}`;
  state3.moveClimbKeys = [bodyKey];
  aim3(-8.5, 1.5, -0.15);
  frame3({ x: 0, y: 6, fx: 0, fy: 6 });
  check('shell: climb-стена (клетка тела в climbKeys) — белый',
    b3._hoverSurfInfo?.gray === false, `bodyKey=${bodyKey} gray=${b3._hoverSurfInfo?.gray}`);
  // Враг у подножия (в клетке основания) → серый: точка занята.
  const frontCell = b3._hoverSurfInfo?.cell;
  state3.moveClimbKeys = [];
  state3.actors = [{ isPlayer: false, x: frontCell?.x, y: frontCell?.y }];
  aim3(-8.5, 1.5, -0.15);
  frame3({ x: 0, y: 6, fx: 0, fy: 6 });
  check('shell: враг в клетке основания — серый',
    b3._hoverSurfInfo?.gray === true, `gray=${b3._hoverSurfInfo?.gray}`);
}

console.log(failed ? `\n✖ ЕДИНЫЙ ХОВЕР: ПРОВАЛЕНО ${failed}` : '\nТЕСТ 17 ЕДИНЫЙ ХОВЕР ПРОЙДЕН ✔');
process.exit(failed ? 1 : 0);
