// =============================================================
// DivOS — Гибридный «hit-react ragdoll» (уровень C)
// =============================================================
// Физика включается ТОЛЬКО на момент слэма (~0.6–0.9 c полёта и падения),
// затем поза плавно возвращается к rest. Между слэмами физический мир пуст
// и не шагает (ноль тел). Логика боя (клетки, knockback, урон) не меняется —
// ragdoll управляет ТОЛЬКО визуальными нодами (группы креатур / кости героев).
//
// СТРУКТУРА (для будущего перехода на Rapier):
//   Секция A — ENGINE ADAPTER: единственное место, знающее cannon-es.
//     Миграция на @dimforge/rapier3d = переписать только его:
//       Body(mass, shape, pos, quat)      → RigidBodyDesc.dynamic() + ColliderDesc
//       World.step(fixed, dt, sub)        → world.timestep = fixed; world.step()
//       ConeTwistConstraint               → world.createImpulseJoint(ConeTwist)
//       LockConstraint                    → world.createImpulseJoint(Fixed)
//       Plane (статик)                    → RigidBodyDesc.fixed() + ColliderDesc.cuboid
//     Риги (секция B), тайминги и синхронизация (секция C) не меняются.
//   Секция B — РИГИ: описания тел по modelKind ('humanoid', 'heroGltf', fallback).
//   Секция C — ЖИЗНЕННЫЙ ЦИКЛ: startSlam → physics phase → blend phase → rest.
//     syncActor(actor, group, restPos) — точка входа из view3d._syncActors.
//
// Тайминги: PHYSICS_S ≈ 0.55 + remaining*0.12 (сильнее слэм — дольше полёт),
// BLEND_S = 2.0 (плавный возврат позы и позиции клетки, этап разработки).
// =============================================================

import * as THREE from './vendor/three.module.js';
import * as CANNON from './vendor/cannon-es.js';

// Виден в HUD. Меняется вместе с правкой ragdoll: если в игре старая строка,
// браузер держит закэшированный js/ragdoll.js.
/** Плейсхолдер в репозитории; на Pages CI подставляет m{номер PR}. */
export const RAGDOLL_BUILD = 'dev-green-12';

const PHYSICS_BASE_S = 0.55;
const PHYSICS_PER_REMAINING_S = 0.12;
const BLEND_S = 0.45;        // возврат позы к idle после слэма
const FIXED_DT = 1 / 60;
const DRIFT_MARGIN = 0.25;   // запас за точку старта/цели перелёта (м)
const GROUND_EPS = 0.02;

// =============================================================
// СЕКЦИЯ A — ENGINE ADAPTER (cannon-es; при переходе на Rapier меняется
// только этот объект и импорт выше)
// =============================================================

