// =============================================================
// DivOS — страж позы. Не чинит ragdoll, а не даёт сломанной позе
// остаться на экране: каждый кадр сверяет актёра со списком правил
// и, если правило не выполнено, ставит его как в мире положено.
// Курс (yaw) сохраняется, клетка не меняется. Кости и меши
// возвращаются к позе, снятой в момент появления актёра.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { FLOOR_TOP_M } from './scale.js';

// Ниже этой отметки модель уже не «стоит в плитке», а провалилась.
const FLOOR_MIN = -0.05;
// Куда поднимаем нижнюю точку, чтобы следующее сравнение прошло.
const FLOOR_LIFT_TO = -0.04;
// cos угла от вертикали. 0.92 ≈ 23°: завал и переворот на 180° не проходят,
// дрожание решателя — проходит.
const UPRIGHT_MIN = 0.92;
const LOG_GAP_MS = 2000;

const _v = new THREE.Vector3();

/**
 * Обязательные условия позы. ok(sample) === false — актёра ставим прямо.
 * sample: { finite, upY, minY, maxY, footY, above, below }.
 */
export const POSE_RULES = [
  {
    id: 'finite',
    fault: 'координаты сломались',
    ok: (s) => s.finite,
  },
  {
    id: 'upright',
    fault: 'перевёрнут',
    ok: (s) => s.upY >= UPRIGHT_MIN,
  },
  {
    id: 'above-floor',
    fault: 'под полом',
    ok: (s) => s.minY >= FLOOR_MIN,
  },
  {
    id: 'body-above-feet',
    fault: 'тело под ступнями',
    ok: (s) => s.below <= s.above + 0.08,
  },
];

/** Снимок локальных трансформов до первого слэма. Группу не трогаем: её двигает ход. */
export function capturePoseHome(group) {
  const skip = new Set([group.userData?.hp, group.userData?.ring].filter(Boolean));
  const nodes = [];
  group.traverse((o) => {
    if (o === group || skip.has(o)) return;
    nodes.push({
      node: o,
      pos: o.position.clone(),
      quat: o.quaternion.clone(),
      scale: o.scale.clone(),
    });
  });
  group.userData.poseHome = nodes;
  return nodes;
}

/** Мир: вверх группы, низ и верх меша. Для кожи — вершины после костей. */
export function samplePose(group) {
  group.updateMatrixWorld(true);
  const e = group.matrixWorld.elements;
  const col = Math.hypot(e[4], e[5], e[6]) || 1;
  const upY = e[5] / col;
  const p = group.position;
  const q = group.quaternion;
  const finite = [p.x, p.y, p.z, q.x, q.y, q.z, q.w, upY].every(Number.isFinite);
  const footY = Number.isFinite(p.y) ? p.y : 0;
  let minY = Infinity;
  let maxY = -Infinity;
  let saw = false;
  const skip = new Set([group.userData?.hp, group.userData?.ring].filter(Boolean));
  group.traverse((o) => {
    if (!o.isMesh || skip.has(o) || o.userData?._accessory || !o.visible) return;
    const pos = o.geometry?.attributes?.position;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 240));
    for (let i = 0; i < pos.count; i += step) {
      _v.fromBufferAttribute(pos, i);
      if (o.isSkinnedMesh && o.skeleton) o.applyBoneTransform(i, _v);
      _v.applyMatrix4(o.matrixWorld);
      if (_v.y < minY) minY = _v.y;
      if (_v.y > maxY) maxY = _v.y;
      saw = true;
    }
  });
  if (!saw) {
    minY = footY;
    maxY = footY + 1;
  }
  return {
    finite,
    upY,
    minY,
    maxY,
    footY,
    above: maxY - footY,
    below: footY - minY,
  };
}

function putUpright(group) {
  const p = group.position;
  if (![p.x, p.y, p.z].every(Number.isFinite)) {
    group.position.set(
      Number.isFinite(p.x) ? p.x : 0,
      Number.isFinite(p.y) ? p.y : FLOOR_TOP_M,
      Number.isFinite(p.z) ? p.z : 0,
    );
  }
  const q = group.quaternion;
  if (![q.x, q.y, q.z, q.w].every(Number.isFinite)) group.quaternion.identity();

  // Skinned hero: кости ведёт AnimationMixer, poseHome — снимок idle, его
  // нельзя откатывать каждый кадр, иначе клип Attack/Walk не виден.
  const home = group.userData.poseHome;
  if (home && group.userData.modelKind !== 'heroGltf') {
    for (const rec of home) {
      rec.node.position.copy(rec.pos);
      rec.node.quaternion.copy(rec.quat);
      rec.node.scale.copy(rec.scale);
    }
  }
  // Курс взгляда, не эйлер перевёрнутой позы: у него yaw врёт.
  const yaw = Number.isFinite(group.userData.visualYaw) ? group.userData.visualYaw : 0;
  group.rotation.set(0, yaw, 0);
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    if (o.isSkinnedMesh && o.skeleton) o.skeleton.update();
  });

  const after = samplePose(group);
  if (after.minY < FLOOR_MIN) {
    group.position.y += Math.min(2, FLOOR_LIFT_TO - after.minY);
    group.updateMatrixWorld(true);
  }
}

/**
 * Проверяет правила. Если какое-то не выполнено — ставит актёра прямо.
 * Возвращает строку для лога или null (в том числе когда правка была,
 * но такая же строка уже писалась меньше LOG_GAP_MS назад).
 */
export function enforceActorPose(group, { name = 'актёр', now = 0 } = {}) {
  const sample = samplePose(group);
  const failed = POSE_RULES.filter((rule) => !rule.ok(sample));
  if (!failed.length) return null;
  putUpright(group);
  const prev = group.userData._poseLoggedAt ?? -Infinity;
  if (now - prev < LOG_GAP_MS) return null;
  group.userData._poseLoggedAt = now;
  return `${name}: ${failed.map((rule) => rule.fault).join(', ')} — поставлен прямо`;
}
