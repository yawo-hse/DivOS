// @ts-check
// =============================================================
// DivOS — реестр настроек (СГЕНЕРИРОВАНО tools/gen-tuning.mjs)
// НЕ ПРАВИТЬ РУКАМИ: источник — csharp/DivOS.Core/Tuning.cs →
// test/fixtures/golden-tuning.json (TuningGoldenTests) → этот файл.
// Только визуал и физика; геймплейные константы в реестр не входят.
// =============================================================

export const TUNING = [{ key: 'visual.overlay.fill', type: 'float', default: 0.03, min: 0, max: 0.5, step: 0.005, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Заливка зоны над рельефом/крышей пропа', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.ribbonAboveFill', type: 'float', default: 0.02, min: 0, max: 0.5, step: 0.005, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Лента над заливкой квада', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.outlineRibbon', type: 'float', default: 0.12, min: 0, max: 0.5, step: 0.005, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Контур зоны хода над землёй', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.flatWalkFill', type: 'float', default: 0.11, min: 0, max: 0.5, step: 0.005, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Плоская заливка зоны хода над полом', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.terrainOutlineDelta', type: 'float', default: 0.108, min: 0, max: 0.5, step: 0.005, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Дельта ленты рельефа поверх fillLift', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.castZoneRibbon', type: 'float', default: 0.08, min: 0, max: 0.5, step: 0.005, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Контур зоны каста и сферы перестановки', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.aimGeoRibbon', type: 'float', default: 0.1, min: 0, max: 0.5, step: 0.005, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Линия и лента прицела заклинаний', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.hoverNormal', type: 'float', default: 0.03, min: 0, max: 0.5, step: 0.005, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Отступ ховер-кольца вдоль нормали', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.hoverRingPlatform', type: 'float', default: 0.05, min: 0, max: 0.5, step: 0.005, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Кольцо ховера над платформой', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.hoverRingGround', type: 'float', default: 0.1, min: 0, max: 0.5, step: 0.005, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Кольцо ховера над грунтом', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.labelAboveRing', type: 'float', default: 0.35, min: 0, max: 1.5, step: 0.01, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Подпись над кольцом курсора', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.labelAboveProp', type: 'float', default: 0.42, min: 0, max: 1.5, step: 0.01, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Подпись над пропом', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.labelAboveActor', type: 'float', default: 0.38, min: 0, max: 1.5, step: 0.01, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Подпись над актёром', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.labelAboveWall', type: 'float', default: 0.55, min: 0, max: 1.5, step: 0.01, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Подпись над стеной', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.overlay.fieldMarker', type: 'float', default: 0.06, min: 0, max: 0.5, step: 0.005, group: 'OVERLAY_LIFT', area: 'visual', hint: 'Базовая высота маркера поля над грунтом', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'visual.propQuadTiltMode', type: 'enum', default: 0, min: 0, max: 0, step: 0.01, group: 'Квады пропов', area: 'visual', hint: 'Наклон квада на грани пропа: face — по углам грани, flat — плоский по roof', touchesGolden: false, enumValues: ['face', 'flat'], enumDefault: 'face' }, { key: 'physics.restMs', type: 'int', default: 300, min: 50, max: 2000, step: 10, group: 'PropBodies', area: 'physics', hint: 'Покой → кандидат на репорт клетки, мс', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'physics.settleReportMs', type: 'int', default: 350, min: 50, max: 3000, step: 10, group: 'PropBodies', area: 'physics', hint: 'Мс покоя до репорта клетки', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'physics.impactV', type: 'float', default: 1.5, min: 0.2, max: 10, step: 0.1, group: 'PropBodies', area: 'physics', hint: 'Порог факта удара, м/с', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'physics.debounceMs', type: 'int', default: 500, min: 50, max: 3000, step: 10, group: 'PropBodies', area: 'physics', hint: 'Дебаунс на пару тело-цель, мс', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'physics.proxyR', type: 'float', default: 0.55, min: 0.1, max: 1.5, step: 0.01, group: 'PropBodies', area: 'physics', hint: 'Радиус сферы-прокси актёра', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'physics.proxyH', type: 'float', default: 0.85, min: 0, max: 2, step: 0.01, group: 'PropBodies', area: 'physics', hint: 'Центр прокси над стопами', touchesGolden: false, enumValues: null, enumDefault: null }, { key: 'physics.gravity', type: 'float', default: 9.82, min: 0, max: 30, step: 0.1, group: 'PropBodies', area: 'physics', hint: 'Ускорение свободного падения, м/с²', touchesGolden: false, enumValues: null, enumDefault: null }];

/** Ключ → параметр (O(1)). */
export const TUNING_BY_KEY = Object.fromEntries(TUNING.map((p) => [p.key, p]));

/** Дефолты (мутируемая карта значений: панель/агент меняют поверх). */
export const TUNING_VALUES = Object.fromEntries(TUNING.map((p) => [p.key, p.default]));

/** Значение по ключу с фолбэком на дефолт. */
export function tuneValue(key) {
  const v = TUNING_VALUES[key];
  if (v !== undefined) return v;
  return TUNING_BY_KEY[key]?.default;
}

/** Применить переопределения (из снапшота/панели/localStorage), с клампом по границам. */
export function applyTuning(overrides) {
  if (!overrides) return;
  for (const [k, raw] of Object.entries(overrides)) {
    const p = TUNING_BY_KEY[k];
    if (!p) continue;
    const v = Number(raw);
    if (!Number.isFinite(v)) continue;
    TUNING_VALUES[k] = p.type === 'enum' ? Math.max(0, Math.min((p.enumValues?.length ?? 1) - 1, Math.round(v)))
      : p.type === 'int' ? Math.max(p.min, Math.min(p.max, Math.round(v)))
      : p.type === 'bool' ? (v ? 1 : 0)
      : Math.max(p.min, Math.min(p.max, v));
  }
}

/** Изменённые относительно дефолта параметры: [{ key, def, value, group, area, hint }]. */
export function tuningOverrides() {
  const out = [];
  for (const p of TUNING) {
    const v = TUNING_VALUES[p.key];
    if (v !== p.default) out.push({ key: p.key, def: p.default, value: v, group: p.group, area: p.area, hint: p.hint });
  }
  return out;
}

/** Маркдаун для кнопки «Скопировать для агента» (парсится однозначно). */
export function tuningClipboardText({ build = 'dev', comment = '' } = {}) {
  const ch = tuningOverrides();
  const lines = ['Агент, примени эти настройки DivOS:', `build: ${build}`];
  if (!ch.length) lines.push('(изменённых параметров нет)');
  for (const o of ch) lines.push(`- ${o.key}: ${o.def} -> ${o.value} (${o.group}, ${o.area})`);
  lines.push(`comment: ${comment || '(нет)'}`);
  return lines.join('\n');
}
