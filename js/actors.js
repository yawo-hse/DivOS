// =============================================================
// DivOS — актёры: герои и враги
// Свойства, станы, урон, отбрасывание, опыт и уровень
// =============================================================
import { STATUSES, CLASSES, CREATURES, SPELLS, LEARN_AT_LEVEL, ELEMENTS } from './config.js';
import { applyStatus, computeDamage, tickStatuses } from './physics.js';
import { ACTOR_HEIGHT, MOVE_MS_PER_CELL } from './scale.js';
import { footLift } from './world.js';
import { MICRO, microToBoard, microToBoardPoint } from './microgrid.js';

let _id = 0;

export class Actor {
  constructor(opts) {
    this.id = ++_id;
    this.name = opts.name;
    this.x = opts.x;
    this.y = opts.y;
    // Микро-позиция (уровень 2 «невидимой сетки»): mx = 3*x + ix, ix ∈ {0,1,2}.
    // Спавн — в центральном узле клетки; x/y — якорная клетка (всегда синхронны с mx/my).
    this.mx = opts.x * MICRO + 1;
    this.my = opts.y * MICRO + 1;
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

  // Точка стояния на поле (дробная, микро-сетка) — центр круга зоны хода.
  get standPoint() { return { x: microToBoard(this.mx), y: microToBoard(this.my) }; }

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
  // moveTo садит актёра в ЦЕНТРАЛЬНЫЙ узел клетки (ИИ, прыжок, лазание).
  // Точечная посадка (клик в место внутри клетки) — через moveToMicro.
  moveTo(x, y, world, path) {
    this.moveToMicro(x * MICRO + 1, y * MICRO + 1, world, path);
  }

  // Перемещение на микро-узел (mtx, mty): якорная клетка = клетка узла.
  // path — клетки маршрута (для анимации); последняя точка пути — сам узел.
  moveToMicro(mtx, mty, world, path) {
    // Якорная клетка — по дробной позиции на поле (визуально-верно, 2.1).
    const x = Math.floor((mtx - 1) / MICRO);
    const y = Math.floor((mty - 1) / MICRO);
    const toZ = world ? footLift(world.get(x, y)) : (this.z || 0);
    if (mtx !== this.mx || mty !== this.my) {
      const route = path && path.length >= 2 ? path : [{ x: this.x, y: this.y }, { x, y }];
      // z на точке пути, если задан, важнее высоты клетки — так рисуется дуга прыжка.
      const points = route.map((p, i) => {
        const last = i === route.length - 1;
        // Последняя точка — микро-узел: дробная координата внутри клетки.
        const b = last ? microToBoardPoint(mtx, mty) : { fx: p.x, fy: p.y };
        return {
          x: b.fx,
          y: b.fy,
          z: p.z ?? (world ? footLift(world.get(p.x, p.y)) : toZ),
        };
      });
      this.playMove(points);
      this.facing = this.facingTo(x, y);
    }
    this.x = x;
    this.y = y;
    this.mx = mtx;
    this.my = mty;
    this.z = toZ;
    this.anim.act = 1;
  }

  playMove(path) {
    this._movePath = path.map((p) => ({ x: p.x, y: p.y, z: p.z || 0 }));
    this._moveStart = Date.now();
    this._moveMs = Math.max(MOVE_MS_PER_CELL, (path.length - 1) * MOVE_MS_PER_CELL);
  }

  // Дробные координаты для отрисовки, пока идёт шаг. z — высота ног.
  // В покое — дробная позиция микро-узла (уровень 2): сетка не читается.
  renderPos() {
    const path = this._movePath;
    const rest = { x: microToBoard(this.mx), y: microToBoard(this.my), z: this.z || 0 };
    if (!path || path.length < 2) return rest;
    const u = Math.min(1, (Date.now() - this._moveStart) / this._moveMs);
    if (u >= 1) {
      this._movePath = null;
      return rest;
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

  // Отбрасывание (уровень 2 «невидимой сетки»): полёт НЕПРЕРЫВЕН —
  // микрошагами по ⅓ м, стена/актёр останавливают на границе клетки.
  // steps — в клетках (API прежний); from/to — дробные координаты поля (м)
  // для рагдолл-импульса. Возвращает объект-результат соударения:
  //   { moved, steps, stepsMicro, requested, impact, blockedBy, obstacle, from, to, dir }
  // impact — «непройденный» импульс в клеточных единицах (тюнинг слэма
  // прежний: сдвиг внутри последней клетки перед стеной не сжигает импульс).
  knockback(dx, dy, steps = 1) {
    const world = this.world;
    // Защита от рассинхрона x/y ↔ mx/my (прямые присваивания x/y вне moveTo):
    // стартуем полёт из центра фактической клетки.
    if (Math.floor((this.mx - 1) / MICRO) !== this.x || Math.floor((this.my - 1) / MICRO) !== this.y) {
      this.mx = this.x * MICRO + 1;
      this.my = this.y * MICRO + 1;
    }
    const fmx = this.mx, fmy = this.my;
    if (dx === 0 && dy === 0) {
      return this._kbResult(false, 0, steps, 0, 0, null, null, fmx, fmy, fmx, fmy, dx, dy);
    }
    let mx = fmx, my = fmy;
    let traveledMicro = 0;
    let blockedBy = null;
    let obstacle = null;
    const microSteps = Math.max(0, Math.round(steps * MICRO));
    // Непрерывная посадка (уровень 2.1): если полёт не заблокирован,
    // актёр летит ровно на запрошенную дистанцию (дробная позиция),
    // а не на ближайший узел сетки.
    const targetMx = fmx + dx * steps * MICRO;
    const targetMy = fmy + dy * steps * MICRO;
    for (let i = 0; i < microSteps; i++) {
      const nx = mx + dx, ny = my + dy;
      const cx = Math.floor((nx - 1) / MICRO), cy = Math.floor((ny - 1) / MICRO);
      const crossing = cx !== Math.floor((mx - 1) / MICRO) || cy !== Math.floor((my - 1) / MICRO);
      if (crossing) {
        // Переход в новую клетку — проверяем стену и занятость по якорям.
        if (!world.canWalk(cx, cy)) {
          const t = world.get(cx, cy);
          blockedBy = t?.tile?.destructible ? 'fragile' : 'wall';
          obstacle = { x: cx, y: cy, tile: t?.tile ?? null };
          break;
        }
        const other = world.actorAt(cx, cy);
        if (other) {
          blockedBy = 'actor';
          obstacle = { x: cx, y: cy, actor: other };
          break;
        }
      }
      mx = nx; my = ny; traveledMicro += 1;
    }
    if (traveledMicro === microSteps && microSteps > 0) { mx = targetMx; my = targetMy; }
    const moved = traveledMicro > 0;
    if (moved) this.moveToMicro(mx, my, world, null);
    // Импульс в клеточных единицах (старый тюнинг слэма/стана не меняется).
    const crossedCells = Math.floor(traveledMicro / MICRO);
    const impact = Math.max(0, steps - crossedCells);
    return this._kbResult(moved, traveledMicro / MICRO, steps, traveledMicro, impact, blockedBy, obstacle, fmx, fmy, mx, my, dx, dy);
  }

  _kbResult(moved, steps, requested, stepsMicro, impact, blockedBy, obstacle, fmx, fmy, tmx, tmy, dx = 0, dy = 0) {
    return {
      moved,
      steps,
      stepsMicro,
      requested,
      impact,
      blockedBy,
      obstacle,
      from: { x: (fmx - 1) / MICRO, y: (fmy - 1) / MICRO },
      to: { x: (tmx - 1) / MICRO, y: (tmy - 1) / MICRO },
      // Направление толчка (для ragdoll-импульса в view3d).
      dir: { x: Math.sign(tmx - fmx) || Math.sign(dx || 0), y: Math.sign(tmy - fmy) || Math.sign(dy || 0) },
    };
  }

  serialize() {
    return {
      name: this.name, id: this.id, x: this.x, y: this.y, mx: this.mx, my: this.my,
      hp: this.hp, maxHp: this.maxHp,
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
