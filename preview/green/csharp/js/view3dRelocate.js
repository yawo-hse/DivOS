// =============================================================
// DivOS — BoardView: перемещение объекта (relocate): призрак, кольцо, подтверждение.
// Функции-модуль (пункт 3, вариант A): экспорт — функции (view, ...).
// Делегаты с прежними именами — методы BoardView в js/view3d.js.
// Контракт — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { CELL_M } from './scale.js';
import { OVERLAY_LIFT, OVERLAY_ORDER } from './boardGeom.js?v=dev-green-196';
import { getSmoothGrid } from './terrainSmooth.js?v=dev-green-196';
import { RELOCATE_M, relocateFloorLoops, relocateRingRadius, spellZ } from './castZone.js';
import { disposeObject, createOverlayMesh, boardOffset } from './view3dShared.js';

  /** Радиус сферы «Перестановки», м: мета ядра (spells.relocate.range) первична;
   *  RELOCATE_M — фолбэк до прихода меты (headless/ранние кадры). */
export function _relocateRange(view) {
  const r = view.world?.meta?.spells?.['relocate']?.range;
  return Number.isFinite(r) && r > 0 ? r : RELOCATE_M;
}

  /**
   * Взять предмет (клик по пропу с выбранным заклинанием). pick: {oid, x, y}.
   * Тело становится кинематическим; возвращает true, если перенос начался.
   */
export function relocateStart(view, pick) {
  if (!pick?.oid || view._relocate) return false;
  const sys = view._ensurePropBodies();
  if (!sys) return false;
  view._syncPropBodyList();
  const held = sys.hold(pick.oid);
  if (!held) return false;
  const { offX, offY } = boardOffset(view.world);
  view._relocate = {
    oid: pick.oid,
    srcFx: held.x / CELL_M + offX, srcFy: held.z / CELL_M + offY, srcFz: held.y,
    h: held.y,
    aimFx: held.x / CELL_M + offX, aimFy: held.z / CELL_M + offY,
    sx: null, sy: null,
  };
  view._relocateEnsureGroup();
  return true;
}

  /** Мышь: горизонталь приземления (луч на горизонтальной плоскости высоты h). */
export function relocateAim(view, sx, sy) {
  const r = view._relocate;
  if (!r) return;
  r.sx = sx; r.sy = sy;
  view.raycaster.setFromCamera({ x: (sx / (view.canvas?.clientWidth || 1)) * 2 - 1, y: -(sy / (view.canvas?.clientHeight || 1)) * 2 + 1 }, view.camera);
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -r.h);
  const hit = view.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  if (!hit) return;
  const w = view.world.w, h = view.world.h;
  const { offX, offY } = boardOffset(view.world);
  r.aimFx = THREE.MathUtils.clamp(hit.x / CELL_M + offX, -0.5, w - 0.5);
  r.aimFy = THREE.MathUtils.clamp(hit.z / CELL_M + offY, -0.5, h - 0.5);
  view._relocateUpdateGhost();
}

  /** Q (ниже) / E (выше): шаг высоты, м; затем повторный луч на новой плоскости. */
export function relocateHeightDelta(view, d) {
  const r = view._relocate;
  if (!r) return;
  r.h = THREE.MathUtils.clamp(r.h + d, 0.15, 12);
  if (r.sx != null) view.relocateAim(r.sx, r.sy);
  else view._relocateUpdateGhost();
}

  /** Сфера достижимости: центр — точка взятия; радиус — Range заклинания. */
export function relocateInfo(view) {
  const r = view._relocate;
  if (!r) return null;
  const dx = r.aimFx - r.srcFx, dy = r.aimFy - r.srcFy, dz = r.h - r.srcFz;
  return { dist: Math.hypot(dx, dy, dz), fx: r.aimFx, fy: r.aimFy, h: r.h };
}

  /**
   * Подтверждение (второй клик): точка клампится в сферу Range, тело
   * отпускается — честное падение. Возвращает команду ядру или null.
   */
export function relocateConfirm(view, reachM = null) {
  const r = view._relocate;
  if (!r) return null;
  const REACH_M = reachM ?? view._relocateRange();
  const info = view.relocateInfo();
  let fx = info.fx, fy = info.fy, fz = r.h;
  if (info.dist > REACH_M) {
    const k = REACH_M / info.dist;
    fx = r.srcFx + (fx - r.srcFx) * k;
    fy = r.srcFy + (fy - r.srcFy) * k;
    fz = r.srcFz + (fz - r.srcFz) * k;
  }
  const sys = view._propBodies;
  const { offX, offY } = boardOffset(view.world);
  sys.release(r.oid, (fx - offX) * CELL_M, fz, (fy - offY) * CELL_M);
  const cmd = {
    oid: r.oid,
    fx: Math.round(fx * 1000) / 1000, fy: Math.round(fy * 1000) / 1000, fz: Math.round(fz * 1000) / 1000,
    sx: Math.round(r.srcFx * 1000) / 1000, sy: Math.round(r.srcFy * 1000) / 1000, sz: Math.round(r.srcFz * 1000) / 1000,
  };
  view._relocateClear();
  return cmd;
}

  /** Отказ ядра/отмена: предмет возвращается в точку взятия. */
