// Зона каста: круг дальности (м) из ядра → контур (js/castZone.js).
import { readFileSync } from 'node:fs';
import { castZoneLoops, circleLoop, clipToRect } from '../js/castZone.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

console.log('1) геометрия');
{
  const loops = castZoneLoops({ cx: 9.3, cy: 5.4, r: 6 }, 20, 14);
  check('одна петля', loops.length === 1);
  const pts = loops[0];
  check('точки на окружности радиуса 6 (внутри карты)', pts.every(([x, y]) => {
    const onCircle = Math.abs(Math.hypot(x - 9.3, y - 5.4) - 6) < 1e-6;
    const onEdge = Math.abs(y + 0.5) < 1e-9 || Math.abs(y - 13.5) < 1e-9 || Math.abs(x + 0.5) < 1e-9 || Math.abs(x - 19.5) < 1e-9;
    return onCircle || (onEdge && Math.hypot(x - 9.3, y - 5.4) <= 6 + 1e-6);
  }));
  check('обрезано картой', pts.every(([x, y]) => x >= -0.5 - 1e-9 && x <= 19.5 + 1e-9 && y >= -0.5 - 1e-9 && y <= 13.5 + 1e-9));
  check('верх обрезан (y = −0.5)', pts.some(([, y]) => Math.abs(y + 0.5) < 1e-9));
  const inner = castZoneLoops({ cx: 10, cy: 7, r: 3 }, 20, 14)[0];
  check('целиком внутри — 160 точек круга', inner.length === 160);
  check('нет зоны — пусто', castZoneLoops(null, 20, 14).length === 0 && castZoneLoops({ cx: 1, cy: 1, r: 0 }, 20, 14).length === 0);
  check('круг вне карты — пусто', clipToRect(circleLoop(100, 100, 2), -0.5, -0.5, 19.5, 13.5).length === 0);
}

console.log('2) контракт: правило в ядре, клиент только рисует');
{
  const bridge = readFileSync(new URL('../csharp/DivOS.Web/wwwroot/js/bridge.js', import.meta.url), 'utf8');
  check('bridge берёт castZone из снимка', /ui\.castZone = s\.castZone \?/.test(bridge));
  check('клеточной подсветки дальности нет', /ui\.spellTiles = \[\];/.test(bridge));
  const ui = readFileSync(new URL('../js/ui.js', import.meta.url), 'utf8');
  check('ui передаёт castZone только при прицеле', /castZone: this\.targeting \? \(this\.castZone \|\| null\) : null/.test(ui));
  const view = readFileSync(new URL('../js/view3d.js', import.meta.url), 'utf8');
  check('view3d рисует ленту по castZoneLoops', /_syncCastZone\(state\.castZone/.test(view) && /castZoneLoops\(zone, w, h\)/.test(view));
  const interop = readFileSync(new URL('../csharp/DivOS.Web/Interop/UiInterop.cs', import.meta.url), 'utf8');
  check('UiInterop: CastZone из Combat.CastZone', /game\.Combat\.CastZone\(spactor, spell\)/.test(interop));
  const combat = readFileSync(new URL('../csharp/DivOS.Core/Combat.cs', import.meta.url), 'utf8');
  check('PlanCast: дальность в метрах', /CastDistM\(actor, tx, ty, fx, fy\) > spell\.Range/.test(combat));
}

if (failed) { console.error(`\ncast_zone: ${failed} FAIL`); process.exit(1); }
console.log('\ncast_zone: OK');
