// =============================================================
// DivOS — аксессуары для детальных моделей врагов.
// Строит оружие, одежду и особенности (глаза, ядро) для каждого
// шаблона. Спеки берутся из enemyModels.js (чистый JS), а меши
// строятся здесь через Three.js. Вызывается из view3d.js после
// сборки базового тела актёра.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { getEnemySpec } from './enemyModels.js';

const REF = 1.75; // ACTOR_RIG_REF_M

/** Материал по цвету (хеш-строка или число). */
function mat(color, emissive, emissiveIntensity = 0) {
  const c = typeof color === 'string' ? new THREE.Color(color) : color;
  return new THREE.MeshLambertMaterial({
    color: c,
    emissive: emissive ?? 0x000000,
    emissiveIntensity,
  });
}

// ---- Оружие --------------------------------------------------

function buildClub(spec) {
  const g = new THREE.Group();
  const col = spec.weapon.color;
  const handleLen = REF * 0.18;
  const headR = REF * 0.05;
  const handle = new THREE.Mesh(
    new THREE.CylinderGeometry(REF * 0.018, REF * 0.022, handleLen, 6),
    mat(col),
  );
  handle.position.y = -handleLen / 2;
  g.add(handle);
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(headR, 8, 6),
    mat(col),
  );
  head.position.y = -handleLen - headR * 0.3;
  g.add(head);
  return g;
}

function buildBow(spec) {
  const g = new THREE.Group();
  const col = spec.weapon.color;
  const r = REF * 0.32;
  const bow = new THREE.Mesh(
    new THREE.TorusGeometry(r, REF * 0.014, 5, 12, Math.PI * 0.7),
    mat(col),
  );
  bow.rotation.z = Math.PI / 2;
  bow.rotation.y = -Math.PI / 2;
  g.add(bow);
  const string = new THREE.Mesh(
    new THREE.CylinderGeometry(REF * 0.004, REF * 0.004, r * 1.6, 3),
    mat('#d8d8d8'),
  );
  string.position.x = -r * 0.5;
  g.add(string);
  return g;
}

function buildGreataxe(spec) {
  const g = new THREE.Group();
  const col = spec.weapon.color;
  const handleLen = REF * 0.35;
  const handle = new THREE.Mesh(
    new THREE.CylinderGeometry(REF * 0.022, REF * 0.025, handleLen, 6),
    mat('#4a3a2a'),
  );
  handle.position.y = -handleLen / 2;
  g.add(handle);
  const bladeW = REF * 0.12;
  const bladeH = REF * 0.14;
  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(bladeW, bladeH, REF * 0.02),
    mat(col, col, 0.15),
  );
  blade.position.y = -handleLen + REF * 0.02;
  blade.position.x = bladeW * 0.6;
  g.add(blade);
  return g;
}

function buildStaff(spec) {
  const g = new THREE.Group();
  const col = spec.weapon.color;
  const orbCol = spec.weapon.orbColor || '#c46bff';
  const poleLen = REF * 0.45;
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(REF * 0.014, REF * 0.018, poleLen, 6),
    mat(col),
  );
  pole.position.y = -poleLen / 2 + REF * 0.08;
  g.add(pole);
  const orbR = REF * 0.035;
  const orb = new THREE.Mesh(
    new THREE.SphereGeometry(orbR, 10, 8),
    mat(orbCol, orbCol, 0.6),
  );
  orb.position.y = REF * 0.08 + orbR;
  g.add(orb);
  return g;
}

const WEAPON_BUILDERS = {
  club: buildClub,
  bow: buildBow,
  greataxe: buildGreataxe,
  staff: buildStaff,
};

// ---- Одежда и особенности (humanoid) -------------------------

function addLoincloth(group, ref) {
  const hipY = group.userData.hipY || ref * 0.5;
  const cloth = new THREE.Mesh(
    new THREE.BoxGeometry(ref * 0.14, ref * 0.12, ref * 0.06),
    mat('#5a4a3a'),
  );
  cloth.position.set(0, hipY - ref * 0.06, ref * 0.04);
  group.add(cloth);
}

function addHood(group, ref) {
  const head = group.userData.head;
  if (!head) return;
  const headR = ref * 0.075;
  const hood = new THREE.Mesh(
    new THREE.ConeGeometry(headR * 1.4, headR * 1.8, 8),
    mat('#3a3340'),
  );
  hood.position.y = headR * 0.5;
  hood.position.z = -headR * 0.2;
  head.add(hood);
}

