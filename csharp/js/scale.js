// =============================================================
// DivOS — масштаб мира: 1 клетка = 1 м, вертикаль = метры
// Логика боя (reach, range) остаётся в клетках; здесь только
// физические размеры для meshTop, footLift и 3D.
// =============================================================

/** Ширина/глубина одной клетки на 3D-сцене (м). */
export const CELL_M = 1;

/** Тонкая «плитка» земли / пола — верх сетки (м). */
export const FLOOR_TOP_M = 0.05;

/** Высота 3D-зоны поля гравитации (м): столб над поверхностью клетки. */
export const GRAVITY_ZONE_H = 3.2;

/** Высоты верха меша по типам объектов (м). */
export const TILE_TOPS = {
  FLOOR: FLOOR_TOP_M,
  STONE: 2.8,       // стена замка / башня
  WATER: FLOOR_TOP_M,
  OIL: FLOOR_TOP_M,
  CRATE: 0.8,       // деревянный ящик ~80 см
  BARREL: 1.05,     // бочка ~1 м
  BUSH: 1.0,        // куст ~1 м
  ICE: FLOOR_TOP_M,
  BRIDGE: 0.22,     // настил моста
  CRYSTAL: 1.75,    // рост кристалла
  LOW_WALL: 1.3,
  LOW_WALL_TALL: 1.8,
};

/** Скос ExtrudeGeometry у ящика (_makeCrateGeometry bevel) — добавляется к видимой крышке. */
export const CRATE_MESH_BEVEL_M = 0.06;

/** Где стоят ноги при опоре на объект (м). 0 — уровень земли. */
export const TILE_STAND = {
  CRATE: TILE_TOPS.CRATE,
  BARREL: TILE_TOPS.BARREL,
  CRYSTAL: TILE_TOPS.CRYSTAL,
  LOW_WALL: TILE_TOPS.LOW_WALL,
  LOW_WALL_TALL: TILE_TOPS.LOW_WALL_TALL,
  BRIDGE: 0.15,
};

/** Рост людей и существ (м), visual + ориентир для камеры. */
export const ACTOR_HEIGHT = {
  HERO: 1.75,
  GOBLIN: 1.35,
  HUMAN: 1.72,
  BRUTE: 1.95,
  SLIME: 0.55,
  ELEMENTAL: 1.85,
};

/** Время сдвига на одну клетку пешком (мс). Меньше — рывки, больше — весомее шаг. */
export const MOVE_MS_PER_CELL = 300;

/** Эталон для локальной сборки скелета в _makeActor (м). */
export const ACTOR_RIG_REF_M = ACTOR_HEIGHT.HERO;

/** Глаза от пола при росте ACTOR_RIG_REF_M (м). */
export const EYE_HEIGHT_M = 1.62;

export function eyeHeightM(actor) {
  const h = actorHeightM(actor);
  return (EYE_HEIGHT_M / ACTOR_RIG_REF_M) * h;
}

export function actorHeightM(actor) {
  if (actor?.heightM != null) return actor.heightM;
  return ACTOR_HEIGHT.HERO * (actor?.size ?? 1);
}

/** @deprecated используй TILE_TOPS.STONE */
export const STONE_TOP_M = TILE_TOPS.STONE;