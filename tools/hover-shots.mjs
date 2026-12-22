// Генератор кадров ховера для визуальной оценки (#224 п.4.1).
// Программный растеризатор (z-буфер, ортокамера, flat-shading) — без WebGL:
// та же геометрия, что решает view3d. Кадры: /tmp/hover-shots/*.png
// Запуск: node tools/hover-shots.mjs [выходной каталог]
import { BoardView } from '../js/view3d.js';
import * as THREE from '../js/vendor/three.module.js';
import { render, savePng } from './lib/raster.mjs';
import path from 'node:path';
import fs from 'node:fs';

const OUT = process.argv[2] || '/tmp/hover-shots';
fs.mkdirSync(OUT, { recursive: true });

const mkBox = (cx, cz, w, d, hTop, hBot = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, hTop - hBot, d), new THREE.MeshBasicMaterial());
  m.position.set(cx, (hTop + hBot) / 2, cz);
  m.updateMatrixWorld(true);
  return m;
};
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
// ── сцена (та же, что в тестах) ──
const bv = Object.create(BoardView.prototype);
bv.world = { w: 26, h: 26, get: () => ({}) };
const floor = mkBox(0, 0, 30, 30, 0.05);
const wall = mkBox(-3.5, 0, 1, 9, 2.8, 0.05);
const crate = mkBox(2.5, -1.5, 0.8, 0.8, 0.83, 0.05);
const crateNear = mkBox(-2.6, -1.5, 0.8, 0.8, 0.83, 0.05);
const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.2, 24), new THREE.MeshBasicMaterial());
barrel.position.set(6, 0.65, 0); barrel.updateMatrixWorld(true);
bv._slabs = [floor, wall];
bv._objMeshes = new Map([['crate', crate], ['crateNear', crateNear], ['barrel', barrel]]);
bv._hoverTerrain = bv._makeTerrainHover();
bv._hoverRingKey = null;
bv._makeGroundSampler = () => (() => 0.05);

// ── сборка треугольников меша в мировых координатах ──
const meshTris = (mesh, color, kind, filter) => {
  const g = mesh.geometry;
  const pos = g.attributes.position;
  const idx = g.index;
  const nor = g.attributes.normal;
  const tris = [];
  const nrm = new THREE.Vector3();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const triCount = idx ? idx.count / 3 : pos.count / 3;
  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0).applyMatrix4(mesh.matrixWorld);
    b.fromBufferAttribute(pos, i1).applyMatrix4(mesh.matrixWorld);
    c.fromBufferAttribute(pos, i2).applyMatrix4(mesh.matrixWorld);
    if (nor) nrm.fromBufferAttribute(nor, i0).transformDirection(mesh.matrixWorld);
    else nrm.set(0, 1, 0);
    if (filter && !filter(a, b, c)) continue;
    tris.push({ v: [a.clone(), b.clone(), c.clone()], n: nrm.clone(), color, kind, rad: null });
  }
  return tris;
};

// ── кадры ──
const sceneTris = [
  ...meshTris(floor, [104, 126, 94], 'scene'),
  ...meshTris(wall, [122, 132, 148], 'scene'),
  ...meshTris(crate, [161, 120, 90], 'scene'),
  ...meshTris(crateNear, [161, 120, 90], 'scene'),
  ...meshTris(barrel, [138, 90, 68], 'scene'),
];
const ringTris = () => {
  const g = bv._hoverTerrainRing.geometry;
  const pos = g.attributes.position, rad = g.attributes.aRadius, idx = g.index;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const tris = [];
  for (let t = 0; t < idx.count / 3; t++) {
    const i0 = idx.getX(t * 3), i1 = idx.getX(t * 3 + 1), i2 = idx.getX(t * 3 + 2);
    a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
    // Радиус переносится на фрагмент ШЕЙДЕРОМ (vR = aRadius, полоса
    // 0.35..0.43 с AA 0.015) — растеризатор эмулирует это по барицентрикам.
    tris.push({
      v: [a.clone(), b.clone(), c.clone()], n: null, color: [255, 214, 92], kind: 'band',
      rad: [rad.getX(i0), rad.getX(i1), rad.getX(i2)],
    });
  }
  return tris;
};
const discTris = () => {
  const g = bv._hoverTerrainDisc.geometry;
  const pos = g.attributes.position, idx = g.index;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const tris = [];
  for (let t = 0; t < idx.count / 3; t++) {
    a.fromBufferAttribute(pos, idx.getX(t * 3));
    b.fromBufferAttribute(pos, idx.getX(t * 3 + 1));
    c.fromBufferAttribute(pos, idx.getX(t * 3 + 2));
    tris.push({ v: [a.clone(), b.clone(), c.clone()], n: null, color: [214, 178, 74], kind: 'disc', rad: null });
  }
  return tris;
};

const run = (p) => {
  bv._hoverRingKey = null;
  bv._updateHoverRing({ point: p, normal: V3(0, 1, 0) });
};

const shots = [
  { name: 'wall-0.30', point: V3(-2.70, 0.05, 0), cam: V3(-0.4, 2.3, 3.6), look: V3(-3.0, 0.5, 0), half: 1.7 },
  { name: 'wall-0.40', point: V3(-2.60, 0.05, 0), cam: V3(-0.4, 2.3, 3.6), look: V3(-3.0, 0.5, 0), half: 1.7 },
  { name: 'wall-0.50', point: V3(-2.50, 0.05, 0), cam: V3(-0.4, 2.3, 3.6), look: V3(-3.0, 0.5, 0), half: 1.7 },
  { name: 'wall-0.58', point: V3(-2.42, 0.05, 0), cam: V3(-0.4, 2.3, 3.6), look: V3(-3.0, 0.5, 0), half: 1.7 },
  { name: 'crate-0.30', point: V3(2.5, 0.05, -0.80), cam: V3(3.9, 1.9, 1.6), look: V3(2.5, 0.35, -1.4), half: 1.5 },
  { name: 'crate-0.40', point: V3(2.5, 0.05, -0.70), cam: V3(3.9, 1.9, 1.6), look: V3(2.5, 0.35, -1.4), half: 1.5 },
  { name: 'crate-0.50', point: V3(2.5, 0.05, -0.60), cam: V3(3.9, 1.9, 1.6), look: V3(2.5, 0.35, -1.4), half: 1.5 },
  { name: 'barrel-0.30', point: V3(6.60, 0.05, 0), cam: V3(7.9, 1.9, 2.3), look: V3(6.0, 0.45, 0), half: 1.4 },
  { name: 'barrel-0.45', point: V3(6.75, 0.05, 0), cam: V3(7.9, 1.9, 2.3), look: V3(6.0, 0.45, 0), half: 1.4 },
  { name: 'barrel-0.58', point: V3(6.88, 0.05, 0), cam: V3(7.9, 1.9, 2.3), look: V3(6.0, 0.45, 0), half: 1.4 },
  { name: 'mixed-wall+crate', point: V3(-2.60, 0.05, -0.70), cam: V3(-1.0, 2.2, 1.8), look: V3(-2.75, 0.35, -1.0), half: 1.9 },
];
for (const sh of shots) {
  run(sh.point);
  const tris = [...sceneTris, ...discTris(), ...ringTris()];
  const img = render(tris, sh.cam, V3(...(Array.isArray(sh.look) ? sh.look : [sh.look.x, sh.look.y, sh.look.z])), sh.half);
  savePng(path.join(OUT, `${sh.name}.png`), img);
  console.log(`${sh.name}: кадр готов`);
}
console.log(`Готово: ${shots.length} кадров → ${OUT}`);
