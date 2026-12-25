// Зона каста: круг дальности (м) из ядра → контур (js/castZone.js).
import { readFileSync } from 'node:fs';
import { castZoneField, castZoneLoops, spellDist, spellZ } from '../js/castZone.js';
import { cornerHeights } from '../js/terrainSmooth.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}
const gridOf = (w, h, elevAt) => ({ g: cornerHeights(w, h, elevAt), w, h });

console.log('1) ровное поле: круг ∩ карта');
{
  const zone = { cx: 9.3, cy: 5.4, r: 6, z: 0.05 };
  const loops = castZoneLoops(zone, 20, 14, null);
  check('одна петля', loops.length === 1);
  const pts = loops[0];
  const onEdge = ([x, y]) => Math.abs(y + 0.5) < 0.02 || Math.abs(y - 13.5) < 0.02 || Math.abs(x + 0.5) < 0.02 || Math.abs(x - 19.5) < 0.02;
  check('точки на окружности r=6 или на кромке карты', pts.every((p) => Math.abs(Math.hypot(p[0] - 9.3, p[1] - 5.4) - 6) < 0.02 || onEdge(p)));
  check('внутри карты', pts.every(([x, y]) => x >= -0.5 - 1e-6 && x <= 19.5 + 1e-6 && y >= -0.5 - 1e-6 && y <= 13.5 + 1e-6));
  check('верх обрезан кромкой', pts.some(([, y]) => Math.abs(y + 0.5) < 0.02));
  check('точки контура часто (≤ 0.12 м) — лента повторяет рельеф', pts.every((p, k) => {
    const q = pts[(k + 1) % pts.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]) <= 0.12;
  }));
  check('нет зоны — пусто', castZoneLoops(null, 20, 14).length === 0 && castZoneLoops({ cx: 1, cy: 1, r: 0 }, 20, 14).length === 0);
  check('ровно: высота = пол 0.05', spellZ(null, 3.3, 4.4) === 0.05);
}

console.log('2) golden дистанций (общий с SpellHeightMetersTests.CastDistM_Golden_Plateau7)');
{
  const g = gridOf(7, 7, (x, y) => (x >= 1 && x <= 4 && y >= 1 && y <= 4 ? 0.3 : 0));
  const hc = spellZ(g, 0, 0);
  check('кастер в (0,0): 0.05', Math.abs(hc - 0.05) < 1e-12);
  const golden = [
    [3.5, 3.5, 4.958830507286975],
    [2.0, 1.0, 2.24735956179691],
    [0.7, 0.2, 0.7299015344551619],
    [5.3, 4.6, 7.017838431454518],
    [1.0, 0.4, 1.0814371225364885],
  ];
  for (const [x, y, want] of golden) {
    check(`dist (${x},${y}) = ${want.toFixed(6)}`, Math.abs(spellDist(g, 0, 0, hc, x, y) - want) < 1e-9);
  }
}

console.log('3) холм: зона сжимается, контур — на нуле поля');
{
  // Холм 2 м: клетки x 11..13, y 4..8 (как SpellHeightMetersTests.HillScene).
  const g = gridOf(20, 14, (x, y) => (x >= 11 && x <= 13 && y >= 4 && y <= 8 ? 2 : 0));
  const zone = { cx: 6, cy: 6, r: 6, z: spellZ(g, 6, 6) };
  const loops = castZoneLoops(zone, 20, 14, g);
  check('петли есть', loops.length >= 1);
  const all = loops.flat();
  check('контур на нуле поля (|f| < 0.02)', all.every(([x, y]) => Math.abs(castZoneField(zone, g, 20, 14, x, y)) < 0.02));
  const east = all.filter(([, y]) => Math.abs(y - 6) < 0.1).reduce((m, [x]) => Math.max(m, x), -Infinity);
  check(`на восток (на холм) короче 6 м: ${east.toFixed(2)}`, east < 6 + 6 - 0.2);
  const west = all.filter(([, y]) => Math.abs(y - 6) < 0.1).reduce((m, [x]) => Math.min(m, x), Infinity);
  check(`на запад (ровно) ≈ 6 м: ${west.toFixed(2)}`, Math.abs(west - 0) < 0.05);
  check('точка (11.9, 6) вне зоны (6.23 м, как в C#)', castZoneField(zone, g, 20, 14, 11.9, 6) < 0);
  check('точка (10, 6) в зоне', castZoneField(zone, g, 20, 14, 10, 6) > 0);
}

console.log('2) контракт: правило в ядре, клиент только рисует');
{
  const bridge = readFileSync(new URL('../csharp/DivOS.Web/wwwroot/js/bridge.js', import.meta.url), 'utf8');
  check('bridge берёт castZone из снимка (с высотой z)', /ui\.castZone = s\.castZone \?/.test(bridge) && /z: s\.castZone\.z/.test(bridge));
  check('клеточной подсветки дальности нет', /ui\.spellTiles = \[\];/.test(bridge));
  const ui = readFileSync(new URL('../js/ui.js', import.meta.url), 'utf8');
  check('ui передаёт castZone только при прицеле', /castZone: this\.targeting \? \(this\.castZone \|\| null\) : null/.test(ui));
  const view = readFileSync(new URL('../js/view3d.js', import.meta.url), 'utf8');
  check('view3d рисует ленту по castZoneLoops и рельефу', /_syncCastZone\(state\.castZone/.test(view) && /castZoneLoops\(zone, w, h, grid\)/.test(view) && /spellZ\(grid, px, py\)/.test(view));
  const interop = readFileSync(new URL('../csharp/DivOS.Web/Interop/UiInterop.cs', import.meta.url), 'utf8');
  check('UiInterop: CastZone из Combat.CastZone', /game\.Combat\.CastZone\(spactor, spell\)/.test(interop));
  const combat = readFileSync(new URL('../csharp/DivOS.Core/Combat.cs', import.meta.url), 'utf8');
  check('PlanCast: дальность в метрах', /CastDistM\(actor, tx, ty, fx, fy\) > spell\.Range/.test(combat));
}

if (failed) { console.error(`\ncast_zone: ${failed} FAIL`); process.exit(1); }
console.log('\ncast_zone: OK');
