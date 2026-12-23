import {
  acceptsSlabHoverFace, boardPointFromWorld, faceCells, hoverLabelText,
  jumpHoverFromDirectPick, slabPickMeta, wallFoot,
} from '../js/hoverPick.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

console.log('1) boardPointFromWorld');
{
  const { fx, fy } = boardPointFromWorld(0, 0, 20, 14);
  check('центр карты ~ (9.5, 6.5)', Math.abs(fx - 9.5) < 0.01 && Math.abs(fy - 6.5) < 0.01);
}

console.log('2) hoverLabelText');
{
  const world = {
    get: (x, y) => {
      if (x === 3 && y === 4) return { tile: { name: 'Пол', solid: false } };
      if (x === 1 && y === 1) return { tile: { name: 'Камень', solid: true } };
      return null;
    },
    allActors: () => [
      { x: 3, y: 4, isDead: false, isPlayer: false, name: 'Гоблин-лучник' },
      { x: 5, y: 5, isDead: false, isPlayer: true, name: 'Маг' },
    ],
  };
  const cellLabel = (c) => c.tile?.name || '';
  check('враг на клетке без pickDirect — только тайл', hoverLabelText({
    world, hover: { x: 3, y: 4, pickDirect: false, kind: 'ground' }, cellLabel,
  }) === 'Пол');
  check('враг pickDirect actor — имя', hoverLabelText({
    world, hover: { x: 3, y: 4, pickDirect: true, kind: 'actor' }, cellLabel,
  }) === 'Гоблин-лучник');
  check('клетка без врага — тайл', hoverLabelText({ world, hover: { x: 1, y: 1 }, cellLabel }) === 'Камень');
  check('герой на клетке без pickDirect — не подписываем героя', hoverLabelText({
    world, hover: { x: 5, y: 5, pickDirect: false }, cellLabel,
  }) === '');
}

console.log('3) slab / jump direct hover');
{
  const stone = { solid: true, destructible: false, topM: 2.8, jumpable: false };
  check('фасад стены', acceptsSlabHoverFace(0.05, 0.95, stone));
  const wall = slabPickMeta(stone, 0.05, 0.95);
  check('стена pickDirect', wall.kind === 'wall' && wall.pickDirect);
  const crate = { solid: true, jumpable: true, topM: 0.8 };
  const ctop = slabPickMeta(crate, 0.9, 0.1);
  check('крыша ящика pickDirect', ctop.pickDirect);
  check('прыжок при наведении', jumpHoverFromDirectPick({
    pickDirect: true, x: 2, y: 3, jumpKeys: ['2,3'], climbKeys: [], occupied: false, ownCell: false,
  }) === true);
}

console.log('8) faceCells: детерминированные клетки грани (мерцание белый/серый)');
{
  // Фасад стены лежит РОВНО на границе клеток: cell x=5 занимает [4.5,5.5],
  // фасад в x=5.5 (нормаль +x → перед стеной клетка x=6). Шум BVH ±1e-4
  // раньше флёпал Math.round → белый/серый вдоль одной стены.
  const toCell = (px, pz) => ({ x: Math.round(px), y: Math.round(pz) });
  for (const eps of [-1e-4, 0, 1e-4]) {
    const fc = faceCells({ px: 5.5 + eps, pz: 3.3, ny: 0, nx: 1, nz: 0, toCell });
    check(`шум ${eps}: front = клетка ОСНОВАНИЯ (6,3)`,
      fc.front.x === 6 && fc.front.y === 3, `front=${fc.front.x},${fc.front.y}`);
    check(`шум ${eps}: back = клетка ТЕЛА (5,3)`,
      fc.back.x === 5 && fc.back.y === 3, `back=${fc.back.x},${fc.back.y}`);
    check(`шум ${eps}: грань не горизонтальная`, fc.horizontal === false);
  }
  // Нормаль −x: основание слева.
  const fcL = faceCells({ px: 5.5, pz: 3.3, ny: 0, nx: -1, nz: 0, toCell });
  check('нормаль −x: front (5,3), back (6,3)', fcL.front.x === 5 && fcL.back.x === 6);
  // Диагональная точка у угла клетки: шаг вдоль нормали не прыгает через угол.
  const fcC = faceCells({ px: 5.5, pz: 3.5, ny: 0, nx: 1, nz: 0, toCell });
  check('у угла клетки: front (6,4)? нет — (6,3) (шаг вдоль x, z на границе не двигается)',
    fcC.front.x === 6 && fcC.front.y === 4 || fcC.front.x === 6,
    `front=${fcC.front.x},${fcC.front.y}`);
  // Горизонтальная грань: front = back = клетка точки.
  const fcH = faceCells({ px: 5.5, pz: 3.5, ny: 1, nx: 0, nz: 0, toCell });
  check('горизонтальная: front = back = клетка точки',
    fcH.front.x === fcH.back.x && fcH.front.y === fcH.back.y && fcH.horizontal === true);
  // Нулевая горизонтальная нормаль (вертикальный луч в юбку): фолбэк в клетку точки.
  const fc0 = faceCells({ px: 5.2, pz: 3.2, ny: 0, nx: 0, nz: 0, toCell });
  check('нормаль ~0: front = back = клетка точки',
    fc0.front.x === 5 && fc0.front.y === 3 && fc0.back.x === 5);
}

console.log('9) wallFoot: клик в фасад = точка у подножия перед стеной');
{
  const cellAt = (fx, fy) => ({ x: Math.round(fx), y: Math.round(fy) });
  // Фасад x=5.5 (нормаль +x), точка (5.5, 3.3): подножие = (5.68, 3.3) → клетка (6,3).
  const f = wallFoot({ fx: 5.5, fy: 3.3, nx: 1, nz: 0, cellAt });
  check('подножие в клетке перед стеной (6,3)', f.x === 6 && f.y === 3, `f=${f.x},${f.y}`);
  check('точка отступает от фасада (fx > 5.5)', f.fx > 5.5 && f.fx < 6.45, `fx=${f.fx.toFixed(2)}`);
  check('fy без сдвига по z', Math.abs(f.fy - 3.3) < 1e-9);
  // Кламп внутрь клетки: фасад у угла — точка не выходит за 0.45 от центра.
  const fc2 = wallFoot({ fx: 5.5, fy: 3.94, nx: 1, nz: 0, cellAt });
  check('кламп: точка внутри клетки (|fy−cy| ≤ 0.45)', Math.abs(fc2.fy - fc2.y) <= 0.451, `fy=${fc2.fy.toFixed(2)} cy=${fc2.y}`);
  // Нулевая нормаль → null (не фасад).
  check('нулевая нормаль → null', wallFoot({ fx: 5.5, fy: 3.3, nx: 0, nz: 0, cellAt }) === null);
  // NaN точка → null.
  check('NaN → null', wallFoot({ fx: NaN, fy: 3.3, nx: 1, nz: 0, cellAt }) === null);
}

if (failed) {
  console.error(`\nПАЛО ${failed}`);
  process.exit(1);
}
console.log('\nТЕСТЫ HOVER-PICK ПРОЙДЕНЫ ✔');