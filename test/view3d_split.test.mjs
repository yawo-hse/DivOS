// =============================================================
// Экстракция монолита js/view3d.js: вынесенные mixin-модули.
// Контракт:
//  1) методы модулей подмешаны в BoardView.prototype (имена прежние);
//  2) метод не определён дважды (модуль ↔ класс) — иначе Object.assign
//     молча перетирает класс;
//  3) спецификаторы общих модулей (terrainSmooth/ragdoll/hoverPick/…)
//     в mixin-модуле совпадают с view3d.js ДО query (?v=): иной query в
//     браузере = второй экземпляр модуля (свой кэш сетки рельефа);
//  4) храповик размера view3d.js — монолит не отрастает обратно.
// =============================================================
import { readFileSync } from 'node:fs';
import { BoardView } from '../js/view3d.js?v=m193';
import { textureMethods } from '../js/view3dTextures.js';
import { debugReportMethods } from '../js/view3dDebugReports.js';
import { zoneDiagnosticsMethods } from '../js/view3dZoneDiagnostics.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const MIXINS = {
  'js/view3dTextures.js': textureMethods,
  'js/view3dDebugReports.js': debugReportMethods,
  'js/view3dZoneDiagnostics.js': zoneDiagnosticsMethods,
};
const viewSrc = readFileSync(new URL('../js/view3d.js', import.meta.url), 'utf8');
const specOf = (src) => {
  const m = new Map();
  for (const x of src.matchAll(/from\s+'(\.\/[^'?]+)(\?[^']*)?'/g)) m.set(x[1], x[2] || '');
  return m;
};
const viewSpecs = specOf(viewSrc);

console.log('1) методы подмешаны в прототип');
for (const [file, mix] of Object.entries(MIXINS)) {
  const names = Object.keys(mix);
  check(`${file}: ${names.length} методов`, names.length > 0 && names.every((n) => BoardView.prototype[n] === mix[n]));
}

console.log('2) нет двойных определений (класс ↔ модуль)');
for (const [file, mix] of Object.entries(MIXINS)) {
  const dup = Object.keys(mix).filter((n) => new RegExp(`^  ${n}\\(.*\\) \\{$`, 'm').test(viewSrc));
  check(`${file}: методы не остались в классе`, dup.length === 0, dup.join(','));
}

console.log('3) спецификаторы общих модулей совпадают с view3d.js (?v=)');
for (const file of Object.keys(MIXINS)) {
  const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const bad = [];
  for (const [path, q] of specOf(src)) {
    if (viewSpecs.has(path) && viewSpecs.get(path) !== q) bad.push(`${path}${q} ≠ ${path}${viewSpecs.get(path)}`);
  }
  check(`${file}`, bad.length === 0, bad.join('; '));
}

console.log('4) храповик размера view3d.js');
{
  const lines = viewSrc.split('\n').length;
  check(`view3d.js ≤ 5600 строк (сейчас ${lines})`, lines <= 5600);
}

console.log(failed ? `\n✖ ЭКСТРАКЦИЯ VIEW3D ПРОВАЛЕНА: ${failed}` : '\nЭКСТРАКЦИЯ VIEW3D ПРОЙДЕНА ✔');
process.exit(failed ? 1 : 0);
