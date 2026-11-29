// =============================================================
// DivOS — мир: карта, клетки, поля, геометрия, поиск пути
// =============================================================
import { MAP_W, MAP_H, TILES } from './config.js';
import { applyStatus } from './physics.js';

export class World {
  constructor(map) {
    this.w = MAP_W;
    this.h = MAP_H;
    this.tiles = []; // [y][x] -> { id, x, y, field, hp, destroyed }
    this.actors = [];
    this.effects = []; // визгуальные эффекты (взрывы, удары)
    this._pathCache = null;
    this.load(map);
  }

  load(rows) {
    for (let y = 0; y < this.h; y++) {
      const row = [];
      const src = rows[y] || '1'.repeat(this.w);
      for (let x = 0; x < this.w; x++) {
        const ch = src[x] || '1';
        const id = CHAR_TILE[ch] ?? 0;
        row.push({
          x, y,
          id,
          tile: TILES[Object.keys(TILES).find((k) => TILES[k].id === id)],
          field: null,
          hp: TILES[Object.keys(TILES).find((k) => TILES[k].id === id)]?.hp ?? 0,
          destroyed: false,
          flash: 0,
        });
      }
      this.tiles.push(row);
    }
  }

  get(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
    return this.tiles[y][x];
  }

  // Проходимость: камень/ящик/бочка непроходимы, вода/нефть/лед — проходимы
  isSolid(x, y) {
    const t = this.get(x, y);
    if (!t || t.destroyed) return true;
    return !!t.tile?.solid;
  }

  canWalk(x, y) {
    const t = this.get(x, y);
    if (!t || t.destroyed) return false;
    return !t.tile?.solid;
  }