export function relocateAbort(view) {
  const r = view._relocate;
  if (!r) return;
  const sys = view._propBodies;
  const { offX, offY } = boardOffset(view.world);
  if (sys) {
    sys.hold(r.oid);
    sys.release(r.oid, (r.srcFx - offX) * CELL_M, r.srcFz, (r.srcFy - offY) * CELL_M);
  }
  view._relocateClear();
}

export function _relocateEnsureGroup(view) {
  if (!view._relocateGroup) {
    // PR11: вместо wireframe-сферы — контур сферы 9 м у пола (по рельефу)
    // и кольцо сечения на высоте призрака (children[0] — группа лент).
    const sphere = new THREE.Group();
    const ghost = createOverlayMesh(
      new THREE.BoxGeometry(0.86, 0.86, 0.86),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false }),
      OVERLAY_ORDER.relocate,
    );
    const group = new THREE.Group();
    group.add(sphere, ghost);
    group.visible = false;
    view.scene.add(group);
    view._relocateGroup = group;
  }
  view._relocateGroup.visible = true;
  const w = view.world.w, h = view.world.h;
  const r = view._relocate;
  // Контур у пола: точки рельефа в 9 м (3D) от точки взятия — та же формула,
  // что у зоны каста (js/castZone.js); строится раз на взятие.
  const floor = view._relocateGroup.children[0];
  floor.children.slice().forEach((m) => disposeObject(m, floor));
  const grid = getSmoothGrid(view.world);
  const loops = relocateFloorLoops({ fx: r.srcFx, fy: r.srcFy, fz: r.srcFz }, w, h, grid, view._relocateRange());
  if (loops.length) {
    floor.add(createOverlayMesh(
      view._ribbonGeometry(loops, 0.045, (px, py) => spellZ(grid, px, py) + OVERLAY_LIFT.castZoneRibbon),
      new THREE.MeshBasicMaterial({ color: 0x8fd0ff, transparent: true, opacity: 0.85, depthWrite: false }),
      OVERLAY_ORDER.relocate,
    ));
  }
  view._relocateRingKey = '';
  view._relocateUpdateGhost();
}

export function _relocateUpdateGhost(view) {
  if (!view._relocateGroup || !view._relocate) return;
  const { offX, offY } = boardOffset(view.world);
  const r = view._relocate;
  const info = view.relocateInfo();
  const ghost = view._relocateGroup.children[1];
  ghost.position.set((r.aimFx - offX) * CELL_M, r.h, (r.aimFy - offY) * CELL_M);
  const ok = info.dist <= view._relocateRange() + 0.001;
  ghost.material.color.set(ok ? 0xffffff : 0xff5a4a);
  view._relocateSyncRing(r);
  // Призрак поворачивается за телом (куб/бочка — упрощённый куб).
  const pose = view._propBodies?.pose(r.oid);
  if (pose?.quat) ghost.quaternion.set(pose.quat.x, pose.quat.y, pose.quat.z, pose.quat.w);
}

  /** Кольцо сечения сферы Range на высоте призрака (где он может висеть на этой высоте). */
export function _relocateSyncRing(view, r) {
  const rad = relocateRingRadius({ fz: r.srcFz }, r.h, view._relocateRange());
  const key = `${rad.toFixed(3)}|${r.h.toFixed(3)}`;
  if (key === view._relocateRingKey) return;
  view._relocateRingKey = key;
  const group = view._relocateGroup;
  if (view._relocateRing) { disposeObject(view._relocateRing, group); view._relocateRing = null; }
  if (!(rad > 0.05)) return;
  const { offX, offY } = boardOffset(view.world);
  const ring = createOverlayMesh(
    new THREE.RingGeometry(Math.max(0, rad - 0.03), rad + 0.03, 96),
    new THREE.MeshBasicMaterial({ color: 0x8fd0ff, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }),
    OVERLAY_ORDER.relocate,
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set((r.srcFx - offX) * CELL_M, r.h, (r.srcFy - offY) * CELL_M);
  group.add(ring);
  view._relocateRing = ring;
}

export function _relocateClear(view) {
  view._relocate = null;
  if (view._relocateGroup) view._relocateGroup.visible = false;
}
