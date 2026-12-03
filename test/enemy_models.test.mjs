// Тесты спецификаций моделей врагов (enemyModels.js).
// Проверяет: каждый шаблон из Config.CREATURES имеет спек,
// спеки валидны, getEnemySpec работает корректно.
import { CREATURES } from '../js/config.js';
import {
  ENEMY_SPECS, ENEMY_TEMPLATES, getEnemySpec, hasEnemySpec,
  validateAllSpecs, validateSpec,
} from '../js/enemyModels.js';

let ok = 0, bad = 0;
function expect(cond, msg) {
  if (cond) { ok++; }
  else { bad++; console.error(`  FAIL: ${msg}`); }
}

// 1. Каждый шаблон врага из Config.CREATURES имеет спек модели.
for (const tpl of Object.keys(CREATURES)) {
  expect(hasEnemySpec(tpl), `нет спека для «${tpl}»`);
  const spec = getEnemySpec(tpl);
  expect(spec !== null, `getEnemySpec(«${tpl}») вернул null`);
}

// 2. validateAllSpecs не находит ошибок.
const errors = validateAllSpecs();
expect(errors.length === 0, `validateAllSpecs нашёл ошибки:\n  ${errors.join('\n  ')}`);

// 3. Каждый спек имеет валидный bodyType.
for (const name of ENEMY_TEMPLATES) {
  const spec = ENEMY_SPECS[name];
  const errs = validateSpec(name, spec);
  expect(errs.length === 0, `спек «${name}» невалиден: ${errs.join('; ')}`);
}

// 4. getEnemySpec для неизвестного шаблона возвращает null.
expect(getEnemySpec('nonexistent') === null, 'getEnemySpec для неизвестного шаблона не null');

// 5. Человекоподобные враги имеют оружие (кроме slime/elemental).
const humanoids = ['goblin', 'archer', 'brute', 'mage_foe'];
for (const tpl of humanoids) {
  const spec = getEnemySpec(tpl);
  expect(spec.bodyType === 'humanoid', `«${tpl}» не humanoid`);
  expect(spec.weapon !== null && spec.weapon.type !== undefined, `«${tpl}» без оружия`);
}

// 6. Goblin имеет дубинку (club).
expect(getEnemySpec('goblin').weapon.type === 'club', 'гоблин должен иметь дубинку');

// 7. Mage_foe (чернокнижник) имеет посох (staff) с орбом.
const mageSpec = getEnemySpec('mage_foe');
expect(mageSpec.weapon.type === 'staff', 'чернокнижник должен иметь посох');
expect(mageSpec.weapon.orbColor !== undefined, 'посох чернокнижника должен иметь orbColor');

// 8. Brute (варвар) имеет двуручный топор (greataxe).
expect(getEnemySpec('brute').weapon.type === 'greataxe', 'варвар должен иметь топор');

// 9. Slime имеет глаза и ядро.
const slimeSpec = getEnemySpec('slime');
expect(slimeSpec.bodyType === 'slime', 'слизень должен быть slime');
expect(slimeSpec.features.includes('eyes'), 'слизень должен иметь глаза');
expect(slimeSpec.features.includes('nucleus'), 'слизень должен иметь ядро');

// 10. Элементали имеют разные элементы.
expect(getEnemySpec('fire_elemental').element === 'fire', 'огненный элементаль — fire');
expect(getEnemySpec('water_elemental').element === 'water', 'водяной элементаль — water');
expect(getEnemySpec('poison_elemental').element === 'poison', 'ядовитый элементаль — poison');

// 11. ENEMY_TEMPLATES совпадает с ключами CREATURES.
const creaturesKeys = Object.keys(CREATURES).sort();
const templatesList = [...ENEMY_TEMPLATES].sort();
expect(
  JSON.stringify(creaturesKeys) === JSON.stringify(templatesList),
  `ENEMY_TEMPLATES не совпадает с CREATURES: ${JSON.stringify(creaturesKeys)} vs ${JSON.stringify(templatesList)}`,
);

if (bad === 0) {
  console.log(`  OK  enemyModels: ${ok} проверок, все спеки валидны`);
  console.log('ТЕСТЫ МОДЕЛЕЙ ВРАГОВ ПРОЙДЕНЫ ✔');
  process.exit(0);
} else {
  console.error(`  FAIL: ${bad} ошибок из ${ok + bad} проверок`);
  process.exit(1);
}
