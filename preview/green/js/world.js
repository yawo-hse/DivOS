// =============================================================
// DivOS — мир: карта, клетки, поля, геометрия, поиск пути
// =============================================================
import { MAP_W, MAP_H, TILES, WEATHER, WIND_DIRS } from './config.js';
import { applyStatus, makeField } from './physics.js';
import { ensurePropId, isMovableProp, transferPropId } from './props.js';
import { CRATE_MESH_BEVEL_M, FLOOR_TOP_M, STONE_TOP_M, TILE_TOPS } from './scale.js';
import {
  jumpImpulseAllows, jumpSearchRadiusCells, jumpSegmentClear,
} from './jumpReach.js';

export { STONE_TOP_M as STONE_TOP };

export function meshTop(t) {
  if (!t || t.destroyed) return FLOOR_TOP_M;
  const tile = t.tile;
  if (!tile) return FLOOR_TOP_M;
  // Машина состояний (этап 2): культя разрезанного пропа — высота CutTopM.
  if (t.cut && tile.cutTopM != null) return tile.cutTopM;
  if (tile.topM != null) return tile.topM;
  if (tile.solid) return STONE_TOP_M;
  return FLOOR_TOP_M;
}

/**
 * СЕМАНТИКА МИРА (запрос юзера, вертикальность шаг 2): ВСЕ клетки карты —
 * земля; тайл клетки — это объект (ящик, бочка, куст, кристалл, невысокая
 * стена, каменная стена) или сущность (лужа воды, лужа нефти, ледяная
 * корка, мост), СТОЯЩИЙ на этой земле. Плавающих клеток нет и пока не
 * планируется: жидкости — лужи НА земле (мост — настил на земле).
 * groundLevel — высота ГРУНТА клетки: то, что под объектом/сущностью
 * (пол + ElevM клетки). От неё считается всё, что «стоит».
 */
export function groundLevel(t) {
  return FLOOR_TOP_M + (t?.elevM || 0);
}

/**
 * Тайл клетки как «то, что стоит на земле»: null/destroyed — пустая земля;
 * solid — объект-преграда; иначе — сущность/настил. Для hover/подсветки:
 * «клетка земли с объектом» vs «просто земля».
 */
export function groundOccupant(t) {
  if (!t || t.destroyed) return { kind: 'ground' };
  const tile = t.tile;
  if (!tile || tile === TILES.FLOOR) return { kind: 'ground' };
  if (tile.solid) return { kind: 'object', tile };
  return { kind: 'entity', tile };
}

/** Высота белой ленты контура зоны хода: пол у дна предметов/куста/врага; настил моста; «уступ» у стены. */
export function walkRibbonHeight(t) {
  const elev = t?.elevM || 0;
  if (!t || t.destroyed) return FLOOR_TOP_M + elev;
  const tile = t.tile;
  if (!tile) return FLOOR_TOP_M + elev;
  if (tile === TILES.BRIDGE) return elev + (tile.topM ?? TILE_TOPS.BRIDGE);
  if (tile === TILES.STONE && tile.solid) {
    return elev + (tile.standM != null ? tile.standM : FLOOR_TOP_M + 0.12);
  }
  return FLOOR_TOP_M + elev;
}

/**
 * Высота «крыши» предмета (м) для подсветки прыжка и ног на площадке.
 * Совпадает с верхом меша в view3d.js (_makeCrate / _makeBarrel / …).
 * По tile.id — plain-объекты из Blazor-mirror без ссылок на TILES.*.
 */
/** Кольцо hover чуть выше заливки зоны прыжка (~+0.012 / лента ~+0.032). */
export const HOVER_RING_ABOVE_PLATFORM_M = 0.05;
export const HOVER_RING_ABOVE_GROUND_M = 0.1;

