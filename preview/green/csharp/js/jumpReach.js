// @ts-check
// Бюджет импульса прыжка (паритет с csharp/DivOS.Core/JumpReach.cs).
export const JUMP_MAX_IMPULSE_M = 3.05;
export const JUMP_HORIZ_COST = 1;
export const JUMP_UP_COST = 1.45;
export const JUMP_DOWN_CREDIT = 0.55;
export const JUMP_INVALIDATE_RADIUS = 3;

/** @typedef {{ x: number, y: number, z?: number }} JumpPoint */
/** @typedef {{ x: number, y: number }} GridCell */
/** @typedef {{ lineTiles: (x0: number, y0: number, x1: number, y1: number) => Iterable<GridCell>, isSolid: (x: number, y: number) => boolean, actorAt: (x: number, y: number) => any }} JumpWorld */
/** @typedef {{ x: number, y: number }} JumpActor */

/** @returns {number} */
export function jumpSearchRadiusCells() {
  return Math.ceil(JUMP_MAX_IMPULSE_M) + 2;
}

/**
 * @param {number} horizM
 * @param {number} fromZ
 * @param {number} toZ
 * @returns {number}
 */
export function jumpImpulseCost(horizM, fromZ, toZ) {
  const dz = toZ - fromZ;
  const up = Math.max(0, dz);
  const down = Math.max(0, -dz);
  return horizM * JUMP_HORIZ_COST + up * JUMP_UP_COST - down * JUMP_DOWN_CREDIT;
}

/**
 * @param {number} fromFx
 * @param {number} fromFy
 * @param {number} toCellX
 * @param {number} toCellY
 * @returns {number}
 */
export function jumpHorizMeters(fromFx, fromFy, toCellX, toCellY) {
  const tx = toCellX + 0.5;
  const ty = toCellY + 0.5;
  return Math.hypot(tx - fromFx, ty - fromFy);
}

/**
 * @param {number} fromFx
 * @param {number} fromFy
 * @param {number} fromZ
 * @param {number} toX
 * @param {number} toY
 * @param {number} toZ
 * @returns {boolean}
 */
export function jumpImpulseAllows(fromFx, fromFy, fromZ, toX, toY, toZ) {
  if (toX === Math.floor(fromFx) && toY === Math.floor(fromFy)) return false;
  const h = jumpHorizMeters(fromFx, fromFy, toX, toY);
  if (h < 0.35) return false;
  return jumpImpulseCost(h, fromZ, toZ) <= JUMP_MAX_IMPULSE_M + 1e-6;
}

/**
 * @param {number} horizM
 * @param {number} fromZ
 * @param {number} toZ
 * @returns {number}
 */
export function jumpArcPeakM(horizM, fromZ, toZ) {
  const rise = Math.max(0, toZ - fromZ);
  return Math.max(0.45, 0.28 * horizM + rise * 0.42 + 0.55);
}

/** @param {number} horizM @returns {number} */
export function jumpDurationMs(horizM) {
  return Math.min(720, Math.max(400, 340 + horizM * 150));
}

/**
 * @param {number} fx0
 * @param {number} fy0
 * @param {number} z0
 * @param {number} fx1
 * @param {number} fy1
 * @param {number} z1
 * @param {number} [steps]
 * @returns {{ x: number, y: number, z: number }[]}
 */
export function buildJumpArcPath(fx0, fy0, z0, fx1, fy1, z1, steps = 16) {
  const horiz = Math.hypot(fx1 - fx0, fy1 - fy0);
  const peak = jumpArcPeakM(horiz, z0, z1);
  /** @type {{ x: number, y: number, z: number }[]} */
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const te = t * t * (3 - 2 * t);
    const px = fx0 + (fx1 - fx0) * te;
    const py = fy0 + (fy1 - fy0) * te;
    const pz = z0 + (z1 - z0) * t + peak * 4 * t * (1 - t);
    out.push({ x: px, y: py, z: pz });
  }
  return out;
}

/** @param {JumpPoint[] | null | undefined} path @returns {boolean} */
export function pathLooksLikeJump(path) {
  if (!path || path.length < 3) return false;
  const z0 = path[0].z ?? 0;
  const zn = path[path.length - 1].z ?? 0;
  let peak = z0;
  for (const p of path) peak = Math.max(peak, p.z ?? 0);
  return peak > Math.max(z0, zn) + 0.18;
}

/**
 * @param {JumpWorld} world
 * @param {JumpActor} actor
 * @param {number} toX
 * @param {number} toY
 * @returns {boolean}
 */
export function jumpSegmentClear(world, actor, toX, toY) {
  const x0 = actor.x;
  const y0 = actor.y;
  if (x0 === toX && y0 === toY) return true;
  for (const c of world.lineTiles(x0, y0, toX, toY)) {
    const cx = c.x;
    const cy = c.y;
    if (cx === x0 && cy === y0) continue;
    if (cx === toX && cy === toY) continue;
    if (world.isSolid(cx, cy)) return false;
    const occ = world.actorAt(cx, cy);
    if (occ && occ !== actor) return false;
  }
  return true;
}
