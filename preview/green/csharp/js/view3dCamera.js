// =============================================================
// DivOS — BoardView: камера (режимы, следование, панорама/зум/орбита, проекция).
// Функции-модуль (пункт 3, вариант A): экспорт — функции (view, ...).
// Делегаты с прежними именами — устанавливаются на BoardView.prototype
// в js/view3d.js по экспортам модуля (DELEGATE_MODULES).
// Контракт — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { actorHeightM, eyeHeightM, FLOOR_TOP_M } from './scale.js';
import { tuneValue } from './tuning.js';

  /** Живые параметры камеры из панели тюнинга (перечитываются при смене). */
export function _syncCameraTuning(view) {
  const base = tuneValue('visual.camera.baseDistance');
  const follow = tuneValue('visual.camera.followDist');
  const fp = tuneValue('visual.camera.fovFirst');
  const pitch = tuneValue('visual.camera.pitchTactical');
  const seen = view._camTune;
  if (!seen) {
    view._camTune = { base, follow, fp, pitch };
    return;
  }
  if (seen.base !== base) { seen.base = base; view.baseDistance = base; }
  if (seen.follow !== follow) { seen.follow = follow; view.followDist = follow; }
  if (seen.fp !== fp) { seen.fp = fp; view.fpFov = fp; }
  if (seen.pitch !== pitch) { seen.pitch = pitch; view.pitch0 = pitch; }
}


export function setMode(view, mode) {
  view.mode = mode === 'first' || mode === 'third' ? mode : 'tactical';
  view.yawDrag = 0;
  view.pitchDrag = 0;
  // При входе в 1-е/3-е лицо подставим текущее направление героя, чтобы
  // не было рывка из старого угла — сглаживание начинается с правильного
  // значения и плавно следует за последующим изменением facing (ходьба).
  if (view.mode === 'first' || view.mode === 'third') {
    view._smoothFacingYaw = view._facingAngle(view.follow?.facing ?? 0);
    view._smoothFacingStale = false;
  }
  view._syncVista();
  view.syncCamera();
}

  // Плоские спрайты гор смотрят в камеру и в виде сверху выглядят как карточки.
export function _syncVista(view) {
  if (view._overheadMountains) view._overheadMountains.visible = view.mode !== 'tactical';
}

export function _followPoint(view) {
  const a = view.follow;
  if (!a) return null;
  const p = a.renderPos?.() || { x: a.x, y: a.y, z: a.z || 0 };
  return { x: p.x, y: p.y, z: p.z || 0, facing: a.facing ?? 0, actor: a };
}

export function _facingAngle(view, facing) {
  // 8 направлений, шаг 45°: 0=север, 2=восток, 4=юг, 6=запад (нечётные — диагонали).
  // Углы эквивалентны старой таблице {0:0, 2:PI/2, 4:PI, 6:-PI/2} по модулю 2PI;
  // _easeAngle всегда доворачивает по кратчайшей дуге, так что скачка не видно.
  const f = ((Math.round(facing) % 8) + 8) % 8;
  return f * (Math.PI / 4);
}

  // Плавное приближение угла по кратчайшей дуге (без переворота через ±PI).
export function _easeAngle(view, current, target, factor) {
  let d = target - current;
  d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  return current + d * factor;
}

  // Угол камеры в 1-м/3-м лице: сглаженный facing + мгновенный yawDrag.
export function _camYaw(view, facing) {
  if (view._smoothFacingStale) {
    view._smoothFacingYaw = view._facingAngle(facing);
    view._smoothFacingStale = false;
  }
  view._smoothFacingYaw = view._easeAngle(
    view._smoothFacingYaw, view._facingAngle(facing), 0.25);
  return view._smoothFacingYaw + view.yawDrag;
}

export function _applyLens(view, fov) {
  if (view.camera.fov !== fov) view.camera.fov = fov;
  view.camera.near = view.mode === 'tactical' ? 0.1 : 0.05;
  view.camera.updateProjectionMatrix();
  view.camera.updateMatrixWorld();
}

