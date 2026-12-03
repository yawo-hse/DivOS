// Тесты редактора карты (mapEditor.js).
// Проверяет: создание, set/get тайлов, resize, спавны, сериализация.
import {
  MapData, mapFromString, TILE_CHARS, ENEMY_TEMPLATES, validateMap, buildWorldFromMap,
} from '../js/mapEditor.js';
import { createHero } from '../js/actors.js';

let ok = 0, bad = 0;
function expect(cond, msg) {
  if (cond) { ok++; }
  else { bad++; console.error(`  FAIL: ${msg}`); }
}

// 1. Создание карты 10×8: края — камень, центр — пол.
const map = new MapData(10, 8);
expect(map.w === 10, 'ширина 10');
expect(map.h === 8, 'высота 8');
expect(map.getTile(0, 0) === '#', 'угол (0,0) — камень');
expect(map.getTile(5, 4) === '.', 'центр (5,4) — пол');

// 2. setTile устанавливает символ.
expect(map.setTile(3, 3, '~'), 'setTile ~ в (3,3)');
expect(map.getTile(3, 3) === '~', 'getTile(3,3) должен быть ~');

// 3. setTile отклоняет невалидный символ.
expect(!map.setTile(3, 3, 'X'), 'setTile X должен отклонить');
expect(!map.setTile(-1, 0, '.'), 'setTile вне границ должен отклонить');

// 4. Все валидные символы принимаются.
for (const ch of TILE_CHARS) {
  expect(map.setTile(5, 5, ch), `setTile '${ch}' должен пройти`);
}

// 5. resize сохраняет существующие тайлы.
const map2 = new MapData(6, 4);
map2.setTile(2, 1, 'c');
map2.resize(8, 6);
expect(map2.w === 8, 'resize: ширина 8');
expect(map2.h === 6, 'resize: высота 6');
expect(map2.getTile(2, 1) === 'c', 'resize: тайл c в (2,1) сохранён');
expect(map2.getTile(7, 5) === '#', 'resize: новый угол — камень');

// 6. Спавн героя.
const map3 = new MapData(10, 8);
expect(map3.setHeroSpawn(5, 4), 'setHeroSpawn(5,4)');
expect(map3.heroSpawn.x === 5 && map3.heroSpawn.y === 4, 'heroSpawn сохранён');
expect(!map3.setHeroSpawn(0, 0), 'setHeroSpawn на стене отклонён');
expect(!map3.setHeroSpawn(9, 7), 'setHeroSpawn на границе отклонён');

// 7. Спавн врагов.
expect(map3.addEnemySpawn('goblin', 2, 3), 'addEnemySpawn goblin(2,3)');
expect(map3.addEnemySpawn('slime', 7, 5), 'addEnemySpawn slime(7,5)');
expect(map3.enemySpawns.length === 2, '2 спавна врагов');
expect(!map3.addEnemySpawn('dragon', 3, 3), 'addEnemySpawn dragon отклонён');
expect(!map3.addEnemySpawn('goblin', 0, 0), 'addEnemySpawn на стене отклонён');
expect(map3.removeEnemySpawn(0), 'removeEnemySpawn(0)');
expect(map3.enemySpawns.length === 1, '1 спавн после удаления');
expect(!map3.removeEnemySpawn(99), 'removeEnemySpawn(99) отклонён');

// 8. Сериализация и десериализация — round-trip.
const map4 = new MapData(12, 8);
map4.setTile(3, 2, '~');
map4.setTile(4, 2, 'o');
map4.setHeroSpawn(6, 4);
map4.addEnemySpawn('goblin', 2, 2);
map4.addEnemySpawn('archer', 9, 5);
const json = map4.serialize();
const map5 = MapData.deserialize(json);
expect(map5.w === 12, 'deserialize: ширина 12');
expect(map5.h === 8, 'deserialize: высота 8');
expect(map5.getTile(3, 2) === '~', 'deserialize: тайл ~ в (3,2)');
expect(map5.getTile(4, 2) === 'o', 'deserialize: тайл o в (4,2)');
expect(map5.heroSpawn.x === 6 && map5.heroSpawn.y === 4, 'deserialize: heroSpawn');
expect(map5.enemySpawns.length === 2, 'deserialize: 2 спавна');
expect(map5.enemySpawns[0].template === 'goblin', 'deserialize: goblin');

