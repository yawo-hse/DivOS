// =============================================================
// DivOS — «живые пропы» ч.2: ПОСТОЯННЫЕ тела ящиков/бочек (cannon-es).
// Проп живёт в НЕПРЕРЫВНЫХ координатах: клетка — только авторитет ядра
// (логическая клетка для врагов/полей), непрерывная поза между командами —
// физика (решение юзера «отвязать пропы от клеток»). Тело создаётся один
// раз на проп (никаких переигровок полёта — фикс «телепорта» и утечки тел),
// следует за командами: pushTo (толчок/взрыв — кинематическая парабола из
// ЖИВОЙ позы, гарантированное прибытие; попадания в актёров — ручная
// детекция по скорости параболы), hold/holdPose/release (перестановка:
// мышь — горизонталь, Q/E — высота; отпущенный в воздухе предмет честно
// падает — тело динамическое). Контакты (скорость ≥1.5 м/с, дебаунс 0.5 с
// на пару) и осадка (покой → репорт клетки) — факты в ядро.
// =============================================================
import * as CANNON from './vendor/cannon-es.js';
import { Engine, FIXED_DT } from './physics3d.js';
import { CELL_M } from './scale.js';
import { tuneValue } from './tuning.js';

// Значения из реестра настроек (Tuning.cs → js/tuning.js); панель тюнинга
// меняет их в рантайме без пересборки. НЕ поднимать в локальные const.
const REST_MS = () => tuneValue('physics.restMs');              // покой → кандидат на репорт клетки
const REST_V2 = () => tuneValue('physics.restV2');              // (0.3 м/с)² — порог линейной скорости покоя
const REST_W2 = () => tuneValue('physics.restW2');              // порог угловой скорости покоя
const SETTLE_REPORT_MS = () => tuneValue('physics.settleReportMs'); // мс покоя до репорта клетки
const IMPACT_V = () => tuneValue('physics.impactV');             // порог факта, м/с (решение юзера)
const DEBOUNCE_MS = () => tuneValue('physics.debounceMs');       // на пару (тело, цель), решение юзера
const KE_PER_DAMAGE = () => tuneValue('physics.kePerDamage');   // джоулей за 1 ед. честной оценки урона
const PROXY_R = () => tuneValue('physics.proxyR');               // радиус сферы-прокси актёра
const PROXY_H = () => tuneValue('physics.proxyH');               // центр прокси над стопами
const G = () => tuneValue('physics.gravity');

/** Полудиагональ/радиус тела по виду пропа (времянка = userData.obj). */
// «Карточка» удара в полёте (решение юзера 2026-12-24: отклик по типу,
// массе и форме; в будущем — вынести в карточки объектов): бочка-сфера
// отскакивает, ящик-бокс гасится и падает у стены.
// 24 осевые ориентации (куб/сфера): удар о мир «выравнивает» предмет до
// ближайшей стойки (скачок ≤45°) — иначе посадка на угол конвертируется
// солвером в отскок-путешествие (нечестно для «упал у стены»).
const _ORIENTS = (() => {
  const qs = [];
  const HA = Math.PI / 2;
  const X = new CANNON.Vec3(1, 0, 0), Y = new CANNON.Vec3(0, 1, 0), Z = new CANNON.Vec3(0, 0, 1);
  for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) for (let c = 0; c < 4; c++) {
    // Четверть-обороты вокруг осей порождают всю кубовую группу (24 уникальных).
    const qa = new CANNON.Quaternion(), qb = new CANNON.Quaternion(), qc = new CANNON.Quaternion();
    qa.setFromAxisAngle(X, a * HA);
    qb.setFromAxisAngle(Y, b * HA);
    qc.setFromAxisAngle(Z, c * HA);
    const t = new CANNON.Quaternion(), q = new CANNON.Quaternion();
    qa.mult(qb, t);
    t.mult(qc, q);
    qs.push(q);
  }
  return qs;
})();

function bodySpec(kind) {
  if (kind === 'barrel') return { shape: 'sphere', half: 0.38, mass: 60, flightImpact: 'bounce' };
  return { shape: 'box', half: 0.4, mass: 40, flightImpact: 'damp' };
}

