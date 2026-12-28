// =============================================================
// DivOS — BoardView: стихийные поля на клетках (маркеры, цвета).
// Функции-модуль (пункт 3, вариант A): экспорт — функции (view, ...).
// Делегаты с прежними именами — методы BoardView в js/view3d.js.
// Контракт — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { CELL_M, GRAVITY_ZONE_H } from './scale.js';
import { OVERLAY_LIFT, OVERLAY_ORDER } from './boardGeom.js?v=dev-green-203';
import { getSmoothGrid } from './terrainSmooth.js?v=dev-green-203';
import { hexColor } from './view3dShared.js';

export function _ensureTile(view, x, y, rebuildSlabs = true) {
  if (rebuildSlabs) view._rebuildSlabs();
  const t = view.world.get(x, y);
  view._syncField(x, y, t, view._makeGroundSampler()(x, y));
}

export function _dropMarker(view, key, marker) {
  view.board.remove(marker);
  marker.userData?.puddleGeo?.dispose?.();
  view._markers.delete(key);
}

export function _syncField(view, x, y, t, top) {
  // Набор полей клетки: по маркеру НА каждое поле (вода-лужа + столб
  // гравитации живут вместе). Ключ маркера — `${x},${y}/${el}`.
  const fields = t?.fields || (t?.field ? [t.field] : null) || [];
  const seen = new Set();
  for (const f of fields) {
    const el = f?.el;
    if (!el || !view._elementSpec(el)) continue;
    seen.add(el);
    view._syncOneField(x, y, f, el, top);
  }
  // Снять маркеры полей, которых на клетке больше нет.
  for (const [key, marker] of [...view._markers]) {
    if (!key.startsWith(`${x},${y}/`)) continue;
    if (!seen.has(marker.userData?.el)) view._dropMarker(key, marker);
  }
  // Цвет клетки (подсветка зон) — первое поле, как раньше.
  const first = fields[0];
  if (first?.el && view._elementSpec(first.el)) view._fieldColors.set(`${x},${y}`, view._elementSpec(first.el).color);
  else view._fieldColors.delete(`${x},${y}`);
}

export function _syncOneField(view, x, y, f, el, top) {
  const key = `${x},${y}/${el}`;
  const spec = view._elementSpec(el);
  const kind = f.lava || el === 'lava'
    ? 'lava'
    : (f.obscure ? `cloud:${el}:${f.fireBoost ? 'steam' : 'fog'}` : (f.slow && el === 'earth' ? 'mud' : (el === 'fire' ? 'fire:smoke' : el)));
  let marker = view._markers.get(key);
  if (!marker || marker.userData.kind !== kind) {
    if (marker) view._dropMarker(key, marker);
    marker = view._fieldMarker(el, spec, f, x, y);
    marker.userData.el = el;
    marker.userData.kind = kind;
    marker.userData.cell = { x, y };
    view.board.add(marker);
    view._markers.set(key, marker);
  }
  marker.position.copy(view.cellPos(x, y, top + OVERLAY_LIFT.fieldMarker));
}

  /** Пучок полупрозрачных сфер-«пухов» над клеткой (пар, дым). */
export function _addPuffs(view, group, puffs, matOpts, scaleXZ, scaleY, renderOrder = 0) {
  for (const [px, py, pz, s] of puffs) {
    const puff = new THREE.Mesh(view._geos.sphere, new THREE.MeshLambertMaterial(matOpts));
    puff.position.set(px, py, pz);
    puff.scale.set(s * scaleXZ, s * scaleY, s * scaleXZ);
    if (renderOrder) puff.renderOrder = renderOrder;
    group.add(puff);
  }
}

