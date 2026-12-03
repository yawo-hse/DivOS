// =============================================================
// DivOS — мир: карта, клетки, поля, геометрия, поиск пути
// =============================================================
import { MAP_W, MAP_H, TILES, WEATHER, WIND_DIRS } from './config.js';
import { applyStatus, makeField } from './physics.js';
import { ensurePropId, isMovableProp, transferPropId } from './props.js';
import { FLOOR_TOP_M, STONE_TOP_M } from './scale.js';

// Верх клетки в метрах (BoardView.cellPos lift). meshTop / footLift — единственное место формулы.
export { STONE_TOP_M as STONE_TOP };

export function meshTop(t) {
  if (!t || t.destroyed) return FLOOR_TOP_M;
  const tile = t.tile;
  if (!tile) return FLOOR_TOP_M;
  if (tile.topM != null) return tile.topM;
  if (tile.solid) return STONE_TOP_M;
  return FLOOR_TOP_M;
}

// Куда ставить ноги. Пол, вода, куст — 0. Ящик, бочка, стена — верх меша.
export const JUMP_REACH = 2;

export function footLift(t) {
  if (!t || t.destroyed) return 0;
  const tile = t.tile;
  if (!tile?.solid) return 0;
  if (tile.standM != null) return tile.standM;
  return meshTop(t);
}

export class World {
  constructor(map) {
    // Размер — из карты (редактор умеет другие размеры); MAP_W/H — дефолт.
    this.w = (Array.isArray(map) && map[0]?.length) || MAP_W;
    this.h = (Array.isArray(map) && map.length) || MAP_H;
    this.tiles = []; // [y][x] -> { id, x, y, field, hp, destroyed, elevation }
    this.actors = [];
    this.effects = []; // визуальные эффекты (взрывы, удары)
    this._pathCache = null;
    this.wind = { ...WIND_DIRS[0] };
    this.weather = 'clear';
    this.nextWeather = 'rain';
    this._nextPropId = 1;
    this.load(map);
  }

