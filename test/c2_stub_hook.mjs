// C2 (фаза B, docs/entity-cards.md): load-hook — config.js заменяется на
// ЗАПИСЫВАЮЩИЕ ЗАГЛУШКИ. Любое чтение заглушки (свойство/вызов/приведение
// типа) попадает в globalThis.__c2touches. C2-тест: живой граф с МЕТОЙ
// (golden-meta.json) не должен коснуться ни одной заглушки — доказательство,
// что рантайму достаточно меты (config.js = headless-фикстура + фолбэк).
const EXPORTS = [
  'MAP_W', 'MAP_H', 'TILES', 'WEATHER', 'WIND_DIRS', 'ELEMENTS',
  'SPELLS', 'STATUSES', 'COMBOS', 'getCombo', 'comboKey', 'SLAM',
  'CREATURES', 'CLASSES', 'LEARN_AT_LEVEL',
];

export async function load(url, context, nextLoad) {
  if (url.endsWith('/js/config.js')) {
    const src = EXPORTS.map((n) => `export const ${n} = globalThis.__c2rec('${n}');`).join('\n');
    return { format: 'module', shortCircuit: true, source: src };
  }
  return nextLoad(url, context);
}
