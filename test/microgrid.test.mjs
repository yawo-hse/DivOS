// Тесты микро-сетки 3×3 («невидимая сетка», уровень 2):
// примитивы, конвертации, квантование точки, расстояния в метрах,
// микро-позиции актёров, движение и сериализация.
import {
  MICRO, MICRO_STEP_M, toMicro, microAt, cellOfMicro, cellOf, inCellIndex,
  microToBoard, microToBoardPoint, quantizeMicroInCell, clampMicroInCell, distMicro, distMeters,
} from '../js/microgrid.js';
import { World } from '../js/world.js';
import { Combat } from '../js/combat.js';
import { createHero, createCreature } from '../js/actors.js';
import { STARTER_MAP, TILES, SLAM } from '../js/config.js';
import { resolveSlam } from '../js/physics.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

console.log('1) Примитивы микро-сетки');
check('MICRO = 3', MICRO === 3);
check('MICRO_STEP_M = 1/3', near(MICRO_STEP_M, 1 / 3));

console.log('2) Конвертации клетка ↔ микро');
check('toMicro(2,3) → mx=7, my=10', toMicro(2, 3).mx === 7 && toMicro(2, 3).my === 10);
check('toMicro(0,0) → (1,1) — центр клетки', toMicro(0, 0).mx === 1 && toMicro(0, 0).my === 1);
check('microAt(5,5,0,2) → (15,17)', microAt(5, 5, 0, 2).mx === 15 && microAt(5, 5, 0, 2).my === 17);
check('microAt клампит индексы в 0..2', microAt(5, 5, -4, 9).mx === 15 && microAt(5, 5, -4, 9).my === 17);
check('cellOfMicro(7) = 2', cellOfMicro(7) === 2);
check('cellOfMicro(8) = 2 (последний узел клетки)', cellOfMicro(8) === 2);
// Единая сетка (2026-12-25): клетка = round(board) — тайл [c−½, c+½), там меш.
// Узлы 3c..3c+2 (c−⅓, c, c+⅓) — клетка c; прежний floor отдавал 3c соседу слева.
check('cellOfMicro(6) = 2 (board 5/3 — западный узел клетки 2)', cellOfMicro(6) === 2);
check('cellOfMicro(9) = 3 (board 8/3 — западный узел клетки 3)', cellOfMicro(9) === 3);
check('cellOf(9,6) → {x:3,y:2} (board 8/3, 5/3)', cellOf(9, 6).x === 3 && cellOf(9, 6).y === 2);
check('узлы microAt(c, ·) — все в клетке c', [0, 1, 2].every((i) => cellOfMicro(microAt(4, 4, i, i).mx) === 4));
check('inCellIndex(9) = 0', inCellIndex(9) === 0);
check('inCellIndex(10) = 1 (центр)', inCellIndex(10) === 1);
check('inCellIndex(11) = 2', inCellIndex(11) === 2);
check('inCellIndex отрицательных — корректен', inCellIndex(-1) === 2 && cellOfMicro(-3) === -1);

console.log('3) Микро-узел → дробная точка поля');
check('microToBoard(7) = 2 (центр клетки)', near(microToBoard(7), 2));
check('microToBoard(6) = 5/3 (западный край)', near(microToBoard(6), 2 - 1 / 3));
check('microToBoard(8) = 7/3 (восточный край)', near(microToBoard(8), 2 + 1 / 3));
const bp = microToBoardPoint(9, 12);
check('microToBoardPoint(9,12) → (8/3, 11/3)', near(bp.fx, 8 / 3) && near(bp.fy, 11 / 3));