export function syncCamera(view) {
  view._syncCameraTuning();
  const who = view._followPoint();
  if (view.mode === 'first' && who) view._syncFirst(who);
  else if (view.mode === 'third' && who) view._syncThird(who);
  else view._syncTactical();
  // Ховер-перф (#237): пик инвалидируется только при РЕАЛЬНОМ сдвиге
  // камеры (позиция/поворот/fov). WASD-панорама/облёт — каждый кадр;
  // в покое сравнение стоит 8 чисел и кадр пика не гоняет.
  const cam = view.camera;
  const pc = view._pickCam || (view._pickCam = { pos: cam.position.clone(), quat: cam.quaternion.clone(), fov: cam.fov });
  // Положительная проверка «НЕ изменилось»: NaN-сравнение должно
  // трактоваться как ИЗМЕНЕНИЕ (иначе отравленный NaN-кэш живёт вечно —
  // поймано тестом hover6).
  const unchanged = pc.pos.distanceToSquared(cam.position) <= 1e-12
    && Math.abs(1 - pc.quat.dot(cam.quaternion)) <= 1e-9
    && Math.abs(pc.fov - cam.fov) <= 1e-9;
  if (!unchanged) {
    pc.pos.copy(cam.position);
    pc.quat.copy(cam.quaternion);
    pc.fov = cam.fov;
    view._pickDirty = true;
  }
}

export function _syncTactical(view) {
  const pitch = Math.max(0.35, Math.min(1.25, view.pitch0 + view.pitchDrag));
  const yaw = view.yaw0 + view.rot * (Math.PI / 2) + view.yawDrag;
  const dist = view.baseDistance / view.zoom;
  view.camera.position.set(
    view.target.x + Math.sin(yaw) * Math.cos(pitch) * dist,
    view.target.y + Math.sin(pitch) * dist,
    view.target.z + Math.cos(yaw) * Math.cos(pitch) * dist,
  );
  view.camera.lookAt(view.target);
  view._applyLens(tuneValue('visual.camera.fovTactical'));
}

export function _syncFirst(view, who) {
  const actor = who.actor || view.follow;
  const footZ = who.z || 0;
  const eye = view.cellPos(who.x, who.y, eyeHeightM(actor) + footZ);
  const yaw = view._camYaw(who.facing);
  const pitch = Math.max(-0.15, Math.min(0.9, 0.28 + view.pitchDrag));
  const dir = new THREE.Vector3(
    Math.sin(yaw) * Math.cos(pitch),
    -Math.sin(pitch),
    -Math.cos(yaw) * Math.cos(pitch),
  );
  view.camera.position.copy(eye);
  view.camera.lookAt(eye.x + dir.x, eye.y + dir.y, eye.z + dir.z);
  view._applyLens(view.fpFov);
}

export function _syncThird(view, who) {
  const actor = who.actor || view.follow;
  const footZ = who.z || 0;
  const focus = view.cellPos(who.x, who.y, (actorHeightM(actor) * 0.55) + footZ);
  const yaw = view._camYaw(who.facing);
  const pitch = Math.max(0.18, Math.min(1.15, 0.48 + view.pitchDrag));
  const dist = Math.max(1.8, Math.min(8, view.followDist));
  const horiz = Math.cos(pitch) * dist;
  const backX = -Math.sin(yaw);
  const backZ = Math.cos(yaw);
  const rightX = Math.cos(yaw);
  const rightZ = Math.sin(yaw);
  const desired = new THREE.Vector3(
    focus.x + backX * horiz + rightX * 0.42,
    focus.y + Math.sin(pitch) * dist,
    focus.z + backZ * horiz + rightZ * 0.42,
  );
  view.camera.position.copy(view._pullOutOfWalls(focus, desired));
  view.camera.lookAt(focus.x - backX * 0.9, focus.y + 0.15, focus.z - backZ * 0.9);
  view._applyLens(tuneValue('visual.camera.fovThird'));
}

export function _pullOutOfWalls(view, from, to) {
  if (!view._slabs.length) return to;
  view.board.updateMatrixWorld(true);
  const dir = to.clone().sub(from);
  const len = dir.length();
  if (len < 0.2) return to;
  dir.multiplyScalar(1 / len);
  const prev = view.raycaster.far;
  view.raycaster.set(from, dir);
  view.raycaster.far = len;
  const hits = view.raycaster.intersectObjects(view._slabs, false);
  view.raycaster.far = prev;
  if (!hits.length || hits[0].distance >= len - 0.15) return to;
  return hits[0].point.clone().addScaledVector(dir, -0.35);
}

export function clampTarget(view) {
  if (!view.world) return;
  const limX = view.world.w * 0.55;
  const limZ = view.world.h * 0.55;
  view.target.x = Math.max(-limX, Math.min(limX, view.target.x));
  view.target.z = Math.max(-limZ, Math.min(limZ, view.target.z));
  view.target.y = 0;
  view.zoom = Math.max(0.45, Math.min(3.2, view.zoom));
}

