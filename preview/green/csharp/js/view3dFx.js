// =============================================================
// DivOS — BoardView: эффекты: обломки, вспышки/частицы, всплывающие числа.
// Функции-модуль (пункт 3, вариант A): экспорт — функции (view, ...).
// Делегаты с прежними именами — методы BoardView в js/view3d.js.
// Контракт — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { DebrisSystem } from './debris.js';
import { renderedSurfaceY, getSmoothGrid } from './terrainSmooth.js?v=dev-green-199';
import { hexColor } from './view3dShared.js';
import { tuneValue } from './tuning.js';

  /** Сноп обломков в клетке (x,y): база — сглаженная поверхность (рельеф). */
export function _burstDebris(view, x, y, extraM, opts) {
  if (!view._debris) {
    view._debris = new DebrisSystem();
    view._debris.attach(view.scene);
  }
  const p = view.cellPos(x, y, 0);
  const g = getSmoothGrid(view.world);
  const baseY = g ? (renderedSurfaceY(g, x, y) ?? 0.05) : 0.05;
  view._debris.spawnBurst(p.x, p.z, baseY + extraM, opts);
}

  /** Разрез пропа (этап 2): ВЕРХНЯЯ половина улетает обломками от верха культи. */
export function _spawnCutDebris(view, x, y, topM) {
  view._burstDebris(x, y, topM, {
    count: tuneValue('visual.fx.cutDebrisCount'),
    power: tuneValue('visual.fx.cutDebrisPower'),
  });
}

  /** Обломки взрыва бочки (свободные тела, cannon-es). */
export function _spawnExplosionDebris(view, x, y) {
  view._burstDebris(x, y, 0.5, { count: tuneValue('visual.fx.explosionDebrisCount') });
}