const Engine = {
  createWorld() {
    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0), allowSleep: true });
    world.broadphase = new CANNON.NaiveBroadphase();
    world.solver.iterations = 14;
    world.defaultContactMaterial.friction = 0.3;
    world.defaultContactMaterial.restitution = 0.28;
    return world;
  },

  ground(world, y) {
    // Переиспользуемая статик-плоскость: поднимаем под ноги слэмящегося актёра.
    let plane = world._ragdollGround;
    if (!plane) {
      plane = new CANNON.Body({ mass: 0, shape: new CANNON.Plane() });
      plane.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
      world.addBody(plane);
      world._ragdollGround = plane;
    }
    plane.position.set(0, y - GROUND_EPS, 0);
    return plane;
  },

  staticBox(world, half, pos) {
    const body = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Box(new CANNON.Vec3(half.x, half.y, half.z)),
      position: new CANNON.Vec3(pos.x, pos.y, pos.z),
    });
    world.addBody(body);
    return body;
  },

  dynamicBody(world, { pos, quat, mass }) {
    const body = new CANNON.Body({
      mass,
      position: new CANNON.Vec3(pos.x, pos.y, pos.z),
      quaternion: new CANNON.Quaternion(quat.x, quat.y, quat.z, quat.w),
      linearDamping: 0.18,
      angularDamping: 0.35,
    });
    body.allowSleep = true;
    body.sleepSpeedLimit = 0.45;
    body.sleepTimeLimit = 0.35;
    world.addBody(body);
    return body;
  },

  addBox(body, half, offset) {
    body.addShape(new CANNON.Box(new CANNON.Vec3(half.x, half.y, half.z)),
      new CANNON.Vec3(offset.x, offset.y, offset.z));
  },

  addSphere(body, r, offset) {
    body.addShape(new CANNON.Sphere(r), new CANNON.Vec3(offset.x, offset.y, offset.z));
  },

  setVelocity(body, v) { body.velocity.set(v.x, v.y, v.z); },
  setAngularVelocity(body, v) { body.angularVelocity.set(v.x, v.y, v.z); },

  coneTwist(world, bodyA, bodyB, { pivotA, pivotB, axisA, axisB, angle, twist }) {
    const c = new CANNON.ConeTwistConstraint(bodyA, bodyB, {
      pivotA: new CANNON.Vec3(pivotA.x, pivotA.y, pivotA.z),
      pivotB: new CANNON.Vec3(pivotB.x, pivotB.y, pivotB.z),
      axisA: new CANNON.Vec3(axisA.x, axisA.y, axisA.z),
      axisB: new CANNON.Vec3(axisB.x, axisB.y, axisB.z),
      angle,
      twistAngle: twist,
      collideConnected: false,
      maxForce: 1e5,
    });
    world.addConstraint(c);
    return c;
  },

  lock(world, bodyA, bodyB) {
    // collideConnected: false — иначе перекрывающиеся торс и таз расталкивают
    // друг друга при скреплении (рваное дрожание и отрыв частей).
    const c = new CANNON.LockConstraint(bodyA, bodyB, { maxForce: 1e5, collideConnected: false });
    world.addConstraint(c);
    return c;
  },

  step(world, dt) { world.step(FIXED_DT, Math.min(dt, 0.05), 3); },

  removeBody(world, body) { world.removeBody(body); },
  removeConstraint(world, c) { world.removeConstraint(c); },
};

// =============================================================
// СЕКЦИЯ B — РИГИ
// =============================================================

const state = {
  world: null,
  cellPos: null,          // (x, y, lift) => THREE.Vector3
  obstacleHeightAt: null, // (x, y) => м
  tileM: 1,
  actors: new Map(),      // actor → ragdoll state
};

// Локальный bbox поддерева ноды (в СИСТЕМЕ КООРДИНАТ ноды, не мира).
function localBox(node, directOnly = false, exclude = null) {
  node.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
  const box = new THREE.Box3();
  const tmp = new THREE.Vector3();
  const visit = (o, isDirect) => {
    if (o !== node && o.isMesh && o.geometry && (!directOnly || isDirect)
        && (!exclude || !exclude.has(o)) && !o.userData?._accessory) {
      const geo = o.geometry;
      if (!geo.boundingBox) geo.computeBoundingBox();
      const c = geo.boundingBox;
      for (let i = 0; i < 8; i++) {
        tmp.set(
          i & 1 ? c.max.x : c.min.x,
          i & 2 ? c.max.y : c.min.y,
          i & 4 ? c.max.z : c.min.z,
        ).applyMatrix4(o.matrixWorld).applyMatrix4(inv);
        box.expandByPoint(tmp);
      }
    }
    for (const ch of o.children) visit(ch, o === node);
  };
  visit(node, false);
  if (box.isEmpty()) box.set(new THREE.Vector3(-0.05, -0.05, -0.05), new THREE.Vector3(0.05, 0.05, 0.05));
  return box;
}

const clampHalf = (v) => Math.max(0.035, Math.min(0.6, v));

// Тело в точке origin ноды; шейп смещён по локальному bbox (COM в суставе).
function makeBodyAtNode(group, node, { directOnly = false, sphere = false, massMul = 1 } = {}) {
  const nodePos = node.getWorldPosition(new THREE.Vector3());
  const nodeQuat = node.getWorldQuaternion(new THREE.Quaternion());
  const body = Engine.dynamicBody(state.world, { pos: nodePos, quat: nodeQuat, mass: 1.2 * massMul });
  const exclude = group.userData?.hp || group.userData?.ring
    ? new Set([group.userData.hp, group.userData.ring].filter(Boolean))
    : null;
  const box = localBox(node, directOnly, exclude);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  if (sphere) {
    Engine.addSphere(body, clampHalf(Math.max(size.x, size.y, size.z) * 0.5) * 0.92, center);
  } else {
    Engine.addBox(body, {
      x: clampHalf(size.x * 0.5), y: clampHalf(size.y * 0.5), z: clampHalf(size.z * 0.5),
    }, center);
  }
  const vol = size.x * size.y * size.z;
  body.mass = Math.min(9, Math.max(0.3, vol * 750)) * massMul;
  body.updateMassProperties();
  // Мировая точка центра шейпа: нужна для осей констрейнтов (rest-выравнивание).
  const shapeCenterWorld = node.localToWorld(center.clone());
  return { node, body, origin: nodePos, quat: nodeQuat, shapeCenterWorld };
}

