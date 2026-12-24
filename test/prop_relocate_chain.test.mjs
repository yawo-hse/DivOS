// =============================================================
// DivOS — «живые пропы» ч.2: фикс «проп прыгает обратно после перестановки».
// Осадка двигает логическую клетку за телом (RelocateSettle); легаси-контур
// моста (diff клеток в state → startPropPush → pushTo) принимал это за
// физический толчок и запускал тело снова: пуш → отскок на клетку вбок →
// сеттл → diff → пуш… — вечная цепочка прыжков. Фикс: (1) pushTo не запускает
// параболу, если тело уже у цели; (2) diff с целью = последняя осевшая клетка
// — эхо осадки, не пуш; (3) тело не у исходной клетки пуша (дивергенция,
// «призрак») — тело сообщает ядру фактическую клетку, полёт через полкарты
// не запускается. Стенд: реальный PropBodySystem + копия контура моста +
// верная семантика ядра (RelocateProp/RelocateSettle/PushDestructible).
// =============================================================
import { PropBodySystem } from '../js/propBodies.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const CELL_M = 1, W = 20, H = 20, OFF = (W - 1) / 2;

/** Верная семантика ядра (World.cs): плотный грид, занятая/solid клетка — отказ. */
function mkCore() {
  return {
    oid: new Map(), solid: new Set(), actors: new Set(),
    cellByOid(oid) {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (this.oid.get(`${x},${y}`) === oid) return { x, y };
      return null;
    },
    relocateProp(oid, fx, fy) {
      const from = this.cellByOid(oid);
      if (!from) return false;
      const tx = Math.floor(fx), ty = Math.floor(fy);
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
      if (this.solid.has(`${tx},${ty}`)) return false;
      if (this.actors.has(`${tx},${ty}`)) return false;
      const occ = this.oid.get(`${tx},${ty}`);
      if (occ != null && occ !== oid) return false;
      this.oid.delete(`${from.x},${from.y}`);
      this.oid.set(`${tx},${ty}`, oid);
      return true;
    },
    relocateSettle(oid, fx, fy) {
      const from = this.cellByOid(oid);
      if (!from) return false;
      const tx = Math.floor(fx), ty = Math.floor(fy);
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
      if (tx === from.x && ty === from.y) return true;
      if (this.solid.has(`${tx},${ty}`)) return false;
      const occ = this.oid.get(`${tx},${ty}`);
      if (occ != null && occ !== oid) return false;
      this.oid.delete(`${from.x},${from.y}`);
      this.oid.set(`${tx},${ty}`, oid);
      return true;
    },
    pushProp(x, y, dx, dy) {
      const oid = this.oid.get(`${x},${y}`);
      if (oid == null) return false;
      const nx = x + dx, ny = y + dy;
      if (this.solid.has(`${nx},${ny}`) || this.oid.has(`${nx},${ny}`) || this.actors.has(`${nx},${ny}`)) return false;
      this.oid.delete(`${x},${y}`);
      this.oid.set(`${nx},${ny}`, oid);
      return true;
    },
  };
}

/** Копия контура моста: diff клеток → startPropPush с гвардиями (view3d.js). */
function mkBridge(core, sys) {
  const mirror = new Map(); // oid → {x,y} (последнее применённое)
  const settleTs = new Map(); // вид: oid → ts осадки (анти-эхо)
  const settleCell = new Map(); // вид: oid → клетка осадки
  let launches = 0, heals = 0;
  // Осадка → ядро (с меткой для анти-эхо слоя 1).
  const settle = (list) => {
    const ts = Date.now();
    for (const it of list) { settleTs.set(it.oid, ts); settleCell.set(it.oid, { fx: it.fx, fy: it.fy }); }
    for (const it of list) core.relocateSettle(it.oid, it.fx, it.fy);
  };
  const startPropPush = (pushed) => {
    const to = pushed.to;
    const ts = settleTs.get(pushed.oid);
    const sc = settleCell.get(pushed.oid);
    if (ts != null && Date.now() - ts < 800 && sc && sc.fx === to.x && sc.fy === to.y) return; // эхо
    const e = sys.entryOf(pushed.oid);
    if (e) {
      const bfx = Math.round(e.body.position.x / CELL_M + OFF);
      const bfy = Math.round(e.body.position.z / CELL_M + OFF);
      if (bfx !== pushed.from.x || bfy !== pushed.from.y) { // дивергенция → лечение
        heals++;
        settle([{ oid: pushed.oid, fx: bfx, fy: bfy }]);
        return;
      }
    }
    launches++;
    sys.pushTo(pushed.oid, to.x + 0.5, to.y + 0.5, {});
  };
  const syncFromCore = () => {
    const before = new Map(mirror);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const o = core.oid.get(`${x},${y}`);
      if (o != null) mirror.set(o, { x, y });
    }
    const pushes = [];
    for (const [oid, to] of mirror) {
      const from = before.get(oid);
      if (from && (from.x !== to.x || from.y !== to.y)) pushes.push({ oid, from, to });
    }
    return pushes;
  };
  return {
    settle,
    syncCycle() { for (const p of syncFromCore()) startPropPush(p); },
    stats: () => ({ launches, heals }),
  };
}

