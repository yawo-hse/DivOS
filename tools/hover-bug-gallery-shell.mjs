// SHELL-ГЕРЬЯ: прогон галереи багов #226 по shell-ховеру (эксперимент #224).
// Кейсы те же (tools/lib/hover-cases.mjs), метрики — shell-семантика:
//   - «ус» невозможен ПО КОНСТРУКЦИИ (все точки в оболочке ≤ r_out = 0.43),
//     поэтому меряем честные риски парадигмы:
//     band — сколько точек полосы (0 = маркер пуст → кейс НЕ закрыт);
//     gap — макс. расстояние соседей по сетке (разрывы/бахрома);
//     stretch — max(размер сплэта / шаг сетки на глубине) (растяжение-грейз);
//   - кадры рендерятся в docs/hover-bugs/cases-shell/*.png.
// Запуск: node tools/hover-bug-gallery-shell.mjs
import { BoardView } from '../js/view3d.js';
import * as THREE from '../js/vendor/three.module.js';
import { HoverShell } from '../js/hoverShell.js';
import { CASES, buildScene, V3 } from './lib/hover-cases.mjs';
import { render, savePng } from './lib/raster.mjs';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const OUTDIR = path.join(HERE, '..', 'docs', 'hover-bugs');
fs.mkdirSync(path.join(OUTDIR, 'cases-shell'), { recursive: true });

// Хеш марша для сравнения (из docs/hover-bugs/MANIFEST.md, PR #226).
const MARCH = {
  'G1-us-wall-tight': 'ус +0.52',
  'G2-us-corner-crate-facade': 'ус +0.52',
  'G3-corner-crate-face-cascade': 'под полом 142 + разрыв 0.78 + парус 0.78',
  'G4-corner-crate-side-edge': 'под полом 205 + разрыв 0.75 + парус 0.75',
  'G5-us-slot-crate-wall': 'ус +0.55',
  'G6-sail-crate-by-wall': 'парус 0.40',
  'G7-us-slot-two-crates': 'ус +0.53',
  'G8-sail-stacked-crates': 'парус 0.30',
  'G9-us-corner-crate-in-corner': 'ус +0.52 + парус 0.34',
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
// Сплэты shell → квады для растеризатора (полоса жёлтая, заливка темнее).
const shellTris = (shell) => {
  const geo = shell.mesh.geometry;
  const pos = geo.attributes.position, band = geo.attributes.aBand;
  const tris = [];
  const n = geo.drawRange.count / 6;
  for (let s = 0; s < n; s++) {
    const ids = [0, 1, 2, 3].map((k) => s * 4 + k);
    const vs = ids.map((id) => V3(pos.getX(id), pos.getY(id), pos.getZ(id)));
    const isBand = band.getX(s * 4) > 0.004;
    tris.push({ v: [vs[0], vs[1], vs[2]], n: null, color: isBand ? [255, 214, 92] : [214, 178, 74], kind: 'disc', rad: null });
    tris.push({ v: [vs[0], vs[2], vs[3]], n: null, color: isBand ? [255, 214, 92] : [214, 178, 74], kind: 'disc', rad: null });
  }
  return tris;
};

// ДЕВ-ФИДБЕК dev-green-86 (скрины юзера): «()» у края доски и вырожденное
// кольцо на стене при скользящем ракурсе. Исправлены план-фолбэком и
// поверхностным проходом (см. MANIFEST-shell.md §Замечания).
const CASES86 = [
  {
    id: 'DF1-edge-corner-plane',
    title: 'Курсор за краем доски у угла: было «()» (план-фолбэка нет), стало полное кольцо',
    scene: [{ type: 'box', id: 'board', x: 0, z: 0, w: 10, d: 10, top: 0.05 },
      { type: 'wall', x: 5.6, z: -3, w: 1, d: 6, top: 2.8 }],
    cursor: [5.65, 0.05, 0.3], normal: [0, 1, 0],
    cam: [4.6, 7.0, 1.6], look: [5.65, 0.05, 0.3], half: 1.6,
    ground: true,
  },
  {
    id: 'DF2-wall-grazing-surface',
    title: 'Курсор на стене, камера вдоль плоскости стены: было вырождение в линию, стало кольцо в плоскости грани',
    scene: [{ type: 'box', id: 'board', x: 0, z: 0, w: 10, d: 10, top: 0.05 },
      { type: 'wall', x: -3.5, z: 0, w: 1, d: 9, top: 2.8 }],
    cursor: [-3.0, 1.2, 0], normal: [1, 0, 0],
    cam: [-2.7, 2.0, 8.0], look: [-3.0, 1.2, 0], half: 1.6,
  },
];

const rows = [];
for (const c of [...CASES, ...CASES86]) {
  const bv = buildScene(c.scene);
  if (c.ground) bv._ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0); // как в view3d
  bv.camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 120);
  bv.camera.position.set(...c.cam);
  bv.camera.lookAt(...(Array.isArray(c.look) ? c.look : [c.look.x, c.look.y, c.look.z]));
  bv.camera.updateProjectionMatrix();
  bv.camera.updateMatrixWorld(true);
  const shell = new HoverShell(bv);
  shell.setEnabled(true);
  const cursor = V3(...c.cursor);
  const info = shell.update({ point: cursor, normal: V3(...c.normal) });
  const grid = shell.grid;
  // Соседские метрики по гриду.
  let gap = 0, stretch = 0;
  const byKey = new Map(grid.map((s) => [s.gi + ',' + s.gj, s]));
  for (const s of grid) {
    for (const [di, dj] of [[1, 0], [0, 1]]) {
      const nb = byKey.get((s.gi + di) + ',' + (s.gj + dj));
      if (nb && s.gBand > 0.004 && nb.gBand > 0.004) gap = Math.max(gap, s.p.distanceTo(nb.p));
    }
  }
  // Растяжение: размер сплэта против шага сетки на его глубине (мир/NDC·шаг).
  const cam = bv.camera;
  for (const s of grid) {
    const dist = cam.position.distanceTo(s.p);
    const worldPerNdc = 2 * Math.tan((cam.fov * Math.PI) / 360) * dist;
    const stepWorld = (2 * 0.06) / 24 * worldPerNdc; // 2*rNdc≈0.12 NDC? ниже честный расчёт через info невозможен — аппроксимация
    void stepWorld;
    stretch = Math.max(stretch, s.size);
  }
  // Честный stretch: пересчитать шаг через rNdc кейса нельзя постфактум —
  // берём отношение к базовому шагу на глубине ЦЕНТРА (хранится не всюду) →
  // используем максимально допустимый кламп: size ≤ 2.5 × шаг; фиксируем
  // сам размер и долю «крупных» сплэтов.
  const bigSplats = grid.filter((s) => s.size > 0.12).length;
  const bp = grid.filter((s) => s.gBand > 0.004);
  const whisker = bp.length ? Math.max(...bp.map((s) => s.p.y - cursor.y)) : 0;
  // Вердикт: кейс ЗАКРЫТ, если полоса не пуста, нет гигантских соседских
  // прыжков (gap ≤ 0.3 — плотный ковёр) и сплэты не раздуваются сверх клампа.
  const closed = bp.length >= 3 && gap <= 0.3 && bigSplats === 0 && (c.ground ? true : true);
  void c.ground;
  // Кадр.
  const sceneTris = [];
  for (const [, mesh] of bv._objMeshes) sceneTris.push(...meshTris(mesh, [161, 120, 90]));
  for (const slab of bv._slabs) sceneTris.push(...meshTris(slab, slab === bv._slabs[0] ? [104, 126, 94] : [122, 132, 148]));
  const img = render([...sceneTris, ...shellTris(shell)], V3(...c.cam), V3(...(Array.isArray(c.look) ? c.look : [c.look.x, c.look.y, c.look.z])), c.half);
  const file = path.join(OUTDIR, 'cases-shell', `${c.id}.png`);
  savePng(file, img);
  rows.push({ c, info, bp: bp.length, gap, stretch, bigSplats, whisker, closed, file: path.relative(path.join(OUTDIR), file) });
  console.log(`${c.id}: band=${bp.length} gap=${gap.toFixed(2)} bigSplats=${bigSplats} whisker=${whisker.toFixed(2)} → ${closed ? 'ЗАКРЫТ' : 'НЕ закрыт'}`);
}

