// =============================================================
// DivOS — «живые пропы»: ПОЛНАЯ отвязка пропов от клеток (решение юзера
// 2026-11-29, фикс «невидимой бочки»). Клетка — ТОЛЬКО от физики:
// телекинез/взрыв/перестановка освобождают клетку («проп в воздухе», герой/
// враги могут занять старт), команда пуша идёт из ядра НАПРЯМУЮ (World
// .PropCommands → state.propCmds → startPropPush), осадка якорит клетку
// (_AnchorAirborne). Дифф-канал моста и гварды #248 удалены — толчок в
// полёте легитимно перезапускает параболу из живой позы (pushTo).
// Стенд: реальный PropBodySystem + реальный BoardView.startPropPush (стаб
// this) + верная семантика ядра (detach/airborne/anchor/commands).
// =============================================================
import { PropBodySystem } from '../js/propBodies.js';
import { BoardView } from '../js/view3d.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const CELL_M = 1, W = 20, H = 20, OFF = (W - 1) / 2;

/** Верная семантика ядра (World.cs, полная отвязка). */
function mkCore() {
  return {
    oid: new Map(),           // "x,y" → oid (осевшие пропы)
    airborne: new Map(),      // oid → {payload} (летящие: клетки нет)
    commands: [],             // PropCommands → state.propCmds
    solid: new Set(),
    actors: new Set(),
    drainCommands() { const list = this.commands; this.commands = []; return list; },
    walkable(x, y) {
      if (x < 0 || y < 0 || x >= W || y >= H) return false;
      return !this.solid.has(`${x},${y}`) && !this.oid.has(`${x},${y}`); // клетка пропа — solid (crate tile)
    },
    pushDestructible(x, y, dx, dy, steps, impulse = false) {
      const oid = this.oid.get(`${x},${y}`);
      if (oid == null) return null;
      let cx = x, cy = y, moved = 0;
      for (let i = 0; i < steps; i++) {
        const nx = cx + dx, ny = cy + dy;
        if (!this.walkable(nx, ny) || this.actors.has(`${nx},${ny}`)) break;
        cx = nx; cy = ny; moved++;
      }
      if (moved <= 0) return null;
      this.oid.delete(`${x},${y}`); // detach: клетка ПУСТА, пока летит
      this.airborne.set(oid, { kind: 'crate' });
      this.commands.push({ kind: 'push', oid, fx: cx, fy: cy, impulse }); // конвенция JS: центр клетки = целое поле
      return { oid, to: { x: cx, y: cy } };
    },
    relocateProp(oid, fx, fy) {
      const src = [...this.oid.entries()].find(([, o]) => o === oid);
      if (!src) return false; // летящий проп переставить нельзя
      const tx = Math.floor(fx), ty = Math.floor(fy);
      if (!this.walkable(tx, ty) || this.actors.has(`${tx},${ty}`)) return false;
      this.oid.delete(src[0]);
      this.airborne.set(oid, { kind: 'crate' }); // detach: клетка пуста
      return true;
    },
    relocateSettle(oid, fx, fy) {
      const tx = Math.floor(fx), ty = Math.floor(fy);
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
      if (this.airborne.has(oid)) { // якорь: единственный источник клетки
        if (this.solid.has(`${tx},${ty}`)) return false;
        if (this.oid.has(`${tx},${ty}`)) return false;
        if (this.actors.has(`${tx},${ty}`)) return false;
        this.oid.set(`${tx},${ty}`, oid);
        this.airborne.delete(oid);
        return true;
      }
      const src = [...this.oid.entries()].find(([, o]) => o === oid); // дрейф осевшего
      if (!src) return false;
      const [sx, sy] = src[0].split(',').map(Number);
      if (tx === sx && ty === sy) return true;
      if (this.solid.has(`${tx},${ty}`) || this.oid.has(`${tx},${ty}`)) return false;
      this.oid.delete(src[0]);
      this.oid.set(`${tx},${ty}`, oid);
      return true;
    },
  };
}

