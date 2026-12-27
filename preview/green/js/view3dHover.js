// =============================================================
// DivOS — BoardView: указатель: лучи пика, hover-кольцо/маркер, подпись над курсором.
// Mixin, вынесен из монолита js/view3d.js дословно (имена и this прежние):
// view3d.js подмешивает объект в BoardView.prototype через Object.assign.
// Контракт экстракции — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { actorHeightM, FLOOR_TOP_M } from './scale.js';
import {
  OVERLAY_LIFT, OVERLAY_ORDER, OVERLAY_POLYGON_OFFSET, platformSurfaceM, walkRibbonHeight,
} from './boardGeom.js?v=dev-green-189';
import {
  acceptsPropHoverFace, acceptsSlabHoverFace, boardPointFromWorld, faceCells, propHitMeta,
  slabPickMeta, slabStopsPointer,
} from './hoverPick.js?v=dev-green-189';
import { buildRayBvh } from './rayBvh.js';
import { layoutLabel } from './labelLayout.js';
import { TILE, tileHeight } from './view3dShared.js';
import { tuneValue } from './tuning.js';

const HOVER_TERRAIN_VERT = `
  attribute float aRadius;
  varying float vR;
  void main() {
    vR = aRadius;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const HOVER_TERRAIN_FRAG = `
  uniform vec3 uColor; uniform float uOpacity; uniform float uInner; uniform float uOuter;
  uniform float uAA; uniform float uMode; uniform float uFade0; uniform float uFade1;
  varying float vR;
  void main() {
    float a;
    if (uMode < 0.5) {
      float band = smoothstep(uInner - uAA, uInner + uAA, vR)
        * (1.0 - smoothstep(uOuter - uAA, uOuter + uAA, vR));
      a = uOpacity * band;
    } else {
      a = uOpacity * (1.0 - smoothstep(uFade0, uFade1, vR));
    }
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor, a);
  }`;

export const hoverMethods = {
  _setRay(sx, sy) {
    this._ndc.set((sx / this.w) * 2 - 1, -(sy / this.h) * 2 + 1);
    this.raycaster.setFromCamera(this._ndc, this.camera);
    this._pickDirty = true; // указатель сдвинулся → пик по требованию (#237)
  },

  /**
   * Ближайшая поверхность под курсором (плиты: земля, холмы, стены).
   * ДИРЕКТИВА ЮЗЕРА (давно висело): стены НЕ прозрачны для луча указателя.
   * Прежний приоритет «верхних граней» пропускал луч СКВОЗЬ фасад стены:
   * фасад складывался в `any`, а луч летел дальше и возвращал пол ЗА стеной
   * (его верхняя грань) — hover вставал «там, где был бы без стены».
   * Теперь возвращается ПЕРВОЕ (ближайшее) попадание любой ориентации:
   * навёл на холм — верх холма (ближний), на фасад стены — фасад, в пол — пол.
   * Плоскость-фоллбек в hitGround осталась только для истинного промаха
   * (луч в небо за краем карты).
   */
  _transformNormal(hit) {
    const n = hit.face?.normal?.clone().transformDirection(hit.object.matrixWorld) || new THREE.Vector3(0, 1, 0);
    return { n, ny: n.y, horiz: Math.hypot(n.x, n.z) };
  },

  _terrainSlabHit() {
    // Цели: плиты + декор стен (мерлоны/башни — не прозрачны, отзыв юзера):
    // луч в зубец останавливается и резолвится в клетку стены, а не в пол за ней.
    const targets = [
      ...(this._slabs || []),
      ...(this._wallDecor ? this._wallDecor.children : []),
    ];
    if (!targets.length) return null;
    const hits = this.raycaster.intersectObjects(targets, false);
    for (const hit of hits) {
      if (!hit.face?.normal) continue;
      const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      if (n.y >= 0.55) return hit; // верх/скат — то, куда целимся
      // Крутая грань: СТЕНА останавливает луч (ДИРЕКТИВА ЮЗЕРА: стены не
      // прозрачны для указателя — «hover ровно там, где был бы без стены»),
      // юбка холма/плиты — ПРОЗРАЧНА (прежняя семантика: луч достреливает
      // до видимого верха за юбкой — на ней держится round-trip кликов по
      // углам карты, тест «поворот N°»). Стена vs юбка — по тайлу клетки
      // грани (точка на границе → сдвиг ВНУТРЬ по −нормали на 1 см).
      const cell = this.worldToCell(
        hit.point.x - n.x * 0.01,
        hit.point.z - n.z * 0.01,
      );
      const tile = this._tileAtCell(cell.x, cell.y);
      // HOVER-005: любая сплошная клетка (и невысокая разрушаемая стена).
      if (slabStopsPointer(tile)) {
        hit.point.addScaledVector(n, -0.01); // внутрь стены → её клетка
        return hit;
      }
      // несолидная юбка — пропустить (прозрачная для указателя, как было)
    }
    return null;
  },

  hitGround(sx, sy) {
    this.syncCamera();
    this._setRay(sx, sy);
    // Рельеф: клик/наведение по фактической поверхности (иначе луч уходит
    // «за» холм и клетка resolve'ится позади видимой точки).
    const th = this._terrainSlabHit();
    if (th) return th.point.clone();
    const hit = this.raycaster.ray.intersectPlane(this._ground, this._hit);
    return hit ? hit.clone() : null;
  },

  // Дробная точка поля под курсором: луч → плоскость земли, обратное
  // преобразование cellPos (x = wx/TILE + (w-1)/2). Уровень 2: клик и
  // курсор посадки работают с точкой, а не с целой клеткой.
  pickPoint(sx, sy) {
    const hit = this.hitGround(sx, sy);
    if (!hit) return null;
    const w = this.world?.w || 1;
    const h = this.world?.h || 1;
    return { fx: hit.x / TILE + (w - 1) / 2, fy: hit.z / TILE + (h - 1) / 2, fz: hit.y };
  },

  pick(sx, sy) {
    if (!this.world) return null;
    this.syncCamera();
    this.board.updateMatrixWorld(true);
    this._setRay(sx, sy);
    // В тактике приоритет у плоскости земли — иначе боковины/верхи высоких стен
    // ломают углы карты. На рельефе наоборот: сначала фактическая поверхность.
    if (this.mode === 'tactical') {
      const th = this._terrainSlabHit();
      if (th) return this.worldToCell(th.point.x, th.point.z);
      const groundHit = this.raycaster.ray.intersectPlane(this._ground, this._hit);
      if (groundHit) return this.worldToCell(groundHit.x, groundHit.z);
    }
    const solids = [...this._slabs, ...this._actors.values()];
    const hits = this.raycaster.intersectObjects(solids, true);
    for (const hit of hits) {
      // Боковины высоких стен (2.8 м) иначе дают неверную клетку на углах карты.
      if (hit.face?.normal) {
        const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
        if (n.y < 0.55) continue;
      }
      let o = hit.object;
      while (o && !o.userData.cell && !o.userData.slab && o.parent) o = o.parent;
      if (o?.userData.cell) return { ...o.userData.cell };
      if (o?.userData.slab) return this.worldToCell(hit.point.x, hit.point.z);
    }
    const ground = this.raycaster.ray.intersectPlane(this._ground, this._hit);
    if (!ground) return null;
    return this.worldToCell(ground.x, ground.z);
  },

  _pickHoverRoot(hit) {
    let o = hit.object;
    while (o) {
      if (o.userData?.key && this._actors?.has(o.userData.key)) return { kind: 'actor', root: o };
      if (o.userData?.cellX != null && o.userData?.cellY != null) return { kind: 'prop', root: o };
      if (o.userData?.slab) return { kind: 'slab', root: o };
      o = o.parent;
    }
    return null;
  },

  /**
   * Hover/указатель: луч в актёров, объекты, плиты/стены; затем пол.
   * Работает в тактике, 3-м и 1-м лице.
   */
  pickHover(sx, sy) {
    if (!this.world) return null;
    this.syncCamera();
    this.camera.updateMatrixWorld(true);
    this.board.updateMatrixWorld(true);
    this._objects?.updateMatrixWorld?.(true);
    this._setRay(sx, sy);
    const pickables = [...this._actors.values(), ...this._objMeshes.values(), ...this._slabs];
    const w = this.world.w;
    const h = this.world.h;
    if (pickables.length) {
      const hits = this.raycaster.intersectObjects(pickables, true);
      for (const hit of hits) {
        const { n, ny, horiz } = this._transformNormal(hit);
        const root = this._pickHoverRoot(hit);
        if (!root) continue;
        const { fx, fy } = boardPointFromWorld(hit.point.x, hit.point.z, w, h);
        if (root.kind === 'actor') {
          const c = root.root.userData.cell;
          if (!c) continue;
          const actor = root.root.userData.actorRef;
          if (actor?.isPlayer && this.mode === 'first') continue;
          return { x: c.x, y: c.y, fx, fy, fz: hit.point.y, kind: 'actor', pickDirect: true };
        }
        if (root.kind === 'prop') {
          if (!acceptsPropHoverFace(ny, horiz)) continue;
          // HOVER-005: меш непрозрачен; фасад статичной постройки (невысокая
          // стена) — «стена» с нормалью (клик → подножие), иначе проп.
          const px = root.root.userData.cellX, py = root.root.userData.cellY;
          const meta = propHitMeta(this._tileAtCell(px, py), ny, horiz);
          return {
            x: px,
            y: py,
            fx,
            fy,
            fz: hit.point.y,
            ...(meta.kind === 'wall' ? { nx: n.x, nz: n.z } : {}),
            kind: meta.kind,
            oid: root.root.userData.oid ?? null,
            pickDirect: meta.pickDirect,
          };
        }
        const fc = faceCells({
          px: hit.point.x, pz: hit.point.z, ny,
          nx: n.x, nz: n.z,
          toCell: (x, z) => this.worldToCell(x, z),
        });
        // Тело грани: стена/плита — детерминированно, без шума границы клеток
        // (точка фасада лежит ровно на границе, round по ней флуктуировал).
        const cell = fc.back;
        const tile = this._tileAtCell(cell.x, cell.y);
        if (!acceptsSlabHoverFace(ny, horiz, tile)) continue;
        const meta = slabPickMeta(tile, ny, horiz);
        return {
          x: cell.x,
          y: cell.y,
          fx,
          fy,
          fz: hit.point.y,
          nx: n.x,
          nz: n.z,
          kind: meta.kind,
          pickDirect: meta.pickDirect,
        };
      }
    }
    const ground = this.raycaster.ray.intersectPlane(this._ground, this._hit);
    if (!ground) return null;
    const cell = this.worldToCell(ground.x, ground.z);
    const { fx, fy } = boardPointFromWorld(ground.x, ground.z, w, h);
    return { x: cell.x, y: cell.y, fx, fy, fz: ground.y, kind: 'ground', pickDirect: false };
  },

  /**
   * ЕДИНЫЙ ОБТЕКАЮЩИЙ МАРКЕР: кольцо+диск на станциях, проецируемых на
   * фактические поверхности (любая ориентация). Полоса кольца — НЕ геометрия,
   * а SDF-аннулус во фрагментном шейдере по радиусному атрибуту (решение №3
   * из обсуждения #223: растяжение «холста» на кривизне не растягивает сам
   * круг; ширина полосы постоянна в радиусном пространстве). Деферред-декаль
   * через depth-буфер — задокументированный вариант «на потом» (docs/ideas.md).
   * Честная окклюзия: depthTest true + polygonOffset — маркер прячется за
   * персонажем/стеной (отзыв юзера), не цфайтя с поверхностью;
   * цвет через uniform — unlit, стабилен на земле/стенах/объектах (#211).
   */
  _makeTerrainHover() {
    const group = new THREE.Group();
    const shader = { vertex: HOVER_TERRAIN_VERT, fragment: HOVER_TERRAIN_FRAG };
    const mkMat = (u) => new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffffff) }, uOpacity: { value: u.opacity },
        uInner: { value: tuneValue('visual.hover.inner') }, uOuter: { value: tuneValue('visual.hover.outer') },
        uAA: { value: tuneValue('visual.hover.aa') }, uMode: { value: u.mode },
        uFade0: { value: tuneValue('visual.hover.fillFade0') }, uFade1: { value: tuneValue('visual.hover.fillFade1') },
      },
      vertexShader: shader.vertex,
      fragmentShader: shader.fragment,
      // ЧЕСТНАЯ ОККЛЮЗИЯ: depthTest true прячет маркер за персонажем/стеной;
      // polygonOffset держит его вплотную к поверхности без цфайта.
      transparent: true, depthWrite: false, depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: OVERLAY_POLYGON_OFFSET.factor,
      polygonOffsetUnits: OVERLAY_POLYGON_OFFSET.units,
      side: THREE.DoubleSide,
    });
    this._hoverTerrainRingMat = mkMat({ opacity: tuneValue('visual.hover.ringOpacity'), mode: 0 });
    this._hoverTerrainDiscMat = mkMat({ opacity: tuneValue('visual.hover.discOpacity'), mode: 1 });
    this._hoverTerrainRing = new THREE.Mesh(new THREE.BufferGeometry(), this._hoverTerrainRingMat);
    this._hoverTerrainDisc = new THREE.Mesh(new THREE.BufferGeometry(), this._hoverTerrainDiscMat);
    for (const m of [this._hoverTerrainRing, this._hoverTerrainDisc]) {
      m.renderOrder = OVERLAY_ORDER.hoverMarker; // выше оверлеев зоны (см. hoverDisc.renderOrder)
      m.raycast = () => {};
    }
    group.add(this._hoverTerrainRing, this._hoverTerrainDisc);
    group.visible = false;
    return group;
  },

  /**
   * Кэш целей ховер-рейкастов (#237, п.1): список и Sets собираются ОДИН раз
   * на версию статики, а не на каждый луч/кадр. includeDecor — пик-путь
   * (декор стен в списке; у него raycast отключён — поведение 1:1 со старым).
   */
  _hoverTargets(includeDecor = false) {
    // ver числами (без шаблонных строк в горячем пути), decор флагом.
    const v = (this._slabsVer || 0) * 4 + (this._objsVer || 0) * 2 + (this._decorVer || 0) + (includeDecor ? 0.5 : 0);
    if (this._hoverTargetsCache && this._hoverTargetsCache.ver === v) return this._hoverTargetsCache;
    const objs = this._objMeshes ? [...this._objMeshes.values()] : [];
    const list = [
      ...(this._slabs || []),
      ...objs,
      ...(includeDecor && this._wallDecor ? this._wallDecor.children : []),
    ];
    const cache = {
      ver: v, list,
      slabSet: new Set(this._slabs || []),
      objSet: new Set(objs),
      // Живые цели (объекты + декор): в BVH-дин (пересборка по позициям).
      dyn: includeDecor ? [...objs, ...(this._wallDecor ? this._wallDecor.children : [])] : objs,
    };
    this._hoverTargetsCache = cache;
    return cache;
  },

  /**
   * Позиционный хеш живых целей: телекинез/пуш двигают меши БЕЗ bump
   * версий — BVH-dyn перестраивается по факту сдвига. Столько мешей
   * суммируются в одно число (дрейф позиции → другое число).
   */
  _dynPosHash(dyn) {
    let h = 0;
    for (const m of dyn) h += m.position.x * 7 + m.position.y * 11 + m.position.z * 13;
    return h;
  },

  /**
   * BVH статичных slab'ов (#237, п.2):merged geometry рельефа/стен — сотни
   * квадов; 700+ лучей ребилда без BVH проходили их весь. Строится один раз
   * на версию _slabs; движение объектов/декора его не инвалидирует.
   */
  _hoverBvhGet() {
    const ver = this._slabsVer || 0;
    if (this._hoverBvhCache && this._hoverBvhCache.ver === ver) return this._hoverBvhCache.bvh;
    this._hoverBvhCache = { ver, bvh: buildRayBvh(this._slabs || []) };
    return this._hoverBvhCache.bvh;
  },

  /** BVH живых целей: пересборка при смене версии ИЛИ позиций мешей
   * (телекинез/пуш двигают без bump). 1–15 мешей — build микросекунды. */
  _hoverDynBvhGet(dyn) {
    const ver = (this._objsVer || 0) * 2 + (this._decorVer || 0);
    const ph = this._dynPosHash(dyn);
    if (this._hoverDynBvhCache && this._hoverDynBvhCache.ver === ver && this._hoverDynBvhCache.ph === ph) {
      return this._hoverDynBvhCache.bvh;
    }
    this._hoverDynBvhCache = { ver, ph, bvh: buildRayBvh(dyn) };
    return this._hoverDynBvhCache.bvh;
  },

  /**
   * Ближайшее попадание луча: ДВА BVH (статика slab'ов + живые цели) —
   * перф-аудит #237: Raycaster в перф-пути применяет matrixWorld к вершинам
   * треугольников на КАЖДЫЙ луч; BVH делает это один раз на build.
   * Возвращает hit { point, normal (world), object, distance } | null.
   */
  _hoverNearest(origin, dir, maxFar, includeDecor = false) {
    let best = null;
    const staticHit = this._hoverBvhGet().intersect(origin, dir, maxFar);
    if (staticHit) best = staticHit;
    const dyn = this._hoverTargets(includeDecor).dyn;
    if (dyn.length) {
      const dynHit = this._hoverDynBvhGet(dyn).intersect(origin, dir, maxFar);
      if (dynHit && (!best || dynHit.distance < best.distance)) best = dynHit;
    }
    return best;
  },

  /** Луч-проба по мешам рельефа/объектов: {point, normal} первого попадания или null. */
  _hoverSurfRay(origin, dir, maxFar) {
    const hit = this._hoverNearest(origin, dir, maxFar, false);
    if (!hit) return null;
    return { point: hit.point, normal: hit.normal };
  },

  /**
   * ЕДИНОЕ ОБТЕКАЮЩЕЕ КОЛЬЦО (#224: 2D-холст + луч «вперёд» + цвет по клетке).
   *
   * 2D-ХОЛСТ (индустриальное дочливание решения №3 — writeDecalGrid):
   * вместо ленты±веера — РАДИАЛЬНАЯ СЕТКА из колец [0.21, 0.35, 0.39, 0.43,
   * 0.57] × 72 направления; каждая вершина решается на поверхности под
   * своей направляющей. Ошибка одной вершины размазывается на крошечный
   * квад, а не на всю дугу; SDF-полоса (0.35..0.43) рисуется шейдером по
   * радиусному атрибуту — широкие кольца холста прозрачны вне полосы и
   * принимают локальные вмятины на себя. Кольцо 0.39 = СТАНЦИИ (источник
   * правды для тестов/отладки, _hoverRingInfo.stations).
   *
   * ЛУЧ «ВПЕРЁД» (скрины 2/5 #224): кольцо на полу перед стеной/ящиком не
   * имело щупальца, смотрящего на вертикаль впереди, — станции прижимались
   * к линии основания («спрямление»). Теперь горизонтальный центр первым
   * делом пускает наклонный луч вперёд: упёрся в крутую грань в пределах
   * радиуса — фолд станции на фасад вокруг линии основания (резкий поворот
   * за 2-3 станции, как на боковом ребре ящика).
   *
   * АНТИ-ШУМ/АНТИ-«УСЫ» (#224): диагональный луч ограничен 0.6 (локальные
   * рёбра); ветка «вниз» разрешает ТОЛЬКО спуск (прыжок станции на крышку
   * через луч вниз был источником белых клякс на скринах 1/3).
   */
  _updateHoverRing(hit) {
    const seg = 72;
    const rIn = tuneValue('visual.hover.inner'), rOut = tuneValue('visual.hover.outer');
    const rMid = (rIn + rOut) / 2;
    const canvasRings = [0.21, rIn, 0.39, rOut, 0.57];
    const lift = OVERLAY_LIFT.hoverNormal, epsN = 0.08, epsUp = 0.12;
    const foldH = tuneValue('visual.hover.foldHeight'), foldCos = tuneValue('visual.hover.foldCos');
    const maxDist = tuneValue('visual.hover.maxDistFactor') * rMid; // анти-«хвост капли»
    const diagFar = 0.9; // локальные рёбра (боковое огибание ~0.7); «усы» давит снап-проверка фолда (#224)
    // Живые значения из панели тюнинга: шейдерные uniform-ы + прозрачность.
    const syncMat = (m, opacity) => {
      if (!m) return;
      const u = m.uniforms;
      u.uInner.value = rIn; u.uOuter.value = rOut;
      u.uAA.value = tuneValue('visual.hover.aa');
      u.uFade0.value = tuneValue('visual.hover.fillFade0');
      u.uFade1.value = tuneValue('visual.hover.fillFade1');
      u.uOpacity.value = opacity;
    };
    if (this._hoverTerrainRingMat || this._hoverTerrainDiscMat) {
      syncMat(this._hoverTerrainRingMat, tuneValue('visual.hover.ringOpacity'));
      syncMat(this._hoverTerrainDiscMat, tuneValue('visual.hover.discOpacity'));
    }
    const N = hit.normal.clone().normalize();
    const C = hit.point.clone();
    const key = `${C.x.toFixed(2)}|${C.y.toFixed(2)}|${C.z.toFixed(2)}`
      + `|${N.x.toFixed(2)}|${N.y.toFixed(2)}|${N.z.toFixed(2)}`
      + `|${rIn.toFixed(3)}|${rOut.toFixed(3)}|${foldH.toFixed(3)}|${foldCos.toFixed(3)}|${maxDist.toFixed(3)}|${lift.toFixed(3)}`;
    if (key === this._hoverRingKey) return;
    this._hoverRingKey = key;
    const up = new THREE.Vector3(0, 1, 0);
    // НЕПРЕРЫВНЫЙ БАЗИС (#222): t1 переносится с прошлого кадра — морф
    // вершина-в-вершину при смене ориентации грани.
    const t1 = this._hoverRingT1 ? this._hoverRingT1.clone() : new THREE.Vector3().crossVectors(up, N);
    t1.addScaledVector(N, -t1.dot(N));
    if (t1.lengthSq() < 1e-4) t1.crossVectors(up, N);
    if (t1.lengthSq() < 1e-4) t1.set(1, 0, 0);
    t1.normalize();
    this._hoverRingT1 = t1.clone();
    const t2 = new THREE.Vector3().crossVectors(N, t1).normalize();
    const horiz = N.y >= 0.55;
    const F = C.clone().addScaledVector(N, lift); // фокус конической пробы
    // Фолд: параметры линии ребра (пересечение плоскостей P1(N,C) и P2(n2,q2))
    // — считаются один раз на направление, применяются к ЛЮБОМУ радиусу.
    const foldParams = (n2, q2) => {
      const ax = new THREE.Vector3().crossVectors(N, n2);
      if (ax.lengthSq() < 1e-6 || Math.abs(N.dot(n2)) > 0.999) return null;
      ax.normalize();
      const v = new THREE.Vector3().crossVectors(ax, N).normalize();
      if (Math.abs(v.dot(n2)) < 1e-6) return null;
      const E = C.clone().addScaledVector(v, q2.point.clone().sub(C).dot(n2) / v.dot(n2));
      const th = Math.acos(Math.min(1, Math.max(-1, N.dot(n2))));
      return { E, ax, th, n2: n2.clone() };
    };
    const applyFold = (B, fp) => {
      const q = new THREE.Quaternion().setFromAxisAngle(fp.ax, fp.th);
      return B.clone().sub(fp.E).applyQuaternion(q).add(fp.E);
    };
    // Решатель направляющей: поверхность под точкой B (радиус rho от центра).
    // Возвращает {p, n, folded, fp} — fp (параметры фолда) переиспользуются
    // холстом этого направления без новых лучей.
    const solve = (B, rho, withForward) => {
      const rhat = B.clone().sub(C).normalize();
      // 1) ЛУЧ ВПЕРЁД (горизонтальный центр): крутая грань впереди → фолд на
      //    фасад вокруг линии основания (#224). Окно proj ≤ rho+0.20
      //    (п.4.1): покрывает центр на 0.39..0.59 от грани — когда внешние
      //    кольца холста (0.57) ещё пересекают линию основания, а станция
      //    ещё ДО неё. Точки до линии уводит под пол, но back-снап сажает
      //    их на низ фасада; если снап не попал и rotated под полом —
      //    обычный путь (проба/спуск). Холст обходится без луча «вперёд» —
      //    кромки проходят через наследование fp (экономия ~300 лучей/кадр).
      if (horiz && withForward) {
        const f = this._hoverSurfRay(
          B.clone().addScaledVector(up, 0.02),
          rhat.clone().addScaledVector(up, 0.45).normalize(), 0.5);
        if (f && Math.abs(f.normal.y) < 0.55) {
          const proj = f.point.clone().sub(C).dot(rhat);
          if (proj <= rho + 0.20) {
            const fp = foldParams(f.normal, f);
            if (fp) {
              const rotated = applyFold(B, fp).addScaledVector(fp.n2, lift);
              // Снап: позиция обязана лежать на фасаде; за его границей
              // (угол объекта) — проба вниз (спуск разрешён).
              const back = this._hoverSurfRay(rotated.clone().addScaledVector(fp.n2, 0.06), fp.n2.clone().negate(), 0.15);
              if (back) return { p: back.point.clone().addScaledVector(fp.n2, lift), n: fp.n2.clone(), folded: true, fp };
              if (rotated.y >= C.y - 0.02) return { p: rotated, n: fp.n2.clone(), folded: true, fp };
              // Точка ДО линии основания (окно предвосхищения): складка —
              // посадка на саму линию E (низ фасада). Back-луч под основанием
              // объекта не ловится (грань начинается от пола), rotated ушёл
              // под пол — прижимаем к стыку.
              return { p: fp.E.clone().addScaledVector(fp.n2, lift), n: fp.n2.clone(), folded: true, fp };
            }
          }
        }
      }
      // 2) проба поверхности под направляющей: горизонтальный центр —
      //    вертикально со старта на 0.5 выше (урок «пузыря»); крутой —
      //    вдоль −N, при промахе конически к фокусу (бочки).
      const origin = horiz ? B.clone().addScaledVector(up, 1.2) : B.clone().addScaledVector(N, epsN);
      const dir1 = horiz ? up.clone().negate() : N.clone().negate();
      let p = this._hoverSurfRay(origin, dir1, horiz ? 2.0 : 1.0);
      if (!p && !horiz) {
        p = this._hoverSurfRay(B.clone().addScaledVector(N, epsN), F.clone().sub(B).normalize(), 0.5);
      }
      const edgeHit = !!p && ((horiz && Math.abs(p.point.y - C.y) > foldH)
        || (!horiz && p.normal.dot(N) < foldCos));
      if (p && !edgeHit) {
        return { p: p.point.clone().addScaledVector(p.normal, lift), n: p.normal.clone(), folded: false, fp: null };
      }
      // 3) ребро/промах: диагональный луч → фолд на соседнюю поверхность.
      //    Запускается и при ЧИСТОМ промахе пробы (станция за боковым ребром
      //    ящика: проба летит мимо всего, диагональ находит боковую грань —
      //    #224, регресс «спрямления» на скринах 2/5).
      if (!p || edgeHit) {
        const diag = rhat.clone().negate().multiplyScalar(2).addScaledVector(N, -1).normalize();
        const adj = this._hoverSurfRay(B.clone().addScaledVector(N, epsN), diag, diagFar);
        const fp = adj ? foldParams(adj.normal, adj) : null;
        if (fp) {
          const rotated = applyFold(B, fp).addScaledVector(fp.n2, lift);
          const back = this._hoverSurfRay(rotated.clone().addScaledVector(fp.n2, 0.06), fp.n2.clone().negate(), 0.15);
          if (back) return { p: back.point.clone().addScaledVector(fp.n2, lift), n: fp.n2.clone(), folded: true, fp };
          return { p: rotated, n: fp.n2.clone(), folded: true, fp };
        }
        if (p) {
          const fp2 = foldParams(p.normal, p); // перепад без наклонной грани
          if (fp2) {
            return { p: applyFold(B, fp2).addScaledVector(fp2.n2, lift), n: fp2.n2.clone(), folded: true, fp: fp2 };
          }
        }
      }
      // 4) перелив вниз — ТОЛЬКО СПУСК (#224): прыжок станции на крышку
      //    через луч вниз давал белые кляксы на фасках (скрины 1/3).
      const dn = this._hoverSurfRay(B.clone().addScaledVector(up, epsUp), up.clone().negate(), 1.2);
      if (dn && dn.point.y <= Math.max(C.y, B.y) + 0.1) {
        return { p: dn.point.clone().addScaledVector(dn.normal, lift), n: dn.normal.clone(), folded: false, fp: null };
      }
      // 5) коллапс в касательную плоскость (открытые края, плоскость за картой).
      return { p: B.clone().addScaledVector(N, lift), n: N.clone(), folded: false, fp: null };
    };
    // Станции (кольцо 0.39): полный решатель + подъём в вогнутом углу +
    // кламп. Дельта сглаживания потом переносится на холст направления.
    const stations = [];
    const rawByDir = []; // исход решения станции (для переиспользования фолда холстом)
    const deltas = [];
    const clamps = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const B = C.clone()
        .addScaledVector(t1, Math.cos(a) * rMid)
        .addScaledVector(t2, Math.sin(a) * rMid);
      const raw = solve(B, rMid, true);
      let pos = raw.p, n = raw.n, fold = raw.folded;
      // 6) погружение (вогнутый угол: пол у стены) — подъём по стенке
      //    горизонтальным лучом от центра; станция закрепляется (фолд).
      const above = this._hoverSurfRay(pos.clone().addScaledVector(up, 4), up.clone().negate(), 6);
      if (above && above.point.y > pos.y + 0.15) {
        const dir = B.clone().sub(C);
        dir.y = 0;
        if (dir.lengthSq() > 1e-6) {
          dir.normalize();
          const climb = this._hoverSurfRay(
            C.clone().addScaledVector(up, 0.06).addScaledVector(N, lift), dir, rMid + 0.35);
          if (climb && Math.abs(climb.normal.y) < 0.55) {
            pos = climb.point.clone().addScaledVector(climb.normal, lift);
            n = climb.normal.clone();
            fold = true;
            // fp для холста: фолд вокруг линии основания найденной грани —
            // ринг-кольца этого направления загибаются без новых лучей.
            raw.fp = foldParams(climb.normal, climb);
          }
        }
      }
      // 7) кламп: станция не дальше maxDist от центра.
      let clampScale = 1;
      const dC = pos.distanceTo(C);
      if (dC > maxDist) {
        clampScale = maxDist / dC;
        pos = C.clone().addScaledVector(pos.clone().sub(C), clampScale);
      }
      stations.push({ p: pos, n, fold });
      deltas.push(pos.clone().sub(raw.p));
      clamps.push(clampScale);
      rawByDir.push(raw);
    }
    // 8) сглаживание: позиции — 1 лап (λ=0.35), фолды закреплены; нормали —
    //    3 лапа (стабильная ширина полосы).
    {
      const src = stations.map((st) => st.p.clone());
      for (let i = 0; i < seg; i++) {
        if (stations[i].fold) continue;
        const A = src[(i + seg - 1) % seg], Bs = src[(i + 1) % seg];
        const mid = A.clone().add(Bs).multiplyScalar(0.5);
        stations[i].p.lerpVectors(src[i], mid, 0.35);
      }
    }
    for (let lap = 0; lap < 3; lap++) {
      const src = stations.map((st) => st.n.clone());
      for (let i = 0; i < seg; i++) {
        const A = src[(i + seg - 1) % seg], Bs = src[(i + 1) % seg];
        stations[i].n.lerpVectors(src[i], A.clone().add(Bs).multiplyScalar(0.5), 0.35).normalize();
      }
    }
    // 2D-ХОЛСТ: вершина(ρ,θ) = решатель на радиусе ρ этого направления,
    // + дельта сглаживания станции (морф вершина-в-вершину по кольцу),
    // × кламп направления. Фолд-направления переиспользуют параметры фолда
    // станции (0 лучей) для станций ЗА линией ребра (ρ ≥ edgeDist).
    const cols = []; // cols[k][i] = {p, n} кольца canvasRings[k], направления i
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const dir = t1.clone().multiplyScalar(Math.cos(a)).addScaledVector(t2, Math.sin(a));
      const raw = rawByDir[i];
      // наследование fp: своя станция не сложилась, но соседняя сложилась
      // вокруг той же линии ребра (фасад длинный вдоль тангенса) → ринг-кольца
      // за ребром загибаются без лучей (#224, анти-клякса у кромок).
      let colFp = raw.fp;
      if (!colFp) {
        for (const nb of [rawByDir[(i + 1) % seg], rawByDir[(i - 1 + seg) % seg]]) {
          if (nb.fp && nb.fp.E.clone().sub(C).dot(dir) > 0.02) { colFp = nb.fp; break; }
        }
      }
      const col = canvasRings.map((rho) => {
        const B = C.clone().addScaledVector(dir, rho);
        if (colFp) {
          const edgeDist = colFp.E.clone().sub(C).dot(dir);
          if (rho >= edgeDist - 0.02) {
            // фолд без новых лучей: поворот направляющей вокруг линии ребра.
            // Back-снап (#224 п.4.1): фолд строится по касательной плоскости
            // грани — на изогнутых телах (бочка) он висит НАД поверхностью;
            // проба вдоль −n2 сажает вершину на реальную поверхность («юбка»).
            const rotated = applyFold(B, colFp);
            const back = this._hoverSurfRay(rotated.clone().addScaledVector(colFp.n2, 0.06), colFp.n2.clone().negate(), 0.15);
            // Near-base: back-луч под основанием тела не ловится, rotated под
            // полом. Кандидат: СВОЙ fp (та же направляющая) — складка на
            // линию E (низ фасада); НАСЛЕДОВАННЫЙ (чужая направляющая, у
            // изогнутых тел его E в стороне) — прижим к СВОЕЙ линии
            // основания. Кандидат валидируется лучом вдоль −n2: попали в
            // поверхность — вершина на ней; промах (позиция над открытым
            // полом / в стороне от тела) — ЧИСТО ПЛОСКАЯ вершина с нормалью
            // пола (анти-артефакт «стенной нормали над полом», #224 п.4.1).
            // Дельта станции — поправка КЛЕТКИ (climb у вогнутых углов,
            // сглаживание): на сложенные вершины переносится ТОЛЬКО там, где
            // позиция не валидирована лучом, и только вертикальная компонента
            // (горизонтальная часть delta = уход с поверхности → «парус»
            // у изогнутых тел, #224 п.4.1).
            let pos, nrm2, validated;
            if (back && back.point.y >= C.y - 0.02) {
              pos = back.point; nrm2 = colFp.n2; validated = true;
            } else if (rotated.y >= C.y - 0.02) {
              pos = rotated; nrm2 = colFp.n2; validated = false;
            } else {
              const cand = (colFp === raw.fp) ? colFp.E
                : C.clone().addScaledVector(dir, Math.max(0.05, edgeDist - 0.03));
              const chk = this._hoverSurfRay(cand.clone().addScaledVector(colFp.n2, 0.06), colFp.n2.clone().negate(), 0.15);
              if (chk && chk.point.y >= C.y - 0.02) { pos = chk.point; nrm2 = colFp.n2; validated = true; }
              else { pos = cand; nrm2 = N; validated = false; }
            }
            const pos2 = pos.clone().addScaledVector(nrm2, lift);
            if (!validated) pos2.addScaledVector(N, deltas[i].dot(N));
            let pos3 = pos2;
            if (clamps[i] !== 1) pos3 = C.clone().addScaledVector(pos2.clone().sub(C), clamps[i]);
            return { p: pos3, n: nrm2.clone() };
          }
        }
        // тот же решатель, но без луча «вперёд»: кромки холста загибаются
        // через общую ветку «ребро» — полоса 0.35..0.43 корректно ложится
        // на фасады у линии основания (#224).
        const r = solve(B, rho, false);
        let pos = r.p.add(deltas[i]);
        if (clamps[i] !== 1) pos = C.clone().addScaledVector(pos.clone().sub(C), clamps[i]);
        return { p: pos, n: r.n };
      });
      cols.push(col);
    }
    // Замыкание шва: колонка seg = копия колонки 0 (все кольца).
    cols.push(cols[0].map((v) => ({ p: v.p.clone(), n: v.n.clone() })));
    stations.push({ p: stations[0].p.clone(), n: stations[0].n.clone(), fold: stations[0].fold });
    // Геометрия-холст: 5 колец × 73 колонки; квад между СОСЕДНИМИ кольцами
    // (широкий холст — шейдер сам гасит всё вне полосы 0.35..0.43).
    const M = seg + 1;
    const K = canvasRings.length;
    const pos = [], nrm = [], rad = [], idx = [];
    for (let k = 0; k < K; k++) {
      for (let i = 0; i < M; i++) {
        const v = cols[i][k];
        pos.push(v.p.x, v.p.y, v.p.z);
        nrm.push(v.n.x, v.n.y, v.n.z);
        rad.push(canvasRings[k]);
      }
    }
    for (let k = 0; k + 1 < K; k++) {
      for (let i = 0; i + 1 < M; i++) {
        const a = k * M + i, b = a + 1, c = (k + 1) * M + i, d = c + 1;
        idx.push(a, c, d, a, d, b);
      }
    }
    this._setHoverGeometry(this._hoverTerrainRing, pos, nrm, idx, rad);
    // Диск-заливка: веер центр → станции (кольцо 0.39); клин срезается на
    // крутых фолдах (dot < 0.4); радиусный атрибут ведёт затухание кромки.
    const dpos = [C.x + N.x * lift, C.y + N.y * lift, C.z + N.z * lift];
    const dnrm = [N.x, N.y, N.z];
    const drad = [0];
    const didx = [];
    const dst = [];
    for (let i = 0; i < M; i++) {
      const st = stations[i];
      dst.push({ n: st.n, d: st.p.distanceTo(C) });
      dpos.push(st.p.x, st.p.y, st.p.z);
      dnrm.push(st.n.x, st.n.y, st.n.z);
      drad.push(rMid);
    }
    for (let i = 1; i < M; i++) {
      const A = dst[i - 1], Bs = dst[i];
      if (A.n.dot(N) < 0.4 || Bs.n.dot(N) < 0.4) continue;
      if (A.d > maxDist || Bs.d > maxDist) continue;
      didx.push(0, i, i + 1);
    }
    this._setHoverGeometry(this._hoverTerrainDisc, dpos, dnrm, didx, drad);
    // Перепад грани под вертикальным центром — для живого отчёта (#215).
    let yMin = null, yMax = null;
    if (this.world && Math.abs(N.y) < 0.55) {
      const smp = this._makeGroundSampler(null, { full: true });
      const bw = this.world?.w || 1, bh = this.world?.h || 1;
      const toF = (wx, wz) => [wx / TILE + (bw - 1) / 2, wz / TILE + (bh - 1) / 2];
      const hl = Math.hypot(N.x, N.z);
      if (hl > 1e-4) {
        const [lx, lz] = toF(C.x + (N.x / hl) * 0.15, C.z + (N.z / hl) * 0.15);
        const [hx, hz] = toF(C.x - (N.x / hl) * 0.15, C.z - (N.z / hl) * 0.15);
        yMin = smp(lx, lz);
        yMax = smp(hx, hz);
        if (yMin > yMax) [yMin, yMax] = [yMax, yMin];
      }
    }
    this._hoverRingInfo = {
      center: [C.x, C.y, C.z], n: N, t1, t2, yMin, yMax,
      // Станции (позиция на поверхности + нормаль + фолд) — источник правды
      // для тестов и живой отладки: холст прозрачен вне SDF-полосы.
      stations: stations.map((st) => ({ p: [st.p.x, st.p.y, st.p.z], n: [st.n.x, st.n.y, st.n.z], fold: st.fold })),
    };
  },

  _setHoverGeometry(mesh, pos, nrm, idx, radius) {
    // NaN в позиции ломает boundingSphere и WebGL-поток: без guard'а такое
    // «иногда падает» (мышь ушла за сетку). Неконечные вершины отбрасываем.
    if (!pos.length || pos.some((v) => !Number.isFinite(v)) || nrm.some((v) => !Number.isFinite(v))) return;
    mesh.geometry?.dispose?.();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    if (radius && radius.length === pos.length / 3) {
      // Радиусный атрибут: форму полосы рисует фрагментный шейдер (SDF),
      // геометрия — только «холст» (решение №3, #223).
      geo.setAttribute('aRadius', new THREE.Float32BufferAttribute(radius, 1));
    }
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    mesh.geometry = geo;
    mesh.frustumCulled = false; // маркер виден целиком всегда (директива юзера)
  },

  /**
   * ЕДИНЫЙ ЛУЧ УКАЗАТЕЛЯ (переписано с нуля, #220): ближайшая поверхность
   * под курсором среди плит, объектов (рекурсивно — кусты-группы тоже
   * цели) и декора стен; промах → плоскость земли (плато за краем карты,
   * небо). Любая ориентация грани годна: горизонтальная → драп-кружок,
   * вертикальная → кружок в плоскости грани. Стены/декор НЕ прозрачны
   * (#218/#219), актёров в целях нет (кольцо на них скрывается).
   */
  /**
   * Пик-луч от камеры (#237, п.3): С DIRTY-КЭШОМ. Пик гонялся каждый кадр
   * даже в покое (указатель и камера неподвижны); теперь считается только
   * после инвализации — движение указателя (_setRay), камеры (syncCamera:
   * pos/quaternion/fov), смены статики/объектов/декора или мира. В покое
   * кадр стоит ноль. Кэш-объект read-only по контракту (мутаций нет).
   */
  _hoverRayHit() {
    if (!this._pickDirty && this._pickCache) return this._pickCache;
    const targets = this._hoverTargets(true);
    this.raycaster.setFromCamera(this._ndc, this.camera);
    let result = null;
    const hit = this._hoverNearest(this.raycaster.ray.origin, this.raycaster.ray.direction, this.raycaster.far, true);
    if (hit) {
      // Класс цели: плита рельефа или ОБЪЕКТ (луч бьёт и в детей групп).
      // Нужно драпу: с земли крышка объекта — не поверхность (грань вертикальна).
      let root = hit.object, kind = null;
      while (root) {
        if (targets.slabSet.has(root)) { kind = 'slab'; break; }
        if (targets.objSet.has(root)) { kind = 'obj'; break; }
        root = root.parent;
      }
      result = { point: hit.point, normal: hit.normal, mesh: root, kind };
    } else {
      const p = this.raycaster.ray.intersectPlane(this._ground, this._hit);
      result = p ? { point: p.clone(), normal: new THREE.Vector3(0, 1, 0), plane: true } : null;
    }
    this._pickCache = result;
    this._pickDirty = false;
    return result;
  },

  /**
   * Текстовый спрайт без горизонтальной обрезки: холст по ширине текста
   * (js/labelLayout.js), длинные строки переносятся по « · », « → », «, ».
   * Раньше холст был фиксированные 256 px — длинные подписи резались.
   * Плотность пикселей (px на метр по X/Y) — как была: короткие подписи
   * выглядят прежне. Нижняя строка — в точке спрайта, лишние растут вверх.
   */
  _textSprite(text, color, { maxW = Infinity, unitX = 256 / 0.9, unitY = 84 / 0.45 } = {}) {
    const FONT = 'bold 36px sans-serif';
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.font = FONT;
    const L = layoutLabel(text, (s) => ctx.measureText(s).width, { maxW, pad: 12, lineH: 44, padY: 20 });
    canvas.width = Math.min(4096, Math.max(2, L.width));
    canvas.height = Math.max(2, L.height);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = FONT; // смена размера холста сбрасывает состояние контекста
    ctx.textAlign = 'center';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.fillStyle = color;
    L.lines.forEach((line, i) => {
      const y = L.padY + i * L.lineH + 22; // базовая линия, как прежние 42 px при одной строке
      ctx.strokeText(line, canvas.width / 2, y);
      ctx.fillText(line, canvas.width / 2, y);
    });
    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter; // NPOT-ширина: без мип-карт
    tex.generateMipmaps = false;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(canvas.width / unitX, canvas.height / unitY, 1);
    sprite.center.set(0.5, (L.padY + L.lineH / 2) / canvas.height); // нижняя строка — в точке
    return sprite;
  },

  _disposeLabel() {
    if (!this._label) return;
    this.scene.remove(this._label);
    this._label.material.map?.dispose();
    this._label.material.dispose();
    this._label = null;
  },

  _syncLabel(text, hover, placement, hoverRingY, actors) {
    if (!text || !hover || typeof document === 'undefined') {
      if (this._label) this._label.visible = false;
      return;
    }
    if (!this._label || this._label.userData.text !== text) {
      this._disposeLabel();
      // Подпись курсора: ширина по тексту, перенос строк шире ~6 м (960 px).
      this._label = this._textSprite(text, '#ffffff', { maxW: 960, unitX: 256 / 1.6, unitY: 84 / 0.5 });
      this._label.userData.text = text;
      this._label.renderOrder = OVERLAY_ORDER.label;
      this.scene.add(this._label);
    }
    const anchor = this._labelAnchorPos(hover, actors);
    if (anchor) {
      this._label.position.copy(anchor);
    } else if (this.labelAtTileCenter) {
      const top = tileHeight(this.world.get(hover.x, hover.y));
      this._label.position.copy(this.cellPos(hover.x, hover.y, top + OVERLAY_LIFT.labelAboveRing));
    } else {
      const lx = placement?.hx ?? hover.fx ?? hover.x;
      const ly = placement?.hy ?? hover.fy ?? hover.y;
      const y = (hoverRingY ?? walkRibbonHeight(this.world.get(hover.x, hover.y)) + OVERLAY_LIFT.hoverRingGround)
        + OVERLAY_LIFT.labelAboveRing;
      this._label.position.copy(this.cellPos(lx, ly, y));
    }
    this._label.visible = true;
    this._label.material.opacity = 1;
  },

  /** Подпись над объектом/врагом при прямом попадании луча, не над кольцом курсора. */
  _labelAnchorPos(hover, actors) {
    if (!hover?.pickDirect || hover.kind === 'ground') return null;
    if (hover.kind === 'actor') {
      const list = actors || [];
      const onCell = list.filter((a) => !a.isDead && a.x === hover.x && a.y === hover.y);
      const a = onCell.find((x) => !x.isPlayer) || onCell[0];
      if (!a) return this.cellPos(hover.x, hover.y, 1.1);
      const rp = a.renderPos?.() || { x: a.x, y: a.y, z: a.z || 0 };
      return this.cellPos(rp.x, rp.y, actorHeightM(a) + (rp.z || 0) + OVERLAY_LIFT.labelAboveActor);
    }
    const cell = this.world.get(hover.x, hover.y);
    const tile = this._tileAtCell(hover.x, hover.y);
    if (hover.kind === 'prop' || (tile?.jumpable && hover.pickDirect)) {
      const y = (tile ? platformSurfaceM(tile) : FLOOR_TOP_M) + OVERLAY_LIFT.labelAboveProp;
      return this.cellPos(hover.x, hover.y, y);
    }
    if (hover.kind === 'wall' || hover.kind === 'slab') {
      const top = tileHeight(cell);
      return this.cellPos(hover.x, hover.y, top + OVERLAY_LIFT.labelAboveWall);
    }
    return null;
  },
};