  // Перемещение актора с проверкой столкновений и принудительным событием
  // (возвращает список ячеек пути)
  walkableNeighbors(x, y) {
    const out = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (!this.canWalk(nx, ny)) continue;
      if (this.actorAt(nx, ny)) continue; // нельзя на существо
      out.push({ x: nx, y: ny });
    }
    return out;
  }

  actorAt(x, y) {
    return this.actors.find((a) => !a.isDead && a.x === x && a.y === y);
  }

  actorsAt(x, y) {
    return this.actors.filter((a) => !a.isDead && a.x === x && a.y === y);
  }

  allActors() { return this.actors.filter((a) => !a.isDead); }

  // Поиск ближайшего актора с фильтром
  nearestActor(x, y, filter, maxR = 12) {
    let best = null, bestD = maxR;
    for (const a of this.actors) {
      if (a.isDead || !filter(a)) continue;
      const d = Math.abs(a.x - x) + Math.abs(a.y - y);
      if (d < bestD) { bestD = d; best = a; }
    }
    return best;
  }

  addActor(a) { this.actors.push(a); return a; }
  removeActor(a) { a.isDead = true; this.actors = this.actors.filter((x) => x !== a); }

  // Поля
  setField(tile, field) {
    tile.field = field;
  }

  // Повреждение разрушаемой клетки (ящик/бочка/мост). При нуле HP — превращается в землю.
  damageTile(x, y, amount) {
    const t = this.get(x, y);
    if (!t || !t.tile?.destructible || t.hp <= 0) return false;
    t.hp -= amount;
    if (t.hp <= 0) {
      // Бочка с explodes — взрыв: урон по области + разлив нефти
      if (t.tile?.explodes) {
        this._explode(x, y);
      }
      // Превращаем в обычную землю
      t.id = 0;
      t.tile = TILES.FLOOR;
      t.hp = 0;
      t.field = null;
      return true;
    }
    return true;
  }

  // Взрыв при разрушении бочки (explodes): урон по актёрам в радиусе 1 + нефть на соседи
  _explode(x, y) {
    const blast = this.tilesInRadius(x, y, 1);
    for (const t of blast) {
      for (const a of this.actorsAt(t.x, t.y)) {
        if (a.isDead) continue;
        const dmg = Math.max(1, Math.round(8 * (a.armor ? 0.5 : 1)));
        a.takeDamage(dmg, { el: 'fire', source: 'barrel', name: 'Взрыв бочки' });
      }
      if (t.x === x && t.y === y) continue; // сама бочка не разливается
      if (this.canWalk(t.x, t.y)) this.setField(t, { el: 'oil', turns: 4, power: 1 });
    }
  }

  // Клетки в радиусе (диаманты Chebyshev/Manhattan — берём квадрат по косым)
  tilesInRadius(x, y, r) {
    const out = [];
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) > r) continue;
        const t = this.get(x + dx, y + dy);
        if (t) out.push(t);
      }
    }
    return out;
  }

  // Клетки прямой (Брезенхем) между двумя точками
  lineTiles(x0, y0, x1, y1) {
    const out = [];
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy, x = x0, y = y0;
    let guard = 0;
    while (guard++ < 200) {
      const t = this.get(x, y);
      if (t) out.push(t);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
    }
    return out;
  }

  // Клетки конуса (угол в градусах, направление от caster)
  coneTiles(x, y, dir, angleDeg, range) {
    const out = [];
    const dirs = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
    const dirIdx = Math.round(((dir + 4) % 8) / 45) * 45;
    const half = angleDeg / 2;
    for (const [dx, dy] of dirs) {
      const len = Math.hypot(dx, dy) || 1;
      const deg = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
      let diff = Math.abs(deg - dirIdx);
      if (diff > 180) diff = 360 - diff;
      if (diff > half) continue;
      for (let r = 1; r <= range; r++) {
        const nx = x + Math.round(dx / len * r * 1.41), ny = y + Math.round(dy / len * r * 1.41);
        const t = this.get(nx, ny);
        if (!t) break;
        out.push(t);
        if (this.isSolid(nx, ny) && !t.tile?.destructible) break; // стена преграждает
      }
    }
    return out;
  }

  // Эвклидово расстояние
  dist(ax, ay, bx, by) { return Math.hypot(ax - bx, ay - by); }

  // Клетки, куда можно дойти не больше чем за maxSteps ортогональных шагов.
  // Подсветка хода и клик используют один и тот же набор.
  reachable(x, y, maxSteps) {
    const out = [];
    if (maxSteps <= 0) return out;
    const seen = new Set([`${x},${y}`]);
    const queue = [{ x, y, d: 0 }];
    while (queue.length) {
      const cur = queue.shift();
      if (cur.d > 0) out.push(cur);
      if (cur.d >= maxSteps) continue;
      for (const n of this.walkableNeighbors(cur.x, cur.y)) {
        const k = `${n.x},${n.y}`;
        if (seen.has(k)) continue;
        seen.add(k);
        queue.push({ x: n.x, y: n.y, d: cur.d + 1 });
      }
    }
    return out;
  }

  // Простой A* для ИИ врагов (маленькие карты — достаточно быстро)
  // Путь включает старт (индекс 0) и цель (последний элемент).
  findPath(sx, sy, tx, ty) {
    if (this.isSolid(tx, ty)) return null;
    const key = (x, y) => x * 100 + y;
    const open = new Map();
    const came = new Map();
    const g = new Map();
    const start = { x: sx, y: sy };
    open.set(key(sx, sy), start);
    g.set(key(sx, sy), 0);
    const heap = [{ x: sx, y: sy, f: 0 }];
    while (heap.length) {
      heap.sort((a, b) => a.f - b.f);
      const cur = heap.shift();
      if (cur.x === tx && cur.y === ty) {
        const path = [{ x: tx, y: ty }]; // цель включена
        let k = key(cur.x, cur.y);
        while (came.has(k)) {
          const prev = came.get(k);
          path.unshift({ x: prev.x, y: prev.y });
          k = key(prev.x, prev.y);
        }
        return path;
      }
      const neighbors = this.walkableNeighbors(cur.x, cur.y);
      // Цель добавляется явно — враг подходит к игроку, стоящему на цели
      if (!this.isSolid(tx, ty) && (Math.abs(cur.x - tx) + Math.abs(cur.y - ty) === 1)) {
        neighbors.push({ x: tx, y: ty });
      }
      for (const n of neighbors) {
        const nk = key(n.x, n.y);
        const tent = (g.get(key(cur.x, cur.y)) ?? 999) + 1;
        if (tent < (g.get(nk) ?? 99999)) {
          g.set(nk, tent);
          came.set(nk, { x: cur.x, y: cur.y });
          heap.push({ x: n.x, y: n.y, f: tent + this.dist(n.x, n.y, tx, ty) });
        }
      }
      if (heap.length > 4000) break;
    }
    return null;
  }

  // Сброс полей и разрушаемых клеток между раундами.
  // ВАЖНО: урон для актёров, стоящих на опасных полях, наносится ДО спада
  // полей — иначе короткие поля (turns=1) удаляются раньше урона и актёр
  // получает урон только при входе, а не во время пребывания в зоне.
  tickFields() {
    const decayed = [];
    // 1) Поле действует сам по себе: урон/DoT для актёров, стоящих на огне/яде
    for (const a of this.actors) {
      if (a.isDead) continue;
      const t = this.get(a.x, a.y);
      const f = t?.field;
      if (!f) continue;
      if (f.el === 'fire' || f.el === 'lava') {
        const dmg = Math.max(1, Math.round(2 * (a.armor ? 0.5 : 1)));
        a.takeDamage(dmg, { el: 'fire', source: 'field', name: 'Горящее поле' });
        if (!a.isDead) applyStatus?.(a, 'burn', 1, 1);
      } else if (f.el === 'poison') {
        applyStatus?.(a, 'poison', 1, 1);
      }
    }
    // 2) Спад полей и разрушаемых клеток
    for (const row of this.tiles) {
      for (const t of row) {
        if (t.field) {
          t.field.turns -= 1;
          if (t.field.turns <= 0) { t.field = null; decayed.push(t); }
        }
        if (t.flash > 0) t.flash -= 0.05;
      }
    }
    return decayed;
  }
}

const CHAR_TILE = {
  '.': 0, '0': 0, // земля
  '#': 1, '1': 1, // камень
  '~': 2, '2': 2, // вода
  'o': 3, '3': 3, // нефть
  'c': 4, '4': 4, // ящик
  'b': 5, '5': 5, // бочка
  '*': 6, '6': 6, // куст
  'i': 7, '7': 7, // лед
  '=': 8, '8': 8, // мост
  '^': 9, '9': 9, // кристалл
};
