// Реестр настроек: js/tuning.js сгенерирован tools/gen-tuning.mjs из
// test/fixtures/golden-tuning.json (≡ DivOS.Core/Tuning.cs, TuningGoldenTests).
// Только визуал и физика; панель админки меняет значения в рантайме.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TUNING, TUNING_VALUES, applyTuning, tuneValue, tuningOverrides, tuningClipboardText } from '../js/tuning.js';
import { OVERLAY_LIFT } from '../js/boardGeom.js';

let failed = 0;
const check = (name, cond, extra = '') => {
  if (!cond) failed++;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

console.log('1) tuning.js сгенерирован и актуален');
{
  const src = readFileSync('js/tuning.js', 'utf8');
  check('шапка «СГЕНЕРИРОВАНО tools/gen-tuning.mjs»', src.includes('СГЕНЕРИРОВАНО tools/gen-tuning.mjs'));
  try {
    const out = execFileSync('node', ['tools/gen-tuning.mjs', '--check'], { encoding: 'utf8', stdio: 'pipe' });
    check('--check зелёный', out.includes('актуален'));
  } catch (e) {
    check('--check зелёный', false, ((e.stdout || '') + (e.stderr || '')).trim());
  }
}

console.log('2) реестр: дефолты и границы');
{
  const fill = TUNING.find((p) => p.key === 'visual.overlay.fill');
  check('visual.overlay.fill = 0.03', fill && fill.default === 0.03);
  check('physics.gravity = 9.82', TUNING.find((p) => p.key === 'physics.gravity')?.default === 9.82);
  check('все ключи уникальны', new Set(TUNING.map((p) => p.key)).size === TUNING.length);
  check('все области visual|physics', TUNING.every((p) => p.area === 'visual' || p.area === 'physics'));
  check('enum propQuadTiltMode: face=0', TUNING.find((p) => p.key === 'visual.propQuadTiltMode')?.enumDefault === 'face');
}

console.log('3) OVERLAY_LIFT идёт от реестра и реагирует на applyTuning');
{
  check('дефолт fill = 0.03', Math.abs(OVERLAY_LIFT.fill - 0.03) < 1e-9);
  applyTuning({ 'visual.overlay.fill': 0.07 });
  check('fill после applyTuning = 0.07', Math.abs(OVERLAY_LIFT.fill - 0.07) < 1e-9);
  check('terrainOutline = fill + delta', Math.abs(OVERLAY_LIFT.terrainOutline - (0.07 + OVERLAY_LIFT.terrainOutlineDelta)) < 1e-9);
  check('overrides содержит visual.overlay.fill', tuningOverrides().some((o) => o.key === 'visual.overlay.fill' && o.value === 0.07));
  applyTuning({ 'visual.overlay.fill': 0.03 });
  check('возврат к дефолту — нет override', !tuningOverrides().some((o) => o.key === 'visual.overlay.fill'));
}

console.log('4) кламп по границам');
{
  applyTuning({ 'physics.restMs': 999999, 'physics.impactV': -5, 'visual.propQuadTiltMode': 99 });
  check('restMs клампится к max', tuneValue('physics.restMs') === 2000);
  check('impactV клампится к min', tuneValue('physics.impactV') === 0.2);
  check('enum клампится к последнему', tuneValue('visual.propQuadTiltMode') === 1);
  applyTuning({ 'physics.restMs': 300, 'physics.impactV': 1.5, 'visual.propQuadTiltMode': 0 });
  check('сброс к дефолтам', tuningOverrides().length === 0);
}

console.log('5) текст для копирования агенту');
{
  applyTuning({ 'physics.gravity': 12.5 });
  const txt = tuningClipboardText({ build: 'dev', comment: 'тяжелее' });
  check('есть строка build', txt.includes('build: dev'));
  check('есть изменённый ключ с дефолтом и новым', txt.includes('- physics.gravity: 9.82 -> 12.5'));
  check('есть комментарий', txt.includes('comment: тяжелее'));
  applyTuning({ 'physics.gravity': 9.82 });
}

if (failed) {
  console.error(`\nТЮНИНГ: ${failed} провал(ов)`);
  process.exit(1);
}
console.log('\nТЕСТЫ ТЮНИНГА ПРОЙДЕНЫ');
