// =============================================================
// Силуэты у основания и на «крыше» — совпадают с мешами в view3d.js
// (_makeCrate: 0.86 м, _makeBarrel: r 0.34/0.38).
// =============================================================
import { TILES } from './config.js';

export { platformSurfaceM } from './boardGeom.js?v=dev-green-129';

// Фаза B (C2): id-таблица fallback-веток — ЛЕНИВАЯ (строится при первом
// вызове fallback'а). Мета-first-путь (footShape/platformShape карточки)
// config.js не читает вовсе.
let TILE_ID = null;
function tileIdCache() {
  if (!TILE_ID) {
    TILE_ID = {
      STONE: TILES.STONE.id,
      CRATE: TILES.CRATE.id,
      BARREL: TILES.BARREL.id,
      CRYSTAL: TILES.CRYSTAL.id,
      BUSH: TILES.BUSH.id,
    };
  }
  return TILE_ID;
}

export function tileId(tile) {
  return tile?.id;
}

/** Дырка в контуре хода (пол / основание). Карточка сущности
 * (docs/entity-cards.md): силуэт — ДАННЫЕ на тайле (мета ядра / config.js);
 * if-таблица ниже — fallback для тайлов без карточки. */
export function footHoleSpec(tile) {
  if (tile?.footShape === 'circle') return { kind: 'circle', r: tile.footR };
  if (tile?.footShape === 'roundRect') return { kind: 'roundRect', halfW: tile.footHalfW, halfH: tile.footHalfH, cornerR: tile.footCornerR };
  const id = tileId(tile);
  if (id === tileIdCache().BARREL) return { kind: 'circle', r: 0.38 };
  // Основание меша 0.86 м (не вся клетка): как у бочки r=0.38 оставляет полосу для hover.
  if (id === tileIdCache().CRATE) return { kind: 'roundRect', halfW: 0.43, halfH: 0.43, cornerR: 0.04 };
  if (id === tileIdCache().CRYSTAL) return { kind: 'roundRect', halfW: 0.34, halfH: 0.34, cornerR: 0.08 };
  if (id === tileIdCache().STONE) return { kind: 'roundRect', halfW: 0.48, halfH: 0.48, cornerR: 0.03 };
  return null;
}

/** Площадка прыжка / лазания наверху (карточка + fallback). */
export function platformSpecForTile(tile) {
  if (tile?.platformShape === 'circle') return { kind: 'circle', r: tile.platformR };
  if (tile?.platformShape === 'roundRect') return { kind: 'roundRect', halfW: tile.platformHalfW, halfH: tile.platformHalfH, cornerR: tile.platformCornerR };
  const id = tileId(tile);
  if (id === tileIdCache().BARREL) return { kind: 'circle', r: 0.34 };
  if (id === tileIdCache().CRATE) return { kind: 'roundRect', halfW: 0.43, halfH: 0.43, cornerR: 0.05 };
  if (id === tileIdCache().CRYSTAL) return { kind: 'roundRect', halfW: 0.32, halfH: 0.32, cornerR: 0.08 };
  if (id === tileIdCache().STONE) return { kind: 'roundRect', halfW: 0.44, halfH: 0.44, cornerR: 0.02 };
  return { kind: 'roundRect', halfW: 0.41, halfH: 0.41, cornerR: 0.05 };
}