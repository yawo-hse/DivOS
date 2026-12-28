// =============================================================
// DivOS — СВОБОДНЫЕ ЖИТЕЛИ МИРА (сага «Свободный мир», ч.1): обломки.
// =============================================================
// Первый класс сущностей БЕЗ клетки: непрерывная позиция/скорость/углы,
// физика cannon-es (полёт, отскок, сон на покое). Правила игры обломки
// НЕ видят: проекция в клетки = пустая (они не блокируют, не таргетятся,
// не горят) — поэтому их можно запустить без риска для дискретной логики.
//
// Инверсия зависимостей (цель саги): не «мир живёт в клетках», а
// «свободные тела живут в мире; клетки — одна из проекций». Ч.1
// демонстрирует инверсию в чистом виде: проекция пуста, координаты
// дробные, никаких id клеток.
//
// Тело системы: cannon-es (адаптер physics3d.js), статика сцены
// собирается из клеток-преград и пропов при смене сигнатуры мира.
// Обломки — динамические щепки: взлёт, кувырок, отскок, засыпание.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { Engine, createFreeWorld, GROUND_EPS, FIXED_DT } from './physics3d.js';
import { TILES } from './config.js';
import { FLOOR_TOP_M, TILE_TOPS, CELL_M } from './scale.js';
import { tuneValue } from './tuning.js';

const WOOD_COLORS = [0xa0713f, 0x8a5a30, 0xb98a52];
const MAX_STEPS_PER_TICK = () => tuneValue('physics.debrisMaxStepsPerTick');

/** Габариты статик-коробки пропа (полуразмеры, м) по тайлу. Карточка
 * сущности (docs/entity-cards.md): размеры — ДАННЫЕ (staticHalf*);
 * if-таблица — fallback для тайлов без карточки. */
export function propStaticHalf(t) {
  const c = t?.tile;
  if (c?.staticHalfX != null) {
    const r = { x: c.staticHalfX, y: c.staticHalfY, z: c.staticHalfZ };
    // Машина состояний (этап 2): культя разрезанного пропа — силуэт по CutTopM.
    if (t.cut && c.cutTopM != null && c.topM) r.y *= c.cutTopM / c.topM;
    return r;
  }
  // ЯВНЫЙ fallback (фаза B, PR-C): статик-силуэт — данные карточки
  // (staticHalf*); ветки ниже — для тайлов без карточки (headless).
  const id = c?.id;
  if (id === TILES.CRATE.id) return { x: 0.43, y: 0.4, z: 0.43 };   // 0.86×0.8
  if (id === TILES.BARREL.id) return { x: 0.36, y: 0.525, z: 0.36 }; // r0.38 → бокс
  if (id === TILES.CRYSTAL.id) return { x: 0.34, y: 0.5, z: 0.34 };  // 0.68×1.0 (низ)
  return null;
}

export class DebrisSystem {
  constructor({ rng = Math.random, maxChips = 120, scene = null } = {}) {
    this._rng = rng;
    this._maxChips = maxChips;
    this._scene = scene;
    this._world = null;
    this._ground = null;   // плоскость (плоский мир) ИЛИ null при heightfield
    this._hf = null;       // heightfield рельефа (surfaceAt задан)
    this._groundY = FLOOR_TOP_M;
    this._surfaceAt = null; // (mx, mz) → Y сглаженной поверхности | null
    this._statics = [];
    this._sig = '';
    this._chips = []; // { body, mesh, half, born }
    this._acc = 0;
    this._seq = 0;
    this._geo = null;
    this._mats = null;
  }

  attach(scene) { this._scene = scene; }

  get count() { return this._chips.length; }
  get resting() { return this._chips.filter((c) => c.body.sleepState === 2).length; }