export function platformSurfaceM(tile) {
  if (!tile) return FLOOR_TOP_M;
  const id = tile.id;
  if (id === TILES.CRATE.id) {
    return FLOOR_TOP_M + (tile.topM ?? TILE_TOPS.CRATE) * 0.9 + CRATE_MESH_BEVEL_M;
  }
  if (id === TILES.BARREL.id) {
    return FLOOR_TOP_M + (tile.topM ?? TILE_TOPS.BARREL);
  }
  if (id === TILES.CRYSTAL.id) {
    return tile.standM ?? tile.topM ?? TILE_TOPS.CRYSTAL;
  }
  if (id === TILES.STONE.id) {
    return tile.standM ?? tile.topM ?? TILE_TOPS.STONE;
  }
  if (tile.standM != null) return tile.standM;
  if (tile.topM != null) return tile.topM;
  return FLOOR_TOP_M;
}

/** Индекс клетки по координате поля: целое = центр, клетка занимает [n−0.5, n+0.5]. */
export function boardCellAt(fx, fy) {
  return { x: Math.round(fx), y: Math.round(fy) };
}

/** Высота кольца hover (м): platformSurfaceM для площадок, иначе лента хода у пола. */
export function hoverRingHeightM(cell, tile, onPlatform) {
  const elev = cell?.elevM || 0;
  if (onPlatform && tile) return elev + platformSurfaceM(tile) + HOVER_RING_ABOVE_PLATFORM_M;
  return walkRibbonHeight(cell) + HOVER_RING_ABOVE_GROUND_M;
}

export const JUMP_REACH = 2;

export function footLift(t) {
  if (!t || t.destroyed) return 0;
  const elev = t.elevM || 0;
  const tile = t.tile;
  if (!tile?.solid) return elev;
  if (tile.standM != null) return elev + tile.standM;
  return elev + meshTop(t);
}

