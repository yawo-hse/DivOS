// Тесты по ключевым механикам DivOS: комбо, статусы, урон, конфигурация, DM-протокол
import { World } from '../js/world.js';
import { Combat } from '../js/combat.js';
import { DM } from '../js/dm.js';
import { createHero, createCreature } from '../js/actors.js';
import {
  COMBOS, getCombo, SPELLS, STATUSES, ELEMENTS, TILES, CLASSES, STARTER_MAP,
} from '../js/config.js';
import {
  resolveCombo, applySpellToTile, resolveSlam, applyStatus, computeDamage, tickStatuses, makeField,
} from '../js/physics.js';
import { ensurePropId } from '../js/props.js';
import { faceCells } from '../js/hoverPick.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

const noop = new Proxy({}, { get: () => () => {} });
const ui = {
  toast: () => {}, addDMMessage: () => {}, setDMStatus: () => {},
  flashActor: () => {}, floatDamage: () => {}, flashCombo: () => {},
  flashStatus: () => {}, castEffect: () => {}, onActorDeath: () => {},
  setTargeting: () => {}, refresh: () => {}, renderLog: () => {},
  renderHero: () => {}, renderSpells: () => {}, highlightMove: () => {},
  endPlayerTurn: () => {}, ...noop,
};
function makeWorld(actors = []) {
  const w = new World(STARTER_MAP);
  for (const a of actors) { w.addActor(a); a.world = w; }
  return w;
}
function makeHero() { return createHero('mage', 10, 12); }

// ---- 1) Комбо: все 11 определены, ключи в порядке (elA < elB) ----
console.log('1) Комбинации');
check('всего комбо = 11', Object.keys(COMBOS).length === 11);
for (const k of Object.keys(COMBOS)) {
  const [a, b] = k.split('+');
  check(`ключ ${k} в порядке (${a} < ${b})`, a < b);
}
for (const k of Object.keys(COMBOS)) {
  check(`комбо ${k} имеет name`, typeof COMBOS[k].name === 'string');
  check(`комбо ${k} имеет dmg`, COMBOS[k].dmg && typeof COMBOS[k].dmg.mul === 'number');
}
check('getCombo fire+water → Пар', getCombo('fire', 'water').name === 'Пар');
check('getCombo вода+огонь → Пар (обратный порядок)', getCombo('water', 'fire').name === 'Пар');
check('getCombo огонь+нефть → Взрыв', getCombo('fire', 'oil').name === 'Взрыв');
check('getCombo нет комбо — null', getCombo('fire', 'fire') === null);

// ---- 2) Комбо: createField переносит флаги, slow/dot накладываются ----
console.log('2) Комбо — поля и флаги');
{
  const w = makeWorld([makeHero()]);
  const c = new Combat(w, ui);
  const h = w.actors.find((a) => a.isPlayer);
  const ctx = { world: w, combat: c, origin: { x: h.x, y: h.y }, log: () => {} };
  const t = w.get(5, 5);

  // Пар: поле water + obscure + fireBoost
  const e1 = createCreature('goblin', 5, 5); w.addActor(e1);
  resolveCombo(ctx, t, 'water', 'fire', 2);
  check('Пар → поле water', t.field.el === 'water');
  check('Пар → obscure на поле', t.field.obscure === true);
  check('Пар → fireBoost на поле', t.field.fireBoost === true);

  // Грязь: поле earth + slow
  const t2 = w.get(9, 9);
  const e2 = createCreature('goblin', 9, 9); w.addActor(e2);
  resolveCombo(ctx, t2, 'water', 'earth', 1);
  check('Грязь → поле earth', t2.field.el === 'earth');
  check('Грязь → slow на актёре', e2.statuses.has('slow'));
  check('Грязь → slow на поле', t2.field.slow === true);

  // Лава: dot burn
  const t3 = w.get(13, 9);
  const e3 = createCreature('goblin', 13, 9); w.addActor(e3);
  resolveCombo(ctx, t3, 'fire', 'earth', 1);
  check('Лава → поле fire', t3.field.el === 'fire');
  check('Лава → burn на актёре', e3.statuses.has('burn'));

  // Токсичное облако: dot poison
  const t4 = w.get(5, 11);
  const e4 = createCreature('goblin', 5, 11); w.addActor(e4);
  resolveCombo(ctx, t4, 'poison', 'fire', 1);
  check('Токсичное облако → поле poison', t4.field.el === 'poison');
  check('Токсичное облако → poison на актёре', e4.statuses.has('poison'));

  // Молния (electricity+water): цепь бьёт только врагов кастера, своих не задевает.
  // Союзник стоит ближе к точке комбо, чем враг — при старом поведении цепь попала бы в него.
  const t5 = w.get(7, 5);
  const ally = createCreature('water_elemental', 6, 5, { team: 'player', isAlly: true });
  ally.world = w; w.addActor(ally);
  const foe = createCreature('goblin', 9, 6);
  foe.world = w; w.addActor(foe);
  const allyHp = ally.hp;
  const resChain = resolveCombo(ctx, t5, 'water', 'electricity', 2);
  check('цепная молния не бьёт союзника кастера',
    resChain.hits.every((hit) => hit.actor !== ally) && ally.hp === allyHp);
  check('цепная молния бьёт врага',
    resChain.hits.some((hit) => hit.actor === foe) && foe.hp < foe.maxHp);
}

// ---- 3) Damage-расчёт: броня и уязвимость ----
console.log('3) Damage-расчёт');
{
  const noArmor = { maxHp: 100, armor: 0, vulnerability: {}, resistance: {} };
  const highArmor = { maxHp: 100, armor: 10, vulnerability: {}, resistance: {} };
  check('физический урон без брони', computeDamage(10, 'physical', noArmor, 1) === 10);
  check('физический урон с бронёй снижается', computeDamage(10, 'physical', highArmor, 1) < 10);
  check('огненный урон менее бронёй', computeDamage(10, 'fire', highArmor, 1) === Math.max(1, Math.round(10 - 10 * 0.25)));
  const vuln = { maxHp: 100, armor: 0, vulnerability: { fire: 0.5 }, resistance: {} };
  check('уязвимость к огню — бонус', computeDamage(10, 'fire', vuln, 1) > 10);
  const resist = { maxHp: 100, armor: 0, vulnerability: {}, resistance: { fire: 0.5 } };
  check('резистентность к огню — штраф', computeDamage(10, 'fire', resist, 1) < 10);
  check('мультипликативный mul', computeDamage(10, 'fire', noArmor, 2) === 20);
}

// ---- 4) Статусы: наложение, тикеты, сброс ----
console.log('4) Статусы');
{
  const a = createHero('warrior', 10, 12);
  applyStatus(a, 'burn', 1, 3);
  check('burn наложен', a.statuses.has('burn'));
  const before = a.hp;
  const ticks = tickStatuses(a, 1);
  check('burn наносит урон при тике', ticks.length > 0 && a.hp < before);
  check('burn удаляется в endTurn', (() => { a.statuses.get('burn').turns = 0; a.endTurn(); return !a.statuses.has('burn'); })());
}

// ---- 5) Конфигурация: заклинания, классы, карты ----
console.log('5) Конфигурация');
{
  check('SPELLS не пусто', Object.keys(SPELLS).length > 0);
  for (const [id, s] of Object.entries(SPELLS)) {
    check(`заклинание ${id}: element (строка или null)`, s.element === null || typeof s.element === 'string');
    check(`заклинание ${id}: power`, typeof s.power === 'number');
    check(`заклинание ${id}: range`, typeof s.range === 'number');
  }
  check('CLASSES не пусто', Object.keys(CLASSES).length > 0);
  for (const [id, cls] of Object.entries(CLASSES)) {
    check(`класс ${id}: name`, typeof cls.name === 'string');
  }
  check('STARTER_MAP — 14 строк', STARTER_MAP.length === 14);
  check('STARTER_MAP — строки ширины 20', STARTER_MAP.every((r) => r.length === 20));
  check('TILES.BARREL.explodes', TILES.BARREL.explodes === true);
  check('TILES.BRIDGE.solid = false (проходим)', TILES.BRIDGE.solid === false);
  check('STATUSES.burn.tick', STATUSES.burn.tick === true);
  check('ELEMENTS не пусто', Object.keys(ELEMENTS).length >= 9);
}

// ---- 6) applySpellToTile: прямой урон и создание поля ----
console.log('6) applySpellToTile');
{
  const w = makeWorld([makeHero()]);
  const c = new Combat(w, ui);
  const h = w.actors.find((a) => a.isPlayer);
  const ctx = { world: w, combat: c, origin: { x: h.x, y: h.y }, log: () => {} };
  const t = w.get(5, 5);
  const e = createCreature('goblin', 5, 5); w.addActor(e);
  const r = applySpellToTile(ctx, SPELLS.fireball, t, null, 2.2);
  check('прямой урон по клетке', r.damage.length > 0 && r.damage[0].dmg > 0);
  // leaveField
  const t2 = w.get(9, 9);
  const r2 = applySpellToTile(ctx, SPELLS.createWater, t2, null, 1);
  check('createWater создаёт поле water', t2.field?.el === 'water');
  check('результат field new', r2.field?.new === true);
  // телекинез: толчок от кастера, не (0,0) на цели
  h.x = 4; h.y = 5;
  const foe = createCreature('goblin', 6, 5); foe.world = w; w.addActor(foe);
  const tk = applySpellToTile(
    { ...ctx, origin: { x: h.x, y: h.y }, originFacing: 2 },
    SPELLS.telekinesis, w.get(6, 5), null, 0,
  );
  check('телекинез сдвигает врага', foe.x === 8 && foe.y === 5);
  check('телекинез pushed', tk.pushed.length === 1);
  const crateCell = w.get(10, 5);
  crateCell.id = TILES.CRATE.id;
  crateCell.tile = TILES.CRATE;
  crateCell.hp = TILES.CRATE.hp;
  ensurePropId(w, crateCell);
  const tk2 = applySpellToTile(
    { ...ctx, origin: { x: 9, y: 5 }, originFacing: 2 },
    SPELLS.telekinesis, crateCell, null, 0,
  );
  check('телекинез сдвигает ящик', w.get(10, 5).tile === TILES.FLOOR && w.get(12, 5).tile === TILES.CRATE);
  check('телекинез pushedTile', !!tk2.pushedTile);
  check('телекинез pushedTile oid', tk2.pushedTile?.oid != null);
  check('телекинез pushedTile path', (tk2.pushedTile?.path?.length ?? 0) >= 2);
}

