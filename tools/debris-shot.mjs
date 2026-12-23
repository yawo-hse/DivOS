// Визуальная приёмка обломков (сага «Свободный мир», ч.1): два кадра —
// полёт и лежание. Растеризатор z-буферный, THREE-геометрии: пол-плоскость
// + каждая щепка = BoxGeometry(1) с compose-матрицей тела cannon-es.
// Запуск: node tools/debris-shot.mjs [outdir=/tmp]
import * as THREE from '../js/vendor/three.module.js';
import { DebrisSystem } from '../js/debris.js';
import { FIXED_DT } from '../js/physics3d.js';
import { FLOOR_TOP_M } from '../js/scale.js';
import { render, savePng } from './lib/raster.mjs';
import fs from 'node:fs';
import path from 'node:path';

const outdir = process.argv[2] || '/tmp';
fs.mkdirSync(outdir, { recursive: true });

const rngSeed = (s) => {
  let a = s >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const sys = new DebrisSystem({ rng: rngSeed(20261201), maxChips: 120 });
const world = { w: 14, h: 14, tiles: [] };
for (let y = 0; y < 14; y++) {
  const row = [];
  for (let x = 0; x < 14; x++) row.push({ x, y, id: 0, tile: null, destroyed: false, elevation: 0, oid: undefined });
  world.tiles.push(row);
}
sys.syncStatics(world, { groundY: FLOOR_TOP_M });
sys.spawnBurst(7.0, 7.0, 0.55, { count: 24 });

const stepTo = (sec) => { const n = Math.round(sec / FIXED_DT); for (let i = 0; i < n; i++) sys.update(FIXED_DT, world, { groundY: FLOOR_TOP_M }); };

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const boxPos = boxGeo.attributes.position;
const boxIdx = boxGeo.index;
const boxNor = boxGeo.attributes.normal;
const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const pv = new THREE.Vector3();
const a = new THREE.Vector3(); const b = new THREE.Vector3(); const c = new THREE.Vector3();
const nrm = new THREE.Vector3();

const chipTris = (chip, color) => {
  const p = chip.body.position, qq = chip.body.quaternion;
  q.set(qq.x, qq.y, qq.z, qq.w);
  pv.set(p.x, p.y, p.z);
  m4.compose(pv, q, new THREE.Vector3(chip.half.x * 2, chip.half.y * 2, chip.half.z * 2));
  const out = [];
  for (let t = 0; t < boxIdx.count / 3; t++) {
    a.fromBufferAttribute(boxPos, boxIdx.getX(t * 3)).applyMatrix4(m4);
    b.fromBufferAttribute(boxPos, boxIdx.getX(t * 3 + 1)).applyMatrix4(m4);
    c.fromBufferAttribute(boxPos, boxIdx.getX(t * 3 + 2)).applyMatrix4(m4);
    nrm.fromBufferAttribute(boxNor, boxIdx.getX(t * 3)).transformDirection(m4);
    out.push({ v: [a.clone(), b.clone(), c.clone()], n: nrm.clone(), color, kind: 'scene', rad: null });
  }
  return out;
};

const groundTris = (() => {
  const g = new THREE.PlaneGeometry(40, 40);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position, idx = g.index, nor = g.attributes.normal;
  const out = [];
  for (let t = 0; t < idx.count / 3; t++) {
    a.fromBufferAttribute(pos, idx.getX(t * 3)).setY(FLOOR_TOP_M);
    b.fromBufferAttribute(pos, idx.getX(t * 3 + 1)).setY(FLOOR_TOP_M);
    c.fromBufferAttribute(pos, idx.getX(t * 3 + 2)).setY(FLOOR_TOP_M);
    nrm.fromBufferAttribute(nor, idx.getX(t * 3));
    out.push({ v: [a.clone(), b.clone(), c.clone()], n: nrm.clone(), color: [104, 126, 94], kind: 'scene', rad: null });
  }
  return out;
})();

const WOOD = [[160, 113, 63], [138, 90, 48], [185, 138, 82]];
const shot = (file, camOff, halfW) => {
  const tris = [...groundTris];
  for (const chip of sys._chips) tris.push(...chipTris(chip, WOOD[chip.colorIdx]));
  const cam = new THREE.Vector3(7 + camOff[0], camOff[1], 7 + camOff[2]);
  const img = render(tris, cam, new THREE.Vector3(7, 0.1, 7), halfW);
  savePng(path.join(outdir, file), img);
  console.log(`${file}: щепок ${sys._chips.length}, спят ${sys.resting}`);
};

stepTo(0.45);
shot('debris-flight.png', [0.5, 6.5, 7.5], 3.4);
stepTo(2.55);
shot('debris-rest.png', [0.5, 5.5, 6.5], 3.0);
console.log('resting:', sys.resting, '/', sys.count);
