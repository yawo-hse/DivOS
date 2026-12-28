// @ts-check
// =============================================================
// DivOS — тени мира и актёров моста (без игровых правил).
// ShadowWorld — лёгкие клетки/актёры/погода для ui.js + view3d.js;
// ShadowActor — DTO актёра + интерполяция шага.
// =============================================================
import { MICRO, microToBoard } from './microgrid.js';

export class ShadowActor {
  constructor(dto) {
    this.id = dto.id;
    this.anim = { bob: Math.random() * Math.PI * 2, act: 0, hurt: 0, slam: 0 };
    this._movePath = null;
    this._moveStart = 0;
    this._moveMs = 300;
    this._moveStamp = -1;
    this.apply(dto);
  }

  apply(dto) {
    this.name = dto.name;
    this.x = dto.x;
    this.y = dto.y;
    // Непрерывная микро-позиция (уровень 2.1): отдых в точке посадки,
    // а не в центре якорной клетки. Нет в DTO — центр клетки (ИИ/спавны).
    this.mx = Number.isFinite(dto.mx) ? dto.mx : this.x * MICRO + 1;
    this.my = Number.isFinite(dto.my) ? dto.my : this.y * MICRO + 1;
    this.z = dto.z || 0;
    this.facing = dto.facing || 0;
    this.isPlayer = !!dto.isPlayer;
    this.isAlly = !!dto.isAlly;
    this.isSummon = !!dto.isSummon;
    this.team = dto.team;
    this.template = dto.template || '';
    this.color = dto.color || '#8a8a8a';
    this.hp = dto.hp;
    this.maxHp = dto.maxHp;
    this.mp = dto.mp;
    this.maxMp = dto.maxMp;
    this.level = dto.level;
    this.xp = dto.xp;
    this.str = dto.str;
    this.dex = dto.dex;
    this.int = dto.int;
    this.armor = dto.armor;
    this.ap = dto.ap;
    this.movePerAp = dto.movePerAp;
    this.moveBudgetM = Number.isFinite(dto.moveBudgetM) ? dto.moveBudgetM : dto.movePerAp;
    this.godMode = !!dto.godMode;
    this.crouched = !!dto.crouched;
    this.heightM = dto.heightM;
    this.spells = dto.spells || [];
  }

  // Порт Actor.renderPos из js/actors.js: интерполяция по пути.
  // Точка стояния на поле (дробная) — центр круга зоны хода (2.2).
  get standPoint() { return { x: microToBoard(this.mx), y: microToBoard(this.my) }; }

  renderPos() {
    const rest = { x: microToBoard(this.mx), y: microToBoard(this.my), z: this.z || 0 };
    const path = this._movePath;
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

  xpToNext() { return 20 + this.level * 18; }
}

export class ShadowWorld {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.tiles = [];
    for (let y = 0; y < h; y++) {
      const row = [];
      for (let x = 0; x < w; x++) row.push(null);
      this.tiles.push(row);
    }
    this.actors = [];
    this.weather = 'clear';
    this.nextWeather = 'rain';
    this.wind = { dx: 1, dy: 0, name: 'Восток', arrow: '→' };
  }

  get(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
    return this.tiles[y][x];
  }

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

  allActors() {
    return this.actors.slice();
  }

  // Зоны хода у ShadowWorld НЕТ (PR5): зона только из DivOS.Core
  // (state → DTO → js/zoneOutline.js). Не добавлять JS-reach/moveZone.
  // Правила проходимости/занятости — тоже только в ядре: canEnter/actorAt/
  // actorsAt удалены как мёртвые (живой граф импортов их не вызывал;
  // контракт — test/state_delta.test.mjs). Тень = клетки + актёры + погода.
}
