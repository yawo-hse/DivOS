// =============================================================
// Генератор JS-зеркала реестра настроек (js/tuning.js) из
// test/fixtures/golden-tuning.json (≡ DivOS.Core/Tuning.cs, сверяет
// TuningGoldenTests). Как js/config.js: руками не правят, меняем Tuning.cs
// → фикстура (DIVOS_WRITE_GOLDEN=1 dotnet test) → node tools/gen-tuning.mjs.
//
// Запуск: node tools/gen-tuning.mjs           — перегенерировать
//         node tools/gen-tuning.mjs --check   — проверить актуальность
// =============================================================
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'test', 'fixtures', 'golden-tuning.json');
const OUT = join(ROOT, 'js', 'tuning.js');

const q = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
const lit = (v) => {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return q(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return '[' + v.map(lit).join(', ') + ']';
  return '{ ' + Object.entries(v).map(([k, x]) => `${k}: ${lit(x)}`).join(', ') + ' }';
};

const params = JSON.parse(readFileSync(SRC, 'utf8'));

const out = [];
out.push(
  '// @ts-check',
  '// =============================================================',
  '// DivOS — реестр настроек (СГЕНЕРИРОВАНО tools/gen-tuning.mjs)',
  '// НЕ ПРАВИТЬ РУКАМИ: источник — csharp/DivOS.Core/Tuning.cs →',
  '// test/fixtures/golden-tuning.json (TuningGoldenTests) → этот файл.',
  '// Только визуал и физика; геймплейные константы в реестр не входят.',
  '// =============================================================',
  '',
  `export const TUNING = ${lit(params)};`,
  '',
  '/** Ключ → параметр (O(1)). */',
  'export const TUNING_BY_KEY = Object.fromEntries(TUNING.map((p) => [p.key, p]));',
  '',
  '/** Дефолты (мутируемая карта значений: панель/агент меняют поверх). */',
  'export const TUNING_VALUES = Object.fromEntries(TUNING.map((p) => [p.key, p.default]));',
  '',
  '/** Значение по ключу с фолбэком на дефолт. */',
  'export function tuneValue(key) {',
  '  const v = TUNING_VALUES[key];',
  '  if (v !== undefined) return v;',
  '  return TUNING_BY_KEY[key]?.default;',
  '}',
  '',
  '/** Применить переопределения (из снапшота/панели/localStorage), с клампом по границам. */',
  'export function applyTuning(overrides) {',
  '  if (!overrides) return;',
  '  for (const [k, raw] of Object.entries(overrides)) {',
  '    const p = TUNING_BY_KEY[k];',
  '    if (!p) continue;',
  '    const v = Number(raw);',
  '    if (!Number.isFinite(v)) continue;',
  '    TUNING_VALUES[k] = p.type === \'enum\' ? Math.max(0, Math.min((p.enumValues?.length ?? 1) - 1, Math.round(v)))',
  '      : p.type === \'int\' ? Math.max(p.min, Math.min(p.max, Math.round(v)))',
  '      : p.type === \'bool\' ? (v ? 1 : 0)',
  '      : Math.max(p.min, Math.min(p.max, v));',
  '  }',
  '}',
  '',
  '/** Изменённые относительно дефолта параметры: [{ key, def, value, group, area, hint }]. */',
  'export function tuningOverrides() {',
  '  const out = [];',
  '  for (const p of TUNING) {',
  '    const v = TUNING_VALUES[p.key];',
  '    if (v !== p.default) out.push({ key: p.key, def: p.default, value: v, group: p.group, area: p.area, hint: p.hint });',
  '  }',
  '  return out;',
  '}',
  '',
  '/** Маркдаун для кнопки «Скопировать для агента» (парсится однозначно). */',
  'export function tuningClipboardText({ build = \'dev\', comment = \'\' } = {}) {',
  '  const ch = tuningOverrides();',
  '  const lines = [\'Агент, примени эти настройки DivOS:\', `build: ${build}`];',
  '  if (!ch.length) lines.push(\'(изменённых параметров нет)\');',
  '  for (const o of ch) lines.push(`- ${o.key}: ${o.def} -> ${o.value} (${o.group}, ${o.area})`);',
  '  lines.push(`comment: ${comment || \'(нет)\'}`);',
  '  return lines.join(\'\\n\');',
  '}',
  '',
);

const next = out.join('\n');
if (process.argv.includes('--check')) {
  const cur = readFileSync(OUT, 'utf8');
  if (cur !== next) {
    console.error('js/tuning.js устарел — запусти: node tools/gen-tuning.mjs');
    process.exit(1);
  }
  console.log('js/tuning.js актуален (≡ tools/gen-tuning.mjs)');
} else {
  writeFileSync(OUT, next);
  console.log(`js/tuning.js сгенерирован: ${params.length} параметров, ${next.split('\n').length} строк`);
}
