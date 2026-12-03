// =============================================================
// DivOS — актёры: герои и враги
// Свойства, станы, урон, отбрасывание, опыт и уровень
// =============================================================
import { STATUSES, CLASSES, CREATURES, SPELLS, LEARN_AT_LEVEL, ELEMENTS } from './config.js';
import { applyStatus, computeDamage, tickStatuses } from './physics.js';
import { ACTOR_HEIGHT, MOVE_MS_PER_CELL } from './scale.js';
import { footLift } from './world.js';

let _id = 0;

export class Actor {
  constructor(opts) {
    this.id = ++_id;
    this.name = opts.name;
    this.x = opts.x;
    this.y = opts.y;
    this.isPlayer = !!opts.isPlayer;
    this.team = opts.team || (this.isPlayer ? 'player' : 'enemy');
    this.isAlly = !!opts.isAlly || (this.team === 'player' && !this.isPlayer);
    this.isSummon = !!opts.isSummon;
    this.ownerId = opts.ownerId ?? null;
    this.onHitField = opts.onHitField ?? null;
    this.template = opts.template;

    this.maxHp = opts.maxHp ?? 20;
    this.hp = this.maxHp;
    this.maxMp = opts.maxMp ?? 0;
    this.mp = this.maxMp;
    this.str = opts.str ?? 2;
    this.dex = opts.dex ?? 2;
    this.int = opts.int ?? 2;
    this.armor = opts.armor ?? 0;
    this.attack = opts.attack ?? 4;   // базовый урон атаки
    this.reach = opts.reach ?? 1;     // дальность атаки в клетках
    this.moveSpeed = opts.moveSpeed ?? 3; // клетки за 1 ход (при 1 AP)
    this.size = opts.size ?? 0.9;
    this.color = opts.color ?? '#8a8a8a';
    this.ai = opts.ai ?? 'melee';
    this.xp = 0;
    this.level = 1;
    this.items = { ...(opts.items ?? {}) };
    this.spells = [...(opts.spells ?? [])];
    this.statuses = new Map();
    this.isDead = false;
    this.facing = opts.facing ?? 0; // 0=север (вверх по карте)
    this.z = 0; // высота ног (м), как footLift / cellPos lift
    this.heightM = opts.heightM;
    this.anim = { bob: Math.random() * Math.PI * 2, hurt: 0, act: 0, slam: 0 };
    this.lastAction = '';
    // God-mode: актёр не получает урон и не умирает (для спокойного тестирования).
    this.godMode = false;
  }

  isFriendlyTo(other) {
    return !!other && this.team === other.team;
  }

  // ---- Скорость и модификаторы ---------------------------
  get movePerAp() {
    const slow = this.statuses.has('slow') ? 0.6 : 1;
    const freeze = this.statuses.has('freeze') || this.statuses.has('stun');
    if (freeze) return 0;
    return Math.max(1, Math.round(this.moveSpeed * slow));
  }

  get vulnerable() {
    // Легкие существа хуже переносят лед и землю
    return {};
  }

  statusPower(key) {
    const s = this.statuses.get(key);
    return s ? s.power : 1;
  }

  // ---- Урон ---------------------------------------------
  takeDamage(amount, meta = {}) {
    if (this.isDead) return;
    // God-mode: урон пропускается, HP удерживается на максимуме.
    if (this.godMode) {
      this.hp = this.maxHp;
      return;
    }
    this.hp -= amount;
    this.anim.hurt = 1;
    if (this.hp <= 0) {
      this.hp = 0;
      this.die(meta);
    }
  }

  heal(amount) {
    this.hp = Math.min(this.maxHp, this.hp + amount);
  }

  restoreMp(amount) {
    this.mp = Math.min(this.maxMp, this.mp + amount);
  }

  die(meta = {}) {
    if (this.isDead) return;
    this.isDead = true;
    this.justDied = true;
    this.hp = 0;
    if (this.onDeath) this.onDeath();
  }

  // ---- Уровень и опыт ------------------------------------
  gainXp(n) {
    this.xp += n;
    let need = this.xpToNext();
    let leveled = false;
    while (this.xp >= need) {
      this.xp -= need;
      this.level += 1;
      leveled = true;
      this.onLevelUp();
      need = this.xpToNext();
    }
    return leveled;
  }

  xpToNext() { return 20 + this.level * 18; }

