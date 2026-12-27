// =============================================================
// Экстракция монолита js/view3d.js: модули js/view3d*.js.
// Контракт модуля (пункт 3: миксины → функции-модули, вариант A):
//   функции-модуль: экспортирует функции fn(view, ...); делегаты с теми же
//   именами устанавливаются на BoardView.prototype по экспортам
//   (DELEGATE_MODULES в js/view3d.js); Object.assign нет.
//   Legacy-миксин (*Methods) поддерживается стражем только для истории —
//   после переписывания всех 15 модулей таких не осталось.
// Инварианты:
//  1) имя (метод/функция) определено ровно в одном модуле;
//  2) спецификаторы общих модулей (?v=) совпадают по всему семейству;
//  3) храповики размера: ядро ≤ 1000, модуль ≤ 900 строк.
// =============================================================
import { readFileSync, readdirSync } from 'node:fs';
import { BoardView } from '../js/view3d.js?v=m193';

const JS = new URL('../js/', import.meta.url);
const view3dFamilyFiles = () => readdirSync(JS).filter((f) => /^view3d[A-Za-z]*\.js$/.test(f)).sort((a, b) => (a === 'view3d.js' ? -1 : b === 'view3d.js' ? 1 : a.localeCompare(b)));

const CORE_MAX_LINES = 1000;
const MODULE_MAX_LINES = 900;

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const read = (f) => readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');
const viewSrc = read('view3d.js');
const NON_MIXIN = new Set(['view3d.js', 'view3dShared.js']);
const moduleFiles = view3dFamilyFiles().filter((f) => !NON_MIXIN.has(f));

const MIXINS = {};   // legacy *Methods
const MODULES = {};  // функции-модули: файл → { exports: Set }
for (const f of moduleFiles) {
  const mod = await import(`../js/${f}`);
  const keys = Object.keys(mod);
  const methodsKey = keys.find((k) => /Methods$/.test(k));
  if (methodsKey) {
    MIXINS[f] = { name: methodsKey, obj: mod[methodsKey] };
    check(`${f}: legacy-миксин ${methodsKey} (${Object.keys(mod[methodsKey]).length} методов)`, Object.keys(mod[methodsKey]).length > 0);
  } else {
    const fns = keys.filter((k) => typeof mod[k] === 'function');
    MODULES[f] = { exports: fns };
    check(`${f}: функции-модуль (${fns.length} функций)`, fns.length > 0);
    check(`${f}: только функции в экспорте`, fns.length === keys.length, keys.join(','));
  }
}
check(`модулей найдено: ${moduleFiles.length}`, moduleFiles.length >= 10);

console.log('1) legacy-миксины (*Methods) подмешаны в прототип');
for (const [file, { name, obj }] of Object.entries(MIXINS)) {
  const names = Object.keys(obj);
  check(`${file}: ${names.length} методов`, names.length > 0 && names.every((n) => BoardView.prototype[n] === obj[n]));
  check(`${file}: Object.assign(BoardView.prototype, ${name}) в view3d.js`,
    viewSrc.includes(`Object.assign(BoardView.prototype, ${name});`));
}

console.log('2) функции-модули: делегаты на BoardView, без Object.assign');
for (const [file, { exports }] of Object.entries(MODULES)) {
  const missing = exports.filter((n) => typeof BoardView.prototype[n] !== 'function');
  check(`${file}: все ${exports.length} функций имеют делегат в BoardView.prototype`, missing.length === 0, missing.join(', '));
  check(`${file}: нет Object.assign(BoardView.prototype, …) в view3d.js`,
    !new RegExp(`Object\\.assign\\(BoardView\\.prototype, [A-Za-z_$][\\w$]*\\);\\s*// ${file}`).test(viewSrc));
}

console.log('3) метод определён ровно в одном месте');
{
  const owner = new Map();
  const dups = [];
  const claim = (n, file) => {
    if (owner.has(n)) dups.push(`${n}: ${owner.get(n)} ↔ ${file}`);
    else owner.set(n, file);
  };
  for (const [file, { obj }] of Object.entries(MIXINS)) for (const n of Object.keys(obj)) claim(n, file);
  for (const [file, { exports }] of Object.entries(MODULES)) for (const n of exports) claim(n, file);
  const delegated = new Set(Object.values(MODULES).flatMap((m) => m.exports));
  const classDefs = new Set([...viewSrc.matchAll(/^  (?:async |get |set )?([A-Za-z_$][\w$]*)\(.*\) \{/gm)].map((m) => m[1]));
  for (const n of classDefs) if (!delegated.has(n)) claim(n, 'view3d.js');
  check('нет дублей', dups.length === 0, dups.join('; '));
}

console.log('4) спецификаторы общих модулей совпадают по всему семейству (?v=)');
{
  const seen = new Map(); // path → { q, file }
  const bad = [];
  for (const f of view3dFamilyFiles()) {
    for (const x of read(f).matchAll(/from\s+'(\.\/[^'?]+)(\?[^']*)?'/g)) {
      const path = x[1], q = x[2] || '';
      const prev = seen.get(path);
      if (prev && prev.q !== q) bad.push(`${f}: ${path}${q} ≠ ${prev.file}: ${path}${prev.q}`);
      else if (!prev) seen.set(path, { q, file: f });
    }
  }
  check('один query на модуль', bad.length === 0, bad.join('; '));
}

console.log('5) храповики размера');
{
  const lines = viewSrc.split('\n').length;
  check(`view3d.js ≤ ${CORE_MAX_LINES} строк (сейчас ${lines})`, lines <= CORE_MAX_LINES);
  for (const f of view3dFamilyFiles().filter((x) => x !== 'view3d.js')) {
    const n = read(f).split('\n').length;
    check(`${f} ≤ ${MODULE_MAX_LINES} строк (сейчас ${n})`, n <= MODULE_MAX_LINES);
  }
}

console.log(failed ? `\n✖ ЭКСТРАКЦИЯ VIEW3D ПРОВАЛЕНА: ${failed}` : '\nЭКСТРАКЦИЯ VIEW3D ПРОЙДЕНА ✔');
process.exit(failed ? 1 : 0);
