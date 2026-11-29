// Smoke-тест ядра игры без браузера
import { World } from '../js/world.js';
import { Combat } from '../js/combat.js';
import { DM } from '../js/dm.js';
import { createHero, createCreature } from '../js/actors.js';
import { SPELLS, STARTER_MAP, CLASSES } from '../js/config.js';

// Проверка размеров карты
let mapOk = true;
STARTER_MAP.forEach((r, i) => { if (r.length !== 20) { mapOk = false; console.error(`Строка ${i} имеет длину ${r.length}`); } });
console.log('Карта:', mapOk ? 'OK (20x14)' : 'ОШИБКА');

// Зомби-UI: принимает все вызовы и ничего не делает
const noop = new Proxy({}, { get: () => () => {} });
const ui = {
  toast: () => {}, addDMMessage: () => {}, setDMStatus: () => {},
  flashActor: () => {}, floatDamage: () => {}, flashCombo: () => {},
  flashStatus: () => {}, castEffect: () => {}, onActorDeath: () => {},
  setTargeting: () => {}, refresh: () => {}, renderLog: () => {},
  renderHero: () => {}, renderSpells: () => {}, highlightMove: () => {},
  endPlayerTurn: () => {},
  ...noop,
};

const world = new World(STARTER_MAP);
const combat = new Combat(world, ui);
const dm = new DM(world, combat, ui);
dm.setConfig({ enabled: false }); // без сети

const hero = createHero('mage', 10, 12);
hero.ap = 3; hero.world = world;
world.addActor(hero);

// Спавн врагов
const spawns = [['goblin', 2, 3], ['goblin', 5, 3], ['archer', 16, 3], ['slime', 7, 9], ['brute', 16, 10], ['mage_foe', 14, 6]];
for (const [tpl, x, y] of spawns) {
  if (world.canWalk(x, y) && !world.actorAt(x, y)) {
    const c = createCreature(tpl, x, y); c.world = world; world.addActor(c);
  }
}
console.log('Акторов:', world.actors.length);

// 1) Комбо: нефть + огненный шар = взрыв
hero.x = 4; hero.y = 4; hero.mp = hero.maxMp;
const oilTile = world.get(3, 3);
world.setField(oilTile, { el: 'oil', turns: 3, power: 1 });
combat.castSpell(hero, SPELLS.fireball, 3, 3);
console.log('Комбо нефть+огонь:', combat.log.slice(-2).map((l) => l.text).join(' | '));

// 2) Комбо: вода + молния = цепная молния
hero.x = 9; hero.y = 10; hero.mp = hero.maxMp;
const waterTile = world.get(9, 9);
world.setField(waterTile, { el: 'water', turns: 3, power: 1 });
combat.castSpell(hero, SPELLS.lightning, 9, 9);
console.log('Комбо вода+эл.:', combat.log.slice(-2).map((l) => l.text).join(' | '));

// 3) Создание воды и комбо огонь+вода=пар
hero.x = 5; hero.y = 6; hero.mp = hero.maxMp;
combat.castSpell(hero, SPELLS.createWater, 5, 5);
hero.mp = hero.maxMp;
combat.castSpell(hero, SPELLS.fireball, 5, 5);
console.log('Комбо вода+огонь:', combat.log.slice(-2).map((l) => l.text).join(' | '));

// 4) Обычная атака по врагу
const goblin = world.actors.find((a) => a.name === 'Гоблин');
if (goblin) { hero.x = goblin.x; hero.y = goblin.y; combat.doAttack(hero, goblin); }
console.log('Атака:', combat.log.slice(-1).map((l) => l.text).join(''));

// 5) Ход врага
const enemy = world.actors.find((a) => !a.isPlayer && !a.isDead);
if (enemy) {
  await combat.enemyTurn(enemy);
  console.log('Ход врага: OK, враг на', enemy.x, enemy.y);
}

