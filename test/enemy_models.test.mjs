// Тесты спецификаций моделей врагов (enemyModels.js).
// Проверяет: каждый шаблон из Config.CREATURES имеет спек,
// спеки валидны, getEnemySpec работает корректно.
import { CREATURES } from '../js/config.js';
import * as THREE from '../js/vendor/three.module.js';
import { BoardView } from '../js/view3d.js';
import { Ragdoll } from '../js/ragdoll.js';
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

// 12. Декорация врагов подключена к отрисовке в JS-режиме (view3d), а не только в bridge.js.
{
  const makeView = () => Object.assign(Object.create(BoardView.prototype), {
    board: new THREE.Group(), _actors: new Map(), _enemyGltfs: {}, _heroGltf: null, _heroModelId: 'oga-knight',
    _debris: null, mode: 'tactical', _hpBars: true, _floats: new Map(), fx: new THREE.Group(), _geos: { ring: new THREE.TorusGeometry(0.2, 0.03, 4, 8) },
    _ragdoll: { update() {}, syncActor() { return false; }, clearAll() {} }, poseGuardEnabled: false,
    world: { w: 6, h: 6, get: () => ({ tile: { solid: false, topM: 0.05 }, elevM: 0, id: 0 }) },
  });
  const actor = { id: 'g1', name: 'goblin', template: 'goblin', x: 2, y: 2, z: 0, facing: 0, isPlayer: false,
    hp: 10, maxHp: 10, color: '#7a7', heightM: 1.35, anim: { bob: 0, act: 0, hurt: 0 }, renderPos() { return { x: this.x, y: this.y, z: 0 }; } };
  // _syncActors вызывает _decorateEnemy при создании группы.
  const v = makeView(); let calls = 0; const orig = v._decorateEnemy;
  v._decorateEnemy = function (a, g) { calls++; return orig.call(this, a, g); };
  v._syncActors([actor], 0, [], 1 / 60);
  expect(calls === 1 && [...v._actors.values()][0]?.userData._decorated === true, '_syncActors не декорирует нового врага');
  // ragdoll не включает аксессуары (_accessory) в физический bbox.
  Ragdoll.init({ cellPos: (x, y, lift = 0) => new THREE.Vector3(x, lift, y), obstacleHeightAt: () => 1.4, tileM: 1 });
  const rg = new THREE.Group(), torso = new THREE.Group(); torso.position.y = 0.5; torso.add(new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.28, 4, 8)));
  const acc = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10)); acc.position.set(5, 0, 0); acc.userData._accessory = true; torso.add(acc); rg.add(torso); rg.userData = { modelKind: 'humanoid', torso };
  const ra = { heightM: 1.7, anim: { ragdoll: { dir: { x: 1, y: 0 }, remaining: 1, from: { x: 0, y: 0 }, to: { x: 1, y: 0 } } } };
  Ragdoll.syncActor(ra, rg, new THREE.Vector3(0, 0, 0));
  const half = Ragdoll.debugWorld.bodies.find((b) => b.mass > 0 && b.shapes.length)?.shapes[0]?.halfExtents;
  expect(half && half.x < 0.2 && half.y < 0.4, `ragdoll включил аксессуар в bbox: half=${half ? [...half.toArray()].join(',') : '—'}`);
  Ragdoll.clearAll();

  // Реальный вызов декорации на прототипе BoardView (headless, без canvas).
  const mkMesh = (g) => new THREE.Mesh(g);
  const mkHumanoidGroup = () => {
    const group = new THREE.Group(), torso = new THREE.Group(); torso.position.y = 0.5; torso.add(mkMesh(new THREE.CapsuleGeometry(0.11, 0.28, 4, 8)));
    const head = new THREE.Group(); head.position.y = 0.42; head.add(mkMesh(new THREE.SphereGeometry(0.09, 12, 10))); torso.add(head);
    const shL = new THREE.Group(); shL.position.set(-0.15, 0.3, 0); shL.add(mkMesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 6)));
    const shR = new THREE.Group(); shR.position.set(0.15, 0.3, 0); shR.add(mkMesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 6))); torso.add(shL, shR);
    const hipL = new THREE.Group(); hipL.position.set(-0.07, 0.35, 0); hipL.add(mkMesh(new THREE.CylinderGeometry(0.025, 0.02, 0.35, 6)));
    const hipR = new THREE.Group(); hipR.position.set(0.07, 0.35, 0); hipR.add(mkMesh(new THREE.CylinderGeometry(0.025, 0.02, 0.35, 6)));
    group.add(hipL, hipR, torso); group.userData = { modelKind: 'humanoid', torso, head, arms: [shL, shR], legs: [hipL, hipR] }; return group;
  };
  const goblin = mkHumanoidGroup(), countMeshes = (g) => { let n = 0; g.traverse((o) => { if (o.isMesh) n++; }); return n; };
  const before = countMeshes(goblin);
  BoardView.prototype._decorateEnemy.call({}, { template: 'goblin' }, goblin);
  const after = countMeshes(goblin);
  expect(after > before && goblin.userData._decorated === true, 'у гоблина не появились аксессуары / нет флага _decorated');
  let tagged = 0; goblin.traverse((o) => { if (o.isMesh && o.userData._accessory) tagged++; });
  expect(tagged === after - before, 'помечено _accessory: ' + tagged + ' из ' + (after - before) + ' новых мешей');
  BoardView.prototype._decorateEnemy.call({}, { template: 'goblin' }, goblin);
  expect(countMeshes(goblin) === after, 'повторная декорация дублирует меши');
  const hero = mkHumanoidGroup(); hero.userData.isPlayer = true; const heroBefore = countMeshes(hero);
  BoardView.prototype._decorateEnemy.call({}, { template: 'goblin', isPlayer: true }, hero);
  expect(countMeshes(hero) === heroBefore, 'декорация затронула игрока');
  const slime = new THREE.Group(), blob = mkMesh(new THREE.SphereGeometry(0.3, 10, 8)); slime.add(blob); slime.userData = { modelKind: 'slime', blob };
  BoardView.prototype._decorateEnemy.call({}, { template: 'slime' }, slime);
  let slimeNew = 0; slime.traverse((o) => { if (o.isMesh && o !== blob) slimeNew++; });
  expect(slime.userData._decorated === true && slimeNew >= 3, 'у слизня не появились глаза и ядро (' + slimeNew + ' новых мешей)');
}

