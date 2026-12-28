// Этап 4 рефакторинга: js/config.js — СГЕНЕРИРОВАННЫЙ артефакт
// (tools/gen-config.mjs ← test/fixtures/golden-meta.json + UI-таблицы).
// Контракт: руками config.js не правят; устаревший файл = красный тест.
import { readFileSync } from 'fs';
import { execFileSync } from 'child_process';

let failed = 0;
function check(name, cond, extra = '') {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}

const src = readFileSync('js/config.js', 'utf8');

console.log('1) config.js помечен как сгенерированный');
check('шапка «СГЕНЕРИРОВАНО tools/gen-config.mjs»', src.includes('СГЕНЕРИРОВАНО tools/gen-config.mjs'));
check('нет ручной правки (путь изменения описан)', src.includes('node tools/gen-config.mjs'));

console.log('2) config.js ≡ вывод tools/gen-config.mjs');
try {
  const out = execFileSync('node', ['tools/gen-config.mjs', '--check'], { encoding: 'utf8', stdio: 'pipe' });
  check('--check зелёный', out.includes('актуален'));
} catch (e) {
  check('--check зелёный', false, ((e.stdout || '') + (e.stderr || '')).trim());
}

console.log('3) генератор читает единый артефакт связи C#↔JS');
{
  const gen = readFileSync('tools/gen-config.mjs', 'utf8');
  check('читает test/fixtures/golden-meta.json', gen.includes("'golden-meta.json'"));
  check('проверяет --check', gen.includes('--check'));
}

if (failed) {
  console.error(`\nГЕНЕРАЦИЯ config.js: ${failed} провал(ов) ✖`);
  process.exit(1);
}
console.log('\nГЕНЕРАЦИЯ config.js ПРОЙДЕНА ✔');