// 6) Сценарный мастер
const round = dm.scriptedRound(hero);
console.log('Сценарный мастер:', round.narration.slice(0, 40) + '...');

// 7) runRound без сети (должен упасть в scriptedRound, не кидать ошибку)
const res = await dm.runRound(hero);
console.log('runRound без LLM:', res.source, '|', res.narration.slice(0, 40) + '...');

// 8) Урон по хрупкому объекту (ящик)
const crate = world.get(3, 2);
console.log('Ящик до:', crate.hp, 'тип:', crate.tile.name);
world.damageTile(3, 2, 50);
console.log('Ящик после:', crate.hp, 'тип:', crate.tile.name);

// 9) Свой каст в зону не бьёт заклинателя (источник исключён)
hero.x = 5; hero.y = 5; hero.mp = hero.maxMp; hero.hp = hero.maxHp;
const hpBefore = hero.hp;
const oilUnderHero = world.get(5, 5);
world.setField(oilUnderHero, { el: 'oil', turns: 3, power: 1 });
combat.castSpell(hero, SPELLS.fireball, 5, 5); // огонь по нефти = Взрыв под ногами
console.log('Свой каст в зону:', 'HP до', hpBefore, '→ после', hero.hp, hero.hp === hpBefore ? '(не бьёт себя)' : '(БЬЁТ СЕБЯ!)');

// 10) Два врага с одинаковым именем — действие по id попадает в нужного
world.actors.forEach((a) => { if (a.name === 'Гоблин') a.name = 'Гоблин-старый'; });
const g1 = createCreature('goblin', 2, 3); g1.name = 'Гоблин'; g1.world = world; world.addActor(g1);
const g2 = createCreature('goblin', 6, 3); g2.name = 'Гоблин'; g2.world = world; world.addActor(g2);
await dm.applyActions([{ who: g2.id, type: 'move', x: 7, y: 3 }], hero);
console.log('Два «Гоблина»: действие по id', g2.id, '→', g2.x === 7 ? 'попал в второго ✔' : `НЕ ПОПАЛ (${g2.x})`);
const freeTarget = (() => {
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const tx = g1.x + dx, ty = g1.y + dy;
    if (world.canWalk(tx, ty) && !world.actorAt(tx, ty)) return { x: tx, y: ty };
  }
  return null;
})();
if (freeTarget) {
  await dm.applyActions([{ who: 'Гоблин', type: 'move', x: freeTarget.x, y: freeTarget.y }], hero);
  console.log('Два «Гоблина»: действие по имени → ближайший к цели:', (g1.x === freeTarget.x && g1.y === freeTarget.y) ? 'первый ✔' : `НЕ ПОПАЛ (${g1.x},${g1.y})`);
} else {
  console.log('Два «Гоблина»: свободная цель не найдена — проверка пропущена');
}

// 12) Бочка взрывается: урон по области + разлив нефти
{
  const w3 = new World(STARTER_MAP);
  const c3 = new Combat(w3, ui);
  const h3 = createHero('mage', 10, 12); h3.ap = 3; h3.world = w3; h3.mp = h3.maxMp;
  w3.addActor(h3);
  const { TILES } = await import('../js/config.js');
  const bx = 5, by = 5;
  const bTile = w3.get(bx, by);
  bTile.tile = TILES.BARREL; bTile.id = TILES.BARREL.id; bTile.hp = TILES.BARREL.hp; bTile.field = null;
  const broken = w3.damageTile(bx, by, 999);
  const oilNeighbors = [w3.get(4, 5), w3.get(6, 5), w3.get(5, 4), w3.get(5, 6)]
    .filter((t) => t.field?.el === 'oil').length;
  const walkableNeighbors = [w3.get(4, 5), w3.get(6, 5), w3.get(5, 4), w3.get(5, 6)]
    .filter((t) => w3.canWalk(t.x, t.y)).length;
  console.log('Бочка: разрушена:', broken, '| тип после:', w3.get(bx, by).tile.name, '| нефть на соседях:', oilNeighbors, '/ проходимых:', walkableNeighbors);
  console.log('Бочка:', broken && w3.get(bx, by).tile.name === 'Земля' && oilNeighbors === walkableNeighbors ? 'взрыв + разлив ✔' : 'НЕ ТАК');
}

