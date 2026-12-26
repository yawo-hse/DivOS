// =============================================================
// DivOS — BoardView: рельеф: окружение, плиты клеток, сэмплер земли, жидкости, стены замка.
// Mixin, вынесен из монолита js/view3d.js дословно (имена и this прежние):
// view3d.js подмешивает объект в BoardView.prototype через Object.assign.
// Контракт экстракции — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { CELL_M, FLOOR_TOP_M, TILE_TOPS } from './scale.js';
import {
  collectLiquidCells, liquidAlpha, liquidComponents, liquidField, liquidKindAt, splitLiquidClusters,
  LIQUID_KINDS,
} from './liquidMesh.js';
import { isSceneObject } from './props.js';
import { meshTop } from './boardGeom.js?v=dev-green-172';
import {
  cornerHeightAt, cornerNormalAt, nearTerrain, renderedSurfaceY, getSmoothGrid,
} from './terrainSmooth.js?v=dev-green-172';
import { tileHeight, hexColor } from './view3dShared.js';

export const terrainMethods = {
  _buildEnvironment() {
    // Скальный утёс под ареной, чтобы замок возвышался над водой
    this._cliff = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1.9, 1),
      new THREE.MeshLambertMaterial({ color: 0x3b424d }),
    );
    this._cliff.position.set(0, -0.95, 0);
    this._cliff.scale.set(20.7, 1, 14.7);
    this._cliff.raycast = () => {};
    this.env.add(this._cliff);

    if (typeof document === 'undefined') return;

    const skyTex = this._makePanoramaTexture();
    const waterTex = this._makeWaterTexture();

    // Панорамный спрайт-цилиндр/сфера неба, гор, облаков и водных массивов
    this._skyMat = new THREE.MeshBasicMaterial({
      map: skyTex,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(96, 36, 22), this._skyMat);
    skyDome.position.set(0, 4, 0);
    skyDome.raycast = () => {};
    this.env.add(skyDome);

    // Равнина вокруг замка и одна река. Океан в виде сверху закрывал весь горизонт.
    const groundTex = this._makeGroundTexture();
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(80, 64),
      new THREE.MeshLambertMaterial({ map: groundTex, color: 0xffffff }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0.02;
    ground.raycast = () => {};
    this.env.add(ground);

    const riverMap = waterTex.clone();
    riverMap.repeat.set(1.2, 14);
    riverMap.needsUpdate = true;
    const river = new THREE.Mesh(
      new THREE.PlaneGeometry(64, 2.6),
      new THREE.MeshLambertMaterial({ map: riverMap, color: 0xd8f2ff }),
    );
    river.rotation.x = -Math.PI / 2;
    river.position.set(0, 0.05, -16.5);
    river.raycast = () => {};
    this.env.add(river);

    // Горы (и объёмные, и плоские спрайты) в виде сверху прячем: сверху они мешают полю.
    this._overheadMountains = new THREE.Group();
    this._overheadMountains.visible = this.mode !== 'tactical';
    this.env.add(this._overheadMountains);
    this._addCloseMountains();

    const ridgeTex = this._makeMountainSpriteTexture();
    const cloudTex = this._makeCloudSpriteTexture();
    // Ближние облака над хребтом — их видно и сверху, и из-за стены.
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2 + 0.3;
      const dist = 15.5 + (i % 3) * 1.4;
      const cl = new THREE.Sprite(new THREE.SpriteMaterial({
        map: cloudTex,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      }));
      cl.scale.set(7 + (i % 3) * 2.2, 2.6, 1);
      cl.position.set(Math.cos(ang) * dist, 6.2 + (i % 3) * 0.7, Math.sin(ang) * dist * 0.82);
      cl.raycast = () => {};
      this.env.add(cl);
    }
    // Дальний ряд гор и облаков — для вида от первого и третьего лица.
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const dist = 28 + (i % 3) * 5;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: ridgeTex,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }));
      sp.scale.set(16 + (i % 3) * 4, 7 + (i % 2) * 2, 1);
      sp.position.set(Math.cos(ang) * dist, 2.4, Math.sin(ang) * dist);
      sp.raycast = () => {};
      this._overheadMountains.add(sp);
    }
  },

  _addCloseMountains() {
    const rockMat = new THREE.MeshLambertMaterial({ color: 0x8ea0b8 });
    const rockDark = new THREE.MeshLambertMaterial({ color: 0x667892 });
    const snowMat = new THREE.MeshLambertMaterial({ color: 0xf5f9ff });
    // x, высота, z, радиус основания — эллипс сразу за прямоугольным утёсом
    const peaks = [
      [-13.4, 6.6, 1.2, 2.5],
      [13.6, 5.8, -1.6, 2.2],
      [0.6, 7.4, -11.0, 2.7],
      [-1.4, 6.2, 10.6, 2.3],
      [-12.6, 8.2, -8.2, 2.9],
      [12.4, 7.0, 7.8, 2.6],
      [-7.2, 5.4, -11.2, 2.1],
      [6.8, 5.6, 10.8, 2.2],
      [14.8, 5.2, 4.6, 2.0],
      [-14.6, 6.4, 5.4, 2.3],
      [5.2, 7.6, -12.0, 2.5],
      [-6.0, 5.2, 11.6, 2.0],
    ];
    const add = (mesh) => {
      mesh.raycast = () => {};
      this._overheadMountains.add(mesh);
    };
    for (const [x, h, z, r] of peaks) {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(r, h, 7),
        (x + z) > 0 ? rockMat : rockDark,
      );
      cone.position.set(x, 0.02 + h / 2, z);
      add(cone);
      const capH = h * 0.3;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.46, capH, 7), snowMat);
      cap.position.set(x, 0.02 + h - capH * 0.32, z);
      add(cap);
    }
  },

  _cellSig(x, y) {
    const t = this.world.get(x, y);
    // Объектные клетки (куст, ящик, бочка, кристалл, вода, нефть) рисуются
    // как ровное основание — сам объект выставляется отдельной сеткой.
    const elev = t?.elevM || 0;
    if (t && (isSceneObject(t) || LIQUID_KINDS.includes(t.tile?.element))) {
      // Объекты/жидкости стоят НА рельефе: основание = пол + ElevM.
      const fc = this._floorColor();
      return { h: FLOOR_TOP_M + elev, color: fc, key: `${FLOOR_TOP_M + elev}|${fc}` };
    }
    const h = tileHeight(t) + elev;
    const color = t?.destroyed ? this._floorColor() : (t?.tile?.color || '#5d6b47');
    return { h, color, key: `${h}|${color}` };
  },

  /**
   * Клетка рендерится СГЛАЖЕННОЙ (единый источник истины для слэбов и
   * сэмплера земли): несолидный floor-цвет, в 3×3-окрестности есть рельеф.
   * ЖИДКОСТИ ТОЖЕ СГЛАЖИВАЮТСЯ («сначала всё — земля, потом наливаем»):
   * исключение — наследие плоских зеркал; с драпирующими зеркалами (m178+)
   * несглаженная плита жидкости выглядела «кубом» под лужей/нефтью, пока
   * соседи — рампой. Декали/зеркала/маркеры кладутся ПОВЕРХ сглаженной земли.
   */
  _cellSmoothed(x, y) {
    const w = this.world?.w, h = this.world?.h;
    if (!this.world || x < 0 || y < 0 || x >= w || y >= h) return false;
    const t = this.world.get(x, y);
    if (!t) return false;
    // Объектные клетки (ящик/бочка) на склоне — та же рампа, что у пола
    // (урок луж на холме: плоская плита = «квадрат» под объектом).
    if (t.tile?.solid && !isSceneObject(t)) return false;
    if (this._cellSig(x, y).color !== this._floorColor()) return false;
    const elevAt = (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= w || gy >= h) return 0;
      return this.world.get(gx, gy)?.elevM || 0;
    };
    return nearTerrain(x, y, w, h, elevAt);
  },

  /**
   * Сэмплер ОТРИСОВАННОЙ поверхности земли (per-cell мемо) — ЕДИНЫЙ источник
   * для заливки зоны, ленты, hover-кольца, зеркал жидкостей и маркеров полей.
   * Рендер земли рисует: сглаженную клетку — рампой по smoothGrid;
   * несглаженную (лужи/объекты/камень) — плоской плитой на sig.h. Сэмплер
   * возвращает ТУ ЖЕ «выбранную» поверхность: рампа если клетка сглажена,
   * иначе плита. Чистая renderedSurfaceY проваливалась под плиту лужи на
   * холме (тёмная клетка без заливки), max(рампа, плита) — висел над плитой
   * в flank-клетке склона (плита 0.05, рампа 0.35).
   *
   * zoneSet (клетки зоны ходьбы): точки ВНЕ зоны → всегда плавная рампа.
   * Гладкий блоб зоны выходит за клетки на ±0.4 м: край попадаешь в клетку
   * СТЕНЫ → сэмплер возвращал её плиту (верх стены) → лента/заливка влезали
   * на стену; за гребнем холма → ныряли под склон (подсветка «уходит под
   * землю»). Вне зоны рисовать нечего — рампа соседей честнее плиты.
   *
   * ОТЗЫВ ЮЗЕРА (плоская зона дохождения на «Кургане»): кламп [min−0.2,
   * max+0.2] по высотам зоны УДАЛЁН. На зонe-плато (герой наверху) выпиры
   * сглаженного контура за границу клетки зажимались в max+0.2 = КОНСТАНТА
   * → плоская дуга, висящая над склоном, с «обрывами» у стен (окклюзия).
   * Теперь вне зоны — ТА ЖЕ честная рампа: драпировка непрерывна через
   * границу блоба; стены не climbs (грунт под столбом), а то, что за
   * рельефом, честно прячется (depthTest true).
   */
  /**
   * Высота ГРУНТА клетки (семантика «все клетки — земля»): у сплошных
   * не-объектных клеток (каменная стена) — база под столбом (пол + ElevM),
   * у объектов/сущностей — их ровное основание (пол + ElevM), у обычной
   * земли — высота плиты. Сэмплер земли и hover всегда видят ГРУНТ клетки,
   * а не верх стоящего на ней объекта.
   */
  _cellGroundH(x, y) {
    const t = this.world?.get(x, y);
    if (!t) return FLOOR_TOP_M;
    if (t.tile?.solid && !isSceneObject(t)) return FLOOR_TOP_M + (t.elevM || 0);
    return this._cellSig(x, y).h;
  },

  /**
   * Верх СТОЯЩЕГО на земле клетки (полный сэмплер, opts.full): сплошные
   * клетки → верх меша (стена 2.8, ящик 0.8, бочка 1.05), остальное —
   * высота плиты. Нужен пробникам hover по грани: диапазон «пол..верх»
   * должен видеть ВЕРХ стены, а не грунт под ней (#215).
   */
  _cellStandingTop(x, y) {
    const t = this.world?.get(x, y);
    if (t?.tile?.solid) return meshTop(t) + (t.elevM || 0);
    return this._cellSig(x, y).h;
  },

  _makeGroundSampler(zoneSet = null, opts = {}) {
    // Сетка рельефа — через getSmoothGrid (core-приоритет #240, fallback —
    // локальный расчёт). Прямое чтение world._smoothGrid давало ПЛОСКУЮ
    // зону в core-режиме: ядро кладёт сглаженную сетку в _coreSmoothGrid,
    // _smoothGrid остаётся null → рампа = FLOOR_TOP_M (снапшот 📋 юзера:
    // fill yMin=yMax=0.08, лента 0.188 при склоне до 0.83).
    const grid = getSmoothGrid(this.world);
    const w = this.world?.w, h = this.world?.h;
    const memo = new Map();
    const cellInfo = (cx, cy) => {
      const key = `${cx},${cy}`;
      let info = memo.get(key);
      if (!info) {
        info = {
          smoothed: this._cellSmoothed(cx, cy),
          // ПОЛНАЯ поверхность (opts.full — пробники hover по грани): верх
          // стоящего на земле; по умолчанию — ГРУНТ («все клетки — земля»,
          // #214): драп/заливка видят землю под стеной/объектом.
          flat: opts.full ? this._cellStandingTop(cx, cy) : this._cellGroundH(cx, cy),
        };
        memo.set(key, info);
      }
      return info;
    };
    const ramp = (px, py) => {
      const sy = renderedSurfaceY(grid, px, py);
      return sy != null ? sy : FLOOR_TOP_M;
    };
    return (px, py) => {
      const cx = Math.floor(px + 0.5), cy = Math.floor(py + 0.5);
      const inZone = !zoneSet || zoneSet.has(`${cx},${cy}`);
      // Внутри зоны — честная поверхность (рампа/плита): заливка ДРАПИРУЕТСЯ,
      // никак не «парит». Кламп m184 здесь поднимал заливку за гребнем на
      // высоту вершины → щели-«осколки» между ней и дальним склоном (скрин).
      if (inZone) {
        // info считается ДО раннего выхода (урок #215: при !grid — плоские
        // карты — прежний `return ramp` игнорировал flat, и пробник hover
        // в клетке стены возвращал грунт вместо верха столба).
        const info = cellInfo(cx, cy);
        if (!grid || cx < 0 || cy < 0 || cx >= w || cy >= h) {
          return info.smoothed ? ramp(px, py)
            : (Number.isFinite(info.flat) ? info.flat : ramp(px, py));
        }
        return info.smoothed ? ramp(px, py)
          : (Number.isFinite(info.flat) ? info.flat : FLOOR_TOP_M);
      }
      // Вне зоны: ТА ЖЕ честная рампа (без клампа — отзыв юзера: кламп
      // делал плоские дуги над склоном у зон-плато). Стены рампа не
      // поднимает (грунт под столбом), за рельефом честно спрячет окклюзия.
      return ramp(px, py);
    };
  },

  // Соседние клетки одного цвета — одна сетка: общие рёбра, без внутренних стенок и щелей.
  _rebuildSlabs() {
    if (!this.world) return;
    const w = this.world.w;
    const h = this.world.h;
    // Рельеф есть? Пикинг лучом идёт по плитам пола, а не по плоской плоскости.
    this._hasTerrain = false;
    for (let y = 0; y < h && !this._hasTerrain; y++) {
      for (let x = 0; x < w; x++) {
        if ((this.world.get(x, y)?.elevM || 0) > 0) { this._hasTerrain = true; break; }
      }
    }
    const parts = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sig = this._cellSig(x, y);
        parts.push(`${x},${y},${sig.key}`);
      }
    }
    const key = parts.join(';');
    if (key === this._slabKey) {
      // Объекты (бочка, ящик) на плите того же цвета/высоты — key не меняется,
      // но позиция меша в _objMeshes должна обновиться (телекинез и т.п.).
      this._rebuildObjects();
      this._rebuildLiquids();
      return;
    }
    this._slabKey = key;
    // Сглаженная сетка рельефа теперь живёт в terrainSmooth.getSmoothGrid
    // (ч.4 «Свободного мира»: единый владелец) — мемо по elevM-сигнатуре,
    // ручного сброса больше не нужно.

    for (const mesh of this._slabs) {
      this.board.remove(mesh);
      mesh.geometry?.dispose?.();
      mesh.material?.dispose?.();
    }
    this._slabs = [];
    this._tileOf.clear();

    const groups = new Map();
    const heightAt = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return 0;
      return this._cellSig(x, y).h;
    };
    // --- Рельеф: визуальное сглаживание (билинейные углы, шаг сетки = 1 м) ---
    // Логика остаётся ступенчатой (ElevM на центре клетки точен); геометрия
    // между центрами интерполируется. Сетку строит/кеширует ОБЩИЙ модуль:
    // одна поверхность для рендера, стопов, ховера и обломков.
    const grid = getSmoothGrid(this.world);
    const chGrid = grid ? grid.g : null;
    const CH = (cx, cy) => (chGrid ? cornerHeightAt(chGrid, w, h, cx, cy) : FLOOR_TOP_M);
    const CN = (cx, cy) => {
      if (!chGrid) return new THREE.Vector3(0, 1, 0);
      const n = cornerNormalAt(chGrid, w, h, cx, cy);
      return new THREE.Vector3(n.x, n.y, n.z);
    };
    const smoothCell = (x, y) => this._cellSmoothed(x, y); // единый источник истины с сэмплером земли
    const pushQuad4 = (g, vs, ns, uvs, reverse = false) => {
      const base = g.pos.length / 3;
      for (const v of vs) g.pos.push(v[0], v[1], v[2]);
      for (const n of ns) g.nrm.push(n.x, n.y, n.z);
      for (const uv of uvs) g.uv.push(uv[0], uv[1]);
      if (reverse) g.idx.push(base, base + 3, base + 2, base, base + 2, base + 1);
      else g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    const terrainTex = this._makeTerrainTexture();
    const push = (g, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, uScale = 1, vScale = 1, reverse = false, uvRect = null) => {
      const base = g.pos.length / 3;
      g.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
      g.nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
      if (uvRect) {
        g.uv.push(uvRect.u0, uvRect.v0, uvRect.u1, uvRect.v0, uvRect.u1, uvRect.v1, uvRect.u0, uvRect.v1);
      } else {
        g.uv.push(0, 0, uScale, 0, uScale, vScale, 0, vScale);
      }
      // Боковые квады собраны по часовой — без reverse FrontSide выкидывает грань,
      // которая смотрит в камеру, и стена/бочка/куст теряют ближнюю стенку.
      if (reverse) g.idx.push(base, base + 3, base + 2, base, base + 2, base + 1);
      else g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sig = this._cellSig(x, y);
        let g = groups.get(sig.color);
        if (!g) {
          g = { pos: [], nrm: [], uv: [], idx: [] };
          groups.set(sig.color, g);
        }
        const c = this.cellPos(x, y, 0);
        const x0 = c.x - 0.5, x1 = c.x + 0.5, z0 = c.z - 0.5, z1 = c.z + 0.5;
        const y1 = sig.h;
        const ground = sig.color === this._floorColor() && terrainTex;
        const uvScale = 0.42;
        const uvRect = ground
          ? { u0: x0 * uvScale, v0: z1 * uvScale, u1: x1 * uvScale, v1: z0 * uvScale }
          : null;
        // ЗЕМЛЯ ВЕЗДЕ (семантика юзера: «все клетки карты — земля; стены —
        // объект НА земле»): под сплошными клетками (каменная стена),
        // которые рисуются столбом от соседей до верха, добавляем грунт
        // (пол + ElevM, цвет/текстура земли) — лучи вниз, подсветка и
        // драп-кольцо видят землю ПОД стеной, как под ящиком/бочкой.
        const cellT = this.world.get(x, y);
        if (cellT?.tile?.solid && !isSceneObject(cellT)) {
          const fc = this._floorColor();
          let gF = groups.get(fc);
          if (!gF) {
            gF = { pos: [], nrm: [], uv: [], idx: [] };
            groups.set(fc, gF);
          }
          const bh = FLOOR_TOP_M + (cellT.elevM || 0);
          const gUv = terrainTex
            ? [[x0 * uvScale, z1 * uvScale], [x1 * uvScale, z1 * uvScale], [x1 * uvScale, z0 * uvScale], [x0 * uvScale, z0 * uvScale]]
            : [[0, 0], [1, 0], [1, 1], [0, 1]];
          pushQuad4(gF,
            [[x0, bh, z1], [x1, bh, z1], [x1, bh, z0], [x0, bh, z0]],
            [{ x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }],
            gUv);
        }
        if (smoothCell(x, y)) {
          // Сглаженный верх: 4 угла = среднее рельефа 4 смежных клеток,
          // нормали по градиенту сетки; центры клеток дают точный ElevM.
          const hA = CH(x, y), hB = CH(x + 1, y), hC = CH(x + 1, y + 1), hD = CH(x, y + 1);
          pushQuad4(g,
            [[x0, hD, z1], [x1, hC, z1], [x1, hB, z0], [x0, hA, z0]],
            [CN(x, y + 1), CN(x + 1, y + 1), CN(x + 1, y), CN(x, y)],
            uvRect
              ? [[uvRect.u0, uvRect.v0], [uvRect.u1, uvRect.v0], [uvRect.u1, uvRect.v1], [uvRect.u0, uvRect.v1]]
              : [[0, 0], [1, 0], [1, 1], [0, 1]]);
          // Юбки только к несглаженным соседям (камень/край карты/плита):
          // сглаженные стыкуются на общих углах без швов.
          const edges = [
            [1, 0, x1, z0, x1, z1, 1, 0, hB, hC],
            [-1, 0, x0, z1, x0, z0, -1, 0, hD, hA],
            [0, 1, x1, z1, x0, z1, 0, 1, hC, hD],
            [0, -1, x0, z0, x1, z0, 0, -1, hA, hB],
          ];
          const sideN = new THREE.Vector3();
          for (const [dx, dy, ax, az, bx, bz, nx, nz, ha, hb] of edges) {
            const gx = x + dx, gy = y + dy;
            const nIn = gx >= 0 && gy >= 0 && gx < w && gy < h;
            if (nIn && smoothCell(gx, gy)) continue;
            const nh = nIn ? this._cellSig(gx, gy).h : 0;
            if (nh >= Math.min(ha, hb) - 0.001) continue;
            const vS = Math.max(0.3, Math.max(ha, hb) - nh);
            sideN.set(nx, 0, nz);
            pushQuad4(g,
              [[ax, nh, az], [bx, nh, bz], [bx, hb, bz], [ax, ha, az]],
              [sideN, sideN, sideN, sideN],
              [[0, 0], [1, 0], [1, vS], [0, vS]], true);
          }
          continue;
        }
        push(g, x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, 0, 1, 0, 1, 1, false, uvRect);
        const sides = [
          [1, 0, x1, z0, x1, z1, 1, 0],
          [-1, 0, x0, z1, x0, z0, -1, 0],
          [0, 1, x1, z1, x0, z1, 0, 1],
          [0, -1, x0, z0, x1, z0, 0, -1],
        ];
        for (const [dx, dy, ax, az, bx, bz, nx, nz] of sides) {
          const nh = heightAt(x + dx, y + dy);
          if (nh >= y1 - 0.001) continue;
          push(g, ax, nh, az, bx, nh, bz, bx, y1, bz, ax, y1, az, nx, 0, nz, 1, Math.max(0.3, y1 - nh), true);
        }
      }
    }
    const stoneTex = this._makeStoneTexture();
    for (const [color, g] of groups) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.nrm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
      geo.setIndex(g.idx);
      geo.computeBoundingSphere();
      const matOpts = { color: hexColor(color) };
      if (color === this._floorColor() && terrainTex) {
        matOpts.map = terrainTex;
        matOpts.color = new THREE.Color('#ffffff');
      } else if (color === this._stoneColor() && stoneTex) {
        matOpts.map = stoneTex;
        matOpts.color = new THREE.Color('#ffffff');
      }
      const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial(matOpts));
      mesh.userData.slab = true;
      this.board.add(mesh);
      this._slabs.push(mesh);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (this._cellSig(x, y).color === color) this._tileOf.set(`${x},${y}`, mesh);
        }
      }
    }
    this._rebuildCastleWalls();
    this._rebuildObjects();
    this._rebuildLiquids();
    // Ховер-перф (#237): статика сменилась → кэши targets/BVH/пика invalidate.
    this._slabsVer++;
    this._pickDirty = true;
  },

  _computeLiquidKey() {
    if (!this.world) return '';
    const parts = [];
    for (let y = 0; y < this.world.h; y++) {
      for (let x = 0; x < this.world.w; x++) {
        const lk = liquidKindAt(this.world.get(x, y));
        if (lk) parts.push(`${x},${y}:${lk}`);
      }
    }
    return parts.join(';');
  },

  _disposeLiquidMeshes() {
    for (const mesh of this._liquidMeshes) {
      this._liquids.remove(mesh);
      mesh.geometry?.dispose?.();
      if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose?.());
      else mesh.material?.dispose?.();
    }
    this._liquidMeshes.length = 0;
    this._waterMeshes.length = 0;
  },

  _rebuildLiquids() {
    if (!this.world) return;
    const key = this._computeLiquidKey();
    if (key === this._liquidKey) return;
    this._liquidKey = key;
    this._disposeLiquidMeshes();
    const waterTex = this._makeWaterTexture();
    const oilTex = this._makeOilTexture();
    const grid = getSmoothGrid(this.world); // core-aware
    const groundAt = this._makeGroundSampler();
    for (const kind of LIQUID_KINDS) {
      const cells = collectLiquidCells(this.world, kind);
      if (!cells.length) continue;
      for (const comp of liquidComponents(cells)) {
        // Кластеры по высоте: соседние жидкие клетки на разных уровнях рельефа
        // (плита холма vs рампа соседа) в одном зеркале давали вертикальные
        // «шторы» (скрин m179) — вода не висит на уступе, это разные бассейны.
        const cellH = comp.map(({ x, y }) => (grid ? groundAt(x, y) : 0));
        const pools = grid ? splitLiquidClusters(comp, cellH, 0.3) : [comp];
        for (const pool of pools) {
          const centers = pool.map(({ x, y }) => this.cellPos(x, y, 0));
          const pad = 0.95;
          let minX = Infinity;
          let maxX = -Infinity;
          let minZ = Infinity;
          let maxZ = -Infinity;
          for (const c of centers) {
            minX = Math.min(minX, c.x);
            maxX = Math.max(maxX, c.x);
            minZ = Math.min(minZ, c.z);
            maxZ = Math.max(maxZ, c.z);
          }
          minX -= pad;
          maxX += pad;
          minZ -= pad;
          maxZ += pad;
          const width = Math.max(0.4, maxX - minX);
          const depth = Math.max(0.4, maxZ - minZ);
          const step = 0.12;
          const geo = new THREE.PlaneGeometry(
            width, depth,
            Math.max(6, Math.ceil(width / step)),
            Math.max(6, Math.ceil(depth / step)),
          );
          geo.rotateX(-Math.PI / 2);
          const liquidLift = kind === 'water' ? 0.022 : 0.018;
          if (grid) {
            // Плоскость строилась вокруг ОРИГИНА — переносим к бассейну ДО
            // сэмплов и alpha (иначе зеркало рисовалось в центре доски).
            geo.translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
            const lp = geo.attributes.position;
            // Земля ПОД жидкостью сглажена вместе со всеми (_cellSmoothed без
            // исключения жидкостей) — зеркало просто ДРАПИРУЕТСЯ по земле:
            // ни «кубов» плит, ни взвешенных полей/клампов (м180 больше не
            // нужны — перепадов высот внутри бассейна нет).
            for (let i = 0; i < lp.count; i++) {
              const fx = lp.getX(i) / CELL_M + (this.world.w - 1) / 2;
              const fz = lp.getZ(i) / CELL_M + (this.world.h - 1) / 2;
              lp.setY(i, groundAt(fx, fz) + liquidLift);
            }
            geo.computeVertexNormals();
          } else {
            geo.translate((minX + maxX) / 2, kind === 'water' ? 0.08 : 0.072, (minZ + maxZ) / 2);
          }
          const pos = geo.attributes.position;
          const cols = new Float32Array(pos.count * 4);
          for (let i = 0; i < pos.count; i++) {
            const a = liquidAlpha(liquidField(pos.getX(i), pos.getZ(i), centers));
            cols[i * 4] = 1;
            cols[i * 4 + 1] = 1;
            cols[i * 4 + 2] = 1;
            cols[i * 4 + 3] = a;
          }
          geo.setAttribute('color', new THREE.BufferAttribute(cols, 4));
          const mat = kind === 'water'
            ? new THREE.MeshLambertMaterial({
              color: 0x8ec8ee,
              map: waterTex,
              vertexColors: true,
              transparent: true,
              depthWrite: true,
              alphaTest: 0.4,
              emissive: 0x184a6a,
              emissiveIntensity: 0.18,
            })
            : new THREE.MeshLambertMaterial({
              color: 0x2a2a32,
              map: oilTex || undefined,
              vertexColors: true,
              transparent: true,
              depthWrite: true,
              alphaTest: 0.4,
              emissive: 0x0a0a12,
              emissiveIntensity: 0.2,
            });
          const mesh = new THREE.Mesh(geo, mat);
          mesh.userData.liquid = kind;
          mesh.userData.basePos = geo.attributes.position.array.slice(0);
          mesh.renderOrder = 1;
          this._liquids.add(mesh);
          this._liquidMeshes.push(mesh);
          if (kind === 'water') this._waterMeshes.push(mesh);
        }
      }
    }
  },

  // Декор замка на каменных стенах: зубцы (мерлоны) и угловые башни с факелами
  _rebuildCastleWalls() {
    this._clearWallDecor();
    if (!this.world || !this._wallDecor) return;
    const w = this.world.w;
    const h = this.world.h;
    const stoneTex = this._makeStoneTexture();
    const wallMat = new THREE.MeshLambertMaterial(
      stoneTex ? { color: 0xffffff, map: stoneTex } : { color: 0xb7bec8 }
    );
    const roofMat = new THREE.MeshLambertMaterial({ color: 0x3f4c68 });
    const torchMat = new THREE.MeshLambertMaterial({ color: 0xffb347, emissive: 0xff6a2b, emissiveIntensity: 0.7 });
    const merlonGeo = new THREE.BoxGeometry(0.36, 0.46, 0.28);
    const towerGeo = new THREE.CylinderGeometry(0.58, 0.68, 1.7, 8);
    const roofGeo = new THREE.ConeGeometry(0.78, 0.82, 8);
    const torchGeo = new THREE.SphereGeometry(0.12, 8, 6);

    const isStone = (x, y) => {
      const t = this.world.get(x, y);
      return t && !t.destroyed && t.tile?.id === 1; // STONE — CORE-канонический id (Config.cs)
    };
    const corners = new Set([`0,0`, `${w - 1},0`, `0,${h - 1}`, `${w - 1},${h - 1}`]);
    const addDeco = (mesh, x, y, z) => {
      mesh.position.set(x, y, z);
      mesh.raycast = () => {};
      this._wallDecor.add(mesh);
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!isStone(x, y)) continue;
        const wallTop = TILE_TOPS.STONE;
        const p = this.cellPos(x, y, wallTop);
        if (corners.has(`${x},${y}`)) {
          const tower = new THREE.Mesh(towerGeo, wallMat);
          addDeco(tower, p.x, wallTop + 0.35, p.z);
          const roof = new THREE.Mesh(roofGeo, roofMat);
          addDeco(roof, p.x, wallTop + 2.0, p.z);
          const torch = new THREE.Mesh(torchGeo, torchMat);
          const inwardX = x === 0 ? 0.55 : -0.55;
          const inwardZ = y === 0 ? 0.55 : -0.55;
          addDeco(torch, p.x + inwardX, wallTop + 1.1, p.z + inwardZ);
          continue;
        }
        // Зубцы по внешнему краю: щель между ними читается как бойница
        if (y === 0 || y === h - 1) {
          const zEdge = y === 0 ? -0.34 : 0.34;
          addDeco(new THREE.Mesh(merlonGeo, wallMat), p.x - 0.22, p.y + 0.2, p.z + zEdge);
          addDeco(new THREE.Mesh(merlonGeo, wallMat), p.x + 0.22, p.y + 0.2, p.z + zEdge);
        } else if (x === 0 || x === w - 1) {
          const xEdge = x === 0 ? -0.34 : 0.34;
          const m1 = new THREE.Mesh(merlonGeo, wallMat);
          m1.rotation.y = Math.PI / 2;
          addDeco(m1, p.x + xEdge, p.y + 0.2, p.z - 0.22);
          const m2 = new THREE.Mesh(merlonGeo, wallMat);
          m2.rotation.y = Math.PI / 2;
          addDeco(m2, p.x + xEdge, p.y + 0.2, p.z + 0.22);
        }
      }
    }
  },
};
