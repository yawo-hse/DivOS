// =============================================================
// Delta cells (js/cellDelta.js): тень после «полный + дельты» ≡ тень после
// одного полного снимка финального состояния; неполная тень + дельта →
// запрос полного; мета переразрешается у заполненных клеток; bridge.js
// подключён к модулю (контракт по исходнику).
// =============================================================
import { readFileSync } from 'node:fs';
import { applyCells, applyCellDto, cellsComplete, relinkTileMeta } from '../js/cellDelta.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const shadow = (w, h) => ({ w, h, tiles: Array.from({ length: h }, () => Array(w).fill(null)) });
const META = { 0: { id: 0, name: 'Пол' }, 1: { id: 1, name: 'Камень', solid: true }, 5: { id: 5, name: 'Ящик' } };
const W = 12, H = 8;
const cellDto = (x, y, o = {}) => ({ x, y, id: 0, hp: 10, destroyed: false, oid: 0, elevM: 0, cut: false, field: null, ...o });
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

console.log('4) bridge.js подключён к cellDelta');
{
  const bridge = readFileSync(new URL('../csharp/DivOS.Web/wwwroot/js/bridge.js', import.meta.url), 'utf8');
  check('импорт ../js/cellDelta.js', /from '\.\.\/js\/cellDelta\.js'/.test(bridge));
  check('клетки применяются через applyCells', /applyCells\(shadowWorld, s, mirror\.tiles\)/.test(bridge));
  check('запрос полного снимка RequestFullState', /invokeMethodAsync\('RequestFullState'\)/.test(bridge));
  check('meta() переразрешает тайлы', /relinkTileMeta\(shadowWorld, mirror\.tiles\)/.test(bridge));
  check('нет старого цикла по s.cells', !/for \(const c of s\.cells/.test(bridge));
  const razor = readFileSync(new URL('../csharp/DivOS.Web/Game.razor', import.meta.url), 'utf8');
  check('Game.razor: [JSInvokable] RequestFullState', /\[JSInvokable\]\s*public Task RequestFullState\(/.test(razor));
}

console.log(failed ? `\n✖ DELTA CELLS ПРОВАЛЕНЫ: ${failed}` : '\nDELTA CELLS ПРОЙДЕНЫ ✔');
process.exit(failed ? 1 : 0);