// Кость героя: шейп тянется от сустава к дочерней кости (ось любой модели).
function makeBodyAtBone(model, bone, thickness) {
  const bonePos = bone.getWorldPosition(new THREE.Vector3());
  const boneQuat = bone.getWorldQuaternion(new THREE.Quaternion());
  const body = Engine.dynamicBody(state.world, { pos: bonePos, quat: boneQuat, mass: 1.2 });
  // Направление «вниз по конечности»: к первой дочерней кости (или от таза).
  let dir = new THREE.Vector3(0, -1, 0), len = thickness * 8;
  const child = bone.children.find((c) => c.isBone) || bone.children[0];
  if (child) {
    const cp = child.getWorldPosition(new THREE.Vector3());
    const d = cp.clone().sub(bonePos);
    if (d.lengthSq() > 1e-6) { dir = bone.worldToLocal(cp.clone()).normalize(); len = d.length(); }
  }
  const half = { x: thickness, y: Math.max(0.05, len * 0.5), z: thickness };
  Engine.addBox(body, half, dir.clone().multiplyScalar(len * 0.5));
  body.mass = Math.min(6, Math.max(0.35, len * thickness * thickness * 22000));
  body.updateMassProperties();
  const shapeCenterWorld = bone.localToWorld(dir.clone().multiplyScalar(len * 0.5));
  return { node: bone, body, origin: bonePos, quat: boneQuat, boneLen: len, shapeCenterWorld };
}

// Классификатор костей трёх скелетов проекта:
//   oga-knight: pelvis / spine_1 / skull / upper_arm_l … / thigh_l …
//   kaykit:     hips / spine / head / upperarml … / upperlegl … (буква стороны без разделителя)
//   vuena:      mixamorig:Hips / Spine / Head / LeftArm … / LeftUpLeg …
function classifyBone(name) {
  let n = name.toLowerCase().replace(/^mixamorig:/, '').replace(/[_.:]/g, ' ').trim();
  // upperarml / upperlegl: сторона приклеена к концу. Не трогаем skull/ball —
  // режем только известные окончания костей.
  n = n.replace(/(arm|leg|hand|foot|wrist|toe|shoulder|eye)([lr])$/, '$1 $2');
  if (/^(hips|pelvis)$/.test(n)) return 'hips';
  if (/^(spine|spine 1|spine 2|chest)$/.test(n)) return 'spine';
  if (/^(head|skull)$/.test(n)) return 'head';
  const side = /left/.test(n) || / l$/.test(n) ? 'L' : (/right/.test(n) || / r$/.test(n) ? 'R' : null);
  if (!side) return null;
  if (/arm/.test(n) && !/fore|lower|pole|ik|hand|finger|shield/.test(n)) return `arm${side}`;
  if ((/leg|thigh/.test(n)) && !/lower|ik|foot|toe|knee/.test(n)) return `leg${side}`;
  return null;
}

function findHeroBones(model) {
  const found = {};
  model.traverse((o) => {
    if (!o.isBone || o.userData._ragSkip) return;
    const kind = classifyBone(o.name || '');
    if (kind && !(kind in found)) found[kind] = o;
  });
  return found;
}

