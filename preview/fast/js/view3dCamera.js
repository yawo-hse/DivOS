// =============================================================
// DivOS — BoardView: камера (режимы, следование, панорама/зум/орбита, проекция).
// Mixin, вынесен из монолита js/view3d.js дословно (имена и this прежние):
// view3d.js подмешивает объект в BoardView.prototype через Object.assign.
// Контракт экстракции — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { actorHeightM, eyeHeightM, FLOOR_TOP_M } from './scale.js';
import { tuneValue } from './tuning.js';

export const cameraMethods = {
  /** Живые параметры камеры из панели тюнинга (перечитываются при смене). */
  _syncCameraTuning() {
    const base = tuneValue('visual.camera.baseDistance');
    const follow = tuneValue('visual.camera.followDist');
    const fp = tuneValue('visual.camera.fovFirst');
    const pitch = tuneValue('visual.camera.pitchTactical');
    const seen = this._camTune;
    if (!seen) {
      this._camTune = { base, follow, fp, pitch };
      return;
    }
    if (seen.base !== base) { seen.base = base; this.baseDistance = base; }
    if (seen.follow !== follow) { seen.follow = follow; this.followDist = follow; }
    if (seen.fp !== fp) { seen.fp = fp; this.fpFov = fp; }
    if (seen.pitch !== pitch) { seen.pitch = pitch; this.pitch0 = pitch; }
  },


  setMode(mode) {
    this.mode = mode === 'first' || mode === 'third' ? mode : 'tactical';
    this.yawDrag = 0;
    this.pitchDrag = 0;
    // При входе в 1-е/3-е лицо подставим текущее направление героя, чтобы
    // не было рывка из старого угла — сглаживание начинается с правильного
    // значения и плавно следует за последующим изменением facing (ходьба).
    if (this.mode === 'first' || this.mode === 'third') {
      this._smoothFacingYaw = this._facingAngle(this.follow?.facing ?? 0);
      this._smoothFacingStale = false;
    }
    this._syncVista();
    this.syncCamera();
  },

  // Плоские спрайты гор смотрят в камеру и в виде сверху выглядят как карточки.
  _syncVista() {
    if (this._overheadMountains) this._overheadMountains.visible = this.mode !== 'tactical';
  },

  _followPoint() {
    const a = this.follow;
    if (!a) return null;
    const p = a.renderPos?.() || { x: a.x, y: a.y, z: a.z || 0 };
    return { x: p.x, y: p.y, z: p.z || 0, facing: a.facing ?? 0, actor: a };
  },

  _facingAngle(facing) {
    // 8 направлений, шаг 45°: 0=север, 2=восток, 4=юг, 6=запад (нечётные — диагонали).
    // Углы эквивалентны старой таблице {0:0, 2:PI/2, 4:PI, 6:-PI/2} по модулю 2PI;
    // _easeAngle всегда доворачивает по кратчайшей дуге, так что скачка не видно.
    const f = ((Math.round(facing) % 8) + 8) % 8;
    return f * (Math.PI / 4);
  },

  // Плавное приближение угла по кратчайшей дуге (без переворота через ±PI).
  _easeAngle(current, target, factor) {
    let d = target - current;
    d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    return current + d * factor;
  },

  // Угол камеры в 1-м/3-м лице: сглаженный facing + мгновенный yawDrag.
  _camYaw(facing) {
    if (this._smoothFacingStale) {
      this._smoothFacingYaw = this._facingAngle(facing);
      this._smoothFacingStale = false;
    }
    this._smoothFacingYaw = this._easeAngle(
      this._smoothFacingYaw, this._facingAngle(facing), 0.25);
    return this._smoothFacingYaw + this.yawDrag;
  },

  _applyLens(fov) {
    if (this.camera.fov !== fov) this.camera.fov = fov;
    this.camera.near = this.mode === 'tactical' ? 0.1 : 0.05;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  },

  syncCamera() {
    this._syncCameraTuning();
    const who = this._followPoint();
    if (this.mode === 'first' && who) this._syncFirst(who);
    else if (this.mode === 'third' && who) this._syncThird(who);
    else this._syncTactical();
    // Ховер-перф (#237): пик инвалидируется только при РЕАЛЬНОМ сдвиге
    // камеры (позиция/поворот/fov). WASD-панорама/облёт — каждый кадр;
    // в покое сравнение стоит 8 чисел и кадр пика не гоняет.
    const cam = this.camera;
    const pc = this._pickCam || (this._pickCam = { pos: cam.position.clone(), quat: cam.quaternion.clone(), fov: cam.fov });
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
      this._pickDirty = true;
    }
  },

  _syncTactical() {
    const pitch = Math.max(0.35, Math.min(1.25, this.pitch0 + this.pitchDrag));
    const yaw = this.yaw0 + this.rot * (Math.PI / 2) + this.yawDrag;
    const dist = this.baseDistance / this.zoom;
    this.camera.position.set(
      this.target.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      this.target.y + Math.sin(pitch) * dist,
      this.target.z + Math.cos(yaw) * Math.cos(pitch) * dist,
    );
    this.camera.lookAt(this.target);
    this._applyLens(tuneValue('visual.camera.fovTactical'));
  },

  _syncFirst(who) {
    const actor = who.actor || this.follow;
    const footZ = who.z || 0;
    const eye = this.cellPos(who.x, who.y, eyeHeightM(actor) + footZ);
    const yaw = this._camYaw(who.facing);
    const pitch = Math.max(-0.15, Math.min(0.9, 0.28 + this.pitchDrag));
    const dir = new THREE.Vector3(
      Math.sin(yaw) * Math.cos(pitch),
      -Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch),
    );
    this.camera.position.copy(eye);
    this.camera.lookAt(eye.x + dir.x, eye.y + dir.y, eye.z + dir.z);
    this._applyLens(this.fpFov);
  },

  _syncThird(who) {
    const actor = who.actor || this.follow;
    const footZ = who.z || 0;
    const focus = this.cellPos(who.x, who.y, (actorHeightM(actor) * 0.55) + footZ);
    const yaw = this._camYaw(who.facing);
    const pitch = Math.max(0.18, Math.min(1.15, 0.48 + this.pitchDrag));
    const dist = Math.max(1.8, Math.min(8, this.followDist));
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
    this.camera.position.copy(this._pullOutOfWalls(focus, desired));
    this.camera.lookAt(focus.x - backX * 0.9, focus.y + 0.15, focus.z - backZ * 0.9);
    this._applyLens(tuneValue('visual.camera.fovThird'));
  },

  _pullOutOfWalls(from, to) {
    if (!this._slabs.length) return to;
    this.board.updateMatrixWorld(true);
    const dir = to.clone().sub(from);
    const len = dir.length();
    if (len < 0.2) return to;
    dir.multiplyScalar(1 / len);
    const prev = this.raycaster.far;
    this.raycaster.set(from, dir);
    this.raycaster.far = len;
    const hits = this.raycaster.intersectObjects(this._slabs, false);
    this.raycaster.far = prev;
    if (!hits.length || hits[0].distance >= len - 0.15) return to;
    return hits[0].point.clone().addScaledVector(dir, -0.35);
  },

  clampTarget() {
    if (!this.world) return;
    const limX = this.world.w * 0.55;
    const limZ = this.world.h * 0.55;
    this.target.x = Math.max(-limX, Math.min(limX, this.target.x));
    this.target.z = Math.max(-limZ, Math.min(limZ, this.target.z));
    this.target.y = 0;
    this.zoom = Math.max(0.45, Math.min(3.2, this.zoom));
  },

  project(x, y, lift = 0) {
    this.syncCamera();
    const v = this.cellPos(x, y, lift).project(this.camera);
    return {
      x: (v.x * 0.5 + 0.5) * this.w,
      y: (-v.y * 0.5 + 0.5) * this.h,
    };
  },

  /**
   * Сдвиг камеры по ГОРИЗОНТАЛЬНОЙ плоскости на высоте поверхности под
   * центром экрана (чистая функция — покрыта тестом). Направление панели
   * всегда совпадает с экранным: склоны его не искажают (раньше лучи били
   * в наклонную поверхность — на крутом холме A/D уводили камеру по
   * диагонали), а у стены/края луч всегда пересекает плоскость (раньше
   * промах мимо плиты давал фоллбек на y=0 ЗА стеной — камеру slam'ало
   * в край и W/S «умирали»).
   */
  _panPlaneShift(dx, dy, h0) {
    this.syncCamera();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -h0);
    this._setRay(this.w / 2, this.h / 2);
    const a = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    this._setRay(this.w / 2 + dx, this.h / 2 + dy);
    const b = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    if (!a || !b) return null;
    return [a.x - b.x, a.z - b.z]; // чисто горизонтальный сдвиг
  },

  panBy(dx, dy) {
    if (this.mode !== 'tactical') {
      this.orbitBy(dx, dy);
      return;
    }
    // Высота опорной плоскости = поверхность под центром экрана (плита или
    // рампа); промах (небо за краем) — уровень пола.
    const centerHit = this._terrainSlabHit?.() ?? null;
    let h0 = centerHit ? centerHit.point.y : FLOOR_TOP_M;
    if (!Number.isFinite(h0)) h0 = FLOOR_TOP_M;
    const shift = this._panPlaneShift(dx, dy, h0);
    if (!shift) return; // луч параллелен плоскости (не бывает у iso-камеры)
    this.target.x += shift[0];
    this.target.z += shift[1];
    this.clampTarget();
    this.syncCamera();
  },

  zoomBy(factor, sx, sy) {
    if (this.mode === 'third') {
      this.followDist = Math.max(1.8, Math.min(8, this.followDist / factor));
      this.syncCamera();
      return;
    }
    if (this.mode === 'first') {
      this.fpFov = Math.max(46, Math.min(85, this.fpFov / factor));
      this.syncCamera();
      return;
    }
    const before = this.hitGround(sx, sy);
    const next = Math.max(0.45, Math.min(3.2, this.zoom * factor));
    if (next === this.zoom) return;
    this.zoom = next;
    this.syncCamera();
    const after = this.hitGround(sx, sy);
    if (before && after) {
      this.target.add(before.sub(after));
      this.clampTarget();
      this.syncCamera();
    }
  },

  orbitBy(dx, dy) {
    if (this.mode === 'tactical') {
      this.yawDrag -= dx * 0.008;
      this.pitchDrag = Math.max(-0.5, Math.min(0.28, this.pitchDrag - dy * 0.004));
    } else {
      this.yawDrag -= dx * 0.006;
      const lim = this.mode === 'first' ? 0.7 : 0.55;
      this.pitchDrag = Math.max(-lim, Math.min(lim, this.pitchDrag - dy * 0.004));
    }
    this.syncCamera();
  },

  rotateSteps(dir) {
    if (this.mode !== 'tactical') {
      this.yawDrag += (dir < 0 ? -1 : 1) * (Math.PI / 2);
      this.syncCamera();
      return;
    }
    const anchor = this.pick(this.w / 2, this.h / 2);
    if (anchor && this.world?.get(anchor.x, anchor.y)) {
      const p = this.cellPos(anchor.x, anchor.y, 0);
      this.target.set(p.x, 0, p.z);
    }
    this.rot = ((this.rot + dir) % 4 + 4) % 4;
    // yawDrag не стираем: это пользовательский облёт, заданный наклоном
    // (wheel/orbit). Поворот должен влиять только на ориентацию решетки,
    // не обнулять вектор наклона камеры.
    this.clampTarget();
    this.syncCamera();
  },

  reset() {
    this.yawDrag = 0;
    this.pitchDrag = 0;
    if (this.mode !== 'tactical') {
      this.followDist = tuneValue('visual.camera.followDist');
      this.fpFov = tuneValue('visual.camera.fovFirst');
      this.syncCamera();
      return;
    }
    this.zoom = 1;
    this.rot = 0;
    this.target.set(0, 0, 0);
    this.clampTarget();
    this.syncCamera();
  },
};
