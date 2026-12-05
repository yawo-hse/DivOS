import { holeField, holeForTile, platformLoop, platformSpec } from '../js/zoneShapes.js';
import { TILES } from '../js/config.js';
import { zoneAllows } from '../js/zoneOutline.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

console.log('1) holeForTile');
{
  const barrel = holeForTile(TILES.BARREL, 3, 4, {});
  check('бочка — круг r=0.38', barrel.kind === 'circle' && barrel.r === 0.38);
  const barrelTop = platformSpec({ id: 5, jumpable: true });
  check('бочка сверху — круг r=0.34', barrelTop.kind === 'circle' && barrelTop.r === 0.34);
  check('внутри бочки', holeField(barrel, 3, 4) > 0);
  check('снаружи бочки по X', holeField(barrel, 3.42, 4) <= 0);

  const crate = holeForTile(TILES.CRATE, 1, 1, {});
  check('ящик — roundRect у основания 0.43', crate.kind === 'roundRect' && crate.halfW === 0.43);
  check('угол ящика вне дырки', holeField(crate, 1 + 0.48, 1 + 0.48) <= 0);
  check('центр ящика в дырке', holeField(crate, 1, 1) > 0);
}

console.log('2) zoneAllows jump landing на ящик');
{
  const zone = {
    type: 'poly',
    disks: [{ x: 5, y: 3, r: 0.85 }],
    holes: [holeForTile(TILES.CRATE, 5, 3, {})],
    landingPads: [{ x: 5, y: 3, kind: 'roundRect', halfW: 0.43, halfH: 0.43, cornerR: 0.05 }],
  };
  check('центр крыши ящика — в зоне', zoneAllows(zone, 5, 3) === true);
  check('у кромки клетки — вне foot-hole (как бочка)', zoneAllows(zone, 5.46, 3) === true);
  check('центр без landingPad — в foot-hole', zoneAllows({
    type: 'poly',
    disks: [{ x: 5, y: 3, r: 0.85 }],
    holes: [holeForTile(TILES.CRATE, 5, 3, {})],
    landingPads: [],
  }, 5, 3) === false);
}

console.log('3) zoneAllows shaped hole');
{
  const zone = {
    type: 'poly',
    disks: [{ x: 0, y: 0, r: 2 }],
    holes: [holeForTile(TILES.BARREL, 0.5, 0, {})],
  };
  check('бочка вырезает центр', zoneAllows(zone, 0.5, 0) === false);
  check('узкая полоса снаружи бочки — зона', zoneAllows(zone, 0.5, 0.45) === true);
}

console.log('4) platformLoop');
{
  const lp = platformLoop(2, 2, { kind: 'circle', r: 0.36 }, 16);
  check('круг — замкнутая петля', lp.length >= 12);
}

if (failed) {
  console.error(`\nПАЛО ${failed}`);
  process.exit(1);
}
console.log('\nТЕСТЫ ZONE-SHAPES ПРОЙДЕНЫ ✔');