  _ensureWorld() {
    if (this._world) return;
    this._world = createFreeWorld();
    // Плоскость-страховка ВСЕГДА в мире: ловит щепки, улетевшие за край
    // heightfield (рельеф покрывает только карту), и служит полом плоского
    // мира. На рельефе она лежит ПОД heightfield и не мешает.
    this._ground = Engine.ground(this._world, this._groundY);
  }

  /**
   * Ground-статик под surfaceAt: heightfield (w+1)×(h+1) узлов с шагом 1 м.
   * Поворот -90° по X: локальная высота (Z shape) → мировой Y, локальный
   * Y → мировой -Z; позиция ставит узел (0,0) в (-w/2, +h/2).
   * Высоты — АБСОЛЮТНЫЕ метры renderedSurfaceY (единая функция с рендером).
   */
  _buildGround(surfaceAt, w, h) {
    if (this._hf) { this._world.removeBody(this._hf); this._hf = null; }
    if (!surfaceAt) return;
    const data = [];
    for (let xi = 0; xi <= w; xi++) {
      const col = [];
      for (let yi = 0; yi <= h; yi++) {
        const mx = xi - w / 2;
        const mz = h / 2 - yi;
        col.push(surfaceAt(mx, mz) ?? this._groundY);
      }
      data.push(col);
    }
    this._hf = Engine.staticHeightfield(this._world, data, 1);
    this._hf.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this._hf.position.set(-w / 2, 0, h / 2);
  }

  /**
   * Статика сцены из клеток. Перестройка при смене сигнатуры мира
   * (id/oid/elevation любой клетки: разрушение, телекинез, редактор).
   * opts: groundY, tileTop(t)→м, cellCenter(x,y)→{mx,mz} (метры).
   */
  syncStatics(world, opts = {}) {
    if (!world?.tiles) return false;
    this._w = world.w; this._h = world.h; // для репорта поз (полевые координаты)
    const tileTop = opts.tileTop || ((t) => (t.tile?.topM ?? TILE_TOPS.STONE));
    const cellCenter = opts.cellCenter || ((x, y) => ({ mx: x + 0.5, mz: y + 0.5 }));
    const surfaceAt = opts.surfaceAt || null;
    if (opts.groundY != null && opts.groundY !== this._groundY) {
      this._groundY = opts.groundY;
      if (this._world && this._ground) this._ground.position.y = this._groundY - GROUND_EPS;
    }
    // Сигнатура: elevM (сглаженный рельеф) обязана входить — иначе heightfield
    // не перестроится вслед за рельефом.
    let sig = `${world.w}|${world.h}|${this._groundY}|${surfaceAt ? 'hf' : 'pl'}`;
    for (const row of world.tiles) {
      for (const t of row) sig += `|${t.id},${t.oid ?? 0},${t.elevM ?? t.elevation ?? 0},${t.destroyed ? 1 : 0}`;
    }
    if (sig === this._sig && surfaceAt === this._surfaceAt) return false;
    this._sig = sig;
    this._surfaceAt = surfaceAt;
    this._ensureWorld();
    // Рельеф мог появиться/исчезнуть: ground-статик пересобирается всегда
    // при смене surfaceAt (внутри _buildGround).
    if (surfaceAt !== this._groundSurfaceAt) {
      this._groundSurfaceAt = surfaceAt;
      this._buildGround(surfaceAt, world.w, world.h);
    }

    for (const b of this._statics) this._world.removeBody(b);
    this._statics = [];

    // База клетки: сглаженная поверхность (рельеф) или плоский пол.
    const baseAt = (mx, mz) => (surfaceAt ? (surfaceAt(mx, mz) ?? this._groundY) : this._groundY);

    for (const row of world.tiles) {
      for (const t of row) {
        if (t.destroyed || !t.tile) continue;
        const { mx, mz } = cellCenter(t.x, t.y);
        const ph = propStaticHalf(t);
        const base = baseAt(mx, mz);
        if (ph) {
          // Проп (ящик/бочка/кристалл): силуэт по footprint, НЕ вся клетка —
          // иначе щепки лежат на невидимых углах куба. База — поверхность.
          this._statics.push(Engine.staticBox(this._world,
            { x: ph.x, y: ph.y, z: ph.z },
            { x: mx, y: base + ph.y, z: mz }));
        } else if (t.tile.solid) {
          // Стена/башня: полная клетка от поверхности до верха (meshTop).
          const top = tileTop(t);
          const h = Math.max(0.1, top - base + GROUND_EPS);
          this._statics.push(Engine.staticBox(this._world,
            { x: 0.5, y: h / 2, z: 0.5 },
            { x: mx, y: base + h / 2, z: mz }));
        }
      }
    }
    return true;
  }

