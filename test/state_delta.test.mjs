// =============================================================
// Delta cells (js/cellDelta.js): тень после «полный + дельты» ≡ тень после
// одного полного снимка финального состояния; неполная тень + дельта →
// запрос полного; мета переразрешается у заполненных клеток; живой bridge
// применяет дельты и шлёт RequestFullState.
// =============================================================
import { applyCells, applyCellDto, cellsComplete, relinkTileMeta } from '../js/cellDelta.js';
import { bootBridge, cellDto } from './bridge_harness.mjs';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const shadow = (w, h) => ({ w, h, tiles: Array.from({ length: h }, () => Array(w).fill(null)) });
const META = { 0: { id: 0, name: 'Пол' }, 1: { id: 1, name: 'Камень', solid: true }, 5: { id: 5, name: 'Ящик' } };
const W = 12, H = 8;
const full = () => {
  const cells = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) cells.push(cellDto(x, y, { id: (x === 0 || y === 0) ? 1 : 0 }));
  return cells;
};
const strip = (w) => JSON.stringify(w.tiles.map((r) => r.map((c) => c && { ...c, tile: c.tile?.name })));

console.log('1) полный + дельты ≡ полный финальный');
{
  const truth = new Map(full().map((c) => [`${c.x},${c.y}`, c]));
  const a = shadow(W, H);
  check('полный пуш: дельта не нужна', applyCells(a, { cellsFull: true, cells: [...truth.values()] }, META) === false);
  check('тень заполнена', cellsComplete(a));
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let step = 0; step < 30; step++) {
    const delta = [];
    for (let k = 0; k < 1 + rnd(4); k++) {
      const x = rnd(W), y = rnd(H);
      const prev = truth.get(`${x},${y}`);
      const next = { ...prev };
      switch (rnd(4)) {
        case 0: { const f = { el: ['fire', 'water', 'oil'][rnd(3)], turns: 1 + rnd(3), power: 1 }; next.field = f; next.fields = [f]; } break;
        case 1: next.field = null; next.fields = null; break;
        case 2: next.hp = Math.max(0, prev.hp - 1); next.destroyed = next.hp === 0; break;
        default: next.id = 5; next.oid = 1 + rnd(9); break;
      }
      truth.set(`${x},${y}`, next);
      delta.push(next);
    }
    if (applyCells(a, { cellsFull: false, cells: delta }, META)) check(`шаг ${step}: ложный запрос полного`, false);
  }
  const b = shadow(W, H);
  applyCells(b, { cellsFull: true, cells: [...truth.values()] }, META);
  check('тень совпадает поклеточно', strip(a) === strip(b));
  check('пустая дельта ничего не меняет', (() => { const s = strip(a); applyCells(a, { cellsFull: false, cells: [] }, META); return s === strip(a); })());
}

console.log('2) неполная тень + дельта → запрос полного; старое ядро без cellsFull — как раньше');
{
  const w = shadow(W, H);
  check('дельта в пустую тень → нужен полный', applyCells(w, { cellsFull: false, cells: [cellDto(3, 3)] }, META) === true);
  check('снимок без cellsFull — запрос не шлётся', applyCells(shadow(W, H), { cells: [cellDto(1, 1)] }, META) === false);
  applyCells(w, { cellsFull: true, cells: full() }, META);
  check('после полного — тень полная', cellsComplete(w));
}

console.log('3) мета переразрешается у заполненных клеток');
{
  const w = shadow(2, 1);
  applyCellDto(w, cellDto(0, 0, { id: 5 }), {});
  check('до меты — заглушка', w.tiles[0][0].tile.name === '?');
  relinkTileMeta(w, META);
  check('после меты — тайл из меты', w.tiles[0][0].tile.name === 'Ящик');
}

console.log('4) живой bridge: дельты, RequestFullState и переразрешение меты');
{
  const { bridge, ui, calls } = await bootBridge({
    meta: { tiles: { 0: { id: 0, name: 'Пол' }, 5: { id: 5, name: 'Ящик' } }, spells: {}, elements: {}, className: '' },
  });
  calls.length = 0;
  const origWarn = console.warn; console.warn = () => {};
  // Дельта в неполную тень 20×14 → запрос полного снимка.
  bridge.state({ W: 20, H: 14, cellsFull: false, cells: [cellDto(3, 3, { id: 5, hp: 30, oid: 7 })], actors: [], wind: [1, 0] });
  const req = calls.filter((c) => c.name === 'RequestFullState');
  check('неполная тень + дельта → RequestFullState', req.length === 1);
  bridge.state({ W: 20, H: 14, cellsFull: false, cells: [cellDto(4, 3, { id: 5 })], actors: [], wind: [1, 0] });
  check('повторный запрос до полного снимка не дублируется', calls.filter((c) => c.name === 'RequestFullState').length === 1);
  // Полный снимок снимает запрет.
  const cells = [];
  for (let y = 0; y < 14; y++) for (let x = 0; x < 20; x++) cells.push(cellDto(x, y));
  bridge.state({ W: 20, H: 14, cellsFull: true, cells, actors: [], wind: [1, 0] });
  check('полный снимок заполнил тень', cells.filter((c) => ui.world.get(c.x, c.y)).length === cells.length);
  // Дельта по заполненной тени: меняем клетку, запроса нет.
  bridge.state({ W: 20, H: 14, cellsFull: false, cells: [cellDto(5, 5, { id: 5, hp: 30, oid: 9 })], actors: [], wind: [1, 0] });
  check('дельта по полной тени без запроса', calls.filter((c) => c.name === 'RequestFullState').length === 1);
  check('клетка получила тайл из меты', ui.world.get(5, 5)?.tile?.name === 'Ящик' && ui.world.get(5, 5)?.hp === 30);
  check('остальные клетки тени на месте', ui.world.get(0, 0)?.id === 0 && ui.world.get(19, 13) !== null);
  // Мета пришла позже: заполненная клетка переразрешается сразу.
  bridge.meta({ tiles: { 0: { id: 0, name: 'Пол' }, 5: { id: 5, name: 'Новый ящик' } }, spells: {}, elements: {}, className: '' });
  check('meta() переразрешил тайл заполненной клетки', ui.world.get(5, 5)?.tile?.name === 'Новый ящик');
  console.warn = origWarn;
}

console.log(failed ? `\n✖ DELTA CELLS ПРОВАЛЕНЫ: ${failed}` : '\nDELTA CELLS ПРОЙДЕНЫ ✔');
process.exit(failed ? 1 : 0);
