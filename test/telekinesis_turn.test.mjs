// Телекинез не имеет права запирать ход героя.
// Камера и мастер не смотрят на combat.busy — если флаг залип, клики по полю мертвы.
// Файл входит в test/run-all.mjs, его гоняет CI на каждый push/PR и деплой Pages.
import { World } from '../js/world.js';
import { Combat } from '../js/combat.js';
import { DM } from '../js/dm.js';
import { createHero, createCreature } from '../js/actors.js';
import { SPELLS, STARTER_MAP, TILES } from '../js/config.js';
import { ensurePropId } from '../js/props.js';
import { Ragdoll, slamAnimDurationMs } from '../js/ragdoll.js';
import * as THREE from '../js/vendor/three.module.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

function setup() {
  const ends = { n: 0, skippedBusy: 0 };
  let combat = null;
  const ui = {
    toast() {}, addDMMessage() {}, setDMStatus() {},
    flashActor() {}, floatDamage() {}, flashCombo() {},
    flashStatus() {}, castEffect() {}, onActorDeath() {},
    setTargeting() {}, refresh() {}, renderLog() {},
    renderHero() {}, renderSpells() {}, highlightMove() {},
    endPlayerTurn() {
      // Как Game.endPlayerTurn: повторный вход при busy молча теряется,
      // и если busy при этом некому снять — герой замирает навсегда.
      if (combat.busy || combat.over) { ends.skippedBusy++; return; }
      ends.n++;
    },
  };
  const w = new World(STARTER_MAP);
  const hero = createHero('warrior', 4, 4);
  hero.ap = 3;
  hero.mp = hero.maxMp;
  w.addActor(hero);
  hero.world = w;
  combat = new Combat(w, ui);
  return { w, c: combat, hero, ends, ui };
}

function castTelekinesis(c, hero, x, y) {
  c.selectSpell('telekinesis');
  c.handleClick(x, y);
}

console.log('1) Телекинез по врагу — ход сразу доступен');
{
  const { w, c, hero, ends } = setup();
  const foe = createCreature('goblin', 6, 4);
  foe.world = w;
  w.addActor(foe);
  castTelekinesis(c, hero, 6, 4);
  check('враг сдвинут', foe.x === 8 && foe.y === 4);
  check('АП потрачено одно', hero.ap === 2);
  check('busy снят синхронно, без ожидания слэма', c.busy === false);
  check('ход героя не завершился', ends.n === 0 && ends.skippedBusy === 0);
  hero.mp = hero.maxMp;
  c.selectSpell('telekinesis');
  check('заклинание можно выбрать снова', c.selectedSpell === 'telekinesis');
  c.cancelSpell();
  const x0 = hero.x;
  c.handleClick(3, 4);
  check('сразу после телекинеза герой шагает', hero.x === 3 && hero.x !== x0);
}

console.log('2) Слэм в стену и ящик — тот же контракт');
{
  const { w, c, hero, ends } = setup();
  const foe = createCreature('goblin', 6, 4);
  foe.world = w;
  foe.hp = 40;
  w.addActor(foe);
  const wall = w.get(8, 4);
  wall.id = TILES.STONE.id;
  wall.tile = TILES.STONE;
  const hp0 = foe.hp;
  castTelekinesis(c, hero, 6, 4);
  check('слэм: враг не прошёл сквозь стену', foe.x === 7);
  check('слэм: есть урон', foe.hp < hp0);
  check('слэм: busy снят', c.busy === false);
  check('слэм: ход не закрыт', ends.n === 0 && ends.skippedBusy === 0);
  c.handleClick(3, 4);
  check('слэм: следующий шаг проходит', hero.x === 3);
}

{
  const { w, c, hero, ends } = setup();
  const crate = w.get(6, 4);
  crate.id = TILES.CRATE.id;
  crate.tile = TILES.CRATE;
  crate.hp = TILES.CRATE.hp;
  ensurePropId(w, crate);
  castTelekinesis(c, hero, 6, 4);
  check('ящик уехал с клетки', w.get(6, 4).tile !== TILES.CRATE);
  check('ящик: busy снят', c.busy === false);
  check('ящик: ход не закрыт', ends.n === 0);
  c.handleClick(5, 4);
  check('ящик: герой занимает освободившуюся клетку', hero.x === 5 && hero.y === 4);
}

