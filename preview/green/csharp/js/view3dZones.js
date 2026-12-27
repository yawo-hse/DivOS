// =============================================================
// DivOS — BoardView: зона хода: подсветка, заливка, платформы, контуры по рельефу.
// Mixin, вынесен из монолита js/view3d.js (имена и this прежние):
// view3d.js подмешивает объект в BoardView.prototype через Object.assign.
// Контракт экстракции — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { CELL_M, FLOOR_TOP_M } from './scale.js';
import { liquidKindAt } from './liquidMesh.js';
import {
  OVERLAY_LIFT, OVERLAY_ORDER, OVERLAY_POLYGON_OFFSET, platformSurfaceM, walkRibbonHeight,
} from './boardGeom.js?v=dev-green-187';
import { shouldHighlightPlatform } from './hoverPlacement.js?v=dev-green-187';
import {
  platformLoop, platformSpec, regionLoops, lowPassClosedLoop, resampleClosedLoopN, drapeTriangle,
  signedArea, pointInLoop,
} from './zoneShapes.js';
import { cornerHeightAt, getSmoothGrid } from './terrainSmooth.js?v=dev-green-187';
import { buildZoneOutline } from './zoneOutline.js';
import { triangulateFill } from './zoneFill.js';
import { zoneDebugPush } from './zoneDebug.js';
import { r3, disposeObject } from './view3dShared.js';
import { tuneValue } from './tuning.js';

// Поворот вектора кватернионом (x,y,z,w) без временных THREE-объектов.
function qRot(qx, qy, qz, qw, x, y, z) {
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  return [
    x + qw * tx + (qy * tz - qz * ty),
    y + qw * ty + (qz * tx - qx * tz),
    z + qw * tz + (qx * ty - qy * tx),
  ];
}

/** Пересборка контура-ленты квада пропа по мировым точкам pts3. */
function syncPropRibbon(view, q, pts3, offX, offY) {
  const loop = pts3.map((w) => [w.x / CELL_M + offX, w.z / CELL_M + offY]);
  const liftAt = (px, py) => {
    let best = pts3[0], bestD = Infinity;
    for (let i = 0; i < loop.length; i++) {
      const d = (loop[i][0] - px) ** 2 + (loop[i][1] - py) ** 2;
      if (d < bestD) { bestD = d; best = pts3[i]; }
    }
    return best.y;
  };
  const geo = view._ribbonGeometry([loop], 0.05, liftAt);
  if (geo) { q.ribbon.geometry.dispose?.(); q.ribbon.geometry = geo; }
}

// Грани бокса (в порядке выбора при равных dot): топ, низ, лево, право, зад, перед.
// Координаты углов — в долях half.
const BOX_FACES = [
  { axis: 1, sign: 1, c: [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]] },
  { axis: 1, sign: -1, c: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]] },
  { axis: 0, sign: -1, c: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]] },
  { axis: 0, sign: 1, c: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]] },
  { axis: 2, sign: -1, c: [[-1, -1, -1], [-1, 1, -1], [1, 1, -1], [1, -1, -1]] },
  { axis: 2, sign: 1, c: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
];

