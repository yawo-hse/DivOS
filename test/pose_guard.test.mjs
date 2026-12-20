// Страж позы: переворот на 180° и тело под ступнями возвращаются
// к позе появления, в лог уходит одна строка, а не кадр за кадром.
import * as THREE from '../js/vendor/three.module.js';
import { capturePoseHome, enforceActorPose, POSE_RULES, samplePose } from '../js/poseGuard.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log('  OK  ', name);
  else { failed++; console.log('  FAIL', name); }
}

function slimeGroup() {
  const group = new THREE.Group();
  const r = 0.55 * 0.45;
  const blob = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10));
  blob.position.y = r * 0.82;
  blob.scale.set(1.15, 0.75, 1.15);
  group.add(blob);
  group.position.set(3, 0.05, 4);
  group.userData.visualYaw = 1.2;
  group.rotation.y = 1.2;
  capturePoseHome(group);
  return { group, blob };
}

check('в списке четыре правила', POSE_RULES.map((r) => r.id).join(',') === 'finite,upright,above-floor,body-above-feet');

{
  const { group } = slimeGroup();
  const note = enforceActorPose(group, { name: 'Слизень', now: 1000 });
  const s = samplePose(group);
  check('стоящий слизень не трогаем', note == null && s.upY > 0.99 && s.minY > -0.05);
}

{
  const { group, blob } = slimeGroup();
  group.userData.modelKind = 'slime';
  group.userData.blobBaseScale = { x: 1.15, y: 0.75, z: 1.15 };
  group.userData.blobRestY = blob.position.y;
  blob.scale.set(1.15, 0.75 * 0.94, 1.15);
  blob.position.y = blob.position.y - 0.012;
  group.updateMatrixWorld(true);
  const s = samplePose(group);
  check('idle-сжатие слизня не уводит под пол', s.minY >= -0.05);
  const note = enforceActorPose(group, { name: 'Слизень', now: 8000 });
  check('страж молчит на idle-позе', note == null);
}

{
  const { group } = slimeGroup();
  group.rotation.z = Math.PI;
  group.updateMatrixWorld(true);
  const before = samplePose(group);
  check('переворот на 180° уводит меш под пол', before.upY < 0 && before.minY < -0.3);
  const note = enforceActorPose(group, { name: 'Слизень', now: 1000 });
  const after = samplePose(group);
  check('после стража слизень снова прямо', after.upY > 0.99 && after.minY > -0.05);
  check('курс и клетка сохранились', Math.abs(group.rotation.y - 1.2) < 1e-6 && group.position.x === 3 && group.position.z === 4);
  check('в лог одна причина', note === 'Слизень: перевёрнут, под полом, тело под ступнями — поставлен прямо');
  group.rotation.z = Math.PI;
  const again = enforceActorPose(group, { name: 'Слизень', now: 1500 });
  check('повтор в ту же секунду в лог не пишется', again == null && samplePose(group).upY > 0.99);
  group.rotation.z = Math.PI;
  const later = enforceActorPose(group, { name: 'Слизень', now: 4000 });
  check('через две секунды строка снова есть', later != null && later.startsWith('Слизень:'));
}

{
  const group = new THREE.Group();
  group.position.y = 0.05;
  group.userData.visualYaw = 0.4;
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.2, 0.3));
  body.position.y = 0.8;
  group.add(body);
  capturePoseHome(group);
  body.position.y = -0.7;
  const note = enforceActorPose(group, { name: 'Дикарь', now: 1000 });
  check('тело под ступнями возвращается домой', Math.abs(body.position.y - 0.8) < 1e-6);
  check('дикарь в логе', note === 'Дикарь: под полом, тело под ступнями — поставлен прямо');
  check('после правки правила молчат', enforceActorPose(group, { name: 'Дикарь', now: 5000 }) == null);
}

{
  const { group } = slimeGroup();
  group.position.set(NaN, NaN, NaN);
  const note = enforceActorPose(group, { name: 'Слизень', now: 1000 });
  const s = samplePose(group);
  check('NaN в позиции чинится', note != null && note.includes('координаты') && s.finite && s.minY > -0.05);
}