// Риг креатуры-гуманоида (примитивы с userData.torso/head/arms/legs/pelvis).
function buildHumanoidRig(group, ud) {
  const pairs = [];
  const joints = [];
  const torsoPair = makeBodyAtNode(group, ud.torso, { massMul: 1.8 });
  pairs.push({ ...torsoPair, directOnly: true });

  const torso = torsoPair.body;
  const torsoInv = new THREE.Matrix4().copy(ud.torso.matrixWorld).invert();
  const toTorsoLocal = (wp) => wp.clone().applyMatrix4(torsoInv);
  // Ось констрейнта: направление от сустава к ЦЕНТРУ ШЕЙПА конечности,
  // в кадрах ОБОИХ тел. В rest-позе оси совпадают → решателю нечего
  // доворачивать, конечности не отрывает от корпуса.
  const jointToTorso = (pair, angle, twist) => {
    const pivotA = toTorsoLocal(pair.origin);
    const worldDir = pair.shapeCenterWorld.clone().sub(pair.origin);
    if (worldDir.lengthSq() < 1e-6) worldDir.copy(pair.origin).sub(torsoPair.origin);
    if (worldDir.lengthSq() < 1e-6) worldDir.set(0, 1, 0);
    worldDir.normalize();
    const torsoQInv = torsoPair.quat.clone().invert();
    const limbQInv = pair.quat.clone().invert();
    const axisA = worldDir.clone().applyQuaternion(torsoQInv);
    const axisB = worldDir.clone().applyQuaternion(limbQInv);
    joints.push(Engine.coneTwist(state.world, torso, pair.body, {
      pivotA, pivotB: { x: 0, y: 0, z: 0 }, axisA, axisB,
      angle, twist,
    }));
  };

  if (ud.head) {
    const headPair = makeBodyAtNode(group, ud.head, { sphere: true });
    pairs.push(headPair);
    jointToTorso(headPair, Math.PI / 5, Math.PI / 8);
  }
  for (const sh of ud.arms || []) {
    const pair = makeBodyAtNode(group, sh, { massMul: 0.4 });
    pairs.push(pair);
    jointToTorso(pair, Math.PI * 0.45, Math.PI / 10);
  }
  for (const hip of ud.legs || []) {
    const pair = makeBodyAtNode(group, hip, { massMul: 0.6 });
    pairs.push(pair);
    jointToTorso(pair, Math.PI * 0.35, Math.PI / 10);
  }
  if (ud.pelvis) {
    const pelvisPair = makeBodyAtNode(group, ud.pelvis, { directOnly: true, massMul: 0.5 });
    pairs.push(pelvisPair);
    joints.push(Engine.lock(state.world, torso, pelvisPair.body));
  }
  return { pairs, follow: torsoPair, joints };
}

// Риг героя (skinned GLTF): таз + голова + руки + ноги.
function buildHeroRig(group, model, heightM) {
  const bones = findHeroBones(model);
  const need = ['hips', 'head', 'armL', 'armR', 'legL', 'legR'];
  const have = need.filter((k) => bones[k]);
  if (have.length < 3 || !bones.hips) return null; // деградация → tumble

  const joints = [];
  const th = Math.max(0.035, heightM * 0.05);
  const pairs = [];
  const hipsPair = makeBodyAtBone(model, bones.hips, th * 1.5);
  hipsPair.body.mass = Math.min(9, 6 * heightM * 0.4);
  hipsPair.body.updateMassProperties();
  pairs.push(hipsPair);

  const hipsInv = new THREE.Matrix4().copy(bones.hips.matrixWorld).invert();
  const toHipsLocal = (wp) => wp.clone().applyMatrix4(hipsInv);
  const jointToHips = (pair, angle, twist) => {
    const pivotA = toHipsLocal(pair.origin);
    const worldDir = pair.shapeCenterWorld.clone().sub(pair.origin);
    if (worldDir.lengthSq() < 1e-6) worldDir.copy(pair.origin).sub(hipsPair.origin);
    if (worldDir.lengthSq() < 1e-6) worldDir.set(0, 1, 0);
    worldDir.normalize();
    const hipsQInv = hipsPair.quat.clone().invert();
    const limbQInv = pair.quat.clone().invert();
    const axisA = worldDir.clone().applyQuaternion(hipsQInv);
    const axisB = worldDir.clone().applyQuaternion(limbQInv);
    joints.push(Engine.coneTwist(state.world, hipsPair.body, pair.body, {
      pivotA, pivotB: { x: 0, y: 0, z: 0 }, axisA, axisB,
      angle, twist,
    }));
  };

  if (bones.head) {
    const headPair = makeBodyAtBone(model, bones.head, th * 0.9);
    pairs.push(headPair);
    jointToHips(headPair, Math.PI / 5, Math.PI / 8);
  }
  for (const key of ['armL', 'armR']) {
    if (!bones[key]) continue;
    const pair = makeBodyAtBone(model, bones[key], th * 0.8);
    pair.body.mass *= 0.4; pair.body.updateMassProperties();
    pairs.push(pair);
    jointToHips(pair, Math.PI * 0.45, Math.PI / 10);
  }
  for (const key of ['legL', 'legR']) {
    if (!bones[key]) continue;
    const pair = makeBodyAtBone(model, bones[key], th);
    pair.body.mass *= 0.6; pair.body.updateMassProperties();
    pairs.push(pair);
    jointToHips(pair, Math.PI * 0.3, Math.PI / 10);
  }
  return { pairs, follow: hipsPair, joints };
}