/** Стенд: реальная физика + РЕАЛЬНЫЙ BoardView.startPropPush (стаб this). */
function mkStand(core) {
  let tNow = 0;
  const sys = new PropBodySystem({ now: () => tNow });
  sys.ensureWorld(W, H, () => 0.05);
  const cc = (x, y) => ({ mx: (x - OFF) * CELL_M, mz: (y - OFF) * CELL_M });
  let launches = 0;
  const origPushTo = sys.pushTo.bind(sys);
  sys.pushTo = (oid, fx, fy, opts) => { launches++; return origPushTo(oid, fx, fy, opts); };
  const view = {
    world: { w: W, h: H },
    _propBodies: sys,
    _ensurePropBodies: () => sys,
    _propSlides: new Map(),
    onPropSettle: (list) => { for (const it of list) core.relocateSettle(it.oid, it.fx, it.fy); },
    _rebuildObjects: () => {},
  };
  const realPush = BoardView.prototype.startPropPush;
  // Кадр: физика + осадка → ядро (как _syncPropBodies).
  const frame = (n = 1) => {
    for (let i = 0; i < n; i++) { tNow += 1000 / 60; sys.update(1 / 60); }
    const st = sys.consumeSettles();
    if (st.length) view.onPropSettle(st);
  };
  // SyncUi: дренирование команд ядра → НАСТОЯЩИЙ startPropPush.
  const sync = () => { for (const cmd of core.drainCommands()) realPush.call(view, cmd); };
  const bodyCell = (oid) => {
    const b = sys.bodyOf(oid).position;
    return { x: Math.round(b.x / CELL_M + OFF), y: Math.round(b.z / CELL_M + OFF) };
  };
  return { sys, view, frame, sync, bodyCell, launches: () => launches };
}

console.log('Т1) телекинез: клетка старта ПУСТА сразу (враг может шагнуть), осадка якорит');
{
  const core = mkCore();
  core.oid.set('2,2', 1);
  const st = mkStand(core);
  st.sys.syncProps([{ oid: 1, kind: 'crate', x: 2, y: 2 }], (x, y) => ({ mx: (x - OFF) * CELL_M, mz: (y - OFF) * CELL_M }));
  st.frame(60); st.sync(); st.sync();
  const moved = core.pushDestructible(2, 2, 1, 0, 4); // телекинез: +4 на восток
  check('пуш ушёл в цель', moved && moved.to.x === 6 && moved.to.y === 2, JSON.stringify(moved?.to));
  check('клетка старта ПУСТА в момент каста (нет «невидимой бочки»)', !core.oid.has('2,2') && core.airborne.has(1));
  check('враг может шагнуть в клетку старта', core.walkable(2, 2));
  check('команда пуша в ядре (fx=6, конвенция JS)', core.commands.some((c) => c.oid === 1 && c.fx === 6));
  st.sync(); // мост: команда → реальный startPropPush → pushTo
  st.frame(30);
  check('тело в полёте (не телепорт)', JSON.stringify(st.bodyCell(1)) !== '{"x":6,"y":2}');
  st.frame(120); st.sync();
  const b = st.bodyCell(1);
  check('ядро у цели', [...core.oid.entries()].some(([k, o]) => o === 1 && k === `${b.x},${b.y}`), `тело ${JSON.stringify(b)}, ядро ${JSON.stringify([...core.oid.entries()].filter(([, o]) => o === 1))}`);
  check('airborne очищен', !core.airborne.has(1));
  check('commands дренированы', core.commands.length === 0);
  check('1 запуск pushTo', st.launches() === 1, `launches=${st.launches()}`);
  st.frame(120);
  check('стабильно: тело не бродит', JSON.stringify(st.bodyCell(1)) === JSON.stringify(b));
}

