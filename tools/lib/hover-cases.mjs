// Кейсы галереи багов ховера (#226) — общие для марша (hover-bug-gallery.mjs)
// и shell (hover-bug-gallery-shell.mjs). Сцены/курсоры — см. docs/hover-bugs/MANIFEST.md.
import { BoardView } from '../../js/view3d.js';
import * as THREE from '../../js/vendor/three.module.js';

export const mkBox = (cx, cz, w, d, hTop, hBot = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, hTop - hBot, d), new THREE.MeshBasicMaterial());
  m.position.set(cx, (hTop + hBot) / 2, cz);
  m.updateMatrixWorld(true);
  return m;
};
export const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

export const buildScene = (spec) => {
  const bv = Object.create(BoardView.prototype);
  bv.world = { w: 26, h: 26, get: () => ({}) };
  const slabs = [mkBox(0, 0, 30, 30, 0.05)];
  const objs = [];
  for (const s of spec) {
    if (s.type === 'box') {
      const m = mkBox(s.x, s.z, s.w, s.d, s.top, s.bot ?? 0.05);
      if (s.ry) { m.rotation.y = s.ry; m.updateMatrixWorld(true); }
      objs.push([s.id, m]);
    } else if (s.type === 'cyl') {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(s.r, s.r, s.h, 16), new THREE.MeshBasicMaterial());
      m.position.set(s.x, s.h / 2 + (s.bot ?? 0.05), s.z);
      m.updateMatrixWorld(true);
      objs.push([s.id, m]);
    } else if (s.type === 'wall') {
      slabs.push(mkBox(s.x, s.z, s.w, s.d, s.top, 0.05));
    }
  }
  bv._slabs = slabs;
  bv._objMeshes = new Map(objs);
  bv._hoverTerrain = bv._makeTerrainHover();
  bv._hoverRingKey = null;
  bv._makeGroundSampler = () => (() => 0.05);
  return bv;
};