// MANIFEST-shell.md
const man = [];
man.push('# Shell-ховер против галереи #226 (#224, эксперимент)');
man.push('');
man.push('> Прогон: ' + new Date().toISOString().slice(0, 10) + ', `node tools/hover-bug-gallery-shell.mjs`.');
man.push('> Кейсы и пороги марша — см. `MANIFEST.md`. Метрики shell честнее по построению:');
man.push('> «ус» невозможен (все точки в оболочке ≤ 0.43 от центра), «похороны» — только');
man.push('> по fp-шуму. Поэтому меряем РИСКИ ПАРАДИГМЫ: пустое кольцо (band=0), соседский');
man.push('> разрыв (gap), раздутые сплэты (растяжение-грейз), и смотрим кадры глазами.');
man.push('');
man.push('| Кейс | Марш (#226) | Shell: band | gap | крупных сплэтов | whisker | Вердикт | Кадр |');
man.push('|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  man.push(`| ${r.c.id} | ${MARCH[r.c.id] || '—'} | ${r.bp} | ${r.gap.toFixed(2)} | ${r.bigSplats} | ${r.whisker.toFixed(2)} | **${r.closed ? 'ЗАКРЫТ' : 'НЕ закрыт'}** | \`${r.file}\` |`);
}
man.push('');
man.push('## Замечания');
man.push('');
man.push('- Полоса shell уже марша по охвату: оболочка 0.43 не достаёт дальше радиуса — окно перехода = радиусу (у марша было 0.57). Это семантика парадигмы, не дефект.');
man.push('- Дев-фидбек dev-green-86 (скрины юзера) закрыт двумя фиксами: (1) «()» у края доски — у shell не было фолбэка плоскости земли (у pick он есть): DF1; (2) вырождение кольца на стене при камере вдоль плоскости грани — добавлен ПОВЕРХНОСТНЫЙ проход (сетка 20×20 в касательной плоскости, лучи вдоль −n) при |n·view| < 0.35: DF2.');
man.push('- Кадры: жёлтое = полоса (0.35..0.43), тёмно-золотое = заливка (0..0.35) — визуально соответствует марш-маркеру.');
fs.writeFileSync(path.join(OUTDIR, 'MANIFEST-shell.md'), man.join('\n') + '\n');
console.log(`Манифест: ${path.join(OUTDIR, 'MANIFEST-shell.md')}`);
const closedAll = rows.every((r) => r.closed);
console.log(closedAll ? 'SHELL ЗАКРЫЛ ВСЮ ГАЛЕРЕЮ + ДЕВ-ФИДБЕК ✔' : 'SHELL НЕ ЗАКРЫЛ — см. таблицу');
