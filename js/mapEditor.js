// =============================================================
// DivOS — редактор игровой карты.
// Чистый JS (без Three.js, без DOM) — тестируется в Node.
// Карта: двумерный массив символов (как STARTER_MAP в config.js).
// Тайлы: . floor, # stone, ~ water, o oil, c crate, b barrel,
//        * bush, i ice, = bridge, ^ crystal.
//
// В режиме разработчика игрок может нарисовать свою карту
// в редакторе и запустить на ней игру.
// =============================================================
import { World } from './world.js';
import { createCreature } from './actors.js';

/** Валидные символы тайлов. */
export const TILE_CHARS = '.#~ocb*i=^';

/** Валидные шаблоны врагов для расстановки в редакторе. */
export const ENEMY_TEMPLATES = ['goblin', 'archer', 'brute', 'mage_foe', 'slime'];

/**
 * Карта для редактора: сетка символов + точки спавна врагов.
 */
export class MapData {
  /**
   * @param {number} w — ширина (клетки)
   * @param {number} h — высота (клетки)
   */
  constructor(w, h) {
    this.w = w;
    this.h = h;
    // Заполняем полом, по краям — камень
    this.rows = [];
    for (let y = 0; y < h; y++) {
      let row = '';
      for (let x = 0; x < w; x++) {
        if (y === 0 || y === h - 1 || x === 0 || x === w - 1) row += '#';
        else row += '.';
      }
      this.rows.push(row);
    }
    // Спавны: герой и враги
    this.heroSpawn = null; // {x, y}
    this.enemySpawns = []; // [{template, x, y}]
  }

  /** Устанавливает тайл в клетке (x,y). */
  setTile(x, y, char) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return false;
    if (!TILE_CHARS.includes(char)) return false;
    const row = this.rows[y];
    this.rows[y] = row.substring(0, x) + char + row.substring(x + 1);
    return true;
  }

  /** Возвращает символ тайла в клетке (x,y). */
  getTile(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return '#';
    const row = this.rows[y];
    if (x >= row.length) return '#';
    return row[x];
  }

  /** Изменяет размер карты. Существующие тайлы сохраняются. */
  resize(newW, newH) {
    const newRows = [];
    for (let y = 0; y < newH; y++) {
      let row = '';
      const oldRow = y < this.h ? this.rows[y] : '';
      for (let x = 0; x < newW; x++) {
        if (y === 0 || y === newH - 1 || x === 0 || x === newW - 1) {
          row += '#';
        } else if (x < oldRow.length) {
          row += oldRow[x];
        } else {
          row += '.';
        }
      }
      newRows.push(row);
    }
    this.w = newW;
    this.h = newH;
    this.rows = newRows;
    // Чистим спавны, вышедшие за пределы
    if (this.heroSpawn) {
      if (this.heroSpawn.x >= newW - 1 || this.heroSpawn.y >= newH - 1 ||
          this.heroSpawn.x <= 0 || this.heroSpawn.y <= 0) {
        this.heroSpawn = null;
      }
    }
    this.enemySpawns = this.enemySpawns.filter(
      (s) => s.x > 0 && s.y > 0 && s.x < newW - 1 && s.y < newH - 1,
    );
  }

  /** Устанавливает точку спавна героя. */
  setHeroSpawn(x, y) {
    if (x <= 0 || y <= 0 || x >= this.w - 1 || y >= this.h - 1) return false;
    this.heroSpawn = { x, y };
    return true;
  }

  /** Добавляет точку спавна врага. */
  addEnemySpawn(template, x, y) {
    if (!ENEMY_TEMPLATES.includes(template)) return false;
    if (x <= 0 || y <= 0 || x >= this.w - 1 || y >= this.h - 1) return false;
    this.enemySpawns.push({ template, x, y });
    return true;
  }

  /** Удаляет точку спавна врага по индексу. */
  removeEnemySpawn(index) {
    if (index >= 0 && index < this.enemySpawns.length) {
      this.enemySpawns.splice(index, 1);
      return true;
    }
    return false;
  }

  /** Сериализует карту в JSON-строку. */
  serialize() {
    return JSON.stringify({
      w: this.w,
      h: this.h,
      rows: this.rows,
      heroSpawn: this.heroSpawn,
      enemySpawns: this.enemySpawns,
    });
  }

  /** Десериализует карту из JSON-строки. */
  static deserialize(json) {
    const d = JSON.parse(json);
    const map = new MapData(d.w, d.h);
    map.rows = d.rows;
    map.heroSpawn = d.heroSpawn || null;
    map.enemySpawns = d.enemySpawns || [];
    return map;
  }

  /** Возвращает карту как массив строк (формат STARTER_MAP). */
  toMapRows() {
    return [...this.rows];
  }
}

