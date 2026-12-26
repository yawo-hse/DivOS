// Тесты микро-сетки 3×3 («невидимая сетка», уровень 2):
// примитивы, конвертации, квантование точки, расстояния в метрах.
// Микро-позиции актёров, клик-посадка, зоны заклинаний и knockback/slam
// покрыты в C#: csharp/DivOS.Core.Tests/MicroGridTests.cs и SmokeTests.cs.
import {
  MICRO, MICRO_STEP_M, toMicro, microAt, cellOfMicro, cellOf, inCellIndex,
  microToBoard, microToBoardPoint, quantizeMicroInCell, clampMicroInCell, distMicro, distMeters,
} from '../js/microgrid.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

console.log('1) Примитивы микро-сетки');
check('MICRO = 3', MICRO === 3);
check('MICRO_STEP_M = 1/3', near(MICRO_STEP_M, 1 / 3));

console.log('2) Конвертации клетка ↔ микро');
check('toMicro(2,3) → mx=7, my=10', toMicro(2, 3).mx === 7 && toMicro(2, 3).my === 10);
check('toMicro(0,0) → (1,1) — центр клетки', toMicro(0, 0).mx === 1 && toMicro(0, 0).my === 1);
check('microAt(5,5,0,2) → (15,17)', microAt(5, 5, 0, 2).mx === 15 && microAt(5, 5, 0, 2).my === 17);
check('microAt клампит индексы в 0..2', microAt(5, 5, -4, 9).mx === 15 && microAt(5, 5, -4, 9).my === 17);
check('cellOfMicro(7) = 2', cellOfMicro(7) === 2);
check('cellOfMicro(8) = 2 (последний узел клетки)', cellOfMicro(8) === 2);
// Единая сетка: клетка = round(board) — тайл [c−½, c+½), там меш.
check('cellOfMicro(6) = 2 (board 5/3 — западный узел клетки 2)', cellOfMicro(6) === 2);
check('cellOfMicro(9) = 3 (board 8/3 — западный узел клетки 3)', cellOfMicro(9) === 3);
check('cellOf(9,6) → {x:3,y:2} (board 8/3, 5/3)', cellOf(9, 6).x === 3 && cellOf(9, 6).y === 2);
check('узлы microAt(c, ·) — все в клетке c', [0, 1, 2].every((i) => cellOfMicro(microAt(4, 4, i, i).mx) === 4));
check('inCellIndex(9) = 0', inCellIndex(9) === 0);
check('inCellIndex(10) = 1 (центр)', inCellIndex(10) === 1);
check('inCellIndex(11) = 2', inCellIndex(11) === 2);
check('inCellIndex отрицательных — корректен', inCellIndex(-1) === 2 && cellOfMicro(-3) === -1);

console.log('3) Микро-узел → дробная точка поля');
check('microToBoard(7) = 2 (центр клетки)', near(microToBoard(7), 2));
check('microToBoard(6) = 5/3 (западный край)', near(microToBoard(6), 2 - 1 / 3));
check('microToBoard(8) = 7/3 (восточный край)', near(microToBoard(8), 2 + 1 / 3));
const bp = microToBoardPoint(9, 12);
check('microToBoardPoint(9,12) → (8/3, 11/3)', near(bp.fx, 8 / 3) && near(bp.fy, 11 / 3));

console.log('4) Квантование точки в узел клетки');
check('точка-центр → центральный узел', (() => {
  const n = quantizeMicroInCell(5, 5, 5, 5);
  return n.mx === 16 && n.my === 16;
})());
check('точка +0.4 клетки → узел ix=2', quantizeMicroInCell(5, 5, 5.4, 5).mx === 17);
check('точка -0.2 клетки → узел ix=0', quantizeMicroInCell(5, 5, 4.8, 5).mx === 15);
check('точка за границей клетки клампится в край клетки', quantizeMicroInCell(5, 5, 6.2, 3.7).mx === 17 && quantizeMicroInCell(5, 5, 6.2, 3.7).my === 15);
check('квантование симметрично: ±0.18 → зеркальные узлы', (() => {
  const a = quantizeMicroInCell(2, 2, 2 - 0.18, 2 + 0.18);
  const b = quantizeMicroInCell(2, 2, 2 + 0.18, 2 - 0.18);
  return a.mx === 6 && a.my === 8 && b.mx === 8 && b.my === 6;
})());

console.log('4b) Непрерывная посадка: clampMicroInCell (без квантования)');
{
  const c = clampMicroInCell(5, 5, 5.3, 4.7); // тайл 5 = [4.5, 5.5)
  check('точка внутри клетки → точная дробная микро-позиция',
    Math.abs(c.mx - (5.3 * 3 + 1)) < 1e-9 && Math.abs(c.my - (4.7 * 3 + 1)) < 1e-9);
  const w = clampMicroInCell(5, 5, 4.2, 4.3); // за западной/северной границей тайла [4.5, 5.5)
  check('клик за границей клампится в край тайла (fx → 4.5+ε)',
    w.mx > 14.5 && w.mx < 14.51 && w.my > 14.5 && w.my < 14.51
    && cellOf(w.mx, w.my).x === 5 && cellOf(w.mx, w.my).y === 5);
  const e = clampMicroInCell(5, 5, 6.5, 6.5); // глубоко за СВ границей
  check('далёкий клик клампится в СВ угол тайла (fx → 5.5−ε)',
    e.mx > 17.49 && e.mx < 17.5 && e.my > 17.49 && e.my < 17.5
    && cellOf(e.mx, e.my).x === 5 && cellOf(e.mx, e.my).y === 5);
  const center = clampMicroInCell(5, 5, 5, 5);
  check('клик в центр клетки → точный центр (3x+1)', center.mx === 16 && center.my === 16);
}

console.log('5) Расстояния в микрошагах и метрах');
check('соседние клетки по центрам = 1 м', near(distMeters(7, 7, 10, 7), 1));
check('диагональ соседних клеток = √2 м', near(distMeters(7, 7, 10, 10), Math.sqrt(2)));
check('крайние узлы соседних клеток = 1/3 м', near(distMeters(8, 8, 9, 8), 1 / 3));
check('distMicro в микрошагах', near(distMicro(7, 7, 10, 7), 3) && near(distMicro(0, 0, 0, 4), 4));
check('внутри клетки максимум = 2·√2/3 м', near(distMeters(9, 9, 11, 11), (2 * Math.SQRT2) / 3));

console.log('6) Круговой обход: узел → точка → узел');
check('round-trip внутри клетки', (() => {
  for (let ix = 0; ix < MICRO; ix++) {
    for (let iy = 0; iy < MICRO; iy++) {
      const n = microAt(4, 4, ix, iy);
      const p = microToBoardPoint(n.mx, n.my);
      const back = quantizeMicroInCell(4, 4, p.fx, p.fy);
      if (back.mx !== n.mx || back.my !== n.my) return false;
    }
  }
  return true;
})());

if (failed === 0) {
  console.log('ТЕСТЫ МИКРО-СЕТКИ ПРОЙДЕНЫ ✔');
  process.exit(0);
} else {
  console.error(`ОШИБКА: ${failed} проверок не прошли`);
  process.exit(1);
}
