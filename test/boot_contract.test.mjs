// Boot-контракт CI (js/bootContract.js + bridge.js): флаги, которые ждёт
// tools/ci/boot-probe.mjs в headless Chromium.
//   __DIVOS_BOOTED     — после первого УСПЕШНОГО снапшота ядра (state()).
//   __DIVOS_META_OK    — мета зеркала потреблена, tiles не пусты (meta()).
//   __DIVOS_META_TILES — число тайлов; probe сверяет с golden-meta.json.
// Симуляция: тела state()/meta() вырезаются из bridge.js и исполняются со
// стабами (ui/shadowWorld/applyStateInner) — проверяется именно проводка моста.
import { readFileSync } from 'fs';
import { markBooted, markMeta } from '../js/bootContract.js';

const BRIDGE = 'csharp/DivOS.Web/wwwroot/js/bridge.js';
const GOLDEN = 'test/fixtures/golden-meta.json';

let failed = 0;
function check(name, cond, extra = '') {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}

const bridge = readFileSync(BRIDGE, 'utf8');
const golden = JSON.parse(readFileSync(GOLDEN, 'utf8'));
const goldenTiles = Object.keys(golden.tiles || {}).length;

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

console.log('3) bridge.js: проводка');
check('импорт ../js/bootContract.js', /import \{ markBooted, markMeta \} from '\.\.\/js\/bootContract\.js';/.test(bridge));

function extractFn(src, header) {
  const i = src.indexOf(header);
  if (i < 0) return null;
  const j = src.indexOf('\n}\n', i);
  return j < 0 ? null : src.slice(i, j + 2);
}
const stateSrc = extractFn(bridge, 'export function state(s) {');
const metaSrc = extractFn(bridge, 'export function meta(m) {');
check('state() найден', !!stateSrc);
check('meta() найден', !!metaSrc);
check('markBooted после applyStateInner внутри try (не в catch)',
  !!stateSrc && /try \{\s*applyStateInner\(s\);\s*markBooted\(\);[^\n]*\n\s*\} catch/.test(stateSrc));
check('markMeta(mirror.tiles) в meta()', !!metaSrc && /markMeta\(mirror\.tiles\)/.test(metaSrc));

console.log('4) симуляция boot: meta() → state() со стабами');
function makeHarness({ applyThrows = false, initialized = true } = {}) {
  const g = { performance: { now: () => 42 } };
  const errors = [];
  const fullRequests = [];
  const env = {
    ui: initialized ? {} : null,
    shadowWorld: initialized ? { meta: null } : null,
    mirror: { spells: {}, elements: {}, tiles: {}, className: '' },
    applyStateInner: () => { if (applyThrows) throw new Error('boom'); },
    markBooted: () => markBooted(g),
    markMeta: (t) => markMeta(t, g),
    console: { error: (...a) => errors.push(a.join(' ')) },
    // delta cells (js/cellDelta.js): переразрешение меты и запрос полного снимка
    relinkTileMeta: () => {},
    requestFullCells: (reason) => { fullRequests.push(reason); },
  };
  const names = Object.keys(env);
  const body = `${stateSrc.replace('export ', '')}\n${metaSrc.replace('export ', '')}\nreturn { state, meta };`;
  // eslint-disable-next-line no-new-func
  const fns = new Function(...names, body)(...names.map((k) => env[k]));
  return { g, errors, fullRequests, ...fns };
}
if (stateSrc && metaSrc) {
  {
    const h = makeHarness();
    check('до sync: BOOTED не выставлен', h.g.__DIVOS_BOOTED === undefined);
    h.meta({ tiles: golden.tiles, spells: {}, elements: {} });
    check('meta(): META_OK true', h.g.__DIVOS_META_OK === true);
    check(`meta(): META_TILES === golden (${goldenTiles})`, h.g.__DIVOS_META_TILES === goldenTiles);
    check('meta() один — ещё не BOOTED', h.g.__DIVOS_BOOTED === undefined);
    h.state({ cells: [], actors: [] });
    check('первый state(): BOOTED true', h.g.__DIVOS_BOOTED === true);
    check('первый state(): BOOT_MS', h.g.__DIVOS_BOOT_MS === 42);
    check('без ошибок консоли', h.errors.length === 0, h.errors.join(' | '));
  }
  {
    const h = makeHarness({ applyThrows: true });
    h.meta({ tiles: {} });
    check('пустая мета → META_OK false', h.g.__DIVOS_META_OK === false);
    h.state({});
    check('исключение в applyStateInner → BOOTED НЕ выставлен', h.g.__DIVOS_BOOTED === undefined);
    check('исключение в applyStateInner → запрос полного снимка клеток', h.fullRequests.length === 1);
    check('…и ошибка ушла в console.error (probe её увидит)', h.errors.length === 1);
  }
  {
    const h = makeHarness({ initialized: false });
    h.state({});
    check('мост не инициализирован → BOOTED НЕ выставлен', h.g.__DIVOS_BOOTED === undefined);
  }
}

if (failed) {
  console.error(`\nТЕСТ BOOT-CONTRACT: ${failed} провал(ов) ✖`);
  process.exit(1);
}
console.log('\nТЕСТ BOOT-CONTRACT ПРОЙДЕН ✔');