console.log('3) Отложенный таймер не запирает ход задним числом');
{
  const { w, c, hero, ends } = setup();
  const foe = createCreature('goblin', 6, 4);
  foe.world = w;
  w.addActor(foe);
  castTelekinesis(c, hero, 6, 4);
  await new Promise((r) => setTimeout(r, slamAnimDurationMs(3) + 50));
  check('после окна анимации busy всё ещё false', c.busy === false);
  check('таймер не вызвал конец хода', ends.n === 0 && ends.skippedBusy === 0);
  check('АП на месте', hero.ap === 2);
}

console.log('4) Последнее АП начинает ход врагов, а не глотает его');
{
  const { w, c, hero, ends } = setup();
  const foe = createCreature('goblin', 6, 4);
  foe.world = w;
  w.addActor(foe);
  hero.ap = 1;
  castTelekinesis(c, hero, 6, 4);
  check('конец хода вызван один раз', ends.n === 1);
  check('конец хода не отброшен из-за busy', ends.skippedBusy === 0);
  // Раунд ещё не вернул АП — это уже ход врагов. Снимаем busy, как это
  // делает Game в конце раунда, и проверяем, что герой снова играбелен.
  c.busy = false;
  hero.ap = 3;
  c.handleClick(3, 4);
  check('после раунда клик снова двигает героя', hero.x === 3);
}

console.log('5) Каст мастера и сломанный эффект не запирают героя');
{
  const { w, c, hero, ends, ui } = setup();
  const foe = createCreature('goblin', 8, 4);
  foe.world = w;
  foe.mp = 20;
  foe.spells = ['telekinesis'];
  w.addActor(foe);
  const victim = createCreature('slime', 6, 4);
  victim.world = w;
  w.addActor(victim);
  const dm = new DM(w, c, ui);
  await dm.applyActions([{ type: 'cast', who: foe.id, spell: 'telekinesis', x: 6, y: 4 }], hero);
  check('каст NPC не включает busy', c.busy === false);
  check('каст NPC не завершает ход героя', ends.n === 0 && ends.skippedBusy === 0);
  check('герой всё ещё выбирает заклинание', (c.selectSpell('telekinesis'), c.selectedSpell === 'telekinesis'));
  c.cancelSpell();

  ui.castEffect = () => { throw new Error('эффект сломался'); };
  const ap = hero.ap;
  const errLog = console.error;
  console.error = () => {};
  try {
    castTelekinesis(c, hero, 6, 4);
  } finally {
    console.error = errLog;
  }
  check('исключение в эффекте не оставляет busy', c.busy === false);
  check('исключение не съедает конец хода', ends.skippedBusy === 0);
  check('АП после своего каста уменьшилось', hero.ap === ap - 1);
}

console.log('6) Ragdoll с битым импульсом заканчивается');
{
  check('длительность слэма конечна', Number.isFinite(slamAnimDurationMs(Number.NaN)) && slamAnimDurationMs(2) < 2500);
  Ragdoll.clearAll();
  Ragdoll.init({
    cellPos: (x, y, lift = 0) => new THREE.Vector3(x, lift, y),
    obstacleHeightAt: () => 1.4,
    tileM: 1,
  });
  const group = new THREE.Group();
  group.add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.6, 0.3)));
  new THREE.Scene().add(group);
  group.position.set(0, 0.05, 0);
  group.updateMatrixWorld(true);
  const actor = {
    heightM: 1.35,
    anim: { ragdoll: { dir: { x: 1, y: 0 }, remaining: Number.NaN, from: { x: 0, y: 0 }, to: { x: 2, y: 0 } } },
  };
  check('битый ragdoll стартует', Ragdoll.syncActor(actor, group, new THREE.Vector3(2, 0.05, 0)) === true);
  Ragdoll.update(0);
  Ragdoll.update(Number.NaN);
  for (let i = 0; i < 120; i++) Ragdoll.update(1 / 60);
  check('битый ragdoll завершился и не держит кадр', !Ragdoll.activeFor(actor));
  Ragdoll.clearAll();
}

console.log(failed === 0 ? '\nТЕСТ ХОДА ПОСЛЕ ТЕЛЕКИНЕЗА ПРОЙДЕН ✔' : `\nОшибок: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
