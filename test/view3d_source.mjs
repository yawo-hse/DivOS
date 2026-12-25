// =============================================================
// Исходник «семейства» BoardView для source-контрактов тестов:
// js/view3d.js + все mixin-модули js/view3d*.js (экстракция монолита).
// Метод мог переехать из класса в модуль — контракт «view3d делает X»
// (и отрицательный «нигде нет legacy Y») проверяется по всему семейству,
// иначе он молча проходил бы впустую. Методы модулей — тот же отступ
// «  name(…) {», поэтому регэкспы извлечения тел методов работают как раньше.
// =============================================================
import { readFileSync, readdirSync } from 'node:fs';

const JS = new URL('../js/', import.meta.url);

export function view3dFamilyFiles() {
  return readdirSync(JS).filter((f) => /^view3d[A-Za-z]*\.js$/.test(f)).sort((a, b) =>
    (a === 'view3d.js' ? -1 : b === 'view3d.js' ? 1 : a.localeCompare(b)));
}

export function view3dSource() {
  return view3dFamilyFiles().map((f) => readFileSync(new URL(f, JS), 'utf8')).join('\n');
}