// ---- 6b) Слэм: удар об препятствие при отбрасывании ----
console.log('6b) Слэм при отбрасывании');
{
  const w = makeWorld([makeHero()]);
  const c = new Combat(w, ui);
  const h = w.actors.find((a) => a.isPlayer);
  const ctx = { world: w, combat: c, origin: { x: h.x, y: h.y }, log: () => {} };
  const setWall = (x, y) => {
    const t = w.get(x, y);
    t.tile = TILES.STONE; t.id = TILES.STONE.id; t.destroyed = false; t.hp = 0;
  };

  // knockback возвращает результат-объект, а не boolean
  const a1 = createCreature('goblin', 2, 1); a1.world = w; w.addActor(a1);
  const open = a1.knockback(1, 0, 2);
  check('knockback: результат — объект', typeof open === 'object' && open !== null);
  check('knockback в пустоту: moved + нет препятствия',
    open.moved === true && open.blockedBy === null && open.steps === 2 && open.requested === 2);
  check('knockback: dir в результате', open.dir && open.dir.x === 1 && open.dir.y === 0);

  // стена справа — упёрся сразу
  setWall(7, 7);
  const a2 = createCreature('goblin', 6, 7); a2.world = w; w.addActor(a2);
  const intoWall = a2.knockback(1, 0, 2);
  // Уровень 2 (микро-сетка): полёт микрошагами — в стену не входит, но
  // прижимается к границе своей клетки (⅓ м из центра).
  check('knockback в стену: прижат к границе, не вошёл в стену',
    intoWall.moved === true && Math.abs(intoWall.steps - 2 / 3) < 1e-9 && intoWall.stepsMicro === 2);
  check('knockback в стену: якорная клетка не сменилась', a2.x === 6 && a2.y === 7);
  check('knockback в стену: blockedBy=wall', intoWall.blockedBy === 'wall');
  check('knockback в стену: requested=2', intoWall.requested === 2);

  // хрупкий предмет
  const crateCell = w.get(10, 7);
  crateCell.id = TILES.CRATE.id; crateCell.tile = TILES.CRATE; crateCell.hp = TILES.CRATE.hp;
  ensurePropId(w, crateCell);
  const a3 = createCreature('goblin', 9, 7); a3.world = w; w.addActor(a3);
  const intoCrate = a3.knockback(1, 0, 2);
  check('knockback в ящик: blockedBy=fragile', intoCrate.blockedBy === 'fragile' && intoCrate.obstacle?.tile === TILES.CRATE);

  // другой актёр
  const a4 = createCreature('goblin', 12, 7); a4.world = w; w.addActor(a4);
  const a5 = createCreature('goblin', 13, 7); a5.world = w; w.addActor(a5);
  const intoActor = a4.knockback(1, 0, 2);
  check('knockback в актёра: blockedBy=actor', intoActor.blockedBy === 'actor' && intoActor.obstacle?.actor === a5);

  // resolveSlam: удар о стену — урон + анимация + стан (pushForce 2)
  const a6 = createCreature('goblin', 6, 9); a6.world = w; w.addActor(a6);
  setWall(7, 9);
  const kbWall = a6.knockback(1, 0, 2);
  const hpBefore = a6.hp;
  const slamHits = resolveSlam(ctx, a6, kbWall);
  check('слэм о стену: урон нанесён', a6.hp < hpBefore && slamHits.length >= 1);
  check('слэм о стену: анимация slam', a6.anim.slam === 1);
  check('слэм о стену (pushForce 2): стан на ход', a6.statuses.has('stun'));
  // без препятствия — слэма нет
  const aNo = createCreature('goblin', 5, 11); aNo.world = w; w.addActor(aNo);
  const kbNo = aNo.knockback(1, 0, 2);
  const hpNo = aNo.hp;
  const hitsNo = resolveSlam(ctx, aNo, kbNo);
  check('слэм без препятствия: нет урона', hitsNo.length === 0 && aNo.hp === hpNo);

  // resolveSlam: удар о ящик повреждает сам ящик, актёр тоже страдает
  const a7 = createCreature('goblin', 9, 9); a7.world = w; w.addActor(a7);
  const crate2 = w.get(10, 9);
  crate2.id = TILES.CRATE.id; crate2.tile = TILES.CRATE; crate2.hp = TILES.CRATE.hp;
  ensurePropId(w, crate2);
  const kbCrate = a7.knockback(1, 0, 2);
  const crateHpBefore = crate2.hp;
  const hits2 = resolveSlam(ctx, a7, kbCrate);
  check('слэм о ящик: ящик повреждён', crate2.hp < crateHpBefore);
  check('слэм о ящик: актёр страдает', a7.hp < a7.maxHp && hits2.length >= 1);

  // resolveSlam: удар о другого актёра бьёт обоих
  const a8 = createCreature('goblin', 12, 9); a8.world = w; w.addActor(a8);
  const a9 = createCreature('goblin', 13, 9); a9.world = w; w.addActor(a9);
  const kbAct = a8.knockback(1, 0, 2);
  const h8 = a8.hp, h9 = a9.hp;
  resolveSlam(ctx, a8, kbAct);
  check('слэм о актёра: страдает тот, кого толкнули', a8.hp < h8);
  check('слэм о актёра: страдает преграда', a9.hp < h9);

  // Интеграция: телекинез прямо в стену → слэм + стан (флаг slammed)
  setWall(6, 5);
  h.x = 4; h.y = 5;
  const foe = createCreature('goblin', 5, 5); foe.world = w; w.addActor(foe);
  const beforeFoe = foe.hp;
  const tkRes = applySpellToTile(
    { world: w, combat: c, origin: { x: h.x, y: h.y }, originFacing: 2 },
    SPELLS.telekinesis, w.get(5, 5), null, 0,
  );
  check('телекинез в стену: враг не сдвинулся', foe.x === 5 && foe.y === 5);
  check('телекинез в стену: получил урон', foe.hp < beforeFoe);
  check('телекинез в стену: флаг slammed', tkRes.slammed === true);
  check('телекинез в стену: стан', foe.statuses.has('stun'));

  // Свободный полёт (препятствий нет): сбит с ног — ragdoll-полёт в новую
  // клетку, но без урона и стана (весь импульс ушел в полёт).
  const flyFoe = createCreature('goblin', 8, 5); flyFoe.world = w; w.addActor(flyFoe);
  flyFoe.hp = 50; flyFoe.maxHp = 50;
  const flyRes = applySpellToTile(
    { world: w, combat: c, origin: { x: 7, y: 5 }, originFacing: 2 },
    SPELLS.telekinesis, w.get(8, 5), null, 0,
  );
  const flyPayload = flyFoe.anim?.ragdoll;
  check('телекинез в пустоту: враг переехал на 2 клетки', flyFoe.x === 10 && flyFoe.y === 5);
  check('телекинез в пустоту: ragdoll-пайлоад flight', flyPayload?.flight === true);
  check('телекинез в пустоту: to — клетка приземления',
    flyPayload?.to?.x === 10 && flyPayload?.to?.y === 5);
  check('телекинез в пустоту: препятствия нет', flyPayload?.obstacle === null);
  check('телекинез в пустоту: без урона', flyFoe.hp === 50);
  check('телекинез в пустоту: без стана', !flyFoe.statuses.has('stun'));
  check('телекинез в пустоту: slammed false', flyRes.slammed === false);
  check('телекинез в пустоту: попал в список pushed',
    flyRes.pushed.includes(flyFoe));

  // Интеграция: взрыв (fire+oil) отбрасывает в стену → слэм
  h.x = 10; h.y = 12; // вернуть героя-кастера подальше от зоны
  setWall(3, 5);
  const tank = createCreature('goblin', 4, 5); tank.world = w; tank.hp = 999; tank.maxHp = 999; w.addActor(tank);
  w.setField(w.get(5, 5), makeField('oil', 3, 1));
  const comboRes = resolveCombo(ctx, w.get(5, 5), 'oil', 'fire', 2);
  check('взрыв в стену: флаг slammed', comboRes.slammed === true);
  check('взрыв в стену: танк не сдвинулся', tank.x === 4 && tank.y === 5);

  // Ragdoll-пайлоад ставится при слэме (потребляет view3d)
  check('телекинез в стену: ragdoll-пайлоад',
    foe.anim?.ragdoll != null && foe.anim.ragdoll.remaining >= 1
    && foe.anim.ragdoll.obstacle?.x === 6 && foe.anim.ragdoll.obstacle?.y === 5);
}

