// =============================================================
// Этап 2, PR 2: машина состояний пропов на карточке — JS-носители.
// Культя разрезанного пропа: config-карточка cutTopM/cutHp (headless-
// зеркало меты ядра), силуэт статики обломков по CutTopM
// (debris.propStaticHalf), высота меша/квада (world.meshTop).
// =============================================================
import { TILES } from '../js/config.js';
import { propStaticHalf } from '../js/debris.js';
import { meshTop } from '../js/boardGeom.js';
import { TILE_TOPS } from '../js/scale.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

console.log('Т1) карточка несёт данные разреза');
{
  check('crate cutTopM 0.4', TILES.CRATE.cutTopM === 0.4);
  check('crate cutHp 15', TILES.CRATE.cutHp === 15);
  check('lowWall cutTopM 0.65', TILES.LOW_WALL.cutTopM === 0.65);
  check('lowWallTall cutTopM 0.9', TILES.LOW_WALL_TALL.cutTopM === 0.9);
  check('barrel не режется (explodes)', TILES.BARREL.cutTopM == null && TILES.BARREL.explodes === true);
  check('stone не режется', TILES.STONE.cutTopM == null);
}

console.log('Т2) силуэт статики: культя по CutTopM');
{
  const whole = propStaticHalf({ tile: TILES.CRATE });
  check('целый ящик 0.43/0.4/0.43', whole.x === 0.43 && whole.y === 0.4 && whole.z === 0.43);
  const cut = propStaticHalf({ tile: TILES.CRATE, cut: true });
  // CutTopM 0.4 / topM 0.8 → полувысота статики 0.2.
  check('культя 0.43/0.2/0.43', Math.abs(cut.y - 0.2) < 1e-9 && cut.x === 0.43 && cut.z === 0.43);
  const wall = propStaticHalf({ tile: TILES.LOW_WALL, cut: true });
  check('культя низкой стены без карточки статики — null', wall === null);
}

console.log('Т3) высота меша/квада: культя');
{
  const whole = meshTop({ tile: TILES.CRATE });
  const cut = meshTop({ tile: TILES.CRATE, cut: true });
  check('целый ящик meshTop 0.8', Math.abs(whole - TILE_TOPS.CRATE) < 1e-9);
  check('культя meshTop 0.4', Math.abs(cut - 0.4) < 1e-9);
  const wallCut = meshTop({ tile: TILES.LOW_WALL, cut: true });
  check('культя низкой стены 0.65', Math.abs(wallCut - 0.65) < 1e-9);
  const destroyed = meshTop({ tile: TILES.CRATE, destroyed: true, cut: true });
  check('разрушенная — FLOOR_TOP', Math.abs(destroyed - 0.05) < 1e-9);
}

console.log(failed === 0 ? '\nМАШИНА СОСТОЯНИЙ ПРОПОВ (JS-носители) ПРОЙДЕНА ✔' : `\n✖ провалов: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
