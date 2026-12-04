// =============================================================
// DivOS — силуэты препятствий и площадок прыжка/лазания (метры на поле).
// Общий источник для дырок контура (zoneOutline) и 3D-подсветки (view3d).
// Чистый модуль без THREE/DOM — тестируется из Node.
// =============================================================
import { TILES } from './config.js';

/** Радиус круглой дырки по умолчанию (C# Navigation.HoleR). */
export const DEFAULT_BLOCK_HOLE_R = 0.62;

function sdRoundBox(px, py, hx, hy, r) {
  const qx = Math.abs(px) - hx + r;
  const qy = Math.abs(py) - hy + r;
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
}

function sdBox(px, py, hx, hy) {
  const qx = Math.abs(px) - hx;
  const qy = Math.abs(py) - hy;
  return Math.max(qx, qy);
}

/** Положительное значение — точка внутри «дырки» (вырезается из зоны). */
export function holeField(h, px, py) {
  if (!h) return 0;
  const kind = h.kind || 'circle';
  const lx = px - h.x;
  const ly = py - h.y;
  if (kind === 'roundRect') {
    return -(sdRoundBox(lx, ly, h.halfW, h.halfH, h.cornerR ?? 0));
  }
  if (kind === 'square') {
    return -(sdBox(lx, ly, h.halfW, h.halfH));
  }
  const r = h.r ?? DEFAULT_BLOCK_HOLE_R;
  return r - Math.hypot(lx, ly);
}

export function holeInside(h, px, py) {
  return holeField(h, px, py) > 0;
}

/**
 * Дырка в контуре хода под клетку/врага (центр клетки = целое bx, by на поле).
 * @param {object|null} tile — config TILES.*
 * @param {{enemy?: boolean, leak?: boolean}} flags
 */
export function holeForTile(tile, bx, by, flags = {}) {
  const cx = bx;
  const cy = by;
  if (flags.enemy) {
    return { x: cx, y: cy, kind: 'circle', r: 0.35 };
  }
  if (flags.leak) {
    return { x: cx, y: cy, kind: 'circle', r: DEFAULT_BLOCK_HOLE_R };
  }
  if (!tile) return { x: cx, y: cy, kind: 'circle', r: DEFAULT_BLOCK_HOLE_R };
  if (tile === TILES.BARREL) {
    return { x: cx, y: cy, kind: 'circle', r: 0.38 };
  }
  if (tile === TILES.CRATE) {
    return { x: cx, y: cy, kind: 'roundRect', halfW: 0.43, halfH: 0.43, cornerR: 0.06 };
  }
  if (tile === TILES.CRYSTAL) {
    return { x: cx, y: cy, kind: 'roundRect', halfW: 0.34, halfH: 0.34, cornerR: 0.08 };
  }
  if (tile === TILES.STONE) {
    return { x: cx, y: cy, kind: 'roundRect', halfW: 0.48, halfH: 0.48, cornerR: 0.03 };
  }
  return { x: cx, y: cy, kind: 'circle', r: DEFAULT_BLOCK_HOLE_R };
}

/** Форма площадки наверху jump/climb (board-координаты, центр клетки bx,by). */
export function platformSpec(tile) {
  if (!tile) return { kind: 'circle', r: 0.36 };
  if (tile === TILES.BARREL) return { kind: 'circle', r: 0.36 };
  if (tile === TILES.CRATE) return { kind: 'roundRect', halfW: 0.41, halfH: 0.41, cornerR: 0.05 };
  if (tile === TILES.CRYSTAL) return { kind: 'roundRect', halfW: 0.32, halfH: 0.32, cornerR: 0.08 };
  if (tile === TILES.STONE) return { kind: 'roundRect', halfW: 0.44, halfH: 0.44, cornerR: 0.02 };
  return { kind: 'roundRect', halfW: 0.41, halfH: 0.41, cornerR: 0.05 };
}

/** Замкнутая полилиния контура площадки в координатах поля. */
export function platformLoop(cx, cy, spec, seg = 28) {
  const kind = spec.kind || 'circle';
  if (kind === 'circle') {
    const r = spec.r ?? 0.36;
    const pts = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return pts;
  }
  const hw = spec.halfW ?? 0.41;
  const hh = spec.halfH ?? 0.41;
  const cr = Math.min(spec.cornerR ?? 0.05, hw, hh);
  const pts = [];
  const push = (x, y) => pts.push([x, y]);
  const edgeSeg = Math.max(2, Math.floor(seg / 8));
  const arcSeg = Math.max(4, Math.floor(seg / 4));
  const arc = (ox, oy, a0, a1) => {
    for (let i = 0; i <= arcSeg; i++) {
      const a = a0 + (a1 - a0) * (i / arcSeg);
      push(ox + Math.cos(a) * cr, oy + Math.sin(a) * cr);
    }
  };
  for (let i = 0; i <= edgeSeg; i++) push(cx + hw, cy - hh + cr + ((2 * (hh - cr)) * i) / edgeSeg);
  arc(cx + hw - cr, cy + hh - cr, 0, Math.PI / 2);
  for (let i = 0; i <= edgeSeg; i++) push(cx + hw - cr - ((2 * (hw - cr)) * i) / edgeSeg, cy + hh);
  arc(cx - hw + cr, cy + hh - cr, Math.PI / 2, Math.PI);
  for (let i = 0; i <= edgeSeg; i++) push(cx - hw, cy + hh - cr - ((2 * (hh - cr)) * i) / edgeSeg);
  arc(cx - hw + cr, cy - hh + cr, Math.PI, Math.PI * 1.5);
  for (let i = 0; i <= edgeSeg; i++) push(cx - hw + cr + ((2 * (hw - cr)) * i) / edgeSeg, cy - hh);
  arc(cx + hw - cr, cy - hh + cr, Math.PI * 1.5, Math.PI * 2);
  return pts;
}

/** Площадка заливки: Shape-подобный контур для триангуляции (Vector2 list в board XY). */
export function platformFillContour(cx, cy, spec) {
  return platformLoop(cx, cy, spec, 32);
}