// ---- 6c) Ragdoll (гибрид «hit-react», cannon-es) ----
console.log('6c) Ragdoll');
{
  const { Ragdoll } = await import('../js/ragdoll.js');
  const THREE = await import('../js/vendor/three.module.js');

  const mkMesh = (g) => new THREE.Mesh(g);
  function mkHumanoid() {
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
    const pelvis = mkMesh(new THREE.BoxGeometry(0.18, 0.05, 0.06));
    pelvis.position.y = 0.33; group.add(pelvis);
    group.userData = { modelKind: 'humanoid', torso, head, arms: [shL, shR], legs: [hipL, hipR], pelvis };
    return { group, torso, head, shL };
  }
  const wDist = (n1, n2) => n1.getWorldPosition(new THREE.Vector3())
    .distanceTo(n2.getWorldPosition(new THREE.Vector3()));

  Ragdoll.init({
    cellPos: (x, y, lift = 0) => new THREE.Vector3(x, lift, y),
    obstacleHeightAt: () => 2.8,
    tileM: 1,
  });
  const scene = new THREE.Scene();
  const CYCLE = 190; // физфаза (~0.7-0.8 с) + blend 2 с, с запасом

  // 1) Перелёт: knockback на 2 клетки — визуал стартует в клетке from и
  //    летит по рассчитанной силе толчка в сторону to.
  const fl = mkHumanoid();
  fl.group.position.set(0, 0.05, 0);
  scene.add(fl.group);
  fl.group.updateMatrixWorld(true);
  const flHead0 = wDist(fl.head, fl.torso);
  const flightActor = { anim: { ragdoll: {
    dir: { x: 1, y: 0 }, remaining: 1, from: { x: 0, y: 0 }, to: { x: 2, y: 0 }, obstacle: null,
  } }, heightM: 1.35 };
  check('ragdoll перелёт: стартует', Ragdoll.syncActor(flightActor, fl.group, new THREE.Vector3(2, 0.05, 0)) === true);
  let maxX = -99, maxFlHead = 0, minFeet = Infinity;
  const feetBox = new THREE.Box3();
  for (let i = 0; i < 50; i++) {
    Ragdoll.update(1 / 60);
    maxX = Math.max(maxX, fl.group.position.x);
    maxFlHead = Math.max(maxFlHead, wDist(fl.head, fl.torso));
    fl.group.updateMatrixWorld(true);
    feetBox.setFromObject(fl.group, true);
    if (!feetBox.isEmpty()) minFeet = Math.min(minFeet, feetBox.min.y);
  }
  check('ragdoll перелёт: сила толчка несёт модель к цели', maxX > 1.2);
  check('ragdoll перелёт: модель не уходит под пол', minFeet >= 0.05 - 0.02);
  check('ragdoll перелёт: конечности не отрываются', maxFlHead < flHead0 + 0.3);
  for (let i = 0; i < CYCLE; i++) Ragdoll.update(1 / 60);
  check('ragdoll перелёт: завершился', !Ragdoll.activeFor(flightActor));
  check('ragdoll перелёт: приземлился точно в клетку to',
    Math.abs(fl.group.position.x - 2) < 0.02 && Math.abs(fl.group.position.z) < 0.02
    && Math.abs(fl.group.position.y - 0.05) < 0.02);

  // 2) Слэм в упор (без from/to → панч на месте): дрейф от клетки мал.
  const { group, torso, head } = mkHumanoid();
  group.position.set(3, 0.05, 3);
  scene.add(group);
  group.updateMatrixWorld(true);
  const ragActor = { anim: { ragdoll: { dir: { x: 1, y: 0 }, remaining: 2, obstacle: { x: 4, y: 3 } } }, heightM: 1.35 };
  check('ragdoll: syncActor стартует', Ragdoll.syncActor(ragActor, group, new THREE.Vector3(3, 0.05, 3)) === true);
  check('ragdoll: активен', Ragdoll.activeFor(ragActor));
  check('ragdoll: пайлоад потреблён', ragActor.anim.ragdoll === undefined);
  const cons0 = Ragdoll.debugWorld.constraints.length;
  check('ragdoll: констрейнты созданы', cons0 >= 5);

  const headTorso0 = wDist(head, torso);
  let drift = 0, maxHeadTorso = 0;
  for (let i = 0; i < 45; i++) {
    Ragdoll.update(1 / 60);
    drift = Math.max(drift, Math.hypot(group.position.x - 3, group.position.z - 3));
    maxHeadTorso = Math.max(maxHeadTorso, wDist(head, torso));
  }
  check('ragdoll: физика кувыркает модель', drift > 0.05);
  check('ragdoll: голова не отрывается', maxHeadTorso < headTorso0 + 0.3);

  for (let i = 0; i < CYCLE; i++) Ragdoll.update(1 / 60);
  check('ragdoll: завершился', !Ragdoll.activeFor(ragActor));
  check('ragdoll: констрейнты убраны', Ragdoll.debugWorld.constraints.length === 0);
  check('ragdoll: group вернулся в клетку',
    Math.abs(group.position.x - 3) < 0.02 && Math.abs(group.position.y - 0.05) < 0.02
    && Math.abs(group.position.z - 3) < 0.02);
  check('ragdoll: torso вернулся в rest', Math.abs(torso.position.x) < 0.01 && Math.abs(torso.position.y - 0.5) < 0.01);
  check('ragdoll: head вернулся в rest', Math.abs(head.position.y - 0.42) < 0.01);

  // 3) Fallback tumble для группы без рига (слайм/элементаль)
  const g2 = new THREE.Group();
  g2.add(mkMesh(new THREE.SphereGeometry(0.3, 10, 8)));
  scene.add(g2);
  g2.position.set(0, 0.05, 0);
  g2.updateMatrixWorld(true);
  const a2 = { anim: { ragdoll: { dir: { x: 0, y: 1 }, remaining: 1, obstacle: null } }, heightM: 1.7 };
  check('ragdoll tumble: стартует', Ragdoll.syncActor(a2, g2, new THREE.Vector3(0, 0.05, 0)) === true);
  for (let i = 0; i < CYCLE; i++) Ragdoll.update(1 / 60);
  check('ragdoll tumble: завершился', !Ragdoll.activeFor(a2));
  check('ragdoll tumble: вернулся в rest',
    Math.abs(g2.position.x) < 0.02 && Math.abs(g2.position.y - 0.05) < 0.02);
  check('ragdoll: мир пуст после всех слэмов', Ragdoll.debugWorld.constraints.length === 0);

  // 3b) Стояночный офсет УДАЛЁН (отзыв юзера): сдвиг моделей от центра
  //     клетки был нужен до микрогрида (акторы умели стоять только в
  //     центре). Теперь посадка непрерывная — модель стоит РОВНО на
  //     логической позиции (заметно на объектах: центр ящика, не рядом).
  {
    const { BoardView } = await import('../js/view3d.js');
    const view = Object.create(BoardView.prototype);
    check('сетка: офсет удалён (_actorVisualOffset не существует)',
      view._actorVisualOffset === undefined);
    // ragdoll-rest без офсета: rest = ровно cellPos логической точки
    view.world = null;
    const a2 = { id: 7, x: 2, y: 3, z: 0, name: 'goblin' };
    const rest = view._actorRestPos(a2);
    view.cellPos = Object.getPrototypeOf(view).cellPos;
    check('сетка: ragdoll-rest = ровно клетка (без офсета)',
      rest.equals(view.cellPos(2, 3, 0.05)));
  }

  // 4) Интеграция с view3d._syncActors — реальный клей вида (фейковый this
  //    через прототип, без WebGL/WebGL-конструктора). Rest для ragdoll должна
  //    быть ЛОГИЧЕСКАЯ клетка актёра (итог толчка), а не интерполированная
  //    renderPos() на первом кадре слэма (≈ клетка from). Регрессия: модель
  //    собиралась обратно в стартовую клетку и по окончании ragdoll
  //    телепортировалась в итоговую (рывок ~2 м за один кадр).
  {
    const { BoardView } = await import('../js/view3d.js');
    const kbWorld = new World(STARTER_MAP);
    kbWorld.get(6, 5).tile = TILES.STONE;                      // стена
    const goblin = createCreature('goblin', 3, 5); goblin.world = kbWorld; kbWorld.addActor(goblin);

    const view = Object.create(BoardView.prototype);
    view.world = kbWorld;
    view.board = new THREE.Group();
    view._actors = new Map();
    view.mode = 'tactical';
    view._actorModelKind = () => 'humanoid';
    view._setActorHurtTint = () => {};
    view._makeActor = () => {
      const g = mkHumanoid().group;
      const hp = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.06), new THREE.MeshBasicMaterial());
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.38), new THREE.MeshBasicMaterial());
      g.add(hp, ring); g.userData.hp = hp; g.userData.ring = ring;
      return g;
    };
    // Часы как в игре: кадр = 16.7 мс (иначе 190 кадров проходят быстрее
    // 300 мс шага и renderPos() не доезжает до цели), затухание anim.* как в ui.js.
    const realNow = Date.now;
    let now = realNow();
    Date.now = () => now;
    const frame = () => {
      now += 1000 / 60;
      goblin.anim.act = Math.max(0, (goblin.anim.act || 0) - (1 / 60) * 3.5);
      goblin.anim.hurt = Math.max(0, (goblin.anim.hurt || 0) - (1 / 60) * 4);
      goblin.anim.slam = Math.max(0, (goblin.anim.slam || 0) - (1 / 60) * 2.2);
      view._syncActors([goblin], 0, [], 1 / 60);
    };
    try {
      frame(); // кадр до толчка: группа стоит в клетке from (ровно, без офсета)
      const group = [...view._actors.values()][0];
      // Стояночный офсет удалён: модель стоит ровно на логической позиции.
      const from = view.cellPos(3, 5, 0.05);
      // to — дробная точка: (3,5)→стена (6,5) = прижат к 5⅔ (⅓ м от стены).
      const to = view.cellPos(5 + 2 / 3, 5, 0.05);
      check('view+ragdoll: до толчка группа в клетке from', group.position.distanceTo(from) < 0.02);

      // Толчок (3,5)→(5,5) на 3 клетки, удар о стену (6,5) → слэм → ragdoll-пайлоад
      const kr = goblin.knockback(1, 0, 3);
      resolveSlam({ world: kbWorld, log: () => {} }, goblin, kr);
      check('view+ragdoll: пайлоад from→to: центр (3,5) → прижат к 5⅓',
        goblin.anim.ragdoll?.from?.x === 3 && Math.abs(goblin.anim.ragdoll?.to?.x - (5 + 2 / 3)) < 1e-6);

      frame(); // первый кадр слэма: интерполяция шага только началась
      check('view+ragdoll: ragdoll подхватил актёра', Ragdoll.activeFor(goblin));
      check('view+ragdoll: renderPos на первом кадре ещё у from', Math.abs(goblin.renderPos().x - 3) < 0.1);

      let maxJump = 0, seamJump = null, lastActivePos = null;
      const prev = group.position.clone();
      for (let i = 0; i < CYCLE; i++) {
        const wasActive = Ragdoll.activeFor(goblin);
        frame();
        const d = group.position.distanceTo(prev);
        maxJump = Math.max(maxJump, d);
        prev.copy(group.position);
        if (wasActive && !Ragdoll.activeFor(goblin)) seamJump = d; // кадр стыка с обычной синхронизацией
        if (Ragdoll.activeFor(goblin)) lastActivePos = group.position.clone();
      }
      check('view+ragdoll: завершился', !Ragdoll.activeFor(goblin));
      check('view+ragdoll: последний кадр ragdoll — группа в точке to, не from',
        lastActivePos != null && lastActivePos.distanceTo(to) < 0.03 && lastActivePos.distanceTo(from) > 1.5);
      // Полёт в физфазе — до ~10 см/кадр при скорости толчка; телепорт в
      // регрессии был ~2 м (2 клетки) за один кадр. Порог с 4-кратным запасом.
      check('view+ragdoll: нигде нет рывка размером с клетку (< 0.5 м/кадр)', maxJump < 0.5);
      // На кадре стыка anim.act/hurt/slam уже погашены (как в игре) — рывка нет вовсе.
      check('view+ragdoll: стык с обычной синхронизацией без рывка (< 1 см)',
        seamJump != null && seamJump < 0.01);
      check('view+ragdoll: после ragdoll группа остаётся в точке to', group.position.distanceTo(to) < 0.03);
      check('view+ragdoll: мир пуст после слэма', Ragdoll.debugWorld.constraints.length === 0);
    } finally {
      Date.now = realNow;
    }
  }

  // 5) Skinned-риг по костям (как у героев GLTF): раньше buildHeroRig падал с
  //    TypeError (pair.updateMassProperties вместо pair.body.*) — исключение
  //    глоталось try/catch во view3d, и skinned-враги «просто отходили».
  {
    function mkBone(name, x, y, parent) {
      const b = new THREE.Bone(); b.name = name; b.position.set(x, y, 0);
      if (parent) parent.add(b);
      return b;
    }
    const skGroup = new THREE.Group();
    const skModel = new THREE.Group(); skModel.name = 'ArmatureRoot';
    skGroup.add(skModel);
    const skHips = mkBone('Hips', 0, 0.55, skModel);
    const skSpine = mkBone('Spine', 0, 0.12, skHips);
    mkBone('Spine1', 0, 0.15, skSpine);
    const skHead = mkBone('Head', 0, 0.28, skSpine);
    const skArmL = mkBone('LeftArm', -0.18, 0.3, skSpine);
    mkBone('LeftForeArm', -0.05, -0.2, skArmL);
    const skArmR = mkBone('RightArm', 0.18, 0.3, skSpine);
    mkBone('RightForeArm', 0.05, -0.2, skArmR);
    const skLegL = mkBone('LeftUpLeg', -0.08, -0.05, skHips);
    mkBone('LeftLeg', 0, -0.25, skLegL);
    const skLegR = mkBone('RightUpLeg', 0.08, -0.05, skHips);
    mkBone('RightLeg', 0, -0.25, skLegR);
    skGroup.userData = { modelKind: 'heroGltf', model: skModel, hp: new THREE.Mesh(), ring: new THREE.Mesh() };
    skGroup.position.set(6, 0.05, 6);
    scene.add(skGroup);
    skGroup.updateMatrixWorld(true);
    const skActor = { anim: { ragdoll: { dir: { x: 1, y: 0 }, remaining: 1, from: { x: 6, y: 6 }, to: { x: 8, y: 6 }, obstacle: null, flight: true } }, heightM: 1.72 };
    check('ragdoll skinned: стартует без исключений',
      Ragdoll.syncActor(skActor, skGroup, new THREE.Vector3(8, 0.05, 6)) === true);
    check('ragdoll skinned: bone-риг собран (констрейнты)', Ragdoll.debugWorld.constraints.length >= 5);
    const skHeadRest = skHead.getWorldPosition(new THREE.Vector3());
    const skBones = [];
    skModel.traverse((o) => { if (o.isBone) skBones.push(o); });
    let skHeadMoved = false;
    let skMinY = Infinity;
    const sampleBones = () => {
      for (const b of skBones) skMinY = Math.min(skMinY, b.getWorldPosition(new THREE.Vector3()).y);
    };
    for (let i = 0; i < 30; i++) {
      Ragdoll.update(1 / 60);
      if (skHead.getWorldPosition(new THREE.Vector3()).distanceTo(skHeadRest) > 0.05) skHeadMoved = true;
      sampleBones();
    }
    check('ragdoll skinned: кости ведутся физикой', skHeadMoved);
    check('ragdoll skinned: группа летит к цели', skGroup.position.x > 6.1);
    for (let i = 0; i < CYCLE; i++) {
      Ragdoll.update(1 / 60);
      if (Ragdoll.activeFor(skActor)) sampleBones();
    }
    check('ragdoll skinned: кости не уходят под пол', skMinY >= 0.05);
    check('ragdoll skinned: завершился', !Ragdoll.activeFor(skActor));
    check('ragdoll skinned: приземлился в клетку to',
      Math.abs(skGroup.position.x - 8) < 0.02 && Math.abs(skGroup.position.z - 6) < 0.02);
    check('ragdoll skinned: кости вернулись в rest',
      Math.abs(skHips.position.x) < 0.01 && Math.abs(skHips.position.y - 0.55) < 0.01
      && Math.abs(skHead.position.y - 0.28) < 0.01);
    check('ragdoll skinned: мир пуст', Ragdoll.debugWorld.constraints.length === 0);
  }

  // Kaykit (дикарь) называет кости upperarml/upperlegl — без разделителя перед
  // стороной. Раньше риг не собирался, модель кувыркалась вокруг ног и уходила под пол.
  {
    function mkBone(name, x, y, parent) {
      const b = new THREE.Bone(); b.name = name; b.position.set(x, y, 0);
      if (parent) parent.add(b);
      return b;
    }
    const kGroup = new THREE.Group();
    const kModel = new THREE.Group();
    kGroup.add(kModel);
    const kHips = mkBone('hips', 0, 0.9, kModel);
    mkBone('head', 0, 0.4, kHips);
    mkBone('upperarml', -0.2, 0.3, kHips);
    mkBone('upperarmr', 0.2, 0.3, kHips);
    const kLegL = mkBone('upperlegl', -0.1, -0.05, kHips);
    mkBone('lowerlegl', 0, -0.4, kLegL);
    const kLegR = mkBone('upperlegr', 0.1, -0.05, kHips);
    mkBone('lowerlegr', 0, -0.4, kLegR);
    kGroup.userData = { modelKind: 'heroGltf', model: kModel, hp: new THREE.Mesh(), ring: new THREE.Mesh() };
    kGroup.position.set(1, 0.05, 1);
    scene.add(kGroup);
    kGroup.updateMatrixWorld(true);
    const kActor = { anim: { ragdoll: { dir: { x: 1, y: 0 }, remaining: 1, from: { x: 1, y: 1 }, to: { x: 3, y: 1 }, obstacle: null, flight: true } }, heightM: 1.9 };
    check('ragdoll kaykit-имена: стартует',
      Ragdoll.syncActor(kActor, kGroup, new THREE.Vector3(3, 0.05, 1)) === true);
    check('ragdoll kaykit-имена: это костный риг, не кувырок группы', Ragdoll.debugWorld.constraints.length >= 5);
    let kMin = Infinity;
    const kBones = [];
    kModel.traverse((o) => { if (o.isBone) kBones.push(o); });
    for (let i = 0; i < CYCLE; i++) {
      Ragdoll.update(1 / 60);
      if (!Ragdoll.activeFor(kActor)) continue;
      for (const b of kBones) kMin = Math.min(kMin, b.getWorldPosition(new THREE.Vector3()).y);
    }
    check('ragdoll kaykit-имена: кости не уходят под пол', kMin >= 0.05);
    check('ragdoll kaykit-имена: завершился', !Ragdoll.activeFor(kActor));
    Ragdoll.clearAll();
  }

  Ragdoll.clearAll();
}

