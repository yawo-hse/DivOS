// =============================================================
// Позиция hover-круга: непрерывная по полю; снап в центр — только площадки прыжка/лазания.
// Чистый модуль для тестов (без THREE).
// =============================================================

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
  // Hover непрерывный ВСЕГДА (как на земле): с посадки в точку клика (прыжок
  // и лазание) снап в центр клетки врал бы о месте приземления. Высота
  // кольца по-прежнему от поверхности (onPlatform → hoverRingHeightM).
  const hx = Number.isFinite(hover.fx) ? hover.fx : hover.x;
  const hy = Number.isFinite(hover.fy) ? hover.fy : hover.y;
  return { hx, hy, onPlatform, snapCenter: false, applyActorOffset: !onPlatform };
}

/** Рисовать подсветку площадки на клетке (прыжок/лазание). */
export function shouldHighlightPlatform(key, tile, jumpKeys = [], climbKeys = []) {
  if (climbKeys.includes(key)) return true;
  if (jumpKeys.includes(key)) return true;
  return !!tile?.jumpable;
}