// =============================================================
// DivOS — «живые пропы» ч.2: ПОСТОЯННЫЕ тела (js/propBodies.js).
// Проп отвязан от клеток: непрерывная поза у физики, клетка — авторитет
// ядра (осадка = репорт). Детерминированный headless-мир: фиксированный
// шаг, инъекция времени. Контракты: тело создаётся один раз на проп;
// pushTo — баллистика из ЖИВОЙ позы (фикс «телепорта»); hold/holdPose/
// release — перестановка (отпущенный в воздухе честно падает); осадка
// репортит клетку; статика (стены) держит проп; факты контактов.
// =============================================================
import { PropBodySystem } from '../js/propBodies.js';
import { CELL_M } from '../js/scale.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const FLAT = () => 0.05;
const fieldOf = (mx) => mx / CELL_M + 7.5; // поле 16×16

function mkSystem(w = 16, h = 16, surfaceAt = FLAT) {
  const sys = new PropBodySystem({ now: () => tNow });
  let tNow = 0;
  sys.tick = (dt = 1 / 60) => { tNow += dt * 1000; sys.update(dt); };
  sys.now = () => tNow;
  sys.ensureWorld(w, h, surfaceAt);
  return sys;
}

const cc = (x, y) => ({ mx: (x - 7.5) * CELL_M, mz: (y - 7.5) * CELL_M });

/** Крутит мир N шагов. */
function run(sys, steps = 240) { for (let i = 0; i < steps; i++) sys.tick(); }

console.log('Т1) тело создаётся один раз, поза = клетка на поверхности');
{
  const sys = mkSystem();
  sys.syncProps([{ oid: 1, kind: 'crate', x: 3, y: 4 }, { oid: 2, kind: 'barrel', x: 6, y: 6 }], cc);
  const b = sys.bodyOf(1);
  check('тело есть', !!b);
  check('поза: клетка (3,4) → метры сцены', Math.abs(b.position.x - cc(3, 4).mx) < 1e-6 && Math.abs(b.position.z - cc(3, 4).mz) < 1e-6);
  check('высота: центр над поверхностью (0.05+0.4)', Math.abs(b.position.y - 0.45) < 1e-6, `y=${b.position.y.toFixed(3)}`);
  run(sys, 30);
  sys.syncProps([{ oid: 1, kind: 'crate', x: 3, y: 4 }], cc);
  check('тело ТОТ ЖЕ объект (не пересоздаётся)', sys.bodyOf(1) === b);
  run(sys, 60);
  check('покой: тело не дрейфует', Math.abs(b.position.x - cc(3, 4).mx) < 0.02 && Math.abs(b.position.y - 0.45) < 0.02, `y=${b.position.y.toFixed(3)}`);
}

console.log('Т2) pushTo из ЖИВОЙ позы: точная парабола, прибытие в цель (фикс телепорта)');
{
  const sys = mkSystem();
  sys.syncProps([{ oid: 1, kind: 'crate', x: 2, y: 2 }], cc);
  run(sys, 30); // покой в исходной клетке → осадка задана
  sys.consumeSettles();
  // Толчок из живой позы в (6,2): кинематическая парабола — прибытие точно.
  sys.pushTo(1, 6, 2, {});
  run(sys, 200);
  const b = sys.bodyOf(1);
  const cellNow = { fx: Math.round(fieldOf(b.position.x)), fy: Math.round(fieldOf(b.position.z)) };
  check('прибыл в клетку цели (±0.15)', Math.abs(fieldOf(b.position.x) - 6) <= 0.15 && Math.abs(fieldOf(b.position.z) - 2) <= 0.15, `${cellNow.fx},${cellNow.fy} y=${b.position.y.toFixed(2)}`);
  check('тело снова динамическое и в покое на поверхности', Math.abs(b.position.y - 0.45) < 0.02, `y=${b.position.y.toFixed(3)}`);
  check('осадка репортит клетку прилёта (6,2)', sys.consumeSettles().some((it) => it.oid === 1 && it.fx === 6 && it.fy === 2));
  // Повторный толчок СРАЗУ (тело ещё в полёте) — не телепорт: парабола
  // стартует из живой точки, траектория непрерывна.
  sys.pushTo(1, 10, 2, {});
  const mid = sys.bodyOf(1).position.clone();
  run(sys, 200);
  const b2 = sys.bodyOf(1);
  check('повторный толчок долетел до (10,2)', Math.abs(fieldOf(b2.position.x) - 10) <= 0.15 && Math.abs(fieldOf(b2.position.z) - 2) <= 0.15, `fx=${fieldOf(b2.position.x).toFixed(2)}`);
  check('траектория непрерывна (позиция нарастала, не скакнула)', Math.abs(mid.x - cc(10, 2).mx) > 0.3, `mid=${mid.x.toFixed(2)}`);
}

