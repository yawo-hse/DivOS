// =============================================================
// PR11: заливка зоны хода вырезает ВСЕ дырки контура (UI-001: кольца
// врагов не вырезали белую заливку — triangulateShape получал только
// внешний контур). Плюс «Перестановка»: контур сферы 9 м у пола вместо
// wireframe-сферы.
// =============================================================

import { readFileSync } from 'node:fs';
import { groupLoopsForFill, triangulateFill } from '../js/zoneFill.js';
import { relocateFloorLoops, relocateRingRadius } from '../js/castZone.js';
import { view3dSource } from './view3d_source.mjs';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

const circle = (cx, cy, r, n = 24, ccw = true) => {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (ccw ? 1 : -1) * (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
};
const area = (tris) => tris.reduce((s, [a, b, c]) => s + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2, 0);

console.log('1) группировка петель: внешние + их дырки');
{
  const outer = circle(10, 6, 4, 64);
  const enemy = circle(12, 6, 0.35, 24, false);
  const island = circle(30, 6, 1, 32);
  const g = groupLoopsForFill([enemy, outer, island]);
  check('две внешние области', g.length === 2);
  const main = g.find((x) => x.outer === outer);
  check('кольцо врага — дырка большой области', !!main && main.holes.length === 1 && main.holes[0] === enemy);
  check('остров без дырок', g.find((x) => x.outer === island)?.holes.length === 0);
  // Остров внутри дырки (глубина 2) — снова внешний.
  const pit = circle(10, 6, 2, 48, false);
  const inPit = circle(10, 6, 0.8, 24);
  const g2 = groupLoopsForFill([outer, pit, inPit]);
  check('остров в яме — отдельная внешняя область', g2.length === 2 && g2.some((x) => x.outer === inPit && x.holes.length === 0));
  check('пусто — пусто', groupLoopsForFill([]).length === 0 && groupLoopsForFill(null).length === 0);
}

console.log('2) триангуляция с дырками: площадь = внешняя − дырки');
{
  const outer = circle(10, 6, 4, 96);
  const enemy = circle(12, 6, 0.35, 32, false);
  const tris = triangulateFill([outer, enemy]);
  const full = area(triangulateFill([outer]));
  const holeA = Math.PI * 0.35 * 0.35;
  check(`дырка врага вырезана (${(full - area(tris)).toFixed(3)} ≈ ${holeA.toFixed(3)})`, Math.abs(full - area(tris) - holeA) < 0.02);
  const cen = (t) => [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3];
  check('ни одного треугольника в центре кольца', tris.every((t) => Math.hypot(cen(t)[0] - 12, cen(t)[1] - 6) > 0.2));
}

console.log('3) «Перестановка»: контур сферы 9 м у пола');
{
  const loops = relocateFloorLoops({ fx: 15, fy: 12, fz: 0.05 }, 40, 30, null);
  check('одна петля', loops.length === 1);
  check('на ровном полу — круг 9 м', loops[0].every(([x, y]) => Math.abs(Math.hypot(x - 15, y - 12) - 9) < 0.03));
  const hi = relocateFloorLoops({ fx: 10, fy: 7, fz: 5.05 }, 40, 30, null);
  check('взятие на высоте 5 м: у пола √(81−25) = 7.48 м', hi.length === 1 && hi[0].every(([x, y]) => Math.abs(Math.hypot(x - 10, y - 7) - Math.sqrt(56)) < 0.03));
  check('кольцо на высоте: радиус сечения сферы', Math.abs(relocateRingRadius({ fz: 1 }, 4) - Math.sqrt(81 - 9)) < 1e-9 && relocateRingRadius({ fz: 0 }, 10) === 0);
}

console.log('4) контракты view3d');
{
  const view = view3dSource();
  check('заливка зоны через triangulateFill(loops) (все дырки)', /triangulateFill\(loops\)/.test(view));
  check('«Перестановка»: нет wireframe-сферы', !/wireframe: true/.test(view));
  check('«Перестановка»: контур у пола + кольцо высоты', /relocateFloorLoops\(/.test(view) && /relocateRingRadius\(/.test(view));
  check('«Перестановка»: радиус читается из меты, а не из литерала 9', /_relocateRange\s*\(\s*\)/.test(view) && /meta\?\.spells\?\.\['relocate'\]\?\.range/.test(view) && !/9\.001/.test(view));
}

if (failed) { console.error(`\nzone_fill: ${failed} FAIL`); process.exit(1); }
console.log('\nzone_fill: OK');
