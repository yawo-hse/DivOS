// =============================================================
// Экстракция монолита js/view3d.js: mixin-модули js/view3d*.js.
// Контракт:
//  1) каждый модуль экспортирует объект `xMethods`, и все его методы
//     подмешаны в BoardView.prototype (имена прежние);
//  2) метод определён ровно в одном месте: класс ↔ модуль и модуль ↔ модуль
//     (Object.assign молча перетирает — дубль = тихая подмена поведения);
//  3) спецификаторы общих модулей (terrainSmooth/ragdoll/hoverPick/…) во всём
//     семействе совпадают ДО query (?v=): иной query в браузере = второй
//     экземпляр модуля (свой кэш сетки рельефа);
//  4) храповики размера: ядро view3d.js и любой модуль — монолит не
//     отрастает обратно ни в ядре, ни в отдельном модуле.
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
const mixinFiles = view3dFamilyFiles().filter((f) => !NON_MIXIN.has(f));

const MIXINS = {};
for (const f of mixinFiles) {
  const mod = await import(`../js/${f}`);
  const keys = Object.keys(mod).filter((k) => /Methods$/.test(k));
  check(`${f}: ровно один экспорт *Methods`, keys.length === 1, keys.join(','));
  if (keys.length) MIXINS[f] = { name: keys[0], obj: mod[keys[0]] };
}
check(`модулей найдено: ${mixinFiles.length}`, mixinFiles.length >= 10);

console.log('1) методы подмешаны в прототип');
for (const [file, { name, obj }] of Object.entries(MIXINS)) {
  const names = Object.keys(obj);
  check(`${file}: ${names.length} методов`, names.length > 0 && names.every((n) => BoardView.prototype[n] === obj[n]));
  check(`${file}: Object.assign(BoardView.prototype, ${name}) в view3d.js`,
    viewSrc.includes(`Object.assign(BoardView.prototype, ${name});`));
}

console.log('2) метод определён ровно в одном месте');
{
  const owner = new Map();
  const classDefs = new Set([...viewSrc.matchAll(/^  (?:async |get |set )?([A-Za-z_$][\w$]*)\(.*\) \{/gm)].map((m) => m[1]));
  for (const n of classDefs) owner.set(n, 'view3d.js');
  const dups = [];
  for (const [file, { obj }] of Object.entries(MIXINS)) {
    for (const n of Object.keys(obj)) {
      if (owner.has(n)) dups.push(`${n}: ${owner.get(n)} ↔ ${file}`);
      else owner.set(n, file);
    }
  }
  check('нет дублей', dups.length === 0, dups.join('; '));
}

console.log('3) спецификаторы общих модулей совпадают по всему семейству (?v=)');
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

console.log('4) храповики размера');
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