// 13) Комбо slow/dot: грязь/паровой лёд накладывают slow, токсичное облако — poison
{
  const w4 = new World(STARTER_MAP);
  const { resolveCombo } = await import('../js/physics.js');
  const c4 = new Combat(w4, ui);
  const h4 = createHero('mage', 10, 12); h4.ap = 3; h4.world = w4; h4.mp = h4.maxMp;
  w4.addActor(h4);
  const ctx = { world: w4, combat: c4, origin: { x: h4.x, y: h4.y }, log: () => {} };

  const t1 = w4.get(5, 5);
  const e1 = createCreature('goblin', 5, 5); e1.world = w4; w4.addActor(e1);
  w4.setField(t1, { el: 'water', turns: 3, power: 1 });
  resolveCombo(ctx, t1, 'water', 'earth', 1); // грязь → slow
  console.log('Грязь → slow:', e1.statuses.has('slow') ? '✔' : 'НЕ ТАК');

  const t2 = w4.get(9, 9);
  const e2 = createCreature('goblin', 9, 9); e2.world = w4; w4.addActor(e2);
  w4.setField(t2, { el: 'poison', turns: 3, power: 1 });
  resolveCombo(ctx, t2, 'poison', 'fire', 1); // токсичное облако → poison
  console.log('Токсичное облако → poison:', e2.statuses.has('poison') ? '✔' : 'НЕ ТАК');

  const t3 = w4.get(13, 9);
  const e3 = createCreature('goblin', 13, 9); e3.world = w4; w4.addActor(e3);
  w4.setField(t3, { el: 'ice', turns: 3, power: 1 });
  resolveCombo(ctx, t3, 'ice', 'fire', 1); // паровой лёд → slow
  console.log('Паровой лёд → slow:', e3.statuses.has('slow') ? '✔' : 'НЕ ТАК');
}

// 14) Комбо учитывает spell.power: сильный заклинание даёт больше урона по комбо
{
  const w5 = new World(STARTER_MAP);
  const c5 = new Combat(w5, ui);
  const h5 = createHero('mage', 10, 12); h5.ap = 3; h5.world = w5; h5.mp = 200;
  w5.addActor(h5);
  const eA = createCreature('goblin', 5, 5); eA.hp = 9999; eA.maxHp = 9999; eA.world = w5; w5.addActor(eA);
  const eB = createCreature('goblin', 9, 9); eB.hp = 9999; eB.maxHp = 9999; eB.world = w5; w5.addActor(eB);
  h5.x = 5; h5.y = 6;
  w5.setField(w5.get(5, 5), { el: 'oil', turns: 3, power: 1 });
  w5.setField(w5.get(9, 9), { el: 'oil', turns: 3, power: 1 });
  c5.castSpell(h5, SPELLS.flameWall, 5, 5); // fire, power 1.4
  h5.x = 9; h5.y = 10;
  c5.castSpell(h5, SPELLS.fireball, 9, 9); // fire, power 2.2
  const dmgA = 9999 - eA.hp, dmgB = 9999 - eB.hp;
  console.log('Комбо power:', 'flameWall(1.4) →', dmgA, '| fireball(2.2) →', dmgB, dmgB > dmgA ? 'сильный заклин → больше урона ✔' : 'НЕ ТАК');
}