  /**
   * Взрыв в мировых метрах: сноп щепок из точки (mx, topY, mz).
   * Возвращает число созданных обломков.
   */
  spawnBurst(mx, mz, topY, { count = 14, power = 1 } = {}) {
    this._ensureWorld();
    const made = [];
    for (let i = 0; i < count; i++) this._spawnChip(mx, mz, topY, power, made);
    this._enforceCap();
    return made.length;
  }

  _spawnChip(mx, mz, topY, power, made) {
    const thin = this._rng() < 0.6; // доски против чурок
    const hx = 0.02 + this._rng() * (thin ? 0.055 : 0.05);
    const hy = thin ? 0.008 + this._rng() * 0.012 : 0.02 + this._rng() * 0.03;
    const hz = 0.02 + this._rng() * (thin ? 0.075 : 0.05);
    const body = Engine.dynamicBody(this._world, {
      pos: { x: mx + (this._rng() - 0.5) * 0.3, y: topY + this._rng() * 0.15, z: mz + (this._rng() - 0.5) * 0.3 },
      quat: { x: this._rng() - 0.5, y: this._rng() - 0.5, z: this._rng() - 0.5, w: this._rng() },
      mass: 0.3,
    });
    Engine.addBox(body, { x: hx, y: hy, z: hz }, { x: 0, y: 0, z: 0 });
    // Щепки гасят вращение быстрее рэгдолла (0.35): раньше засыпают,
    // не дребезжат на ребре — e^(−0.6t) за 5 с съедает ~95%.
    body.angularDamping = 0.6;
    const a = this._rng() * Math.PI * 2;
    const rad = (0.6 + this._rng() * 2.8) * power;
    Engine.setVelocity(body, {
      x: Math.cos(a) * rad,
      y: (2.0 + this._rng() * 2.5) * power,
      z: Math.sin(a) * rad,
    });
    Engine.setAngularVelocity(body, {
      x: (this._rng() - 0.5) * 18,
      y: (this._rng() - 0.5) * 18,
      z: (this._rng() - 0.5) * 18,
    });
    const chip = { body, mesh: null, half: { x: hx, y: hy, z: hz }, born: ++this._seq, colorIdx: (this._rng() * WOOD_COLORS.length) | 0, age: 0, slow: 0 };
    this._chips.push(chip);
    this._ensureMesh(chip);
    made.push(chip);
  }

  _ensureMesh(chip) {
    if (!this._scene || chip.mesh) return;
    if (!this._geo) {
      this._geo = new THREE.BoxGeometry(1, 1, 1);
      this._mats = WOOD_COLORS.map((c) => new THREE.MeshLambertMaterial({ color: c }));
    }
    const mesh = new THREE.Mesh(this._geo, this._mats[chip.colorIdx]);
    mesh.scale.set(chip.half.x * 2, chip.half.y * 2, chip.half.z * 2);
    this._scene.add(mesh);
    chip.mesh = mesh;
  }

  /** Кап обломков: старейшие СПЯЩИЕ (затем любые) убираются. */
  _enforceCap() {
    while (this._chips.length > this._maxChips) {
      const idx = this._chips.findIndex((c) => c.body.sleepState === 2);
      this._remove(idx >= 0 ? idx : 0);
    }
  }