console.log('4) Квантование точки в узел клетки');
check('точка-центр → центральный узел', (() => {
  const n = quantizeMicroInCell(5, 5, 5, 5);
  return n.mx === 16 && n.my === 16;
})());
check('точка +0.4 клетки → узел ix=2', quantizeMicroInCell(5, 5, 5.4, 5).mx === 17);
check('точка -0.2 клетки → узел ix=0', quantizeMicroInCell(5, 5, 4.8, 5).mx === 15);
check('точка за границей клетки клампится в край клетки', quantizeMicroInCell(5, 5, 6.2, 3.7).mx === 17 && quantizeMicroInCell(5, 5, 6.2, 3.7).my === 15);
check('квантование симметрично: ±0.18 → зеркальные узлы', (() => {
  const a = quantizeMicroInCell(2, 2, 2 - 0.18, 2 + 0.18);
  const b = quantizeMicroInCell(2, 2, 2 + 0.18, 2 - 0.18);
  return a.mx === 6 && a.my === 8 && b.mx === 8 && b.my === 6;
})());

console.log('4b) Непрерывная посадка: clampMicroInCell (без квантования)');
{
  const c = clampMicroInCell(5, 5, 5.3, 4.7); // тайл 5 = [4.5, 5.5)
  check('точка внутри клетки → точная дробная микро-позиция',
    Math.abs(c.mx - (5.3 * 3 + 1)) < 1e-9 && Math.abs(c.my - (4.7 * 3 + 1)) < 1e-9);
  const w = clampMicroInCell(5, 5, 4.2, 4.3); // за западной/северной границей тайла [4.5, 5.5)
  check('клик за границей клампится в край тайла (fx → 4.5+ε)',
    w.mx > 14.5 && w.mx < 14.51 && w.my > 14.5 && w.my < 14.51
    && cellOf(w.mx, w.my).x === 5 && cellOf(w.mx, w.my).y === 5);
  const e = clampMicroInCell(5, 5, 6.5, 6.5); // глубоко за СВ границей
  check('далёкий клик клампится в СВ угол тайла (fx → 5.5−ε)',
    e.mx > 17.49 && e.mx < 17.5 && e.my > 17.49 && e.my < 17.5
    && cellOf(e.mx, e.my).x === 5 && cellOf(e.mx, e.my).y === 5);
  const center = clampMicroInCell(5, 5, 5, 5);
  check('клик в центр клетки → точный центр (3x+1)', center.mx === 16 && center.my === 16);
}

console.log('5) Расстояния в микрошагах и метрах');
check('соседние клетки по центрам = 1 м', near(distMeters(7, 7, 10, 7), 1));
check('диагональ соседних клеток = √2 м', near(distMeters(7, 7, 10, 10), Math.sqrt(2)));
check('крайние узлы соседних клеток = 1/3 м', near(distMeters(8, 8, 9, 8), 1 / 3));
check('distMicro в микрошагах', near(distMicro(7, 7, 10, 7), 3) && near(distMicro(0, 0, 0, 4), 4));
check('внутри клетки максимум = 2·√2/3 м', near(distMeters(9, 9, 11, 11), (2 * Math.SQRT2) / 3));

console.log('6) Круговой обход: узел → точка → узел');
check('round-trip внутри клетки', (() => {
  for (let ix = 0; ix < MICRO; ix++) {
    for (let iy = 0; iy < MICRO; iy++) {
      const n = microAt(4, 4, ix, iy);
      const p = microToBoardPoint(n.mx, n.my);
      const back = quantizeMicroInCell(4, 4, p.fx, p.fy);
      if (back.mx !== n.mx || back.my !== n.my) return false;
    }
  }
  return true;
})());