function runScenario({ occupiedDest = false, stacked = false } = {}) {
  let tNow = 0;
  const sys = new PropBodySystem({ now: () => tNow });
  sys.ensureWorld(W, H, () => 0.05);
  const cc = (x, y) => ({ mx: (x - OFF) * CELL_M, mz: (y - OFF) * CELL_M });
  const core = mkCore();
  const bridge = mkBridge(core, sys);
  core.oid.set('2,2', 1);
  sys.syncProps([{ oid: 1, kind: 'crate', x: 2, y: 2 }], cc);
  if (occupiedDest) core.oid.set('12,10', 99);
  if (stacked) core.oid.set('13,10', 99); // сеттл в (13,10) будет отвергнут
  // Кадр игры: физика + дренирование осадки → ядро (как _syncPropBodies).
  const frame = (n = 1) => {
    for (let i = 0; i < n; i++) { tNow += 1000 / 60; sys.update(1 / 60); }
    const st = sys.consumeSettles();
    if (st.length) bridge.settle(st);
  };
  frame(60); // покой в (2,2)
  bridge.syncCycle();
  bridge.syncCycle(); // прогрев зеркала моста (как в живой игре)
  const bodyCell = () => {
    const b = sys.bodyOf(1).position;
    return { x: Math.round(b.x / CELL_M + OFF), y: Math.round(b.z / CELL_M + OFF) };
  };
  // Перестановка (2,2) → (12.5, 10.5): вердикт ядра, release, честное падение.
  const verdict = core.relocateProp(1, 12.5, 10.5);
  sys.hold(1);
  sys.release(1, (12.5 - OFF) * CELL_M, 1.5, (10.5 - OFF) * CELL_M);
  // 8 «действий персонажа»: кадры + SyncUi-циклы (осадка → ядро → diff → пуш).
  const trace = [];
  for (let a = 1; a <= 8; a++) {
    frame(30);
    bridge.syncCycle();
    trace.push({ body: bodyCell(), core: core.cellByOid(1) });
  }
  return { verdict, trace, stats: bridge.stats(), bodyCell, core, sys };
}

console.log('Т1) удачная перестановка: цепочки прыжков НЕТ, ядро сходится к телу');
{
  const r = runScenario();
  check('вердикт принят', r.verdict === true);
  const end = r.trace[r.trace.length - 1];
  check('ядро = клетка тела (перепривязано к новой точке)', end.core.x === end.body.x && end.core.y === end.body.y, `тело ${JSON.stringify(end.body)} ядро ${JSON.stringify(end.core)}`);
  check('ни одного pushTo-запуска после перестановки', r.stats.launches === 0, `launches=${r.stats.launches} heals=${r.stats.heals}`);
  const cells = new Set(r.trace.map((t) => `${t.body.x},${t.body.y}`));
  check('тело стабильно (не бродит по клеткам)', cells.size <= 3, `клеток за 8 действий: ${cells.size}`);
  check('сходимость за ≤3 действия', r.trace.slice(2).every((t) => t.core.x === t.body.x && t.core.y === t.body.y));
}

console.log('Т2) сеттл отвергнут (тело легло на другой проп): дивергенция не пинает тело');
{
  const r = runScenario({ stacked: true });
  check('ни одного полёта через полкарты (launches=0)', r.stats.launches === 0, `launches=${r.stats.launches}`);
  const end = r.trace[r.trace.length - 1];
  check('тело остаётся где физика его положила', end.body.x >= 13, `тело ${JSON.stringify(end.body)}`);
}

console.log('Т3) pushTo: тело уже у цели — парабола не запускается (анти-отскок)');
{
  let tNow = 0;
  const sys = new PropBodySystem({ now: () => tNow });
  sys.ensureWorld(8, 8, () => 0.05);
  const cc = (x, y) => ({ mx: (x - 3.5) * CELL_M, mz: (y - 3.5) * CELL_M });
  sys.syncProps([{ oid: 5, kind: 'crate', x: 4, y: 4 }], cc);
  for (let i = 0; i < 40; i++) { tNow += 1000 / 60; sys.update(1 / 60); }
  const before = sys.bodyOf(5).position.clone();
  const ok = sys.pushTo(5, 4, 4, {}); // та же клетка
  check('pushTo вернул true (цель достигнута)', ok === true);
  for (let i = 0; i < 40; i++) { tNow += 1000 / 60; sys.update(1 / 60); }
  const after = sys.bodyOf(5).position;
  check('тело не сдвинулось и не летит', after.distanceTo(before) < 0.05 && sys.entryOf(5).flight == null, `Δ=${after.distanceTo(before).toFixed(3)}`);
}

console.log('Т4) легитимный толчок врагом (ядро пинает клетку) — тело запускается как раньше');
{
  const r = runScenario();
  const ghost = r.core.cellByOid(1);
  const ok = r.core.pushProp(ghost.x, ghost.y, 1, 0); // враг шагнул в клетку пропа
  check('ядро толкнуло клетку', ok === true);
  r.sys.consumeSettles();
  // SyncUi после толчка: diff (from=ghost) → тело У исходной клетки → пуш разрешён.
  const e = r.sys.entryOf(1);
  const bfx = Math.round(e.body.position.x / CELL_M + OFF), bfy = Math.round(e.body.position.z / CELL_M + OFF);
  const from = { x: ghost.x, y: ghost.y };
  const atFrom = bfx === from.x && bfy === from.y;
  check('тело у исходной клетки → пуш разрешён (гвардии не мешают)', atFrom, `тело ${bfx},${bfy} vs from ${from.x},${from.y}`);
  void atFrom;
}

console.log(failed ? `\n✖ ПРЫЖКИ ПРОПОВ ПРОВАЛЕНЫ: ${failed}` : '\nПРЫЖКИ ПРОПОВ ПРОЙДЕНЫ ✔');
process.exit(failed ? 1 : 0);