  _remove(i) {
    const c = this._chips[i];
    if (!c) return;
    if (c.mesh && this._scene) this._scene.remove(c.mesh);
    this._world.removeBody(c.body);
    this._chips.splice(i, 1);
  }

  /** Тик: статика по сигнатуре мира, фиксированные шаги, синк мешей. */
  /**
   * Снимок поз ОСЕВШИХ крупных обломков (сага этап 1b «диски занятости»):
   * [{ oid, fx, fy, roof, half }] — полевые координаты, roof = верх тела
   * (центр+полувысота), half — горизонтальный полуразмер (охватывающий круг).
   * Только СПЯЩИЕ (sleepState === 2 — ручной сон системы); мелочь
   * (< 0.15 м) — мусор, ядро не грузим. Полный список — замена в ядре.
   */
  drainDebrisPoses() {
    if (!this._world || !this._w) return [];
    const offX = (this._w - 1) / 2, offY = (this._h - 1) / 2;
    const out = [];
    for (const c of this._chips) {
      if (c.body.sleepState !== 2) continue; // ещё не осел / снова летит
      const half = Math.max(c.half.x, c.half.z);
      if (half < 0.15) continue;
      const p = c.body.position;
      const fx = p.x / CELL_M + offX, fy = p.z / CELL_M + offY;
      const roof = p.y + c.half.y;
      out.push({ oid: c.born, fx: Math.round(fx * 1000) / 1000, fy: Math.round(fy * 1000) / 1000, roof: Math.round(roof * 1000) / 1000, half });
    }
    return out;
  }

  update(dt, world, opts = {}) {
    if (world) this.syncStatics(world, opts);
    if (!this._world || this._chips.length === 0) return;
    this._acc = Math.min(this._acc + Math.max(0, dt), FIXED_DT * MAX_STEPS_PER_TICK());
    while (this._acc >= FIXED_DT) {
      Engine.step(this._world, FIXED_DT);
      this._acc -= FIXED_DT;
    }
    // СОН ЩЕПОК (ручной, детерминированный). Уроки cannon-es: sleepTick
    // смотрит скорость ТОЛЬКО в момент тика (контактные микро-подпрыги
    // сбрасывают SLEEPY), а контактная трение не гасит спин «монетки»
    // (av ≈ 5 рад/с при v ≈ 0 — щепка крутится на месте минутами).
    // Решение: щепка почти стоит ЛИНЕЙНО (v² < 0.01) → глушим ВЕСЬ
    // угловой момент ×0.85/тик; секунда неподвижности → body.sleep().
    // Кувырки в полёте (v высокая) не трогаются. Hard-sleep через 10 с.
    const dts = Math.min(Math.max(0, dt), 0.05);
    for (const c of this._chips) {
      const b = c.body;
      if (b.sleepState !== 2) {
        c.age += dts;
        if (b.velocity.lengthSquared() < 0.01) {
          c.slow += dts;
          b.angularVelocity.scale(0.85, b.angularVelocity);
          if (c.slow >= 1.0 || c.age > 10) b.sleep();
        } else {
          // Затухание, а не сброс в ноль: контактные спайки cannon
          // (один тик v > 0.1 м/с) не должны стирать секунду покоя.
          c.slow = Math.max(0, c.slow - 4 * dts);
        }
      }
      if (!c.mesh) continue;
      c.mesh.position.set(b.position.x, b.position.y, b.position.z);
      c.mesh.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    }
  }

  clear() {
    for (let i = this._chips.length - 1; i >= 0; i--) this._remove(i);
    this._statics = [];
    this._world = null;
    this._ground = null;
    this._hf = null;
    this._sig = '';
    this._surfaceAt = null;
    this._groundSurfaceAt = undefined;
  }
}

// Виден в HUD (перестройка статики, кап, сон) — живой отчёт отладки.
export const DEBRIS_BUILD = 'dev';
