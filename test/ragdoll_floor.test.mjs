// Нижняя точка реальных моделей после телекинеза не уходит под пол.
// Гоблин (oga-knight), дикарь (kaykit), маг (wizard1) и процедурный стрелок.
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import * as THREE from '../js/vendor/three.module.js';
import { GLTFLoader } from '../js/vendor/GLTFLoader.js';
import { HERO_MODELS } from '../js/heroModel.js';
import { Ragdoll } from '../js/ragdoll.js';

const root = fileURLToPath(new URL('..', import.meta.url));
globalThis.self = globalThis;

const origLoad = THREE.FileLoader.prototype.load;
THREE.FileLoader.prototype.load = function (url, onLoad, onProgress, onError) {
  const clean = typeof url === 'string' ? url.split('?')[0] : url;
  const path = repoFile(clean);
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

let failed = 0;
function check(name, cond) {
  if (cond) console.log('  OK  ', name);
  else { failed++; console.log('  FAIL', name); }
}

function meshMinY(root) {
  let min = Infinity;
  const v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh || o.userData?._accessory) return;
    if (o === root.userData?.hp || o === root.userData?.ring) return;
    const pos = o.geometry?.attributes?.position;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 220));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i);
      if (o.isSkinnedMesh) o.applyBoneTransform(i, v);
      else v.applyMatrix4(o.matrixWorld);
      if (o.isSkinnedMesh) v.applyMatrix4(o.matrixWorld);
      if (v.y < min) min = v.y;
    }
  });
  return min;
}

function repoFile(url) {
  if (typeof url !== 'string' || !url) return null;
  if (url.startsWith(root)) return url;
  if (url.startsWith('assets/')) return `${root}${url}`;
  if (url.startsWith('/assets/')) return `${root}${url.slice(1)}`;
  return null;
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

function makeView() {
  const canvas = { clientWidth: 800, clientHeight: 600, addEventListener() {}, style: {} };
  const view = new BoardView(canvas);
  view.world = {
    w: 14, h: 14,
    get() { return { tile: { solid: false }, destroyed: false }; },
  };
  return view;
}

// Телепорт под пол — это десятки сантиметров и ниже, не щель в 2 см у плитки.
const FLOOR_LIMIT = -0.05;

async function throwModel(id, template, heightM) {
  const view = makeView();
  view._enemyGltfs[id] = await loadTemplate(id);
  const actor = {
    id: `${id}-1`, name: template, template, x: 4, y: 5, z: 0,
    facing: 2, isPlayer: false, color: '#ccc', hp: 10, maxHp: 10, heightM,
    anim: { bob: 0, act: 0, hurt: 0, slam: 0 },
    renderPos() { return { x: this.x, y: this.y, z: this.z || 0 }; },
  };
  view._syncActors([actor], 0, [], 1 / 60);
  const group = [...view._actors.values()].find((g) => g.userData.modelKind === 'heroGltf');
  check(`${id}: модель heroGltf`, !!group);
  if (!group) return;
  const before = meshMinY(group);
  check(`${id}: до толчка стоит на полу (${before.toFixed(3)})`, before > FLOOR_LIMIT && before < 0.4);

  actor.anim.ragdoll = {
    dir: { x: 1, y: 0 }, remaining: 2, from: { x: 4, y: 5 }, to: { x: 7, y: 5 },
    obstacle: null, flight: true,
  };
  actor.x = 7;
  let minAll = before;
  let settled = null;
  for (let i = 0; i < 160; i++) {
    view._syncActors([actor], i / 60, [], 1 / 60);
    const y = meshMinY(group);
    if (y < minAll) minAll = y;
    if (!view._ragdoll.activeFor(actor) && settled == null && i > 20) settled = y;
  }
  check(`${id}: за слэм модель не проваливается (minY=${minAll.toFixed(3)})`, minAll > FLOOR_LIMIT);
  check(`${id}: после ragdoll стоит на полу (${settled?.toFixed(3)})`, settled != null && settled > 0.02);
  Ragdoll.clearAll();
}

check('штамп сборки в ragdoll.js', Ragdoll.build === 'm107');

await throwModel('oga-knight', 'goblin', 1.35);
await throwModel('kaykit', 'brute', 1.95);
await throwModel('wizard1', 'mage_foe', 1.72);

{
  const view = makeView();
  const actor = {
    id: 'archer-1', name: 'archer', template: 'archer', x: 4, y: 5, z: 0,
    facing: 2, isPlayer: false, color: '#b07a3a', hp: 10, maxHp: 10, heightM: 1.72,
    anim: { bob: 0, act: 0, hurt: 0, slam: 0 },
    renderPos() { return { x: this.x, y: this.y, z: 0 }; },
  };
  view._syncActors([actor], 0, [], 1 / 60);
  const group = [...view._actors.values()][0];
  check('стрелок: процедурный гуманоид', group?.userData.modelKind === 'humanoid');
  actor.anim.ragdoll = {
    dir: { x: 1, y: 0 }, remaining: 2, from: { x: 4, y: 5 }, to: { x: 7, y: 5 },
    obstacle: null, flight: true,
  };
  actor.x = 7;
  let minAll = Infinity;
  let settled = null;
  for (let i = 0; i < 160; i++) {
    view._syncActors([actor], i / 60, [], 1 / 60);
    const y = meshMinY(group);
    if (y < minAll) minAll = y;
    if (!view._ragdoll.activeFor(actor) && settled == null && i > 20) settled = y;
  }
  check(`стрелок: за слэм не под полом (minY=${minAll.toFixed(3)})`, minAll > FLOOR_LIMIT);
  check(`стрелок: после ragdoll на полу (${settled?.toFixed(3)})`, settled != null && settled > 0.02);
  Ragdoll.clearAll();
}

if (failed) {
  console.log(`Ошибок: ${failed}`);
  process.exit(1);
}
console.log('ТЕСТ ПОЛА RAGDOLL ПРОЙДЕН ✔');
