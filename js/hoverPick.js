// =============================================================
// Честный hover: подписи и выбор клетки (враги, крыши, стены).
// Чистый модуль — тестируется без THREE.
// =============================================================

import { boardCellAt } from './boardGeom.js';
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

/**
 * HOVER-005: слаб СПЛОШНОГО тайла (стена, невысокая стена — разрушаемая
 * тоже) останавливает луч указателя любой гранью. Прозрачны только юбки
 * рельефа несплошных клеток (round-trip кликов по углам карты).
 */
export function slabStopsPointer(tile) {
  return !!tile?.solid;
}

/** Фасад сплошного тайла (вертикальная грань). Разрушаемость не важна:
 *  невысокая стена так же непрозрачна, как камень (HOVER-005). */
function isWallFace(tile, ny, horiz) {
  return !!tile?.solid && ny > -0.05 && ny < 0.55 && horiz >= 0.35;
}

/** Поверхность плиты/стены годится для прицела (верх или фасад стены). */
export function acceptsSlabHoverFace(ny, horiz, tile) {
  if (!tile) return false;
  const topFace = ny >= 0.35;
  return topFace || isWallFace(tile, ny, horiz);
}

export function slabPickMeta(tile, ny, horiz) {
  const topFace = ny >= 0.35;
  const wallFace = isWallFace(tile, ny, horiz);
  let kind = 'slab';
  if (wallFace && !(tile.jumpable && topFace)) kind = 'wall';
  const pickDirect = !!(tile && (
    (tile.jumpable && topFace)
    || wallFace
    || (tile.solid && !tile.destructible && topFace && tile.topM > 0.5)
  ));
  return { kind, pickDirect };
}

/**
 * Меш пропа/объекта непрозрачен для указателя (HOVER-005): боковая грань
 * ящика/бочки/невысокой стены останавливает луч. Раньше чисто боковые грани
 * (ny < 0.1, horiz ≥ 0.88) отбрасывались — луч уходил к врагу/полу ЗА ним.
 * Отбрасываются только грани, смотрящие вниз (днище — снизу не видно).
 */
export function acceptsPropHoverFace(ny, horiz) {
  return ny > -0.5 || horiz > 0.5;
}

/**
 * Что значит попадание в меш объекта клетки: статичная сплошная постройка
 * (невысокая стена — не подвижная и не площадка прыжка) фасадом = «стена»
 * (клик — к подножию, как у камня); верх и любые грани пропов — «проп».
 */
export function propHitMeta(tile, ny, horiz) {
  const structure = !!tile?.solid && !tile.movable && !tile.jumpable;
  if (structure && isWallFace(tile, ny, horiz)) return { kind: 'wall', pickDirect: true };
  return { kind: 'prop', pickDirect: true };
}

/**
 * Клетки вертикальной грани (фасад стены/объекта). Точка попадания луча
 * лежит РОВНО на границе клеток — Math.round по ней флуктуировал с
 * точностью BVH (±1e-4), что давало мерцание белый/серый вдоль одной
 * стены. Разрешаем ОБЕ стороны детерминированно:
 * - front — клетка, куда смотрит грань (основание стены: герой встаёт
 *   здесь, валидность = зона хода этой клетки);
 * - back — клетка тела грани (стена/объект: цель прыжка/лазания).
 * Горизонтальные грани: front = back = клетка точки (как раньше).
 */
export function faceCells({ px, pz, ny, nx = 0, nz = 0, toCell }) {
  const c = toCell(px, pz);
  if (ny >= 0.55) return { front: c, back: c, point: c, horizontal: true };
  const hl = Math.hypot(nx, nz);
  if (hl < 1e-4) return { front: c, back: c, point: c, horizontal: false };
  const hx = nx / hl, hz = nz / hl;
  return {
    front: toCell(px + hx * 0.15, pz + hz * 0.15),
    back: toCell(px - hx * 0.02, pz - hz * 0.02),
    point: c,
    horizontal: false,
  };
}

/**
 * Основание стены: фасад (дробная точка fx,fy в клеточных координатах,
 * горизонтальная нормаль nx,nz) → клетка ПЕРЕД стеной и точка у подножия,
 * клампнутая внутрь клетки (не на границе). Клик в фасад = «идти к стене»:
 * микро-сетка сажает героя вплотную к подножию.
 */
export function wallFoot({ fx, fy, nx = 0, nz = 0, cellAt }) {
  const hl = Math.hypot(nx, nz);
  if (!Number.isFinite(hl) || hl < 1e-4 || !Number.isFinite(fx) || !Number.isFinite(fy)) return null;
  const hx = nx / hl, hz = nz / hl;
  const px = fx + hx * 0.18, py = fy + hz * 0.18;
  const c = cellAt(px, py);
  if (!c) return null;
  return {
    x: c.x, y: c.y,
    fx: Math.max(c.x - 0.45, Math.min(c.x + 0.45, px)),
    fy: Math.max(c.y - 0.45, Math.min(c.y + 0.45, py)),
  };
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
  const directActor = !!(hover.pickDirect && hover.kind === 'actor');
  if (directActor && named.length) {
    return named.join(' · ');
  }
  const cell = world.get(hover.x, hover.y);
  if (cell && typeof cellLabel === 'function') {
    const tilePart = cellLabel(cell);
    if (tilePart) parts.push(tilePart);
  }
  return parts.join(' · ');
}

/** @typedef {{ x: number, y: number, fx: number, fy: number, kind: string, pickDirect?: boolean }} HoverPick */