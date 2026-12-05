// =============================================================
// Честный hover: подписи и выбор клетки (враги, крыши, стены).
// Чистый модуль — тестируется без THREE.
// =============================================================

import { boardCellAt } from './world.js';
import { CELL_M } from './scale.js';

/** Дробные координаты поля из точки мира (XZ), как view3d.pickPoint. */
export function boardPointFromWorld(x, z, w, h) {
  return {
    fx: x / CELL_M + (w - 1) / 2,
    fy: z / CELL_M + (h - 1) / 2,
  };
}

export function cellFromBoardPoint(fx, fy) {
  return boardCellAt(fx, fy);
}

export function entityPickKinds() {
  return ['actor', 'prop', 'wall', 'slab'];
}

/** Поверхность плиты/стены годится для прицела (верх или фасад стены). */
export function acceptsSlabHoverFace(ny, horiz, tile) {
  if (!tile) return false;
  const topFace = ny >= 0.35;
  const wallFace = !!tile.solid && !tile.destructible
    && ny > -0.05 && ny < 0.55 && horiz >= 0.35;
  return topFace || wallFace;
}

export function slabPickMeta(tile, ny, horiz) {
  const topFace = ny >= 0.35;
  const wallFace = !!tile?.solid && !tile?.destructible
    && ny > -0.05 && ny < 0.55 && horiz >= 0.35;
  let kind = 'slab';
  if (wallFace && !(tile.jumpable && topFace)) kind = 'wall';
  const pickDirect = !!(tile && (
    (tile.jumpable && topFace)
    || (tile.solid && !tile.destructible && wallFace)
    || (tile.solid && !tile.destructible && topFace && tile.topM > 0.5)
  ));
  return { kind, pickDirect };
}

/** Бочка/ящик: не отбрасывать боковые попадания при виде из-за спины (крутые ракурсы). */
export function acceptsPropHoverFace(ny, horiz) {
  return ny >= 0.1 || horiz < 0.88;
}

/**
 * Кольцо hover на прыжок/лазанье при наведении на меш, даже если снап в центре
 * не проходит zone.contains.
 */
export function jumpHoverFromDirectPick({
  pickDirect, x, y, jumpKeys = [], climbKeys = [], occupied, ownCell,
}) {
  if (!pickDirect) return null;
  const key = `${x},${y}`;
  if (!jumpKeys.includes(key) && !climbKeys.includes(key)) return null;
  return ownCell || !occupied;
}

/**
 * Текст подписи над hover: враги/союзники на клетке, затем тайл/поле.
 */
export function hoverLabelText({ world, hover, cellLabel }) {
  if (!hover || !world?.get) return '';
  const parts = [];
  const actors = (world.allActors?.() || []).filter((a) => !a.isDead && a.x === hover.x && a.y === hover.y);
  const named = actors.map((a) => {
    if (a.isPlayer) return a.name || 'Герой';
    return a.name || a.template || 'Враг';
  });
  const cell = world.get(hover.x, hover.y);
  if (named.length) {
    parts.push(...named);
    if (cell && typeof cellLabel === 'function' && cell.tile?.jumpable) {
      const tilePart = cellLabel(cell);
      if (tilePart) parts.push(tilePart);
    }
  } else if (cell && typeof cellLabel === 'function') {
    const tilePart = cellLabel(cell);
    if (tilePart) parts.push(tilePart);
  }
  return parts.join(' · ');
}

/** @typedef {{ x: number, y: number, fx: number, fy: number, kind: string, pickDirect?: boolean }} HoverPick */