// Кувырок без скелета (слайм, элементаль, капсула, модель без костей).
// Крутим каплю/ядро вокруг своего центра, а не всю группу вокруг ног:
// ось у ступней переворачивает меш на 180° и оставляет его под полом.
function tumbleNode(group) {
  return group.userData.blob || group.userData.core || group;
}

function buildTumbleRig(group) {
  const node = tumbleNode(group);
  const pair = makeBodyAtNode(group, node, { massMul: 3, sphere: node !== group });
  pair.body.mass = 5;
  pair.body.updateMassProperties();
  return { pairs: [pair], follow: pair, joints: [] };
}

// =============================================================
// СЕКЦИЯ C — ЖИЗНЕННЫЙ ЦИКЛ (движко-независимая)
// =============================================================

/** Длительность визуала слэма (физика + blend), мс — для блокировки ввода героя. */
export function slamAnimDurationMs(remaining = 1) {
  const rem = Math.max(1, Number.isFinite(remaining) ? remaining : 1);
  const dur = Math.min(1.1, PHYSICS_BASE_S + rem * PHYSICS_PER_REMAINING_S);
  return Math.ceil((dur + BLEND_S) * 1000);
}

export const Ragdoll = {
  build: RAGDOLL_BUILD,

  init({ cellPos, obstacleHeightAt, tileM = 1 }) {
    state.cellPos = cellPos;
    state.obstacleHeightAt = obstacleHeightAt || (() => 1.4);
    state.tileM = tileM;
    if (!state.world) state.world = Engine.createWorld();
  },

  activeFor(actor) { return state.actors.has(actor); },

  get debugWorld() { return state.world; },

  clearAll() {
    for (const st of state.actors.values()) teardown(st);
    state.actors.clear();
  },

  // Точка входа из view3d._syncActors. Возвращает true, если ragdoll
  // ведёт позу этого актёра (тогда обычная процедурная анимация пропускается).
  // restPos — мировая позиция ПОКОЯ актёра: его логическая клетка (клетка
  // `to` толчка) с высотой ног в ней, а не текущая интерполированная позиция
  // шага. Из неё считаются и rest-позиция follow-тела (куда собираться
  // после физики), и кламп перелёта [старт … rest]: с rest = клетка from
  // модель собиралась бы обратно в стартовую клетку, а после завершения
  // ragdoll телепортировалась в итоговую.
  syncActor(actor, group, restPos) {
    if (!state.world) return false;
    let st = state.actors.get(actor);
    if (st) {
      // Повторный слэм во время blend-возврата: перезапускаем физику с
      // текущей (промежуточной) позы, иначе второй толчок терялся.
      const again = actor.anim?.ragdoll;
      if (again && st.phase === 'blend') {
        delete actor.anim.ragdoll;
        teardown(st);
        state.actors.delete(actor);
        group.updateMatrixWorld(true);
        const st2 = startSlam(actor, group, again, restPos);
        if (st2) state.actors.set(actor, st2);
      }
      return true;
    }
    const payload = actor.anim?.ragdoll;
    if (!payload) return false;
    delete actor.anim.ragdoll;
    st = startSlam(actor, group, payload, restPos);
    if (!st) return false;
    state.actors.set(actor, st);
    return true;
  },

  // Один шаг физики + синхронизация нод. Вызывается раз в кадр из view3d.
  update(dt) {
    if (!state.world || state.actors.size === 0) return;
    // Нулевой/битый dt не должен замораживать слэм навсегда.
    const stepDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : FIXED_DT;
    try {
      Engine.step(state.world, stepDt);
    } catch (err) {
      console.error(err);
      this.clearAll();
      return;
    }
    for (const [actor, st] of [...state.actors]) {
      if (!st.group.parent) { teardown(st); state.actors.delete(actor); continue; }
      st.t = (Number.isFinite(st.t) ? st.t : 0) + stepDt;
      const limit = (Number.isFinite(st.dur) ? st.dur : 0.8) + (st.blendDur || BLEND_S);
      try {
        if (st.phase === 'physics') {
          syncFromPhysics(st);
          if (st.t >= st.dur) beginBlend(st);
        } else {
          syncBlend(st);
        }
      } catch (err) {
        console.error(err);
        teardown(st);
        state.actors.delete(actor);
        continue;
      }
      if (st.phase !== 'physics' && st.t >= limit) {
        teardown(st);
        state.actors.delete(actor);
      }
    }
  },
};