console.log('7) Микро-позиции актёров');
const world = new World(STARTER_MAP);
const hero = world.addActor(createHero('mage', 10, 12));
hero.world = world;
check('спавн — центральный узел клетки', hero.mx === 10 * MICRO + 1 && hero.my === 12 * MICRO + 1);
check('якорная клетка синхронна с микро-позицией', cellOf(hero.mx, hero.my).x === hero.x && cellOf(hero.mx, hero.my).y === hero.y);
check('renderPos в покое — дробная позиция узла', (() => {
  const p = hero.renderPos();
  return Math.abs(p.x - 10) < 1e-9 && Math.abs(p.y - 12) < 1e-9;
})());
hero.moveToMicro(10 * MICRO + 2, 12 * MICRO + 1); // узел к востоку от центра, та же строка
check('сдвиг внутри клетки не меняет якорь', hero.x === 10 && hero.y === 12 && hero.mx === 32 && hero.my === 37);
hero._movePath = null; // закончить анимацию сдвига — проверяем покой
check('renderPos после сдвига — 10⅓, 12', (() => {
  const p = hero.renderPos();
  return Math.abs(p.x - (10 + 1 / 3)) < 1e-9 && Math.abs(p.y - 12) < 1e-9;
})());
hero.moveTo(11, 12, world); // обычный ход — посадка в центр
check('moveTo садит в центр новой клетки', hero.x === 11 && hero.y === 12 && hero.mx === 34 && hero.my === 37);
check('расстояние центров соседей = 1 м', Math.abs(distMeters(34, 37, 31, 37) - 1) < 1e-9);
const foe = world.addActor(createCreature('goblin', 13, 12));
foe.world = world;
check('враги спавнятся в центрах своих клеток', foe.mx === 40 && foe.my === 37);
check('занятость клеток работает по якорям: actorAt находит врага', world.actorAt(13, 12) === foe && !world.actorAt(10, 12));
check('соседние по якорям — микро-расстояние тоже ~1 м', Math.abs(distMeters(hero.mx, hero.my, foe.mx, foe.my) - 2) < 1e-9);
const s = hero.serialize();
check('serialize содержит mx/my', s.mx === hero.mx && s.my === hero.my);
hero.moveToMicro(11 * MICRO, 12 * MICRO + 2); // угол клетки
check('после сдвига serialize отражает узел', hero.serialize().mx === 33 && hero.serialize().my === 38);

console.log('8) Движение в точку: клик → непрерывная посадка (уровень 2.1)');
const toasts = [];
// ui-стаб: toast записывается, остальные методы — no-op (как в mechanics.test.mjs).
const uiStub = new Proxy({ toast: (m) => toasts.push(m) }, { get: (t, k) => (k in t ? t[k] : () => {}) });
const w2 = new World(STARTER_MAP);
const hero2 = w2.addActor(createHero('mage', 10, 12));
hero2.world = w2;
const combat = new Combat(w2, uiStub);
hero2.ap = 3;
combat.doMove(hero2, 9, 12, 9.3, 12.4); // клик в СЗ-четверть клетки (9,12)
// Непрерывная посадка: mx = 9.3*3+1 = 28.9 (узел был бы 29 — регрессия к квантованию).
check('клик садит героя В ТОЧКУ клика, а не в узел',
  hero2.x === 9 && hero2.y === 12 && Math.abs(hero2.mx - 28.9) < 1e-9 && Math.abs(hero2.my - 38.2) < 1e-9);
check('точечный ход тратит 1 AP', hero2.ap === 2);
combat.cancelPendingAction();
combat.doMove(hero2, 10, 12); // ИИ/внутренний вызов без точки — центр
check('без точки — посадка в центр клетки', hero2.x === 10 && hero2.y === 12 && hero2.mx === 31 && hero2.my === 37);
combat.cancelPendingAction();
combat.doMove(hero2, 10, 12, 10.3, 12); // клик в свою же клетку, восточнее центра
check('микро-сдвиг внутри своей клетки: якорь не меняется',
  hero2.x === 10 && hero2.y === 12 && Math.abs(hero2.mx - 31.9) < 1e-9 && hero2.my === 37);
check('микро-сдвиг тратит 1 AP', hero2.ap === 0);
combat.cancelPendingAction();
const apBefore = hero2.ap;
combat.doMove(hero2, 10, 12, 10.3, 12); // тот же узел — нет хода
check('клик в свой узел — без хода и без траты AP', hero2.ap === apBefore && toasts.some((t) => t.includes('Уже')));
combat.cancelPendingAction();