// ---- 7) DM-протокол: scriptedRound + voice hints ----
console.log('7) DM-протокол');
{
  const w = makeWorld([makeHero()]);
  const c = new Combat(w, ui);
  const dm = new DM(w, c, ui);
  dm.setConfig({ enabled: false });
  const hero = w.actors.find((a) => a.isPlayer);
  const r = dm.scriptedRound(hero);
  check('scriptedRound возвращает narration', typeof r.narration === 'string');
  check('scriptedRound возвращает source script', r.source === 'script');
  check('scriptedRound возвращает voice', typeof r.voice === 'string');
  // валидность voice
  const voiceKeys = Object.keys(await import('../js/sound.js')).length ? null : null;
  const { VOICE_FILES } = await import('../js/sound.js');
  check('voice hint валидный ключ', VOICE_FILES[r.voice] !== undefined);
  // ответ на вопрос
  const r2 = dm.scriptedRound(hero, 'привет');
  check('ответ на вопрос — talk-клип', r2.voice.startsWith('talk'));
}

// ---- 8) makeField ----
console.log('8) makeField');
{
  const f = makeField('fire', 3, 1);
  check('makeField el', f.el === 'fire');
  check('makeField turns', f.turns === 3);
  check('makeField power', f.power === 1);
  const f2 = makeField('water', 4, 1, { obscure: true, fireBoost: true });
  check('makeField переносит flags', f2.obscure === true && f2.fireBoost === true);
}