export function _fieldMarker(view, el, spec, f = null, cx = null, cy = null) {
  const group = new THREE.Group();
  const addOne = (geo, mat, setup) => {
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial(mat));
    if (setup) setup(m);
    group.add(m);
    return m;
  };

  // Пар и туман — столбом над клеткой. Синяя лужа под паром делала его неотличимым от воды.
  if (f?.obscure) {
    const isSteam = !!f.fireBoost;
    const isDust = el === 'earth' || el === 'air';
    const puffs = isSteam
      ? [[0, 0.55, 0, 0.55], [0.04, 1.05, 0.02, 0.75], [-0.22, 1.7, 0.16, 1.35], [0.26, 1.85, -0.14, 1.25], [0.02, 2.25, 0.04, 1.15]]
      : [[0, 1.05, 0, 1.4], [-0.22, 0.95, 0.14, 1.1], [0.24, 1.15, -0.12, 1.15]];
    view._addPuffs(group, puffs, {
      color: isSteam ? 0xf7fbff : (isDust ? 0xe8d3a8 : 0xd5e4f6),
      emissive: isSteam ? 0xd0e6ff : 0x263448,
      emissiveIntensity: isSteam ? 0.35 : 0.18,
      transparent: true,
      opacity: isSteam ? 0.8 : 0.58,
    }, 1.15, 0.7);
    group.userData.floating = true;
    return group;
  }

  if (el === 'water' || el === 'oil') {
    group.userData.liquidField = true;
    return group;
  }

  const isLava = !!(f?.lava || el === 'lava');

  // Гравитация — 3D-ОБЪЁМ: полупрозрачный столб до потолка зоны с лёгкой
  // пульсацией, а не плоская декаль. Поле рисуется и действует по высоте.
  if (el === 'gravity') {
    const inverted = (f?.gravityScale ?? 1) < 0;
    // Shared-геометрии (лениво): маркеров много, диспоуз не нужен на каждый.
    if (!view._geos.gravCyl) {
      view._geos.gravCyl = new THREE.CylinderGeometry(0.46, 0.46, GRAVITY_ZONE_H, 14, 1, true);
      view._geos.gravRing = new THREE.TorusGeometry(0.44, 0.02, 6, 18);
    }
    addOne(view._geos.gravCyl, {
      color: inverted ? hexColor('#c9a7ff') : hexColor('#ffd76e'),
      transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false,
    }, (m) => {
      m.position.y = GRAVITY_ZONE_H / 2 + OVERLAY_LIFT.gravityCylinder;
      m.renderOrder = OVERLAY_ORDER.outline;
    });
    addOne(view._geos.gravRing, {
      color: inverted ? hexColor('#b06cff') : hexColor('#ffb347'), transparent: true, opacity: 0.7,
    }, (m) => {
      m.rotation.x = Math.PI / 2;
      m.position.y = GRAVITY_ZONE_H + OVERLAY_LIFT.gravityRing;
      m.renderOrder = OVERLAY_ORDER.outline;
    });
    // floating: столб «дышит» (базовый боб в sync + пульс радиуса).
    group.userData.floating = true;
    group.userData.gravPulse = { phase: Math.random() * Math.PI * 2, inverted };
    return group;
  }

  // Напольная декаль (лёд/лава/грязь/лужа стихии) ДРАПИРУЕТСЯ по отрисованной
  // поверхности: плоский бокс на склоне тонул краями в землю / висел над ней.
  // Вершины плоскости = drape(local) относительно центра клетки; группа стоит
  // на top+0.06 (как раньше), поверхность декали ≈ земля + 0.045.
  const puddleGeo = new THREE.PlaneGeometry(0.86, 0.86, 6, 6);
  puddleGeo.rotateX(-Math.PI / 2);
  {
    const grid = getSmoothGrid(view.world); // core-aware
    const sample = view._makeGroundSampler();
    const h0 = (cx != null && cy != null && grid) ? sample(cx, cy) : null;
    const pp = puddleGeo.attributes.position;
    for (let i = 0; i < pp.count; i++) {
      let vy = 0.035; // плоская карта: как у прежнего бокса (верх +0.035)
      if (h0 != null) {
        const fx = cx + pp.getX(i) / CELL_M, fz = cy + pp.getZ(i) / CELL_M;
        vy = (sample(fx, fz) - h0) - 0.015;
      }
      pp.setY(i, vy);
    }
    puddleGeo.computeVertexNormals();
    group.userData.puddleGeo = puddleGeo;
  }
  group.add(new THREE.Mesh(puddleGeo, new THREE.MeshLambertMaterial({
    color: hexColor(isLava ? '#ff4518' : (f?.slow && el === 'earth' ? '#6b4c28' : spec.color)),
    emissive: isLava ? hexColor('#ff3300') : 0x000000,
    emissiveIntensity: isLava ? 0.5 : 0,
    transparent: true,
    opacity: el === 'oil' || isLava ? 0.92 : 0.78,
    depthWrite: false,
  })));

  if (isLava) {
    addOne(view._geos.sphere, { color: 0xffb347, emissive: 0xff5a1f, emissiveIntensity: 0.7 },
      (m) => { m.position.y = OVERLAY_LIFT.lavaSphere; m.scale.set(0.9, 0.4, 0.9); });
  } else if (el === 'fire') {
    addOne(view._geos.cone, { color: hexColor(spec.glow), emissive: hexColor(spec.color), emissiveIntensity: 0.4 },
      (m) => { m.position.y = 0.2; });
    // Дымовая шапка — те же полупрозрачные «пухи», что у пара/облаков поля.
    view._addPuffs(group, [
      [0, 0.45, 0.02, 0.36], [-0.09, 0.75, -0.05, 0.46], [0.11, 0.92, 0.06, 0.5],
      [-0.05, 1.18, 0.03, 0.58], [0.13, 1.38, -0.07, 0.66], [0.02, 1.62, 0.05, 0.62],
    ], { color: 0x9da3ad, emissive: 0x242428, emissiveIntensity: 0.12, transparent: true, opacity: 0.4, depthWrite: false }, 1.12, 0.68, 5);
    group.userData.floating = true;
  } else if (el === 'poison') {
    addOne(view._geos.sphere, { color: 0x9cff7a, transparent: true, opacity: 0.5 },
      (m) => { m.position.y = 0.3; m.scale.set(1.1, 0.65, 1.1); });
  }
  return group;
}
