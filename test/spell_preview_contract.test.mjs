// PR3: превью заклинаний = вердикт ядра (Combat.PlanCast через PreviewCast).
// UI не считает дальность/формы сам (setTargeting/inLine/angleBetween
// удалены); bridge спрашивает ядро с теми же аргументами, что у клика.
import { readFileSync } from 'node:fs';
import { STARTER_MAP } from '../js/config.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}
const noComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

console.log('1) ui.js без своих правил прицела');
{
  const src = noComments(readFileSync(new URL('../js/ui.js', import.meta.url), 'utf8'));
  check('нет setTargeting', !/\bsetTargeting\s*\(/.test(src));
  check('нет inLine/angleBetween', !/\binLine\s*\(/.test(src) && !/\bangleBetween\s*\(/.test(src));
  check('нет previewTiles (таблица по центрам клеток)', !/previewTiles/.test(src));
  const aim = src.slice(src.indexOf('updateAim() {'), src.indexOf('bind() {'));
  check('updateAim спрашивает ядро', /cb\.previewCast\?\.\(this\.hover\.x, this\.hover\.y, this\.hover\.fx, this\.hover\.fy, this\.aimFz\(\)\)/.test(aim));
  check('updateAim не считает дальность', !/\.range\b/.test(aim) && !/Math\.(max|abs)/.test(aim));
}

console.log('2) bridge.js: PreviewCast с аргументами клика');
{
  const src = noComments(readFileSync(new URL('../csharp/DivOS.Web/wwwroot/js/bridge.js', import.meta.url), 'utf8'));
  check('нет shapePreview', !/shapePreview/.test(src));
  check('синхронный invokeMethod PreviewCast', /invokeMethod\('PreviewCast', x, y, px, py, pz\)/.test(src));
  check('асинхронный запасной путь', /invokeMethodAsync\('PreviewCast', x, y, px, py, pz\)/.test(src));
  check('fx/fy как в onClick', /Number\.isFinite\(fx\) \? fx : x/.test(src));
  check('cb.previewCast', /^\s*previewCast,\s*$/m.test(src));
}

console.log('3) Game.razor / ядро');
{
  const razor = readFileSync(new URL('../csharp/DivOS.Web/Game.razor', import.meta.url), 'utf8');
  check('[JSInvokable] PreviewCast', /\[JSInvokable\]\s*public CastPreviewDto\? PreviewCast\(int x, int y, double fx, double fy, double fz = double\.NaN\)/.test(razor));
  const combat = readFileSync(new URL('../csharp/DivOS.Core/Combat.cs', import.meta.url), 'utf8');
  check('CastSpell идёт через PlanCast', /var plan = PlanCast\(actor, spell, tx, ty, fx, fy, fz\);/.test(combat));
  // PR9: + цели плана, если их решила геометрия (шар/луч).
  check('эффект каста = Area плана (+ цели плана)', /ApplyShape\(actor, spell, plan\.Area, "player", plan\.HitsByGeo \? plan\.Hits : null\)/.test(combat));
}

console.log('4) UI.updateAim: вердикт ядра → клетки, подпись, цвет');
{
  const { UI } = await import('../js/ui.js');
  const canvas = {
    clientWidth: 500, clientHeight: 400, style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: 400 }),
    getContext: () => ({ setTransform() {} }),
  };
  let answer = null; const calls = [];
  const u = new UI(canvas, {}, {
    getPlayer: () => null,
    previewCast: (...a) => { calls.push(a); return answer; },
  });
  u.setWorld({ w: STARTER_MAP[0].length, h: STARTER_MAP.length, get: () => ({}) });
  u.targeting = { id: 'fireball', name: 'Огненный шар', range: 6 };
  u.hover = { x: 9, y: 7, fx: 9.4, fy: 6.6, kind: 'ground' };

  answer = { ok: true, tiles: [{ x: 9, y: 7 }, { x: 10, y: 7 }], path: [], hitNames: ['Гоблин'] };
  u.updateAim();
  check('аргументы = hover (x, y, fx, fy, fz)', JSON.stringify(calls.at(-1)?.slice(0, 4)) === JSON.stringify([9, 7, 9.4, 6.6]));
  check('клетки эффекта из ядра', u.aoeTiles.length === 2 && u.aoeTiles[1].x === 10);
  check('подпись «✔ имя → цели»', u.aimLabel === '✔ Огненный шар → Гоблин');
  check('допустимо', u.aimOk === true);

  answer = { ok: true, tiles: [], path: [{ x: 7, y: 7 }, { x: 8, y: 7 }], hitNames: [] };
  u.updateAim();
  check('никого не заденет — траектория', u.aoeTiles.length === 2 && u.aimLabel === '✔ Огненный шар');

  // PR9: геометрия ядра (шар/полоса/траектория) — рисуется она, не клетки.
  answer = { ok: true, tiles: [{ x: 9, y: 7 }], path: [], hitNames: ['Гоблин'], geo: { kind: 'disk', x0: 9.4, y0: 6.6, z0: 0.05, x1: 0, y1: 0, z1: 0, r: 2 } };
  u.updateAim();
  check('шар: aimGeo из ядра, клеток нет', u.aoeTiles.length === 0 && u.aimGeo?.kind === 'disk' && u.aimGeo.x0 === 9.4 && u.aimGeo.r === 2);
  check('шар: подпись с целями', u.aimLabel === '✔ Огненный шар → Гоблин');

  answer = { ok: false, reason: 'Вне дальности (6)', tiles: [], path: [] };
  u.updateAim();
  check('недопустимо — aimGeo сброшен', u.aimGeo === null);
  check('недопустимо — клетка курсора', u.aoeTiles.length === 1 && u.aoeTiles[0].x === 9 && u.aoeTiles[0].y === 7);
  check('подпись «✖ причина»', u.aimLabel === '✖ Вне дальности (6)');
  check('aimOk=false', u.aimOk === false);

  answer = null;
  u.updateAim();
  check('нет ответа ядра — нет превью', u.aoeTiles.length === 0 && u.aimLabel === '');

  u.targeting = null; calls.length = 0;
  u.updateAim();
  check('без заклинания ядро не спрашиваем', calls.length === 0);
}

if (failed) { console.error(`\nspell_preview_contract: ${failed} FAIL`); process.exit(1); }
console.log('\nspell_preview_contract: OK');
