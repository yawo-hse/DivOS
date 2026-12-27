// Контракт визуала зоны хода / прыжка / hover (регрессии m119–m121).
import {
  footHoleSpec, platformSpecForTile,
} from '../js/propFootprint.js';
import { FLOOR_TOP_M, TILE_TOPS } from '../js/scale.js';
import { holeForTile, platformSpec } from '../js/zoneShapes.js';
import { hoverBoardPosition, shouldHighlightPlatform } from '../js/hoverPlacement.js';
import {
  OVERLAY_LIFT, OVERLAY_ORDER, OVERLAY_POLYGON_OFFSET,
  HOVER_RING_ABOVE_GROUND_M, HOVER_RING_ABOVE_PLATFORM_M,
  boardCellAt, hoverRingHeightM, platformSurfaceM, walkRibbonHeight,
} from '../js/boardGeom.js';
import { CRATE_MESH_BEVEL_M } from '../js/scale.js';
import { TILES } from '../js/config.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

console.log('1) propFootprint (меши)');
{
  const barrel = { id: TILES.BARREL.id, jumpable: true, topM: 1.05, standM: 1.05 };
  check('бочка сверху — круг 0.34 по id', platformSpecForTile(barrel).kind === 'circle'
    && platformSpecForTile(barrel).r === 0.34);
  check('holeForTile бочка по plain object', holeForTile(barrel, 2, 3).r === 0.38);

  const crate = { id: TILES.CRATE.id, solid: true, jumpable: true };
  check('ящик внизу 0.43', footHoleSpec(crate).halfW === 0.43);
  check('ящик сверху 0.43', platformSpecForTile(crate).halfW === 0.43);
}

console.log('2) boardCellAt (центр клетки — целое, не угол)');
{
  check('fx=4.6 → клетка 5', boardCellAt(4.6, 7).x === 5);
  check('fx=4.4 → клетка 4', boardCellAt(4.4, 7).x === 4);
  check('fx=-0.4 → клетка 0', boardCellAt(-0.4, 0).x === 0);
}

console.log('3) hover — непрерывный на полу');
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
    tile: { id: TILES.BUSH.id, solid: false, topM: 1 },
    jumpKeys: [], climbKeys: [],
  });
  check('куст — без снапа в центр', Math.abs(bush.hx - 2.4) < 1e-6 && bush.hy === 2.4);

  const jump = hoverBoardPosition({
    hover: { x: 7, y: 8, fx: 7.2, fy: 8.1 },
    tile: { id: TILES.BARREL.id, jumpable: true },
    jumpKeys: ['7,8'],
    climbKeys: [],
  });
  check('прыжок — точка мыши (посадка в точку клика, снап в центр врал бы)', Math.abs(jump.hx - 7.2) < 1e-6 && Math.abs(jump.hy - 8.1) < 1e-6);
}

console.log('3) подсветка площадок прыжка');
{
  const key = '5,6';
  const plainBarrel = { id: TILES.BARREL.id, solid: true, topM: 1.05 };
  check('по moveJumpKeys без jumpable в meta', shouldHighlightPlatform(key, plainBarrel, [key], []));
  check('без keys и без jumpable — нет', !shouldHighlightPlatform(key, plainBarrel, [], []));
  check('climb key', shouldHighlightPlatform('1,1', {}, [], ['1,1']));
}

console.log('4) hoverRingHeightM');
{
  const crate = { id: TILES.CRATE.id, topM: TILE_TOPS.CRATE };
  const cell = { destroyed: false, tile: crate };
  const y = hoverRingHeightM(cell, crate, true);
  check('ящик — выше platformSurfaceM', y > platformSurfaceM(crate));
  check('ящик — учитывает bevel', y > FLOOR_TOP_M + TILE_TOPS.CRATE * 0.9 + 0.04);
}

console.log('5) platformSurfaceM (подсветка прыжка) — данные несут РЕЗУЛЬТАТ');
{
  // Фаза B (PR-B): носитель — generic-цепочка (platformM → standM → topM → пол);
  // спец-формулы вычислены при регистрации карточки и едут в tile.platformM.
  check('бочка — platformM карточки', Math.abs(platformSurfaceM(TILES.BARREL) - (FLOOR_TOP_M + TILE_TOPS.BARREL)) < 1e-6);
  check('ящик — platformM карточки (×0.9 + bevel)', Math.abs(platformSurfaceM(TILES.CRATE)
    - (FLOOR_TOP_M + TILE_TOPS.CRATE * 0.9 + CRATE_MESH_BEVEL_M)) < 1e-6);
  // Plain-тайл без карточки: generic (parity-фикстура гарантирует, что у
  // CRATE/BARREL platformM есть, у остальных — generic-поведение).
  const plain = { id: 999, topM: 1.2, standM: null };
  check('generic: topM без карточки', Math.abs(platformSurfaceM(plain) - 1.2) < 1e-9);
  check('generic: standM приоритетнее', Math.abs(platformSurfaceM({ id: 999, topM: 1.2, standM: 0.9 }) - 0.9) < 1e-9);
  check('generic: пусто → пол', Math.abs(platformSurfaceM({ id: 999, topM: 0, standM: null }) - FLOOR_TOP_M) < 1e-9);
}

