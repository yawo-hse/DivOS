// =============================================================
// Трещотки дисциплины кодовой базы DivOS (dev-инструменты CI, не рантайм).
// Четыре проверки:
//   1) budget  — бюджет строк по областям (tools/ci/budget.json);
//   2) duplication — доля дублей (jscpd) не растёт выше базовой;
//   3) types — файлы под // @ts-check (tsc --noEmit) не уменьшаются,
//      новые js-модули обязаны быть строгими;
//   4) dead — knip: неиспользуемые экспорты/файлы js-модулей не растут.
//
// Запуск: node tools/ci/check-discipline.mjs [--only=budget|duplication|types|dead]
//         node tools/ci/check-discipline.mjs --write  — обновить пороги
//         (осознанная правка budget.json с комментарием в PR, как golden).
// Зависимости: npm ci (jscpd, knip, typescript). В артефакт Pages не попадают.
// =============================================================
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BUDGET_PATH = join(ROOT, 'tools', 'ci', 'budget.json');
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').split('=')[1] || null;
const writeBudget = process.argv.includes('--write');

let failed = 0;
const check = (name, cond, extra = '') => {
  if (!cond) failed++;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

const budget = JSON.parse(readFileSync(BUDGET_PATH, 'utf8'));

// ---- 1) Бюджет строк по областям ------------------------------------
const LINE_BUDGET = [
  ['js', (f) => f.startsWith('js/') && f.endsWith('.js') && !f.startsWith('js/vendor/')],
  ['core', (f) => f.startsWith('csharp/DivOS.Core/') && f.endsWith('.cs')],
  ['web', (f) => f === 'csharp/DivOS.Web/wwwroot/js/bridge.js'],
  ['tests-js', (f) => f.startsWith('test/') && f.endsWith('.mjs')],
  ['tests-cs', (f) => f.startsWith('csharp/DivOS.Core.Tests/') && f.endsWith('.cs')],
  ['tools', (f) => f.startsWith('tools/') && f.endsWith('.mjs')],
];
function walk(dir, out = []) {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, out);
    else out.push(rel);
  }
  return out;
}
function measureLines() {
  const allFiles = [
    ...readdirSync(join(ROOT, 'js')).filter((n) => n.endsWith('.js')).map((n) => `js/${n}`),
    ...walk('csharp/DivOS.Core'),
    ...walk('csharp/DivOS.Core.Tests'),
    ...walk('test'),
    ...walk('tools'),
    'csharp/DivOS.Web/wwwroot/js/bridge.js',
  ];
  const out = {};
  for (const [name, pred] of LINE_BUDGET) {
    out[name] = allFiles.filter(pred).reduce((n, f) => n + readFileSync(join(ROOT, f), 'utf8').split('\n').length - 1, 0);
  }
  return out;
}

if (!only || only === 'budget') {
  console.log('1) бюджет строк по областям');
  const cur = measureLines();
  const base = budget.lines || {};
  const next = { ...base };
  for (const [name] of LINE_BUDGET) {
    const b = base[name] ?? cur[name];
    const ok = cur[name] <= b || writeBudget;
    check(`${name}: ${cur[name]} ≤ ${b}`, ok, ok ? '' : `+${cur[name] - b} строк — осознанно обновите tools/ci/budget.json`);
    // Трещотка вниз: --write подтягивает порог к текущему (в т.ч. уменьшает).
    if (writeBudget) next[name] = cur[name];
  }
  if (writeBudget) {
    budget.lines = next;
    writeFileSync(BUDGET_PATH, JSON.stringify(budget, null, 2) + '\n');
  }
}

