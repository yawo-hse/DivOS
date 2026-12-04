// =============================================================
// Силуэты у основания и на «крыше» — совпадают с мешами в view3d.js
// (_makeCrate: 0.86 м, _makeBarrel: r 0.34/0.38).
// =============================================================
import { TILES } from './config.js';
import { FLOOR_TOP_M, TILE_TOPS } from './scale.js';

export const TILE_ID = {
  STONE: TILES.STONE.id,
  CRATE: TILES.CRATE.id,
  BARREL: TILES.BARREL.id,
  CRYSTAL: TILES.CRYSTAL.id,
  BUSH: TILES.BUSH.id,
};

export function tileId(tile) {
  return tile?.id;
}

/** Дырка в контуре хода (пол / основание). */
export function footHoleSpec(tile) {
  const id = tileId(tile);
  if (id === TILE_ID.BARREL) return { kind: 'circle', r: 0.38 };
  if (id === TILE_ID.CRATE) return { kind: 'roundRect', halfW: 0.49, halfH: 0.49, cornerR: 0.04 };
  if (id === TILE_ID.CRYSTAL) return { kind: 'roundRect', halfW: 0.34, halfH: 0.34, cornerR: 0.08 };
  if (id === TILE_ID.STONE) return { kind: 'roundRect', halfW: 0.48, halfH: 0.48, cornerR: 0.03 };
  return null;
}

/**
 * Высота «крыши» предмета (м) для подсветки прыжка и ног на площадке.
 * Совпадает с верхом меша в view3d.js (_makeCrate / _makeBarrel / …).
 */
export function platformSurfaceM(tile) {
  if (!tile) return FLOOR_TOP_M;
  const id = tileId(tile);
  if (id === TILE_ID.CRATE) {
    return FLOOR_TOP_M + (tile.topM ?? TILE_TOPS.CRATE) * 0.9;
  }
  if (id === TILE_ID.BARREL) {
    return FLOOR_TOP_M + (tile.topM ?? TILE_TOPS.BARREL);
  }
  if (id === TILE_ID.CRYSTAL) {
    return tile.standM ?? tile.topM ?? TILE_TOPS.CRYSTAL;
  }
  if (id === TILE_ID.STONE) {
    return tile.standM ?? tile.topM ?? TILE_TOPS.STONE;
  }
  if (tile.standM != null) return tile.standM;
  if (tile.topM != null) return tile.topM;
  return FLOOR_TOP_M;
}

/** Площадка прыжка / лазания наверху. */
export function platformSpecForTile(tile) {
  const id = tileId(tile);
  if (id === TILE_ID.BARREL) return { kind: 'circle', r: 0.34 };
  if (id === TILE_ID.CRATE) return { kind: 'roundRect', halfW: 0.43, halfH: 0.43, cornerR: 0.05 };
  if (id === TILE_ID.CRYSTAL) return { kind: 'roundRect', halfW: 0.32, halfH: 0.32, cornerR: 0.08 };
  if (id === TILE_ID.STONE) return { kind: 'roundRect', halfW: 0.44, halfH: 0.44, cornerR: 0.02 };
  return { kind: 'roundRect', halfW: 0.41, halfH: 0.41, cornerR: 0.05 };
}