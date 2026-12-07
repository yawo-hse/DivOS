import {
  acceptsSlabHoverFace, boardPointFromWorld, hoverLabelText,
  jumpHoverFromDirectPick, slabPickMeta,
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

if (failed) {
  console.error(`\nПАЛО ${failed}`);
  process.exit(1);
}
console.log('\nТЕСТЫ HOVER-PICK ПРОЙДЕНЫ ✔');