/**
 * Создаёт MapData из массива строк (как STARTER_MAP).
 * @param {string[]} rows
 * @returns {MapData}
 */
export function mapFromString(rows) {
  const h = rows.length;
  const w = h > 0 ? rows[0].length : 0;
  const map = new MapData(w, h);
  map.rows = [...rows];
  return map;
}

// ---- Запуск игры на карте из редактора ---------------------

/**
 * Валидация карты перед стартом: спавны на проходимых клетках,
 * герой один, враги есть. Возвращает { ok, errors: string[] }.
 * Проходимость проверяется настоящей World.canWalk (учитывает solid).
 */
export function validateMap(map) {
  const errors = [];
  if (!map.heroSpawn) errors.push('Не поставлена точка героя');
  if (!(map.enemySpawns || []).length) errors.push('Не поставлен ни один враг');
  // Прямоугольность строк
  for (let y = 0; y < map.h; y++) {
    if (map.rows[y].length !== map.w) errors.push('Строка ' + y + ': длина не равна ширине карты');
  }
  let world = null;
  try {
    world = new World(map.toMapRows());
  } catch (e) {
    errors.push('Карта не собирается: ' + (e?.message || e));
    return { ok: false, errors };
  }
  if (map.heroSpawn && !world.canWalk(map.heroSpawn.x, map.heroSpawn.y)) {
    errors.push('Герой стоит на непроходимой клетке (' + map.heroSpawn.x + ',' + map.heroSpawn.y + ')');
  }
  const seen = new Set();
  for (const s of map.enemySpawns || []) {
    const key = s.x + ',' + s.y;
    if (seen.has(key)) errors.push('Два врага в одной клетке (' + key + ')');
    seen.add(key);
    if (map.heroSpawn && s.x === map.heroSpawn.x && s.y === map.heroSpawn.y) {
      errors.push('Враг и герой в одной клетке (' + key + ')');
    }
    if (!world.canWalk(s.x, s.y)) {
      errors.push('Враг «' + s.template + '» на непроходимой клетке (' + s.x + ',' + s.y + ')');
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Собирает World из карты редактора и расставляет актёров.
 * heroClass — класс героя; makeHero(mapClass, x, y) — фабрика героя.
 * Возвращает { world, hero, enemies }. Клетки, ставшие непроходимыми,
 * пропускаются (спавн не размещается) — validateMap обычно ловит это раньше.
 */
export function buildWorldFromMap(map, heroClass = 'warrior', makeHero) {
  const world = new World(map.toMapRows());
  const hs = map.heroSpawn || { x: 1, y: 1 };
  const hero = makeHero
    ? makeHero(heroClass, hs.x, hs.y)
    : null;
  const enemies = [];
  for (const s of map.enemySpawns || []) {
    if (!world.canWalk(s.x, s.y)) continue;
    const c = createCreature(s.template, s.x, s.y);
    c.world = world;
    world.addActor(c);
    enemies.push(c);
  }
  for (const a of world.actors) a.world = world;
  return { world, hero, enemies };
}
