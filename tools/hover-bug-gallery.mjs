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
import { CASES, buildScene, V3 } from './lib/hover-cases.mjs';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const OUTDIR = path.join(HERE, '..', 'docs', 'hover-bugs');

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
