// Слизень и дикарь не переворачиваются на 180° вокруг ног.
// Группа остаётся вертикальной, страж позы молчит — причина, а не страховка.
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import * as THREE from '../js/vendor/three.module.js';
import { GLTFLoader } from '../js/vendor/GLTFLoader.js';
import { HERO_MODELS } from '../js/heroModel.js';

const root = fileURLToPath(new URL('..', import.meta.url));
globalThis.self = globalThis;

function repoFile(url) {
  if (typeof url !== 'string' || !url) return null;
  const clean = url.split('?')[0];
  if (clean.startsWith(root)) return clean;
  if (clean.startsWith('assets/')) return `${root}${clean}`;
  if (clean.startsWith('/assets/')) return `${root}${clean.slice(1)}`;
  return null;
}

const origLoad = THREE.FileLoader.prototype.load;
THREE.FileLoader.prototype.load = function (url, onLoad, onProgress, onError) {
  const path = repoFile(typeof url === 'string' ? url : '');
  if (path) {
    try {
      const data = readFileSync(path);
      const rt = this.responseType;
      let out = data;
      if (rt === 'arraybuffer') out = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      else if (rt === 'json') out = JSON.parse(data.toString('utf8'));
      else out = data.toString('utf8');
      setTimeout(() => onLoad && onLoad(out), 0);
    } catch (err) {
      if (onError) onError(err);
    }
    return;
  }
  return origLoad.call(this, url, onLoad, onProgress, onError);
};

const { BoardView } = await import('../js/view3d.js');
const { Ragdoll } = await import('../js/ragdoll.js');

let failed = 0;
function check(name, cond) {
  if (cond) console.log('  OK  ', name);
  else { failed++; console.log('  FAIL', name); }
}

function upY(obj) {
  obj.updateMatrixWorld(true);
  const e = obj.matrixWorld.elements;
  return e[5] / (Math.hypot(e[4], e[5], e[6]) || 1);
}

function meshMinY(group) {
  let min = Infinity;
  const v = new THREE.Vector3();
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    if (!o.isMesh || o.userData?._accessory) return;
    if (o === group.userData?.hp || o === group.userData?.ring) return;
    const pos = o.geometry?.attributes?.position;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 200));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i);
      if (o.isSkinnedMesh && o.skeleton) o.applyBoneTransform(i, v);
      v.applyMatrix4(o.matrixWorld);
      if (v.y < min) min = v.y;
    }
  });
  return min;
}

function makeView() {
  const canvas = { clientWidth: 800, clientHeight: 600, addEventListener() {}, style: {} };
  const view = new BoardView(canvas);
  view.world = { w: 14, h: 14, get() { return { tile: { solid: false }, destroyed: false }; } };
  view.poseLog = [];
  return view;
}

async function loadTemplate(id) {
  const cfg = HERO_MODELS.find((m) => m.id === id);
  const file = repoFile(cfg.path);
  const buf = readFileSync(file);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const gltf = await new Promise((res, rej) => {
    new GLTFLoader().parse(ab, file.replace(/[^/]+$/, ''), res, rej);
  });
  return { scene: gltf.scene, animations: gltf.animations || [], config: cfg };
}

function throwActor(view, actor, { flight, obstacle }) {
  view._syncActors([actor], 0, [], 1 / 60);
  const group = [...view._actors.values()].find((g) => g.userData.key === (actor.id ?? `${actor.x},${actor.y},${actor.name}`))
    || [...view._actors.values()][0];
  actor.anim.ragdoll = {
    dir: { x: 1, y: 0 },
    remaining: 3,
    from: { x: actor.x, y: actor.y },
    to: { x: actor.x + 3, y: actor.y },
    obstacle: obstacle ? { x: actor.x + 4, y: actor.y } : null,
    flight,
  };
  actor.anim.slam = obstacle ? 1 : 0;
  actor.x += 3;
  let worstUp = 1;
  let worstMin = Infinity;
  for (let i = 0; i < 100; i++) {
    view._syncActors([actor], i / 60, [], 1 / 60);
    const uy = upY(group);
    const my = meshMinY(group);
    if (uy < worstUp) worstUp = uy;
    if (my < worstMin) worstMin = my;
  }
  return { group, worstUp, worstMin };
}