console.log('9) Зоны заклинаний в точку');
const byKey = (tiles) => tiles.map((t) => `${t.x},${t.y}`).sort().join(' ');
check('клик в центр клетки = старый ромб tilesInRadius', byKey(w2.tilesInRadius(10, 12, 1)) === byKey(w2.tilesInRadiusAt(10, 12, 1)));
const east = w2.tilesInRadiusAt(10.4, 12, 1);
check('клик к востоку от центра — западный край срезан', byKey(east) === '10,11 10,12 10,13 11,11 11,12 11,13' && east.length === 6);
const zoneSpell = { shape: 'zone', radius: 1, name: 'Тест-зона' };
check('shapeTiles зоны от точки — 6 клеток', combat.shapeTiles(hero2, zoneSpell, 10, 12, 10.4, 12).length === 6);
check('shapeTiles без точки (ИИ) — старые 9 клеток', combat.shapeTiles(hero2, zoneSpell, 10, 12).length === 9);

console.log('10) Отбрасывание: непрерывный полёт микрошагами');
const kbWorld = new World(STARTER_MAP);
const setWall = (x, y) => {
  const t = kbWorld.get(x, y);
  t.tile = TILES.STONE; t.id = TILES.STONE.id; t.destroyed = false; t.hp = 0;
};
const mkGob = (x, y) => {
  const g = createCreature('goblin', x, y);
  g.world = kbWorld;
  kbWorld.addActor(g);
  return g;
};
const free = mkGob(2, 1);
const freeRes = free.knockback(1, 0, 2);
check('свободный полёт: steps=2, stepsMicro=6', freeRes.steps === 2 && freeRes.stepsMicro === 6);
check('свободный полёт: from/to — центры клеток в метрах', Math.abs(freeRes.from.x - 2) < 1e-9 && Math.abs(freeRes.to.x - 4) < 1e-9);
check('свободный полёт: impact=0 (весь импульс в полёт)', freeRes.impact === 0 && freeRes.blockedBy === null);

setWall(7, 3);
const pressed = mkGob(6, 3);
const pressRes = pressed.knockback(1, 0, 2);
check('стена: прижат к границе (to = 6⅔ м), якорь клетки 6',
  Math.abs(pressRes.to.x - (6 + 2 / 3)) < 1e-9 && pressed.x === 6);
check('стена: импульс не сожжён сдвигом внутри клетки (impact=2)', pressRes.impact === 2);
check('стена: расстояние полёта = ⅔ м', Math.abs(pressRes.steps - 2 / 3) < 1e-9);

setWall(6, 5);
const partial = mkGob(3, 5);
const partRes = partial.knockback(1, 0, 3);
check('частичный полёт: прижат к стене на 5⅔ м, steps=2⅔',
  Math.abs(partRes.to.x - (5 + 2 / 3)) < 1e-9 && Math.abs(partRes.steps - 8 / 3) < 1e-9);
check('частичный полёт: impact=1 (как старое remaining)', partRes.impact === 1);

const blocker = mkGob(10, 5);
const pushed = mkGob(8, 5);
const actRes = pushed.knockback(1, 0, 3);
check('преграда-актёр: блок в границе его клетки (9⅔ м)',
  actRes.blockedBy === 'actor' && actRes.obstacle.actor === blocker && Math.abs(actRes.steps - 5 / 3) < 1e-9 && actRes.impact === 2);

const stale = mkGob(2, 11);
stale.x = 4; stale.y = 11; // прямой сдвиг клетки без микро-позиции
const staleRes = stale.knockback(1, 0, 1);
check('рассинхрон x/y ↔ mx/my самовосстанавливается: полёт от центра клетки',
  Math.abs(staleRes.from.x - 4) < 1e-9 && Math.abs(staleRes.to.x - 5) < 1e-9);

