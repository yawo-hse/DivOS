// Boot-контракт CI (js/bootContract.js + живой bridge.js): флаги, которые ждёт
// tools/ci/boot-probe.mjs в headless Chromium.
//   __DIVOS_BOOTED     — после первого УСПЕШНОГО снапшота ядра (state()).
//   __DIVOS_META_OK    — мета зеркала потреблена, tiles не пусты (meta()).
//   __DIVOS_META_TILES — число тайлов; probe сверяет с golden-meta.json.
import { readFileSync } from 'fs';
import { markBooted, markMeta } from '../js/bootContract.js';
import { bootBridge, cellDto } from './bridge_harness.mjs';

const golden = JSON.parse(readFileSync('test/fixtures/golden-meta.json', 'utf8'));
const goldenTiles = Object.keys(golden.tiles || {}).length;

let failed = 0;
function check(name, cond, extra = '') {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}

console.log('1) bootContract: markBooted');
{
  const g = { performance: { now: () => 1234.4 } };
  check('первый вызов → true', markBooted(g) === true);
  check('__DIVOS_BOOTED === true', g.__DIVOS_BOOTED === true);
  check('__DIVOS_BOOT_MS = round(performance.now())', g.__DIVOS_BOOT_MS === 1234);
  g.performance.now = () => 9999;
  check('повторный вызов → false (идемпотентно)', markBooted(g) === false);
  check('BOOT_MS не перезаписан повтором', g.__DIVOS_BOOT_MS === 1234);
  const g2 = {};
  markBooted(g2);
  check('без performance — BOOTED всё равно true, BOOT_MS null', g2.__DIVOS_BOOTED === true && g2.__DIVOS_BOOT_MS === null);
}

console.log('2) bootContract: markMeta');
{
  const g = {};
  check('пустые tiles → 0', markMeta({}, g) === 0);
  check('пустые tiles → META_OK false', g.__DIVOS_META_OK === false && g.__DIVOS_META_TILES === 0);
  markMeta(undefined, g);
  check('undefined tiles → META_OK false', g.__DIVOS_META_OK === false);
  check(`golden tiles → ${goldenTiles}`, markMeta(golden.tiles, g) === goldenTiles);
  check('golden tiles → META_OK true', g.__DIVOS_META_OK === true && g.__DIVOS_META_TILES === goldenTiles);
  check('golden-meta содержит тайлы (контракт probe)', goldenTiles > 0);
}

console.log('3) живой bridge: state() до init() и meta() → state()');
delete globalThis.__DIVOS_BOOTED;
delete globalThis.__DIVOS_META_OK;
delete globalThis.__DIVOS_META_TILES;
{
  // Неинициализированный мост: state() до init() не поднимает флаг.
  const bridge = await import('../csharp/DivOS.Web/wwwroot/js/bridge.js');
  const errors = [];
  const orig = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  bridge.state({ W: 20, H: 14, cellsFull: true, cells: [], actors: [], wind: [1, 0] });
  console.error = orig;
  check('мост не инициализирован → BOOTED НЕ выставлен', globalThis.__DIVOS_BOOTED === undefined);
  check('…и ошибка ушла в console.error', errors.some((e) => e.includes('не инициализирован')));

  const env = await bootBridge();
  const { bridge: b, ui } = env;
  check('до sync: BOOTED не выставлен', globalThis.__DIVOS_BOOTED === undefined);
  b.meta({ tiles: golden.tiles, spells: {}, elements: {} });
  check('meta(): META_OK true', globalThis.__DIVOS_META_OK === true);
  check(`meta(): META_TILES === golden (${goldenTiles})`, globalThis.__DIVOS_META_TILES === goldenTiles);
  check('meta() один — ещё не BOOTED', globalThis.__DIVOS_BOOTED === undefined);
  b.state({ W: 20, H: 14, cellsFull: true, cells: [cellDto(0, 0)], actors: [], wind: [1, 0] });
  check('первый state(): BOOTED true', globalThis.__DIVOS_BOOTED === true);
  check('первый state(): BOOT_MS = performance.now()', globalThis.__DIVOS_BOOT_MS === 42);
  check('state() применён к живому ui', ui.world?.tiles?.length === 14 && ui.world.get(0, 0)?.id === 0);
}

console.log('4) живой bridge: пустая мета и ошибка применения');
{
  delete globalThis.__DIVOS_BOOTED;
  delete globalThis.__DIVOS_META_OK;
  const { bridge, ui, calls } = await bootBridge();
  bridge.meta({ tiles: {} });
  check('пустая мета → META_OK false', globalThis.__DIVOS_META_OK === false && globalThis.__DIVOS_META_TILES === 0);
  // Ошибка в состоянии: getPlayer бросает в refresh() → state() ловит,
  // BOOTED НЕ выставлен, ошибка ушла в console.error, запрошен полный снимок.
  const errors = [];
  const orig = console.error, warn = console.warn;
  console.error = (...a) => errors.push(a.join(' '));
  console.warn = () => {};
  calls.length = 0;
  ui.cb.getPlayer = () => { throw new Error('boom'); };
  bridge.state({ W: 20, H: 14, cellsFull: false, cells: [cellDto(0, 0, { id: 999 })], actors: [], wind: [1, 0] });
  console.error = orig; console.warn = warn;
  check('исключение в применении → BOOTED НЕ выставлен', globalThis.__DIVOS_BOOTED === undefined);
  check('ошибка ушла в console.error (probe её увидит)', errors.some((e) => e.includes('ошибка применения')));
  check('…и запрошен полный снимок клеток', calls.some((c) => c.name === 'RequestFullState'));
}

if (failed) {
  console.error(`\nТЕСТ BOOT-CONTRACT: ${failed} провал(ов) ✖`);
  process.exit(1);
}
console.log('\nТЕСТ BOOT-CONTRACT ПРОЙДЕН ✔');
