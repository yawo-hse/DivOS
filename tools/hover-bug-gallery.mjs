// ГАЛЕРЕЯ ИЗВЕСТНЫХ БАГОВ ХОВЕРА (#224, фидбек dev-green-84).
// Кейсы НЕ исправлены намеренно (запрос юзера): каждый — воспроизводимая
// конфигурация с измеренными нарушениями. Скрипт:
//   1) решает ховер для каждого кейса той же геометрией, что в игре;
//   2) измеряет метрики артефактов (ус/похороны/разрыв/парус/клин);
//   3) рендерит кадр программным растеризатором → docs/hover-bugs/cases/*.png;
//   4) перегенерирует docs/hover-bugs/MANIFEST.md.
// Запуск: node tools/hover-bug-gallery.mjs
// Кадры в репозитории обновлять этим же скриптом после правок ховера.
import { BoardView } from '../js/view3d.js';
import * as THREE from '../js/vendor/three.module.js';
import { render, savePng } from './lib/raster.mjs';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const OUTDIR = path.join(HERE, '..', 'docs', 'hover-bugs');

const mkBox = (cx, cz, w, d, hTop, hBot = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, hTop - hBot, d), new THREE.MeshBasicMaterial());
  m.position.set(cx, (hTop + hBot) / 2, cz);
  m.updateMatrixWorld(true);
  return m;
};
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