globalThis.self = globalThis;
const { BoardView } = await import('../js/view3d.js');
{
  const canvas = { clientWidth: 800, clientHeight: 600, addEventListener() {}, style: {} };
  const view = new BoardView(canvas);
  view.world = { w: 8, h: 8, get() { return { tile: { solid: false }, destroyed: false }; } };
  const actor = {
    id: 'slime-1', name: 'Слизень', template: 'slime', x: 3, y: 3, z: 0,
    facing: 2, isPlayer: false, color: '#6abf8a', hp: 10, maxHp: 10, heightM: 0.55,
    anim: { bob: 0, act: 0, hurt: 0, slam: 0 },
    renderPos() { return { x: this.x, y: this.y, z: 0 }; },
  };
  const lines = [];
  view.onPoseLog = (text) => lines.push(text);
  view._syncActors([actor], 0, [], 1 / 60);
  const group = [...view._actors.values()][0];
  check('кадр собирает слизня', group?.userData.modelKind === 'slime' && group.userData.poseHome?.length > 0);
  group.rotation.z = Math.PI;
  view._syncActors([actor], 0.2, [], 1 / 60);
  group.updateMatrixWorld(true);
  const e = group.matrixWorld.elements;
  const upY = e[5] / (Math.hypot(e[4], e[5], e[6]) || 1);
  check('кадр сам не оставляет крен', upY > 0.9 && Math.abs(group.rotation.z) < 1e-6);
  // Страж — на случай, если крен пришёл уже после обычной позы кадра.
  group.rotation.z = Math.PI;
  group.updateMatrixWorld(true);
  view._keepActorPose(actor, group);
  group.updateMatrixWorld(true);
  const e2 = group.matrixWorld.elements;
  const up2 = e2[5] / (Math.hypot(e2[4], e2[5], e2[6]) || 1);
  check('страж ставит слизня прямо', up2 > 0.9);
  check('страж пишет лог', lines.length === 1 && lines[0].includes('Слизень'));
}

{
  const canvas = { clientWidth: 800, clientHeight: 600, addEventListener() {}, style: {} };
  const view = new BoardView(canvas);
  view.world = { w: 8, h: 8, get() { return { tile: { solid: false }, destroyed: false }; } };
  view.poseGuardEnabled = false;
  view.poseLog = [];
  const actor = {
    id: 'slime-off', name: 'Слизень', template: 'slime', x: 3, y: 3, z: 0,
    facing: 2, isPlayer: false, color: '#6abf8a', hp: 10, maxHp: 10, heightM: 0.55,
    anim: { bob: 0, act: 0, hurt: 0, slam: 0 },
    renderPos() { return { x: this.x, y: this.y, z: 0 }; },
  };
  view._syncActors([actor], 0, [], 1 / 60);
  const group = [...view._actors.values()][0];
  group.rotation.z = Math.PI;
  view._keepActorPose(actor, group);
  check('выключенный guard не правит позу', Math.abs(group.rotation.z - Math.PI) < 1e-6);
  check('выключенный guard не пишет в лог', (view.poseLog || []).length === 0);
}

{
  const group = new THREE.Group();
  group.userData.modelKind = 'heroGltf';
  group.userData.animState = 'attack';
  group.userData.visualYaw = 0.5;
  group.position.y = 0.05;
  const limb = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.4, 0.1));
  limb.position.y = 0.9;
  group.add(limb);
  capturePoseHome(group);
  limb.rotation.x = 1.4;
  group.rotation.z = Math.PI;
  group.updateMatrixWorld(true);
  enforceActorPose(group, { name: 'Рыцарь', now: 1000 });
  check('heroGltf: кости mixer не откатываются стражом', Math.abs(limb.rotation.x - 1.4) < 1e-6);
  check('heroGltf: группу всё же выпрямляем', Math.abs(group.rotation.z) < 1e-6);
}

if (failed) {
  console.log(`Ошибок: ${failed}`);
  process.exit(1);
}
console.log('ТЕСТ СТРАЖА ПОЗЫ ПРОЙДЕН ✔');