// ---- 9) Камера 3D: pan, zoom, round-trip, clamp, reset ----
console.log('9) Камера');
{
  const { UI } = await import('../js/ui.js');
  const w = new World(STARTER_MAP);
  const canvas = {
    clientWidth: 500, clientHeight: 400,
    style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: 400 }),
    getContext: () => ({ setTransform() {} }),
  };
  const u = new UI(canvas, {}, { getPlayer: () => null });
  u.setWorld(w);
  u.resize();

  check('по умолчанию zoom = 1', u.zoom === 1);
  check('по умолчанию поворот 0', u.rot === 0);
  const p0 = u.gridToScreen(5, 5, 0);
  check('gridToScreen совпадает с базовым при кам.положении', p0.x === u.baseGridToScreen(5, 5, 0).x);

  const before = u.gridToScreen(7, 3, 0);
  const back = u.screenToGrid(before.x, before.y);
  const after = u.gridToScreen(back.x, back.y, 0);
  check('round-trip screenToGrid→gridToScreen садится на место', back.x === 7 && back.y === 3 && Math.abs(after.x - before.x) < 1.5);

  u.panBy(40, -20);
  const pShift = u.gridToScreen(5, 5, 0);
  check('panBy сдвигает клетку на экране', Math.abs(pShift.x - (p0.x + 40)) < 8 && Math.abs(pShift.y - (p0.y - 20)) < 8);

  u.resetCamera();
  const span1 = Math.hypot(u.gridToScreen(6, 5, 0).x - u.gridToScreen(5, 5, 0).x, u.gridToScreen(6, 5, 0).y - u.gridToScreen(5, 5, 0).y);
  const anchor = u.gridToScreen(5, 5, 0);
  u.zoomBy(2, anchor.x, anchor.y);
  const span2 = Math.hypot(u.gridToScreen(6, 5, 0).x - u.gridToScreen(5, 5, 0).x, u.gridToScreen(6, 5, 0).y - u.gridToScreen(5, 5, 0).y);
  check('zoomBy увеличивает клетку на экране', span2 > span1 * 1.4);
  const anchorBack = u.gridToScreen(5, 5, 0);
  check('зум закрепляет точку под курсором', Math.abs(anchorBack.x - anchor.x) < 2 && Math.abs(anchorBack.y - anchor.y) < 2);

  u.resetCamera();
  u.view.target.set(99999, 0, -99999);
  u.clampCamera();
  check('clampCamera удерживает цель над полем', Math.abs(u.view.target.x) < u.world.w && Math.abs(u.view.target.z) < u.world.h);

  u.resetCamera();
  check('resetCamera возвращает zoom=1 и поворот 0', u.zoom === 1 && u.rot === 0 && u.view.yawDrag === 0);

  const cells = [[0, 0], [5, 3], [19, 13], [10, 7], [2, 8]];
  for (const rot of [0, 1, 2, 3]) {
    // view — источник истины: напрямую задаём ориентацию (эквивалент нажатия
    // поворота, но без привязки к центру, чтобы target оставался на (0,0)).
    u.view.rot = rot;
    u.view.zoom = 1;
    u.view.yawDrag = 0;
    u.view.target.set(0, 0, 0);
    for (const [x, y] of cells) {
      const p = u.gridToScreen(x, y, 0);
      // ДИРЕКТИВА ЮЗЕРА (#218): стены НЕ прозрачны для луча указателя —
      // маркер стоит НА столбе, а не на полу за ним. Клик в фасад с
      // отзыва юзера (мерцание белый/серый вдоль стены) = «идти к стене»:
      // клетка ОСНОВАНИЯ со стороны фасада (faceCells.front); верх стены
      // и горизонтальные грани — как раньше, клетка точки.
      u.view.syncCamera();
      u.view._setRay(p.x, p.y);
      const th = u.view._terrainSlabHit();
      let expected = { x, y };
      if (th) {
        const nW = th.face.normal.clone().transformDirection(th.object.matrixWorld);
        const fcx = faceCells({
          px: th.point.x, pz: th.point.z, ny: nW.y, nx: nW.x, nz: nW.z,
          toCell: (cx, cz) => u.view.worldToCell(cx, cz),
        });
        expected = fcx.front;
      }
      const hit = u.screenToGrid(p.x, p.y);
      check(`поворот ${rot * 90}°: (${x},${y}) кликается в ближайшую поверхность`,
        hit.x === expected.x && hit.y === expected.y,
        `hit=(${hit.x},${hit.y}) expected=(${expected.x},${expected.y})`);
    }
  }
  u.view.rot = 0;
  const corner0 = u.gridToScreen(0, 0, 0);
  u.view.rot = 2;
  const corner180 = u.gridToScreen(0, 0, 0);
  check('180° уводит угол (0,0)', Math.hypot(corner0.x - corner180.x, corner0.y - corner180.y) > 40);

  const floor = u.view.tileMesh(2, 1);
  const crateObj = u.view.objectMeshAt(3, 2);
  if (crateObj && crateObj.geometry) crateObj.geometry.computeBoundingBox();
  const crateTop = crateObj ? crateObj.position.y + crateObj.geometry.boundingBox.max.y : 0;
  check('ящик — отдельный объект выше пола', !!crateObj && crateTop > 0.25);
  check('соседний пол — одна сетка', floor && u.view.tileMesh(8, 5) === u.view.tileMesh(9, 5) && u.view.tileMesh(8, 5) === u.view.tileMesh(8, 6));
  check('соседние ящики — отдельные объекты', !!u.view.objectMeshAt(4, 2) && !!u.view.objectMeshAt(3, 3) && u.view.objectMeshAt(3, 2) !== u.view.objectMeshAt(4, 2));

  u.view.follow = {
    x: 10, y: 8, facing: 0, isPlayer: true, heightM: 1.75,
    renderPos() { return { x: this.x, y: this.y }; },
  };
  u.setCamMode('third');
  const hero = u.view.cellPos(10, 8, 0.95);
  check('третье лицо рядом с героем', u.view.camera.position.distanceTo(hero) < 8 && u.view.camera.position.y < 8);
  const fromShoulder = u.screenToGrid(u.w / 2, u.h / 2);
  check('из третьего лица клик попадает в клетку', !!u.world.get(fromShoulder.x, fromShoulder.y));
  u.setCamMode('first');
  const { eyeHeightM } = await import('../js/scale.js');
  const eye = u.view.cellPos(10, 8, eyeHeightM(u.view.follow));
  check('первое лицо у глаз героя', u.view.camera.position.distanceTo(eye) < 0.25);
  const ahead = u.screenToGrid(u.w / 2, u.h / 2);
  check('из первого лица взгляд смотрит вперёд по карте', ahead.y < 8 && !!u.world.get(ahead.x, ahead.y));
  u.setCamMode('tactical');
  check('возврат в тактический вид', u.camMode === 'tactical' && u.view.mode === 'tactical');

  u.view.follow = null; // чистая проверка поворота, без follow-ease
  u.resetCamera();
  const pCell = u.view.cellPos(10, 7, 0);
  u.view.target.set(pCell.x, 0, pCell.z);
  u.view.syncCamera();
  const held = u.gridToScreen(10, 7, 0);
  u.rotateBy(1);
  const heldAfter = u.gridToScreen(10, 7, 0);
  const picked = u.screenToGrid(heldAfter.x, heldAfter.y);
  check('rotateBy ставит rot=1', u.rot === 1);
  check('клетка в центре остаётся на месте', Math.abs(heldAfter.x - held.x) < 3 && Math.abs(heldAfter.y - held.y) < 3);
  check('после поворота клик попадает в ту же клетку', picked.x === 10 && picked.y === 7);
  u.rotateBy(1);
  u.rotateBy(1);
  u.rotateBy(1);
  check('четыре поворота возвращают rot=0', u.rot === 0);

  // 稳定方向: через действие (ход/заклинание) камера не меняет направление.
  // Ловим положение фиксированной клетки на экране — оно не должно меняться.
  {
    const hero = makeHero();
    hero.ap = 3;
    w.addActor(hero);
    u.view.follow = hero;
    u.camMode = 'tactical';
    u.view.mode = 'tactical';
    u.view.rot = 1; u.view.zoom = 1.5;
    u.view.target.set(0, 0, 0);
    u.view.yawDrag = 0.4;
    u.view.syncCamera();
    const ref = [5, 5];
    const before = u.gridToScreen(ref[0], ref[1], 0);
    // действие: ход героя + синхронизация (как в игре)
    const ui2 = { toast(){}, refresh(){}, highlightMove(){}, flashActor(){}, floatDamage(){}, flashCombo(){}, flashStatus(){}, castEffect(){}, onActorDeath(){}, endPlayerTurn(){}, renderHero(){}, renderSpells(){}, renderLog(){}, setTargeting(){} };
    const c = new Combat(w, ui2);
    c.handleClick(hero.x + 1, hero.y);
    u.refresh(); u.render();
    const after = u.gridToScreen(ref[0], ref[1], 0);
    check('ход: направление камеры не меняется', Math.abs(after.x - before.x) < 0.5 && Math.abs(after.y - before.y) < 0.5);
    check('ход: поворот/зум сохраняются', u.view.rot === 1 && Math.abs(u.view.zoom - 1.5) < 0.01);

    // заклинание тоже не должно менять направление
    const before2 = u.gridToScreen(ref[0], ref[1], 0);
    c.selectedSpell = 'fireball';
    c.handleClick(hero.x, hero.y + 2);
    u.refresh(); u.render();
    const after2 = u.gridToScreen(ref[0], ref[1], 0);
    check('заклинание: направление камеры не меняется', Math.abs(after2.x - before2.x) < 0.5 && Math.abs(after2.y - before2.y) < 0.5);
    // чистка
    hero.isDead = true; w.removeActor(hero);
  }

  // Регрессионные тесты для стабильности ориентации (жалоба: камера «резко
  // поворачивается после заклинания»). view — источник истины; syncCamera
  // не должен писать view.rot/view.zoom из зеркального ui.rot/ui.zoom.
  {
    u.view.rot = 2;
    u.view.zoom = 1.2;
    u.view.yawDrag = 0.3;
    u.view.target.set(0, 0, 0);
    u.view.syncCamera();
    // зеркало устарело (например, не обновилось после входного события)
    u.rot = 0;
    u.zoom = 1;
    u.syncCamera();
    check('syncCamera не сбрасывает rot из устаревшего ui', u.view.rot === 2);
    check('syncCamera не сбрасывает zoom из устаревшего ui', Math.abs(u.view.zoom - 1.2) < 0.01);
    check('syncCamera не сбрасывает yawDrag', Math.abs(u.view.yawDrag - 0.3) < 0.01);

    // поворот не должен обнулять пользовательский угол наклона
    u.view.rot = 0;
    u.view.yawDrag = 0.5;
    u.rotateBy(1);
    check('поворот не обнуляет угол наклона', Math.abs(u.view.yawDrag - 0.5) < 0.01);
    check('поворот всё ещё меняет rot', u.view.rot === 1);
  }

  // Поведение после правки: атака и каст ПОВОРАЧАЮТ актёра к цели (8 направлений,
  // шаг 45°), а камера в 1-м/3-м лице доворачивается плавно через _easeAngle —
  // без мгновенного рывка в первый кадр.
  {
    const { Combat } = await import('../js/combat.js');
    const lookDir = () => {
      const v = u.view.camera.position.constructor;
      const f = u.view.camera.getWorldDirection(new v());
      return { x: f.x, z: f.z };
    };
    for (const mode of ['first', 'third']) {
      const hero = makeHero();
      hero.ap = 3; hero.mp = 999;
      const goblin = createCreature('goblin', 15, 12);
      goblin.world = w; w.addActor(hero); w.addActor(goblin);
      u.view.follow = hero;
      u.setCamMode(mode);
      u.view.yawDrag = 0.2;
      u.view.syncCamera();

      // каст на восток: facing → восток, камера доворачивается плавно
      let b = lookDir();
      const c = new Combat(w, {
        setTargeting() {}, refresh() {}, render() {}, renderLog() {},
        toast() {}, addLog() {}, flashActor() {}, floatDamage() {},
        flashStatus() {}, flashCombo() {}, castEffect() {}, onActorDeath() {},
        endPlayerTurn() {},
        audio: { sfx() {}, spellSfx() {}, voice() {} },
      });
      c.selectedSpell = 'fireball';
      c.handleClick(15, 12);
      u.refresh(); u.render();
      let a = lookDir();
      check(`${mode}: каст меняет actor.facing на цель (восток)`, hero.facing === 2);
      const castShift = Math.hypot(a.x - b.x, a.z - b.z);
      check(`${mode}: камера после каста доворачивается`, castShift > 0.01);
      check(`${mode}: доворот камеры после каста плавный (без рывка)`, castShift < 0.6);
      for (let i = 0; i < 20; i++) u.render();
      a = lookDir();
      check(`${mode}: камера сходится к направлению каста`,
        Math.hypot(a.x - b.x, a.z - b.z) > 1.2);

      // атака по диагонали (СВ): facing → нечётный октант, плавный доворот на 45°
      const goblin2 = createCreature('goblin', 12, 10);
      goblin2.world = w; w.addActor(goblin2);
      b = a;
      c.doAttack(hero, goblin2);
      u.refresh(); u.render();
      a = lookDir();
      check(`${mode}: атака поворачивает actor.facing к цели (СВ, 45°)`, hero.facing === 1);
      const atkShift = Math.hypot(a.x - b.x, a.z - b.z);
      check(`${mode}: атака доворачивает камеру`, atkShift > 0.01);
      check(`${mode}: доворот камеры после атаки плавный`, atkShift < 0.6);

      hero.isDead = true; goblin.isDead = true; goblin2.isDead = true;
      w.removeActor(hero); w.removeActor(goblin); w.removeActor(goblin2);
    }

    // конус-заклинание: направление задаётся из (tx,ty), не из actor.facing
    {
      const hero = makeHero();
      w.addActor(hero);
      const c = new Combat(w, {});
      const east = c.shapeTiles(hero, SPELLS.flameWall, 20, 12).filter(Boolean);
      check('конус на восток: направлен на восток',
        east.length > 0 && east.every((t) => t.x >= hero.x));
      const north = c.shapeTiles(hero, SPELLS.flameWall, 10, 2).filter(Boolean);
      check('конус на север: направлен на север',
        north.length > 0 && north.every((t) => t.y <= hero.y));
      check('конус не меняет actor.facing', hero.facing === 0);

      // coneTiles принимает октант facing (0..7, шаг 45°), а не только 4 стороны света
      const coneE = w.coneTiles(hero.x, hero.y, 2, 90, 3).filter(Boolean);
      check('coneTiles (октант 2, восток) уходит на восток',
        coneE.length > 0 && coneE.every((t) => t.x > hero.x));
      const coneN = w.coneTiles(hero.x, hero.y, 0, 90, 3).filter(Boolean);
      check('coneTiles (октант 0, север) уходит на север',
        coneN.length > 0 && coneN.every((t) => t.y < hero.y));
      const coneNW = w.coneTiles(hero.x, hero.y, 7, 90, 3).filter(Boolean);
      // конус 90° с вершиной на СЗ захватывает и соседние стороны (север, запад),
      // но ни одна клетка не должна уйти на восток или юг
      check('coneTiles (октант 7, СЗ) не уходит на восток/юг',
        coneNW.length > 0
        && coneNW.every((t) => t.x <= hero.x && t.y <= hero.y && (t.x < hero.x || t.y < hero.y)));
      hero.isDead = true; w.removeActor(hero);
    }

    // Ходьба: в 1-м/3-м лице камера должна плавно поворачиваться к направлению
    // хода (ease), а не резко рываться (было: facing ставился мгновенно, yaw
    // брался напрямую → рывок ~1.36 в первом кадре). Drag пользователя должен
    // откликаться синхронно (не запаздывать со сглаживанием).
    {
      const lookDir = () => {
        const v = u.view.camera.position.constructor;
        const f = u.view.camera.getWorldDirection(new v());
        return { x: f.x, z: f.z };
      };

      for (const mode of ['first', 'third']) {
        const hero = makeHero();
        w.addActor(hero);
        u.view.follow = hero;
        u.setCamMode(mode);
        u.view.syncCamera();

        // ход на восток — полный поворот камеры к востоку ~1.36
        hero.moveTo(15, 12, w, [{ x: 10, y: 12 }, { x: 15, y: 12 }]);
        const dir0 = lookDir();
        u.render();
        const dir1 = lookDir();
        const firstShift = Math.hypot(dir1.x - dir0.x, dir1.z - dir0.z);
        check(`${mode}: ход не рывается в первом кадре (плавно)`, firstShift < 0.6);

        // сойдётся к направлению хода через несколько кадров
        for (let i = 0; i < 20; i++) u.render();
        const dirEnd = lookDir();
        const totalShift = Math.hypot(dirEnd.x - dir0.x, dirEnd.z - dir0.z);
        check(`${mode}: ход плавно сходится к направлению хода`, totalShift > 1.2);

        // drag откликается синхронно (не запаздывающий ease)
        const d0 = lookDir();
        u.view.orbitBy(30, 0);
        u.render();
        const d1 = lookDir();
        check(`${mode}: drag откликается в том же кадре`, Math.hypot(d1.x - d0.x, d1.z - d0.z) > 0.1);

        hero.isDead = true; w.removeActor(hero);
      }
    }
  }
}

