// =============================================================
// DivOS — простая 3D-сцена (Three.js)
// Правила боя этот модуль не знают: сюда приходят уже готовые
// клетки, актёры и подсветка. Замена картинки (Godot, нативный
// клиент) не должна трогать physics/combat/world.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { ELEMENTS, TILES } from './config.js';

const TILE = 1;

function tileHeight(t) {
  if (!t || t.destroyed) return 0.16;
  const tile = t.tile;
  if (!tile) return 0.16;
  if ((tile.height || 0) > 0) return 0.22 + tile.height / 48;
  if (tile.solid) return 0.42;
  return 0.16;
}

function hexColor(hex) {
  try { return new THREE.Color(hex); }
  catch { return new THREE.Color('#888888'); }
}

export class BoardView {
  constructor(canvas) {
    this.canvas = canvas;
    this.w = canvas?.clientWidth || 800;
    this.h = canvas?.clientHeight || 600;
    this.dpr = 1;

    this.zoom = 1;
    this.rot = 0;
    this.yawDrag = 0;
    this.pitchDrag = 0;
    this.yaw0 = Math.PI / 4;
    this.pitch0 = 0.92;
    this.baseDistance = 22;
    this.mode = 'tactical';
    this.follow = null;
    this.followDist = 4.2;
    this.fpFov = 68;
    // Сглаженный угол поворота камеры по направлению героя (facing). В 1-м/3-м
    // лице камера следует за ходом героя, но плавно (ease), а не мгновенным
    // рывком, как было, когда yaw брался напрямую из who.facing. yawDrag
    // (drag пользователя) по-прежнему применяется синхронно.
    this._smoothFacingYaw = 0;
    this._smoothFacingStale = true;

    this.target = new THREE.Vector3();
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#121624');
    this.camera = new THREE.PerspectiveCamera(42, this.w / this.h, 0.05, 200);
    this.raycaster = new THREE.Raycaster();
    this._ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._hit = new THREE.Vector3();
    this._ndc = new THREE.Vector2();
    this._dummy = new THREE.Object3D();
    this._fieldColors = new Map();

    this.world = null;
    this.renderer = null;
    this._slabs = [];
    this._tileOf = new Map();
    this._slabKey = '';
    this._actors = new Map();
    this._markers = new Map();
    this._floats = new Map();
    this._label = null;

    this._geos = {
      field: new THREE.BoxGeometry(0.86, 0.07, 0.86),
      hl: new THREE.BoxGeometry(1, 0.04, 1),
      body: new THREE.CapsuleGeometry(0.28, 0.4, 4, 8),
      head: new THREE.SphereGeometry(0.2, 12, 10),
      bar: new THREE.BoxGeometry(0.46, 0.06, 0.08),
      cone: new THREE.ConeGeometry(0.13, 0.32, 6),
      ring: new THREE.TorusGeometry(0.22, 0.035, 6, 14),
      sphere: new THREE.SphereGeometry(0.18, 10, 8),
    };

    const hemi = new THREE.HemisphereLight(0xe8eeff, 0x3a342c, 0.95);
    const sun = new THREE.DirectionalLight(0xfff6ea, 1.25);
    sun.position.set(8, 14, 6);
    const fill = new THREE.DirectionalLight(0x9db4ff, 0.35);
    fill.position.set(-6, 8, -4);
    this.scene.add(hemi, sun, fill);

    this.board = new THREE.Group();
    this.scene.add(this.board);
    this.fx = new THREE.Group();
    this.scene.add(this.fx);

    this._moveInst = this._makeInstances(0x5dff9a, 0.55);
    this._spellInst = this._makeInstances(0xffffff, 0.28);
    this._aoeInst = this._makeInstances(0xffb347, 0.5);
    this.scene.add(this._moveInst, this._spellInst, this._aoeInst);

    this._hover = new THREE.Mesh(
      new THREE.BoxGeometry(1, 0.045, 1),
      new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }),
    );
    this._hover.visible = false;
    this.scene.add(this._hover);

    this._tryRenderer();
    this.syncCamera();
  }

  _makeInstances(color, opacity) {
    const mat = new THREE.MeshLambertMaterial({
      color, transparent: true, opacity, depthWrite: false,
    });
    const mesh = new THREE.InstancedMesh(this._geos.hl, mat, 400);
    mesh.count = 0;
    mesh.frustumCulled = false;
    return mesh;
  }

  _tryRenderer() {
    const canvas = this.canvas;
    if (!canvas || typeof canvas.getContext !== 'function') return;
    if (typeof WebGLRenderingContext === 'undefined') return;
    let gl = null;
    try {
      gl = canvas.getContext('webgl2', { antialias: true, alpha: false })
        || canvas.getContext('webgl', { antialias: true, alpha: false });
    } catch { return; }
    if (!gl || typeof gl.getParameter !== 'function') return;
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true, alpha: false });
      this.renderer.setPixelRatio(this.dpr);
      this.renderer.setSize(this.w, this.h, false);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    } catch {
      this.renderer = null;
    }
  }

  resize(w, h, dpr = 1) {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.dpr = dpr;
    this.camera.aspect = this.w / this.h;
    this.camera.updateProjectionMatrix();
    if (this.renderer) {
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(this.w, this.h, false);
    }
    this.syncCamera();
  }

  setWorld(world) {
    this.world = world;
    this._clearBoard();
    if (!world) return;
    this.baseDistance = Math.max(12, Math.hypot(world.w, world.h) * 0.92);
    this.target.set(0, 0, 0);
    this._slabKey = '';
    this._rebuildSlabs();
    for (let y = 0; y < world.h; y++) {
      for (let x = 0; x < world.w; x++) this._syncField(x, y, world.get(x, y), tileHeight(world.get(x, y)));
    }
    this.syncCamera();
  }

  _clearBoard() {
    for (const mesh of this._slabs) {
      this.board.remove(mesh);
      mesh.material?.dispose?.();
    }
    this._slabs = [];
    this._tileOf.clear();
    this._slabKey = '';
    for (const group of this._actors.values()) this.board.remove(group);
    for (const mesh of this._markers.values()) this.board.remove(mesh);
    this._actors.clear();
    this._markers.clear();
    this._fieldColors.clear();
    this._disposeFloats();
  }

  cellPos(x, y, lift = 0) {
    const w = this.world?.w || 1;
    const h = this.world?.h || 1;
    return new THREE.Vector3(
      (x - (w - 1) / 2) * TILE,
      lift,
      (y - (h - 1) / 2) * TILE,
    );
  }

  worldToCell(wx, wz) {
    const w = this.world?.w || 1;
    const h = this.world?.h || 1;
    return {
      x: Math.round(wx / TILE + (w - 1) / 2),
      y: Math.round(wz / TILE + (h - 1) / 2),
    };
  }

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
    this.syncCamera();
  }

  _followPoint() {
    const a = this.follow;
    if (!a) return null;
    const p = a.renderPos?.() || { x: a.x, y: a.y };
    return { x: p.x, y: p.y, facing: a.facing ?? 0 };
  }

  _facingAngle(facing) {
    const table = { 0: 0, 2: Math.PI / 2, 4: Math.PI, 6: -Math.PI / 2 };
    return table[facing] ?? 0;
  }

  _facingYaw(facing) {
    return this._facingAngle(facing) + this.yawDrag;
  }

  // Плавное приближение угла по кратчайшей дуге (без переворота через ±PI).
  _easeAngle(current, target, factor) {
    let d = target - current;
    d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    return current + d * factor;
  }

  // Угол камеры в 1-м/3-м лице: сглаженный facing + мгновенный yawDrag.
  _camYaw(facing) {
    if (this._smoothFacingStale) {
      this._smoothFacingYaw = this._facingAngle(facing);
      this._smoothFacingStale = false;
    }
    this._smoothFacingYaw = this._easeAngle(
      this._smoothFacingYaw, this._facingAngle(facing), 0.25);
    return this._smoothFacingYaw + this.yawDrag;
  }

  _applyLens(fov) {
    if (this.camera.fov !== fov) this.camera.fov = fov;
    this.camera.near = this.mode === 'tactical' ? 0.1 : 0.05;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  syncCamera() {
    const who = this._followPoint();
    if (this.mode === 'first' && who) this._syncFirst(who);
    else if (this.mode === 'third' && who) this._syncThird(who);
    else this._syncTactical();
  }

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
    this._applyLens(42);
  }

  _syncFirst(who) {
    const eye = this.cellPos(who.x, who.y, 1.15);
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
  }

  _syncThird(who) {
    const focus = this.cellPos(who.x, who.y, 0.95);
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
    this._applyLens(52);
  }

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
  }

  clampTarget() {
    if (!this.world) return;
    const limX = this.world.w * 0.55;
    const limZ = this.world.h * 0.55;
    this.target.x = Math.max(-limX, Math.min(limX, this.target.x));
    this.target.z = Math.max(-limZ, Math.min(limZ, this.target.z));
    this.target.y = 0;
    this.zoom = Math.max(0.45, Math.min(3.2, this.zoom));
  }

  project(x, y, lift = 0) {
    this.syncCamera();
    const v = this.cellPos(x, y, lift).project(this.camera);
    return {
      x: (v.x * 0.5 + 0.5) * this.w,
      y: (-v.y * 0.5 + 0.5) * this.h,
    };
  }

  _setRay(sx, sy) {
    this._ndc.set((sx / this.w) * 2 - 1, -(sy / this.h) * 2 + 1);
    this.raycaster.setFromCamera(this._ndc, this.camera);
  }

  hitGround(sx, sy) {
    this.syncCamera();
    this._setRay(sx, sy);
    const hit = this.raycaster.ray.intersectPlane(this._ground, this._hit);
    return hit ? hit.clone() : null;
  }

  pick(sx, sy) {
    if (!this.world) return null;
    this.syncCamera();
    this.board.updateMatrixWorld(true);
    this._setRay(sx, sy);
    const solids = [...this._slabs, ...this._actors.values()];
    const hits = this.raycaster.intersectObjects(solids, true);
    for (const hit of hits) {
      let o = hit.object;
      while (o && !o.userData.cell && !o.userData.slab && o.parent) o = o.parent;
      if (o?.userData.cell) return { ...o.userData.cell };
      if (o?.userData.slab) return this.worldToCell(hit.point.x, hit.point.z);
    }
    const ground = this.raycaster.ray.intersectPlane(this._ground, this._hit);
    if (!ground) return null;
    return this.worldToCell(ground.x, ground.z);
  }

  panBy(dx, dy) {
    if (this.mode !== 'tactical') {
      this.orbitBy(dx, dy);
      return;
    }
    const a = this.hitGround(this.w / 2, this.h / 2);
    const b = this.hitGround(this.w / 2 + dx, this.h / 2 + dy);
    if (!a || !b) return;
    this.target.add(a.sub(b));
    this.clampTarget();
    this.syncCamera();
  }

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
  }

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
  }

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
  }

  reset() {
    this.yawDrag = 0;
    this.pitchDrag = 0;
    if (this.mode !== 'tactical') {
      this.followDist = 4.2;
      this.fpFov = 68;
      this.syncCamera();
      return;
    }
    this.zoom = 1;
    this.rot = 0;
    this.target.set(0, 0, 0);
    this.clampTarget();
    this.syncCamera();
  }

  _cellSig(x, y) {
    const t = this.world.get(x, y);
    const h = tileHeight(t);
    const color = t?.destroyed ? TILES.FLOOR.color : (t?.tile?.color || '#5d6b47');
    return { h, color, key: `${h}|${color}` };
  }

  // Соседние клетки одного цвета — одна сетка: общие рёбра, без внутренних стенок и щелей.
  _rebuildSlabs() {
    if (!this.world) return;
    const w = this.world.w;
    const h = this.world.h;
    const parts = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sig = this._cellSig(x, y);
        parts.push(`${x},${y},${sig.key}`);
      }
    }
    const key = parts.join(';');
    if (key === this._slabKey) return;
    this._slabKey = key;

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
    const push = (g, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz) => {
      const base = g.pos.length / 3;
      g.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
      g.nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
      g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sig = this._cellSig(x, y);
        let g = groups.get(sig.color);
        if (!g) {
          g = { pos: [], nrm: [], idx: [] };
          groups.set(sig.color, g);
        }
        const c = this.cellPos(x, y, 0);
        const x0 = c.x - 0.5, x1 = c.x + 0.5, z0 = c.z - 0.5, z1 = c.z + 0.5;
        const y1 = sig.h;
        push(g, x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, 0, 1, 0);
        const sides = [
          [1, 0, x1, z0, x1, z1, 1, 0],
          [-1, 0, x0, z1, x0, z0, -1, 0],
          [0, 1, x1, z1, x0, z1, 0, 1],
          [0, -1, x0, z0, x1, z0, 0, -1],
        ];
        for (const [dx, dy, ax, az, bx, bz, nx, nz] of sides) {
          const nh = heightAt(x + dx, y + dy);
          if (nh >= y1 - 0.001) continue;
          push(g, ax, nh, az, bx, nh, bz, bx, y1, bz, ax, y1, az, nx, 0, nz);
        }
      }
    }
    for (const [color, g] of groups) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.nrm, 3));
      geo.setIndex(g.idx);
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: hexColor(color) }));
      mesh.userData.slab = true;
      this.board.add(mesh);
      this._slabs.push(mesh);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (this._cellSig(x, y).color === color) this._tileOf.set(`${x},${y}`, mesh);
        }
      }
    }
  }

  _ensureTile(x, y, rebuildSlabs = true) {
    if (rebuildSlabs) this._rebuildSlabs();
    const t = this.world.get(x, y);
    this._syncField(x, y, t, tileHeight(t));
  }

  _syncField(x, y, t, top) {
    const key = `${x},${y}`;
    const el = t?.field?.el;
    if (!el || !ELEMENTS[el]) {
      this._fieldColors.delete(key);
      const old = this._markers.get(key);
      if (old) { this.board.remove(old); this._markers.delete(key); }
      return;
    }
    const spec = ELEMENTS[el];
    this._fieldColors.set(key, spec.color);
    let marker = this._markers.get(key);
    if (!marker || marker.userData.el !== el) {
      if (marker) this.board.remove(marker);
      marker = this._fieldMarker(el, spec);
      marker.userData.el = el;
      marker.userData.cell = { x, y };
      this.board.add(marker);
      this._markers.set(key, marker);
    }
    const p = this.cellPos(x, y, top + 0.06);
    marker.position.copy(p);
  }

  _fieldMarker(el, spec) {
    const group = new THREE.Group();
    const puddle = new THREE.Mesh(
      this._geos.field,
      new THREE.MeshLambertMaterial({
        color: hexColor(spec.color),
        transparent: true,
        opacity: el === 'oil' ? 0.92 : 0.78,
      }),
    );
    group.add(puddle);
    if (el === 'fire') {
      const flame = new THREE.Mesh(
        this._geos.cone,
        new THREE.MeshLambertMaterial({ color: hexColor(spec.glow), emissive: hexColor(spec.color), emissiveIntensity: 0.4 }),
      );
      flame.position.y = 0.2;
      group.add(flame);
    } else if (el === 'water') {
      const wave = new THREE.Mesh(
        this._geos.ring,
        new THREE.MeshLambertMaterial({ color: hexColor(spec.glow) }),
      );
      wave.rotation.x = Math.PI / 2;
      wave.position.y = 0.06;
      group.add(wave);
    } else if (el === 'oil') {
      const sheen = new THREE.Mesh(
        this._geos.ring,
        new THREE.MeshLambertMaterial({ color: 0xe2b340 }),
      );
      sheen.rotation.x = Math.PI / 2;
      sheen.scale.setScalar(0.65);
      sheen.position.y = 0.07;
      group.add(sheen);
    }
    return group;
  }

  fieldColor(x, y) {
    return this._fieldColors.get(`${x},${y}`) || null;
  }

  tileMesh(x, y) {
    return this._tileOf.get(`${x},${y}`) || null;
  }

  _paintInstances(inst, cells, yLift, colorHex) {
    const use = Math.min(cells.length, 400);
    if (colorHex) inst.material.color.set(colorHex);
    for (let i = 0; i < use; i++) {
      const t = cells[i];
      const tile = this.world?.get(t.x, t.y);
      const top = tileHeight(tile);
      const p = this.cellPos(t.x, t.y, top + yLift);
      this._dummy.position.copy(p);
      this._dummy.scale.set(1, 1, 1);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.updateMatrix();
      inst.setMatrixAt(i, this._dummy.matrix);
    }
    inst.count = use;
    inst.instanceMatrix.needsUpdate = true;
  }

  sync(state) {
    if (!this.world) return;
    const time = state.time || 0;
    this._rebuildSlabs();
    for (let y = 0; y < this.world.h; y++) {
      for (let x = 0; x < this.world.w; x++) this._ensureTile(x, y, false);
    }
    this._paintInstances(this._moveInst, state.moveTiles || [], 0.05, '#5dff9a');
    this._paintInstances(this._spellInst, state.spellTiles || [], 0.07, state.aimColor || '#ffffff');
    this._paintInstances(this._aoeInst, state.aoeTiles || [], 0.09, state.aimColor || '#ffb347');

    const hover = state.hover && this.world.get(state.hover.x, state.hover.y) ? state.hover : null;
    this._hover.visible = !!hover;
    if (hover) {
      const top = tileHeight(this.world.get(hover.x, hover.y));
      this._hover.position.copy(this.cellPos(hover.x, hover.y, top + 0.1));
    }

    this._syncActors(state.actors || [], time, state.flashes || []);
    this._syncFx(state, time);
    this._syncLabel(state.label, hover);
    if (this.renderer) this.renderer.render(this.scene, this.camera);
  }

  _syncActors(actors, time, flashes) {
    const alive = new Set();
    for (const a of actors) {
      const key = a.id != null ? `id:${a.id}` : `p:${a.x},${a.y},${a.name}`;
      alive.add(key);
      let group = this._actors.get(key);
      if (!group) {
        group = this._makeActor(a);
        this.board.add(group);
        this._actors.set(key, group);
      }
      const pos = a.renderPos?.() || { x: a.x, y: a.y };
      const bob = Math.sin(time * 2 + (a.anim?.bob || 0)) * 0.04;
      const p = this.cellPos(pos.x, pos.y, 0);
      group.position.set(p.x, bob, p.z);
      group.userData.cell = { x: a.x, y: a.y };
      group.userData.key = key;
      const hurt = flashes.some((f) => f.actor === a);
      group.userData.body.material.color.set(hurt ? '#ff6b6b' : (a.color || '#dddddd'));
      group.userData.body.material.emissive?.set(hurt ? '#ff3300' : '#000000');
      const ratio = a.maxHp ? Math.max(0, a.hp / a.maxHp) : 1;
      group.userData.hp.scale.x = Math.max(0.05, ratio);
      group.userData.hp.material.color.set(ratio > 0.4 ? '#5fd35f' : '#e05a3a');
      group.userData.ring.visible = !!a.isPlayer && this.mode !== 'first';
      group.visible = !(this.mode === 'first' && a.isPlayer);
    }
    for (const [key, group] of this._actors) {
      if (!alive.has(key)) {
        this.board.remove(group);
        this._actors.delete(key);
      }
    }
  }

  _makeActor(a) {
    const group = new THREE.Group();
    const size = a.size || 0.9;
    group.scale.setScalar(size);
    const body = new THREE.Mesh(
      this._geos.body,
      new THREE.MeshLambertMaterial({ color: hexColor(a.color || '#dddddd'), emissive: 0x000000 }),
    );
    body.position.y = 0.64;
    const head = new THREE.Mesh(
      this._geos.head,
      new THREE.MeshLambertMaterial({ color: hexColor(a.color || '#dddddd') }),
    );
    head.position.y = 1.18;
    const back = new THREE.Mesh(
      this._geos.bar,
      new THREE.MeshLambertMaterial({ color: 0x2a1010 }),
    );
    back.position.y = 1.48;
    const hp = new THREE.Mesh(
      this._geos.bar,
      new THREE.MeshLambertMaterial({ color: 0x5fd35f }),
    );
    hp.position.y = 1.48;
    const ring = new THREE.Mesh(
      this._geos.ring,
      new THREE.MeshLambertMaterial({ color: 0xffe28a }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.03;
    ring.visible = !!a.isPlayer;
    group.add(body, head, back, hp, ring);
    group.userData.body = body;
    group.userData.hp = hp;
    group.userData.ring = ring;
    group.userData.cell = { x: a.x, y: a.y };
    group.userData.key = a.id ?? `${a.x},${a.y},${a.name}`;
    return group;
  }

  _syncFx(state, time) {
    this._clearFx();
    for (const e of state.effects || []) {
      if (e.kind === 'burst' || e.kind === 'boom') {
        const mesh = new THREE.Mesh(
          this._geos.sphere,
          new THREE.MeshLambertMaterial({
            color: hexColor(e.color || '#ffb347'),
            transparent: true,
            opacity: Math.max(0, e.life) * 0.55,
          }),
        );
        const p = this.cellPos(e.x, e.y, 0.4);
        mesh.position.copy(p);
        const s = (e.radius || 1) * (1.4 - e.life);
        mesh.scale.setScalar(Math.max(0.2, s));
        this.fx.add(mesh);
      } else if (e.kind === 'beam') {
        const a = this.cellPos(e.x, e.y, 0.5);
        const b = this.cellPos(e.tx, e.ty, 0.5);
        const dir = b.clone().sub(a);
        const len = dir.length();
        const mesh = new THREE.Mesh(
          new THREE.CylinderGeometry(0.05, 0.05, Math.max(0.1, len), 5),
          new THREE.MeshLambertMaterial({ color: hexColor(e.color || '#fff'), emissive: hexColor(e.color || '#fff'), emissiveIntensity: 0.3 }),
        );
        mesh.position.copy(a).addScaledVector(dir, 0.5);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        mesh.userData.disposeGeo = true;
        this.fx.add(mesh);
      } else if (e.kind === 'death') {
        for (let i = 0; i < 5; i++) {
          const bit = new THREE.Mesh(
            this._geos.head,
            new THREE.MeshLambertMaterial({ color: hexColor(e.color || '#fff') }),
          );
          const ang = (i / 5) * Math.PI * 2 + time;
          const p = this.cellPos(e.x, e.y, 0.4);
          bit.position.set(p.x + Math.cos(ang) * (1 - e.life), p.y, p.z + Math.sin(ang) * (1 - e.life));
          bit.scale.setScalar(0.35 * e.life);
          this.fx.add(bit);
        }
      }
    }
    for (const c of state.comboFlash || []) {
      const ring = new THREE.Mesh(
        this._geos.ring,
        new THREE.MeshLambertMaterial({ color: hexColor(c.color || '#fff') }),
      );
      ring.rotation.x = Math.PI / 2;
      const p = this.cellPos(c.x, c.y, 0.2);
      ring.position.copy(p);
      ring.scale.setScalar(1.2 + (1 - c.life) * 1.5);
      this.fx.add(ring);
    }
    this._syncFloats(state.floats || []);
  }

  _clearFx() {
    while (this.fx.children.length) {
      const child = this.fx.children.pop();
      if (child.userData.disposeGeo) child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
  }

  _syncFloats(floats) {
    if (typeof document === 'undefined') return;
    const keep = new Set();
    floats.forEach((f, i) => {
      const id = f.id ?? i;
      keep.add(id);
      let sprite = this._floats.get(id);
      if (!sprite || sprite.userData.text !== f.text) {
        sprite = this._textSprite(f.text, ELEMENTS[f.el]?.color || '#ffffff');
        sprite.userData.text = f.text;
        this.scene.add(sprite);
        this._floats.set(id, sprite);
      }
      const p = this.cellPos(f.x, f.y, 0.9 + (f.rise || 0));
      sprite.position.copy(p);
      sprite.material.opacity = Math.max(0, Math.min(1, f.life * 1.4));
    });
    for (const [i, sprite] of this._floats) {
      if (!keep.has(i)) {
        this.scene.remove(sprite);
        sprite.material.map?.dispose();
        sprite.material.dispose();
        this._floats.delete(i);
      }
    }
  }

  _disposeFloats() {
    for (const sprite of this._floats.values()) {
      this.scene.remove(sprite);
      sprite.material.map?.dispose();
      sprite.material.dispose();
    }
    this._floats.clear();
  }

  _textSprite(text, color) {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 128, 64);
    ctx.font = 'bold 36px sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(text, 64, 42);
    ctx.fillStyle = color;
    ctx.fillText(text, 64, 42);
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.9, 0.45, 1);
    return sprite;
  }

  _syncLabel(text, hover) {
    if (!text || !hover || typeof document === 'undefined') {
      if (this._label) this._label.visible = false;
      return;
    }
    if (!this._label || this._label.userData.text !== text) {
      if (this._label) {
        this.scene.remove(this._label);
        this._label.material.map?.dispose();
        this._label.material.dispose();
      }
      this._label = this._textSprite(text, '#ffffff');
      this._label.userData.text = text;
      this._label.scale.set(1.6, 0.5, 1);
      this.scene.add(this._label);
    }
    const top = tileHeight(this.world.get(hover.x, hover.y));
    this._label.position.copy(this.cellPos(hover.x, hover.y, top + 0.55));
    this._label.visible = true;
    this._label.material.opacity = 1;
  }

  renderFrame() {
    if (this.renderer) this.renderer.render(this.scene, this.camera);
  }
}