  onLevelUp() {
    const before = this.spells.length;
    this.maxHp += 6;
    this.hp = this.maxHp;
    this.maxMp += 4;
    this.mp = this.maxMp;
    this.str += 1;
    this.dex += 1;
    this.int += 1;
    // Изучить новые заклинания класса
    const learn = LEARN_AT_LEVEL[this.level];
    if (learn && this.template) {
      for (const sid of learn[this.template] || []) {
        if (!this.spells.includes(sid)) this.spells.push(sid);
      }
    }
    return this.spells.length > before;
  }

  knowsSpell(id) { return this.spells.includes(id); }

  // ---- Станы -------------------------------------------
  tickStatuses(dt = 1) {
    return tickStatuses(this, dt);
  }

  endTurn() {
    for (const [k, s] of this.statuses) {
      if (s.turns === undefined) continue;
      s.turns -= 1;
      if (s.turns <= 0) this.statuses.delete(k);
    }
  }

  // ---- Движение и отбрасывание --------------------------
  // path — клетки от текущей до новой, включая обе. Без path скользит по прямой.
  moveTo(x, y, world, path) {
    const toZ = world ? footLift(world.get(x, y)) : (this.z || 0);
    if (x !== this.x || y !== this.y) {
      const route = path && path.length >= 2 ? path : [{ x: this.x, y: this.y }, { x, y }];
      // z на точке пути, если задан, важнее высоты клетки — так рисуется дуга прыжка.
      this.playMove(route.map((p) => ({
        x: p.x,
        y: p.y,
        z: p.z ?? (world ? footLift(world.get(p.x, p.y)) : toZ),
      })));
      this.facing = this.facingTo(x, y);
    }
    this.x = x;
    this.y = y;
    this.z = toZ;
    this.anim.act = 1;
  }

  playMove(path) {
    this._movePath = path.map((p) => ({ x: p.x, y: p.y, z: p.z || 0 }));
    this._moveStart = Date.now();
    this._moveMs = Math.max(MOVE_MS_PER_CELL, (path.length - 1) * MOVE_MS_PER_CELL);
  }

  // Дробные координаты для отрисовки, пока идёт шаг. z — высота ног.
  renderPos() {
    const path = this._movePath;
    if (!path || path.length < 2) return { x: this.x, y: this.y, z: this.z || 0 };
    const u = Math.min(1, (Date.now() - this._moveStart) / this._moveMs);
    if (u >= 1) {
      this._movePath = null;
      return { x: this.x, y: this.y, z: this.z || 0 };
    }
    const n = path.length - 1;
    // Easing на весь путь (разгон → круиз → торможение): послегментный
    // smoothstep давал «остановку» в каждой клетке — движение читалось шагами.
    const ue = u * u * (3 - 2 * u);
    const t = ue * n;
    const i = Math.min(n - 1, Math.floor(t));
    const f = t - i;
    const a = path[i];
    const b = path[i + 1];
    return {
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      z: (a.z || 0) + ((b.z || 0) - (a.z || 0)) * f,
    };
  }

  // 8 направлений с шагом 45°: 0=север, 1=СВ, 2=восток, 3=ЮВ, 4=юг, 5=ЮЗ, 6=запад, 7=СЗ.
  // Атака по диагонали и прыжок тоже дают корректный поворот, а не «ближайшую сторону света».
  facingTo(x, y) {
    const dx = x - this.x, dy = y - this.y;
    if (dx === 0 && dy === 0) return this.facing;
    const oct = Math.round(Math.atan2(dx, -dy) / (Math.PI / 4));
    return ((oct % 8) + 8) % 8;
  }

