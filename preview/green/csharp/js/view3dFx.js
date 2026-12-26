// =============================================================
// DivOS — BoardView: эффекты: обломки, вспышки/частицы, всплывающие числа.
// Mixin, вынесен из монолита js/view3d.js дословно (имена и this прежние):
// view3d.js подмешивает объект в BoardView.prototype через Object.assign.
// Контракт экстракции — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { DebrisSystem } from './debris.js';
import { renderedSurfaceY, getSmoothGrid } from './terrainSmooth.js?v=dev-green-157';
import { hexColor } from './view3dShared.js';

export const fxMethods = {
  /** Разрез пропа (этап 2): ВЕРХНЯЯ половина улетает обломками от верха культи. */
  _spawnCutDebris(x, y, topM) {
    if (!this._debris) {
      this._debris = new DebrisSystem();
      this._debris.attach(this.scene);
    }
    const p = this.cellPos(x, y, 0);
    const g = getSmoothGrid(this.world);
    const baseY = g ? (renderedSurfaceY(g, x, y) ?? 0.05) : 0.05;
    this._debris.spawnBurst(p.x, p.z, baseY + topM, { count: 10, power: 0.8 });
  },

  /** Обломки взрыва бочки (свободные тела, cannon-es). */
  _spawnExplosionDebris(x, y) {
    if (!this._debris) {
      this._debris = new DebrisSystem();
      this._debris.attach(this.scene);
    }
    const p = this.cellPos(x, y, 0);
    // База снопа — сглаженная поверхность в клетке взрыва (рельеф), не плоскость.
    const g = getSmoothGrid(this.world);
    const baseY = g ? (renderedSurfaceY(g, x, y) ?? 0.05) : 0.05;
    this._debris.spawnBurst(p.x, p.z, baseY + 0.5, { count: 16 });
  },

  _syncFx(state, time) {
    this._clearFx();
    for (const e of state.effects || []) {
      // Свободный мир ч.1: boom с seq = факт взрыва бочки → сноп обломков.
      if (e.seq && !this._debrisSeenSeq) { this._debrisSeenSeq = new Set(); }
      if (e.seq && !this._debrisSeenSeq.has(e.seq)) {
        this._debrisSeenSeq.add(e.seq);
        try {
          if (e.kind === 'cut') this._spawnCutDebris(e.x, e.y, e.topM || 0.4); // этап 2
          else this._spawnExplosionDebris(e.x, e.y);
        } catch (err) { console.error(err); }
      }
      if (e.kind === 'burst' || e.kind === 'boom') {
        const mesh = new THREE.Mesh(
          this._geos.sphere,
          new THREE.MeshLambertMaterial({
            color: hexColor(e.color || '#ffb347'),
            transparent: true,
            opacity: Math.max(0, e.life) * 0.55,
          }),
        );
        const p = this.cellPos(e.x, e.y, e.z ?? 0.4);
        mesh.position.copy(p);
        // PR10: взрыв заклинания дорастает РОВНО до радиуса правила (Geo.R, м;
        // сфера-заготовка 0.18 м) — визуал = зона урона; combo-«boom» — как было.
        const s = e.kind === 'burst'
          ? ((e.radius || 1) / 0.18) * Math.min(1, 0.15 + (1 - e.life) / 0.6)
          : (e.radius || 1) * (1.4 - e.life);
        mesh.scale.setScalar(Math.max(0.2, s));
        this.fx.add(mesh);
      } else if (e.kind === 'beam') {
        const a = this.cellPos(e.x, e.y, e.z ?? 0.5);
        const b = this.cellPos(e.tx, e.ty, e.tz ?? e.z ?? 0.5);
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
      } else if (e.kind === 'shot' && e.el === 'fire') {
        // Огненный шар: пульсирующая эмиссивная сфера (взрыв рисует 'burst' по прибытии).
        const mesh = new THREE.Mesh(
          this._geos.sphere,
          new THREE.MeshLambertMaterial({
            color: hexColor(e.color || '#ff8c3a'),
            emissive: hexColor(e.color || '#ff8c3a'),
            emissiveIntensity: 0.6,
            transparent: true,
            opacity: 0.92,
          }),
        );
        mesh.position.copy(this.cellPos(e.x, e.y, e.z ?? 0.55));
        mesh.scale.setScalar(0.2 + Math.sin(time * 18) * 0.025);
        this.fx.add(mesh);
      } else if (e.kind === 'shot') {
        // Нож: тонкий прямоугольный лезвие + рукоять. Лёгкий эмиссив.
        const group = new THREE.Group();
        const bladeLen = 0.45, bladeW = 0.06, bladeT = 0.015;
        const handleLen = 0.18, handleR = 0.035;

        const blade = new THREE.Mesh(
          new THREE.BoxGeometry(bladeW, bladeT, bladeLen),
          new THREE.MeshLambertMaterial({
            color: hexColor(e.color || '#e8e8e8'),
            emissive: hexColor(e.color || '#fff'),
            emissiveIntensity: 0.3,
          }),
        );
        blade.position.set(0, 0, -bladeLen / 2);
        group.add(blade);

        const handle = new THREE.Mesh(
          new THREE.CylinderGeometry(handleR, handleR, handleLen, 6),
          new THREE.MeshLambertMaterial({ color: '#3a2a1a' }),
        );
        handle.position.set(0, 0, handleLen / 2);
        group.add(handle);

        group.position.copy(this.cellPos(e.x, e.y, e.z ?? 0.55));
        // Ориентируем к цели: Z лезвия по направлению полёта, если задан e.tx/e.ty.
        if (e.tx !== undefined && e.ty !== undefined) {
          const from = this.cellPos(e.x, e.y, e.z ?? 0.55);
          const to = this.cellPos(e.tx, e.ty, e.tz ?? e.z ?? 0.55);
          const dir = to.clone().sub(from).normalize();
          group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir);
        }
        this.fx.add(group);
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
  },

  _clearFx() {
    while (this.fx.children.length) {
      const child = this.fx.children.pop();
      if (child.userData.disposeGeo) child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
  },

  _syncFloats(floats) {
    if (typeof document === 'undefined') return;
    const keep = new Set();
    floats.forEach((f, i) => {
      const id = f.id ?? i;
      keep.add(id);
      let sprite = this._floats.get(id);
      if (!sprite || sprite.userData.text !== f.text) {
        sprite = this._textSprite(f.text, this._elementSpec(f.el)?.color || '#ffffff');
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
  },

  _disposeFloats() {
    for (const sprite of this._floats.values()) {
      this.scene.remove(sprite);
      sprite.material.map?.dispose();
      sprite.material.dispose();
    }
    this._floats.clear();
  },
};
