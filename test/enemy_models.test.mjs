// Тесты спецификаций моделей врагов (enemyModels.js).
// Проверяет: каждый шаблон из Config.CREATURES имеет спек,
// спеки валидны, getEnemySpec работает корректно.
import { CREATURES } from '../js/config.js';
import {
  ENEMY_SPECS, ENEMY_TEMPLATES, getEnemySpec, hasEnemySpec,
  validateAllSpecs, validateSpec,
} from '../js/enemyModels.js';
import { HERO_MODELS } from '../js/heroModel.js';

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

// 12. Декорация врагов подключена к отрисовке в JS-режиме (view3d),
//     а не только в Blazor-обёртке (bridge.js).
{
  const fs = await import('node:fs');
  const THREE = await import('../js/vendor/three.module.js');
  const { BoardView } = await import('../js/view3d.js');
  const viewSrc = fs.readFileSync(new URL('../js/view3d.js', import.meta.url), 'utf8');
  const ragSrc = fs.readFileSync(new URL('../js/ragdoll.js', import.meta.url), 'utf8');

  expect(viewSrc.includes("from './enemyAccessories.js'"),
    'view3d.js не импортирует enemyAccessories.js');
  expect(viewSrc.includes('this._decorateEnemy(a, group)'),
    'view3d._syncActors не вызывает _decorateEnemy при создании группы');
  expect(ragSrc.includes('_accessory'),
    'ragdoll не исключает аксессуары (_accessory) из физического bbox');

  // Реальный вызов декорации на прототипе BoardView (headless, без canvas).
  const mkMesh = (g) => new THREE.Mesh(g);
  function mkHumanoidGroup() {
    const group = new THREE.Group();
    const torso = new THREE.Group(); torso.position.y = 0.5;
    torso.add(mkMesh(new THREE.CapsuleGeometry(0.11, 0.28, 4, 8)));
    const head = new THREE.Group(); head.position.y = 0.42;
    head.add(mkMesh(new THREE.SphereGeometry(0.09, 12, 10)));
    torso.add(head);
    const shL = new THREE.Group(); shL.position.set(-0.15, 0.3, 0);
    shL.add(mkMesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 6)));
    const shR = new THREE.Group(); shR.position.set(0.15, 0.3, 0);
    shR.add(mkMesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 6)));
    torso.add(shL, shR);
    const hipL = new THREE.Group(); hipL.position.set(-0.07, 0.35, 0);
    hipL.add(mkMesh(new THREE.CylinderGeometry(0.025, 0.02, 0.35, 6)));
    const hipR = new THREE.Group(); hipR.position.set(0.07, 0.35, 0);
    hipR.add(mkMesh(new THREE.CylinderGeometry(0.025, 0.02, 0.35, 6)));
    group.add(hipL, hipR, torso);
    group.userData = { modelKind: 'humanoid', torso, head, arms: [shL, shR], legs: [hipL, hipR] };
    return group;
  }

  const goblin = mkHumanoidGroup();
  const countMeshes = (g) => { let n = 0; g.traverse((o) => { if (o.isMesh) n++; }); return n; };
  const meshesBefore = countMeshes(goblin);
  BoardView.prototype._decorateEnemy.call({}, { template: 'goblin' }, goblin);
  const meshesAfter = countMeshes(goblin);
  expect(meshesAfter > meshesBefore, 'у гоблина не появились аксессуары после декорации');
  expect(goblin.userData._decorated === true, 'флаг _decorated не установлен');

  const tagged = (() => { let n = 0; goblin.traverse((o) => { if (o.isMesh && o.userData._accessory) n++; }); return n; })();
  expect(tagged === meshesAfter - meshesBefore,
    'помечено _accessory: ' + tagged + ' из ' + (meshesAfter - meshesBefore) + ' новых мешей');

  // Идемпотентность: повторный вызов не дублирует аксессуары.
  BoardView.prototype._decorateEnemy.call({}, { template: 'goblin' }, goblin);
  expect(countMeshes(goblin) === meshesAfter, 'повторная декорация дублирует меши');

  // Игрок не декорируется.
  const hero = mkHumanoidGroup();
  hero.userData.isPlayer = true;
  const heroBefore = countMeshes(hero);
  BoardView.prototype._decorateEnemy.call({}, { template: 'goblin', isPlayer: true }, hero);
  expect(countMeshes(hero) === heroBefore, 'декорация затронула игрока');

  // Слизень получает глаза/ядро.
  const slime = new THREE.Group();
  const blob = mkMesh(new THREE.SphereGeometry(0.3, 10, 8));
  slime.add(blob);
  slime.userData = { modelKind: 'slime', blob };
  BoardView.prototype._decorateEnemy.call({}, { template: 'slime' }, slime);
  expect(slime.userData._decorated === true, 'слизень не декорирован');
  let slimeNew = 0;
  slime.traverse((o) => { if (o.isMesh && o !== blob) slimeNew++; });
  expect(slimeNew >= 3, 'у слизня не появились глаза и ядро (' + slimeNew + ' новых мешей)');
}

