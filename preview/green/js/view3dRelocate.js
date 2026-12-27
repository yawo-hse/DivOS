// =============================================================
// DivOS — BoardView: перемещение объекта (relocate): призрак, кольцо, подтверждение.
// Mixin, вынесен из монолита js/view3d.js дословно (имена и this прежние):
// view3d.js подмешивает объект в BoardView.prototype через Object.assign.
// Контракт экстракции — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { CELL_M } from './scale.js';
import { OVERLAY_LIFT, OVERLAY_ORDER } from './boardGeom.js?v=dev-green-189';
import { getSmoothGrid } from './terrainSmooth.js?v=dev-green-189';
import { RELOCATE_M, relocateFloorLoops, relocateRingRadius, spellZ } from './castZone.js';
import { disposeObject } from './view3dShared.js';

export const relocateMethods = {
  /** Радиус сферы «Перестановки», м: мета ядра (spells.relocate.range) первична;
   *  RELOCATE_M — фолбэк до прихода меты (headless/ранние кадры). */
  _relocateRange() {
    const r = this.world?.meta?.spells?.['relocate']?.range;
    return Number.isFinite(r) && r > 0 ? r : RELOCATE_M;
  },

  /**
   * Взять предмет (клик по пропу с выбранным заклинанием). pick: {oid, x, y}.
   * Тело становится кинематическим; возвращает true, если перенос начался.
   */
  relocateStart(pick) {
    if (!pick?.oid || this._relocate) return false;
    const sys = this._ensurePropBodies();
    if (!sys) return false;
    this._syncPropBodyList();
    const held = sys.hold(pick.oid);
    if (!held) return false;
    const w = this.world.w, h = this.world.h;
    const off = (w - 1) / 2, offY = (h - 1) / 2; // Z-ось — свой офсет (неквадратные карты)
    this._relocate = {
      oid: pick.oid,
      srcFx: held.x / CELL_M + off, srcFy: held.z / CELL_M + offY, srcFz: held.y,
      h: held.y,
      aimFx: held.x / CELL_M + off, aimFy: held.z / CELL_M + offY,
      sx: null, sy: null,
    };
    this._relocateEnsureGroup();
    return true;
  },

  /** Мышь: горизонталь приземления (луч на горизонтальной плоскости высоты h). */
  relocateAim(sx, sy) {
    const r = this._relocate;
    if (!r) return;
    r.sx = sx; r.sy = sy;
    this.raycaster.setFromCamera({ x: (sx / (this.canvas?.clientWidth || 1)) * 2 - 1, y: -(sy / (this.canvas?.clientHeight || 1)) * 2 + 1 }, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -r.h);
    const hit = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    if (!hit) return;
    const w = this.world.w, h = this.world.h;
    r.aimFx = THREE.MathUtils.clamp(hit.x / CELL_M + (w - 1) / 2, -0.5, w - 0.5);
    r.aimFy = THREE.MathUtils.clamp(hit.z / CELL_M + (h - 1) / 2, -0.5, h - 0.5);
    this._relocateUpdateGhost();
  },

  /** Q (ниже) / E (выше): шаг высоты, м; затем повторный луч на новой плоскости. */
  relocateHeightDelta(d) {
    const r = this._relocate;
    if (!r) return;
    r.h = THREE.MathUtils.clamp(r.h + d, 0.15, 12);
    if (r.sx != null) this.relocateAim(r.sx, r.sy);
    else this._relocateUpdateGhost();
  },

  /** Сфера достижимости: центр — точка взятия; радиус — Range заклинания. */
  relocateInfo() {
    const r = this._relocate;
    if (!r) return null;
    const dx = r.aimFx - r.srcFx, dy = r.aimFy - r.srcFy, dz = r.h - r.srcFz;
    return { dist: Math.hypot(dx, dy, dz), fx: r.aimFx, fy: r.aimFy, h: r.h };
  },

  /**
   * Подтверждение (второй клик): точка клампится в сферу Range, тело
   * отпускается — честное падение. Возвращает команду ядру или null.
   */
  relocateConfirm(reachM = null) {
    const r = this._relocate;
    if (!r) return null;
    const REACH_M = reachM ?? this._relocateRange();
    const info = this.relocateInfo();
    let fx = info.fx, fy = info.fy, fz = r.h;
    if (info.dist > REACH_M) {
      const k = REACH_M / info.dist;
      fx = r.srcFx + (fx - r.srcFx) * k;
      fy = r.srcFy + (fy - r.srcFy) * k;
      fz = r.srcFz + (fz - r.srcFz) * k;
    }
    const sys = this._propBodies;
    const off = (this.world.w - 1) / 2, offY = (this.world.h - 1) / 2;
    sys.release(r.oid, (fx - off) * CELL_M, fz, (fy - offY) * CELL_M);
    const cmd = {
      oid: r.oid,
      fx: Math.round(fx * 1000) / 1000, fy: Math.round(fy * 1000) / 1000, fz: Math.round(fz * 1000) / 1000,
      sx: Math.round(r.srcFx * 1000) / 1000, sy: Math.round(r.srcFy * 1000) / 1000, sz: Math.round(r.srcFz * 1000) / 1000,
    };
    this._relocateClear();
    return cmd;
  },

  /** Отказ ядра/отмена: предмет возвращается в точку взятия. */
  relocateAbort() {
    const r = this._relocate;
    if (!r) return;
    const sys = this._propBodies;
    const off = (this.world.w - 1) / 2, offY = (this.world.h - 1) / 2;
    if (sys) {
      sys.hold(r.oid);
      sys.release(r.oid, (r.srcFx - off) * CELL_M, r.srcFz, (r.srcFy - offY) * CELL_M);
    }
    this._relocateClear();
  },

  _relocateEnsureGroup() {
    if (!this._relocateGroup) {
      // PR11: вместо wireframe-сферы — контур сферы 9 м у пола (по рельефу)
      // и кольцо сечения на высоте призрака (children[0] — группа лент).
      const sphere = new THREE.Group();
      const ghost = new THREE.Mesh(
        new THREE.BoxGeometry(0.86, 0.86, 0.86),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false }),
      );
      ghost.renderOrder = OVERLAY_ORDER.relocate;
      ghost.raycast = () => {};
      const group = new THREE.Group();
      group.add(sphere, ghost);
      group.visible = false;
      this.scene.add(group);
      this._relocateGroup = group;
    }
    this._relocateGroup.visible = true;
    const w = this.world.w, h = this.world.h;
    const off = (w - 1) / 2;
    const r = this._relocate;
    // Контур у пола: точки рельефа в 9 м (3D) от точки взятия — та же формула,
    // что у зоны каста (js/castZone.js); строится раз на взятие.
    const floor = this._relocateGroup.children[0];
    floor.children.slice().forEach((m) => disposeObject(m, floor));
    const grid = getSmoothGrid(this.world);
    const loops = relocateFloorLoops({ fx: r.srcFx, fy: r.srcFy, fz: r.srcFz }, w, h, grid, this._relocateRange());
    if (loops.length) {
      const m = new THREE.Mesh(
        this._ribbonGeometry(loops, 0.045, (px, py) => spellZ(grid, px, py) + OVERLAY_LIFT.castZoneRibbon),
        new THREE.MeshBasicMaterial({ color: 0x8fd0ff, transparent: true, opacity: 0.85, depthWrite: false }),
      );
      m.renderOrder = OVERLAY_ORDER.relocate;
      m.raycast = () => {};
      floor.add(m);
    }
    this._relocateRingKey = '';
    this._relocateUpdateGhost();
  },

  _relocateUpdateGhost() {
    if (!this._relocateGroup || !this._relocate) return;
    const w = this.world.w, h = this.world.h;
    const off = (w - 1) / 2;
    const r = this._relocate;
    const info = this.relocateInfo();
    const ghost = this._relocateGroup.children[1];
    ghost.position.set((r.aimFx - off) * CELL_M, r.h, (r.aimFy - (h - 1) / 2) * CELL_M);
    const ok = info.dist <= this._relocateRange() + 0.001;
    ghost.material.color.set(ok ? 0xffffff : 0xff5a4a);
    this._relocateSyncRing(r);
    // Призрак поворачивается за телом (куб/бочка — упрощённый куб).
    const pose = this._propBodies?.pose(r.oid);
    if (pose?.quat) ghost.quaternion.set(pose.quat.x, pose.quat.y, pose.quat.z, pose.quat.w);
  },

  /** Кольцо сечения сферы Range на высоте призрака (где он может висеть на этой высоте). */
  _relocateSyncRing(r) {
    const rad = relocateRingRadius({ fz: r.srcFz }, r.h, this._relocateRange());
    const key = `${rad.toFixed(3)}|${r.h.toFixed(3)}`;
    if (key === this._relocateRingKey) return;
    this._relocateRingKey = key;
    const group = this._relocateGroup;
    if (this._relocateRing) { disposeObject(this._relocateRing, group); this._relocateRing = null; }
    if (!(rad > 0.05)) return;
    const w = this.world.w, h = this.world.h;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(Math.max(0, rad - 0.03), rad + 0.03, 96),
      new THREE.MeshBasicMaterial({ color: 0x8fd0ff, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set((r.srcFx - (w - 1) / 2) * CELL_M, r.h, (r.srcFy - (h - 1) / 2) * CELL_M);
    ring.renderOrder = OVERLAY_ORDER.relocate;
    ring.raycast = () => {};
    group.add(ring);
    this._relocateRing = ring;
  },

  _relocateClear() {
    this._relocate = null;
    if (this._relocateGroup) this._relocateGroup.visible = false;
  },
};