// ---- 10) Поля стихий своим цветом, зум меняет размер на экране ----
console.log('10) Поля и масштаб отрисовки');
{
  const { UI } = await import('../js/ui.js');
  const canvas = {
    clientWidth: 500, clientHeight: 400, style: {},
    getContext: () => ({ setTransform() {} }),
  };
  const u = new UI(canvas, {}, { getPlayer: () => null });
  u.resize();
  const els = ['water', 'oil', 'fire'];
  u.world = {
    w: 3,
    h: 1,
    get(x, y) {
      if (y !== 0 || x < 0 || x > 2) return null;
      return { x, y, field: { el: els[x] }, tile: TILES.FLOOR, destroyed: false, hp: 0 };
    },
    allActors: () => [],
  };
  u.drawFields();
  check('вода, нефть и огонь заливаются своим цветом',
    u.view.fieldColor(0, 0) === ELEMENTS.water.color
    && u.view.fieldColor(1, 0) === ELEMENTS.oil.color
    && u.view.fieldColor(2, 0) === ELEMENTS.fire.color);
  check('у каждой лужи свой маркер', u.view._markers.size === 3);

  const near = Math.hypot(u.gridToScreen(0, 0, 0).x - u.gridToScreen(1, 0, 0).x, u.gridToScreen(0, 0, 0).y - u.gridToScreen(1, 0, 0).y);
  u.view.zoom = 2;
  const far = Math.hypot(u.gridToScreen(0, 0, 0).x - u.gridToScreen(1, 0, 0).x, u.gridToScreen(0, 0, 0).y - u.gridToScreen(1, 0, 0).y);
  check('zoom увеличивает клетки на экране', far > near * 1.5);
  u.render();
  check('кадр с актерами не падает', u.view.world === u.world);
}