// --- запуск слэма -----------------------------------------------------------

function startSlam(actor, group, payload, restPos) {
  group.updateMatrixWorld(true);
  const heightM = actor.heightM || 1.7;
  const rig = group.userData.modelKind === 'humanoid' && group.userData.torso
    ? buildHumanoidRig(group, group.userData)
    : (group.userData.modelKind === 'heroGltf' && group.userData.model
      ? buildHeroRig(group, group.userData.model, heightM)
      : null);
  const built = rig || buildTumbleRig(group);

  // Статик-плоскость под ноги актёра + бокс препятствия, об которое стукнулся.
  Engine.ground(state.world, restPos.y);
  const statics = [];
  if (payload.obstacle) {
    const h = state.obstacleHeightAt(payload.obstacle.x, payload.obstacle.y) || 1.4;
    const c = state.cellPos(payload.obstacle.x, payload.obstacle.y, h * 0.5);
    statics.push(Engine.staticBox(state.world,
      { x: state.tileM * 0.5, y: h * 0.5, z: state.tileM * 0.5 }, c));
  }

  // Импульс: сила толчка рассчитывается так, чтобы визуальный перелёт
  // покрыл дистанцию knockback (from→to). Остаток хода (rem) качает
  // вертикальный подброс и кувыркание; при нулевой дистанции (впечатал
  // в упор) — горизонтальный «панч» на месте от rem.
  const rem = Math.max(1, Number.isFinite(payload.remaining) ? payload.remaining : 1);
  const dir = payload.dir || { x: 0, y: 1 };
  const dl = Math.hypot(dir.x, dir.y) || 1; // нормализация: диагональ не быстрее

  // Дистанция перелёта в мировых метрах (по клеткам from→to).
  let travel = 0;
  if (payload.from && payload.to) {
    const fw = state.cellPos(payload.from.x, payload.from.y, 0);
    const tw = state.cellPos(payload.to.x, payload.to.y, 0);
    travel = Math.hypot(tw.x - fw.x, tw.z - fw.z);
  }

  // Время физической фазы известно заранее — из него и считаем скорость:
  // v0 = dist/T с компенсацией линейного демпфера (~1.3 эмпирически).
  const dur = Math.min(1.1, PHYSICS_BASE_S + rem * PHYSICS_PER_REMAINING_S);
  const flight = !!payload.flight; // полёт без препятствия: сбить с ног
  const speed = travel > 0.15
    ? Math.max(1.2, Math.min(5.5, (travel / dur) * 2.6))
    : 1.0 + rem * 0.9; // панч на месте
  // Полёт — чистая дуга (повыше), слэм — прижимистый подброс.
  const vy = travel > 0.15 ? (flight ? 1.8 + rem * 0.5 : 1.0 + rem * 0.6) : 1.5 + rem * 1.1;
  const follow = built.follow;
  Engine.setVelocity(follow.body, {
    x: (dir.x / dl) * speed,
    y: vy,
    z: (dir.y / dl) * speed,
  });
  // Наклон, не сальто. Полный оборот вокруг ног и есть «провал под пол».
  const tumble = travel > 0.15
    ? (flight ? 1.5 : 1.3 + rem * 0.35)
    : 1.8 + rem * 0.45;
  Engine.setAngularVelocity(follow.body, {
    x: (Math.random() - 0.5) * tumble,
    y: (Math.random() - 0.5) * tumble * 0.35,
    z: (Math.random() - 0.5) * tumble,
  });

  // rest-позы для возврата после физики. Тело follow строилось в клетке
  // from (группа ещё не передвинулась), а его rest — клетка to: сдвигаем
  // rest-позицию тела на дельту клеток, чтобы смещение визуала считалось
  // от правильной точки и перелёт from→to не обрезался клампом.
  const pairs = built.pairs.map((p) => ({
    node: p.node,
    body: p.body,
    restLocalPos: p.node.position.clone(),
    restLocalQuat: p.node.quaternion.clone(),
    restWorldY: p.body.position.y,
  }));
  const followRestPos = new THREE.Vector3(
    follow.body.position.x - group.position.x + restPos.x,
    follow.body.position.y - group.position.y + restPos.y,
    follow.body.position.z - group.position.z + restPos.z,
  ); // buildPos + (rest − groupPos)
  const st = {
    actor,
    group,
    pairs,
    follow: {
      body: follow.body,
      // Слайм: тело = капля (центр). Гуманоид/glTF: торс или таз.
      // Кватернион группы не крутим — ось у ног переворачивает модель под пол.
      node: follow.node,
      restPos: followRestPos,
      restGroupPos: restPos.clone(),
      restBodyQuat: follow.quat.clone(),
      // Стартовое смещение тела от rest (клетка from относительно to):
      // кламп перелёта разрешает полёт между стартом и целью + перелёт.
      startOffset: {
        x: follow.body.position.x - followRestPos.x,
        z: follow.body.position.z - followRestPos.z,
      },
    },
    restGroupQuat: group.quaternion.clone(),
    joints: built.joints || [],
    statics,
    phase: 'physics',
    t: 0,
    dur,
    blendDur: BLEND_S,
    blendFrom: null,
  };
  return st;
}