check('штамп dev в исходниках', Ragdoll.build === 'dev');

{
  const view = makeView();
  const actor = {
    id: 'slime-1', name: 'Слизень', template: 'slime', x: 4, y: 5, z: 0,
    facing: 2, isPlayer: false, color: '#6abf8a', hp: 10, maxHp: 10, heightM: 0.55,
    anim: { bob: 0, act: 0, hurt: 0, slam: 0 },
    renderPos() { return { x: this.x, y: this.y, z: 0 }; },
  };
  let worstUp = 1;
  let worstMin = Infinity;
  for (let n = 0; n < 4; n++) {
    const r = throwActor(view, actor, { flight: n % 2 === 0, obstacle: n % 2 === 1 });
    if (r.worstUp < worstUp) worstUp = r.worstUp;
    if (r.worstMin < worstMin) worstMin = r.worstMin;
    Ragdoll.clearAll();
    actor.x = 4;
    actor.anim.ragdoll = null;
  }
  check(`слизень: группа не переворачивается (up=${worstUp.toFixed(2)})`, worstUp > 0.9);
  check(`слизень: меш не под полом (minY=${worstMin.toFixed(2)})`, worstMin > -0.05);
  check('слизень: страж молчит', (view.poseLog || []).length === 0);
}

const kaykit = await loadTemplate('kaykit');
{
  const view = makeView();
  view._enemyGltfs.kaykit = kaykit;
  const actor = {
    id: 'brute-1', name: 'Дикарь', template: 'brute', x: 4, y: 5, z: 0,
    facing: 2, isPlayer: false, color: '#a03a2a', hp: 40, maxHp: 40, heightM: 1.95,
    anim: { bob: 0, act: 0, hurt: 0, slam: 1 },
    renderPos() { return { x: this.x, y: this.y, z: 0 }; },
  };
  let worstUp = 1;
  let worstMin = Infinity;
  let feetAbove = false;
  for (let n = 0; n < 4; n++) {
    const r = throwActor(view, actor, { flight: false, obstacle: true });
    if (r.worstUp < worstUp) worstUp = r.worstUp;
    if (r.worstMin < worstMin) worstMin = r.worstMin;
    let head = null;
    let foot = null;
    r.group.traverse((o) => {
      if (!o.isBone) return;
      const name = o.name.toLowerCase();
      if (!head && name === 'head') head = o;
      if (!foot && name === 'footl') foot = o;
    });
    if (head && foot) {
      const hp = new THREE.Vector3();
      const fp = new THREE.Vector3();
      head.getWorldPosition(hp);
      foot.getWorldPosition(fp);
      if (fp.y > hp.y) feetAbove = true;
    }
    check(`дикарь: крен группы около нуля (${r.group.rotation.x.toFixed(3)})`, Math.abs(r.group.rotation.x) < 0.05);
    Ragdoll.clearAll();
    actor.x = 4;
    actor.anim.slam = 1;
  }
  check(`дикарь: модель heroGltf и группа прямая (up=${worstUp.toFixed(2)})`, worstUp > 0.9);
  check(`дикарь: меш не под полом (minY=${worstMin.toFixed(2)})`, worstMin > -0.05);
  check('дикарь: ступни не выше головы', !feetAbove);
  check('дикарь: страж молчит', (view.poseLog || []).length === 0);
}

if (failed) {
  console.log(`Ошибок: ${failed}`);
  process.exit(1);
}
console.log('ТЕСТ ПЕРЕВОРОТА ПРОЙДЕН ✔');
