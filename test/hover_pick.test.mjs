import { boardPointFromWorld, hoverLabelText } from '../js/hoverPick.js';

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
  check('враг на клетке', hoverLabelText({ world, hover: { x: 3, y: 4 }, cellLabel }) === 'Гоблин-лучник');
  check('клетка без врага — тайл', hoverLabelText({ world, hover: { x: 1, y: 1 }, cellLabel }) === 'Камень');
  check('герой без врага', hoverLabelText({ world, hover: { x: 5, y: 5 }, cellLabel }).includes('Маг'));
}

if (failed) {
  console.error(`\nПАЛО ${failed}`);
  process.exit(1);
}
console.log('\nТЕСТЫ HOVER-PICK ПРОЙДЕНЫ ✔');