// --- физическая фаза: тела → ноды ------------------------------------------

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _mq = new THREE.Matrix4();
const _clampUp = new THREE.Vector3();
const _clampCur = new THREE.Quaternion();
const _clampRest = new THREE.Quaternion();

// Тело не переворачиваем: вверх локальной оси Y не ниже minUp
// (0.5 ≈ 60° от вертикали). Дальше крутить — уже сальто сквозь пол.
function clampBodyUpright(body, restQuat, minUp = 0.5) {
  if (!restQuat) return;
  _q.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
  if (_clampUp.set(0, 1, 0).applyQuaternion(_q).y >= minUp) return;
  _clampCur.copy(_q);
  _clampRest.copy(restQuat);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 8; i++) {
    const t = (lo + hi) * 0.5;
    _q.copy(_clampCur).slerp(_clampRest, t);
    if (_clampUp.set(0, 1, 0).applyQuaternion(_q).y < minUp) lo = t;
    else hi = t;
  }
  _q.copy(_clampCur).slerp(_clampRest, hi);
  body.quaternion.set(_q.x, _q.y, _q.z, _q.w);
  const av = body.angularVelocity;
  av.x *= 0.25; av.y *= 0.25; av.z *= 0.25;
}

function syncFromPhysics(st) {
  clampBodiesAboveRest(st);
  clampBodyUpright(st.follow.body, st.follow.restBodyQuat);
  const { group, follow } = st;
  const bp = follow.body.position, rest = follow.restPos;
  const bq = follow.body.quaternion;
  // Кламп перелёта: смещение от rest разрешено вдоль сегмента
  // [старт (клетка from) … цель (клетка to)] с запасом DRIFT_MARGIN
  // на отскок — визуал не улетает дальше логической траектории.
  const so = follow.startOffset;
  const clampAxis = (d, s) => {
    const lo = Math.min(s, 0) - DRIFT_MARGIN;
    const hi = Math.max(s, 0) + DRIFT_MARGIN;
    return Math.max(lo, Math.min(hi, d));
  };
  const dx = clampAxis(bp.x - rest.x, so.x);
  const dz = clampAxis(bp.z - rest.z, so.z);
  group.position.set(
    follow.restGroupPos.x + dx,
    Math.max(follow.restGroupPos.y - 0.15, follow.restGroupPos.y + (bp.y - rest.y)),
    follow.restGroupPos.z + dz,
  );
  if (follow.node === group) {
    group.quaternion.set(bq.x, bq.y, bq.z, bq.w);
  } else if (st.restGroupQuat) {
    group.quaternion.copy(st.restGroupQuat);
  }
  group.updateMatrixWorld(true);
  syncPairs(st);
  keepAboveFloor(st);
}