console.log('5) externalZone не затирает зону');
{
  const { UI } = await import('../js/ui.js');
  const canvas = { clientWidth: 400, clientHeight: 300, style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }), getContext: () => ({ setTransform() {} }) };
  const u = new UI(canvas, {}, { getPlayer: () => ({ x: 1, y: 1 }) });
  u._externalZone = true;
  u.moveZone = { type: 'circle', cx: 1, cy: 1, r: 2 };
  u.moveJumpKeys = ['3,4'];
  u.highlightMove(u.cb.getPlayer());
  check('moveZone сохранён', u.moveZone?.type === 'circle');
  check('moveJumpKeys сохранены', u.moveJumpKeys.length === 1 && u.moveJumpKeys[0] === '3,4');
}

console.log('6) jump highlight meshes (как зона ходьбы)');
{
  const { UI } = await import('../js/ui.js');
  const canvas = { clientWidth: 400, clientHeight: 300, style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }), getContext: () => ({ setTransform() {} }) };
  const hero = { x: 5, y: 6 };
  const tileAt = (x, y) => ((x === 4 && y === 2) ? TILES.CRATE : TILES.FLOOR);
  const w = {
    w: 20, h: 14,
    get: (x, y) => {
      const tile = tileAt(x, y);
      return { x, y, id: tile.id, tile, destroyed: false, elevM: 0 };
    },
    canWalk: () => true,
  };
  const u = new UI(canvas, {}, { getPlayer: () => hero, canMove: () => true });
  u.setWorld(w);
  // PR5: UI зону/прыжки сам не считает — без DTO ядра подсветки нет.
  u.highlightMove(hero);
  check('highlightMove без DTO — пусто (нет теневой зоны)', u.moveJumpKeys.length === 0 && u.moveZone == null);
  // Прыжковые клетки — как их кладёт ядро (DTO moveJumpCells).
  u.moveJumpKeys = ['4,2', '4,3', '5,4'];
  u.view._syncMoveHighlight(null, [], u.moveJumpKeys, []);
  check('view3d строит меши прыжка', u.view._moveJumpHl.children.length >= 2);
  const crateKey = u.moveJumpKeys[0];
  u.view.world = { w: w.w, h: w.h, get: () => ({ id: TILES.CRATE.id, tile: null, destroyed: false, elevM: 0 }) };
  u.view._rebuildPlatformHighlights([crateKey], []);
  check('plain cell.id — подсветка без tile.jumpable', u.view._moveJumpHl.children.length >= 2);
}

console.log('7) walkRibbonHeight');
{
  const bushCell = { destroyed: false, tile: TILES.BUSH };
  const crateCell = { destroyed: false, tile: TILES.CRATE };
  check('куст — пол', walkRibbonHeight(bushCell) === 0.05);
  check('ящик для ленты — пол', walkRibbonHeight(crateCell) === 0.05);
}

console.log('8) политика слоёв оверлеев (OVERLAY_LIFT / OVERLAY_ORDER / OVERLAY_POLYGON_OFFSET)');
{
  check('OVERLAY_LIFT.fill = 0.03', Math.abs(OVERLAY_LIFT.fill - 0.03) < 1e-9);
  check('OVERLAY_LIFT.terrainOutline = fill + terrainOutlineDelta',
    Math.abs(OVERLAY_LIFT.terrainOutline - (OVERLAY_LIFT.fill + OVERLAY_LIFT.terrainOutlineDelta)) < 1e-9);
  check('HOVER_RING_ABOVE_PLATFORM_M ссылается на OVERLAY_LIFT.hoverRingPlatform',
    HOVER_RING_ABOVE_PLATFORM_M === OVERLAY_LIFT.hoverRingPlatform && OVERLAY_LIFT.hoverRingPlatform === 0.05);
  check('HOVER_RING_ABOVE_GROUND_M ссылается на OVERLAY_LIFT.hoverRingGround',
    HOVER_RING_ABOVE_GROUND_M === OVERLAY_LIFT.hoverRingGround && OVERLAY_LIFT.hoverRingGround === 0.1);
  check('OVERLAY_ORDER: fill < outline < flushQuad < hoverMarker < relocate < label',
    OVERLAY_ORDER.fill < OVERLAY_ORDER.outline && OVERLAY_ORDER.outline < OVERLAY_ORDER.flushQuad
    && OVERLAY_ORDER.flushQuad < OVERLAY_ORDER.hoverMarker && OVERLAY_ORDER.hoverMarker < OVERLAY_ORDER.relocate
    && OVERLAY_ORDER.relocate < OVERLAY_ORDER.label);
  check('OVERLAY_ORDER: fill=5 outline=6 flushQuad=7 hoverMarker=8 relocate=9 label=10',
    OVERLAY_ORDER.fill === 5 && OVERLAY_ORDER.outline === 6 && OVERLAY_ORDER.flushQuad === 7
    && OVERLAY_ORDER.hoverMarker === 8 && OVERLAY_ORDER.relocate === 9 && OVERLAY_ORDER.label === 10);
  check('OVERLAY_POLYGON_OFFSET: factor=-2 units=-4',
    OVERLAY_POLYGON_OFFSET.factor === -2 && OVERLAY_POLYGON_OFFSET.units === -4);
}

if (failed) {
  console.error(`\nПАЛО ${failed}`);
  process.exit(1);
}
console.log('\nТЕСТЫ ZONE-VISUAL-CONTRACT ПРОЙДЕНЫ ✔');