export class PropBodySystem {
  /** @param {{onFacts?: (facts: object[]) => void, now?: () => number}} opts */
  constructor(opts = {}) {
    this._onFacts = opts.onFacts || null;
    this._now = opts.now || (() => Date.now());
    this._world = null;
    this._hf = null;
    this._hfSig = '';
    this._statics = null;
    this._staticsSig = '';
    this._bodies = new Map(); // oid → {body, kind, half, mass, restMs, held, lastCell}
    this._proxies = new Map(); // actorId → body
    this._actorTargets = new Map();
    this._debounce = new Map(); // `${oid}:${actorId}` → ts
    this._pendingFacts = [];
    this._settles = []; // [{oid, fx, fy}]
    this._lastPose = new Map(); // oid → последняя отправленная поза (грязь-чек)
    this._hitN = new CANNON.Vec3(); // нормаль последнего удара полёта
    this._w = 0; this._h = 0;
    this._surfaceAt = null;
    this._gravityAt = null;
    this._spinAxis = new CANNON.Vec3();
    this._spinQ = new CANNON.Quaternion();
    this._spinQ0 = new CANNON.Quaternion();
  }

  /** Мир/рельеф по сигнатуре (вызывать при смене грида, НЕ каждый кадр). */
  ensureWorld(w, h, surfaceAt, hfRev = '') {
    const sig = `${w}|${h}|${surfaceAt ? 'hf' : 'pl'}|${hfRev}`;
    if (!this._world) {
      this._world = new CANNON.World({ gravity: new CANNON.Vec3(0, -G(), 0), allowSleep: true });
      this._world.broadphase = new CANNON.NaiveBroadphase();
      this._world.solver.iterations = tuneValue('physics.solverIterations');
      this._world.defaultContactMaterial.friction = tuneValue('physics.friction');
      this._world.defaultContactMaterial.restitution = tuneValue('physics.restitution');
      // Проп↔статика (стены): честный отскок при падении сверху (решение
      // юзера). Земля/рельеф остаются на default 0.15 — мягкая посадка
      // после снапа прибытия (анти-дрейф).
      this._matProp = new CANNON.Material('prop');
      this._matStatic = new CANNON.Material('static');
      this._contactPropStatic = new CANNON.ContactMaterial(this._matProp, this._matStatic, {
        friction: tuneValue('physics.propStaticFriction'),
        restitution: tuneValue('physics.propStaticRestitution'),
      });
      this._world.addContactMaterial(this._contactPropStatic);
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
      for (let yi = 0; yi <= h; yi++) col.push(surfaceAt(xi - w / 2, h / 2 - yi) ?? 0.05);
      data.push(col);
    }
    this._hf = Engine.staticHeightfield(this._world, data, 1);
    this._hf.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this._hf.position.set(-w / 2, 0, h / 2);
  }

  /** После пересборки heightfield: посадить пропы на новую поверхность. */
  resnapToSurface() {
    if (!this._surfaceAt) return;
    for (const rec of this._bodies.values()) {
      if (rec.held) continue;
      const b = rec.body;
      const sy = this._surfaceAt(b.position.x, b.position.z) ?? 0.05;
      b.position.y = sy + rec.half;
      b.velocity.set(0, 0, 0);
      b.angularVelocity.set(0, 0, 0);
      b.sleep();
    }
  }

  /**
   * Статика сцены (стены/низкие стены/кристаллы — НЕ пропы, у пропов свои
   * тела): [{ x, y, halfX, halfY, halfZ, topM, surface }] — клетки, высота
   * бокса = topM над поверхностью surface (метры сцены). Перестройка по
   * сигнатуре. Пропы-тела сталкиваются со статикой и друг с другом.
   */
  syncStatics(entries) {
    if (!this._world) return;
    let sig = '';
    for (const e of entries || []) sig += `${e.x},${e.y},${e.topM},${Math.round(e.surface * 100)};`;
    if (sig === this._staticsSig) return;
    this._staticsSig = sig;
    if (this._statics) for (const b of this._statics) this._world.removeBody(b);
    this._statics = [];
    for (const e of entries || []) {
      const body = new CANNON.Body({
        mass: 0,
        material: this._matStatic,
        shape: new CANNON.Box(new CANNON.Vec3(e.halfX, e.halfY, e.halfZ)),
        position: new CANNON.Vec3(e.mx, e.surface + e.halfY, e.mz),
      });
      this._world.addBody(body);
      this._statics.push(body);
    }
  }