// Кувырок вокруг ног (tumble) заносит меш под пол. Поднимаем группу
// не больше чем на LIFT_CAP за кадр и на ту же величину — тела, иначе
// следующий кадр снова ставит группу по физике и модель дёргается.
const LIFT_CAP = 0.12;
const _floorBox = new THREE.Box3();

function keepAboveFloor(st) {
  const floorY = st.follow.restGroupPos.y;
  st.group.updateMatrixWorld(true);
  _floorBox.setFromObject(st.group, true);
  if (_floorBox.isEmpty()) return;
  const sink = floorY - _floorBox.min.y;
  if (sink <= 0.005) return;
  const lift = Math.min(sink, LIFT_CAP);
  st.group.position.y += lift;
  for (const p of st.pairs) p.body.position.y += lift;
}

// Общая плоскость пола стоит на высоте ступней. Таз и торс иначе падают
// на неё, и скин ног (ниже сустава) уходит под пол. По дуге толчка тела
// поднимаются свободно; ниже позы стоя — нет.
function clampBodiesAboveRest(st) {
  for (const p of st.pairs) {
    const floor = p.restWorldY;
    if (floor == null || p.body.position.y >= floor) continue;
    p.body.position.y = floor;
    if (p.body.velocity.y < 0) p.body.velocity.y = 0;
  }
}

function syncPairs(st) {
  for (const p of st.pairs) {
    if (p.node === st.group) continue; // tumble: группа уже синхронизирована
    p.node.updateWorldMatrix(true, false);
    const inv = _mq.copy(p.node.parent.matrixWorld).invert();
    const bp = p.body.position, bq = p.body.quaternion;
    p.node.position.set(
      inv.elements[0] * bp.x + inv.elements[4] * bp.y + inv.elements[8] * bp.z + inv.elements[12],
      inv.elements[1] * bp.x + inv.elements[5] * bp.y + inv.elements[9] * bp.z + inv.elements[13],
      inv.elements[2] * bp.x + inv.elements[6] * bp.y + inv.elements[10] * bp.z + inv.elements[14],
    );
    _q.set(bq.x, bq.y, bq.z, bq.w);
    p.node.parent.getWorldQuaternion(_qParent).invert().multiply(_q);
    p.node.quaternion.copy(_qParent);
  }
}

// --- blend-фаза: плавный возврат к rest --------------------------------------

function beginBlend(st) {
  st.phase = 'blend';
  st.blendT0 = st.t;
  st.blendFrom = {
    groupPos: st.group.position.clone(),
    groupQuat: st.group.quaternion.clone(),
    pairs: st.pairs.map((p) => ({
      pos: p.node.position.clone(),
      quat: p.node.quaternion.clone(),
    })),
  };
}

function syncBlend(st) {
  const u = Math.min(1, (st.t - st.blendT0) / st.blendDur);
  const e = u * u * (3 - 2 * u); // smoothstep
  const from = st.blendFrom;
  const { group, follow } = st;
  group.position.lerpVectors(from.groupPos, follow.restGroupPos, e);
  group.quaternion.slerpQuaternions(from.groupQuat, st.restGroupQuat, e);
  group.updateMatrixWorld(true);
  st.pairs.forEach((p, i) => {
    if (p.node === st.group) return;
    const f = from.pairs[i];
    p.node.position.lerpVectors(f.pos, p.restLocalPos, e);
    p.node.quaternion.slerpQuaternions(f.quat, p.restLocalQuat, e);
  });
}

// --- уборка -------------------------------------------------------------------

function teardown(st) {
  // Кости возвращаем в позу до слэма: обрыв физики (ошибка, clearAll)
  // иначе оставляет скелет там, куда его уронило — под полом.
  if (st.pairs && st.group) {
    for (const p of st.pairs) {
      if (p.node === st.group || !p.restLocalPos) continue;
      p.node.position.copy(p.restLocalPos);
      p.node.quaternion.copy(p.restLocalQuat);
    }
    if (st.restGroupQuat) st.group.quaternion.copy(st.restGroupQuat);
    if (st.follow?.restGroupPos) st.group.position.copy(st.follow.restGroupPos);
  }
  // Сначала констрейнты (ссылаются на тела), потом тела, потом статик-боксы.
  if (st.joints) for (const c of st.joints) Engine.removeConstraint(state.world, c);
  for (const p of st.pairs) Engine.removeBody(state.world, p.body);
  for (const s of st.statics) Engine.removeBody(state.world, s);
}

export default Ragdoll;