export class World {
  constructor(map) {
    // Размер — из карты (редактор умеет другие размеры); MAP_W/H — дефолт.
    this.w = (Array.isArray(map) && map[0]?.length) || MAP_W;
    this.h = (Array.isArray(map) && map.length) || MAP_H;
    this.tiles = []; this.actors = []; this.effects = [];
    this._pathCache = null;
    this.wind = { ...WIND_DIRS[0] };
    this.weather = 'clear'; this.nextWeather = 'rain';
    this._nextPropId = 1;
    // Сага «Свободный мир» ч.1: факты взрывов (одноразовые события).
    // Потребитель — ui (boom-эффект с seq) → view3d (спавн обломков).
    // Правила взрыва (урон, нефть) остаются клеточными.
    this.explosions = [];
    this._explosionSeq = 0;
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
        let elevation = 0;
        if (tile?.solid && !tile?.destructible) elevation = 2;
        else if (tile !== TILES.WATER && tile !== TILES.OIL && tile !== TILES.ICE && tile !== TILES.BRIDGE) {
          elevation = (y <= 4 || x <= 2 || x >= this.w - 3) ? 1 : 0;
        }
        const cell = { x, y, id, tile, field: null, hp: tile?.hp ?? 0, destroyed: false, flash: 0, elevation, elevM: 0 };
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

  isSolid(x, y) { const t = this.get(x, y); if (!t || t.destroyed) return true; return !!t.tile?.solid; }
  canWalk(x, y) { const t = this.get(x, y); if (!t || t.destroyed) return false; return !t.tile?.solid; }

  canStand(x, y, actor = null) {
    if (this.canWalk(x, y)) return true;
    const gloves = actor?.items?.stickyGloves > 0;
    return this.canClimb(x, y, gloves);
  }

  // Минимальная и максимальная высота для лазания (плечевая высота ~1.3–1.4 м).
  // Ящики (0.8 м) и бочки (1.05 м) — поднимаются до плеч, можно забраться наверх.
  // Каменные стены (2.8 м) — полноценные стены, лазание по верху требует отдельного разрешения.
  static CLIMB_MIN_TOP_M = 0.7;
  static CLIMB_NO_GLOVES_MAX_TOP_M = 1.85;
  static CLIMB_GLOVES_REQUIRED_TOP_M = 1.5;

  canClimb(x, y, hasStickyGloves = false) {
    const t = this.get(x, y);
    if (!t || t.destroyed || this.actorAt(x, y)) return false;
    const tile = t.tile;
    if (!tile?.solid) return false;
    
    const topM = tile.topM ?? tile.standM ?? 0;
    // Разрешаем лазание на деструктивные объекты плечевой высоты (ящики, бочки)
    // И на неразрушаемые стены (камень) — для вертикальности 1Б.
    if (tile.destructible) {
      return topM >= World.CLIMB_MIN_TOP_M && topM <= World.CLIMB_NO_GLOVES_MAX_TOP_M;
    }
    if (topM > World.CLIMB_GLOVES_REQUIRED_TOP_M) return hasStickyGloves;
    return true;
  }

  canEnter(x, y, mode = 'walk') {
    if (mode === 'walk') return this.canWalk(x, y);
    if (mode === 'climb') return this.canClimb(x, y);
    if (mode === 'jump') {
      if (this.actorAt(x, y)) return false;
      return this.isJumpLandingSurface(x, y);
    }
    return false;
  }

  isJumpLandingSurface(x, y) {
    const t = this.get(x, y);
    if (!t || t.destroyed) return false;
    if (this.canWalk(x, y)) return true;
    return !!t.tile?.solid;
  }

  canJumpTo(actor, x, y) {
    if (!actor) return false;
    const t = this.get(x, y);
    if (!t || t.destroyed) return false;
    if (!this.isJumpLandingSurface(x, y)) return false;
    if (!jumpSegmentClear(this, actor, x, y)) return false;
    const occ = this.actorAt(x, y);
    if (occ && occ !== actor && !actor.isFriendlyTo(occ)) return false;
    const fromFx = actor.boardFx ?? actor.x;
    const fromFy = actor.boardFy ?? actor.y;
    const fromZ = actor.z || 0;
    const toZ = footLift(t);
    return jumpImpulseAllows(fromFx, fromFy, fromZ, x, y, toZ);
  }

  jumpTargets(actor) {
    const list = [];
    if (!actor) return list;
    const r = jumpSearchRadiusCells();
    const cx = actor.x;
    const cy = actor.y;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (this.canJumpTo(actor, x, y)) list.push({ x, y });
      }
    }
    return list;
  }

  walkableNeighbors(x, y, actor = null) {
    const out = [];
    const ortho = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const diag = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    const open = (nx, ny) => this.canStand(nx, ny, actor) && !this.actorAt(nx, ny);
    for (const [dx, dy] of ortho) {
      const nx = x + dx, ny = y + dy;
      if (!open(nx, ny)) continue;
      out.push({ x: nx, y: ny });
    }
    for (const [dx, dy] of diag) {
      const nx = x + dx, ny = y + dy;
      if (!open(nx, ny)) continue;
      if (!open(x + dx, y) || !open(x, y + dy)) continue;
      out.push({ x: nx, y: ny });
    }
    return out;
  }

  actorAt(x, y) { return this.actors.find((a) => !a.isDead && a.x === x && a.y === y); }
  actorsAt(x, y) { return this.actors.filter((a) => !a.isDead && a.x === x && a.y === y); }
  allActors() { return this.actors.filter((a) => !a.isDead); }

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

  setField(tile, field) { tile.field = field; }

  pushDestructible(x, y, dx, dy, steps = 1) {
    const src = this.get(x, y);
    if (!src || !src.tile?.solid || !src.tile?.destructible) return null;
    if (!dx && !dy) return null;
    let cx = x; let cy = y; let moved = 0;
    const path = [{ x, y }];
    for (let i = 0; i < steps; i++) {
      const nx = cx + dx; const ny = cy + dy;
      if (!this.canWalk(nx, ny) || this.actorAt(nx, ny)) break;
      if (!this._relocateDestructible(cx, cy, nx, ny)) break;
      cx = nx; cy = ny; path.push({ x: cx, y: cy }); moved += 1;
    }
    if (moved <= 0) return null;
    const dest = this.get(cx, cy);
    const oid = isMovableProp(dest) ? ensurePropId(this, dest) : null;
    return { from: { x, y }, to: { x: cx, y: cy }, steps: moved, path, oid };
  }

  _relocateDestructible(fx, fy, tx, ty) {
    const from = this.get(fx, fy);
    const to = this.get(tx, ty);
    if (!from || !to || !from.tile?.destructible) return false;
    if (!this.canWalk(tx, ty) || this.actorAt(tx, ty)) return false;
    const snap = { id: from.id, tile: from.tile, hp: from.hp, field: from.field };
    from.id = TILES.FLOOR.id; from.tile = TILES.FLOOR; from.hp = 0; from.field = null;
    to.id = snap.id; to.tile = snap.tile; to.hp = snap.hp; to.field = snap.field;
    if (isMovableProp(to)) transferPropId(from, to);
    return true;
  }

  damageTile(x, y, amount) {
    const t = this.get(x, y);
    if (!t || !t.tile?.destructible || t.hp <= 0) return false;
    t.hp -= amount;
    if (t.hp <= 0) {
      if (t.tile?.explodes) this._explode(x, y);
      t.id = 0; t.tile = TILES.FLOOR; t.hp = 0; t.field = null;
      return true;
    }
    return true;
  }

  _explode(x, y) {
    // Факт взрыва для свободных сущностей (обломки) — см. docs/free-world.md.
    this.explosions.push({ x, y, seq: ++this._explosionSeq });
    const blast = this.tilesInRadius(x, y, 1);
    for (const t of blast) {
      for (const a of this.actorsAt(t.x, t.y)) {
        if (a.isDead) continue;
        const dmg = Math.max(1, Math.round(8 * (a.armor ? 0.5 : 1)));
        a.takeDamage(dmg, { el: 'fire', source: 'barrel', name: 'Взрыв бочки' });
      }
      if (t.x === x && t.y === y) continue;
      if (this.canWalk(t.x, t.y)) this.setField(t, { el: 'oil', turns: 4, power: 1 });
    }
  }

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

  // Клетки в радиусе r от дробной точки поля (уровень 2 «невидимой сетки»):
  // зоны таргетируются в точку внутри клетки, а не только в центр.
  // Chebyshev от точки: клик в центр клетки даёт ровно старый ромб.
  tilesInRadiusAt(px, py, r) {
    const out = [];
    const x0 = Math.floor(px - r), x1 = Math.ceil(px + r);
    const y0 = Math.floor(py - r), y1 = Math.ceil(py + r);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (Math.max(Math.abs(x - px), Math.abs(y - py)) > r) continue;
        const t = this.get(x, y);
        if (t) out.push(t);
      }
    }
    return out;
  }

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

  coneTiles(x, y, dir, angleDeg, range) {
    const out = [];
    const dirs = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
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
        if (this.isSolid(nx, ny) && !t.tile?.destructible) break;
      }
    }
    return out;
  }

  dist(ax, ay, bx, by) { return Math.hypot(ax - bx, ay - by); }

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

  // Достижимость в МЕТРАХ пути (2.2): Дейкстра по клеткам, вес ребра =
  // евклид между центрами (ортогональ 1 м, диагональ √2). Противники и
  // препятствия обходятся (walkableNeighbors не пускает через занятые/стены).
  // Возвращает { dist: Map('x,y'→м), cells: [{x,y,d}] }.
  reachableMeters(sx, sy, maxMeters, actor = null) {
    const dist = new Map();
    if (!this.get(sx, sy) || !(maxMeters > 0)) return { dist, cells: [] };
    dist.set(`${sx},${sy}`, 0);
    const queue = [{ x: sx, y: sy, d: 0 }];
    while (queue.length) {
      let bi = 0;
      for (let i = 1; i < queue.length; i++) if (queue[i].d < queue[bi].d) bi = i;
      const cur = queue.splice(bi, 1)[0];
      if (cur.d > (dist.get(`${cur.x},${cur.y}`) ?? Infinity) + 1e-9) continue;
      for (const n of this.walkableNeighbors(cur.x, cur.y, actor)) {
        const nd = cur.d + Math.hypot(n.x - cur.x, n.y - cur.y);
        if (nd > maxMeters + 1e-9) continue;
        const nk = `${n.x},${n.y}`;
        if (nd < (dist.get(nk) ?? Infinity) - 1e-9) { dist.set(nk, nd); queue.push({ x: n.x, y: n.y, d: nd }); }
      }
    }
    const cells = [];
    for (const [k, d] of dist) { const [x, y] = k.split(',').map(Number); cells.push({ x, y, d }); }
    return { dist, cells };
  }

  // Зона хода (2.2): «круг», если препятствий нет (правило = евклид от точки
  // стояния до точки клика — правило = визуал), иначе «контур» по клеткам
  // (правило = метры пути). r = budget + 0.72 — до внешних УГЛОВ клеток зоны.
  // ДИСКИ (центр — клетка, радиус = budget − метры + 0.85) — общий источник
  // ПРАВИЛА (contains) и ВИЗУАЛА (view3d рисует их контур): правило = визуал
  // бит-в-бит. Прыжковые клетки включены отдельными дисками.
  /** @deprecated Только для js/combat.js в Node-smoke. Игра — DivOS.Core. */
  moveZone(sx, sy, budget, sfx = sx, sfy = sy, actor = null) {
    const res = this.reachableMeters(sx, sy, budget, actor);
    let circle = true;
    const rad = Math.ceil(budget + 1);
    outer:
    for (let dy = -rad; dy <= rad; dy++) {
      for (let dx = -rad; dx <= rad; dx++) {
        if (Math.hypot(dx, dy) > budget + 1e-9) continue;
        if (dx === 0 && dy === 0) continue;
        const x = sx + dx, y = sy + dy;
        const t = this.get(x, y);
        if (!t || !this.canStand(x, y, actor) || this.actorAt(x, y) || !res.dist.has(`${x},${y}`)) { circle = false; break outer; }
      }
    }
    const jumpCells = [];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const d = Math.max(Math.abs(x - sx), Math.abs(y - sy));
        if (d < 1 || d > JUMP_REACH) continue;
        if (!this.canEnter(x, y, 'jump')) continue;
        jumpCells.push({ x, y });
      }
    }
    const PAD = 0.85;
    const disks = [];
    // БАЗИС ПРАВИЛА: клетка точки = floor(bx) — клетка владеет бордом
    // [x, x+1). Hover виден ровно над такими квадратами → диски центрированы
    // в (x+0.5, y+0.5): белый контур = та же область, что разрешает hover.
    for (const c of res.cells) disks.push({ x: c.x + 0.5, y: c.y + 0.5, r: budget - c.d + PAD });
    for (const j of jumpCells) disks.push({ x: j.x + 0.5, y: j.y + 0.5, r: PAD });
    const contains = circle
      ? (px, py) => Math.hypot(px - sfx, py - sfy) <= budget + 0.72 + 1e-6
      : (px, py) => {
          let m = -Infinity;
          for (const d of disks) { const v = d.r - Math.hypot(px - d.x, py - d.y); if (v > m) m = v; }
          return m > 0;
        };
    if (circle) return { type: 'circle', cx: sfx, cy: sfy, r: budget + 0.72, budget, res, disks, jumpCells, contains };
    return { type: 'cells', cx: sfx, cy: sfy, r: 0, budget, res, disks, jumpCells, contains };
  }

  findPath(sx, sy, tx, ty, mover = null) {
    if (!this.canStand(tx, ty, mover)) return null;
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
        const path = [{ x: tx, y: ty }];
        let k = key(cur.x, cur.y);
        while (came.has(k)) {
          const prev = came.get(k);
          path.unshift({ x: prev.x, y: prev.y });
          k = key(prev.x, prev.y);
        }
        return path;
      }
      const neighbors = this.walkableNeighbors(cur.x, cur.y, mover);
      const adx = Math.abs(cur.x - tx);
      const ady = Math.abs(cur.y - ty);
      const beside = Math.max(adx, ady) === 1;
      const cornerOpen = adx !== 1 || ady !== 1
        || (this.canStand(cur.x + (tx - cur.x), cur.y, mover) && !this.actorAt(cur.x + (tx - cur.x), cur.y)
          && this.canStand(cur.x, cur.y + (ty - cur.y), mover) && !this.actorAt(cur.x, cur.y + (ty - cur.y)));
      if (this.canStand(tx, ty, mover) && beside && cornerOpen) {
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
    if (match) { this.wind = { ...match }; }
    else {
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

  setTileType(t, tileDef) { if (!t || !tileDef) return; t.id = tileDef.id; t.tile = tileDef; t.hp = tileDef.hp ?? 0; }

  orthogonalNeighbors(x, y) {
    const out = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const t = this.get(x + dx, y + dy);
      if (t) out.push(t);
    }
    return out;
  }

  propagateFields() {
    const events = [];
    const snapshot = [];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const t = this.tiles[y][x];
        if (t.field) snapshot.push({ t, f: { ...t.field } });
      }
    }
    const spawned = new Set();
    const keyOf = (t) => `${t.x},${t.y}`;
    const poisonMoves = [];
    for (const { t, f } of snapshot) {
      if (t.field !== null && t.field.el !== f.el) continue;
      const isLava = f.el === 'lava' || !!f.lava;
      if (f.el === 'fire' && !isLava) {
        if (t.tile === TILES.ICE) {
          this.setTileType(t, TILES.WATER);
          this.setField(t, makeField('water', 2, 1, { obscure: true, fireBoost: true }));
          events.push({ kind: 'melt', text: `Огонь растопил лёд на (${t.x},${t.y}) в пар`, x: t.x, y: t.y });
          continue;
        }
        if (t.tile === TILES.WATER) { this.setField(t, makeField('water', 2, 1, { obscure: true, fireBoost: true })); continue; }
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
      if (f.el === 'water' && !f.obscure) {
        for (const n of this.orthogonalNeighbors(t.x, t.y)) {
          if (n.field?.el === 'fire' && !n.field.lava) { n.field = null; spawned.add(keyOf(n)); }
          else if (n.field?.el === 'ice' && n.field.turns <= 1) { this.setField(n, makeField('water', 2, 1)); spawned.add(keyOf(n)); }
        }
        const downhill = this.orthogonalNeighbors(t.x, t.y).filter((n) => !spawned.has(keyOf(n)) && !n.field && this.canWalk(n.x, n.y) && n.elevation < t.elevation);
        if (downhill.length) {
          const dest = downhill[0];
          this.setField(dest, makeField('water', Math.max(2, f.turns), 1));
          spawned.add(keyOf(dest));
        } else if (f.spread > 0) {
          const flat = this.orthogonalNeighbors(t.x, t.y).filter((n) => !spawned.has(keyOf(n)) && !n.field && this.canWalk(n.x, n.y) && n.elevation <= t.elevation);
          if (flat.length) {
            const dest = flat[0];
            this.setField(dest, makeField('water', Math.max(2, f.turns), 1));
            spawned.add(keyOf(dest));
          }
        }
        continue;
      }
      if (f.el === 'ice') {
        const hotNear = this.orthogonalNeighbors(t.x, t.y).some((n) => n.field?.el === 'fire' || n.field?.el === 'lava' || n.field?.lava);
        if (hotNear) { this.setField(t, makeField('water', 2, 1)); spawned.add(keyOf(t)); }
        continue;
      }
      if (f.el === 'poison') {
        const nx = t.x + this.wind.dx;
        const ny = t.y + this.wind.dy;
        const dest = this.get(nx, ny);
        if (dest && this.canWalk(nx, ny)) { poisonMoves.push({ from: t, to: dest, field: f }); }
      }
    }
    for (const m of poisonMoves) { if (m.from.field?.el === 'poison') m.from.field = null; }
    for (const m of poisonMoves) {
      if (m.to.field?.el === 'fire') {
        this.setField(m.to, makeField('poison', Math.max(2, m.field.turns), 1, { dot: 'poison' }));
        events.push({ kind: 'poison_wind', text: `Ветер сдул ядовитое облако в пламя (${m.to.x},${m.to.y})`, x: m.to.x, y: m.to.y });
      } else {
        this.setField(m.to, makeField('poison', m.field.turns, m.field.power, { dot: m.field.dot || 'poison' }));
      }
    }
    return events;
  }

  tickFields() {
    const decayed = [];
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
    this.lastEnvEvents = this.propagateFields();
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
      while (pool.length && res.length < count) { const idx = Math.floor(Math.random() * pool.length); res.push(pool.splice(idx, 1)[0]); }
      return res;
    };
    const events = [];
    if (current === 'rain') {
      const dry = walkable.filter((t) => !t.field && t.tile === TILES.FLOOR);
      for (const t of pickRandom(dry, 3)) { this.setField(t, makeField('water', 3, 1)); events.push({ kind: 'weather_water', x: t.x, y: t.y }); }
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
      for (const t of walkable) { if (t.field?.el === 'fire') t.field.turns = Math.min(5, t.field.turns + 1); }
      events.push({ kind: 'weather', text: ignited.length ? 'Палящая жара воспламенила сухие участки поля!' : 'Жара усиливает и продлевает огонь на поле.' });
    } else if (current === 'fog') {
      const candidates = walkable.filter((t) => !t.field);
      const center = pickRandom(candidates, 1)[0];
      if (center) {
        for (const t of this.tilesInRadius(center.x, center.y, 1)) {
          if (this.canWalk(t.x, t.y) && !t.field) { this.setField(t, makeField('water', 3, 1, { obscure: true })); }
        }
        events.push({ kind: 'weather_fog', x: center.x, y: center.y });
      }
      events.push({ kind: 'weather', text: 'Густой туман опустился на часть поля, скрывая обзор.' });
    } else if (current === 'snow') {
      const wet = walkable.filter((t) => t.tile === TILES.WATER || (t.field?.el === 'water' && !t.field.obscure));
      const frozen = pickRandom(wet.length ? wet : walkable.filter((t) => !t.field), 2);
      for (const t of frozen) {
        this.setField(t, makeField('ice', 3, 1));
        for (const a of this.actorsAt(t.x, t.y)) { if (!a.isDead) applyStatus(a, 'slow', 1, 2); }
        events.push({ kind: 'weather_ice', x: t.x, y: t.y });
      }
      events.push({ kind: 'weather', text: 'Снег и мороз сковывают клетки ледяной коркой.' });
    }
    return { weather: this.weather, nextWeather: this.nextWeather, wind: this.wind, events };
  }
}

const CHAR_TILE = {
  '.': 0, '0': 0, '#': 1, '1': 1, '~': 2, '2': 2, 'o': 3, '3': 3,
  'c': 4, '4': 4, 'b': 5, '5': 5, '*': 6, '6': 6, 'i': 7, '7': 7, '=': 8, '8': 8, '^': 9, '9': 9,
  L: 10, l: 10,
  H: 11, h: 11,
};
