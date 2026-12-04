// Контракт визуала зоны хода / прыжка / hover (регрессии m119–m121).
import {
  footHoleSpec, platformSpecForTile, TILE_ID,
} from '../js/propFootprint.js';
import { holeForTile, platformSpec } from '../js/zoneShapes.js';
import { hoverBoardPosition, shouldHighlightPlatform } from '../js/hoverPlacement.js';
import { walkRibbonHeight } from '../js/world.js';
import { TILES } from '../js/config.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

console.log('1) propFootprint (меши)');
{
  const barrel = { id: TILE_ID.BARREL, jumpable: true, topM: 1.05, standM: 1.05 };
  check('бочка сверху — круг 0.34 по id', platformSpecForTile(barrel).kind === 'circle'
    && platformSpecForTile(barrel).r === 0.34);
  check('holeForTile бочка по plain object', holeForTile(barrel, 2, 3).r === 0.38);

  const crate = { id: TILE_ID.CRATE, solid: true, jumpable: true };
  check('ящик внизу ~1м', footHoleSpec(crate).halfW === 0.49);
  check('ящик сверху 0.43', platformSpecForTile(crate).halfW === 0.43);
}

console.log('2) hover — непрерывный на полу');
{
  const r = hoverBoardPosition({
    hover: { x: 4, y: 5, fx: 4.32, fy: 5.18 },
    tile: { id: 0, solid: false, topM: 0.05 },
    jumpKeys: [], climbKeys: [],
  });
  check('земля — fx/fy сохраняются', Math.abs(r.hx - 4.32) < 1e-6 && Math.abs(r.hy - 5.18) < 1e-6);
  check('земля — офсет героя', r.applyActorOffset === true);

  const bush = hoverBoardPosition({
    hover: { x: 2, y: 2, fx: 2.4, fy: 2.4 },
    tile: { id: TILE_ID.BUSH, solid: false, topM: 1 },
    jumpKeys: [], climbKeys: [],
  });
  check('куст — снап в центр', bush.hx === 2 && bush.hy === 2);

  const jump = hoverBoardPosition({
    hover: { x: 7, y: 8, fx: 7.2, fy: 8.1 },
    tile: { id: TILE_ID.BARREL, jumpable: true },
    jumpKeys: ['7,8'],
    climbKeys: [],
  });
  check('прыжок — центр клетки', jump.hx === 7 && jump.hy === 8);
}

console.log('3) подсветка площадок прыжка');
{
  const key = '5,6';
  const plainBarrel = { id: TILE_ID.BARREL, solid: true, topM: 1.05 };
  check('по moveJumpKeys без jumpable в meta', shouldHighlightPlatform(key, plainBarrel, [key], []));
  check('без keys и без jumpable — нет', !shouldHighlightPlatform(key, plainBarrel, [], []));
  check('climb key', shouldHighlightPlatform('1,1', {}, [], ['1,1']));
}

console.log('4) walkRibbonHeight');
{
  const bushCell = { destroyed: false, tile: TILES.BUSH };
  const crateCell = { destroyed: false, tile: TILES.CRATE };
  check('куст — пол', walkRibbonHeight(bushCell) === 0.05);
  check('ящик для ленты — пол', walkRibbonHeight(crateCell) === 0.05);
}

if (failed) {
  console.error(`\nПАЛО ${failed}`);
  process.exit(1);
}
console.log('\nТЕСТЫ ZONE-VISUAL-CONTRACT ПРОЙДЕНЫ ✔');