// Слэм: пайлоад рагдолла — дробные from/to в метрах, импульс прежний
setWall(6, 9);
const slamGob = mkGob(3, 9);
const slamRes = slamGob.knockback(1, 0, 3);
const ctx = { world: kbWorld, log: () => {} };
resolveSlam(ctx, slamGob, slamRes);
const payload = slamGob.anim.ragdoll;
check('слэм-пайлоад: from=3 м, to=5⅔ м (непрерывный полёт)',
  Math.abs(payload.from.x - 3) < 1e-9 && Math.abs(payload.to.x - (5 + 2 / 3)) < 1e-9);
check('слэм-пайлоад: remaining=1 — тюнинг прежний', payload.remaining === 1);
check('слэм-пайлоад: направление удара', payload.dir.x === 1 && payload.dir.y === 0);
check('слэм о стену: стан сохраняется при impact≥2', (() => {
  setWall(6, 12);
  const hard = mkGob(5, 12); // стена вплотную — импульс не израсходован
  resolveSlam(ctx, hard, hard.knockback(1, 0, 2));
  return hard.statuses.has('stun');
})());


// ---- Зона хода в метрах пути (2.2) ----
{
  const OPEN = Array.from({ length: 14 }, (_, y) => (y === 0 || y === 13) ? '1'.repeat(14) : '1' + '.'.repeat(12) + '1');
  const w = new World(OPEN);
  const hero = w.addActor(createHero('mage', 7, 7));
  hero.world = w;
  check('зона 2.2: бюджет героя = movePerAp метров', hero.movePerAp === 4);
  const res = w.reachableMeters(7, 7, 4);
  check('метры: (11,7) = 4 м — в зоне', Math.abs(res.dist.get('11,7') - 4) < 1e-6);
  check('метры: (10,9) = 2√2+1 ≈ 3.83 — в зоне', Math.abs(res.dist.get('10,9') - (2 * Math.SQRT2 + 1)) < 1e-6);
  check('метры: (11,8) = √17 ≈ 4.12 — НЕ в зоне', !res.dist.has('11,8'));
  const zone = w.moveZone(7, 7, 4, 7, 7);
  check('круг: открытая площадка → circle, r = 4.72', zone.type === 'circle' && Math.abs(zone.r - 4.72) < 1e-9);
  const foe = w.addActor(createCreature('goblin', 8, 7));
  foe.world = w;
  const res2 = w.reachableMeters(7, 7, 4);
  check('враг: (9,7) обходом = 4 м (диагональ через угол врага режется)', Math.abs(res2.dist.get('9,7') - 4) < 1e-6);
  check('враг: (10,7) больше не достижим за 4 м', !res2.dist.has('10,7'));
  check('враг рядом → cells (legacy JS mirror для combat.js)', w.moveZone(7, 7, 4, 7, 7).type === 'cells');
  // Валидация клика = визуал (круг): вне — отказ с тостом, внутри — ход
  const w2 = new World(OPEN);
  const hero2 = w2.addActor(createHero('mage', 7, 7));
  hero2.world = w2;
  let toasts = 0;
  const uiStub2 = { toast: () => toasts++, addLog() {}, refresh() {}, renderLog() {}, floatDamage() {}, flashActor() {}, castEffect() {}, onActorDeath() {}, setTargeting() {}, endPlayerTurn: async () => {} };
  const combat = new Combat(w2, uiStub2);
  combat.suppressTurnEnd = true;
  hero2.ap = 3;
  combat.clickMoveOrAttack(hero2, 12, 7, 12, 7); // 5 м > r=4.5
  check('клик вне круга: герой стоит, тост «Слишком далеко»', hero2.x === 7 && hero2.y === 7 && toasts === 1 && !hero2._movePath);
  combat.clickMoveOrAttack(hero2, 10, 7, 10, 7); // 3 м ≤ 4.5
  check('клик в круге: герой идёт (путь есть)', !!hero2._movePath);
}
if (failed === 0) {
  console.log('ТЕСТЫ МИКРО-СЕТКИ ПРОЙДЕНЫ ✔');
  process.exit(0);
} else {
  console.error(`ОШИБКА: ${failed} проверок не прошли`);
  process.exit(1);
}
