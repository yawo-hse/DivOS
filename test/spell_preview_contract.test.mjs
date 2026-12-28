// PR3: превью заклинаний = вердикт ядра (Combat.PlanCast через PreviewCast).
// UI не считает дальность/формы сам; bridge спрашивает ядро с теми же
// аргументами, что у клика. Поведение: живой bridge + UI.updateAim.
import { STARTER_MAP } from '../js/config.js';
import { UI } from '../js/ui.js';
import { bootBridge, cellDto, heroDto } from './bridge_harness.mjs';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

console.log('1) UI.updateAim: вердикт ядра → клетки, подпись, цвет');
{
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

console.log('2) живой bridge: PreviewCast синхронно, с аргументами клика и кэшем снимка');
{
  const { bridge, ui, calls, dotnet } = await bootBridge({
    meta: {
      tiles: { 0: { id: 0, name: 'Пол' } },
      spells: { fireball: { name: 'Огненный шар', range: 6, element: 'fire', ap: 2, mp: 3, desc: '' } },
      elements: { fire: { glow: '#f00', color: '#f00', name: 'Огонь' } },
      className: 'Воин',
    },
  });
  bridge.state({
    W: 20, H: 14, cellsFull: true, cells: [cellDto(0, 0)], actors: [heroDto({ spells: ['fireball'] })],
    heroId: 1, selectedSpell: 'fireball', castZone: { cx: 1, cy: 1, r: 6, z: 0.05 }, wind: [1, 0],
  });
  ui.hover = { x: 2, y: 2, fx: 2.2, fy: 2.1 };
  dotnet.handlers.PreviewCast = () => ({ ok: true, tiles: [{ x: 2, y: 2 }], path: [], hitNames: ['Гоблин'] });
  calls.length = 0;
  ui.updateAim();
  const pv = calls.find((c) => c.name === 'PreviewCast');
  check('bridge.previewCast → invokeMethod PreviewCast', pv?.sync === true);
  check('аргументы: x, y, fx, fy, fz как у клика', JSON.stringify(pv?.args) === JSON.stringify([2, 2, 2.2, 2.1, 0.05]));
  check('ui получил вердикт ядра', ui.aoeTiles.length === 1 && ui.aimLabel === '✔ Огненный шар → Гоблин');

  // Кэш по stateSeq + точке: повторный updateAim не дёргает ядро до нового state.
  calls.length = 0;
  ui.updateAim();
  check('повторный hover того же снимка — из кэша', !calls.some((c) => c.name === 'PreviewCast'));
  bridge.state({
    W: 20, H: 14, cellsFull: false, cells: [], actors: [heroDto({ spells: ['fireball'] })],
    heroId: 1, selectedSpell: 'fireball', wind: [1, 0],
  });
  ui.hover = { x: 2, y: 2, fx: 2.2, fy: 2.1 };
  ui.updateAim();
  check('новый снимок (stateSeq++) — ядро спрошено заново', calls.filter((c) => c.name === 'PreviewCast').length === 1);

  // Асинхронный запасной путь: синхронного invokeMethod нет.
  dotnet.invokeMethod = undefined;
  dotnet.handlers.PreviewCast = () => ({ ok: false, reason: 'Вне дальности (6)', tiles: [], path: [] });
  bridge.state({
    W: 20, H: 14, cellsFull: false, cells: [], actors: [heroDto({ spells: ['fireball'] })],
    heroId: 1, selectedSpell: 'fireball', wind: [1, 0],
  });
  ui.hover = { x: 3, y: 3, fx: 3, fy: 3 };
  ui.hover.fz = 0.05;
  ui.updateAim();
  const asyncCalls = dotnet.calls.filter((c) => c.name === 'PreviewCast' && !c.sync);
  check('без sync — запасной invokeMethodAsync PreviewCast', asyncCalls.length >= 1);
  await Promise.resolve(); await Promise.resolve();
  check('асинхронный ответ доехал до ui.updateAim', ui.aimLabel === '✖ Вне дальности (6)');
}

console.log('3) клик по полю при выбранном заклинании несёт fz прицела');
{
  const { bridge, ui, calls, host } = await bootBridge({
    meta: {
      tiles: { 0: { id: 0, name: 'Пол' } },
      spells: { fireball: { name: 'Огненный шар', range: 6, element: 'fire', ap: 2, mp: 3, desc: '' } },
      elements: { fire: { glow: '#f00', color: '#f00', name: 'Огонь' } },
      className: 'Воин',
    },
  });
  bridge.state({
    W: 20, H: 14, cellsFull: true, cells: [cellDto(0, 0)], actors: [heroDto({ spells: ['fireball'] })],
    heroId: 1, selectedSpell: 'fireball', wind: [1, 0],
  });
  ui.screenToGrid = () => ({ x: 2, y: 2, fx: 2.2, fy: 2.1, fz: 0.3 });
  ui.hover = { x: 2, y: 2, fz: 0.3 };
  ui.aimLift = 0.25;
  calls.length = 0;
  host.querySelector('#game').dispatch('click', { button: 0, shiftKey: false, clientX: 5, clientY: 5 });
  const click = calls.find((c) => c.name === 'OnClick');
  check('OnClick с fz = fz ховера + aimLift', JSON.stringify(click?.args) === JSON.stringify([2, 2, 2.2, 2.1, false, 0.55]));
}

if (failed) { console.error(`\nspell_preview_contract: ${failed} FAIL`); process.exit(1); }
console.log('\nspell_preview_contract: OK');