  // Отбрасывание на `steps` клеток, пока не упёрся в препятствие.
  // Возвращает объект-результат соударения (нужен для слэма — удара об стену/ящик/актёра):
  //   { moved, steps, requested, blockedBy, obstacle, from, to }
  // blockedBy: null | 'wall' | 'fragile' | 'actor'
  // obstacle:  { x, y, tile?, actor? } либо null
  knockback(dx, dy, steps = 1) {
    const fx = this.x, fy = this.y;
    if (dx === 0 && dy === 0) {
      return this._kbResult(false, 0, steps, null, null, fx, fy, fx, fy, dx, dy);
    }
    const world = this.world;
    let x = fx, y = fy;
    let moved = false;
    let blockedBy = null;
    let obstacle = null;
    for (let i = 0; i < steps; i++) {
      const nx = x + dx, ny = y + dy;
      if (!world.canWalk(nx, ny)) {
        const t = world.get(nx, ny);
        blockedBy = t?.tile?.destructible ? 'fragile' : 'wall';
        obstacle = { x: nx, y: ny, tile: t?.tile ?? null };
        break;
      }
      const other = world.actorAt(nx, ny);
      if (other) {
        blockedBy = 'actor';
        obstacle = { x: nx, y: ny, actor: other };
        break;
      }
      x = nx; y = ny; moved = true;
    }
    if (moved) this.moveTo(x, y, world);
    const traveled = moved ? Math.abs(x - fx) + Math.abs(y - fy) : 0;
    return this._kbResult(moved, traveled, steps, blockedBy, obstacle, fx, fy, x, y, dx, dy);
  }

  _kbResult(moved, steps, requested, blockedBy, obstacle, fx, fy, tx, ty, dx = 0, dy = 0) {
    return {
      moved,
      steps,
      requested,
      blockedBy,
      obstacle,
      from: { x: fx, y: fy },
      to: { x: tx, y: ty },
      // Направление толчка (для ragdoll-импульса в view3d).
      dir: { x: Math.sign(tx - fx) || Math.sign(dx || 0), y: Math.sign(ty - fy) || Math.sign(dy || 0) },
    };
  }

  serialize() {
    return {
      name: this.name, id: this.id, x: this.x, y: this.y, hp: this.hp, maxHp: this.maxHp,
      mp: this.mp, maxMp: this.maxMp, level: this.level, xp: this.xp, isPlayer: this.isPlayer,
      team: this.team, isAlly: this.isAlly, isSummon: this.isSummon,
      spells: this.spells, armor: this.armor, statuses: [...this.statuses.keys()],
    };
  }
}

// Создание героя из класса
export function createHero(clsId, x, y) {
  const cls = CLASSES[clsId];
  const hero = new Actor({
    name: `Герой (${cls.name})`,
    x, y, isPlayer: true, team: 'player', template: clsId,
    maxHp: cls.hp, maxMp: cls.mp, str: cls.str, dex: cls.dex, int: cls.int,
    attack: 4 + cls.str, reach: 1, moveSpeed: 4,
    armor: cls.proficiency === 'physical' ? 6 : 2,
    color: '#d8d8e8', spells: cls.spells, items: cls.startItems,
    heightM: ACTOR_HEIGHT.HERO,
  });
  return hero;
}

// Создание существа (врага или призывного союзника) из шаблона
export function createCreature(templateId, x, y, opts = {}) {
  const t = CREATURES[templateId];
  const team = opts.team || (t.isSummon ? 'player' : 'enemy');
  const a = new Actor({
    name: t.name, x, y, template: templateId,
    team,
    isAlly: opts.isAlly ?? (team === 'player'),
    isSummon: !!t.isSummon,
    ownerId: opts.ownerId ?? null,
    onHitField: t.onHitField ?? null,
    maxHp: t.hp, maxMp: t.mp, str: t.str, dex: t.dex, int: t.int,
    attack: t.attack, reach: t.reach, moveSpeed: 3,
    color: t.color, ai: t.ai, spells: t.spells, heightM: t.heightM,
    onDeath: t.onDeath ? () => {} : undefined,
  });
  a.templateData = t;
  a.vulnerability = {};
  a.resistance = {};
  if (templateId === 'slime') { a.vulnerability = { fire: 0.5, electricity: 0.3 }; a.resistance = { poison: 0.5 }; }
  if (templateId === 'mage_foe') { a.resistance = { arcane: -0.3, physical: 0.1 }; }
  if (templateId === 'brute') { a.resistance = { physical: 0.2, fire: 0.1 }; }
  if (templateId === 'fire_elemental') { a.resistance = { fire: 0.8 }; a.vulnerability = { water: 0.5, ice: 0.5 }; }
  if (templateId === 'water_elemental') { a.resistance = { water: 0.8, ice: 0.5 }; a.vulnerability = { electricity: 0.5 }; }
  if (templateId === 'poison_elemental') { a.resistance = { poison: 0.8 }; a.vulnerability = { fire: 0.4 }; }
  return a;
}
