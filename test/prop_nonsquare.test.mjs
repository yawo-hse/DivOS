// =============================================================
// DivOS — регресс «пуши уезжают на север» (карта «Холмы» 20×14).
// pushTo и все relocate-конвертации использовали (w−1)/2 как офсет ДЛЯ ОБЕИХ
// осей — на неквадратной карте цель по Z сдвигалась ровно на (w−h)/2 клеток
// (Холмы: 3 клетки на север). Фикс: отдельные офсеты offX/offY. Квады целей
// прыжка следуют живой позе тела (пропы отвязаны от клеток).
// =============================================================
import { PropBodySystem } from '../js/propBodies.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

// Elev-грид «Холмов» (Config.cs): 20×14, ступени 0.3 м.
const ROWS = [
  '....................', '.....11111..........', '.....12221.....55...',
  '.....12321.....55...', '.....12221.....55...', '.....11111.....55...',
  '...............55...', '...............55...', '....................',
  '.222.................', '.2.2................', '.222.................',
  '....................', '....................',
];
const W = 20, H = 14, STEP = 0.3, BASE = 0.05;
const elevAt = (x, y) => {
  if (x < 0 || y < 0 || x >= W || y >= H) return 0;
  const ch = ROWS[y][x];
  return ch && ch !== '.' ? Number(ch) : 0;
};
const surface = (mx, mz) => BASE + elevAt(Math.round(mx + (W - 1) / 2), Math.round(mz + (H - 1) / 2)) * STEP;

let tNow = 0;
const sys = new PropBodySystem({ now: () => tNow });
sys.ensureWorld(W, H, surface); // НЕКВАДРАТНЫЙ мир
const offX = (W - 1) / 2, offY = (H - 1) / 2;
const cc = (x, y) => ({ mx: (x - offX), mz: (y - offY) });
const cellOf = (b) => ({ x: Math.round(b.position.x + offX), y: Math.round(b.position.z + offY) });

function mkProp(oid, x, y) {
  sys.syncProps([{ oid, kind: 'crate', x, y }], cc);
  for (let i = 0; i < 60; i++) { tNow += 1000 / 60; sys.update(1 / 60); }
  sys.consumeSettles();
}

console.log('Т1) пуши в 4 стороны на неквадратной карте с рельефом — цели точны');
{
  const pushes = [
    ['юг (0,+4)', 0, 4], ['север (0,−4)', 0, -4], ['восток (+4,0)', 4, 0], ['запад (−4,0)', -4, 0],
    ['юго-восток (+3,+3)', 3, 3], ['северо-запад (−3,−3)', -3, -3],
  ];
  for (const [label, dx, dy] of pushes) {
    const oid = 10 + dx * 20 + dy + 500;
    mkProp(oid, 10, 8);
    const ok = sys.pushTo(oid, 10 + dx, 8 + dy, {});
    for (let i = 0; i < 240; i++) { tNow += 1000 / 60; sys.update(1 / 60); }
    const c = cellOf(sys.bodyOf(oid));
    check(`${label}: цель достигнута`, ok && Math.abs(c.x - (10 + dx)) <= 0 && Math.abs(c.y - (8 + dy)) <= 0, `итог ${JSON.stringify(c)}, цель (${10 + dx},${8 + dy})`);
    // Осадка репортит ФАКТИЧЕСКУЮ клетку (офсеты _cellOf согласованы с pushTo).
    const st = sys.consumeSettles().find((it) => it.oid === oid);
    check(`${label}: осадка согласована с телом`, st && st.fx === c.x && st.fy === c.y, JSON.stringify(st));
  }
}

console.log('Т2) факты попаданий: координаты поля согласованы с клетками (px/py)');
{
  mkProp(7, 10, 8);
  const facts = [];
  sys._onFacts = (f) => facts.push(...f);
  sys.syncActors([{ id: 9, mx: cc(13, 8).mx, mz: cc(13, 8).mz, y: 0.05 }]);
  sys.pushTo(7, 14, 8, {});
  for (let i = 0; i < 240; i++) { tNow += 1000 / 60; sys.update(1 / 60); }
  const f = facts[0];
  check('факт есть', !!f);
  if (f) {
    // Контакт срабатывает на границе объёма (half+PROXY_R≈0.95 м до центра
    // прокси) — по X допускаем клетку; СУТЬ регресса — ось Y (была 5 вместо 8).
    check('px у клетки цели по X (граница объёма)', Math.abs(f.px - 13) <= 1.0, `px=${f.px}`);
    check('py в клетке цели по Y (офсет H, не W)', Math.abs(f.py - 8) <= 0.2, `py=${f.py}`);
  }
  sys.syncActors([]);
}

console.log('Т3) hold/release в поле-координатах: осадка в той же клетке (симметрия конвертаций)');
{
  mkProp(8, 12, 6);
  sys.hold(8);
  sys.release(8, cc(16, 10).mx, surface(cc(16, 10).mx, cc(16, 10).mz) + 0.45, cc(16, 10).mz);
  for (let i = 0; i < 240; i++) { tNow += 1000 / 60; sys.update(1 / 60); }
  const c = cellOf(sys.bodyOf(8));
  check('release в (16,10) → тело в (16,10)', c.x === 16 && c.y === 10, JSON.stringify(c));
  const st = sys.consumeSettles().find((it) => it.oid === 8);
  check('осадка репортит (16,10)', st && st.fx === 16 && st.fy === 10, JSON.stringify(st));
}

console.log(failed ? `\n✖ НЕКВАДРАТНЫЕ КАРТЫ ПРОВАЛЕНЫ: ${failed}` : '\nНЕКВАДРАТНЫЕ КАРТЫ ПРОЙДЕНЫ ✔');
process.exit(failed ? 1 : 0);
