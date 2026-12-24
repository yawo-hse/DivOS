// =============================================================
// DivOS — этап 1 «живые пропы»: 3D-полёт пропа (js/propFlight.js).
// Детерминированный headless-мир: фиксированный шаг, инъекция времени.
// Контракты: посадка в клетку B (доводка 200 мс), факт контакта с
// актёром (≥1.5 м/с, дебаунс 0.5 с на пару, честная оценка урона),
// адаптер renderPos совместим с PropSlide (дробные клетки + hop).
// =============================================================
import { PropFlightSystem } from '../js/propFlight.js';
import { CELL_M } from '../js/scale.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const FLAT = () => 0.05; // плоский мир: поверхность 0.05 м везде

/** Система с инъекцией времени; update(dt) продвигает и часы. */
function mkSystem() {
  const sys = new PropFlightSystem({ now: () => tNow });
  let tNow = 0;
  sys.tick = (dt) => { tNow += dt * 1000; sys.update(dt); };
  sys.now = () => tNow;
  return sys;
}

const cellCenter = (x, y) => ({ mx: (x - 7.5) * CELL_M, mz: (y - 7.5) * CELL_M }); // поле 16×16

/** Крутит мир, пока полёт не завершится (кап 900 шагов = 15 c).
 *  Возвращает последний renderPos ДО завершения (после done quat уходит). */
function runUntilDone(sys, adapter, dt = 1 / 60) {
  let last = null;
  for (let i = 0; i < 900 && adapter.isAnimating(); i++) {
    sys.tick(dt);
    if (adapter.isAnimating()) last = adapter.renderPos(0, 0);
  }
  return { hung: adapter.isAnimating(), last };
}

console.log('П1) баллистика: посадка в клетку B (доводка 200 мс, стойка)');
{
  const sys = mkSystem();
  sys.ensureWorld(16, 16, FLAT);
  const facts = [];
  sys._onFacts = (f) => facts.push(...f);
  const adapter = sys.launch({
    oid: 1, from: { x: 2, y: 2 }, to: { x: 5, y: 2 },
    kind: 'crate', mass: 40, baseY: 0.05, cellCenter,
  });
  check('адаптер жив сразу после запуска', adapter.isAnimating());
  check('renderPos: дробные клетки поля', (() => {
    const r = adapter.renderPos(5, 2);
    return r.x > 1.4 && r.x < 3.1 && Math.abs(r.y - 2) < 1e-6 && r.hop > 0;
  })());
  const { hung, last } = runUntilDone(sys, adapter);
  check('полёт завершился (не завис)', !hung);
  const r = adapter.renderPos(5, 2);
  check('посадка: renderPos → клетка B (±0.01)', Math.abs(r.x - 5) <= 0.01 && Math.abs(r.y - 2) <= 0.01, `x=${r.x.toFixed(3)} y=${r.y.toFixed(3)}`);
  check('посадка: hop → 0 (на поверхности)', Math.abs(r.hop) <= 0.01, `hop=${r.hop.toFixed(3)}`);
  check('посадка: стойка (quat → identity в доводке)', last?.quat && Math.abs(last.quat.w) >= 0.9, `w=${last?.quat?.w?.toFixed?.(3)}`);
  check('после done renderPos = логической клетке', (() => {
    const d = adapter.renderPos(5, 2);
    return d.x === 5 && d.y === 2 && d.hop === 0;
  })());
  check('тело снято с мира', !sys.has(1));
}

console.log('П2) факт контакта: прокси актёра на траектории, v ≥ 1.5');
{
  const sys = mkSystem();
  sys.ensureWorld(16, 16, FLAT);
  const facts = [];
  sys._onFacts = (f) => facts.push(...f);
  // Прокси в конце траектории (у посадки — скорость максимальна по вертикали).
  sys.syncActors([{ id: 9, mx: cellCenter(4.7, 2).mx, mz: cellCenter(4.7, 2).mz, y: 0.05 }]);
  const adapter = sys.launch({
    oid: 2, from: { x: 2, y: 2 }, to: { x: 5, y: 2 },
    kind: 'barrel', mass: 60, baseY: 0.05, cellCenter,
  });
  runUntilDone(sys, adapter);
  check('факт получен', facts.length >= 1, `n=${facts.length}`);
  const f = facts[0];
  if (f) {
    check('BodyId = p:<oid>', f.bodyId === 'p:2', f.bodyId);
    check('BodyKind = prop, TargetKind = actor', f.bodyKind === 'prop' && f.targetKind === 'actor');
    check('TargetActorId = 9', f.targetActorId === 9);
    check('Speed ≥ 1.5 м/с', f.speed >= 1.5, `${f.speed}`);
    check('Mass = 60 (бочка)', f.mass === 60);
    check('DamageEstimate ≥ 1 (честная KE-оценка)', f.damageEstimate >= 1, `${f.damageEstimate}`);
    check('Px/Py в координатах поля (0..16)', f.px >= 0 && f.px <= 16 && f.py >= 0 && f.py <= 16, `px=${f.px} py=${f.py}`);
    check('appliedDamage = 0 (ядро валидирует)', f.appliedDamage === 0);
  }
}