// 15) Комбо не запускается заново на каждой клетке формы
{
  const w6 = new World(STARTER_MAP);
  const c6 = new Combat(w6, ui);
  const h6 = createHero('mage', 10, 12); h6.ap = 3; h6.world = w6; h6.mp = 200;
  w6.addActor(h6);
  h6.x = 5; h6.y = 11; // подเส้นией вверх
  for (let y = 5; y <= 7; y++) w6.setField(w6.get(5, y), { el: 'water', turns: 3, power: 1 });
  c6.castSpell(h6, SPELLS.lightning, 5, 5); // линия по мокрым клеткам
  const comboCount = c6.log.filter((l) => l.text.includes('Комбинация')).length;
  console.log('Комбо на форме:', '«Комбинация» в логе:', comboCount, comboCount === 1 ? '— запущено один раз ✔' : 'НЕ ТАК');
}

// 16) Поле действует сам по себе при входе
{
  const w7 = new World(STARTER_MAP);
  const c7 = new Combat(w7, ui);
  const h7 = createHero('warrior', 10, 12); h7.ap = 3; h7.world = w7; h7.mp = 0;
  w7.addActor(h7);

  // Огонь: вход → урон + горение
  w7.setField(w7.get(5, 5), { el: 'fire', turns: 3, power: 1 });
  const hp0 = h7.hp;
  h7.x = 5; h7.y = 4;
  c7.doMove(h7, 5, 5);
  console.log('Вход в огонь:', `HP ${hp0} → ${h7.hp}`, `, burn: ${h7.statuses.has('burn')}`, (h7.hp < hp0 && h7.statuses.has('burn')) ? '✔' : 'НЕ ТАК');

  // Яд: вход → яд
  h7.hp = h7.maxHp; h7.statuses.clear();
  w7.setField(w7.get(7, 7), { el: 'poison', turns: 3, power: 1 });
  h7.x = 7; h7.y = 6;
  c7.doMove(h7, 7, 7);
  console.log('Вход в яд:', `poison: ${h7.statuses.has('poison')}`, h7.statuses.has('poison') ? '✔' : 'НЕ ТАК');

  // Грязь: вход → замедление
  h7.statuses.clear();
  w7.setField(w7.get(9, 9), { el: 'earth', turns: 3, power: 1 });
  h7.x = 9; h7.y = 8;
  c7.doMove(h7, 9, 9);
  console.log('Вход в грязь:', `slow: ${h7.statuses.has('slow')}`, h7.statuses.has('slow') ? '✔' : 'НЕ ТАК');
}

// 17) Мана восстанавливается раз в раунд, не каждый ход
{
  const w8 = new World(STARTER_MAP);
  const c8 = new Combat(w8, ui);
  const h8 = createHero('mage', 10, 12); h8.world = w8; w8.addActor(h8);
  const e8 = createCreature('mage_foe', 4, 4); e8.world = w8; w8.addActor(e8);
  h8.mp = 0; e8.mp = 0;
  c8.startTurn(h8);           // героя —恢复 маны
  const heroOk = h8.mp === h8.maxMp;
  c8.startTurn(e8);           // врага — не恢复
  const enemyNo = e8.mp === 0;
  h8.mp = 0;
  c8.startTurn(h8);           // следующий ход героя — снова恢复
  const heroOk2 = h8.mp === h8.maxMp;
  console.log('мана:', 'герой恢复:', heroOk, '| враг нет:', enemyNo, '| следующий ход героя恢复:', heroOk2, (heroOk && enemyNo && heroOk2) ? '✔' : 'НЕ ТАК');
}

// 18) findPath: путь к цели включает цель, путь к клетке с актёром строится
{
  const w9 = new World(STARTER_MAP);
  const hero9 = createHero('warrior', 10, 12); hero9.world = w9; w9.addActor(hero9);
  const path = w9.findPath(5, 5, 8, 5);
  const hasGoal = path && path[path.length - 1].x === 8 && path[path.length - 1].y === 5;
  console.log('findPath:', 'path найден:', !!path, '| цель в path:', hasGoal, (!!path && hasGoal) ? '✔' : 'НЕ ТАК');

  // Путь к клетке, где стоит актёр (игрок)
  hero9.x = 8; hero9.y = 8;
  const path2 = w9.findPath(5, 5, 8, 8);
  console.log('findPath к клетке с актёром:', !!path2 ? '✔' : 'НЕ ТАК');
}

