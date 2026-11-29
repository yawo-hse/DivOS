// Тесты по ключевым механикам DivOS: комбо, статусы, урон, конфигурация, DM-протокол
import { World } from '../js/world.js';
import { Combat } from '../js/combat.js';
import { DM } from '../js/dm.js';
import { createHero, createCreature } from '../js/actors.js';
import {
  COMBOS, getCombo, SPELLS, STATUSES, ELEMENTS, TILES, CLASSES, STARTER_MAP,
} from '../js/config.js';
import {
  resolveCombo, applySpellToTile, applyStatus, computeDamage, tickStatuses, makeField,
} from '../js/physics.js';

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

console.log(failed === 0 ? '\nТЕСТЫ МЕХАНИК ПРОЙДЕНЫ ✔' : `\nОшибок: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