// 9. mapFromString парсит массив строк.
const map6 = mapFromString(['########', '#......#', '########']);
expect(map6.w === 8, 'mapFromString: ширина 8');
expect(map6.h === 3, 'mapFromString: высота 3');
expect(map6.getTile(0, 0) === '#', 'mapFromString: угол #');
expect(map6.getTile(1, 1) === '.', 'mapFromString: центр .');

// 10. toMapRows возвращает массив строк.
const rows = map6.toMapRows();
expect(Array.isArray(rows), 'toMapRows возвращает массив');
expect(rows.length === 3, 'toMapRows: 3 строки');
expect(rows[0] === '########', 'toMapRows: первая строка');

// 11. Все шаблоны врагов валидны.
for (const tpl of ENEMY_TEMPLATES) {
  expect(map3.addEnemySpawn(tpl, 4, 4), `addEnemySpawn ${tpl} должен пройти`);
}

// 12. validateMap: ошибки и успех.
{
  const m1 = new MapData(12, 10); // нет спавнов
  const v1 = validateMap(m1);
  expect(!v1.ok, 'validateMap: карта без спавнов невалидна');
  expect(v1.errors.length >= 2, 'validateMap: две ошибки (герой, враги)');

  const m2 = new MapData(12, 10);
  expect(m2.setHeroSpawn(2, 2), 'setHeroSpawn (2,2)');
  expect(m2.addEnemySpawn('goblin', 5, 5), 'addEnemySpawn (5,5)');
  const v2 = validateMap(m2);
  expect(v2.ok, 'validateMap: карта с корректными спавнами валидна: ' + JSON.stringify(v2.errors));

  // Спавн на стене
  m2.setHeroSpawn(1, 1); // (1,1) — рамка-камень? нет: рамка 0 и w-1; (1,1) — пол.
  const m3 = new MapData(12, 10);
  m3.setTile(3, 3, '#');
  m3.setHeroSpawn(3, 3);
  m3.addEnemySpawn('goblin', 5, 5);
  const v3 = validateMap(m3);
  expect(!v3.ok && v3.errors.some((e) => e.includes('Герой')), 'validateMap: герой на стене — ошибка');
}

// 13. buildWorldFromMap: мир собирается, актёры на местах.
{
  const m = new MapData(14, 12);
  m.setHeroSpawn(2, 2);
  m.addEnemySpawn('goblin', 5, 5);
  m.addEnemySpawn('brute', 8, 6);
  const { world, hero, enemies } = buildWorldFromMap(m, 'mage', createHero);
  expect(world.w === 14 && world.h === 12, 'buildWorldFromMap: размер мира из карты');
  expect(hero != null && hero.x === 2 && hero.y === 2 && hero.isPlayer, 'buildWorldFromMap: герой на спавне');
  expect(enemies.length === 2, 'buildWorldFromMap: два врага');
  expect(world.actorAt(5, 5)?.template === 'goblin', 'buildWorldFromMap: гоблин в (5,5)');
  expect(world.actorAt(8, 6)?.template === 'brute', 'buildWorldFromMap: дикарь в (8,6)');
  for (const a of world.actors) {
    expect(a.world === world, 'buildWorldFromMap: world привязан ко всем актёрам');
  }
}

// 14. buildWorldFromMap: враг на стене пропускается (валидация не вызывалась).
{
  const m = new MapData(14, 12);
  m.setTile(5, 5, '#');
  m.setHeroSpawn(2, 2);
  m.addEnemySpawn('goblin', 5, 5);
  const { enemies } = buildWorldFromMap(m, 'warrior', createHero);
  expect(enemies.length === 0, 'buildWorldFromMap: спавн на стене пропущен');
}

if (bad === 0) {
  console.log(`  OK  mapEditor: ${ok} проверок, round-trip сохраняет данные`);
  console.log('ТЕСТЫ РЕДАКТОРА КАРТЫ ПРОЙДЕНЫ ✔');
  process.exit(0);
} else {
  console.error(`  FAIL: ${bad} ошибок из ${ok + bad} проверок`);
  process.exit(1);
}
