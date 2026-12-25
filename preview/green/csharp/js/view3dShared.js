// =============================================================
// DivOS — общие хелперы BoardView (view3d.js и его mixin-модули).
// =============================================================
import * as THREE from './vendor/three.module.js';
import { CELL_M, FLOOR_TOP_M } from './scale.js';
import { meshTop } from './boardGeom.js?v=dev-green-151';
import { renderedSurfaceY, getSmoothGrid } from './terrainSmooth.js?v=dev-green-151';

export const TILE = CELL_M;

export function tileHeight(t) {
  return meshTop(t);
}

/**
 * Y стоп (м): логический z или верх пола/настила, чтобы ноги не уходили в слой.
 * На рельефной карте пол сглажен визуально (билинейные углы) — grounded-актёр
 * на полу встаёт на сглаженную поверхность (логический Z ядра не трогаем);
 * на объектах/в прыжке логический Z точен.
 */
export function actorFootY(world, actor, pos, grounded = true) {
  const z = pos.z || 0;
  const t = world?.get(actor.x, actor.y);
  const footGrid = getSmoothGrid(world); // core-aware (как рендер — урок 📋-снапшота)
  if (grounded && footGrid && t && !t.destroyed && !(t.tile?.solid)) {
    const sy = renderedSurfaceY(footGrid, pos.x, pos.y); // как рендерится пол
    if (sy != null) {
      // Этап B (Z-путь): герой на крыше пропа, чей якорь — половая клетка
      // (тело накрывает соседнюю клетку): логический Z (крыша из GroundZ)
      // честнее сглаженного пола, иначе ноги тонут в полу на 0.85 м.
      if (z > sy + 0.3) return z;
      return sy;
    }
  }
  if (z > 0) return z;
  if (!t || t.destroyed) return FLOOR_TOP_M;
  if (t.cut && t.tile?.cutTopM != null) return t.tile.cutTopM; // культя (этап 2)
  if (t.tile?.solid && t.tile.standM != null) return t.tile.standM;
  return FLOOR_TOP_M;
}

export function hexColor(hex) {
  try { return new THREE.Color(hex); }
  catch { return new THREE.Color('#888888'); }
}
