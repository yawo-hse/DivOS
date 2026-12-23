// =============================================================
// DivOS — physics3d: ЕДИНСТВЕННОЕ место, знающее cannon-es.
// Вынесено из ragdoll.js (секция A) в саге «Свободный мир» (ч.1):
// обломки взрыва — второй потребитель движка наряду с рэгдоллом.
// При миграции на Rapier меняется только этот файл + импорты.
// =============================================================
import * as CANNON from './vendor/cannon-es.js';

export const FIXED_DT = 1 / 60;
export const GROUND_EPS = 0.02;

export const Engine = {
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
    } else if (!world.bodies.includes(plane)) {
      // Тело вынули из мира (debris._buildGround пересобирает ground при
      // смене рельеф/плоскость) — вернуть; кэш-ссылка сама по себе не живая.
      world.addBody(plane);
    }
    plane.position.set(0, y - GROUND_EPS, 0);
    return plane;
  },

  /**
   * Статик-heightfield (рельеф): data[xi][yi] — высота в локальной точке
   * (xi·s, yi·s), shape лежит в локальной XY-плоскости (высота = локальный Z).
   * Возвращает body — позиция/поворот варьируются снаружи (см. debris.js:
   * поворот -90° по X ставит высоту в мировой Y).
   */
  staticHeightfield(world, data, elementSize = 1) {
    const body = new CANNON.Body({ mass: 0, shape: new CANNON.Heightfield(data, { elementSize }) });
    world.addBody(body);
    return body;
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

/**
 * Отдельный мир для свободных тел (обломки): сотни статик-коробок
 * (клетки-преграды, пропы) + динамические щепки — SAP-broadphase.
 */
export function createFreeWorld() {
  const world = Engine.createWorld();
  world.broadphase = new CANNON.SAPBroadphase(world);
  return world;
}