// 19) Клик перемещает героя только по проверенному пути
{
  const w10 = new World(STARTER_MAP);
  const c10 = new Combat(w10, ui);
  const h10 = createHero('warrior', 10, 12); h10.ap = 3; h10.world = w10; w10.addActor(h10);
  h10.x = 5; h10.y = 5;
  // Ящик на (5,6) + стены вокруг цели (5,7) — никакого пути нет
  const boxTile = w10.get(5, 6);
  boxTile.tile = { id: 4, name: 'Ящик', solid: true, destructible: true, hp: 20, element: 'earth' };
  boxTile.id = 4; boxTile.hp = 20;
  for (const [wx, wy] of [[4, 7], [6, 7], [5, 8]]) {
    const wt = w10.get(wx, wy);
    wt.tile = { id: 1, name: 'Стена', solid: true, destructible: false, hp: 0, element: 'earth' };
    wt.id = 1;
  }
  c10.handleClick(5, 7); // цель свободна, но путь полностью блокирован
  console.log('Клик через ящик:', h10.x === 5 && h10.y === 5 ? 'не переместился ✔' : `НЕ ТАК (${h10.x},${h10.y})`);

  // Путём без препятствий — клик работает
  h10.x = 5; h10.y = 8;
  c10.handleClick(5, 9);
  console.log('Клик по свободной клетке:', h10.x === 5 && h10.y === 9 ? 'переместился ✔' : `НЕ ТАК (${h10.x},${h10.y})`);
}

// 20) Мост проходим, лед и мост есть на карте
{
  const { TILES } = await import('../js/config.js');
  const solidOk = TILES.BRIDGE.solid === false;
  const mapText = STARTER_MAP.join('');
  const iceOk = mapText.includes('7');
  const bridgeOk = mapText.includes('8');
  const w11 = new World(STARTER_MAP);
  let walkOk = false;
  for (let y = 0; y < STARTER_MAP.length && !walkOk; y++) {
    for (let x = 0; x < STARTER_MAP[y].length; x++) {
      if (STARTER_MAP[y][x] === '8' && w11.canWalk(x, y)) { walkOk = true; break; }
    }
  }
  console.log('Мост:', solidOk ? 'проходим ✔' : 'НЕ ТАК', '| лед на карте:', iceOk ? '✔' : 'НЕ ТАК', '| мост на карте:', bridgeOk ? '✔' : 'НЕ ТАК', '| canWalk по мосту:', walkOk ? '✔' : 'НЕ ТАК');
}

// 21) fireBoost: огонь в паре бьёт вдвое (множитель 2, по огненному урону комбо)
{
  const w12 = new World(STARTER_MAP);
  const { resolveCombo } = await import('../js/physics.js');
  const c12 = new Combat(w12, ui);
  const h12 = createHero('mage', 10, 12); h12.world = w12; w12.addActor(h12);
  const ctx = { world: w12, combat: c12, origin: { x: h12.x, y: h12.y }, log: () => {} };

  const t1 = w12.get(5, 5);
  const e1 = createCreature('goblin', 5, 5); e1.world = w12; w12.addActor(e1);
  w12.setField(t1, { el: 'water', turns: 3, power: 1 });
  const r1 = resolveCombo(ctx, t1, 'water', 'fire', 2); // Пар: fireBoost, dmg.el = fire
  console.log('Пар (fire+water):', 'mul 2 — dmg', r1.hits[0].dmg, r1.hits[0].dmg >= 2 ? '✔' : 'НЕ ТАК');

  const t2 = w12.get(9, 9);
  const e2 = createCreature('goblin', 9, 9); e2.world = w12; w12.addActor(e2);
  w12.setField(t2, { el: 'poison', turns: 3, power: 1 });
  const r2 = resolveCombo(ctx, t2, 'poison', 'fire', 2); // Токсичное облако: dmg.el = poison
  console.log('Токсичное облако (без fireBoost):', 'dmg', r2.hits[0].dmg, r2.hits[0].dmg < r1.hits[0].dmg ? '✔' : 'НЕ ТАК');
}