// ---- 2) Трещотка дублей (jscpd) -------------------------------------
if (!only || only === 'duplication') {
  console.log('2) доля дублей (jscpd, мин. 12 строк / 80 токенов)');
  const outDir = join(ROOT, '.ci-tmp', 'jscpd');
  execFileSync('rm', ['-rf', outDir]);
  const jscpdBin = join(ROOT, 'node_modules', 'jscpd', 'bin', 'jscpd');
  let runOk = true;
  let runErr = '';
  try {
    execFileSync(jscpdBin, [
      '--silent', '--reporters', 'json', '--output', outDir,
      '--min-lines', '12', '--min-tokens', '80',
      '--ignore', '**/vendor/**,**/wwwroot/**,**/bin/**,**/obj/**,**/node_modules/**',
      'js', 'csharp/DivOS.Core', 'csharp/DivOS.Core.Tests',
      'csharp/DivOS.Web/Game.razor', 'csharp/DivOS.Web/wwwroot/js/bridge.js',
      'test', 'tools',
    ], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    runOk = false;
    runErr = (e.stdout || '') + (e.stderr || '');
  }
  const reportPath = join(outDir, 'jscpd-report.json');
  if (!runOk || !existsSync(reportPath)) {
    check('jscpd выполнился', false, runErr.trim().slice(-400));
  } else {
    const report = JSON.parse(readFileSync(reportPath, 'utf8'));
    const pct = report.statistics.total.percentage;
    const base = budget.duplicationPct ?? 0;
    const ok = pct <= base || writeBudget;
    check(`дубли ${pct.toFixed(2)}% ≤ ${base.toFixed(2)}% (клоны: ${report.statistics.total.clones})`, ok,
      ok ? '' : 'дублирование выросло — уберите копипаст или осознанно обновите tools/ci/budget.json');
    if (writeBudget && pct > base) {
      budget.duplicationPct = Math.round(pct * 100) / 100;
      writeFileSync(BUDGET_PATH, JSON.stringify(budget, null, 2) + '\n');
    }
  }
  if (existsSync(join(ROOT, '.ci-tmp'))) try { execFileSync('rm', ['-rf', join(ROOT, '.ci-tmp')]); } catch { /* */ }
}

// ---- 3) Трещотка типизации: файлы под @ts-check ---------------------
if (!only || only === 'types') {
  console.log('3) трещотка типизации (// @ts-check + tsc --noEmit)');
  const jsFiles = readdirSync(join(ROOT, 'js')).filter((n) => n.endsWith('.js')).sort().map((n) => `js/${n}`);
  const strictNow = jsFiles.filter((f) => /^\s*\/\/\s*@ts-check/m.test(readFileSync(join(ROOT, f), 'utf8')));
  const strictBaseline = budget.strictFiles || [];
  const legacy = budget.legacyUntyped || [];
  const dropped = strictBaseline.filter((f) => !strictNow.includes(f));
  check(`строгих js-файлов ${strictNow.length} ≥ ${strictBaseline.length}`, dropped.length === 0,
    dropped.length ? `убрали @ts-check: ${dropped.join(', ')}` : '');
  for (const f of strictNow) {
    try {
      execFileSync(join(ROOT, 'node_modules', '.bin', 'tsc'), [
        '--noEmit', '--allowJs', '--checkJs', '--noResolve',
        '--target', 'es2022', '--module', 'esnext', '--moduleResolution', 'bundler',
        '--skipLibCheck', f,
      ], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' });
      check(`tsc: ${f}`, true);
    } catch (e) {
      const msg = ((e.stdout || '') + (e.stderr || '')).trim().split('\n').slice(0, 4).join(' | ');
      check(`tsc: ${f}`, false, msg);
    }
  }
  const newUntyped = jsFiles.filter((f) => !strictNow.includes(f) && !legacy.includes(f));
  check('новые js-модули под @ts-check', newUntyped.length === 0 || writeBudget,
    newUntyped.length ? `новые без @ts-check: ${newUntyped.slice(0, 8).join(', ')}` : '');
  if (writeBudget) {
    budget.strictFiles = [...new Set([...strictBaseline, ...strictNow])].sort();
    budget.legacyUntyped = jsFiles.filter((f) => !budget.strictFiles.includes(f));
    writeFileSync(BUDGET_PATH, JSON.stringify(budget, null, 2) + '\n');
  }
}

// ---- 4) Мёртвый код: knip --------------------------------------------
if (!only || only === 'dead') {
  console.log('4) неиспользуемые экспорты/файлы (knip)');
  let json = '';
  try {
    json = execFileSync(join(ROOT, 'node_modules', '.bin', 'knip'), [
      '--reporter', 'json', '--no-progress',
    ], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    json = (e.stdout || '');
  }
  try {
    const r = JSON.parse(json);
    // Формат JSON knip: issues[] = { file, files[], exports[{name}], types[{name}], ... }.
    const rows = [];
    for (const f of r.issues || []) {
      const file = f.file || f.filePath || '';
      if (!String(file).startsWith('js/')) continue;
      for (const x of f.files || []) rows.push(String(file));
      for (const x of f.exports || []) rows.push(`${file}:${x.name ?? x.symbol ?? ''}`);
      for (const x of f.types || []) rows.push(`${file}:${x.name ?? x.symbol ?? ''}`);
    }
    const total = rows.length;
    const unusedFiles = [];
    const unusedExports = rows;
    const base = budget.knipBaseline ?? 0;
    const ok = total <= base || writeBudget;
    check(`неиспользуемых в js/ ${total} ≤ ${base}`, ok,
      total > base ? `новые: ${rows.slice(0, 6).join(', ')}` : '');
    if (writeBudget && total > base) {
      budget.knipBaseline = total;
      writeFileSync(BUDGET_PATH, JSON.stringify(budget, null, 2) + '\n');
    }
  } catch {
    check('knip вернул JSON', false, json.trim().slice(-300));
  }
}

if (failed) {
  console.error(`\nДИСЦИПЛИНА КОДА: ${failed} провал(ов)`);
  process.exit(1);
}
console.log('\nТРЕЩОТКИ ДИСЦИПЛИНЫ ПРОЙДЕНЫ');