export const zoneMethods = {
  _clearMoveHighlight() {
    if (!this._moveHl) return;
    for (const mesh of this._moveHl.children) mesh.geometry?.dispose?.();
    this._moveHl.clear();
    this._clearWalkZoneFill();
    this._moveHlKey = '';
  },

  _addZoneMesh(geo, material, renderOrder) {
    const mesh = new THREE.Mesh(geo, material);
    mesh.renderOrder = renderOrder;
    mesh.raycast = () => {};
    return mesh;
  },

  /** Живой проп, накрывающий клетку ≥25% (этап A): {oid, roof} | null. */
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
      if (!best || tc.roof > best.roof) best = { oid: e.oid, roof: tc.roof };
    }
    return best;
  },

  /**
   * Вершины грани, смотрящей максимально вверх, у повёрнутого пропа:
   * `corners` — полевые [fx, fz] (для cornerMap/ленты), `corners3D` — мировые
   * {x, y, z} каждой вершины (наклон грани: квад обязан лечь на неё, а не
   * остаться плоским по одному скаляру roof).
   *
   * Полуразмеры ЯЩИКА анизотропные: карточка CRATE — StaticHalf 0.43/0.40/0.43,
   * а физическое тело — изотропный бокс 0.40. Для боковой грани (ящик лежит на
   * боку) e.half=0.40 утопил бы квад на ~3 см внутрь геометрии; поэтому
   * x/z-полуразмеры берём 0.43. Меш ящика: 0.86×(topM*0.9+bevel)×0.86,
   * фактический bbox ±0.49 по X/Z (середина скоса) и 0.78 по высоте.
   */
  _propTopCorners(e) {
    const bq = e.body.quaternion;
    if (!bq) return null;
    const { x: qx, y: qy, z: qz, w: qw } = bq;
    const p = e.body.position;
    const offX = (this.world?.w ?? 1) / 2 - 0.5, offY = (this.world?.h ?? 1) / 2 - 0.5;
    // Мировые Y-компоненты повернутых локальных осей (dot с up=(0,1,0)).
    const ryx = 2 * (qx * qy + qw * qz);
    const ryy = 1 - 2 * (qx * qx + qz * qz);
    const ryz = 2 * (qy * qz - qw * qx);
    const dots = [ryy, -ryy, -ryx, ryx, -ryz, ryz];
    let bestFace = BOX_FACES[0], bestDot = -Infinity;
    for (let i = 0; i < dots.length; i++) {
      if (dots[i] > bestDot) { bestDot = dots[i]; bestFace = BOX_FACES[i]; }
    }
    // Полуразмеры: у ящика визуальный меш 0.86×0.78×0.86 (ExtrudeGeometry,
    // bevel 0.06) шире тела-бокса (half 0.40). Крышка скошена → плоская
    // кромка ±0.43; боковые стенки отвесные на ±0.49 (0.86/2 + bevel).
    // Верхняя грань: плоскость ±0.43 в X/Z, нормаль — физическая half.
    // Боковая: нормаль — стенка 0.49 (+эпсилон наружу), в плоскости 0.40/0.43.
    const isBox = e.kind === 'crate' || e.spec?.shape === 'box';
    let hx = e.half, hy = e.half, hz = e.half;
    let outward = 0;
    if (isBox) {
      if (bestFace.axis === 1) { hx = 0.43; hy = e.half; hz = 0.43; }
      else if (bestFace.axis === 0) { hx = 0.49; hy = e.half; hz = 0.43; outward = 0.012; }
      else { hx = 0.43; hy = e.half; hz = 0.49; outward = 0.012; }
    }
    const ax = [0, 0, 0];
    ax[bestFace.axis] = bestFace.sign;
    const nrm = outward ? qRot(qx, qy, qz, qw, ax[0], ax[1], ax[2]) : null;
    const corners = [];
    const corners3D = [];
    let maxY = -Infinity;
    for (const [ux, uy, uz] of bestFace.c) {
      const v = qRot(qx, qy, qz, qw, ux * hx, uy * hy, uz * hz);
      const wx = p.x + v[0] + (nrm ? nrm[0] * outward : 0);
      const wy = p.y + v[1] + (nrm ? nrm[1] * outward : 0);
      const wz = p.z + v[2] + (nrm ? nrm[2] * outward : 0);
      if (wy > maxY) maxY = wy;
      corners3D.push({ x: wx, y: wy, z: wz });
      corners.push([wx / CELL_M + offX, wz / CELL_M + offY]);
    }
    return { corners, corners3D, roof: maxY, topDot: r3(bestDot) };
  },

  /** Соответствие вершины fieldVerts → индекс угла верхней грани (один раз при регистрации). */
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

  /** Кадро-трекинг квадов на живых пропах: смещение за телом + полный кватернион. */
  _syncPropQuads() {
    if (!this._propQuads || !this._propQuads.size) return;
    if (!this._propQuadQ) this._propQuadQ = new THREE.Quaternion();
    if (!this._propQuadV) this._propQuadV = new THREE.Vector3();
    const quat = this._propQuadQ, v = this._propQuadV;
    const offX = (this.world?.w ?? 1) / 2 - 0.5, offY = (this.world?.h ?? 1) / 2 - 0.5;
    const hasTop = typeof this._propTopCorners === 'function';
    for (const [oid, q] of this._propQuads) {
      const e = this._propBodies?.entryOf(oid);
      if (!e || !e.body) continue;
      const b = e.body, bq = b.quaternion;
      if (bq) quat.set(bq.x, bq.y, bq.z, bq.w); else quat.identity();
      // Реестр настроек: flat отключает наклон по грани (режим отладки/тюнинга).
      const tiltMode = tuneValue('visual.propQuadTiltMode');
      let useTop = q.isPropTop && tiltMode === 0;
      let tc = useTop && hasTop ? this._propTopCorners(e) : null;
      if (!useTop && bq && hasTop && tiltMode === 0) {
        tc = this._propTopCorners(e);
        if (tc && tc.topDot >= 0.9) { useTop = true; q.isPropTop = true; }
      }
      const roof = tc ? tc.roof : b.position.y + e.half;
      let pts3 = null;
      if (!useTop) {
        // Грань не верхняя (проп стоит на ребре/наклонён круто): квад держим
        // на поле у тела. Поворачиваем только ГОРИЗОНТАЛЬНОЕ смещение (yaw
        // тела → тест Т4), а высоту не трогаем: в старом worldOf вертикаль
        // roof+lift−b.position.y≈0.43 м смешивалась с горизонталью и давала
        // зеркальный наклон квада против пропа.
        const c = this.cellPos(q.x, q.y, 0);
        const dxF = (b.position.x - c.x) / CELL_M, dyF = (b.position.z - c.z) / CELL_M;
        const worldOf = (fx, fy, z) => {
          const w = this.cellPos(fx, fy, 0);
          v.set(w.x - b.position.x, 0, w.z - b.position.z).applyQuaternion(quat);
          return { x: b.position.x + v.x, y: z, z: b.position.z + v.z };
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
        if (q.ribbon && q.baseLoop) pts3 = q.baseLoop.map((p) => worldOf(p[0] + dxF, p[1] + dyF, roof + q.fillLift + OVERLAY_LIFT.ribbonAboveFill));
      } else {
        let cornerMap = q.cornerMap || null;
        if (!cornerMap && tc && q.fieldVerts) {
          cornerMap = this.qFieldCornerMap(q.fieldVerts, tc.corners);
          q.cornerMap = cornerMap;
        }
        const pos = q.fill?.geometry?.attributes?.position;
        if (pos && q.fieldVerts && tc && cornerMap) {
          // Каждый угол грани получает СВОЮ мировую высоту (наклон крышки):
          // плоский квад по одному roof наклонялся бы не туда/оставался
          // горизонтальным на склоне. world — координаты + offX/offY как в
          // _propTopCorners (ширина/глубина карты), lift — только fillLift.
          for (let i = 0; i < q.fieldVerts.length; i++) {
            const c3 = tc.corners3D?.[cornerMap[i]];
            const lift = q.fillLift;
            if (c3) pos.setXYZ(i, c3.x, c3.y + lift, c3.z);
            else {
              const [nfx, nfz] = tc.corners[cornerMap[i]];
              const wld = this.cellPos(nfx, nfz, roof + lift);
              pos.setXYZ(i, wld.x, wld.y, wld.z);
            }
          }
          pos.needsUpdate = true;
          q.fill.geometry.computeBoundingSphere();
        }
        if (q.ribbon && q.baseLoop && tc && cornerMap) {
          const lift = q.fillLift + OVERLAY_LIFT.ribbonAboveFill;
          pts3 = q.baseLoop.map(([,], i) => {
            const idx = i % tc.corners.length;
            const c3 = tc.corners3D?.[idx];
            if (c3) return new THREE.Vector3(c3.x, c3.y + lift, c3.z);
            const [nfx, nfz] = tc.corners[idx];
            const w = this.cellPos(nfx, nfz, roof + lift);
            return new THREE.Vector3(w.x, w.y, w.z);
          });
        }
      }
      if (pts3) syncPropRibbon(this, q, pts3, offX, offY);
    }
  },

  _clearJumpHighlights() {
    if (!this._moveJumpHl) return;
    for (const mesh of this._moveJumpHl.children) {
      mesh.geometry?.dispose?.();
      if (mesh === this._terrainRibbonMesh) mesh.material?.dispose?.();
    }
    this._moveJumpHl.clear();
    if (this._propQuads) this._propQuads.clear();
    this._terrainRibbonMesh = null;
    this._terrainFillMat?.dispose?.();
    this._terrainFillMat = null;
    this._terrainFillMatJump = null;
  },

  /** Одна белая лента в `_moveHl` (renderOrder outline, без raycast). */
  _addMoveHlMesh(geo, mat, order = OVERLAY_ORDER.outline) {
    const mesh = this._addZoneMesh(geo, mat, order);
    this._moveHl.add(mesh);
    return mesh;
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
    if (opts.externalZone && zone && zone.type === 'cells' && !zone.ruleCore) return;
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
    const sortedKeys = (arr) => (arr || []).slice().sort().join('|');
    const pc = zone?.platformCosts;
    const pcPart = pc && pc.size
      ? [...pc.entries()].map(([k, v]) => `${k}:${v.ap.toFixed(2)}:${v.mode?.[0] || 'w'}`).sort().join(';')
      : '';
    const gridStamp = getSmoothGrid(this.world)
      ? (this.world?._coreHeightGrid?.ver ?? 'L')
      : 'n';
    const key = `${zonePart}#j:${sortedKeys(jumpKeys)}#c:${sortedKeys(climbKeys)}#pc:${pcPart}#t:${zone?.terrain ? 1 : 0}#w:${sortedKeys(zone?.walkKeys)}#gv:${gridStamp}`;
    this._moveHlSet = new Set(hoverKeys || []);
    this._moveJumpKeys = jumpKeys || [];
    this._moveClimbKeys = climbKeys || [];
    this._movePlatformCosts = pc || null;
    this._terrainZone = !!zone?.terrain;
    this._zoneWalkKeys = zone?.walkKeys || null;
    this._lastZone = zone || null;
    if (key === this._moveHlKey) return;
    try {
      this._rebuildMoveHighlight(zone, key, jumpKeys, climbKeys);
    } catch (err) {
      console.error('moveHighlight rebuild failed:', err);
      this._clearMoveHighlight();
      this._moveHlKey = null;
    }
  },

  // Уровни цены (вариант A): 0 = ≤1 АП (ярко), 1 = ≤2 АП, 2 = дальше — приглушение.
  _platformTier(ap) { return ap <= 1.01 ? 0 : (ap <= 2.01 ? 1 : 2); },

  _moveHighlightMaterials(jumpStyle, tier = 0) {
    if (!this._moveHlMats || this._moveHlStyleJump !== jumpStyle) {
      this._moveHlMats?.forEach((m) => m?.dispose?.());
      this._moveWalkFillMats?.forEach((m) => m?.dispose?.());
      const line = 0xffffff;
      const fill = 0xffffff;
      const lineOp = jumpStyle ? 0.72 : 0.9;
      const fillOp = jumpStyle ? 0.11 : 0.17;
      const dims = [1, 0.55, 0.32];
      this._moveHlMats = dims.map((d) => new THREE.MeshBasicMaterial({ color: line, transparent: true, opacity: lineOp * d, depthWrite: false }));
      // Заливка — unlit Basic: стабильный белый вне света/теней (Lambert-эксперимент отозван).
      this._moveWalkFillMats = dims.map((d) => new THREE.MeshBasicMaterial({
        color: fill, transparent: true, opacity: fillOp * d, depthWrite: false, depthTest: true, side: THREE.DoubleSide,
      }));
      this._moveHlMat = this._moveHlMats[0];
      this._moveWalkFillMat = this._moveWalkFillMats[0];
      this._moveHlStyleJump = jumpStyle;
    }
    const t = Math.min(2, Math.max(0, tier));
    return { line: this._moveHlMats[t], fill: this._moveWalkFillMats[t] };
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
      // Большая белая окружность (открытая площадка / конверт прыжка): кольцо 7 см.
      const shape = new THREE.Shape();
      shape.absarc(0, 0, zone.r + 0.035, 0, Math.PI * 2, false);
      const hole = new THREE.Path();
      hole.absarc(0, 0, zone.r - 0.035, 0, Math.PI * 2, true);
      shape.holes.push(hole);
      geo = new THREE.ShapeGeometry(shape, 64);
      geo.rotateX(-Math.PI / 2);
      const cellTop = walkRibbonHeight(this.world.get(Math.round(zone.cx), Math.round(zone.cy)));
      const lift = (zone.jumpRing ? Math.max(cellTop, zone.originZ || 0) : cellTop) + OVERLAY_LIFT.outlineRibbon;
      const p = this.cellPos(zone.cx, zone.cy, lift);
      geo.translate(p.x, p.y, p.z);
      if (!zone.jumpRing) this._rebuildWalkZoneFillDisc(zone.cx, zone.cy, zone.r);
    }
    if (geo) this._addMoveHlMesh(geo, this._moveHlMat);
    this._rebuildPlatformHighlights(jumpKeys, climbKeys, zone?.walkKeys);

    const renderPath = loops.length
      ? 'loops'
      : (zone.type === 'circle' ? 'circle' : 'core-empty-loops');
    zoneDebugPush('zone:render', {
      renderPath,
      loopsFrom: loops.length ? (zone.loops?.length ? 'snapshot' : (zone.ruleCore ? 'buildZoneOutline' : 'unknown')) : 'none',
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

  /** Лёгкая заливка внутри внешнего контура зоны хода (как у прыжковых площадок). */
  _rebuildWalkZoneFill(loops) {
    this._clearWalkZoneFill();
    if (!loops?.length || !this._moveWalkFillMat) return;
    const tris = triangulateFill(loops);
    if (!tris.length) return;
    const lift = FLOOR_TOP_M + OVERLAY_LIFT.flatWalkFill;
    const pos = [];
    for (const tri of tris) {
      for (const p of tri) {
        const c = this.cellPos(p[0], p[1], lift);
        pos.push(c.x, c.y, c.z);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    this._moveWalkFill = this._addMoveHlMesh(geo, this._moveWalkFillMat, 5);
  },

  _rebuildWalkZoneFillDisc(cx, cy, r) {
    this._clearWalkZoneFill();
    if (!this._moveWalkFillMat || !Number.isFinite(r) || r <= 0) return;
    const acx = Math.round(cx), acy = Math.round(cy);
    const lift = walkRibbonHeight(this.world.get(acx, acy)) + OVERLAY_LIFT.flatWalkFill;
    const geo = new THREE.CircleGeometry(r, 48);
    geo.rotateX(-Math.PI / 2);
    const mesh = this._addMoveHlMesh(geo, this._moveWalkFillMat, 5);
    mesh.position.copy(this.cellPos(acx, acy, lift));
    this._moveWalkFill = mesh;
  },

  /** Заливка + белая лента по контуру в координатах поля (как зона ходьбы). */
  _addBoardZoneHighlight(loop, liftY, parent, tier = 0) {
    if (!loop?.length || loop.length < 3 || !parent) return { fill: null, ribbon: null, fieldVerts: [] };
    const tierMats = this._moveHighlightMaterials(!!this._moveHighlightJump, tier);
    const contour = loop.map((p) => new THREE.Vector2(p[0], p[1]));
    if (signedArea(loop) < 0) contour.reverse();
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    let fill = null;
    const fieldVerts = [];
    if (tris.length) {
      const fpos = [];
      for (const t of tris) {
        for (const idx of t) {
          const p = contour[idx];
          fieldVerts.push([p.x, p.y]);
          const c = this.cellPos(p.x, p.y, liftY);
          fpos.push(c.x, c.y, c.z);
        }
      }
      const fillGeo = new THREE.BufferGeometry();
      fillGeo.setAttribute('position', new THREE.Float32BufferAttribute(fpos, 3));
      fill = this._addZoneMesh(fillGeo, tierMats.fill, OVERLAY_ORDER.platformFill);
      parent.add(fill);
    }
    const ribbonGeo = this._ribbonGeometry([loop], 0.05, liftY + OVERLAY_LIFT.ribbonAboveFill);
    let ribbon = null;
    if (ribbonGeo) {
      ribbon = this._addZoneMesh(ribbonGeo, tierMats.line, OVERLAY_ORDER.platformRibbon);
      parent.add(ribbon);
    }
    return { fill, ribbon, fieldVerts };
  },

  /** Контур и заливка на jumpable/climb-клетках; на рельефе — лента + заливка walk-области. */
  _rebuildPlatformHighlights(jumpKeys, climbKeys, walkKeys = null) {
    this._clearJumpHighlights();
    const keys = [...(walkKeys || []), ...(climbKeys || []), ...(jumpKeys || [])];
    if (!keys.length) return;
    const fillLift = OVERLAY_LIFT.fill;
    if (this._terrainZone && walkKeys?.length) {
      this._addTerrainWalkOutline(walkKeys, fillLift);
      this._addTerrainWalkFill(walkKeys, fillLift);
    }
    // Квады в режиме ходьбы на рельефе выключены (флаг для опытов).
    const walkQuadsEnabled = false;
    if (this._terrainZone && !this._moveHighlightJump && !walkQuadsEnabled) return;
    for (const key of new Set(keys)) {
      const [sx, sy] = key.split(',');
      const x = Number(sx), y = Number(sy);
      const tile = this._tileAtCell(x, y);
      if (!tile) continue;
      if (!walkKeys?.includes(key)
        && !shouldHighlightPlatform(key, tile, this._moveJumpKeys, this._moveClimbKeys)) continue;
      const cellElev = this.world.get(x, y)?.elevM || 0;
      if (cellElev <= 0 && platformSurfaceM(tile) <= FLOOR_TOP_M + 0.02) continue;
      const cost = this._movePlatformCosts?.get(key);
      const tier = cost ? this._platformTier(cost.ap) : 0;
      const cell = this.world.get(x, y);
      if (cell && liquidKindAt(cell)) continue;
      const cover = this._propCoverAt(x, y);
      if (cover) {
        const e = this._propBodies?.entryOf(cover.oid);
        const topCorners = e ? this._propTopCorners(e) : null;
        const loop = topCorners ? topCorners.corners : [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
        const m = this._addBoardZoneHighlight(loop, cover.roof + fillLift, this._moveJumpHl, tier);
        if (m) {
          this._propQuads.set(cover.oid, {
            fill: m.fill, ribbon: m.ribbon, fieldVerts: m.fieldVerts,
            baseLoop: loop, x, y, fillLift, flatRoof: true,
            isPropTop: !!topCorners,
          });
        }
        continue;
      }
      if (cell && !cell.tile?.solid && getSmoothGrid(this.world)) {
        const tierMats = this._moveHighlightMaterials(!!this._moveHighlightJump, tier);
        this._addTerrainFlushQuad(x, y, fillLift, tierMats.fill);
        continue;
      }
      const spec = platformSpec(tile);
      const liftY = platformSurfaceM(tile) + cellElev + fillLift;
      const loop = platformLoop(x, y, spec);
      const liveProp = cell?.oid != null ? this._propBodies?.entryOf(cell.oid) : null;
      const meshes = this._addBoardZoneHighlight(loop, liftY, this._moveJumpHl, tier);
      if (liveProp && meshes) {
        const tc = liveProp.body ? this._propTopCorners(liveProp) : null;
        const usePropTop = tc && tc.topDot >= 0.9;
        const cornerMap = usePropTop ? this.qFieldCornerMap(meshes.fieldVerts, tc.corners) : null;
        this._propQuads.set(cell.oid, {
          fill: meshes.fill, ribbon: meshes.ribbon, fieldVerts: meshes.fieldVerts,
          baseLoop: usePropTop ? tc.corners : loop, x, y, fillLift,
          isPropTop: usePropTop, cornerMap,
        });
      }
    }
    this._syncPropQuads();
  },

  /** Мягкая заливка walk-области = триангуляция сглаженного контура (та же граница, что у ленты). */
  _addTerrainWalkFill(walkKeys, fillLift = OVERLAY_LIFT.fill) {
    const loops = this._terrainWalkLoops(walkKeys);
    if (!loops.length) return;
    const groundAt = this._makeGroundSampler(new Set(walkKeys));
    const liftAt = (px, py) => groundAt(px, py) + fillLift;
    let tris = [];
    try {
      tris = triangulateFill(loops);
    } catch (err) {
      console.warn('zone fill triangulation skipped:', err?.message || err);
    }
    if (!tris.length) return;
    const pos = [];
    for (const tri of tris) {
      // Драпировка: длинные хорды срезают горб рельефа — разбиение до 0.55 м.
      const pts = drapeTriangle(tri[0], tri[1], tri[2], liftAt);
      for (let i = 0; i < pts.length; i += 9) {
        if (this._triNearVertical(pts, i)) continue;
        for (let k = 0; k < 9; k += 3) {
          const cc = this.cellPos(pts[i + k], pts[i + k + 1], pts[i + k + 2]);
          pos.push(cc.x, cc.y, cc.z);
        }
      }
    }
    if (!pos.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    const jumpStyle = !!this._moveHighlightJump;
    if (!this._terrainFillMat || this._terrainFillMatJump !== jumpStyle) {
      this._terrainFillMat?.dispose?.();
      this._terrainFillMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: jumpStyle ? 0.11 : 0.17,
        depthWrite: false,
        depthTest: true,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: OVERLAY_POLYGON_OFFSET.factor,
        polygonOffsetUnits: OVERLAY_POLYGON_OFFSET.units,
      });
      this._terrainFillMatJump = jumpStyle;
    }
    this._moveJumpHl.add(this._addZoneMesh(geo, this._terrainFillMat, OVERLAY_ORDER.fill));
  },

  /** Почти вертикальный подтреугольник заливки (грань стены) — не отображать (допуск tiltDeg). */
  _triNearVertical(pts, i, tiltDeg = 3) {
    const ux = pts[i + 3] - pts[i], uy = pts[i + 4] - pts[i + 1], uh = pts[i + 5] - pts[i + 2];
    const vx = pts[i + 6] - pts[i], vy = pts[i + 7] - pts[i + 1], vh = pts[i + 8] - pts[i + 2];
    const nx = uy * vh - uh * vy;
    const ny = uh * vx - ux * vh;
    const nh = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nh);
    if (len < 1e-9) return true;
    return Math.abs(nh) / len <= Math.sin((tiltDeg * Math.PI) / 180);
  },

  /** Петли границы walk-области → плавная дуга: marching squares → 256 точек → low-pass (6 гармоник). */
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
      .filter((l) => Math.abs(signedArea(l)) > 0.05);
  },

  /** Белая лента по сглаженному контуру walk-области; высоты — по отрисованной поверхности. */
  _addTerrainWalkOutline(walkKeys, fillLift = 0.012) {
    const loops = this._terrainWalkLoops(walkKeys);
    if (!loops.length) return;
    const groundAt = this._makeGroundSampler(new Set(walkKeys));
    const liftAt = (px, py) => {
      const h = groundAt(px, py) + fillLift + OVERLAY_LIFT.terrainOutlineDelta;
      return Number.isFinite(h) ? h : FLOOR_TOP_M + OVERLAY_LIFT.terrainOutlineDelta;
    };
    const geo = this._ribbonGeometry(loops, 0.05, liftAt);
    const lineMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: this._moveHighlightJump ? 0.72 : 0.9,
      depthWrite: false,
    });
    const mesh = this._addZoneMesh(geo, lineMat, OVERLAY_ORDER.outline);
    this._moveJumpHl.add(mesh);
    this._terrainRibbonMesh = mesh;
  },

  /** Квад пола вровень со сглаженной поверхностью рельефа (склоны — наклонные). */
  _addTerrainFlushQuad(x, y, lift, material, renderOrder = OVERLAY_ORDER.flushQuad) {
    const grid = getSmoothGrid(this.world);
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
    if (pos.some((v) => !Number.isFinite(v))) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.computeBoundingSphere();
    this._moveJumpHl.add(this._addZoneMesh(geo, material, renderOrder));
  },

  /** Точка внутри замкнутых полилиний (even-odd, координаты поля). */
  _pointInLoops(px, py, loops) {
    let inside = false;
    for (const pts of loops) if (pointInLoop([px, py], pts)) inside = !inside;
    return inside;
  },
};
