// =============================================================
// DivOS — BoardView: зона хода: подсветка, заливка, платформы, контуры по рельефу.
// Mixin, вынесен из монолита js/view3d.js дословно (имена и this прежние):
// view3d.js подмешивает объект в BoardView.prototype через Object.assign.
// Контракт экстракции — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { CELL_M, FLOOR_TOP_M } from './scale.js';
import { liquidKindAt } from './liquidMesh.js';
import { platformSurfaceM, walkRibbonHeight } from './boardGeom.js?v=dev-green-175';
import { shouldHighlightPlatform } from './hoverPlacement.js?v=dev-green-175';
import {
  platformLoop, platformSpec, regionLoops, lowPassClosedLoop, resampleClosedLoopN, drapeTriangle,
} from './zoneShapes.js';
import { cornerHeightAt, getSmoothGrid } from './terrainSmooth.js?v=dev-green-175';
import { buildZoneOutline } from './zoneOutline.js';
import { triangulateFill } from './zoneFill.js';
import { zoneDebugPush } from './zoneDebug.js';

// Округление до 3 знака (topDot в _propTopCorners): модульный уровень.
const r3 = (v) => Math.round(v * 1000) / 1000;

export const zoneMethods = {
  _clearMoveHighlight() {
    if (!this._moveHl) return;
    for (const mesh of this._moveHl.children) mesh.geometry?.dispose?.();
    this._moveHl.clear();
    this._clearWalkZoneFill();
    this._moveHlKey = '';
  },

  /** Живой проп, накрывающий клетку ≥25% (этап A): {oid, roof} | null.
   * Крыша — самая высокая точка верхней грани повернутого бокса, а не
   * просто центр + half (проп может быть повернут под углом). */
  _propCoverAt(x, y) {
    const bodies = this._propBodies;
    if (!bodies) return null;
    let best = null;
    for (const e of bodies.restingEntries()) {
      const p = e.body.position;
      const fx = p.x / CELL_M + (this.world.w - 1) / 2;
      const fy = p.z / CELL_M + (this.world.h - 1) / 2;
      const dx = Math.min(fx + e.half, x + 1) - Math.max(fx - e.half, x);
      if (dx <= 0) continue;
      const dy = Math.min(fy + e.half, y + 1) - Math.max(fy - e.half, y);
      if (dy <= 0) continue;
      if (dx * dy < 0.25) continue;
      const tc = this._propTopCorners(e);
      if (!tc) continue;
      const roof = tc.roof;
      if (!best || roof > best.roof) best = { oid: e.oid, roof };
    }
    return best;
  },

  /** Вершины верхней грани повернутого бокса в полевых координатах + высота крыши.
   * Ищет грань, нормаль которой после поворота наиболее близка к мировому вверху
   * (0,1,0) — так квад «встать на» рисуется на реальной верхней части пропа,
   * а не на фиксированной локальной крышке (Y=+h). */
  _propTopCorners(e) {
    const bq = e.body.quaternion;
    if (!bq) return null;
    // cannon-es кватернион → Three.js (applyQuaternion ждёт Three.Quaternion).
    const q = new THREE.Quaternion(bq.x, bq.y, bq.z, bq.w);
    const h = e.half;
    const p = e.body.position;
    const offX = (this.world?.w ?? 1) / 2 - 0.5, offY = (this.world?.h ?? 1) / 2 - 0.5;
    const up = new THREE.Vector3(0, 1, 0);
    // 6 локальных граней: {normal, corners:[[lx,ly,lz]x4]}
    const faces = [
      { n: new THREE.Vector3(0, 1, 0), c: [[-h, h, -h], [h, h, -h], [h, h, h], [-h, h, h]] },   // Топ
      { n: new THREE.Vector3(0, -1, 0), c: [[-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h]] }, // Низ
      { n: new THREE.Vector3(-1, 0, 0), c: [[-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h]] }, // Лево
      { n: new THREE.Vector3(1, 0, 0), c: [[h, -h, -h], [h, h, -h], [h, h, h], [h, -h, h]] },      // Право
      { n: new THREE.Vector3(0, 0, -1), c: [[-h, -h, -h], [-h, h, -h], [h, h, -h], [h, -h, -h]] }, // Зад
      { n: new THREE.Vector3(0, 0, 1), c: [[-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]] },      // Вперед
    ];
    // Выбираем грань с нормалью, наиболее близкой к вверху (dot с (0,1,0)).
    let bestFace = null, bestDot = -Infinity;
    for (const f of faces) {
      const nWorld = f.n.clone().applyQuaternion(q);
      const dot = nWorld.dot(up);
      if (dot > bestDot) { bestDot = dot; bestFace = f; }
    }
    const corners = [];
    let maxY = -Infinity;
    for (const [lx, ly, lz] of bestFace.c) {
      const v = new THREE.Vector3(lx, ly, lz).applyQuaternion(q);
      const wx = p.x + v.x;
      const wz = p.z + v.z;
      const wy = p.y + v.y;
      if (wy > maxY) maxY = wy;
      corners.push([wx / CELL_M + offX, wz / CELL_M + offY]);
    }
    return { corners, roof: maxY, topDot: r3(bestDot) };
  },

  /**
   * Соответствие вершины fieldVerts → индекс угла верхней грани.
   * Сохраняется один раз при регистрации quad — при повороте ящика
   * два старых угла не схлопываются в один текущий.
   */
  qFieldCornerMap(fieldVerts, corners) {
    const map = new Int32Array(fieldVerts.length);
    for (let i = 0; i < fieldVerts.length; i++) {
      const [fx, fz] = fieldVerts[i];
      let bestIdx = 0, bestD = Infinity;
      for (let j = 0; j < corners.length; j++) {
        const d = Math.hypot(fx - corners[j][0], fz - corners[j][1]);
        if (d < bestD) { bestD = d; bestIdx = j; }
      }
      map[i] = bestIdx;
    }
    return map;
  },


  /** Кадро-трекинг квадов на живых пропов: смещение за телом + полный кватернион.
   * Для isPropTop-квадов углы уже взяты из повернутого бокса (_propTopCorners) —
   * применяем только поворот и высоту крыши, без dxF/dyF от центра клетки. */
  _syncPropQuads() {
    if (!this._propQuads || !this._propQuads.size) return;
    if (!this._propQuadQ) this._propQuadQ = new THREE.Quaternion();
    if (!this._propQuadV) this._propQuadV = new THREE.Vector3();
    const quat = this._propQuadQ;
    const v = this._propQuadV;
    const offX = (this.world?.w ?? 1) / 2 - 0.5, offY = (this.world?.h ?? 1) / 2 - 0.5;
    for (const [oid, q] of this._propQuads) {
      const e = this._propBodies?.entryOf(oid);
      if (!e || !e.body) continue;
      const b = e.body;
      const bq = b.quaternion;
      if (bq) quat.set(bq.x, bq.y, bq.z, bq.w);
      else quat.identity();
      // Для не-propTop: динамически определяем, является ли выбранная грань
      // верхней (dot нормали с world up >= 0.9). Если да — используем логику
      // isPropTop (углы из повернутого бокса), иначе — старый путь dxF/dyF.
      let usePropTop = q.isPropTop;
      if (!usePropTop && bq && typeof this._propTopCorners === 'function') {
        const tc = this._propTopCorners(e);
        if (tc && tc.topDot >= 0.9) { usePropTop = true; q.isPropTop = true; }
      }
      // Крыша = самая высокая точка верхней грани повернутого бокса (учёт угла).
      const corners = usePropTop && typeof this._propTopCorners === 'function'
        ? this._propTopCorners(e) : null;
      const roof = corners ? corners.roof : b.position.y + e.half;
      // Для не-propTop: старый путь (dxF/dyF от центра клетки, применяется квектор тела).
      if (!usePropTop) {
        const c = this.cellPos(q.x, q.y, 0);
        const dxF = (b.position.x - c.x) / CELL_M;
        const dyF = (b.position.z - c.z) / CELL_M;
        const worldOf = (fx, fy, z) => {
          const w = this.cellPos(fx, fy, z);
          v.set(w.x - b.position.x, w.y - b.position.y, w.z - b.position.z);
          v.applyQuaternion(quat);
          return { x: b.position.x + v.x, y: b.position.y + v.y, z: b.position.z + v.z };
        };
        const pos = q.fill?.geometry?.attributes?.position;
        if (pos && q.fieldVerts) {
          for (let i = 0; i < q.fieldVerts.length; i++) {
            const p = q.fieldVerts[i];
            const wld = worldOf(p[0] + dxF, p[1] + dyF, roof + q.fillLift);
            pos.setXYZ(i, wld.x, wld.y, wld.z);
          }
          pos.needsUpdate = true;
          q.fill.geometry.computeBoundingSphere();
        }
        if (q.ribbon && q.baseLoop) {
          const pts3 = q.baseLoop.map((p) => worldOf(p[0] + dxF, p[1] + dyF, roof + q.fillLift + 0.02));
          const loop = pts3.map((w) => [w.x / CELL_M + offX, w.z / CELL_M + offY]);
          const liftAt = (px, py) => {
            let best = pts3[0], bestD = Infinity;
            for (let i = 0; i < loop.length; i++) {
              const d = (loop[i][0] - px) ** 2 + (loop[i][1] - py) ** 2;
              if (d < bestD) { bestD = d; best = pts3[i]; }
            }
            return best.y;
          };
          const geo = this._ribbonGeometry([loop], 0.05, liftAt);
          if (geo) { q.ribbon.geometry.dispose?.(); q.ribbon.geometry = geo; }
        }
        continue;
      }
      // isPropTop: baseLoop содержит углы верхней грани в полевых координатах
      // (из _propTopCorners). Применяем текущие углы верхней грани к fieldVerts,
      // сопоставляя каждый угол с сохранённым при регистрации (cornerMap).
      // Если cornerMap ещё не создан (quad сконвертирован в isPropTop на ходу),
      // строим его один раз и кэшируем.

      let cornerMap = q.cornerMap || null;
      if (!cornerMap && corners && q.fieldVerts) {
        cornerMap = this.qFieldCornerMap(q.fieldVerts, corners.corners);
        q.cornerMap = cornerMap;
      }

      const pos = q.fill?.geometry?.attributes?.position;
      if (pos && q.fieldVerts && corners && cornerMap) {
        for (let i = 0; i < q.fieldVerts.length; i++) {
          const [nfx, nfz] = corners.corners[cornerMap[i]];
          const wld = this.cellPos(nfx, nfz, roof + q.fillLift);
          pos.setXYZ(i, wld.x, wld.y, wld.z);
        }
        pos.needsUpdate = true;
        q.fill.geometry.computeBoundingSphere();
      }
      if (q.ribbon && q.baseLoop && corners && cornerMap) {
        const pts3 = q.baseLoop.map(([fx, fz], i) => {
          const [nfx, nfz] = corners.corners[i % corners.corners.length];
          const w = this.cellPos(nfx, nfz, roof + q.fillLift + 0.02);
          return new THREE.Vector3(w.x, w.y, w.z);
        });
        const loop = pts3.map((w) => [w.x / CELL_M + offX, w.z / CELL_M + offY]);
        const liftAt = (px, py) => {
          let best = pts3[0], bestD = Infinity;
          for (let i = 0; i < loop.length; i++) {
            const d = (loop[i][0] - px) ** 2 + (loop[i][1] - py) ** 2;
            if (d < bestD) { bestD = d; best = pts3[i]; }
          }
          return best.y;
        };
        const geo = this._ribbonGeometry([loop], 0.05, liftAt);
        if (geo) { q.ribbon.geometry.dispose?.(); q.ribbon.geometry = geo; }
      }
    }
  },

_clearJumpHighlights() {
    if (!this._moveJumpHl) return;
    for (const mesh of this._moveJumpHl.children) {
      mesh.geometry?.dispose?.();
      if (mesh === this._terrainRibbonMesh) mesh.material?.dispose?.(); // отдельный материал ленты
    }
    this._moveJumpHl.clear();
    if (this._propQuads) this._propQuads.clear();
    this._terrainRibbonMesh = null;
    this._terrainFillMat?.dispose?.(); // отдельный материал заливки (кэш)
    this._terrainFillMat = null;
    this._terrainFillMatJump = null;
  },

  /** Контур зоны: из снапшота или buildZoneOutline (Core-диски+дырки, без +0.5). */
  _resolveZoneLoops(zone) {
    if (!zone) return [];
    if (zone.loops?.length) return zone.loops;
    if (zone.ruleCore && zone.disks?.length) {
      return buildZoneOutline(zone.disks, zone.holes || [], zone.holeR ?? 0.62);
    }
    return [];
  },

  _syncMoveHighlight(zone, hoverKeys, jumpKeys, climbKeys, opts = {}) {
    if (opts.externalZone && zone && zone.type === 'cells' && !zone.ruleCore) {
      return;
    }
    // Галка админки «Подсветка зоны хода» (отзыв юзера: включать/выключать
    // подсветку): off — подсветка снята и не строится; ключ кэша сброшен,
    // чтобы включение перестроило зону сразу.
    if (this.zoneHighlight === false) {
      if (this._moveHlKey !== '' || this._moveHl.children.length || this._moveJumpHl.children.length) {
        this._clearMoveHighlight();
        this._moveJumpHl.clear();
        this._moveHlKey = '';
      }
      return;
    }
    const loops = this._resolveZoneLoops(zone);
    const zonePart = !zone ? '' : (loops.length
      ? `p:${loops.length}:${loops[0].length}:${(loops[0][0] || []).join(',')}`
      : zone.type === 'circle'
        ? `c:${zone.cx.toFixed(3)},${zone.cy.toFixed(3)},${zone.r.toFixed(3)}`
        : `k:${[...(zone.res?.dist?.keys() || [])].sort().join(';')}`);
    const jumpPart = (jumpKeys || []).slice().sort().join('|');
    const climbPart = (climbKeys || []).slice().sort().join('|');
    const walkPart = (zone?.walkKeys || []).slice().sort().join('|');
    // Цены поверхностей (вариант A): входят в ключ кеша (слайдер АП меняет градиент).
    const pc = zone?.platformCosts;
    const pcPart = pc && pc.size
      ? [...pc.entries()].map(([k, v]) => `${k}:${v.ap.toFixed(2)}:${v.mode?.[0] || 'w'}`).sort().join(';')
      : '';
    // Версия грида рельефа в ключе: если грид (core/локальный) появился или
    // сменился ПОСЛЕ первой отрисовки зоны — зона перестроится, а не останется
    // плоской (снапшот 📋: syncKey не менялся, плоская лента жила вечно).
    const gridStamp = getSmoothGrid(this.world)
      ? (this.world?._coreHeightGrid?.ver ?? 'L')
      : 'n';
    const key = `${zonePart}#j:${jumpPart}#c:${climbPart}#pc:${pcPart}#t:${zone?.terrain ? 1 : 0}#w:${walkPart}#gv:${gridStamp}`;
    this._moveHlSet = new Set(hoverKeys || []); // «курсор внутри зоны хода»
    this._moveJumpKeys = jumpKeys || [];
    this._moveClimbKeys = climbKeys || [];
    this._movePlatformCosts = pc || null;
    // Рельефная карта: квад-зона по всем reachable-поверхностям (включая пол).
    this._terrainZone = !!zone?.terrain;
    this._zoneWalkKeys = zone?.walkKeys || null;
    this._lastZone = zone || null; // диагностика 📋: параметры зоны снапшота
    if (key === this._moveHlKey) return;
    try {
      this._rebuildMoveHighlight(zone, key, jumpKeys, climbKeys);
    } catch (err) {
      // Перестройка зоны не должна ломать кадровый цикл: без зоны игра жива.
      console.error('moveHighlight rebuild failed:', err);
      this._clearMoveHighlight();
      this._moveHlKey = null;
    }
  },

  // Уровни цены (вариант A): 0 = ≤1 АП (ярко), 1 = ≤2 АП, 2 = дальше — приглушение.
  _platformTier(ap) { return ap <= 1.01 ? 0 : (ap <= 2.01 ? 1 : 2); },

  _moveHighlightMaterials(jumpStyle, tier = 0) {
    const line = jumpStyle ? 0x9aa3ad : 0xffffff;
    const fill = jumpStyle ? 0x889098 : 0xffffff;
    const lineOp = jumpStyle ? 0.72 : 0.9;
    const fillOp = jumpStyle ? 0.11 : 0.17;
    if (!this._moveHlMats || this._moveHlStyleJump !== jumpStyle) {
      this._moveHlMats?.forEach((m) => m?.dispose?.());
      this._moveWalkFillMats?.forEach((m) => m?.dispose?.());
      this._moveHlMats = [0, 1, 2].map((t) => {
        const d = [1, 0.55, 0.32][t];
        return new THREE.MeshBasicMaterial({ color: line, transparent: true, opacity: lineOp * d, depthWrite: false });
      });
      this._moveWalkFillMats = [0, 1, 2].map((t) => {
        const d = [1, 0.55, 0.32][t];
        // ВОЗВРАТ к эталону (отзыв юзера: «вернём белую подсветку… она
        // весьма капризна»): unlit MeshBasicMaterial — стабильный белый
        // независимо от света/теней (эксперимент #196 с Lambert отозван:
        // после ребаланса света #202 заливка темнела пятнами под тенями
        // и теряла «белую» идентичность). Честная окклюзия сохранена.
        return new THREE.MeshBasicMaterial({ color: fill, transparent: true, opacity: fillOp * d, depthWrite: false, depthTest: true, side: THREE.DoubleSide });
      });
      this._moveHlMat = this._moveHlMats[0];
      this._moveWalkFillMat = this._moveWalkFillMats[0];
      this._moveHlStyleJump = jumpStyle;
    }
    return { line: this._moveHlMats[Math.min(2, Math.max(0, tier))], fill: this._moveWalkFillMats[Math.min(2, Math.max(0, tier))] };
  },

  _rebuildMoveHighlight(zone, key, jumpKeys, climbKeys) {
    this._clearMoveHighlight();
    this._moveHlKey = key;
    this._moveHighlightJump = zone?.type === 'jump';
    if (!zone) {
      this._rebuildPlatformHighlights(jumpKeys, climbKeys);
      return;
    }
    this._moveHighlightMaterials(this._moveHighlightJump);
    const loops = this._resolveZoneLoops(zone);
    let geo = null;
    if (loops.length) {
      this._moveHlLoops = loops;
      geo = this._ribbonGeometry(loops);
      this._rebuildWalkZoneFill(loops);
    } else if (zone.type === 'circle') {
      // Большая белая окружность (открытая площадка / конверт прыжка):
      // тонкое кольцо 7 см, радиус = бюджет/импульс + 0.5 (до внешних граней).
      const shape = new THREE.Shape();
      shape.absarc(0, 0, zone.r + 0.035, 0, Math.PI * 2, false);
      const hole = new THREE.Path();
      hole.absarc(0, 0, zone.r - 0.035, 0, Math.PI * 2, true);
      shape.holes.push(hole);
      geo = new THREE.ShapeGeometry(shape, 64);
      geo.rotateX(-Math.PI / 2);
      // Прыжок: кольцо на высоте поверхности, с которой прыгаем (с крыши
      // ящика кольцо не тонет в полу); центр — точная позиция актёра.
      const lift = zone.jumpRing
        ? Math.max(walkRibbonHeight(this.world.get(Math.round(zone.cx), Math.round(zone.cy))), zone.originZ || 0) + 0.12
        : walkRibbonHeight(this.world.get(Math.round(zone.cx), Math.round(zone.cy))) + 0.12;
      const p = this.cellPos(zone.cx, zone.cy, lift);
      geo.translate(p.x, p.y, p.z);
      if (!zone.jumpRing) this._rebuildWalkZoneFillDisc(zone.cx, zone.cy, zone.r);
    }
    if (geo) {
      const mesh = new THREE.Mesh(geo, this._moveHlMat);
      mesh.renderOrder = 6;
      mesh.raycast = () => {};
      this._moveHl.add(mesh);
    }
    // Площадки прыжка — всегда (не зависят от успеха ленты ходьбы).
    this._rebuildPlatformHighlights(jumpKeys, climbKeys, zone?.walkKeys);

    let renderPath = 'none';
    let loopsFrom = 'none';
    if (loops.length) {
      renderPath = 'loops';
      loopsFrom = zone.loops?.length ? 'snapshot' : (zone.ruleCore ? 'buildZoneOutline' : 'unknown');
    } else if (zone.type === 'circle') renderPath = 'circle';
    else renderPath = 'core-empty-loops';

    zoneDebugPush('zone:render', {
      renderPath,
      loopsFrom,
      loopCount: loops.length,
      outerVerts: loops[0]?.length ?? 0,
      zoneType: zone.type,
      ruleCore: !!zone.ruleCore,
      circleCenter: zone.type === 'circle' ? `${zone.cx?.toFixed(3)},${zone.cy?.toFixed(3)}` : null,
      circleR: zone.type === 'circle' ? zone.r : null,
      syncKey: key?.slice?.(0, 96),
    });
    if (this._debug) this._refreshBuildBadge([]);
  },

  _clearWalkZoneFill() {
    const old = this._moveWalkFill;
    if (old) {
      old.geometry?.dispose?.();
      this._moveHl.remove(old);
      this._moveWalkFill = null;
    }
  },

  _ringArea(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      a += x1 * y2 - x2 * y1;
    }
    return Math.abs(a) * 0.5;
  },

  /** Лёгкая заливка внутри внешнего контура зоны хода (как у прыжковых площадок). */
  _rebuildWalkZoneFill(loops) {
    this._clearWalkZoneFill();
    if (!loops?.length || !this._moveWalkFillMat) return;
    // UI-001: ВСЕ петли контура — внешние области со своими дырками (кольца
    // врагов, вырезы препятствий внутри зоны), а не только самая большая.
    const tris = triangulateFill(loops);
    if (!tris.length) return;
    const lift = FLOOR_TOP_M + 0.11;
    const pos = [];
    for (const tri of tris) {
      for (const p of tri) {
        const c = this.cellPos(p[0], p[1], lift);
        pos.push(c.x, c.y, c.z);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals(); // заливка освещаемая (Lambert, m195)
    const mesh = new THREE.Mesh(geo, this._moveWalkFillMat);
    mesh.renderOrder = 5;
    mesh.raycast = () => {};
    this._moveWalkFill = mesh;
    this._moveHl.add(mesh);
  },

  _rebuildWalkZoneFillDisc(cx, cy, r) {
    this._clearWalkZoneFill();
    if (!this._moveWalkFillMat || !Number.isFinite(r) || r <= 0) return;
    const acx = Math.round(cx);
    const acy = Math.round(cy);
    const hc = this.world.get(acx, acy);
    const lift = walkRibbonHeight(hc) + 0.11;
    const center = this.cellPos(acx, acy, lift);
    const geo = new THREE.CircleGeometry(r, 48);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, this._moveWalkFillMat);
    mesh.position.copy(center);
    mesh.renderOrder = 5;
    mesh.raycast = () => {};
    this._moveWalkFill = mesh;
    this._moveHl.add(mesh);
  },

  /**
   * Заливка + белая лента по контуру в координатах поля (как зона ходьбы).
   * @param {number[][]} loop — замкнутая полилиния board XY
   * @param {number} liftY — высота в метрах
   * @param {THREE.Group} parent
   */
  _addBoardZoneHighlight(loop, liftY, parent, tier = 0) {
    if (!loop?.length || loop.length < 3 || !parent) return { fill: null, ribbon: null, fieldVerts: [] };
    const tierMats = this._moveHighlightMaterials(!!this._moveHighlightJump, tier);
    const contour = loop.map((p) => new THREE.Vector2(p[0], p[1]));
    let signed = 0;
    for (let i = 0; i < contour.length; i++) {
      const a = contour[i];
      const b = contour[(i + 1) % contour.length];
      signed += a.x * b.y - b.x * a.y;
    }
    if (signed < 0) contour.reverse();
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    let fill = null;
    const fieldVerts = [];
    if (tris.length) {
      const fpos = [];
      for (let ti = 0; ti < tris.length; ti++) {
        for (const idx of tris[ti]) {
          const p = contour[idx];
          fieldVerts.push([p.x, p.y]);
          const c = this.cellPos(p.x, p.y, liftY);
          fpos.push(c.x, c.y, c.z);
        }
      }
      const fillGeo = new THREE.BufferGeometry();
      fillGeo.setAttribute('position', new THREE.Float32BufferAttribute(fpos, 3));
      fill = new THREE.Mesh(fillGeo, tierMats.fill);
      fill.renderOrder = 6;
      fill.raycast = () => {};
      parent.add(fill);
    }
    const ribbonLift = liftY + 0.02;
    const ribbonGeo = this._ribbonGeometry([loop], 0.05, ribbonLift);
    let ribbon = null;
    if (ribbonGeo) {
      ribbon = new THREE.Mesh(ribbonGeo, tierMats.line);
      ribbon.renderOrder = 8;
      ribbon.raycast = () => {};
      parent.add(ribbon);
    }
    return { fill, ribbon, fieldVerts }; // fieldVerts — для кадро-трекинга квадов на живых пропах
  },

  /**
   * Контур и заливка на jumpable/climb-клетках (тот же стиль, что зона ходьбы).
   * На рельефной карте (walkKeys + _terrainZone): белая лента по КОНТУРУ
   * объединения walk-клеток (как зона хода на земле, а не «ковёр» квадов);
   * квадá — только на поднятых поверхностях (рельеф/крыши), градиент АП.
   */
  _rebuildPlatformHighlights(jumpKeys, climbKeys, walkKeys = null) {
    this._clearJumpHighlights();
    const keys = [...(walkKeys || []), ...(climbKeys || []), ...(jumpKeys || [])];
    if (!keys.length) return;
    // 0.03: запас над отрисованной поверхностью — стыки диагоналей слэбов
    // и драпировка дают расхождение ~1-2 см, 0.012 местами под землёй.
    const fillLift = 0.03;
    if (this._terrainZone && walkKeys?.length) {
      this._addTerrainWalkOutline(walkKeys, fillLift);
      this._addTerrainWalkFill(walkKeys, fillLift);
    }
    // Квадá в режиме ходьбы на рельефе ВЫКЛЮЧЕНЫ (геймдизайн-решение): пол
    // показан контуром + мягкой заливкой. Код квадов ниже сохранён —
    // включается флагом.
    const walkQuadsEnabled = false;
    if (this._terrainZone && !this._moveHighlightJump && !walkQuadsEnabled) return;
    const seen = new Set();
    for (const key of keys) {
      if (seen.has(key)) continue;
      seen.add(key);
      const [sx, sy] = key.split(',');
      const x = Number(sx);
      const y = Number(sy);
      const tile = this._tileAtCell(x, y);
      if (!tile) continue;
      if (!walkKeys?.includes(key)
        && !shouldHighlightPlatform(key, tile, this._moveJumpKeys, this._moveClimbKeys)) continue;
      // Квад только на поднятой поверхности (рельеф/крыша): плоский пол
      // показан контуром/конвертом — квад-«ковёр» на нём не нужен.
      const cellElev = this.world.get(x, y)?.elevM || 0;
      if (cellElev <= 0 && platformSurfaceM(tile) <= FLOOR_TOP_M + 0.02) continue;
      const cost = this._movePlatformCosts?.get(key); // {ap, mode} | undefined
      const tier = cost ? this._platformTier(cost.ap) : 0;
      const cell = this.world.get(x, y);
      // Рельефный пол: квад ВРОВЕНЬ со сглаженной поверхностью (те же углы и та
      // же диагональ треугольников, что у рендера земли — копланарно) — для
      // ЛЮБЫХ целей на рельефном мире (ходьба/лазание/прыжок). Жидкости —
      // без квада: зеркала воды/нефти на своей высоте, квад под ними тонет
      // (достижимость показывают контур зоны / конверт прыжка).
      if (cell && liquidKindAt(cell)) continue;
      // Накрытая живым пропом клетка: квад НА ЕГО КРЫШЕ и кадро-трекинг за
      // телом (этап A: ходьба по всему ящику — зона уже считает крышу).
      const cover = this._propCoverAt(x, y);
      if (cover) {
        const tierMats = this._moveHighlightMaterials(!!this._moveHighlightJump, tier);
        const e = this._propBodies?.entryOf(cover.oid);
        const topCorners = e ? this._propTopCorners(e) : null;
        const loop = topCorners ? topCorners.corners : [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
        const m = this._addBoardZoneHighlight(loop, cover.roof + fillLift, this._moveJumpHl, tier);
        if (m) {
          this._propQuads.set(cover.oid, {
            fill: m.fill, ribbon: m.ribbon, fieldVerts: m.fieldVerts,
            baseLoop: loop, x, y, fillLift, flatRoof: true,
            isPropTop: !!topCorners, // углы уже из повернутого бокса — не применять dxF/dyF повторно
          });
        }
        continue;
      }
      if (cell && !cell.tile?.solid && getSmoothGrid(this.world)) { // core-aware
        const tierMats = this._moveHighlightMaterials(!!this._moveHighlightJump, tier);
        this._addTerrainFlushQuad(x, y, fillLift, tierMats.fill);
        continue;
      }
      const spec = platformSpec(tile);
      const surfaceY = platformSurfaceM(tile) + cellElev; // крыша НА рельефе
      const liftY = surfaceY + fillLift;
      const loop = platformLoop(x, y, spec);
      // Полная отвязка пропов: квад цели на ЖИВОМ пропе едет за телом КАЖДЫЙ
      // кадр (осадка/толчок двигают ящик — зона не пересобирается, статичный
      // квад отрывался). Регистрация в _propQuads, позиции — _syncPropQuads.
      const liveProp = cell?.oid != null ? this._propBodies?.entryOf(cell.oid) : null;
      const meshes = this._addBoardZoneHighlight(loop, liftY, this._moveJumpHl, tier);
      if (liveProp && meshes) {
        // Углы текущей верхней грани повернутого бокса — квад едет за телом.
        const tc = liveProp.body ? this._propTopCorners(liveProp) : null;
        const usePropTop = tc && tc.topDot >= 0.9;
        // Сохраняем соответствие вершины → индекс угла грани ОДИН РАЗ при
        // регистрации (а не «по близости» каждый кадр — при повороте ящика
        // два старых угла могли попасть в один текущий и квад вырождался).
        const cornerMap = usePropTop && tc
          ? this.qFieldCornerMap(meshes.fieldVerts, tc.corners)
          : null;
        this._propQuads.set(cell.oid, {
          fill: meshes.fill, ribbon: meshes.ribbon, fieldVerts: meshes.fieldVerts,
          baseLoop: usePropTop ? tc.corners : loop, x, y, fillLift,
          isPropTop: usePropTop, cornerMap,
        });
      }
    }
    this._syncPropQuads(); // мгновенная посадка квадов на живые пропы (без мигания)
  },

  /**
   * Мягкая заливка walk-области = триангуляция СГЛАЖЕННОГО контура (та же
   * граница, что у ленты — заливка и линия совпадают бит-в-бит, без ступеней
   * и «квадратов»). Дырки: нес Walk-области внутри (вода/объекты/занято).
   * Высоты вершин — по отрисованной поверхности (заливка стелется по рельефу).
   */
  _addTerrainWalkFill(walkKeys, fillLift = 0.03) {
    const loops = this._terrainWalkLoops(walkKeys);
    if (!loops.length) return;
    const groundAt = this._makeGroundSampler(new Set(walkKeys));
    const liftAt = (px, py) => groundAt(px, py) + fillLift;
    // Внешние петли не лежат внутри других; петли внутри — их дырки.
    // Тест по ВЕРШИНЕ петли (центроид кольцеобразного контура попадает
    // в его же дырку и ложно назначает внешний петле внутреннюю).
    const hostOf = (loop) => {
      const pt = loop[0];
      for (const o of loops) {
        if (o !== loop && this._pointInLoops(pt[0], pt[1], [o])) return o;
      }
      return null;
    };
    const outers = [];
    const holesOf = new Map();
    for (const l of loops) {
      const host = hostOf(l);
      if (host) {
        if (!holesOf.has(host)) holesOf.set(host, []);
        holesOf.get(host).push(l);
      } else outers.push(l);
    }
    for (const outer of outers) {
      const holes = holesOf.get(outer) || [];
      const contour = outer.map((p) => new THREE.Vector2(p[0], p[1]));
      let signed = 0;
      for (let i = 0; i < contour.length; i++) {
        const a = contour[i], b = contour[(i + 1) % contour.length];
        signed += a.x * b.y - b.x * a.y;
      }
      if (signed < 0) contour.reverse();
      const hvecs = holes.map((h) => h.map((p) => new THREE.Vector2(p[0], p[1])));
      let tris = [];
      try {
        // Вырожденные/самопересечённые петли (редкий артефакт сглаживания)
        // бросают исключение — рендер зоны не должен ронять игру.
        tris = THREE.ShapeUtils.triangulateShape(contour, hvecs);
      } catch (err) {
        console.warn('zone fill triangulation skipped:', err?.message || err);
        tris = [];
      }
      if (!tris.length) continue;
      const verts = [...contour, ...hvecs.flat()];
      const pos = [];
      for (const t of tris) {
        // Драпировка: длинные хорды грани срезают горб рельефа → заливка
        // проваливается под землю (тёмные пятна). Разбиение до 0.55 м,
        // каждая вершина поднимается на отрисованные поверхность + lift.
        const pts = drapeTriangle(
          [verts[t[0]].x, verts[t[0]].y],
          [verts[t[1]].x, verts[t[1]].y],
          [verts[t[2]].x, verts[t[2]].y],
          liftAt,
        );
        for (let i = 0; i < pts.length; i += 9) {
          // Запрос юзера: почти вертикальные куски заливки (в допуске 3° от
          // вертикали) не отображаются — это грани стен: лежат на плоскости
          // стены, polygonOffset выталкивает их наружу (белые лоскуты).
          // Пологие скаты рисуются как раньше.
          if (this._triNearVertical(pts, i)) continue;
          for (let k = 0; k < 9; k += 3) {
            const cc = this.cellPos(pts[i + k], pts[i + k + 1], pts[i + k + 2]);
            pos.push(cc.x, cc.y, cc.z);
          }
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      // Нормали для Lambert (заливка освещаемая, m195): свет и тени
      // считаются по драпированной поверхности.
      geo.computeVertexNormals();
      // «Поверх своей земли, но ПОД стенами/объектами»: depthTest true +
      // polygonOffset (сдвиг глубины к камере) — заливка выигрывает глубину
      // у драпированной земли (lift 0.03 + offset), но честно заслоняется
      // стенами и объектами (запрос юзера: объекты перекрывают подсветку;
      // depthTest:false m185 рисовал tint ПОВЕРХ стены перед зоной).
      // Осколков за гребнем больше нет: кламп внутри зоны убран (m185) —
      // заливка драпирует дальний склон, а не парит над ним.
      const jumpStyle = !!this._moveHighlightJump;
      if (!this._terrainFillMat || this._terrainFillMatJump !== jumpStyle) {
        this._terrainFillMat?.dispose?.();
        // ВОЗВРАТ к эталону m185 (отзыв юзера: «вернём белую подсветку»):
        // unlit — стабильный белый вне зависимости от света и теней.
        // Честная окклюзия (m187) и вертикальное правило (m192) сохранены.
        this._terrainFillMat = new THREE.MeshBasicMaterial({
          color: jumpStyle ? 0x889098 : 0xffffff,
          transparent: true,
          opacity: jumpStyle ? 0.11 : 0.17,
          depthWrite: false,
          depthTest: true,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -4,
        });
        this._terrainFillMatJump = jumpStyle;
      }
      const mesh = new THREE.Mesh(geo, this._terrainFillMat);
      mesh.renderOrder = 5; // ниже ленты (6), выше земли; hover — 8
      mesh.raycast = () => {};
      this._moveJumpHl.add(mesh);
    }
  },

  /**
   * Почти вертикальный подтреугольник заливки (грань стены) — запрос юзера:
   * такие куски не отображать (допуск tiltDeg). Нормаль в pts-пространстве
   * (x, y — план, z — высота): у вертикального куска нормаль горизонтальна,
   * т.е. |n·up| / |n| ≤ sin(tiltDeg). Вырожденные (нулевая площадь) — тоже.
   */
  _triNearVertical(pts, i, tiltDeg = 3) {
    const ux = pts[i + 3] - pts[i], uy = pts[i + 4] - pts[i + 1], uh = pts[i + 5] - pts[i + 2];
    const vx = pts[i + 6] - pts[i], vy = pts[i + 7] - pts[i + 1], vh = pts[i + 8] - pts[i + 2];
    const nx = uy * vh - uh * vy;
    const ny = uh * vx - ux * vh;
    const nh = ux * vy - uy * vx; // |nh| — проекция нормали на вертикаль
    const len = Math.hypot(nx, ny, nh);
    if (len < 1e-9) return true;
    return Math.abs(nh) / len <= Math.sin((tiltDeg * Math.PI) / 180);
  },

  /**
   * Петли границы walk-области → ПЛАВНАЯ дуга (визуально как круг классики):
   * marching squares по гауссову полю (σ 0.4) → ровно 256 точек по дуге →
   * спектральный low-pass (первые 6 гармоник). «Лепестки» клеточных ступеней
   * (гармоника ~8) отфильтрованы полностью; крупные заливы/мысы (период
   * ≥ периметр/6) сохраняются; проверено: сохранность «укуса», дырок,
   * раздельность диагональных касаний, уход от raw-границы ≤ 0.46.
   */
  _terrainWalkLoops(walkKeys) {
    const cells = [];
    for (const key of walkKeys) {
      const [sx, sy] = key.split(',');
      cells.push({ x: Number(sx), y: Number(sy) });
    }
    const raw = regionLoops(cells);
    if (!raw.length) return [];
    return raw
      .map((l) => lowPassClosedLoop(resampleClosedLoopN(l, 256), 6))
      .filter((l) => this._ringArea(l) > 0.05);
  },

  /**
   * Белая лента по СГЛАЖЕННОМУ контуру walk-области (плавная дуга, как
   * кольцо зоны на «Поляне»); высоты — по отрисованной поверхности.
   */
  _addTerrainWalkOutline(walkKeys, fillLift = 0.012) {
    const loops = this._terrainWalkLoops(walkKeys);
    if (!loops.length) return;
    const groundAt = this._makeGroundSampler(new Set(walkKeys));
    const liftAt = (px, py) => {
      const h = groundAt(px, py) + fillLift + 0.108;
      return Number.isFinite(h) ? h : FLOOR_TOP_M + 0.108;
    };
    const geo = this._ribbonGeometry(loops, 0.05, liftAt);
    // ЧЕСТНАЯ окклюзия (depthTest true): depthTest:false (m183) заставлял
    // ленту ЗА гребнем/стеной просвечивать сквозь рельеф (артефакты на
    // вершине и на стене). Вместо этого край блоба зажат диапазоном высот
    // зоны — лента не взбирается на стену/обрыв и честно заслоняется ими.
    const lineMat = new THREE.MeshBasicMaterial({
      color: this._moveHighlightJump ? 0x9aa3ad : 0xffffff,
      transparent: true,
      opacity: this._moveHighlightJump ? 0.72 : 0.9,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, lineMat);
    mesh.renderOrder = 6;
    mesh.raycast = () => {};
    this._moveJumpHl.add(mesh);
    this._terrainRibbonMesh = mesh; // для dispose в _clearJumpHighlights
  },

  /** Квад пола вровень со сглаженной поверхностью рельефа (склоны — наклонные). */
  _addTerrainFlushQuad(x, y, lift, material, renderOrder = 7) {
    const grid = getSmoothGrid(this.world); // core-aware
    if (!grid || !material) return;
    const c = this.cellPos(x, y, 0);
    const x0 = c.x - 0.5, x1 = c.x + 0.5, z0 = c.z - 0.5, z1 = c.z + 0.5;
    const CH = (cx, cy) => cornerHeightAt(grid.g, grid.w, grid.h, cx, cy);
    const pos = [
      x0, CH(x, y + 1) + lift, z1,
      x1, CH(x + 1, y + 1) + lift, z1,
      x1, CH(x + 1, y) + lift, z0,
      x0, CH(x, y) + lift, z0,
    ];
    if (pos.some((v) => !Number.isFinite(v))) return; // guard: NaN-геометрия роняет WebGL
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.renderOrder = renderOrder;
    mesh.raycast = () => {};
    this._moveJumpHl.add(mesh);
  },

  /** Точка внутри замкнутых полилиний (even-odd, координаты поля). */
  _pointInLoops(px, py, loops) {
    let cross = 0;
    for (const pts of loops) {
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n];
        if ((y1 > py) !== (y2 > py) && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1) cross++;
      }
    }
    return cross % 2 === 1;
  },
};
