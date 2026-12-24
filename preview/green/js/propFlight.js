// =============================================================
// DivOS — этап 1 «живые пропы»: 3D-полёт ящика/бочки (cannon-es).
// Логическую клетку меняет ЯДРО (PushDestructible) сразу; полёт —
// ВИЗУАЛ от A к B с честной баллистикой (стартовая скорость решает
// задачу попадания в B), отскоками и посадкой — доводка 200 мс в
// клетку B (решение юзера). Контакт с актёром на скорости ≥ 1.5 м/с
// (дебаунс 0.5 с на пару тело-цель, решение юзера) → факт
// CollisionFact в ядро: { TargetActorId, Speed, Mass, DamageEstimate }.
// Грунт — heightfield renderedSurfaceY (как у обломков, debris.js);
// актёры — кинематические сферы-прокси. Мир один на все летящие пропы.
// =============================================================
import * as CANNON from './vendor/cannon-es.js';
import { Engine, FIXED_DT } from './physics3d.js';
import { CELL_M } from './scale.js';

const REST_MS = 120; // скорость ниже порога столько мс → посадка
const REST_V2 = 0.09; // (0.3 м/с)² — порог линейной скорости покоя
const REST_W2 = 0.06; // порог угловой скорости покоя
const SETTLE_MS = 200; // доводка в клетку B (решение юзера)
const IMPACT_V = 1.5; // порог факта, м/с (решение юзера)
const DEBOUNCE_MS = 500; // на пару (тело, цель), решение юзера
const KE_PER_DAMAGE = 120; // джоулей за 1 ед. честной оценки урона
const MAX_FLIGHT_MS = 4000; // страховка от вечного полёта
const PROXY_R = 0.55; // радиус сферы-прокси актёра
const PROXY_H = 0.85; // центр прокси над стопами

export class PropFlightSystem {
  /** @param {{onFacts?: (facts: object[]) => void, onDone?: (oid: number) => void, now?: () => number}} opts */
  constructor(opts = {}) {
    this._onFacts = opts.onFacts || null;
    this._onDone = opts.onDone || null;
    this._now = opts.now || (() => Date.now());
    this._world = null;
    this._hf = null;
    this._hfSig = '';
    this._w = 0; this._h = 0;
    this._surfaceAt = null; // (mx, mz) → высота, борд-метры
    this._flights = new Map(); // oid → flight
    this._proxies = new Map(); // actorId → body
    this._actorTargets = new Map(); // actorId → {mx, my, mz}
    this._debounce = new Map(); // `${oid}:${actorId}` → ts
    this._pendingFacts = [];
  }

