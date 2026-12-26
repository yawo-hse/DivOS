// =============================================================
// DivOS — BoardView: зона каста и линия прицела (лента по честной геометрии).
// Mixin, вынесен из монолита js/view3d.js дословно (имена и this прежние):
// view3d.js подмешивает объект в BoardView.prototype через Object.assign.
// Контракт экстракции — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { FLOOR_TOP_M } from './scale.js';
import { walkRibbonHeight } from './boardGeom.js?v=dev-green-154';
import { getSmoothGrid } from './terrainSmooth.js?v=dev-green-154';
import { castZoneLoops, spellGeoAxis, spellGeoLoops, spellZ } from './castZone.js';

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
        lift = (t ? walkRibbonHeight(t) : FLOOR_TOP_M) + 0.12;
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
  _syncCastZone(zone, color) {
    const w = this.world?.w || 0, h = this.world?.h || 0;
    // Рельеф — та же сетка углов ядра, по которой C# считает высоту точки
    // (Surface.HeightAt ↔ renderedSurfaceY): контур = правило PlanCast.
    const grid = getSmoothGrid(this.world);
    const gridKey = grid ? `${this.world._coreGridVer ?? ''}|${this.world._smoothGridSig?.length ?? ''}|${grid.w}x${grid.h}` : 'flat';
    const key = zone
      ? `${zone.cx.toFixed(3)},${zone.cy.toFixed(3)},${zone.r},${(zone.z ?? 0).toFixed(3)},${color},${w},${h},${gridKey}`
      : '';
    if (key === this._castZoneKey) return;
    this._castZoneKey = key;
    if (this._castZoneMesh) {
      this.scene.remove(this._castZoneMesh);
      this._castZoneMesh.geometry.dispose();
      this._castZoneMesh.material.dispose();
      this._castZoneMesh = null;
    }
    const loops = castZoneLoops(zone, w, h, grid);
    if (!loops.length) return;
    // Лента — по ОТРИСОВАННОМУ рельефу в каждой вершине (точки контура
    // через ≤ 0.11 м): на холмах не ныряет под землю (раньше — ступенчатая
    // высота клетки, дырки на склонах).
    const liftAt = (px, py) => spellZ(grid, px, py) + 0.08;
    const mesh = new THREE.Mesh(
      this._ribbonGeometry(loops, 0.045, liftAt),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    mesh.renderOrder = 6;
    mesh.raycast = () => {};
    this.scene.add(mesh);
    this._castZoneMesh = mesh;
  },

  /**
   * PR9: честная зона эффекта под курсором (Combat.PlanCast → SpellGeo):
   * шар взрыва (disk) — контур по полю «R − dist3» на рельефе; луч (strip) —
   * контур полосы + ось; снаряд-линия (ray) — траектория. Та же геометрия
   * решает в ядре, кого задело (GeoHits) — без клеток.
   */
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
    if (this._aimGeoGroup) {
      this.scene.remove(this._aimGeoGroup);
      this._aimGeoGroup.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
      this._aimGeoGroup = null;
    }
    if (!geo) return;
    const group = new THREE.Group();
    const liftAt = (px, py) => spellZ(grid, px, py) + 0.1;
    const add = (lines, halfW, closed, opacity) => {
      if (!lines.length || !lines.some((l) => l.length >= 2)) return;
      const m = new THREE.Mesh(
        this._ribbonGeometry(lines, halfW, liftAt, closed),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
      );
      m.renderOrder = 7;
      m.raycast = () => {};
      group.add(m);
    };
    add(spellGeoLoops(geo, w, h, grid), 0.055, true, 0.95);
    // Луч/траектория — 3D-отрезок на реальной высоте, не лента по земле.
    const axis = spellGeoAxis(geo);
    if (axis.length >= 2) {
      const pts = axis.map((p) => this.cellPos(p[0], p[1], Number.isFinite(p[2]) ? p[2] : liftAt(p[0], p[1])));
      if (geo.kind === 'ray') {
        const peak = 0.35;
        for (let i = 0; i < pts.length; i++) {
          const t = i / (pts.length - 1);
          pts[i].y += 4 * peak * t * (1 - t);
        }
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
