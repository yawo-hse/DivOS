// =============================================================
// Честный hover: подписи и выбор клетки (враги, крыши объектов).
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

/**
 * Текст подписи над hover: враги/союзники на клетке, затем тайл/поле.
 * @param {object} p
 * @param {object|null} p.world
 * @param {{x,y}} p.hover
 * @param {(cell) => string} p.cellLabel — ui.cellLabel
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

/** @typedef {{ x: number, y: number, fx: number, fy: number, kind: string }} HoverPick */