  load(rows) {
    for (let y = 0; y < this.h; y++) {
      const row = [];
      const src = rows[y] || '1'.repeat(this.w);
      for (let x = 0; x < this.w; x++) {
        const ch = src[x] || '1';
        const id = CHAR_TILE[ch] ?? 0;
        const tileKey = Object.keys(TILES).find((k) => TILES[k].id === id);
        const tile = TILES[tileKey];
        // Простая карта высот: края/северная терраса чуть выше, водоёмы и центр — ниже.
        let elevation = 0;
        if (tile?.solid && !tile?.destructible) elevation = 2;
        else if (tile !== TILES.WATER && tile !== TILES.OIL && tile !== TILES.ICE && tile !== TILES.BRIDGE) {
          elevation = (y <= 4 || x <= 2 || x >= this.w - 3) ? 1 : 0;
        }
        const cell = {
          x, y,
          id,
          tile,
          field: null,
          hp: tile?.hp ?? 0,
          destroyed: false,
          flash: 0,
          elevation,
        };
        ensurePropId(this, cell);
        row.push(cell);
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

  // Единая проверка «можно ли занять клетку». Ходьба, поиск пути и враги
  // зовут mode 'walk'. Прыжок — новый mode здесь, не ослабление canWalk.
  // Неизвестный mode возвращает false.
  canEnter(x, y, mode = 'walk') {
    if (mode === 'walk') return this.canWalk(x, y);
    if (mode === 'jump') {
      const t = this.get(x, y);
      if (!t || t.destroyed || this.actorAt(x, y)) return false;
      if (t.tile === TILES.STONE) return false;
      return !!t.tile?.jumpable;
    }
    return false;
  }

  // Перемещение актора с проверкой столкновений и принудительным событием
  // (возвращает список ячеек пути)
  walkableNeighbors(x, y) {
    const out = [];
    const ortho = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const diag = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    const open = (nx, ny) => this.canEnter(nx, ny, 'walk') && !this.actorAt(nx, ny);
    for (const [dx, dy] of ortho) {
      const nx = x + dx, ny = y + dy;
      if (!open(nx, ny)) continue;
      out.push({ x: nx, y: ny });
    }
    for (const [dx, dy] of diag) {
      const nx = x + dx, ny = y + dy;
      if (!open(nx, ny)) continue;
      // Угол стены или существа не прорезаем.
      if (!open(x + dx, y) || !open(x, y + dy)) continue;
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

  /** Сдвигает ящик/бочку/куст на до `steps` клеток по направлению (телекинез). */
  pushDestructible(x, y, dx, dy, steps = 1) {
    const src = this.get(x, y);
    if (!src || !src.tile?.solid || !src.tile?.destructible) return null;
    if (!dx && !dy) return null;
    let cx = x; let cy = y;
    let moved = 0;
    const path = [{ x, y }];
    for (let i = 0; i < steps; i++) {
      const nx = cx + dx; const ny = cy + dy;
      if (!this.canWalk(nx, ny) || this.actorAt(nx, ny)) break;
      if (!this._relocateDestructible(cx, cy, nx, ny)) break;
      cx = nx; cy = ny;
      path.push({ x: cx, y: cy });
      moved += 1;
    }
    if (moved <= 0) return null;
    const dest = this.get(cx, cy);
    const oid = isMovableProp(dest) ? ensurePropId(this, dest) : null;
    return {
      from: { x, y },
      to: { x: cx, y: cy },
      steps: moved,
      path,
      oid,
    };
  }

  _relocateDestructible(fx, fy, tx, ty) {
    const from = this.get(fx, fy);
    const to = this.get(tx, ty);
    if (!from || !to || !from.tile?.destructible) return false;
    if (!this.canWalk(tx, ty) || this.actorAt(tx, ty)) return false;
    const snap = { id: from.id, tile: from.tile, hp: from.hp, field: from.field };
    from.id = TILES.FLOOR.id;
    from.tile = TILES.FLOOR;
    from.hp = 0;
    from.field = null;
    to.id = snap.id;
    to.tile = snap.tile;
    to.hp = snap.hp;
    to.field = snap.field;
    if (isMovableProp(to)) transferPropId(from, to);
    return true;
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
    // dir — октант 0..7 (0=север). В этой таблице dirs север = atan2(-1,0) = 270°.
    // Старая формула ((dir+4)%8)/45*45 округлялась в ноль для любого dir — конус всегда смотрел на север.
    const dirIdx = ((((Math.round(dir) % 8) + 8) % 8) * 45 + 270) % 360;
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

  // Клетки, куда можно дойти не больше чем за maxSteps шагов (включая диагональ).
  // Подсветка хода и клик используют один и тот же набор. Диагональ стоит 1 шаг.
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
      // Цель добавляется явно — враг подходит к игроку, стоящему на цели.
      const adx = Math.abs(cur.x - tx);
      const ady = Math.abs(cur.y - ty);
      const beside = Math.max(adx, ady) === 1;
      const cornerOpen = adx !== 1 || ady !== 1
        || (this.canEnter(cur.x + (tx - cur.x), cur.y, 'walk') && !this.actorAt(cur.x + (tx - cur.x), cur.y)
          && this.canEnter(cur.x, cur.y + (ty - cur.y), 'walk') && !this.actorAt(cur.x, cur.y + (ty - cur.y)));
      if (!this.isSolid(tx, ty) && beside && cornerOpen) {
        neighbors.push({ x: tx, y: ty });
      }
      for (const n of neighbors) {
        const nk = key(n.x, n.y);
        const tent = (g.get(key(cur.x, cur.y)) ?? 999) + 1;
        if (tent < (g.get(nk) ?? 99999)) {
          g.set(nk, tent);
          came.set(nk, { x: cur.x, y: cur.y });
          const h = Math.max(Math.abs(n.x - tx), Math.abs(n.y - ty));
          heap.push({ x: n.x, y: n.y, f: tent + h });
        }
      }
      if (heap.length > 4000) break;
    }
    return null;
  }

  setWind(dx, dy) {
    const sx = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const sy = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    if (sx === 0 && sy === 0) return this.wind;
    const match = WIND_DIRS.find((w) => w.dx === sx && w.dy === sy);
    if (match) {
      this.wind = { ...match };
    } else {
      const arrow = sx > 0 ? (sy > 0 ? '↘' : '↗') : (sy > 0 ? '↙' : '↖');
      this.wind = { dx: sx, dy: sy, name: 'Порыв', arrow };
    }
    return this.wind;
  }

  setWindFromCast(ax, ay, tx, ty) {
    const dx = tx - ax;
    const dy = ty - ay;
    if (dx === 0 && dy === 0) return this.wind;
    if (Math.abs(dx) >= Math.abs(dy)) return this.setWind(dx > 0 ? 1 : -1, 0);
    return this.setWind(0, dy > 0 ? 1 : -1);
  }

  setTileType(t, tileDef) {
    if (!t || !tileDef) return;
    t.id = tileDef.id;
    t.tile = tileDef;
    t.hp = tileDef.hp ?? 0;
  }

  orthogonalNeighbors(x, y) {
    const out = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const t = this.get(x + dx, y + dy);
      if (t) out.push(t);
    }
    return out;
  }

  // Живая среда: распространение огня, лавы, воды, льда и движение яда по ветру.
  propagateFields() {
    const events = [];
    const snapshot = [];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const t = this.tiles[y][x];
        if (t.field) snapshot.push({ t, f: { ...t.field } });
      }
    }

    const spawned = new Set(); // клетки, уже затронутые распространением в этом тике
    const keyOf = (t) => `${t.x},${t.y}`;
    const poisonMoves = [];

    for (const { t, f } of snapshot) {
      if (t.field !== null && t.field.el !== f.el) continue; // уже изменено другим правилом
      const isLava = f.el === 'lava' || !!f.lava;

      // 1) Огонь (обычный)
      if (f.el === 'fire' && !isLava) {
        if (t.tile === TILES.ICE) {
          this.setTileType(t, TILES.WATER);
          this.setField(t, makeField('water', 2, 1, { obscure: true, fireBoost: true }));
          events.push({ kind: 'melt', text: `Огонь растопил лёд на (${t.x},${t.y}) в пар`, x: t.x, y: t.y });
          continue;
        }
        if (t.tile === TILES.WATER) {
          this.setField(t, makeField('water', 2, 1, { obscure: true, fireBoost: true }));
          continue;
        }
        for (const n of this.orthogonalNeighbors(t.x, t.y)) {
          if (spawned.has(keyOf(n))) continue;
          if (n.tile === TILES.OIL || n.field?.el === 'oil') {
            this.setField(n, makeField('fire', 3, 1, { dot: 'burn' }));
            spawned.add(keyOf(n));
            events.push({ kind: 'ignite', text: `Пламя перекинулось на нефть (${n.x},${n.y})`, x: n.x, y: n.y });
          } else if (n.tile?.flammable) {
            const wasFlammable = n.tile.name;
            this.damageTile(n.x, n.y, 12);
            if (n.tile === TILES.FLOOR) {
              this.setField(n, makeField('fire', 3, 1, { dot: 'burn' }));
              spawned.add(keyOf(n));
              events.push({ kind: 'burn_obj', text: `${wasFlammable} сгорел, оставив огонь`, x: n.x, y: n.y });
            }
          }
        }
        continue;
      }

      // 2) Лава (расползается, плавит лёд, выпаривает воду)
      if (isLava) {
        if (t.tile === TILES.ICE) this.setTileType(t, TILES.WATER);
        let spreadDone = false;
        for (const n of this.orthogonalNeighbors(t.x, t.y)) {
          if (n.tile === TILES.ICE || n.field?.el === 'ice') {
            if (n.tile === TILES.ICE) this.setTileType(n, TILES.WATER);
            this.setField(n, makeField('water', 2, 1));
            spawned.add(keyOf(n));
            events.push({ kind: 'melt', text: `Лава расплавила лёд (${n.x},${n.y})`, x: n.x, y: n.y });
          } else if (n.tile === TILES.WATER || (n.field?.el === 'water' && !n.field.obscure)) {
            this.setField(n, makeField('water', 3, 1, { obscure: true, fireBoost: true }));
            spawned.add(keyOf(n));
            events.push({ kind: 'steam', text: `Лава выпарила воду в пар (${n.x},${n.y})`, x: n.x, y: n.y });
          } else if (!spreadDone && !spawned.has(keyOf(n)) && !n.field && this.canWalk(n.x, n.y) && n.tile === TILES.FLOOR && f.turns > 1) {
            this.setField(n, makeField('fire', Math.max(1, f.turns - 1), 1, { dot: 'burn', lava: true }));
            spawned.add(keyOf(n));
            spreadDone = true;
          }
        }
        continue;
      }

      // 3) Вода (не пар/туман): тушит слабый огонь, подмывает лёд и стекает по рельефу
      if (f.el === 'water' && !f.obscure) {
        for (const n of this.orthogonalNeighbors(t.x, t.y)) {
          if (n.field?.el === 'fire' && !n.field.lava) {
            n.field = null;
            spawned.add(keyOf(n));
          } else if (n.field?.el === 'ice' && n.field.turns <= 1) {
            this.setField(n, makeField('water', 2, 1));
            spawned.add(keyOf(n));
          }
        }
        // Стекание вниз по рельефу (или разовый разлив, если установлен spread > 0)
        const downhill = this.orthogonalNeighbors(t.x, t.y).filter(
          (n) => !spawned.has(keyOf(n)) && !n.field && this.canWalk(n.x, n.y) && n.elevation < t.elevation
        );
        if (downhill.length) {
          const dest = downhill[0];
          this.setField(dest, makeField('water', Math.max(2, f.turns), 1));
          spawned.add(keyOf(dest));
        } else if (f.spread > 0) {
          const flat = this.orthogonalNeighbors(t.x, t.y).filter(
            (n) => !spawned.has(keyOf(n)) && !n.field && this.canWalk(n.x, n.y) && n.elevation <= t.elevation
          );
          if (flat.length) {
            const dest = flat[0];
            this.setField(dest, makeField('water', Math.max(2, f.turns), 1));
            spawned.add(keyOf(dest));
          }
        }
        continue;
      }

      // 4) Лёд: тает от соседнего огня/лавы
      if (f.el === 'ice') {
        const hotNear = this.orthogonalNeighbors(t.x, t.y).some((n) => n.field?.el === 'fire' || n.field?.el === 'lava' || n.field?.lava);
        if (hotNear) {
          this.setField(t, makeField('water', 2, 1));
          spawned.add(keyOf(t));
        }
        continue;
      }

      // 5) Ядовитое облако движется по ветру
      if (f.el === 'poison') {
        const nx = t.x + this.wind.dx;
        const ny = t.y + this.wind.dy;
        const dest = this.get(nx, ny);
        if (dest && this.canWalk(nx, ny)) {
          poisonMoves.push({ from: t, to: dest, field: f });
        }
      }
    }

    // Применяем сдвиг ядовитых облаков по ветру одним шагом
    for (const m of poisonMoves) {
      if (m.from.field?.el === 'poison') m.from.field = null;
    }
    for (const m of poisonMoves) {
      if (m.to.field?.el === 'fire') {
        // Яд надуло на огонь — вспыхивает токсичное облако
        this.setField(m.to, makeField('poison', Math.max(2, m.field.turns), 1, { dot: 'poison' }));
        events.push({ kind: 'poison_wind', text: `Ветер сдул ядовитое облако в пламя (${m.to.x},${m.to.y})`, x: m.to.x, y: m.to.y });
      } else {
        this.setField(m.to, makeField('poison', m.field.turns, m.field.power, { dot: m.field.dot || 'poison' }));
      }
    }

    return events;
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
      if (f.el === 'fire' || f.el === 'lava' || f.lava) {
        const dmg = Math.max(1, Math.round(2 * (a.armor ? 0.5 : 1)));
        a.takeDamage(dmg, { el: 'fire', source: 'field', name: f.lava ? 'Лава' : 'Горящее поле' });
        if (!a.isDead) applyStatus?.(a, 'burn', 1, 1);
      } else if (f.el === 'poison') {
        applyStatus?.(a, 'poison', 1, 1);
      }
    }
    // 2) Живая среда: распространение стихий перед затуханием
    this.lastEnvEvents = this.propagateFields();
    // 3) Спад полей и разрушаемых клеток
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

  // Динамическая погода: сменяет текущую погоду на прогнозную и применяет событие
  tickWeather(forcedWeather = null) {
    const current = forcedWeather || this.nextWeather || 'clear';
    this.weather = current;
    const keys = Object.keys(WEATHER);
    const others = keys.filter((k) => k !== current);
    this.nextWeather = others[Math.floor(Math.random() * others.length)] || 'clear';

    const walkable = [];
    for (let y = 1; y < this.h - 1; y++) {
      for (let x = 1; x < this.w - 1; x++) {
        const t = this.get(x, y);
        if (t && this.canWalk(x, y)) walkable.push(t);
      }
    }
    const pickRandom = (arr, count) => {
      const pool = [...arr];
      const res = [];
      while (pool.length && res.length < count) {
        const idx = Math.floor(Math.random() * pool.length);
        res.push(pool.splice(idx, 1)[0]);
      }
      return res;
    };

    const events = [];
    if (current === 'rain') {
      const dry = walkable.filter((t) => !t.field && t.tile === TILES.FLOOR);
      for (const t of pickRandom(dry, 3)) {
        this.setField(t, makeField('water', 3, 1));
        events.push({ kind: 'weather_water', x: t.x, y: t.y });
      }
      const fires = walkable.filter((t) => t.field?.el === 'fire' && !t.field.lava);
      for (const t of pickRandom(fires, 2)) t.field = null;
      events.push({ kind: 'weather', text: 'Дождь поливает поле и образует лужи воды.' });
    } else if (current === 'storm') {
      const wet = walkable.filter((t) => t.tile === TILES.WATER || (t.field?.el === 'water' && !t.field.obscure));
      const occupied = wet.filter((t) => this.actorsAt(t.x, t.y).length > 0);
      const targets = occupied.length ? pickRandom(occupied, 2) : pickRandom(wet, 2);
      for (const t of targets) {
        t.flash = 1;
        for (const a of this.actorsAt(t.x, t.y)) {
          if (a.isDead) continue;
          const dmg = Math.max(1, Math.round(4 * (a.armor ? 0.6 : 1)));
          a.takeDamage(dmg, { el: 'electricity', source: 'weather', name: 'Грозовая молния' });
          if (!a.isDead) applyStatus(a, 'stun', 1, 1);
          events.push({ kind: 'weather_hit', actor: a, dmg, x: t.x, y: t.y });
        }
      }
      events.push({ kind: 'weather', text: wet.length ? 'Гроза бьёт молниями по водным лужам!' : 'Грозовые тучи гремят над полем боя.' });
    } else if (current === 'drought') {
      const fuels = walkable.filter((t) => t.field?.el === 'oil' || t.tile === TILES.OIL || t.tile === TILES.BUSH);
      const ignited = pickRandom(fuels, 1);
      for (const t of ignited) {
        if (t.tile === TILES.BUSH) this.damageTile(t.x, t.y, 99);
        this.setField(t, makeField('fire', 3, 1, { dot: 'burn' }));
        events.push({ kind: 'weather_fire', x: t.x, y: t.y });
      }
      for (const t of walkable) {
        if (t.field?.el === 'fire') t.field.turns = Math.min(5, t.field.turns + 1);
      }
      events.push({ kind: 'weather', text: ignited.length ? 'Палящая жара воспламенила сухие участки поля!' : 'Жара усиливает и продлевает огонь на поле.' });
    } else if (current === 'fog') {
      const candidates = walkable.filter((t) => !t.field);
      const center = pickRandom(candidates, 1)[0];
      if (center) {
        for (const t of this.tilesInRadius(center.x, center.y, 1)) {
          if (this.canWalk(t.x, t.y) && !t.field) {
            this.setField(t, makeField('water', 3, 1, { obscure: true }));
          }
        }
        events.push({ kind: 'weather_fog', x: center.x, y: center.y });
      }
      events.push({ kind: 'weather', text: 'Густой туман опустился на часть поля, скрывая обзор.' });
    } else if (current === 'snow') {
      const wet = walkable.filter((t) => t.tile === TILES.WATER || (t.field?.el === 'water' && !t.field.obscure));
      const frozen = pickRandom(wet.length ? wet : walkable.filter((t) => !t.field), 2);
      for (const t of frozen) {
        this.setField(t, makeField('ice', 3, 1));
        for (const a of this.actorsAt(t.x, t.y)) {
          if (!a.isDead) applyStatus(a, 'slow', 1, 2);
        }
        events.push({ kind: 'weather_ice', x: t.x, y: t.y });
      }
      events.push({ kind: 'weather', text: 'Снег и мороз сковывают клетки ледяной коркой.' });
    }

    return { weather: this.weather, nextWeather: this.nextWeather, wind: this.wind, events };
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