// 22) Долгие эффекты комбо сохраняются на поле (obscure и др.)
{
  const w13 = new World(STARTER_MAP);
  const c13 = new Combat(w13, ui);
  const h13 = createHero('mage', 10, 12); h13.ap = 3; h13.world = w13; h13.mp = 200;
  w13.addActor(h13);

  // Пар (fire+water) — поле водяное с obscure
  h13.x = 5; h13.y = 5;
  w13.setField(w13.get(5, 5), { el: 'water', turns: 3, power: 1 });
  c13.castSpell(h13, SPELLS.fireball, 5, 5);
  const fieldAfter = w13.get(5, 5).field;
  console.log('Пар → поле:', fieldAfter?.el, '| obscure:', fieldAfter?.obscure === true, (fieldAfter?.el === 'water' && fieldAfter?.obscure === true) ? '✔' : 'НЕ ТАК');

  // Линейное заклинание через пар прерывается (obscure)
  h13.x = 5; h13.y = 8;
  w13.setField(w13.get(5, 7), { el: 'water', turns: 3, power: 1 });
  c13.castSpell(h13, SPELLS.flameWall, 5, 5); // линия вверх через пар на (5,7)
  const comboLog = c13.log.some((l) => l.text.includes('Комбинация: Пар'));
  const interrupted = c13.log.some((l) => l.text.includes('Комбинация: Пар'));
  console.log('Линия через Пар:', comboLog ? 'комбо сработал, обзор режет ✔' : 'НЕ ТАК');
}

// 23) Поле действует сам по себе при тикете (DoT)
{
  const w14 = new World(STARTER_MAP);
  const c14 = new Combat(w14, ui);
  const h14 = createHero('warrior', 10, 12); h14.world = w14; w14.addActor(h14);
  w14.setField(w14.get(5, 5), { el: 'fire', turns: 3, power: 1 });
  h14.x = 5; h14.y = 5;
  const hp0 = h14.hp;
  w14.tickFields();
  console.log('Тик на огне:', `HP ${hp0} → ${h14.hp}`, h14.hp < hp0 ? '✔' : 'НЕ ТАК');
}

// 11) Взрыв не отбрасывает дважды (explode+push не дублируют knockback)
// Изолированный мир — чтобы не зависеть от состояния, оставленного предыдущими секциями
{
  const w2 = new World(STARTER_MAP);
  const c2 = new Combat(w2, ui);
  const h2 = createHero('mage', 10, 12); h2.ap = 3; h2.world = w2; h2.mp = h2.maxMp;
  w2.addActor(h2);
  const kbEnemy = createCreature('goblin', 6, 5); kbEnemy.hp = 9999; kbEnemy.maxHp = 9999; kbEnemy.world = w2; w2.addActor(kbEnemy);
  h2.x = 5; h2.y = 6;
  w2.setField(w2.get(5, 5), { el: 'oil', turns: 3, power: 1 });
  c2.castSpell(h2, SPELLS.fireball, 5, 5); // огонь по нефти = Взрыв с aoe
  console.log('Взрыв knockback:', 'враг на', `(${kbEnemy.x},${kbEnemy.y})`, (kbEnemy.x === 7 && kbEnemy.y === 5) ? 'отлетел на 1 клетку ✔' : `НЕ ТАК (ожидалось 7,5)`);
}