console.log('П3) дебаунс 0.5 с на пару (тело, цель) — напрямую через _onCollide');
{
  // Интеграционные полёты длиннее окна дебаунса (посадка ~1-3 c), поэтому
  // семантику окна проверяем на юните: контакты с ручными моментами времени.
  const sys = mkSystem();
  const facts = [];
  sys._onFacts = (f) => facts.push(...f);
  sys.ensureWorld(16, 16, FLAT);
  const flight = { oid: 3, phase: 'fly', body: { position: { x: 0, y: 0, z: 0 }, velocity: { length: () => 3 } } };
  const hit = (actorId, v = 2.5) => ({ body: { userData: { actorId } }, contact: { getImpactVelocityAlongNormal: () => v } });
  const flush = () => sys.update(1 / 60);
  sys._onCollide(flight, hit(9)); flush();
  check('контакт → факт', facts.length === 1, `n=${facts.length}`);
  sys._onCollide(flight, hit(9)); flush();
  check('тот же контакт сразу — дебаунс глушит', facts.length === 1, `n=${facts.length}`);
  for (let i = 0; i < 18; i++) sys.tick(1 / 60); // +0.3 c
  sys._onCollide(flight, hit(9)); flush();
  check('через 0.3 c — всё ещё глушен', facts.length === 1, `n=${facts.length}`);
  for (let i = 0; i < 30; i++) sys.tick(1 / 60); // суммарно +0.8 c
  sys._onCollide(flight, hit(9)); flush();
  check('через 0.8 c — окно отпустило', facts.length === 2, `n=${facts.length}`);
  sys._onCollide(flight, hit(10)); flush();
  check('другая цель — факт сразу (пара тело-цель)', facts.length === 3, `n=${facts.length}`);
  sys._onCollide(flight, hit(10, 1.2)); flush();
  check('скорость 1.2 < 1.5 — факта нет', facts.length === 3, `n=${facts.length}`);
}

console.log('П4) рельеф: посадка на высоту поверхности (холм 1.0 в клетке B)');
{
  const sys = mkSystem();
  // Плато 1.0 в клетках x ≥ 5.
  sys.ensureWorld(16, 16, (mx, mz) => {
    const fx = Math.round(mx / CELL_M + 7.5), fy = Math.round(mz / CELL_M + 7.5);
    return fx >= 5 ? 1.05 : 0.05;
  });
  const adapter = sys.launch({
    oid: 4, from: { x: 2, y: 2 }, to: { x: 7, y: 2 },
    kind: 'crate', mass: 40, baseY: 0.05, cellCenter,
  });
  const { hung } = runUntilDone(sys, adapter);
  check('полёт на плато завершился', !hung);
  const r = adapter.renderPos(7, 2);
  check('посадка: hop = тело на ПОВЕРХНОСТИ плато (≈0)', Math.abs(r.hop) <= 0.02, `hop=${r.hop.toFixed(3)}`);
}

console.log('П5) cancelAll снимает все полёты (фолбэк-путь)');
{
  const sys = mkSystem();
  sys.ensureWorld(16, 16, FLAT);
  const done = [];
  sys._onDone = (oid) => done.push(oid);
  const a = sys.launch({ oid: 5, from: { x: 2, y: 2 }, to: { x: 9, y: 9 }, kind: 'barrel', mass: 60, baseY: 0.05, cellCenter });
  check('полёт в процессе', a.isAnimating());
  sys.cancelAll();
  check('после cancelAll — done для oid', done.includes(5));
  check('карта полётов пуста', !sys.has(5));
}

console.log('П6) импульсный запуск: короче и злее (взрыв)');
{
  const sys = mkSystem();
  sys.ensureWorld(16, 16, FLAT);
  // Мягкий толчок (телекинез) и импульс (взрыв) на ОДНОЙ дистанции:
  // импульс летит по более короткой дуге и садится быстрее.
  const soft = sys.launch({ oid: 6, from: { x: 2, y: 2 }, to: { x: 5, y: 2 }, kind: 'crate', mass: 40, baseY: 0.05, cellCenter, impulse: false });
  const hard = sys.launch({ oid: 7, from: { x: 2, y: 8 }, to: { x: 5, y: 8 }, kind: 'crate', mass: 40, baseY: 0.05, cellCenter, impulse: true });
  let apexSoft = 0, apexHard = 0, doneSoft = false, doneHard = false;
  for (let i = 0; i < 240; i++) {
    sys.tick(1 / 60);
    if (soft.isAnimating()) apexSoft = Math.max(apexSoft, soft.renderPos(5, 2).hop); else doneSoft = true;
    if (hard.isAnimating()) apexHard = Math.max(apexHard, hard.renderPos(5, 8).hop); else doneHard = true;
  }
  // Импульс (взрыв) — короткий злой толчок: дуга НИЖЕ мягкой (время полёта
  // меньше, высота = g·T²/8). Время покоя шумит от случайной раскрутки —
  // не проверяем.
  check('импульсная дуга НИЖЕ мягкой', apexHard < apexSoft * 0.6, `hard=${apexHard.toFixed(2)} soft=${apexSoft.toFixed(2)}`);
  check('оба долетели и сели', doneSoft && doneHard);
  check('оба прошли доводку в клетку B', Math.abs(hard.renderPos(5, 8).x - 5) <= 0.01 && Math.abs(soft.renderPos(5, 2).x - 5) <= 0.01);
}

console.log(failed ? `\n✖ ПОЛЁТ ПРОПОВ ПРОВАЛЕН: ${failed}` : '\nПОЛЁТ ПРОПОВ ПРОЙДЕН ✔');
process.exit(failed ? 1 : 0);
