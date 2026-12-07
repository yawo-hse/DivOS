// =============================================================
// Тесты js/zoneOutline.js: контур зоны хода на клиенте (шаг 2 плана
// nav-refactor-plan.md) и CanLand-паритет zoneAllows.
// Модуль чистый (без THREE/DOM) — гоняется в Node.
// =============================================================
import {
  STEP, DEFAULT_HOLE_R, zoneAllows, buildZoneOutline,
} from '../js/zoneOutline.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

// ---- 1) zoneAllows: зеркало C#-правила поля дисков минус дырки ----
console.log('1) zoneAllows');
{
  const poly = {
    type: 'poly',
    disks: [{ x: 0, y: 0, r: 1 }, { x: 1.2, y: 0, r: 1 }],
    holes: [],
    holeR: DEFAULT_HOLE_R,
  };
  check('точка внутри диска — true', zoneAllows(poly, 0.5, 0) === true);
  check('точка между дисками (перекрытие) — true', zoneAllows(poly, 0.6, 0) === true);
  check('точка за пределами объединения — false', zoneAllows(poly, 1.2, 2.0) === false);

  const holey = { type: 'poly', disks: [{ x: 0, y: 0, r: 2 }], holes: [{ x: 0, y: 0 }], holeR: 0.6 };
  check('дырка вычитается: центр — false', zoneAllows(holey, 0, 0) === false);
  check('за краем дырки — true', zoneAllows(holey, 0, 1.5) === true);
  check('за краем диска — false', zoneAllows(holey, 0, 2.5) === false);

  const circle = { type: 'circle', cx: 0, cy: 0, r: 2 };
  check('circle: внутри — true', zoneAllows(circle, 1, 1) === true);
  check('circle: снаружи — false', zoneAllows(circle, 3, 0) === false);
  check('null-зона — false', zoneAllows(null, 0, 0) === false);
}

// ---- 2) buildZoneOutline: замкнутые петли, внешняя + дырка ----
console.log('2) buildZoneOutline');
{
  // annulus: диск r=2.2 c дыркой в центре
  const loops = buildZoneOutline([{ x: 3, y: 3, r: 2.2 }], [{ x: 3, y: 3 }], 0.6);
  check('петли есть', loops.length > 0);
  const closed = loops.every((lp) => {
    const a = lp[0], b = lp[lp.length - 1];
    return Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.3;
  });
  check('все петли замкнуты', closed);
  check('петли длинные (не обрывки)', loops.every((lp) => lp.length >= 10));

  // even-odd point-in-polygon по всем петлям
  const inside = (px, py) => {
    let cross = 0;
    for (const lp of loops) {
      for (let i = 0; i < lp.length; i++) {
        const [x1, y1] = lp[i], [x2, y2] = lp[(i + 1) % lp.length];
        if ((y1 > py) !== (y2 > py) && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1) cross++;
      }
    }
    return cross % 2 === 1;
  };
  check('точка в кольце (3, 4.6) — внутри контура', inside(3, 4.6) === true);
  check('центр дырки (3, 3) — вне контура', inside(3, 3) === false);
  check('за диском (3, 6.5) — вне контура', inside(3, 6.5) === false);
}

// ---- 3) buildZoneOutline: без дырок — одна внешняя петля; пустые диски ----
console.log('3) buildZoneOutline: края');
{
  const loops = buildZoneOutline([{ x: 3, y: 3, r: 1.8 }], [], DEFAULT_HOLE_R);
  check('без дырок — ровно одна петля', loops.length === 1);
  const inside = (px, py) => {
    let cross = 0;
    for (const lp of loops) {
      for (let i = 0; i < lp.length; i++) {
        const [x1, y1] = lp[i], [x2, y2] = lp[(i + 1) % lp.length];
        if ((y1 > py) !== (y2 > py) && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1) cross++;
      }
    }
    return cross % 2 === 1;
  };
  check('центр диска внутри', inside(3, 3) === true);
  check('за диском снаружи', inside(3, 5.6) === false);
  check('пустые диски — пустой результат', buildZoneOutline([], [], 0.62).length === 0);
}

// ---- 4) два диска в ряд: контур один, обе клетки накрыты ----
console.log('4) два диска');
{
  const disks = [{ x: 1.5, y: 1.5, r: 0.9 }, { x: 2.4, y: 1.5, r: 0.9 }];
  const loops = buildZoneOutline(disks, [], DEFAULT_HOLE_R);
  check('контур построен', loops.length === 1);
  const inside = (px, py) => {
    let cross = 0;
    for (const lp of loops) {
      for (let i = 0; i < lp.length; i++) {
        const [x1, y1] = lp[i], [x2, y2] = lp[(i + 1) % lp.length];
        if ((y1 > py) !== (y2 > py) && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1) cross++;
      }
    }
    return cross % 2 === 1;
  };
  check('центр первого диска внутри', inside(1.5, 1.5) === true);
  check('центр второго диска внутри', inside(2.4, 1.5) === true);
}

console.log(failed === 0 ? '\nТЕСТЫ ZONE-OUTLINE ПРОЙДЕНЫ ✔' : `\nОШИБКА: ${failed} проверок не прошли`);
process.exit(failed === 0 ? 0 : 1);