console.log('Т2) летящий проп не таргетится, после осадки цепочка пушей работает');
{
  // Полная отвязка: пока проп в воздухе, клетки у него НЕТ — толкнуть нельзя,
  // но и «съесть» толчок невозможно структурно (команда не создаётся).
  const core = mkCore();
  core.oid.set('2,2', 1);
  const st = mkStand(core);
  st.sys.syncProps([{ oid: 1, kind: 'crate', x: 2, y: 2 }], (x, y) => ({ mx: (x - OFF) * CELL_M, mz: (y - OFF) * CELL_M }));
  st.frame(60); st.sync(); st.sync();
  core.pushDestructible(2, 2, 1, 0, 4); // каст 1: до (6,2), клетка пуста
  st.sync();
  st.frame(15); // середина полёта
  const midCell = st.bodyCell(1);
  const m2 = core.pushDestructible(6, 2, 1, 0, 4); // клик в клетку цели: проп ещё летит
  check('летящий не таргетится (клетки нет — и съеденного пуша нет)', m2 === null);
  st.frame(120); st.sync(); // осадка якорит (6,2)
  const b1 = st.bodyCell(1);
  check('после осадки клетка вернулась', core.oid.has(`${b1.x},${b1.y}`));
  const m3 = core.pushDestructible(b1.x, b1.y, 1, 0, 4); // цепочка: ещё на 4
  check('цепочка пушей работает после осадки', !!m3 && m3.to.x === b1.x + 4, JSON.stringify(m3?.to));
  st.sync();
  st.frame(180); st.sync();
  const b = st.bodyCell(1);
  check('2 запуска pushTo (оба честные)', st.launches() === 2, `launches=${st.launches()}`);
  check('финал у цели второго пуша (±1)', Math.abs(b.x - (b1.x + 4)) <= 1, `тело ${JSON.stringify(b)}, середка ${JSON.stringify(midCell)}`);
  check('ядро якорится у тела', [...core.oid.entries()].some(([k, o]) => o === 1 && k === `${b.x},${b.y}`));
}

console.log('Т3) перестановка: вердикт освобождает клетку, осадка якорит новую');
{
  const core = mkCore();
  core.oid.set('2,2', 1);
  const st = mkStand(core);
  st.sys.syncProps([{ oid: 1, kind: 'crate', x: 2, y: 2 }], (x, y) => ({ mx: (x - OFF) * CELL_M, mz: (y - OFF) * CELL_M }));
  st.frame(60); st.sync(); st.sync();
  const ok = core.relocateProp(1, 12.5, 10.5); // вердикт (цена/сфера/приём)
  check('вердикт принят', ok === true);
  check('клетка старта ПУСТА сразу', !core.oid.has('2,2') && core.airborne.has(1));
  st.sys.hold(1);
  st.sys.release(1, (12.5 - OFF) * CELL_M, 1.5, (10.5 - OFF) * CELL_M); // release до вердикта (UI), честное падение
  st.frame(240); st.sync();
  const b = st.bodyCell(1);
  check('ядро = клетка тела (перепривязано к новой точке)', [...core.oid.entries()].some(([k, o]) => o === 1 && k === `${b.x},${b.y}`), `тело ${JSON.stringify(b)}, ядро ${JSON.stringify([...core.oid.entries()].filter(([, o]) => o === 1))}`);
  check('0 пуш-команд (перестановка не даёт команд)', st.launches() === 0, `launches=${st.launches()}`);
}

console.log('Т4) pushTo: тело уже у цели — парабола не запускается (анти-отскок посадки)');
{
  let tNow = 0;
  const sys = new PropBodySystem({ now: () => tNow });
  sys.ensureWorld(8, 8, () => 0.05);
  const cc = (x, y) => ({ mx: (x - 3.5) * CELL_M, mz: (y - 3.5) * CELL_M });
  sys.syncProps([{ oid: 5, kind: 'crate', x: 4, y: 4 }], cc);
  for (let i = 0; i < 40; i++) { tNow += 1000 / 60; sys.update(1 / 60); }
  const before = sys.bodyOf(5).position.clone();
  const ok = sys.pushTo(5, 4, 4, {});
  check('pushTo вернул true (цель достигнута)', ok === true);
  for (let i = 0; i < 40; i++) { tNow += 1000 / 60; sys.update(1 / 60); }
  const after = sys.bodyOf(5).position;
  check('тело не сдвинулось и не летит', after.distanceTo(before) < 0.05 && sys.entryOf(5).flight == null, `Δ=${after.distanceTo(before).toFixed(3)}`);
}

console.log('Т5) пуш, заблокированный актёром: клетка НЕ освобождается (без фантома)');
{
  const core = mkCore();
  core.oid.set('2,2', 1);
  core.actors.add('3,2'); // враг упёрся
  const moved = core.pushDestructible(2, 2, 1, 0, 2);
  check('пуш отклонён (moved=0)', moved === null);
  check('клетка пропа НЕ тронута (проп осмысленно стоит)', core.oid.has('2,2') && !core.airborne.has(1));
  check('команд нет', core.commands.length === 0);
}

console.log(failed ? `\n✖ ПОЛНАЯ ОТВЯЗКА ПРОВАЛЕНА: ${failed}` : '\nПОЛНАЯ ОТВЯЗКА ПРОЙДЕНА ✔');
process.exit(failed ? 1 : 0);