export function _syncFx(view, state, time) {
  view._clearFx();
  for (const e of state.effects || []) {
    // Свободный мир ч.1: boom с seq = факт взрыва бочки → сноп обломков.
    if (e.seq && !view._debrisSeenSeq) { view._debrisSeenSeq = new Set(); }
    if (e.seq && !view._debrisSeenSeq.has(e.seq)) {
      view._debrisSeenSeq.add(e.seq);
      try {
        if (e.kind === 'cut') view._spawnCutDebris(e.x, e.y, e.topM || 0.4); // этап 2
        else view._spawnExplosionDebris(e.x, e.y);
      } catch (err) { console.error(err); }
    }
    if (e.kind === 'burst' || e.kind === 'boom') {
      const mesh = new THREE.Mesh(
        view._geos.sphere,
        new THREE.MeshLambertMaterial({
          color: hexColor(e.color || '#ffb347'),
          transparent: true,
          opacity: Math.max(0, e.life) * 0.55,
        }),
      );
      const p = view.cellPos(e.x, e.y, e.z ?? 0.4);
      mesh.position.copy(p);
      // PR10: взрыв заклинания дорастает РОВНО до радиуса правила (Geo.R, м;
      // сфера-заготовка 0.18 м) — визуал = зона урона; combo-«boom» — как было.
      const s = e.kind === 'burst'
        ? ((e.radius || 1) / 0.18) * Math.min(1, 0.15 + (1 - e.life) / 0.6)
        : (e.radius || 1) * (1.4 - e.life);
      mesh.scale.setScalar(Math.max(0.2, s));
      view.fx.add(mesh);
    } else if (e.kind === 'beam') {
      const a = view.cellPos(e.x, e.y, e.z ?? 0.5);
      const b = view.cellPos(e.tx, e.ty, e.tz ?? e.z ?? 0.5);
      const dir = b.clone().sub(a);
      const len = dir.length();
      const mesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.05, Math.max(0.1, len), 5),
        new THREE.MeshLambertMaterial({ color: hexColor(e.color || '#fff'), emissive: hexColor(e.color || '#fff'), emissiveIntensity: 0.3 }),
      );
      mesh.position.copy(a).addScaledVector(dir, 0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      mesh.userData.disposeGeo = true;
      view.fx.add(mesh);
    } else if (e.kind === 'shot' && e.el === 'fire') {
      // Огненный шар: пульсирующая эмиссивная сфера (взрыв рисует 'burst' по прибытии).
      const mesh = new THREE.Mesh(
        view._geos.sphere,
        new THREE.MeshLambertMaterial({
          color: hexColor(e.color || '#ff8c3a'),
          emissive: hexColor(e.color || '#ff8c3a'),
          emissiveIntensity: 0.6,
          transparent: true,
          opacity: 0.92,
        }),
      );
      mesh.position.copy(view.cellPos(e.x, e.y, e.z ?? 0.55));
      mesh.scale.setScalar(0.2 + Math.sin(time * 18) * 0.025);
      view.fx.add(mesh);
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

      group.position.copy(view.cellPos(e.x, e.y, e.z ?? 0.55));
      // Ориентируем к цели: Z лезвия по направлению полёта, если задан e.tx/e.ty.
      if (e.tx !== undefined && e.ty !== undefined) {
        const from = view.cellPos(e.x, e.y, e.z ?? 0.55);
        const to = view.cellPos(e.tx, e.ty, e.tz ?? e.z ?? 0.55);
        const dir = to.clone().sub(from).normalize();
        group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir);
      }
      view.fx.add(group);
    } else if (e.kind === 'death') {
      for (let i = 0; i < 5; i++) {
        const bit = new THREE.Mesh(
          view._geos.head,
          new THREE.MeshLambertMaterial({ color: hexColor(e.color || '#fff') }),
        );
        const ang = (i / 5) * Math.PI * 2 + time;
        const p = view.cellPos(e.x, e.y, 0.4);
        bit.position.set(p.x + Math.cos(ang) * (1 - e.life), p.y, p.z + Math.sin(ang) * (1 - e.life));
        bit.scale.setScalar(0.35 * e.life);
        view.fx.add(bit);
      }
    }
  }
  for (const c of state.comboFlash || []) {
    const ring = new THREE.Mesh(
      view._geos.ring,
      new THREE.MeshLambertMaterial({ color: hexColor(c.color || '#fff') }),
    );
    ring.rotation.x = Math.PI / 2;
    const p = view.cellPos(c.x, c.y, 0.2);
    ring.position.copy(p);
    ring.scale.setScalar(1.2 + (1 - c.life) * 1.5);
    view.fx.add(ring);
  }
  view._syncFloats(state.floats || []);
}

export function _clearFx(view) {
  while (view.fx.children.length) {
    const child = view.fx.children.pop();
    if (child.userData.disposeGeo) child.geometry?.dispose?.();
    child.material?.dispose?.();
  }
}

export function _dropFloat(view, id, sprite) {
  view.scene.remove(sprite);
  sprite.material.map?.dispose();
  sprite.material.dispose();
  view._floats.delete(id);
}

export function _syncFloats(view, floats) {
  if (typeof document === 'undefined') return;
  const keep = new Set();
  floats.forEach((f, i) => {
    const id = f.id ?? i;
    keep.add(id);
    let sprite = view._floats.get(id);
    if (!sprite || sprite.userData.text !== f.text) {
      sprite = view._textSprite(f.text, view._elementSpec(f.el)?.color || '#ffffff');
      sprite.userData.text = f.text;
      view.scene.add(sprite);
      view._floats.set(id, sprite);
    }
    sprite.position.copy(view.cellPos(f.x, f.y, 0.9 + (f.rise || 0)));
    sprite.material.opacity = Math.max(0, Math.min(1, f.life * 1.4));
  });
  for (const [i, sprite] of [...view._floats]) {
    if (!keep.has(i)) view._dropFloat(i, sprite);
  }
}

export function _disposeFloats(view) {
  for (const [i, sprite] of [...view._floats]) view._dropFloat(i, sprite);
}