// ---- 11) Победа, когда не осталось врагов; поражение, когда пал герой ----
console.log('11) Победа и поражение');
{
  function duel() {
    const w = new World(STARTER_MAP);
    const c = new Combat(w, ui);
    const hero = createHero('warrior', 10, 10);
    const foe = createCreature('goblin', 11, 10);
    hero.world = w;
    foe.world = w;
    w.addActor(hero);
    w.addActor(foe);
    return { w, c, hero, foe };
  }
  {
    const { c, hero, foe } = duel();
    foe.takeDamage(9999);
    c.resolveDeaths(hero);
    check('последний враг — победа', c.over && c.outcome === 'victory');
    check('труп врага убран с поля', !c.world.actors.includes(foe));
  }
  {
    const { c, hero } = duel();
    hero.takeDamage(9999);
    c.resolveDeaths(null);
    check('смерть героя — поражение', c.over && c.outcome === 'defeat');
  }
  {
    const { c, hero, foe } = duel();
    hero.takeDamage(9999);
    foe.takeDamage(9999);
    c.resolveDeaths(hero);
    check('гибель вместе с последним врагом — поражение', c.outcome === 'defeat');
  }
  {
    const { c, hero, foe } = duel();
    foe.hp = 1;
    hero.ap = 2;
    c.doAttack(hero, foe);
    check('удар вплотную объявляет победу', c.outcome === 'victory' && foe.isDead);
  }
  {
    const w = new World(STARTER_MAP);
    const c = new Combat(w, ui);
    const hero = createHero('mage', 10, 10);
    hero.world = w;
    w.addActor(hero);
    hero.mp = hero.maxMp;
    c.castSpell(hero, SPELLS.createWater, 10, 9);
    check('пустая карта без смертей не заканчивает бой', c.over === false);
  }
}

// ---- 12) God-mode и урон стоящего в опасной зоне ----
console.log('12) God-mode и урон полю');
{
  // God-mode: урон пропускается, смерть не наступает, HP на максимуме
  {
    const w = new World(STARTER_MAP);
    const hero = createHero('mage', 10, 12);
    hero.world = w;
    w.addActor(hero);
    hero.godMode = true;
    hero.hp = 5;
    hero.takeDamage(99, { el: 'fire' });
    check('god-mode: урон пропускается', hero.hp === hero.maxHp);
    check('god-mode: смерть не наступает', hero.isDead === false);
  }
  // Урон стоящему в опасной зоне: короткое поле (turns=1) бьёт до спада
  {
    const w = new World(STARTER_MAP);
    const hero = createHero('mage', 10, 12);
    hero.world = w;
    w.addActor(hero);
    const t = w.get(10, 12);
    w.setField(t, makeField('fire', 1, 1));
    hero.hp = hero.maxHp;
    w.tickFields();
    check('стоящий в огне получает урон (turns=1)', hero.hp < hero.maxHp);
  }
  // Яд: стоя в облаке накладывает status (не только при входе)
  {
    const w = new World(STARTER_MAP);
    const hero = createHero('mage', 10, 12);
    hero.world = w;
    w.addActor(hero);
    const t = w.get(10, 12);
    w.setField(t, makeField('poison', 1, 1));
    w.tickFields();
    check('стоящий в яде получает poison', hero.statuses.has('poison'));
  }
}

// ---- 13) DoT-смерть, godMode от тиков, счётчик DM и оптимизация sync ----
console.log('13) Регрессионные проверки');
{
  // DoT в startTurn убивает врага через takeDamage/die и объявляет победу
  {
    const w = new World(STARTER_MAP);
    const c = new Combat(w, ui);
    const hero = createHero('warrior', 10, 12);
    const foe = createCreature('goblin', 5, 5);
    hero.world = w;
    foe.world = w;
    w.addActor(hero);
    w.addActor(foe);
    foe.hp = 1;
    applyStatus(foe, 'burn', 1, 2);
    c.startTurn(foe);
    check('DoT убивает врага через die()', foe.isDead === true && foe.hp === 0);
    check('DoT-смерть убирает врага и даёт победу', !w.actors.includes(foe) && c.over && c.outcome === 'victory');
  }

  // godMode защищает от тиков burn/poison
  {
    const hero = createHero('mage', 10, 12);
    hero.godMode = true;
    applyStatus(hero, 'burn', 1, 2);
    applyStatus(hero, 'poison', 1, 2);
    const ticks = tickStatuses(hero, 1);
    check('godMode блокирует DoT-тики', hero.hp === hero.maxHp && hero.isDead === false && ticks.length === 0);
  }

  // DM.runRound возвращает числовые executed и skipped
  {
    const w = new World(STARTER_MAP);
    const c = new Combat(w, ui);
    const hero = createHero('mage', 10, 12);
    const foe = createCreature('goblin', 5, 4);
    hero.world = w;
    foe.world = w;
    w.addActor(hero);
    w.addActor(foe);
    const dm = new DM(w, c, ui);
    dm.setConfig({ enabled: true });
    dm.ping = async () => true;
    dm.callLLM = async () => JSON.stringify({
      narration: 'Гоблин шагает вперёд.',
      actions: [
        { who: foe.id, type: 'move', x: 6, y: 4 },
        { who: 999999, type: 'wait' },
      ],
      event: { type: 'none' },
      voice: 'round1',
    });
    const res = await dm.runRound(hero);
    check('DM.runRound возвращает executed = 1', res.executed === 1);
    check('DM.runRound возвращает skipped = 1', res.skipped === 1);
  }

  // BoardView.sync вызывает _rebuildSlabs один раз за кадр, а не на каждый тайл
  {
    const { UI } = await import('../js/ui.js');
    const canvas = {
      clientWidth: 500, clientHeight: 400, style: {},
      getContext: () => ({ setTransform() {} }),
    };
    const u = new UI(canvas, {}, { getPlayer: () => null });
    u.setWorld(new World(STARTER_MAP));
    let rebuilds = 0;
    const orig = u.view._rebuildSlabs.bind(u.view);
    u.view._rebuildSlabs = () => { rebuilds++; return orig(); };
    u.render();
    check('BoardView.sync перестраивает слабы ровно 1 раз за кадр', rebuilds === 1);
  }
}