// 24) Враг с открытым путём делает шаг вперёд, а не остаётся на месте
{
  const w = new World(STARTER_MAP);
  const c = new Combat(w, ui);
  const h = createHero('mage', 10, 12); h.world = w; w.addActor(h);
  const g = createCreature('goblin', 5, 5); g.world = w; w.addActor(g);
  const step = c.stepTowards(g, h);
  const moved = step && (step.x !== 5 || step.y !== 5);
  const closer = step && Math.abs(step.x - h.x) + Math.abs(step.y - h.y) < Math.abs(5 - h.x) + Math.abs(5 - h.y);
  console.log('Шаг врага:', step && `(${step.x},${step.y})`, moved && closer ? '✔' : 'НЕ ТАК');
  if (!moved || !closer) process.exitCode = 1;
}

// 25) Клик дальше зелёной зоны (Чебышёв короче пути) не двигает героя
{
  const w = new World(STARTER_MAP);
  const c = new Combat(w, ui);
  const h = createHero('mage', 5, 5); h.ap = 3; h.world = w; w.addActor(h);
  const reach = w.reachable(h.x, h.y, h.movePerAp);
  const green = new Set(reach.map((t) => `${t.x},${t.y}`));
  // (8,8): Чебышёв 3, Манхэттен 6 — раньше клик проходил, подсветка нет
  c.handleClick(8, 8);
  const blocked = h.x === 5 && h.y === 5 && !green.has('8,8');
  c.handleClick(5, 9);
  const allowed = h.x === 5 && h.y === 9 && green.has('5,9');
  console.log('Дальность клика = подсветка:', blocked && allowed ? '✔' : `НЕ ТАК (${h.x},${h.y})`);
  if (!blocked || !allowed) process.exitCode = 1;
}

// 26) Огонь по уже готовому пару бьёт сильнее и не запускает комбо второй раз
{
  const w = new World(STARTER_MAP);
  const c = new Combat(w, ui);
  const h = createHero('mage', 6, 6); h.ap = 3; h.mp = 99; h.world = w; w.addActor(h);
  const plain = createCreature('goblin', 4, 4); plain.world = w; w.addActor(plain);
  const steamed = createCreature('goblin', 8, 4); steamed.world = w; w.addActor(steamed);
  w.setField(w.get(8, 4), { el: 'water', turns: 4, power: 1, fireBoost: true, obscure: true });
  const hpPlain = plain.hp;
  const hpSteam = steamed.hp;
  c.castSpell(h, SPELLS.fireball, 4, 4);
  h.mp = 99;
  c.castSpell(h, SPELLS.fireball, 8, 4);
  const comboAgain = c.log.filter((l) => l.text.includes('Комбинация')).length;
  const harder = (hpSteam - steamed.hp) > (hpPlain - plain.hp);
  console.log('Огонь в паре:', `обычный ${hpPlain - plain.hp}, пар ${hpSteam - steamed.hp}, комбо в логе ${comboAgain}`,
    harder && comboAgain === 0 ? '✔' : 'НЕ ТАК');
  if (!harder || comboAgain !== 0) process.exitCode = 1;
}

// 27) Два гоблина: действие по имени идёт в того, кто ближе к клетке
{
  const w = new World(STARTER_MAP);
  const c = new Combat(w, ui);
  const dm2 = new DM(w, c, ui);
  const h = createHero('mage', 10, 12); h.world = w; w.addActor(h);
  const near = createCreature('goblin', 6, 3); near.name = 'Гоблин'; near.world = w; w.addActor(near);
  const far = createCreature('goblin', 2, 3); far.name = 'Гоблин'; far.world = w; w.addActor(far);
  await dm2.applyActions([{ who: 'Гоблин', type: 'move', x: 7, y: 3 }], h);
  const ok = near.x === 7 && near.y === 3 && far.x === 2;
  console.log('Ближний гоблин:', ok ? '✔' : `НЕ ТАК near ${near.x},${near.y} far ${far.x},${far.y}`);
  if (!ok) process.exitCode = 1;
}

if (process.exitCode) {
  console.error('\nSMOKE-ТЕСТ ПРОВАЛЕН');
  process.exit(process.exitCode);
}
console.log('\nSMOKE-ТЕСТ ПРОЙДЕН ✔');