// ── кейсы (координаты см. MANIFEST.md) ──
export const CASES = [
  {
    id: 'G1-us-wall-tight',
    title: 'Ус у стены: центр вплотную (0.05)',
    klass: 'ус',
    repro: 'prod-01',
    scene: [{ type: 'wall', x: -3.5, z: 0, w: 1, d: 9, top: 2.8 }],
    cursor: [-2.95, 0.05, 0], normal: [0, 1, 0],
    cam: [-1.0, 1.6, 3.0], look: [-3.0, 0.45, 0], half: 1.6,
    expect: 'Перелив на фасад — узкая складка у основания (2–3 станции, высота ≤ ~0.15).',
  },
  {
    id: 'G2-us-corner-crate-facade',
    title: 'Ус в углу: ящик у стены, курсор у фасада',
    klass: 'ус',
    repro: 'prod-01',
    scene: [
      { type: 'wall', x: -3.5, z: 0, w: 1, d: 9, top: 2.8 },
      { type: 'wall', x: 0, z: -3.5, w: 9, d: 1, top: 2.8 },
      { type: 'box', id: 'c', x: -2.0, z: -1.3, w: 0.8, d: 0.8, top: 0.83 },
    ],
    cursor: [-2.0, 0.05, -0.85], normal: [0, 1, 0],
    cam: [-0.4, 2.6, 1.2], look: [-2.3, 0.3, -1.5], half: 2.0,
    expect: 'Кольцо у фасада ящика; перелив на ящик скромный, на стену — складка у основания.',
  },
  {
    id: 'G3-corner-crate-face-cascade',
    title: 'Каскад на грани ящика в углу (под пол + разрыв + парус)',
    klass: 'каскад',
    repro: 'prod-03',
    scene: [
      { type: 'wall', x: -3.5, z: 0, w: 1, d: 9, top: 2.8 },
      { type: 'wall', x: 0, z: -3.5, w: 9, d: 1, top: 2.8 },
      { type: 'box', id: 'c', x: -2.0, z: -1.3, w: 0.8, d: 0.8, top: 0.83 },
    ],
    cursor: [-2.0, 0.45, -0.90], normal: [0, 0, 1],
    cam: [-1.2, 2.4, 1.6], look: [-2.1, 0.4, -1.2], half: 1.9,
    expect: 'Вертикальное кольцо в плоскости грани; вершины не ниже основания, без разрывов.',
  },
  {
    id: 'G4-corner-crate-side-edge',
    title: 'Каскад у бокового ребра ящика в углу',
    klass: 'каскад',
    repro: 'prod-03',
    scene: [
      { type: 'wall', x: -3.5, z: 0, w: 1, d: 9, top: 2.8 },
      { type: 'wall', x: 0, z: -3.5, w: 9, d: 1, top: 2.8 },
      { type: 'box', id: 'c', x: -2.0, z: -1.3, w: 0.8, d: 0.8, top: 0.83 },
    ],
    cursor: [-1.55, 0.5, -1.3], normal: [1, 0, 0],
    cam: [-0.6, 2.4, 1.4], look: [-1.9, 0.4, -1.3], half: 1.9,
    expect: 'Эталонный перегиб грань→грань (боковое ребро ящика — эталон #224): без провалов под пол.',
  },
  {
    id: 'G5-us-slot-crate-wall',
    title: 'Ус в щели: ящик вплотную к стене (0.1), курсор в щели',
    klass: 'ус',
    repro: 'prod-01',
    scene: [
      { type: 'wall', x: -3.5, z: 0, w: 1, d: 9, top: 2.8 },
      { type: 'box', id: 'c', x: -2.55, z: -1.3, w: 0.8, d: 0.8, top: 0.83 },
    ],
    cursor: [-2.98, 0.05, -1.3], normal: [0, 1, 0],
    cam: [-1.4, 2.4, 0.4], look: [-2.9, 0.3, -1.3], half: 1.6,
    expect: 'Кольцо в щели — на полу, складки на обеих стенках щели у самого основания.',
  },
  {
    id: 'G6-sail-crate-by-wall',
    title: 'Парус: ящик у стены, курсор у фасада',
    klass: 'парус',
    repro: 'prod-02',
    scene: [
      { type: 'wall', x: -3.5, z: 0, w: 1, d: 9, top: 2.8 },
      { type: 'box', id: 'c', x: -2.55, z: -1.3, w: 0.8, d: 0.8, top: 0.83 },
    ],
    cursor: [-2.55, 0.05, -0.82], normal: [0, 1, 0],
    cam: [-1.6, 2.2, 1.0], look: [-2.6, 0.3, -1.2], half: 1.7,
    expect: 'Полоса у фасада ящика лежит на полу/фасаде; никаких «парусов» над кольцом.',
  },
  {
    id: 'G7-us-slot-two-crates',
    title: 'Ус в щели между двумя ящиками (0.08)',
    klass: 'ус',
    repro: 'prod-01',
    scene: [
      { type: 'box', id: 'c1', x: 2.0, z: -1.3, w: 0.8, d: 0.8, top: 0.83 },
      { type: 'box', id: 'c2', x: 2.88, z: -1.3, w: 0.8, d: 0.8, top: 0.83 },
    ],
    cursor: [2.44, 0.05, -1.3], normal: [0, 1, 0],
    cam: [3.8, 2.0, 0.4], look: [2.4, 0.3, -1.3], half: 1.6,
    expect: 'Кольцо в щели — на полу; складки на боках обоих ящиков у основания.',
  },
  {
    id: 'G8-sail-stacked-crates',
    title: 'Парус у подножия малого ящика на крыше большого («стакан»)',
    klass: 'парус',
    repro: 'prod-02',
    scene: [
      { type: 'box', id: 'big', x: 4, z: -2, w: 1.6, d: 1.6, top: 0.83 },
      { type: 'box', id: 'small', x: 4.5, z: -2.5, w: 0.6, d: 0.6, top: 1.25, bot: 0.83 },
    ],
    cursor: [4.15, 0.88, -2.0], normal: [0, 1, 0],
    cam: [2.8, 2.6, -0.2], look: [4.3, 0.8, -2.2], half: 1.8,
    expect: 'Кольцо на крыше большого ящика у подножия малого — складка на бок малого у основания.',
  },
  {
    id: 'G9-us-corner-crate-in-corner',
    title: 'Ус: ящик в самом углу комнаты, курсор у фасада',
    klass: 'ус',
    repro: 'prod-02',
    scene: [
      { type: 'wall', x: -3.5, z: 0, w: 1, d: 9, top: 2.8 },
      { type: 'wall', x: 0, z: -3.5, w: 9, d: 1, top: 2.8 },
      { type: 'box', id: 'c', x: -2.5, z: -2.5, w: 0.8, d: 0.8, top: 0.83 },
    ],
    cursor: [-2.5, 0.05, -2.05], normal: [0, 1, 0],
    cam: [-1.0, 2.8, -0.2], look: [-2.6, 0.3, -2.4], half: 2.0,
    expect: 'Кольцо у фасада ящика в углу — складки у оснований, без длинных «усов» по стенам.',
  },
];