console.log('Т3) перестановка: hold → кинематика, holdPose точен, release в воздухе = честное падение');
{
  const sys = mkSystem();
  sys.syncProps([{ oid: 3, kind: 'crate', x: 2, y: 2 }], cc);
  run(sys, 30);
  const held = sys.hold(3);
  check('hold возвращает позу', held && Math.abs(held.y - 0.45) < 0.02, `y=${held?.y?.toFixed?.(3)}`);
  sys.holdPose(3, cc(8, 8).mx, 3.5, cc(8, 8).mz); // в воздухе
  run(sys, 60);
  const p = sys.pose(3);
  check('кинематика: тело ТОЧНО в руке (не падает)', Math.abs(p.x - cc(8, 8).mx) < 1e-9 && Math.abs(p.y - 3.5) < 1e-9, `y=${p.y}`);
  check('held флаг в позе', p.held === true);
  sys.release(3, cc(8, 8).mx, 3.5, cc(8, 8).mz); // отпустили в воздухе
  run(sys, 300);
  const b = sys.bodyOf(3);
  check('честное падение: тело на поверхности (0.45)', Math.abs(b.position.y - 0.45) < 0.02, `y=${b.position.y.toFixed(3)}`);
  check('падение сохранило горизонталь', Math.abs(b.position.x - cc(8, 8).mx) < 0.15);
  check('release → dynamic (осадка репортит клетку 8,8)', sys.consumeSettles().some((it) => it.oid === 3 && it.fx === 8 && it.fy === 8));
}

console.log('Т4) статика: проп, отпущенный над стеной, ложится НА стену');
{
  const sys = mkSystem();
  sys.syncStatics([{ x: 8, y: 8, mx: cc(8, 8).mx, mz: cc(8, 8).mz, halfX: 0.5, halfZ: 0.5, halfY: 1.4, topM: 2.8, surface: 0.05 }]);
  sys.syncProps([{ oid: 4, kind: 'crate', x: 2, y: 2 }], cc);
  run(sys, 30);
  sys.hold(4);
  sys.holdPose(4, cc(8, 8).mx, 4.0, cc(8, 8).mz); // над стеной (2.85 верх)
  sys.release(4, cc(8, 8).mx, 4.0, cc(8, 8).mz);
  run(sys, 300);
  const b = sys.bodyOf(4);
  check('проп лежит НА стене (0.05+2.8+0.4≈3.25)', Math.abs(b.position.y - 3.25) < 0.03, `y=${b.position.y.toFixed(3)}`);
  check('статика не двигается', sys._statics.length === 1);
}

console.log('Т5) факты: попадание полёта в прокси актёра ≥1.5 м/с');
{
  const sys = mkSystem();
  const facts = [];
  sys._onFacts = (f) => facts.push(...f);
  sys.syncProps([{ oid: 5, kind: 'barrel', x: 2, y: 2 }], cc);
  // Прокси РЯДОМ с целью полёта — парабола пролетает сквозь клетку актёра.
  sys.syncActors([{ id: 9, mx: cc(4.5, 2).mx, mz: cc(4.5, 2).mz, y: 0.05 }]);
  sys.pushTo(5, 5, 2, {}); // бочка летит СКВОЗЬ клетку актёра
  run(sys, 200);
  const f = facts[0];
  check('факт попадания есть', !!f, `n=${facts.length}`);
  if (f) {
    check('BodyId/TargetKind/ActorId', f.bodyId === 'p:5' && f.targetKind === 'actor' && f.targetActorId === 9);
    check('Speed ≥ 1.5', f.speed >= 1.5, `${f.speed}`);
    check('DamageEstimate ≥ 1', f.damageEstimate >= 1, `${f.damageEstimate}`);
    check('координаты поля', f.px >= 0 && f.px <= 16 && f.py >= 0 && f.py <= 16, `px=${f.px} py=${f.py}`);
  }
}

console.log('Т6) проп-проп: падение на ящик — не проваливается');
{
  const sys = mkSystem();
  sys.syncProps([{ oid: 6, kind: 'crate', x: 6, y: 6 }, { oid: 7, kind: 'crate', x: 2, y: 2 }], cc);
  run(sys, 40); // (6,6) в покое
  sys.hold(7);
  sys.holdPose(7, cc(6, 6).mx, 2.0, cc(6, 6).mz); // над лежащим ящиком
  sys.release(7, cc(6, 6).mx, 2.0, cc(6, 6).mz);
  run(sys, 300);
  const b6 = sys.bodyOf(6).position, b7 = sys.bodyOf(7).position;
  check('верхний ящик НЕ провалился (стоит на нижнем)', b7.y > b6.y + 0.3, `y7=${b7.y.toFixed(2)} y6=${b6.y.toFixed(2)}`);
}