const buildScene = (spec) => {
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

// Метрики артефактов (пороги = пороги галереи; кейс в манифесте, если нарушен).
const TH = { whisker: 0.5, under: 0, gap: 0.75, sail: 0.25, diskSpread: 0.3 };
const measure = (bv, point, normal) => {
  bv._hoverRingKey = null;
  bv._updateHoverRing({ point, normal });
  const pos = bv._hoverTerrainRing.geometry.attributes.position;
  const dpos = bv._hoverTerrainDisc.geometry.attributes.position;
  let whisker = 0, under = 0, gap = 0, sail = 0, diskSpread = 0;
  for (let k = 0; k < 5; k++) for (let i = 0; i < 73; i++) {
    const v = k * 73 + i;
    const p = V3(pos.getX(v), pos.getY(v), pos.getZ(v));
    whisker = Math.max(whisker, p.y - point.y);
    if (p.y < point.y - 0.2) under++;
    const vj = k * 73 + ((i + 1) % 73);
    const pj = V3(pos.getX(vj), pos.getY(vj), pos.getZ(vj));
    gap = Math.max(gap, p.distanceTo(pj));
    sail = Math.max(sail, Math.abs(pj.y - p.y));
  }
  if (normal.y > 0.9) {
    for (let v = 0; v < dpos.count; v++) diskSpread = Math.max(diskSpread, Math.abs(dpos.getY(v) - point.y));
  } else {
    for (let v = 0; v < dpos.count; v++) {
      const p = V3(dpos.getX(v), dpos.getY(v), dpos.getZ(v)).sub(point);
      diskSpread = Math.max(diskSpread, Math.abs(p.dot(normal)));
    }
  }
  return { whisker, under, gap, sail, diskSpread };
};

const meshTris = (mesh, color) => {
  const g = mesh.geometry;
  const pos = g.attributes.position, idx = g.index, nor = g.attributes.normal;
  const tris = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  for (let t = 0; t < idx.count / 3; t++) {
    a.fromBufferAttribute(pos, idx.getX(t * 3)).applyMatrix4(mesh.matrixWorld);
    b.fromBufferAttribute(pos, idx.getX(t * 3 + 1)).applyMatrix4(mesh.matrixWorld);
    c.fromBufferAttribute(pos, idx.getX(t * 3 + 2)).applyMatrix4(mesh.matrixWorld);
    nrm.fromBufferAttribute(nor, idx.getX(t * 3)).transformDirection(mesh.matrixWorld);
    tris.push({ v: [a.clone(), b.clone(), c.clone()], n: nrm.clone(), color, kind: 'scene', rad: null });
  }
  return tris;
};
const hoverTris = (bv) => {
  const tris = [];
  const dg = bv._hoverTerrainDisc.geometry;
  const dp = dg.attributes.position, di = dg.index;
  for (let t = 0; t < di.count / 3; t++) {
    const vs = [0, 1, 2].map((j) => V3(dp.getX(di.getX(t * 3 + j)), dp.getY(di.getX(t * 3 + j)), dp.getZ(di.getX(t * 3 + j))));
    tris.push({ v: vs, n: null, color: [214, 178, 74], kind: 'disc', rad: null });
  }
  const rg = bv._hoverTerrainRing.geometry;
  const rp = rg.attributes.position, rr = rg.attributes.aRadius, ri = rg.index;
  for (let t = 0; t < ri.count / 3; t++) {
    const ids = [0, 1, 2].map((j) => ri.getX(t * 3 + j));
    const vs = ids.map((id) => V3(rp.getX(id), rp.getY(id), rp.getZ(id)));
    tris.push({ v: vs, n: null, color: [255, 214, 92], kind: 'band', rad: ids.map((id) => rr.getX(id)) });
  }
  return tris;
};

// ── кейсы (координаты см. MANIFEST.md) ──
const CASES = [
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

// ── прогон: метрики + кадры + манифест ──
fs.mkdirSync(path.join(OUTDIR, 'cases'), { recursive: true });
const rows = [];
for (const c of CASES) {
  const bv = buildScene(c.scene);
  const cursor = V3(...c.cursor);
  const normal = V3(...c.normal);
  const m = measure(bv, cursor, normal);
  const bad = [];
  if (m.whisker > TH.whisker) bad.push(`ус +${m.whisker.toFixed(2)}м`);
  if (m.under > TH.under) bad.push(`под полом ${m.under} верш.`);
  if (m.gap > TH.gap) bad.push(`разрыв ${m.gap.toFixed(2)}м`);
  if (m.sail > TH.sail) bad.push(`парус ${m.sail.toFixed(2)}м`);
  if (m.diskSpread > TH.diskSpread) bad.push(`клин диска ${m.diskSpread.toFixed(2)}м`);
  // кадр
  bv._hoverRingKey = null;
  bv._updateHoverRing({ point: cursor, normal });
  const sceneTris = [];
  for (const [, mesh] of bv._objMeshes) sceneTris.push(...meshTris(mesh, [161, 120, 90]));
  for (const slab of bv._slabs) sceneTris.push(...meshTris(slab, slab === bv._slabs[0] ? [104, 126, 94] : [122, 132, 148]));
  const img = render([...sceneTris, ...hoverTris(bv)], V3(...c.cam), V3(...c.look), c.half);
  const file = path.join(OUTDIR, 'cases', `${c.id}.png`);
  savePng(file, img);
  rows.push({ c, m, bad, file: path.relative(path.join(OUTDIR), file) });
  console.log(`${c.id}: ${bad.length ? bad.join(' + ') : 'нарушений нет (кейс устарел?)'}`);
}

// MANIFEST.md
const fmt = (v) => Array.isArray(v) ? `(${v.map((x) => (typeof x === 'number' ? +x.toFixed(2) : x)).join(', ')})` : v;
const manifest = [];
manifest.push('# Галерея известных багов ховера (#224, фидбек dev-green-84)');
manifest.push('');
manifest.push('> **Статус: НЕ исправлено намеренно** (запрос юзера, ' + new Date().toISOString().slice(0, 10) + ').');
manifest.push('> Кейсы — воспроизводимые конфигурации с измеренными артефактами.');
manifest.push('> Исправишь кейс — перегенерируй галерею (`node tools/hover-bug-gallery.mjs`),');
manifest.push('> убери кейс из списка и отметь это в описании.');
manifest.push('');
manifest.push('## Классы артефактов');
manifest.push('');
manifest.push('| Класс | Метрика | Порог | Что видно на кадре |');
manifest.push('|---|---|---|---|');
manifest.push('| **ус** | `whisker` — подъём вершин холста над центром | > 0.5 м | Тонкая белая дуга уходит по стене/щели далеко вверх |');
manifest.push('| **похороны** | `under` — вершины ниже центра на 0.2 м | > 0 | Кольцо проваливается в тело/под пол |');
manifest.push('| **разрыв** | `gap` — скачок между соседними вершинами кольца | > 0.75 м | Кольцо рвётся на куски |');
manifest.push('| **парус** | `sail` — перепад высоты соседних вершин | > 0.25 м | Треугольный «парус» торчит над кольцом |');
manifest.push('| **клин** | `diskSpread` — диск вне плоскости грани | > 0.3 м | Веер-диск тянет клинья через угол объекта |');
manifest.push('');
manifest.push('## Прод-репродукции (скрины юзера, сборка dev-green-84)');
manifest.push('');
manifest.push('- `repro-dev-green-84/prod-01-wall-whisker.png` — ус по стене у основания (класс **ус**);');
manifest.push('- `repro-dev-green-84/prod-02-corner-crate-parcel.png` — «парус» у ящика в углу комнаты (класс **парус**);');
manifest.push('- `repro-dev-green-84/prod-03-crate-face-wedges.png` — треугольные артефакты на грани ящика (класс **каскад**).');
manifest.push('');
manifest.push('## Кейсы');
manifest.push('');
for (const r of rows) {
  manifest.push(`### ${r.c.id} — ${r.c.title}`);
  manifest.push('');
  manifest.push(`- Класс: **${r.c.klass}**; прод-репродукция: ${r.c.repro ? '`repro-dev-green-84/…` (' + r.c.repro + ')' : '—'}`);
  manifest.push(`- Сцена: \`${JSON.stringify(r.c.scene)}\``);
  manifest.push(`- Курсор: \`${fmt(r.c.cursor)}\`, нормаль: \`${fmt(r.c.normal)}\``);
  manifest.push(`- Ожидание: ${r.c.expect}`);
  manifest.push(`- Замер на текущем коде: whisker=${r.m.whisker.toFixed(2)} under=${r.m.under} gap=${r.m.gap.toFixed(2)} sail=${r.m.sail.toFixed(2)} diskSpread=${r.m.diskSpread.toFixed(2)}`);
  manifest.push(`- Нарушения: ${r.bad.length ? '**' + r.bad.join(' + ') + '**' : 'нет (кейс устарел — проверить и убрать)'}`);
  manifest.push(`- Кадр: \`${r.file}\``);
  manifest.push('');
}
manifest.push('## Как перегенерировать');
manifest.push('');
manifest.push('```bash');
manifest.push('node tools/hover-bug-gallery.mjs');
manifest.push('```');
manifest.push('');
manifest.push('Скрипт решает ховер той же геометрией, что в игре, измеряет метрики,');
manifest.push('рендерит кадры в `cases/*.png` (программный растеризатор, `tools/lib/raster.mjs`)');
manifest.push('и перезаписывает этот манифест. Кадры — не скриншоты игры, а рендер той же');
manifest.push('геометрии: артефакты вершин (усы/паруса/разрывы) видны точно.');
fs.writeFileSync(path.join(OUTDIR, 'MANIFEST.md'), manifest.join('\n') + '\n');
console.log(`Манифест: ${path.join(OUTDIR, 'MANIFEST.md')}`);
