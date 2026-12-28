// PR11: заливка зоны хода вырезает ВСЕ дырки контура (UI-001), плюс
// «Перестановка»: контур сферы Range у пола вместо wireframe-сферы.
// Поведение view3d — headless-вызовом методов BoardView.prototype.
import * as THREE from '../js/vendor/three.module.js';
import { BoardView } from '../js/view3d.js';
import { groupLoopsForFill, triangulateFill } from '../js/zoneFill.js';
import { relocateFloorLoops, relocateRingRadius } from '../js/castZone.js';

let failed = 0;
const check = (name, cond) => { if (cond) console.log(`  OK   ${name}`); else { failed++; console.error(`  FAIL ${name}`); } };
const circle = (cx, cy, r, n = 24, ccw = true) => {
  const pts = [];
  for (let i = 0; i < n; i++) { const a = (ccw ? 1 : -1) * (i / n) * Math.PI * 2; pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  return pts;
};
const area = (tris) => tris.reduce((s, [a, b, c]) => s + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2, 0);

console.log('1) группировка петель: внешние + их дырки');
{
  const outer = circle(10, 6, 4, 64), enemy = circle(12, 6, 0.35, 24, false), island = circle(30, 6, 1, 32);
  const g = groupLoopsForFill([enemy, outer, island]);
  const main = g.find((x) => x.outer === outer);
  check('две внешние области; кольцо врага — дырка, остров без дырок', g.length === 2
    && !!main && main.holes.length === 1 && main.holes[0] === enemy && g.find((x) => x.outer === island)?.holes.length === 0);
  // Остров внутри дырки (глубина 2) — снова внешний.
  const pit = circle(10, 6, 2, 48, false), inPit = circle(10, 6, 0.8, 24);
  const g2 = groupLoopsForFill([outer, pit, inPit]);
  check('остров в яме — отдельная внешняя область', g2.length === 2 && g2.some((x) => x.outer === inPit && x.holes.length === 0));
  check('пусто — пусто', groupLoopsForFill([]).length === 0 && groupLoopsForFill(null).length === 0);
}
console.log('2) триангуляция с дырками: площадь = внешняя − дырки');
{
  const outer = circle(10, 6, 4, 96), enemy = circle(12, 6, 0.35, 32, false);
  const tris = triangulateFill([outer, enemy]), full = area(triangulateFill([outer]));
  const holeA = Math.PI * 0.35 * 0.35;
  check(`дырка врага вырезана (${(full - area(tris)).toFixed(3)} ≈ ${holeA.toFixed(3)})`, Math.abs(full - area(tris) - holeA) < 0.02);
  const cen = (t) => [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3];
  check('ни одного треугольника в центре кольца', tris.every((t) => Math.hypot(cen(t)[0] - 12, cen(t)[1] - 6) > 0.2));
}
console.log('3) «Перестановка»: контур сферы 9 м у пола');
{
  const loops = relocateFloorLoops({ fx: 15, fy: 12, fz: 0.05 }, 40, 30, null);
  check('одна петля, на ровном полу — круг 9 м',
    loops.length === 1 && loops[0].every(([x, y]) => Math.abs(Math.hypot(x - 15, y - 12) - 9) < 0.03));
  const hi = relocateFloorLoops({ fx: 10, fy: 7, fz: 5.05 }, 40, 30, null);
  check('взятие на высоте 5 м: у пола √(81−25) = 7.48 м', hi.length === 1 && hi[0].every(([x, y]) => Math.abs(Math.hypot(x - 10, y - 7) - Math.sqrt(56)) < 0.03));
  check('кольцо на высоте: радиус сечения сферы', Math.abs(relocateRingRadius({ fz: 1 }, 4) - Math.sqrt(81 - 9)) < 1e-9 && relocateRingRadius({ fz: 0 }, 10) === 0);
}
console.log('4) поведение view3d: заливка зоны и «Перестановка»');
{
  // Заливка зоны хода строится через triangulateFill(loops) — с дыркой.
  const view = Object.create(BoardView.prototype);
  view.world = { w: 20, h: 20, get: () => ({ elevM: 0, tile: { id: 0, solid: false } }) };
  view._moveHl = new THREE.Group();
  view._moveWalkFillMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2 });
  view._rebuildWalkZoneFill([circle(10, 10, 3, 32), circle(10, 10, 0.8, 24, false)]);
  const pos = view._moveWalkFill.geometry.attributes.position;
  let nearHole = 0;
  for (let i = 0; i < pos.count; i++) {
    const fx = pos.getX(i) + 9.5, fy = pos.getZ(i) + 9.5; // world → field (off = (w−1)/2)
    if (Math.hypot(fx - 10, fy - 10) < 0.5) nearHole++;
  }
  check('заливка в _moveHl, дырка вырезана (вершин в центре нет)',
    view._moveHl.children[0] === view._moveWalkFill && pos.count > 0 && nearHole === 0);
  // Радиус «Перестановки» читается из меты ядра, а не из литерала 9.
  const rv = Object.create(BoardView.prototype);
  rv.world = { w: 30, h: 30, meta: { spells: { relocate: { range: 12 } } }, get: () => ({ elevM: 0, tile: { id: 0, solid: false } }) };
  check('_relocateRange читает meta.spells.relocate.range, без меты — 9',
    rv._relocateRange() === 12 && Object.create(BoardView.prototype)._relocateRange() === 9);
  // Группа «Перестановки»: контур у пола + кольцо, без wireframe-сферы.
  rv.scene = new THREE.Scene();
  rv._relocate = { srcFx: 15, srcFy: 15, srcFz: 0.05, h: 0.05, aimFx: 15, aimFy: 15 };
  rv._relocateEnsureGroup();
  const floor = rv._relocateGroup.children[0], mats = [];
  rv.scene.traverse((o) => { if (o.material) mats.push(o.material); });
  check('группа видна, контур у пола построен, wireframe-сферы нет',
    rv._relocateGroup?.visible === true && rv.scene.children.includes(rv._relocateGroup) && floor.children.length >= 1
    && floor.children[0].geometry.attributes.position.count > 0 && mats.length > 0 && mats.every((m) => m.wireframe !== true));
  check('кольцо высоты призрака создано', !!rv._relocateRing);
}
if (failed) { console.error(`\nzone_fill: ${failed} FAIL`); process.exit(1); }
console.log('\nzone_fill: OK');