console.log('Т7) полёт о стену: бочка отскакивает, ящик гасится у стены (телекинез/взрыв)');
{
  // Решение юзера: отклик по типу/массе/форме (bodySpec.flightImpact).
  // Стена в клетке (5,2) — толчок из (2,2) в (8,2) сквозь неё.
  for (const [kind, bounce] of [['barrel', true], ['crate', false]]) {
    const sys = mkSystem();
    sys.syncStatics([{ x: 5, y: 2, mx: cc(5, 2).mx, mz: cc(5, 2).mz, halfX: 0.5, halfZ: 0.5, halfY: 1.4, topM: 2.8, surface: 0.05 }]);
    sys.syncProps([{ oid: 8, kind, x: 2, y: 2 }], cc);
    run(sys, 30);
    sys.pushTo(8, 8, 2, {});
    let maxFx = -1e9;
    for (let i = 0; i < 260; i++) {
      sys.tick();
      maxFx = Math.max(maxFx, fieldOf(sys.bodyOf(8).position.x));
    }
    const finalFx = fieldOf(sys.bodyOf(8).position.x);
    check(`${kind}: НЕ пролетел стену (max fx < 5.45)`, maxFx < 5.45, `max=${maxFx.toFixed(2)}`);
    if (bounce) check('barrel: отскок — укатился назад от стены (final < 4.0)', finalFx < 4.0, `final=${finalFx.toFixed(2)}`);
    else check('crate: упал у стены, не отлетел назад далеко и не за стеной (3.3..4.7)', finalFx > 3.3 && finalFx < 4.7, `final=${finalFx.toFixed(2)}`);
    check(`${kind}: осадка репортит фактическую клетку`, sys.consumeSettles().some((it) => it.oid === 8));
  }
}

console.log('Т8) падение на стену сверху — честный отскок (динамика, rest 0.3)');
{
  const sys = mkSystem();
  sys.syncStatics([{ x: 8, y: 8, mx: cc(8, 8).mx, mz: cc(8, 8).mz, halfX: 0.5, halfZ: 0.5, halfY: 1.4, topM: 2.8, surface: 0.05 }]);
  sys.syncProps([{ oid: 9, kind: 'barrel', x: 2, y: 2 }], cc);
  run(sys, 30);
  sys.hold(9);
  sys.holdPose(9, cc(8, 8).mx, 5.0, cc(8, 8).mz); // над стеной (верх 2.85)
  sys.release(9, cc(8, 8).mx, 5.0, cc(8, 8).mz);
  const restY = 0.05 + 2.8 + 0.38; // 3.23 — покой на крыше стены
  let maxY = 0, touched = false;
  for (let i = 0; i < 300; i++) {
    sys.tick();
    const y = sys.bodyOf(9).position.y;
    if (!touched && y < restY + 0.05) touched = true; // первый контакт
    if (touched) maxY = Math.max(maxY, y);
  }
  check('бочка отскочила после удара (max y после контакта > rest + 0.04)', touched && maxY > restY + 0.04, `max=${maxY.toFixed(2)} rest=${restY}`);
  check('успокоилась на крыше стены', Math.abs(sys.bodyOf(9).position.y - restY) < 0.04, `y=${sys.bodyOf(9).position.y.toFixed(3)}`);
}

console.log('Т11) рельеф: spawn на склоне и resnap после пересборки heightfield');
{
  const ramp = (mx) => 0.05 + mx * 0.08;
  const sys = mkSystem(16, 16, ramp);
  sys.syncProps([{ oid: 1, kind: 'crate', x: 3, y: 4 }], cc);
  const b = sys.bodyOf(1);
  const want = ramp(cc(3, 4).mx) + 0.4;
  check('высота на склоне', Math.abs(b.position.y - want) < 1e-4, `y=${b.position.y.toFixed(3)} want=${want.toFixed(3)}`);
  const ramp2 = (mx) => 0.05 + mx * 0.12;
  sys.ensureWorld(16, 16, ramp2, 'v2');
  sys.resnapToSurface();
  const want2 = ramp2(b.position.x) + 0.4;
  check('resnap под новую сетку', Math.abs(b.position.y - want2) < 1e-4, `y=${b.position.y.toFixed(3)}`);
  run(sys, 90);
  check('покой без дрейфа после resnap', Math.abs(b.position.y - want2) < 0.03, `y=${b.position.y.toFixed(3)}`);
}

console.log(failed ? `\n✖ ПОСТОЯННЫЕ ТЕЛА ПРОВАЛЕНЫ: ${failed}` : '\nПОСТОЯННЫЕ ТЕЛА ПРОЙДЕНЫ ✔');
process.exit(failed ? 1 : 0);