// ---- 14) Живая среда, погода, призыв элементалей, замок и пар ----
console.log('14) Живая среда, погода, призыв и 3D-визуал');
{
  // 14a) Огонь поджигает нефть и кусты
  {
    const w = new World(STARTER_MAP);
    w.setTileType(w.get(8, 5), TILES.BUSH);
    w.setField(w.get(7, 5), makeField('fire', 3, 1));
    w.setField(w.get(7, 4), makeField('oil', 3, 1));
    w.tickFields();
    check('огонь перекидывается на соседнюю нефть', w.get(7, 4).field?.el === 'fire');
    check('огонь поджигает соседний куст (сгорает в огонь)', w.get(8, 5).tile === TILES.FLOOR && w.get(8, 5).field?.el === 'fire');
  }

  // 14b) Лава расползается, плавит лёд и выпаривает воду в пар
  {
    const w = new World(STARTER_MAP);
    w.setTileType(w.get(5, 8), TILES.ICE);
    w.setField(w.get(6, 8), makeField('fire', 4, 1, { dot: 'burn', lava: true }));
    w.setField(w.get(7, 8), makeField('water', 3, 1));
    w.tickFields();
    check('лава плавит лёд в воду', w.get(5, 8).tile === TILES.WATER);
    check('лава выпаривает воду в пар (obscure + fireBoost)', w.get(7, 8).field?.obscure === true && w.get(7, 8).field?.fireBoost === true);
    check('лава расползается на свободную клетку', w.get(6, 7).field?.lava === true || w.get(6, 9).field?.lava === true);
  }

  // 14c) Вода стекает вниз по рельефу и тушит обычный огонь
  {
    const w = new World(STARTER_MAP);
    w.get(10, 4).elevation = 1;
    w.get(10, 5).elevation = 0;
    w.setField(w.get(10, 4), makeField('water', 3, 1));
    w.setField(w.get(9, 4), makeField('fire', 3, 1));
    w.tickFields();
    check('вода стекает с elevation=1 на elevation=0', w.get(10, 5).field?.el === 'water');
    check('вода тушит соседний обычный огонь', w.get(9, 4).field === null);
  }

  // 14d) Ядовитое облако движется по ветру, заклинание воздуха меняет ветер
  {
    const w = new World(STARTER_MAP);
    const c = new Combat(w, ui);
    const hero = createHero('trickster', 10, 12);
    hero.world = w; hero.mp = 50; hero.ap = 3;
    w.addActor(hero);
    c.castSpell(hero, SPELLS.whirlwind, 10, 8); // направление вверх → Север (0, -1)
    check('заклинание воздуха меняет направление ветра', w.wind.dx === 0 && w.wind.dy === -1);
    w.setField(w.get(10, 8), makeField('poison', 3, 1, { dot: 'poison' }));
    w.tickFields();
    check('ядовитое облако сдвигается по ветру', w.get(10, 7).field?.el === 'poison' && w.get(10, 8).field === null);
  }

  // 14e) Динамическая погода: rain, storm, fog, snow, drought + DM.stateSummary
  {
    const w = new World(STARTER_MAP);
    const foe = createCreature('goblin', 8, 8);
    foe.world = w; w.addActor(foe);
    w.setField(w.get(8, 8), makeField('water', 3, 1));
    const resStorm = w.tickWeather('storm');
    check('гроза бьёт по водной клетке с врагом', foe.hp < foe.maxHp && resStorm.weather === 'storm');
    const resRain = w.tickWeather('rain');
    check('дождь создаёт водные лужи', resRain.events.some((e) => e.kind === 'weather_water'));
    const resFog = w.tickWeather('fog');
    check('туман создаёт obscure-область', resFog.events.some((e) => e.kind === 'weather_fog'));
    const resSnow = w.tickWeather('snow');
    check('снег создаёт ледяные клетки', resSnow.events.some((e) => e.kind === 'weather_ice'));

    const c = new Combat(w, ui);
    const dm = new DM(w, c, ui);
    const summary = dm.stateSummary(null);
    check('DM.stateSummary передаёт weather, nextWeather и wind', !!summary.weather && !!summary.nextWeather && !!summary.wind);
  }

  // 14f) Призыв элементалей-союзников: ИИ, удар со стихией, смерть и победа
  {
    const w = new World(STARTER_MAP);
    const c = new Combat(w, ui);
    const hero = createHero('mage', 10, 12);
    const foe = createCreature('goblin', 10, 9);
    hero.world = w; foe.world = w;
    hero.ap = 3; hero.mp = 50;
    w.addActor(hero); w.addActor(foe);

    c.castSpell(hero, SPELLS.summonFire, 10, 10);
    const elem = w.actorAt(10, 10);
    check('summonFire призывает огненного элементаля-союзника', !!elem && elem.isAlly === true && elem.team === 'player');

    // Герой не бьёт союзника кликом
    const elemHp = elem.hp;
    c.handleClick(10, 10);
    check('герой не атакует своего элементаля кликом', elem.hp === elemHp);

    // Вода под врагом + удар огненного элементаля → урон и огненное взаимодействие (Пар!)
    w.setField(w.get(10, 9), makeField('water', 3, 1));
    await c.allyTurn(elem);
    check('элементаль атакует врага в allyTurn и наносит урон', foe.hp < foe.maxHp);
    check('огненный удар элементаля по воде запускает комбо (Пар)', w.get(10, 9).field?.fireBoost === true);
    check('пар лёг ДОПОНЯМИТЕЛЬНО к стихиям зоны (набор полей)', (w.get(10, 10).fields || []).some((f) => f.el === 'water' && f.fireBoost));

    // Смерть элементаля оставляет стихию и не приводит к поражению
    elem.takeDamage(999);
    c.resolveDeaths(foe);
    check('смерть элементаля оставляет стихию на поле (в наборе)', w.fieldOf(w.get(10, 10), 'fire')?.el === 'fire');
    check('смерть элементаля не завершает игру поражением', c.over === false);

    // Смерть последнего врага при живом новом союзнике даёт победу
    hero.mp = 50; hero.ap = 3;
    c.castSpell(hero, SPELLS.summonWater, 11, 11);
    foe.takeDamage(999);
    c.resolveDeaths(hero);
    check('победа наступает при живом союзнике, когда все враги мертвы', c.over === true && c.outcome === 'victory');
  }

  // 14g) 3D-визуал: стены замка, окружение, пар над землёй
  {
    const { UI } = await import('../js/ui.js');
    const canvas = {
      clientWidth: 500, clientHeight: 400, style: {},
      getContext: () => ({ setTransform() {} }),
    };
    const u = new UI(canvas, {}, { getPlayer: () => null });
    const w = new World(STARTER_MAP);
    u.setWorld(w);

    check('стены замка выше пола', u.view._cellSig(0, 0).h > u.view._cellSig(2, 1).h + 0.5);
    check('у стен замка есть декор (зубцы и башни)', u.view._wallDecor.children.length > 10);
    check('фон сцены не чёрный и есть окружение', u.view.scene.background.getHex() !== 0x121624 && u.view.env.children.length > 0);

    // Пар создаёт приподнятый над землёй маркер, отличный от воды
    w.setField(w.get(5, 5), makeField('water', 3, 1));
    w.setField(w.get(6, 6), makeField('water', 3, 1, { obscure: true, fireBoost: true }));
    u.render();
    const waterMarker = u.view._markers.get('5,5/water');
    const steamMarker = u.view._markers.get('6,6/water');
    const steamMaxY = Math.max(...steamMarker.children.map((m) => m.position.y));
    check('пар отличается от воды (floating=true и облако поднято над землёй)',
      waterMarker.userData.kind === 'water'
      && steamMarker.userData.floating === true
      && steamMaxY >= 1.5);
  }
}

console.log('15) Прыжок и снаряд');
{
  const { footLift } = await import('../js/world.js');
  const w = makeWorld();
  const hero = createHero('warrior', 5, 5);
  w.addActor(hero);
  hero.world = w;
  hero.ap = 3;
  const c = new Combat(w, ui);
  const ground = (x, y) => {
    const t = w.get(x, y);
    t.tile = TILES.FLOOR;
    t.destroyed = false;
    t.hp = 0;
    t.field = null; t.fields = null;
    return t;
  };
  ground(5, 5);
  const crate = ground(6, 5);
  crate.tile = TILES.CRATE;
  crate.hp = 30;
  c.clickMoveOrAttack(hero, 6, 5);
  check('прыжок на ящик', hero.x === 6 && hero.y === 5 && hero.z === footLift(crate));
  check('прыжок тратит 1 AP', hero.ap === 2);
  c.busy = false;
  c.clickMoveOrAttack(hero, 5, 5);
  check('спуск с ящика на пол', hero.x === 5 && hero.y === 5 && hero.z === 0);
  const wall = ground(5, 6);
  wall.tile = TILES.STONE;
  c.clickMoveOrAttack(hero, 5, 6);
  check('на стену прыжка нет', hero.x === 5 && hero.y === 5);

  for (let x = 5; x <= 12; x++) ground(x, 5);
  const foe = createCreature('goblin', 9, 5);
  w.addActor(foe);
  foe.world = w;
  const hp = foe.hp;
  c.castSpell(hero, SPELLS.throwingKnife, 11, 5);
  check('нож бьёт врага на линии', foe.hp < hp);

  for (let x = 5; x <= 12; x++) ground(x, 8);
  const block = w.get(7, 8);
  block.tile = TILES.CRATE;
  block.hp = 30;
  const foe2 = createCreature('goblin', 9, 8);
  w.addActor(foe2);
  foe2.world = w;
  hero.x = 5;
  hero.y = 8;
  hero.z = 0;
  const crateHp = block.hp;
  c.castSpell(hero, SPELLS.throwingKnife, 11, 8);
  check('ящик останавливает нож', foe2.hp === foe2.maxHp && block.hp < crateHp);
}

// ---- 10) Белая зона: Core-контур (buildZoneOutline), как в Blazor ----
console.log('10) Контур зоны хода (ruleCore)');
{
  const { UI } = await import('../js/ui.js');
  const { buildZoneOutline } = await import('../js/zoneOutline.js');
  const { createHero, createCreature } = await import('../js/actors.js');
  const w = new World(STARTER_MAP);
  const canvas = { clientWidth: 500, clientHeight: 400, style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: 400 }), getContext: () => ({ setTransform() {} }) };
  const u = new UI(canvas, {}, { getPlayer: () => null });
  u.setWorld(w);
  w.addActor(createHero('mage', 7, 7));
  w.addActor(createCreature('goblin', 8, 7));
  const budget = 4;
  const PAD = 0.85;
  const disks = [{ x: 7, y: 7, r: budget + PAD }];
  const holes = [{ x: 8, y: 7, kind: 'circle', r: 0.35 }];
  const loops = buildZoneOutline(disks, holes);
  const zone = {
    type: 'poly', ruleCore: true, disks, holes, loops, holeR: 0.62,
    contains: (px, py) => {
      let m = -Infinity;
      for (const d of disks) { const v = d.r - Math.hypot(px - d.x, py - d.y); if (v > m) m = v; }
      if (m <= 0) return false;
      if (Math.hypot(px - 8, py - 7) < 0.35) return false;
      return true;
    },
  };
  u._externalZone = true;
  u.moveZone = zone;
  u.view._syncMoveHighlight(zone, ['7,7', '8,8'], [], [], { externalZone: true });
  const drawn = u.view._moveHlLoops || [];
  check('внешний контур + дырка', drawn.length >= 2);
  check('нет обрывков (все ≥ 10 точек)', drawn.every((l) => l.length >= 10));
  const inside = (px, py) => {
    let c = 0;
    for (const pts of drawn) {
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n];
        if ((y1 > py) !== (y2 > py) && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1) c++;
      }
    }
    return c % 2 === 1;
  };
  check('герой внутри линии', inside(7, 7));
  check('враг в дырке', !inside(8, 7));
}

console.log(failed === 0 ? '\nТЕСТЫ МЕХАНИК ПРОЙДЕНЫ ✔' : `\nОшибок: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
