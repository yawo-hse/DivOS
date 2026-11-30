// =============================================================
// Мебель поля: ящики, бочки — логика клетки остаётся в World,
// здесь — идентичность объекта и визуальное движение.
// =============================================================
import { TILES } from './config.js';
import { MOVE_MS_PER_CELL } from './scale.js';

/** Типы, которые могут «отлетать» при телекинезе (отдельные 3D-меши с oid). */
export const MOVABLE_PROP_IDS = new Set([TILES.CRATE.id, TILES.BARREL.id]);

/** Клетки с отдельной 3D-декорацией (основание — ровный пол). */
export const SCENE_OBJECT_IDS = new Set([
  TILES.BUSH.id, TILES.CRATE.id, TILES.BARREL.id,
  TILES.CRYSTAL.id, TILES.WATER.id, TILES.OIL.id,
]);

export function isMovableProp(cell) {
  if (!cell || cell.destroyed) return false;
  return MOVABLE_PROP_IDS.has(cell.id);
}

export function isSceneObject(cell) {
  if (!cell || cell.destroyed) return false;
  return SCENE_OBJECT_IDS.has(cell.id);
}

export function ensurePropId(world, cell) {
  if (!isMovableProp(cell)) return null;
  if (cell.oid == null) {
    world._nextPropId = (world._nextPropId || 1);
    cell.oid = world._nextPropId++;
  }
  return cell.oid;
}

export function transferPropId(fromCell, toCell) {
  if (fromCell?.oid == null) return;
  toCell.oid = fromCell.oid;
  fromCell.oid = undefined;
}

/** Плавный сдвиг по клеткам (как playMove у актёра). */
export class PropSlide {
  constructor(msPerCell = MOVE_MS_PER_CELL) {
    this._msPerCell = msPerCell;
    this._path = null;
    this._start = 0;
    this._ms = msPerCell;
  }

  play(path) {
    if (!path || path.length < 2) {
      this._path = null;
      return;
    }
    this._path = path.map((p) => ({ x: p.x, y: p.y }));
    this._start = Date.now();
    this._ms = Math.max(this._msPerCell, (this._path.length - 1) * this._msPerCell);
  }

  isAnimating() {
    if (!this._path || this._path.length < 2) return false;
    const u = (Date.now() - this._start) / this._ms;
    return u < 1;
  }

  progress() {
    if (!this._path || this._path.length < 2) return 1;
    return Math.min(1, (Date.now() - this._start) / this._ms);
  }

  /** Дробные координаты + лёгкий подскок при перелёте. */
  renderPos(logicalX, logicalY) {
    const path = this._path;
    if (!path || path.length < 2) {
      return { x: logicalX, y: logicalY, hop: 0, spin: 0 };
    }
    const u = Math.min(1, (Date.now() - this._start) / this._ms);
    if (u >= 1) {
      this._path = null;
      return { x: logicalX, y: logicalY, hop: 0, spin: 0 };
    }
    const n = path.length - 1;
    const t = u * n;
    const i = Math.min(n - 1, Math.floor(t));
    let f = t - i;
    f = f * f * (3 - 2 * f);
    const a = path[i];
    const b = path[i + 1];
    const hop = Math.sin(u * Math.PI) * 0.14;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const spin = (dx !== 0 || dy !== 0) ? u * Math.PI * 1.1 : 0;
    return {
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      hop,
      spin,
      rollAxis: { dx, dy },
    };
  }
}