export function project(view, x, y, lift = 0) {
  view.syncCamera();
  const v = view.cellPos(x, y, lift).project(view.camera);
  return {
    x: (v.x * 0.5 + 0.5) * view.w,
    y: (-v.y * 0.5 + 0.5) * view.h,
  };
}

  /**
   * Сдвиг камеры по ГОРИЗОНТАЛЬНОЙ плоскости на высоте поверхности под
   * центром экрана (чистая функция — покрыта тестом). Направление панели
   * всегда совпадает с экранным: склоны его не искажают (раньше лучи били
   * в наклонную поверхность — на крутом холме A/D уводили камеру по
   * диагонали), а у стены/края луч всегда пересекает плоскость (раньше
   * промах мимо плиты давал фоллбек на y=0 ЗА стеной — камеру slam'ало
   * в край и W/S «умирали»).
   */
export function _panPlaneShift(view, dx, dy, h0) {
  view.syncCamera();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -h0);
  view._setRay(view.w / 2, view.h / 2);
  const a = view.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  view._setRay(view.w / 2 + dx, view.h / 2 + dy);
  const b = view.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  if (!a || !b) return null;
  return [a.x - b.x, a.z - b.z]; // чисто горизонтальный сдвиг
}

export function panBy(view, dx, dy) {
  if (view.mode !== 'tactical') {
    view.orbitBy(dx, dy);
    return;
  }
  // Высота опорной плоскости = поверхность под центром экрана (плита или
  // рампа); промах (небо за краем) — уровень пола.
  const centerHit = view._terrainSlabHit?.() ?? null;
  let h0 = centerHit ? centerHit.point.y : FLOOR_TOP_M;
  if (!Number.isFinite(h0)) h0 = FLOOR_TOP_M;
  const shift = view._panPlaneShift(dx, dy, h0);
  if (!shift) return; // луч параллелен плоскости (не бывает у iso-камеры)
  view.target.x += shift[0];
  view.target.z += shift[1];
  view.clampTarget();
  view.syncCamera();
}

export function zoomBy(view, factor, sx, sy) {
  if (view.mode === 'third') {
    view.followDist = Math.max(1.8, Math.min(8, view.followDist / factor));
    view.syncCamera();
    return;
  }
  if (view.mode === 'first') {
    view.fpFov = Math.max(46, Math.min(85, view.fpFov / factor));
    view.syncCamera();
    return;
  }
  const before = view.hitGround(sx, sy);
  const next = Math.max(0.45, Math.min(3.2, view.zoom * factor));
  if (next === view.zoom) return;
  view.zoom = next;
  view.syncCamera();
  const after = view.hitGround(sx, sy);
  if (before && after) {
    view.target.add(before.sub(after));
    view.clampTarget();
    view.syncCamera();
  }
}

export function orbitBy(view, dx, dy) {
  if (view.mode === 'tactical') {
    view.yawDrag -= dx * 0.008;
    view.pitchDrag = Math.max(-0.5, Math.min(0.28, view.pitchDrag - dy * 0.004));
  } else {
    view.yawDrag -= dx * 0.006;
    const lim = view.mode === 'first' ? 0.7 : 0.55;
    view.pitchDrag = Math.max(-lim, Math.min(lim, view.pitchDrag - dy * 0.004));
  }
  view.syncCamera();
}

export function rotateSteps(view, dir) {
  if (view.mode !== 'tactical') {
    view.yawDrag += (dir < 0 ? -1 : 1) * (Math.PI / 2);
    view.syncCamera();
    return;
  }
  const anchor = view.pick(view.w / 2, view.h / 2);
  if (anchor && view.world?.get(anchor.x, anchor.y)) {
    const p = view.cellPos(anchor.x, anchor.y, 0);
    view.target.set(p.x, 0, p.z);
  }
  view.rot = ((view.rot + dir) % 4 + 4) % 4;
  // yawDrag не стираем: это пользовательский облёт, заданный наклоном
  // (wheel/orbit). Поворот должен влиять только на ориентацию решетки,
  // не обнулять вектор наклона камеры.
  view.clampTarget();
  view.syncCamera();
}

export function reset(view) {
  view.yawDrag = 0;
  view.pitchDrag = 0;
  if (view.mode !== 'tactical') {
    view.followDist = tuneValue('visual.camera.followDist');
    view.fpFov = tuneValue('visual.camera.fovFirst');
    view.syncCamera();
    return;
  }
  view.zoom = 1;
  view.rot = 0;
  view.target.set(0, 0, 0);
  view.clampTarget();
  view.syncCamera();
}
