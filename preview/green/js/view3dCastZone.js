// =============================================================
// DivOS — BoardView: зона каста и линия прицела (лента по честной геометрии).
// Mixin, вынесен из монолита js/view3d.js дословно (имена и this прежние):
// view3d.js подмешивает объект в BoardView.prototype через Object.assign.
// Контракт экстракции — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { FLOOR_TOP_M } from './scale.js';
import { OVERLAY_LIFT, OVERLAY_ORDER, walkRibbonHeight } from './boardGeom.js?v=dev-green-188';
import { getSmoothGrid } from './terrainSmooth.js?v=dev-green-188';
import { castZoneLoops, spellGeoAxis, spellGeoLoops, spellZ } from './castZone.js';
import { disposeObject } from './view3dShared.js';

export const castZoneMethods = {
  /**
   * Лента ~0.1 м вдоль замкнутых полилиний (координаты поля / board).
   */
  _ribbonGeometry(loops, halfW = 0.05, liftAt = null, closed = true) {
    const pos = [];
    const push = (p) => {
      let lift;
      if (liftAt != null) {
        lift = typeof liftAt === 'function' ? liftAt(p[0], p[1]) : liftAt;
      } else {
        const t = this.world.get(Math.floor(p[0]), Math.floor(p[1]));
        lift = (t ? walkRibbonHeight(t) : FLOOR_TOP_M) + OVERLAY_LIFT.outlineRibbon;
      }
      const c = this.cellPos(p[0], p[1], lift);
      pos.push(c.x, c.y, c.z);
    };
    for (const pts of loops) {
      const n = pts.length;
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const a = pts[i], b = pts[(i + 1) % n];
        let dx = b[0] - a[0], dy = b[1] - a[1];
        const len = Math.hypot(dx, dy) || 1;
        dx /= len; dy /= len;
        const ox = -dy * halfW, oy = dx * halfW;
        push([a[0] + ox, a[1] + oy]); push([b[0] + ox, b[1] + oy]); push([b[0] - ox, b[1] - oy]);
        push([a[0] + ox, a[1] + oy]); push([b[0] - ox, b[1] - oy]); push([a[0] - ox, a[1] - oy]);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return geo;
  },

  /**
   * Зона каста: лента по кругу дальности заклинания (Range м от точки
   * стояния — правило Combat.PlanCast), обрезанному картой. Цвет — стихия.
   * Лента лежит у пола (как контур зоны хода) и честно заслоняется стенами.
   */
  _ribbonMesh(loops, halfW, liftAt, color, opacity, order) {
    const m = new THREE.Mesh(
      this._ribbonGeometry(loops, halfW, liftAt),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
    );
    m.renderOrder = order;
    m.raycast = () => {};
    return m;
  },

  _syncCastZone(zone, color) {
    const w = this.world?.w || 0, h = this.world?.h || 0;
    const grid = getSmoothGrid(this.world);
    const gridKey = grid ? `${this.world._coreGridVer ?? ''}|${this.world._smoothGridSig?.length ?? ''}|${grid.w}x${grid.h}` : 'flat';
    const key = zone
      ? `${zone.cx.toFixed(3)},${zone.cy.toFixed(3)},${zone.r},${(zone.z ?? 0).toFixed(3)},${color},${w},${h},${gridKey}`
      : '';
    if (key === this._castZoneKey) return;
    this._castZoneKey = key;
    disposeObject(this._castZoneMesh, this.scene);
    this._castZoneMesh = null;
    const loops = castZoneLoops(zone, w, h, grid);
    if (!loops.length) return;
    const liftAt = (px, py) => spellZ(grid, px, py) + OVERLAY_LIFT.castZoneRibbon;
    this._castZoneMesh = this._ribbonMesh(loops, 0.045, liftAt, color, 0.85, OVERLAY_ORDER.outline);
    this.scene.add(this._castZoneMesh);
  },

  _syncAimGeo(geo, color) {
    const w = this.world?.w || 0, h = this.world?.h || 0;
    const grid = getSmoothGrid(this.world);
    const gridKey = grid ? `${this.world._coreGridVer ?? ''}|${grid.w}x${grid.h}` : 'flat';
    const f = (v) => (Number.isFinite(v) ? v.toFixed(3) : '-');
    const key = geo
      ? `${geo.kind}|${f(geo.x0)},${f(geo.y0)},${f(geo.z0)}|${f(geo.x1)},${f(geo.y1)}|${f(geo.r)}|${color}|${w}x${h}|${gridKey}`
      : '';
    if (key === this._aimGeoKey) return;
    this._aimGeoKey = key;
    disposeObject(this._aimGeoGroup, this.scene);
    this._aimGeoGroup = null;
    if (!geo) return;
    const group = new THREE.Group();
    const liftAt = (px, py) => spellZ(grid, px, py) + OVERLAY_LIFT.aimGeoRibbon;
    const loops = spellGeoLoops(geo, w, h, grid);
    if (loops.some((l) => l.length >= 2)) {
      group.add(this._ribbonMesh(loops, 0.055, liftAt, color, 0.95, OVERLAY_ORDER.aimGeo));
    }
    const axis = spellGeoAxis(geo);
    if (axis.length >= 2) {
      const pts = axis.map((p) => this.cellPos(p[0], p[1], Number.isFinite(p[2]) ? p[2] : liftAt(p[0], p[1])));
      if (geo.kind === 'ray') {
        const peak = 0.35;
        for (let i = 0; i < pts.length; i++) pts[i].y += 4 * peak * (i / (pts.length - 1)) * (1 - i / (pts.length - 1));
      }
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 }),
      );
      line.raycast = () => {};
      group.add(line);
    }
    if (geo.kind === 'disk' && geo.r > 0) {
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(geo.r, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false }),
      );
      dome.position.copy(this.cellPos(geo.x0, geo.y0, geo.z0 ?? 0.05));
      dome.raycast = () => {};
      group.add(dome);
    }
    if (!group.children.length) return;
    this.scene.add(group);
    this._aimGeoGroup = group;
  },
};