  /**
   * Тела пропов: [{ oid, kind, x, y }] — клетки (логические) для первичной
   * посадки; cellCenter(x, y) → {mx, mz} метры сцены. Тело живёт пока проп
   * существует; смена клетки тело НЕ двигает (поза — у физики).
   */
  syncProps(list, cellCenter) {
    if (!this._world) return;
    const seen = new Set();
    for (const p of list || []) {
      if (p.oid == null) continue;
      seen.add(p.oid);
      if (this._bodies.has(p.oid)) continue;
      // Карточка сущности (docs/entity-cards.md): тело — из меты (p.body);
      // табличный bodySpec(kind) — fallback для headless-тестов.
      const spec = p.body
        ? { shape: p.body.shape === 'sphere' ? 'sphere' : 'box', half: p.body.half, mass: p.body.mass, flightImpact: p.body.flightImpact || 'damp' }
        : bodySpec(p.kind);
      const c = cellCenter(p.x, p.y);
      const surface = (this._surfaceAt ? this._surfaceAt(c.mx, c.mz) : null) ?? 0.05;
      const body = new CANNON.Body({
        mass: spec.mass,
        material: this._matProp,
        linearDamping: 0.02,
        angularDamping: 0.08,
        allowSleep: true,
        sleepSpeedLimit: 0.15,
        sleepTimeLimit: 0.4,
      });
      if (spec.shape === 'sphere') body.addShape(new CANNON.Sphere(spec.half));
      else body.addShape(new CANNON.Box(new CANNON.Vec3(spec.half, spec.half, spec.half)));
      body.position.set(c.mx, surface + spec.half, c.mz);
      body.addEventListener('collide', (e) => this._onCollide(p.oid, e));
      this._world.addBody(body);
      this._bodies.set(p.oid, { body, kind: p.kind, half: spec.half, mass: spec.mass, spec, restMs: 0, held: false, lastCell: null });
    }
    for (const oid of [...this._bodies.keys()]) {
      if (!seen.has(oid)) {
        this._world.removeBody(this._bodies.get(oid).body);
        this._bodies.delete(oid);
        this._lastPose.delete(oid);
      }
    }
  }

