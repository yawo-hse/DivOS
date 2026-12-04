// =============================================================
// Позиция hover-круга: непрерывная по полю, исключения — куст и площадки.
// Чистый модуль для тестов (без THREE).
// =============================================================
import { TILE_ID } from './propFootprint.js';

/**
 * @param {object} p
 * @param {{x,y,fx?,fy?}} p.hover
 * @param {object|null} p.tile
 * @param {string[]} [p.jumpKeys]
 * @param {string[]} [p.climbKeys]
 */
export function hoverBoardPosition({ hover, tile, jumpKeys = [], climbKeys = [] }) {
  const jumpKey = `${hover.x},${hover.y}`;
  const inJump = jumpKeys.includes(jumpKey);
  const inClimb = climbKeys.includes(jumpKey);
  const onPlatform = inJump || inClimb || !!tile?.jumpable;
  const snapCenter = onPlatform || tile?.id === TILE_ID.BUSH;
  let hx = Number.isFinite(hover.fx) ? hover.fx : hover.x;
  let hy = Number.isFinite(hover.fy) ? hover.fy : hover.y;
  if (snapCenter) {
    hx = hover.x;
    hy = hover.y;
  }
  return { hx, hy, onPlatform, snapCenter, applyActorOffset: !onPlatform && !snapCenter };
}

/** Рисовать подсветку площадки на клетке (прыжок/лазание). */
export function shouldHighlightPlatform(key, tile, jumpKeys = [], climbKeys = []) {
  if (climbKeys.includes(key)) return true;
  if (jumpKeys.includes(key)) return true;
  return !!tile?.jumpable;
}