// 13. Skinned-модели врагов уровня героя (visual в спеках).
{
  const fs = await import('node:fs');
  const modelIds = new Set(HERO_MODELS.map((m) => m.id));
  const humanoids = ['goblin', 'brute', 'mage_foe']; // archer — процедурный

  for (const tpl of humanoids) {
    const spec = getEnemySpec(tpl);
    const v = spec.visual;
    expect(v && typeof v === 'object', tpl + ': нет visual (skinned-модель уровня героя)');
    if (!v) continue;
    expect(modelIds.has(v.modelId), tpl + ': visual.modelId «' + v.modelId + '» не из HERO_MODELS');
    expect(typeof v.scaleMul === 'number' && v.scaleMul >= 0.5 && v.scaleMul <= 1.5,
      tpl + ': scaleMul вне диапазона 0.5–1.5');
    expect(/^#[0-9a-fA-F]{6}$/.test(v.tint || ''), tpl + ': tint не hex-цвет');
    expect(!v.hide || (Array.isArray(v.hide) && v.hide.every((h) => typeof h === 'string')),
      tpl + ': hide должен быть массивом строк');
  }
  // Слизень и элементали остаются процедурными.
  expect(!getEnemySpec('slime').visual, 'slime: не должен иметь visual');
  expect(!getEnemySpec('fire_elemental').visual, 'fire_elemental: не должен иметь visual');

  expect(getEnemySpec('mage_foe').visual.modelId === 'wizard1',
    'mage_foe: должен использовать модель Волшебника (wizard1)');
  expect(getEnemySpec('goblin').visual.scaleMul < 1, 'goblin: мельче базовой модели (scaleMul < 1)');
  expect(getEnemySpec('brute').visual.scaleMul > 1, 'brute: крупнее базовой модели (scaleMul > 1)');
  expect(!getEnemySpec('archer').visual,
    'archer: процедурная модель (skinned-моделей под лучника нет)');
  const archerName = (await import('../js/config.js')).CREATURES.archer.name;
  expect(archerName === 'Стрелок', 'archer: имя «Стрелок», а не «Стрелка»');

  // Wiring: view3d подключает skinned-врагов тем же пайплайном, что героя.
  const fs2 = await import('node:fs');
  const viewSrc = fs2.readFileSync(new URL('../js/view3d.js', import.meta.url), 'utf8');
  const accSrc = fs2.readFileSync(new URL('../js/enemyAccessories.js', import.meta.url), 'utf8');
  expect(viewSrc.includes('this._enemyGltfs'), 'view3d: нет кэша _enemyGltfs');
  expect(viewSrc.includes('getEnemySpec(t)?.visual') || viewSrc.includes('getEnemySpec(a.template)?.visual'),
    'view3d: kind/_makeHeroGltfActor не читает visual из спека');
  expect(viewSrc.includes('vis?.scaleMul ?? 1'), 'view3d: scaleMul из спека не применяется');
  expect(viewSrc.includes('vis?.tint'), 'view3d: тинт из спека не применяется');
  expect(viewSrc.includes('vis?.hide?.includes(o.name)'), 'view3d: hide-список не применяется');
  expect(viewSrc.includes('isPlayer = !!a.isPlayer'),
    'view3d: isPlayer должен быть фактическим флагом актёра, не true');
  expect(viewSrc.includes('decorateHeroGltfEnemy(group, a.template)'),
    'view3d: skinned-враг не декорируется аксессуаром');
  expect(viewSrc.includes('loadHeroGltf(v.modelId)'),
    'view3d: нет предзагрузки skinned-моделей врагов');
  expect(accSrc.includes('export function decorateHeroGltfEnemy'),
    'enemyAccessories: не экспортирует decorateHeroGltfEnemy');
}

if (bad === 0) {
  console.log(`  OK  enemyModels: ${ok} проверок, все спеки валидны`);
  console.log('ТЕСТЫ МОДЕЛЕЙ ВРАГОВ ПРОЙДЕНЫ ✔');
  process.exit(0);
} else {
  console.error(`  FAIL: ${bad} ошибок из ${ok + bad} проверок`);
  process.exit(1);
}