  /** Прокси актёров: [{ id, mx, mz, y }] — метры сцены, y = высота стопов. */
  syncActors(list) {
    if (!this._world) return;
    this._actorTargets = new Map((list || []).map((a) => [a.id, a]));
    for (const [id, p] of this._actorTargets) {
      let b = this._proxies.get(id);
      if (!b) {
        b = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, shape: new CANNON.Sphere(PROXY_R()) });
        b.userData = { actorId: id };
        this._world.addBody(b);
        this._proxies.set(id, b);
      }
      b.position.set(p.mx, (p.y ?? 0) + PROXY_H(), p.mz);
    }
    for (const [id, b] of [...this._proxies]) {
      if (!this._actorTargets.has(id)) { this._world.removeBody(b); this._proxies.delete(id); }
    }
  }

  bodyOf(oid) { return this._bodies.get(oid)?.body || null; }

  /** Все записи тел: iterable [oid, entry] для внешних сканов (гравитация). */
  bodies() { return this._bodies.entries(); }

  /** Осевшие тела для рендера-трекинга: [{ oid, body, half, kind, spec }] (не held, не полёт). */
  restingEntries() {
    const out = [];
    for (const [oid, e] of this._bodies) {
      if (e.held || e.flight) continue;
      out.push({ oid, body: e.body, half: e.half, kind: e.kind, spec: e.spec });
    }
    return out;
  }
  entryOf(oid) { return this._bodies.get(oid) || null; }

  surfaceAtMx(mx, mz) { return (this._surfaceAt ? this._surfaceAt(mx, mz) : null) ?? 0.05; }

  /**
   * Толчок из ЖИВОЙ позы (телекинез/взрыв): кинематический полёт по точной
   * параболе до точки поля (fx, fy) — гарантированное прибытие (фикс
   * «телепорта» и недолёта heightfield-контактов), кувыркин по пути; на
   * приземлении тело снова динамическое — осадка/столкновения честны.
   * Попадания в актёров ВО ВРЕМЯ полёта детектируются вручную (прокси-контакт
   * между кинематиками cannon не даёт) — по скорости параболы.
   */
  pushTo(oid, fx, fy, opts = {}) {
    const e = this._bodies.get(oid);
    if (!e) return false;
    const body = e.body;
    // ОФСЕТЫ РАЗНЫЕ для неквадратных карт (фикс «пуши уезжают на север» на
    // «Холмах» 20×14): X — (w−1)/2, Y — (h−1)/2. Одна общая off на обе оси
    // сдвигала цель по Z ровно на (w−h)/2 клеток — на север.
    const offX = (this._w - 1) / 2, offY = (this._h - 1) / 2;
    const tx = (fx - offX) * CELL_M, tz = (fy - offY) * CELL_M;
    // 2 см над поверхностью: прибытие без пенетрации (иначе солвер
    // выталкивает тело — «подпрыг» и блуждание после посадки).
    const ty = this.surfaceAtMx(tx, tz) + e.half + 0.02;
    const p = body.position;
    const q = body.quaternion;
    const dx = tx - p.x, dz = tz - p.z;
    const d = Math.hypot(dx, dz) || 1e-6;
    // Тело уже у цели: параболу не запускать (иначе отскок при посадке
    // двигает тело на клетку вбок → новый сеттл → новый «пуш» — вечная
    // цепочка прыжков, баг «проп прыгает обратно»).
    if (d < 0.3) return true;
    const T = opts.impulse
      ? Math.min(0.7, Math.max(0.35, 0.3 + 0.1 * d))
      : Math.min(1.05, Math.max(0.5, 0.45 + 0.18 * d));
    // Кувыркин: обороты КРАТНЫ 2π за время полёта — прибытие стойкой
    // (иначе ящик садится на угол и солвер его опрокидывает — блуждание).
    const turns = opts.impulse ? 2 : 1;
    const spinDir = Math.random() < 0.5 ? 1 : -1;
    const sax = Math.random() - 0.5, say = Math.random() * 0.65 + 0.35, saz = Math.random() - 0.5;
    const sl = Math.hypot(sax, say, saz) || 1;
    e.held = false;
    e.restMs = 0;
    e.lastCell = null; // после толчка клетка переоткрылась
    e.flight = {
      t: 0,
      T,
      x0: p.x, y0: p.y, z0: p.z,
      vx: dx / T, vy0: 0.5 * G() * T + (ty - p.y) / T, vz: dz / T,
      spinAx: sax / sl, spinAy: say / sl, spinAz: saz / sl,
      spinRate: spinDir * (2 * Math.PI * turns) / T,
      q0x: q.x, q0y: q.y, q0z: q.z, q0w: q.w,
      destX: tx, destY: ty, destZ: tz,
    };
    body.type = CANNON.Body.KINEMATIC;
    body.allowSleep = false;
    body.velocity.set(0, 0, 0);
    body.angularVelocity.set(0, 0, 0);
    body.updateMassProperties();
    return true;
  }

  /** Взять в руку (перестановка): тело кинематическое, гравитация не тянет. */
  hold(oid) {
    const e = this._bodies.get(oid);
    if (!e) return null;
    const b = e.body;
    e.flight = null; // перехватили летящее — полёт отменён
    e.held = true;
    e.restMs = 0;
    e.lastCell = null;
    b.type = CANNON.Body.KINEMATIC;
    b.allowSleep = false;
    b.velocity.set(0, 0, 0);
    b.angularVelocity.set(0, 0, 0);
    b.updateMassProperties();
    return { x: b.position.x, y: b.position.y, z: b.position.z, kind: e.kind, half: e.half };
  }

  /** Поза руки (метры сцены) — меш следует через _syncPropMeshes. */
  holdPose(oid, x, y, z) {
    const e = this._bodies.get(oid);
    if (!e || !e.held) return;
    e.body.position.set(x, y, z);
    e.body.velocity.set(0, 0, 0);
  }

  /**
   * Отпустить (в точке, метры сцены): тело снова динамическое с нулевой
   * скоростью — если точка в воздухе, предмет ЧЕСТНО ПАДАЕТ (решение юзера).
   */
  release(oid, x, y, z) {
    const e = this._bodies.get(oid);
    if (!e) return;
    const b = e.body;
    e.flight = null;
    if (x != null) b.position.set(x, y, z);
    e.held = false;
    e.restMs = 0;
    e.lastCell = null;
    b.type = CANNON.Body.DYNAMIC;
    b.allowSleep = true;
    b.velocity.set(0, 0, 0);
    b.angularVelocity.set(0, 0, 0);
    b.wakeUp();
    b.updateMassProperties();
  }

  /** Поза тела (метры сцены + кватернион) — для меша и UI. */
  pose(oid) {
    const e = this._bodies.get(oid);
    if (!e) return null;
    const p = e.body.position, q = e.body.quaternion;
    return {
      x: p.x, y: p.y, z: p.z,
      quat: { x: q.x, y: q.y, z: q.z, w: q.w },
      held: e.held,
      kind: e.kind,
      half: e.half,
    };
  }

  /** Покой тела (посадка завершена) — для логики подтверждения. */
  resting(oid) {
    const e = this._bodies.get(oid);
    return !!e && !e.held && e.restMs >= SETTLE_REPORT_MS();
  }

  /**
   * Осадка: тела, которые тихо лежат НЕ в своей последней известной клетке
   * (клетка = round центра в поле). Вызывается раз в кадр; возвращает пачку
   * {oid, fx, fy} и запоминает клетку (повторно не репортит).
   */
  consumeSettles() {
    if (!this._world) return [];
    const out = this._settles;
    this._settles = [];
    return out;
  }

  /** Шаг кинематического полёта: парабола, кувыркин, попадания, прибытие. */
  /** Ручной swept-чек полёта: AABB статики и рельеф. Шаг тика ≤0.2 м —
   * туннелирования нет. Нормаль удара — ось наименьшего проникновения.
   * Кинематика в cannon-es не отвечает на контакты (kinematic↔static
   * импульса не получает — стену пролетает насквозь), поэтому путь
   * проверяем вручную. Перелёт ВЫШЕ верха стены остаётся возможен —
   * проверка по пересечению объёмов, не «барьер до неба». */
  _flightWorldHit(body, e) {
    const p = body.position, half = e.half;
    if (this._statics) {
      for (const b of this._statics) {
        const he = b.shapes[0] && b.shapes[0].halfExtents;
        if (!he) continue;
        const dx = p.x - b.position.x, dy = p.y - b.position.y, dz = p.z - b.position.z;
        if (Math.abs(dx) < he.x + half && Math.abs(dy) < he.y + half && Math.abs(dz) < he.z + half) {
          const px = he.x + half - Math.abs(dx), py = he.y + half - Math.abs(dy), pz = he.z + half - Math.abs(dz);
          if (px <= py && px <= pz) this._hitN.set(Math.sign(dx) || 1, 0, 0);
          else if (py <= pz) this._hitN.set(0, Math.sign(dy) || 1, 0);
          else this._hitN.set(0, 0, Math.sign(dz) || 1);
          return true;
        }
      }
    }
    if (p.y - half < this.surfaceAtMx(p.x, p.z)) { this._hitN.set(0, 1, 0); return true; }
    return false;
  }

  /** Удар полёта о мир: тело в последнюю безопасную точку, включается в
   * динамику, отклик по типу объекта (bodySpec.flightImpact — «карточка»
   * удара, решение юзера): bounce — бочка, отражение нормали (e=0.45) с
   * ослабленной касательной (0.85) и подкруткой; damp — ящик, нормальная
   * составляющая гасится СТЕНОВЙ (отскока нет), касательная живёт — проп
   * скользит по фасаду и падает у основания («упадёт у стены»). Дальше
   * честная физика: осадка репортит фактическую клетку. */
  _endFlightImpact(oid, e, px, py, pz) {
    const f = e.flight;
    const body = e.body;
    body.position.set(px, py, pz);
    // Выравнивание до ближайшей осевой ориентации (кувыркин — хореография
    // полёта, удар забирает её).
    let bestDot = -1, bestQ = null;
    for (const cand of _ORIENTS) {
      const d = Math.abs(cand.x * body.quaternion.x + cand.y * body.quaternion.y + cand.z * body.quaternion.z + cand.w * body.quaternion.w);
      if (d > bestDot) { bestDot = d; bestQ = cand; }
    }
    if (bestQ) body.quaternion.copy(bestQ);
    const spec = e.spec || bodySpec(e.kind); // карточка — источник, таблица — fallback
    const n = this._hitN;
    let vx = f.vx, vy = f.vy0 - G() * f.t, vz = f.vz;
    const vn = vx * n.x + vy * n.y + vz * n.z;
    const TAN = 0.85;
    if ((spec.flightImpact || 'damp') === 'bounce') {
      if (vn < 0) {
        const REST = 0.45;
        vx = (vx - vn * n.x) * TAN - n.x * vn * REST;
        vy = (vy - vn * n.y) * TAN - n.y * vn * REST;
        vz = (vz - vn * n.z) * TAN - n.z * vn * REST;
      }
    } else if (vn < 0) {
      // Гасим только нормаль (импульс съела стена), касательную сохраняем:
      // предмет падает вдоль поверхности, у её основания.
      vx -= vn * n.x; vy -= vn * n.y; vz -= vn * n.z;
    }
    if ((spec.flightImpact || 'damp') === 'bounce') {
      const axLen = Math.hypot(f.ax, f.az) || 1;
      const spin = f.spinRate * 0.5;
      body.angularVelocity.set((f.ax / axLen) * spin, 0, (f.az / axLen) * spin);
    } else {
      // Подкрутка тоже погашена: «шлепок» о фасад забирает и вращение —
      // иначе кувырнок конвертируется солвером в отскок-путешествие.
      body.angularVelocity.set(0, 0, 0);
    }
    body.type = CANNON.Body.DYNAMIC;
    body.allowSleep = true;
    body.velocity.set(vx, vy, vz);
    body.wakeUp();
    body.updateMassProperties();
    e.flight = null;
    e.restMs = 0;
    e.lastCell = null;
  }

  _stepFlight(oid, e, dtSec) {
    const f = e.flight;
    const body = e.body;
    const prevX = body.position.x, prevY = body.position.y, prevZ = body.position.z;
    f.t += dtSec;
    const t = Math.min(f.t, f.T);
    body.position.set(
      f.x0 + f.vx * t,
      f.y0 + f.vy0 * t - 0.5 * G() * t * t,
      f.z0 + f.vz * t,
    );
    // Кувыркин по 3D (как у динамических пропов), не только yaw.
    const ang = f.spinRate * t;
  const axis = this._spinAxis;
  axis.set(f.spinAx, f.spinAy, f.spinAz);
  this._spinQ.setFromAxisAngle(axis, ang);
    this._spinQ0.set(f.q0x, f.q0y, f.q0z, f.q0w);
    body.quaternion.copy(this._spinQ0);
    body.quaternion.mult(this._spinQ, body.quaternion);
    // Мир против полёта (статика/рельеф): удар — последняя безопасная
    // точка + отклик по типу объекта, дальше честная физика.
    if (this._flightWorldHit(body, e)) {
      this._endFlightImpact(oid, e, prevX, prevY, prevZ);
      return;
    }
    // Попадания в актёров (кинематика-кинематика контактов не даёт — считаем
    // вручную по скорости параболы; дебаунс/порог те же, что у контактов).
    const speed = Math.hypot(f.vx, f.vy0 - G() * t, f.vz);
    for (const [id, p] of this._actorTargets) {
      const dxp = body.position.x - p.mx, dzp = body.position.z - p.mz;
      if (Math.hypot(dxp, dzp) > e.half + PROXY_R()) continue;
      const dy = Math.abs(body.position.y - ((p.y ?? 0) + PROXY_H()));
      if (dy > e.half + PROXY_H()) continue;
      if (speed < IMPACT_V()) continue;
      const now = this._now();
      const key = `${oid}:${id}`;
      const last = this._debounce.get(key);
      if (last != null && now - last < DEBOUNCE_MS()) continue;
      this._debounce.set(key, now);
      const damage = Math.max(1, Math.round((0.5 * body.mass * speed * speed) / KE_PER_DAMAGE()));
      this._pendingFacts.push({
        bodyId: `p:${oid}`,
        bodyKind: 'prop',
        targetKind: 'actor',
        targetActorId: id,
        px: Math.round((body.position.x / CELL_M + (this._w - 1) / 2) * 1000) / 1000,
        py: Math.round((body.position.z / CELL_M + (this._h - 1) / 2) * 1000) / 1000,
        speed: Math.round(speed * 100) / 100,
        mass: body.mass,
        damageEstimate: damage,
        appliedDamage: 0,
      });
    }
    // Прибытие: точная посадка в клетку, тело снова динамическое.
    if (f.t >= f.T) {
      body.position.set(f.destX, f.destY, f.destZ);
      body.type = CANNON.Body.DYNAMIC;
      body.allowSleep = true;
      body.velocity.set(0, 0, 0);
      body.angularVelocity.set(0, 0, 0);
      body.wakeUp();
      body.updateMassProperties();
      e.flight = null;
      e.restMs = 0;
      e.lastCell = null;
    }
  }

  _cellOf(p) {
    return {
      fx: Math.round(p.x / CELL_M + (this._w - 1) / 2),
      fy: Math.round(p.z / CELL_M + (this._h - 1) / 2),
    };
  }

  _onCollide(oid, e) {
    const entry = this._bodies.get(oid);
    if (!entry || entry.held || entry.flight) return; // полёт — ручная детекция
    const other = e.body;
    const actorId = other?.userData?.actorId;
    if (actorId == null) return;
    const v = Math.abs(e.contact?.getImpactVelocityAlongNormal?.() || 0);
    if (!(v >= IMPACT_V())) return;
    const now = this._now();
    const key = `${oid}:${actorId}`;
    const last = this._debounce.get(key);
    if (last != null && now - last < DEBOUNCE_MS()) return;
    this._debounce.set(key, now);
    const c = e.contact;
    const body = entry.body;
    let px = body.position.x, py = body.position.z;
    if (c) {
      if (c.bi === body) { px = c.bi.position.x + c.ri.x; py = c.bi.position.z + c.ri.z; }
      else if (c.bj === body) { px = c.bj.position.x + c.rj.x; py = c.bj.position.z + c.rj.z; }
    }
    const mass = body.mass;
    const speed = body.velocity.length();
    const damage = Math.max(1, Math.round((0.5 * mass * speed * speed) / KE_PER_DAMAGE()));
    this._pendingFacts.push({
      bodyId: `p:${oid}`,
      bodyKind: 'prop',
      targetKind: 'actor',
      targetActorId: actorId,
      px: Math.round((px / CELL_M + (this._w - 1) / 2) * 1000) / 1000,
      py: Math.round((py / CELL_M + (this._h - 1) / 2) * 1000) / 1000,
      speed: Math.round(v * 100) / 100,
      mass,
      damageEstimate: damage,
      appliedDamage: 0,
    });
  }

  /** Кадр: шаг физики, покой → репорт клетки, флеш фактов. */
  /**
   * Снимок поз ОСЕВШИХ пропов (этап A «ходьба по пропам без клеток»):
   * [{ oid, fx, fy, roof, half }] — полевые координаты, roof = центр+полувысота.
   * Только покой (не held, не полёт); дельта >2 см от последней отправки —
   * иначе пусто (ядру нечего обновлять).
   */
  drainRestPoses() {
    if (!this._world) return [];
    const offX = (this._w - 1) / 2, offY = (this._h - 1) / 2;
    const out = [];
    for (const [oid, e] of this._bodies) {
      if (e.held || e.flight) continue;
      if (e.restMs < SETTLE_REPORT_MS()) continue; // ещё не осел
      const p = e.body.position;
      const fx = p.x / CELL_M + offX, fy = p.z / CELL_M + offY;
      const roof = p.y + e.half;
      const last = this._lastPose.get(oid);
      if (last && Math.abs(last.fx - fx) < 0.02 && Math.abs(last.fy - fy) < 0.02 && Math.abs(last.roof - roof) < 0.02) continue;
      this._lastPose.set(oid, { fx, fy, roof });
      out.push({ oid, fx: Math.round(fx * 1000) / 1000, fy: Math.round(fy * 1000) / 1000, roof: Math.round(roof * 1000) / 1000, half: e.half });
    }
    return out;
  }

  /**
   * Локальная гравитация зоны: сила поверх мировой (компенсация g мира) +
   * ПРОБУЖДЕНИЕ спящих тел — cannon-es интегрирует только AWAKE, прямая
   * запись силы его не будит; без wakeUp пропы «видели» зону только после толчка.
   */
  _applyZoneGravity() {
    if (!this._gravityAt || !this._world) return;
    const wg = this._world.gravity.y;
    for (const e of this._bodies.values()) {
      if (e.held || e.flight) continue;
      const b = e.body;
      if (b.type !== CANNON.Body.DYNAMIC) continue;
      const g = this._gravityAt(b.position.x, b.position.z, b.position.y);
      if (g.y !== wg) b.wakeUp();
      b.force.set(b.mass * g.x, b.mass * (g.y - wg), b.mass * g.z);
      // Зона с перевёрнутой g: лёгкий вертикальный drag — тело не
      // разгоняется бесконечно, парение у потолка остаётся спокойным.
      if (g.y > 0) b.velocity.y *= 0.985;
    }
  }

  update(dtSec) {
    if (!this._world) return;
    // Живые параметры физики из панели тюнинга (трение/упругость/солвер).
    {
      const w = this._world;
      const f = tuneValue('physics.friction');
      if (w.defaultContactMaterial.friction !== f) w.defaultContactMaterial.friction = f;
      const r = tuneValue('physics.restitution');
      if (w.defaultContactMaterial.restitution !== r) w.defaultContactMaterial.restitution = r;
      const it = tuneValue('physics.solverIterations');
      if (w.solver.iterations !== it) w.solver.iterations = it;
      if (this._contactPropStatic) {
        const cf = tuneValue('physics.propStaticFriction');
        if (this._contactPropStatic.friction !== cf) this._contactPropStatic.friction = cf;
        const cr = tuneValue('physics.propStaticRestitution');
        if (this._contactPropStatic.restitution !== cr) this._contactPropStatic.restitution = cr;
      }
    }
    const now = this._now();
    for (const [id, p] of this._actorTargets) {
      const b = this._proxies.get(id);
      if (b) b.position.set(p.mx, (p.y ?? 0) + PROXY_H(), p.mz);
    }
    this._applyZoneGravity();
    Engine.step(this._world, FIXED_DT);
    for (const [oid, e] of this._bodies) {
      if (e.held) { e.restMs = 0; continue; }
      // Кинематический полёт: точная парабола + ручная детекция попаданий.
      if (e.flight) { this._stepFlight(oid, e, dtSec); continue; }
      const v2 = e.body.velocity.lengthSquared();
      const w2 = e.body.angularVelocity.lengthSquared();
      if (v2 < REST_V2() && w2 < REST_W2()) e.restMs += dtSec * 1000;
      else e.restMs = 0;
      if (e.restMs >= SETTLE_REPORT_MS()) {
        const c = this._cellOf(e.body.position);
        if (!e.lastCell || e.lastCell.fx !== c.fx || e.lastCell.fy !== c.fy) {
          e.lastCell = c;
          this._settles.push({ oid, fx: c.fx, fy: c.fy });
        }
      }
    }
    if (this._pendingFacts.length && this._onFacts) {
      const facts = this._pendingFacts;
      this._pendingFacts = [];
      this._onFacts(facts);
    }
  }
}