function addQuiver(group, ref) {
  const torso = group.userData.torso;
  if (!torso) return;
  const qLen = ref * 0.18;
  const quiver = new THREE.Mesh(
    new THREE.CylinderGeometry(ref * 0.022, ref * 0.018, qLen, 6),
    mat('#5a3a2a'),
  );
  quiver.position.set(-ref * 0.06, ref * 0.08, -ref * 0.08);
  quiver.rotation.x = -0.2;
  torso.add(quiver);
  for (let i = 0; i < 3; i++) {
    const arrow = new THREE.Mesh(
      new THREE.CylinderGeometry(ref * 0.005, ref * 0.005, ref * 0.05, 3),
      mat('#c0c0c0'),
    );
    arrow.position.set(-ref * 0.06 + (i - 1) * ref * 0.012, ref * 0.08 + qLen / 2 + ref * 0.02, -ref * 0.08);
    arrow.rotation.x = -0.2;
    torso.add(arrow);
  }
}

function addWarpaint(group, ref) {
  const torso = group.userData.torso;
  if (!torso) return;
  for (let i = 0; i < 2; i++) {
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(ref * 0.09, ref * 0.012, 4, 12),
      mat('#c0392b', '#c0392b', 0.3),
    );
    band.rotation.x = Math.PI / 2;
    band.position.y = ref * (0.15 + i * 0.08);
    torso.add(band);
  }
}

function addRobe(group, ref) {
  const hipY = group.userData.hipY || ref * 0.5;
  const robeLen = hipY;
  const robe = new THREE.Mesh(
    new THREE.ConeGeometry(ref * 0.16, robeLen, 10),
    mat('#3a2a4a'),
  );
  robe.position.y = hipY - robeLen / 2;
  group.add(robe);
}

// ---- Оружие в руке -------------------------------------------

function attachWeapon(group, spec, ref) {
  if (!spec.weapon || !spec.weapon.type) return;
  const builder = WEAPON_BUILDERS[spec.weapon.type];
  if (!builder) return;
  const weapon = builder(spec);
  const arms = group.userData.arms;
  if (!arms) return;
  if (spec.weapon.type === 'bow') {
    const shL = arms[0];
    if (shL) {
      weapon.position.y = -ref * 0.28;
      shL.add(weapon);
    }
  } else {
    const shR = arms[1];
    if (shR) {
      weapon.position.y = -ref * 0.30;
      shR.add(weapon);
    }
  }
}

const HUMANOID_FEATURES = {
  loincloth: addLoincloth,
  hood: addHood,
  quiver: addQuiver,
  warpaint: addWarpaint,
  robe: addRobe,
};

/**
 * Украшает гуманоидную модель аксессуарами по спеку шаблона.
 * Вызывается из view3d.js после сборки тела.
 */
export function decorateHumanoid(group, template) {
  const spec = getEnemySpec(template);
  if (!spec || spec.bodyType !== 'humanoid') return;
  attachWeapon(group, spec, REF);
  for (const feature of spec.features || []) {
    const fn = HUMANOID_FEATURES[feature];
    if (fn) fn(group, REF);
  }
}

/**
 * Аксессуар для skinned-врага (модель уровня героя): оружие из спека
 * крепится в ноду-слот (kaykit 'handslot.r') или кость правой руки.
 * Остальное у таких моделей запечено (посох волшебника, меч брута).
 */
export function decorateHeroGltfEnemy(group, template) {
  const spec = getEnemySpec(template);
  if (!spec || !spec.weapon || !spec.weapon.type) return;
  const slot = group.userData.weaponSlot || group.userData.handR;
  if (!slot) return;
  const builder = WEAPON_BUILDERS[spec.weapon.type];
  if (!builder) return;
  const weapon = builder(spec);
  slot.add(weapon);
  // В ноде-слоте оружие уже отцентровано в кисти; в кости руки — смещаем
  // вниз по конечности, к кисти.
  if (!group.userData.weaponSlot) weapon.position.y = -REF * 0.1;
}

// ---- Slime ---------------------------------------------------

/**
 * Добавляет глаза и ядро слизню.
 * @param group — группа актёра из view3d._makeSlimeActor
 * @param blob — меши-капля (для позиционирования глаз)
 */
export function decorateSlime(group, blob) {
  const r = blob?.geometry?.parameters?.radius || 0.25;
  for (const side of [-1, 1]) {
    const eyeR = r * 0.10;
    const eye = new THREE.Mesh(
      new THREE.SphereGeometry(eyeR, 8, 6),
      mat('#1a1a2a'),
    );
    eye.position.set(side * r * 0.30, r * 0.35, r * 0.85);
    group.add(eye);
    const glint = new THREE.Mesh(
      new THREE.SphereGeometry(eyeR * 0.35, 6, 4),
      mat('#ffffff'),
    );
    glint.position.set(side * r * 0.30 + eyeR * 0.25, r * 0.35 + eyeR * 0.25, r * 0.85 + eyeR * 0.3);
    group.add(glint);
  }
  const nucleus = new THREE.Mesh(
    new THREE.SphereGeometry(r * 0.25, 10, 8),
    mat('#3a8a5a', '#5abb8a', 0.3),
  );
  nucleus.position.set(0, r * 0.45, 0);
  group.add(nucleus);
}