  /**
   * Мир/рельеф по сигнатуре. surfaceAt — высота ОТРИСОВАННОЙ поверхности в
   * борд-метрах (renderedSurfaceY; null → плоскость 0.05).
   */
  // Вызывать при смене рельефа/размера мира (view3d трекает ключ грида),
  // НЕ каждый кадр: heightfield перестраивается по сигнатуре.
  ensureWorld(w, h, surfaceAt) {
    const sig = `${w}|${h}|${surfaceAt ? 'hf' : 'pl'}`;
    if (!this._world) {
      this._world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0), allowSleep: false });
      this._world.broadphase = new CANNON.NaiveBroadphase();
      this._world.solver.iterations = 10;
      this._world.defaultContactMaterial.friction = 0.4;
      this._world.defaultContactMaterial.restitution = 0.28;
      Engine.ground(this._world, 0); // страховка под heightfield (края карты)
    }
    if (sig === this._hfSig && this._hf) return;
    this._hfSig = sig;
    this._w = w; this._h = h;
    this._surfaceAt = surfaceAt;
    if (this._hf) { this._world.removeBody(this._hf); this._hf = null; }
    if (!surfaceAt) return;
    const data = [];
    for (let xi = 0; xi <= w; xi++) {
      const col = [];
      for (let yi = 0; yi <= h; yi++) {
        col.push(surfaceAt(xi - w / 2, h / 2 - yi) ?? 0.05);
      }
      data.push(col);
    }
    this._hf = Engine.staticHeightfield(this._world, data, 1);
    this._hf.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this._hf.position.set(-w / 2, 0, h / 2);
  }

  /** Прокси актёров: [{ id, mx, mz, y }] — борд-метры, y = высота стопов. */
  syncActors(list) {
    if (!this._world) return;
    this._actorTargets = new Map((list || []).map((a) => [a.id, a]));
    for (const [id, p] of this._actorTargets) {
      let b = this._proxies.get(id);
      if (!b) {
        b = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, shape: new CANNON.Sphere(PROXY_R) });
        b.userData = { actorId: id };
        this._world.addBody(b);
        this._proxies.set(id, b);
      }
      b.position.set(p.mx, (p.y ?? 0) + PROXY_H, p.mz);
    }
    for (const [id, b] of [...this._proxies]) {
      if (!this._actorTargets.has(id)) { this._world.removeBody(b); this._proxies.delete(id); }
    }
  }

  /**
   * Запуск полёта: from/to — клетки {x, y}; kind 'barrel'|'crate'; baseY —
   * высота меша над поверхностью клетки. Возвращает адаптер для
   * view3d._propSlides (renderPos как у PropSlide) или null.
   */
  launch({ oid, from, to, kind = 'crate', mass = 40, baseY = 0.05, impulse = false, cellCenter }) {
    if (!this._world || !from || !to) return null;
    const start = cellCenter(from.x, from.y);
    const end = cellCenter(to.x, to.y);
    const h0 = (this._surfaceAt ? this._surfaceAt(start.mx, start.mz) : null) ?? 0.05;
    const isBarrel = kind === 'barrel';
    const half = isBarrel ? 0.4 : 0.42;
    const body = new CANNON.Body({
      mass,
      linearDamping: 0.02,
      angularDamping: 0.08,
    });
    body.addShape(isBarrel ? new CANNON.Sphere(half) : new CANNON.Box(new CANNON.Vec3(half, half, half)));
    body.position.set(start.mx, h0 + half + 0.03, start.mz);
    // Баллистика: стартовая скорость решает задачу попадания в B за T.
    const dx = end.mx - start.mx, dz = end.mz - start.mz;
    const d = Math.hypot(dx, dz);
    const endH = (this._surfaceAt ? this._surfaceAt(end.mx, end.mz) : null) ?? 0.05;
    const T = impulse ? Math.min(0.7, Math.max(0.35, 0.3 + 0.1 * d)) : Math.min(1.05, Math.max(0.5, 0.45 + 0.18 * d));
    const G = 9.82;
    body.velocity.set(dx / T, 0.5 * G * T + (endH - h0) / T, dz / T);
    const spin = (impulse ? 9 : 4) * (0.7 + Math.random() * 0.6);
    body.angularVelocity.set((Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin * 0.4, (Math.random() - 0.5) * spin);
    const flight = {
      oid, body, baseY, half,
      dest: { mx: end.mx, mz: end.mz },
      destH: endH + baseY,
      launchT: this._now(),
      phase: 'fly', // fly → settle → done
      restT: 0,
      settleT0: 0,
      settleFrom: null,
    };
    body.addEventListener('collide', (e) => this._onCollide(flight, e));
    this._world.addBody(body);
    this._flights.set(oid, flight);
    const sys = this;
    return {
      oid,
      __propFlight: true,
      isAnimating() { return flight.phase !== 'done'; },
      /** Тот же контракт, что PropSlide.renderPos: дробные клетки + hop. */
      renderPos(lx, ly) {
        if (flight.phase === 'done') return { x: lx, y: ly, hop: 0, spin: 0, rollAxis: null };
        const p = flight.body.position;
        return {
          x: p.x / CELL_M + (sys._w - 1) / 2,
          y: p.z / CELL_M + (sys._h - 1) / 2,
          hop: p.y - flight.baseY,
          spin: 0, rollAxis: null,
          quat: { x: flight.body.quaternion.x, y: flight.body.quaternion.y, z: flight.body.quaternion.z, w: flight.body.quaternion.w },
        };
      },
    };
  }

  _onCollide(flight, e) {
    if (flight.phase !== 'fly') return;
    const other = e.body;
    const actorId = other?.userData?.actorId;
    if (actorId == null) return;
    const v = Math.abs(e.contact?.getImpactVelocityAlongNormal?.() || 0);
    if (!(v >= IMPACT_V)) return;
    const now = this._now();
    const key = `${flight.oid}:${actorId}`;
    const last = this._debounce.get(key);
    // Глушим только ПОВТОР в окне; первый контакт пары всегда проходит
    // (last == null: старт системы now=0 не должен глушить).
    if (last != null && now - last < DEBOUNCE_MS) return;
    this._debounce.set(key, now);
    // Точка контакта в мире: bi.position + ri (или bj + rj); поле — X и Z
    // (Y — высота, в поле не едет).
    const c = e.contact;
    let px = flight.body.position.x, py = flight.body.position.z;
    if (c) {
      if (c.bi === flight.body) { px = c.bi.position.x + c.ri.x; py = c.bi.position.z + c.ri.z; }
      else if (c.bj === flight.body) { px = c.bj.position.x + c.rj.x; py = c.bj.position.z + c.rj.z; }
    }
    const mass = flight.body.mass;
    const speed = flight.body.velocity.length();
    // Честная оценка: кинетическая энергия тела → условные ед. урона.
    const damage = Math.max(1, Math.round((0.5 * mass * speed * speed) / KE_PER_DAMAGE));
    this._pendingFacts.push({
      bodyId: `p:${flight.oid}`,
      bodyKind: 'prop',
      targetKind: 'actor',
      targetActorId: actorId,
      px: Math.round((px / CELL_M + (this._w - 1) / 2) * 1000) / 1000,
      py: Math.round((py / CELL_M + (this._h - 1) / 2) * 1000) / 1000,
      speed: Math.round(v * 100) / 100,
      mass,
      damageEstimate: damage,
      appliedDamage: 0, // ядро валидирует (кап 1, порог скорости — тоже ядро)
    });
  }

  /** Кадр: шаг физики, покой → посадка (доводка 200 мс) → done, флеш фактов. */
  update(dtSec) {
    if (!this._world) return;
    const now = this._now();
    for (const [id, p] of this._actorTargets) {
      const b = this._proxies.get(id);
      if (b) b.position.set(p.mx, (p.y ?? 0) + PROXY_H, p.mz);
    }
    if (this._flights.size) {
    Engine.step(this._world, Math.min(dtSec, 0.05));
    for (const flight of [...this._flights.values()]) {
      if (flight.phase === 'fly') {
        const v2 = flight.body.velocity.lengthSquared();
        const w2 = flight.body.angularVelocity.lengthSquared();
        if (v2 < REST_V2 && w2 < REST_W2) flight.restT += dtSec * 1000;
        else flight.restT = 0;
        if (flight.restT >= REST_MS || now - flight.launchT > MAX_FLIGHT_MS) {
          flight.phase = 'settle';
          flight.settleT0 = now;
          flight.settleFrom = {
            p: flight.body.position.clone(),
            q: flight.body.quaternion.clone(),
          };
        }
      }
      if (flight.phase === 'settle') {
        const u = Math.min(1, (now - flight.settleT0) / SETTLE_MS);
        const f = flight.settleFrom;
        // Доводка: позиция → центр клетки B на поверхности, поворот → стойка.
        flight.body.position.set(
          f.p.x + (flight.dest.mx - f.p.x) * u,
          f.p.y + (flight.destH + flight.half - f.p.y) * u,
          f.p.z + (flight.dest.mz - f.p.z) * u,
        );
        flight.body.quaternion.slerp(identityQuat(), u, flight.body.quaternion);
        flight.body.velocity.set(0, 0, 0);
        flight.body.angularVelocity.set(0, 0, 0);
        if (u >= 1) {
          flight.phase = 'done';
          this._world.removeBody(flight.body);
          this._flights.delete(flight.oid);
          this._onDone?.(flight.oid);
        }
      }
    }
    }
    // Флеш фактов — каждый кадр (даже без полётов: контакты тел, снятых
    // с мира в этом кадре, обязаны доехать до моста).
    if (this._pendingFacts.length && this._onFacts) {
      const facts = this._pendingFacts;
      this._pendingFacts = [];
      this._onFacts(facts);
    }
  }

  has(oid) { return this._flights.has(oid); }

  cancelAll() {
    if (!this._world) return;
    for (const flight of [...this._flights.values()]) {
      this._world.removeBody(flight.body);
      this._onDone?.(flight.oid);
    }
    this._flights.clear();
    this._debounce.clear();
  }
}

function identityQuat() { return new CANNON.Quaternion(0, 0, 0, 1); }