// 13. Skinned-модели врагов уровня героя (visual в спеках).
{
  const modelIds = new Set(HERO_MODELS.map((m) => m.id));
  for (const tpl of ['goblin', 'brute', 'mage_foe']) { // archer — процедурный
    const v = getEnemySpec(tpl).visual;
    expect(v && typeof v === 'object', tpl + ': нет visual (skinned-модель уровня героя)');
    if (!v) continue;
    expect(modelIds.has(v.modelId), tpl + ': visual.modelId «' + v.modelId + '» не из HERO_MODELS');
    expect(typeof v.scaleMul === 'number' && v.scaleMul >= 0.5 && v.scaleMul <= 1.5, tpl + ': scaleMul вне диапазона 0.5–1.5');
    expect(/^#[0-9a-fA-F]{6}$/.test(v.tint || ''), tpl + ': tint не hex-цвет');
    expect(!v.hide || (Array.isArray(v.hide) && v.hide.every((h) => typeof h === 'string')), tpl + ': hide должен быть массивом строк');
  }
  expect(!getEnemySpec('slime').visual, 'slime: не должен иметь visual');
  expect(!getEnemySpec('fire_elemental').visual, 'fire_elemental: не должен иметь visual');
  expect(getEnemySpec('mage_foe').visual.modelId === 'wizard1', 'mage_foe: должен использовать модель Волшебника (wizard1)');
  expect(getEnemySpec('goblin').visual.scaleMul < 1, 'goblin: мельче базовой модели (scaleMul < 1)');
  expect(getEnemySpec('brute').visual.scaleMul > 1, 'brute: крупнее базовой модели (scaleMul > 1)');
  expect(!getEnemySpec('archer').visual, 'archer: процедурная модель (skinned-моделей под лучника нет)');
  expect(CREATURES.archer.name === 'Стрелок', 'archer: имя «Стрелок», а не «Стрелка»');

  // Wiring: view3d подключает skinned-врагов тем же пайплайном, что героя.
  const tplFor = (id) => {
    const scene = new THREE.Group(), lam = () => new THREE.MeshLambertMaterial({ color: 0xffffff });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), lam()); body.name = 'Body'; scene.add(body);
    const sword = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1, 0.1), lam()); sword.name = '1H_Sword'; scene.add(sword);
    const hand = new THREE.Group(); hand.name = 'hand_r'; scene.add(hand);
    return { scene, animations: [], config: HERO_MODELS.find((m) => m.id === id), _refs: { body, sword } };
  };
  const v = Object.assign(Object.create(BoardView.prototype), {
    _enemyGltfs: {}, _heroGltf: null, _heroModelId: 'oga-knight', _hpBars: true, _geos: { ring: new THREE.TorusGeometry(0.2, 0.03, 4, 8) },
  });
  expect(v._actorModelKind({ template: 'goblin', isPlayer: false, heightM: 1.35 }) === 'humanoid', 'без кэша _enemyGltfs гоблин — процедурный');
  v._enemyGltfs['kaykit'] = tplFor('kaykit');
  expect(v._actorModelKind({ template: 'brute', isPlayer: false }) === 'heroGltf', 'кэш _enemyGltfs не переключает kind на heroGltf');
  const bruteA = { id: 'b1', template: 'brute', isPlayer: false, heightM: 1.95, facing: 0, x: 2, y: 3, z: 0, color: '#aaa', hp: 20, maxHp: 30,
    anim: { bob: 0, act: 0, hurt: 0 }, renderPos() { return { x: this.x, y: this.y, z: 0 }; } };
  const g = v._makeHeroGltfActor(bruteA), tpl = v._enemyGltfs['kaykit'], cfg = tpl.config;
  expect(g.userData.modelKind === 'heroGltf' && g.userData.isPlayer === false, 'isPlayer должен быть фактическим флагом актёра, не true');
  expect(Math.abs(g.userData.model.scale.x - (1.95 / cfg.heightM) * cfg.scale * 1.22) < 1e-9, 'scaleMul из спека не применяется');
  expect(tpl._refs.body.material.color.getHex() === 0xffffff && g.userData.model.children.some((o) => o.isMesh && o.material.color.getHex() === 0xa03a2a), 'тинт из спека не применяется / портит шаблон');
  let hideVis = true; g.userData.model.traverse((o) => { if (o.name === '1H_Sword') hideVis = o.visible; });
  expect(tpl._refs.sword.visible === true && hideVis === false, 'hide-список не применяется');
  expect(g.userData.handR?.name === 'hand_r', 'нода-рука не найдена для аксессуара');
  v._decorateEnemy(bruteA, g);
  expect(g.userData._decorated === true && g.userData.handR.children.length === 1, 'skinned-враг не декорируется аксессуаром');

  const urls = [], origFetch = globalThis.fetch, ow = console.warn, oi = console.info, origLoad = THREE.FileLoader.prototype.load;
  globalThis.fetch = async (u) => { urls.push(String(u)); throw new Error('offline'); };
  THREE.FileLoader.prototype.load = function (u, onLoad, onProgress, onError) { urls.push(String(u)); onError?.(new Error('offline')); };
  console.warn = () => {}; console.info = () => {};
  try {
    new BoardView({ clientWidth: 800, clientHeight: 600, addEventListener() {}, style: {} });
    await new Promise((r) => setTimeout(r, 10));
  } finally { globalThis.fetch = origFetch; THREE.FileLoader.prototype.load = origLoad; console.warn = ow; console.info = oi; }
  const need = new Set(Object.values(ENEMY_SPECS).map((s) => s.visual?.modelId).filter(Boolean));
  expect(need.size >= 2 && [...need].every((id) => urls.some((u) => u.startsWith(HERO_MODELS.find((m) => m.id === id)?.path))), `нет предзагрузки: ${urls.join(', ')}`);
}
if (bad === 0) {
  console.log(`  OK  enemyModels: ${ok} проверок, все спеки валидны`);
  console.log('ТЕСТЫ МОДЕЛЕЙ ВРАГОВ ПРОЙДЕНЫ ✔');
  process.exit(0);
} else {
  console.error(`  FAIL: ${bad} ошибок из ${ok + bad} проверок`);
  process.exit(1);
}
