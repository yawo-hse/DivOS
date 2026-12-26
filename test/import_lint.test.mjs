// =============================================================
// Фаза B «Единый рантайм-источник» (docs/entity-cards.md, PR-C): import-lint.
// config.js — headless-фикстура + ЯВНЫЙ фолбэк носителей; рантайм живого
// режима читает пер-типное поведение из меты снапшота (bridge.meta → mirror).
//
// Закрытый allowlist: файл → ТОЧНОЕ множество имён импорта config.js.
// Новый файл с импортом config.js, новое имя в существующем импорте или
// удаление легитимного имени = красный CI. Изменение allowlist — осознанное
// решение в этом файле (с комментарием-категорией).
// =============================================================
import { readFileSync } from 'fs';

// Сканируем ИСХОДНИКИ: js/*.js + рукописный мост bridge.js. Каталог
// csharp/DivOS.Web/wwwroot/js/ содержит производные КОПИИ js/* (создаёт
// dotnet build) — их импорты идентичны исходникам, повторный скан дал бы
// ложные «модуль без права» в CI.
const RUNTIME_DIRS = ['js/'];
const EXTRA_FILES = ['csharp/DivOS.Web/wwwroot/js/bridge.js'];
const LINTED = /\.(m?js)$/;

// Закрытый allowlist. Категории:
//   «ЯДРО» — JS-ядро (фикстура/стендэлон-правила): конфиг = правила до PR-D
//     (COMBOS/SPELLS/STATUSES перенесёт MetaDto → parity).
//   «ФОЛБЭК» — рендер-носитель с мета-first-веткой; config — помеченный
//     fallback (headless/кадры до меты; parity ≡ мета).
//   «ОСТАТОК» — осознанный остаток с комментарием в носителе.
const ALLOW = {
  'js/actors.js': ['STATUSES', 'CLASSES', 'CREATURES', 'SPELLS', 'LEARN_AT_LEVEL', 'ELEMENTS'], // ЯДРО
  'js/combat.js': ['SPELLS', 'STATUSES', 'ELEMENTS'], // ЯДРО
  'js/dm.js': ['CREATURES', 'ELEMENTS', 'SPELLS', 'WEATHER'], // ЯДРО
  'js/physics.js': ['COMBOS', 'getCombo', 'ELEMENTS', 'STATUSES', 'SLAM'], // ЯДРО (COMBOS/STATUSES fixture-backed: parity ≡ мета, PR-D)
  'js/world.js': ['MAP_W', 'MAP_H', 'TILES', 'WEATHER', 'WIND_DIRS'], // ЯДРО + standalone-пути (load/погода/разрушение); live-носители: id-константы (C2)
  'js/propFootprint.js': ['TILES'], // ФОЛБЭК: card-first ветки, if-ы — для тайлов без карточки
  'js/debris.js': ['TILES'], // ФОЛБЭК: staticHalf* — данные, id-ветки — для тайлов без карточки
  'js/ui.js': ['ELEMENTS', 'WEATHER'], // ФОЛБЭК: elementSpec (мета) первична
  'js/view3d.js': ['ELEMENTS', 'TILES'], // ФОЛБЭК: _elementSpec (мета) первична; TILES — палитра/идентичности
  'js/view3dProps.js': ['TILES'], // ФОЛБЭК: _makeObjectMesh переехал из view3d.js (экстракция монолита) — тот же доступ к TILES (идентичности тайлов-объектов), не новый
};

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}

/** Разбирает named-импорты config.js из исходника (мультистрочные import {}). */
function configImports(src) {
  const names = [];
  const re = /import\s*\{([^}]+)\}\s*from\s*['"][^'"]*config\.js['"]/g;
  let m;
  while ((m = re.exec(src))) {
    for (const raw of m[1].split(',')) {
      const name = raw.trim().split(/\s+as\s+/)[0].trim();
      if (name) names.push(name);
    }
  }
  return names.sort();
}

console.log('1) найденные импорты config.js = allowlist (двусторонне)');
{
  const found = new Map();
  for (const dir of RUNTIME_DIRS) {
    for (const f of (await import('fs')).readdirSync(dir).filter((n) => LINTED.test(n))) {
      const path = `${dir}${f}`;
      let src = '';
      try { src = readFileSync(path, 'utf8'); } catch { continue; }
      const names = configImports(src);
      if (names.length) found.set(path, names);
    }
  }
  for (const path of EXTRA_FILES) {
    let src = '';
    try { src = readFileSync(path, 'utf8'); } catch { continue; }
    const names = configImports(src);
    if (names.length) found.set(path, names);
  }
  for (const [path, names] of found) {
    const allowed = ALLOW[path];
    if (!allowed) {
      check(`${path}: модуль без права импорта config.js`, false,
        'добавь в allowlist import_lint.test.mjs с категорией и комментарием — или читай мету');
      continue;
    }
    const a = [...allowed].sort();
    const same = a.length === names.length && a.every((n, i) => n === names[i]);
    check(`${path}: [${names.join(', ')}]`, same,
      same ? '' : `allowlist = [${a.join(', ')}]`);
  }
  for (const path of Object.keys(ALLOW)) {
    if (!found.has(path)) check(`${path}: имя удалено из allowlist`, false,
      'модуль больше не импортирует config.js — убери строку из allowlist (это хорошо!)');
  }
}

console.log('2) шапка-пометка config.js (демот-маркер)');
{
  const head = readFileSync('js/config.js', 'utf8').slice(0, 1200);
  check('config.js помечен как headless-фикстура + фолбэк', head.includes('ФАЗА B') && head.includes('import_lint'));
}

if (failed === 0) {
  console.log('\nIMPORT-LINT ПРОЙДЕН ✔ (config.js = фикстура + явный фолбэк)');
  process.exit(0);
} else {
  console.error(`\nОШИБКА: ${failed} проверок не прошли`);
  process.exit(1);
}
