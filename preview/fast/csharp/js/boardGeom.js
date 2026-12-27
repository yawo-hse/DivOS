// =============================================================
// DivOS — геометрия клетки/поверхности для ЖИВОГО графа (Blazor bridge →
// ui.js / view3d.js / hoverPick.js / zoneShapes.js).
//
// Чистые функции без состояния: высота меша/грунта/ленты зоны, крыша
// площадки, клетка по координате поля. Единственный источник геометрии
// живого графа; legacy js/world.js удалён на этапе 1 рефакторинга.
// =============================================================
import { FLOOR_TOP_M, STONE_TOP_M, TILE_TOPS } from './scale.js';

export function meshTop(t) {
  if (!t || t.destroyed) return FLOOR_TOP_M;
  const tile = t.tile;
  if (!tile) return FLOOR_TOP_M;
  // Машина состояний (этап 2): культя разрезанного пропа — высота CutTopM.
  if (t.cut && tile.cutTopM != null) return tile.cutTopM;
  if (tile.topM != null) return tile.topM;
  if (tile.solid) return STONE_TOP_M;
  return FLOOR_TOP_M;
}

/**
 * СЕМАНТИКА МИРА (запрос юзера, вертикальность шаг 2): ВСЕ клетки карты —
 * земля; тайл клетки — это объект (ящик, бочка, куст, кристалл, невысокая
 * стена, каменная стена) или сущность (лужа воды, лужа нефти, ледяная
 * корка, мост), СТОЯЩИЙ на этой земле. Плавающих клеток нет и пока не
 * планируется: жидкости — лужи НА земле (мост — настил на земле).
 * groundLevel — высота ГРУНТА клетки: то, что под объектом/сущностью
 * (пол + ElevM клетки). От неё считается всё, что «стоит».
 */
export function groundLevel(t) {
  return FLOOR_TOP_M + (t?.elevM || 0);
}

/**
 * Тайл клетки как «то, что стоит на земле»: null/destroyed — пустая земля;
 * solid — объект-преграда; иначе — сущность/настил. Для hover/подсветки:
 * «клетка земли с объектом» vs «просто земля».
 */
export function groundOccupant(t) {
  if (!t || t.destroyed) return { kind: 'ground' };
  const tile = t.tile;
  if (!tile || tile.id === 0) return { kind: 'ground' }; // FLOOR — CORE-канонический id
  if (tile.solid) return { kind: 'object', tile };
  return { kind: 'entity', tile };
}

/** Высота белой ленты контура зоны хода: пол у дна предметов/куста/врага; настил моста; «уступ» у стены. */
export function walkRibbonHeight(t) {
  const elev = t?.elevM || 0;
  if (!t || t.destroyed) return FLOOR_TOP_M + elev;
  const tile = t.tile;
  if (!tile) return FLOOR_TOP_M + elev;
  if (tile.id === 8) return elev + (tile.topM ?? TILE_TOPS.BRIDGE); // BRIDGE — CORE-канонический id
  if (tile.id === 1 && tile.solid) { // STONE — CORE-канонический id
    return elev + (tile.standM != null ? tile.standM : FLOOR_TOP_M + 0.12);
  }
  return FLOOR_TOP_M + elev;
}

/**
 * Высота «крыши» предмета (м) для подсветки прыжка и ног на площадке.
 * Совпадает с верхом меша в view3d.js (_makeCrate / _makeBarrel / …).
 * По tile.id — plain-объекты из Blazor-mirror без ссылок на TILES.*.
 */
/**
 * Политика слоёв оверлеев: насколько оверлей поднят над базовой поверхностью.
 * Базовая поверхность считается отдельно (groundLevel / walkRibbonHeight /
 * platformSurfaceM / renderedSurfaceY / spellZ); здесь — только смещения слоя.
 */
export const OVERLAY_LIFT = {
  fill: 0.03,                 // заливка зоны над рельефом/платформой/крышей пропа
  ribbonAboveFill: 0.02,      // контурная лента над заливкой квада
  outlineRibbon: 0.12,        // контур зоны хода над землёй / fallback ленты
  flatWalkFill: 0.11,         // плоская заливка зоны хода над полом / диском
  terrainOutlineDelta: 0.108, // дельта ленты рельефа поверх fillLift
  terrainOutline: 0.138,      // итог ленты рельефа при fillLift=fill (0.03 + 0.108)
  castZoneRibbon: 0.08,       // контур зоны каста и сферы перестановки
  aimGeoRibbon: 0.10,         // линия и лента прицела заклинаний
  hoverNormal: 0.03,          // отступ ховер-кольца вдоль нормали
  hoverRingPlatform: 0.05,    // кольцо ховера над платформой
  hoverRingGround: 0.10,      // кольцо ховера над грунтом
  labelAboveRing: 0.35,       // подпись над кольцом курсора
  labelAboveProp: 0.42,       // подпись над пропом
  labelAboveActor: 0.38,      // подпись над актёром
  labelAboveWall: 0.55,       // подпись над стеной
  instMove: 0.05,             // инстанс-подсветка клеток движения
  instSpell: 0.07,            // инстанс-подсветка клеток заклинания
  instAoe: 0.09,              // инстанс-подсветка клеток зоны поражения
  instShade: 0.11,            // тень прицеливания
  fieldMarker: 0.06,          // базовая высота маркера поля над грунтом
  gravityCylinder: 0.05,      // центр столба гравитации над полом
  gravityRing: 0.03,          // верхнее кольцо столба гравитации
  lavaSphere: 0.08,           // сфера лавы над декалью
};

/** Порядок рендера полупрозрачных оверлеев (чем больше — тем позже/поверх). */
export const OVERLAY_ORDER = {
  liquid: 1,
  fill: 5,
  outline: 6,
  platformFill: 6,
  flushQuad: 7,
  aimGeo: 7,
  platformRibbon: 8,
  hoverMarker: 8,
  relocate: 9,
  hoverShell: 9,
  label: 10,
};

/** Политика polygonOffset против z-fighting оверлея с собственной поверхностью. */
export const OVERLAY_POLYGON_OFFSET = {
  factor: -2,
  units: -4,
};

/** Кольцо hover чуть выше заливки зоны прыжка (~+0.012 / лента ~+0.032). */
export const HOVER_RING_ABOVE_PLATFORM_M = OVERLAY_LIFT.hoverRingPlatform;
export const HOVER_RING_ABOVE_GROUND_M = OVERLAY_LIFT.hoverRingGround;

export function platformSurfaceM(tile) {
  if (!tile) return FLOOR_TOP_M;
  // Фаза B (PR-B): данные несут РЕЗУЛЬТАТ — спец-формулы вычислены при
  // регистрации карточки (tile.platformM: CRATE/BARREL из меты ядра);
  // носитель имён сущностей не знает, только generic-цепочка.
  if (tile.platformM != null) return tile.platformM;
  if (tile.standM != null) return tile.standM;
  if (tile.topM != null && tile.topM > 0) return tile.topM;
  return FLOOR_TOP_M;
}

/** Индекс клетки по координате поля: целое = центр, клетка занимает [n−0.5, n+0.5]. */
export function boardCellAt(fx, fy) {
  return { x: Math.round(fx), y: Math.round(fy) };
}

/** Высота кольца hover (м): platformSurfaceM для площадок, иначе лента хода у пола. */
export function hoverRingHeightM(cell, tile, onPlatform) {
  const elev = cell?.elevM || 0;
  if (onPlatform && tile) return elev + platformSurfaceM(tile) + HOVER_RING_ABOVE_PLATFORM_M;
  return walkRibbonHeight(cell) + HOVER_RING_ABOVE_GROUND_M;
}

export const JUMP_REACH = 2;

export function footLift(t) {
  if (!t || t.destroyed) return 0;
  const elev = t.elevM || 0;
  const tile = t.tile;
  if (!tile?.solid) return elev;
  if (tile.standM != null) return elev + tile.standM;
  return elev + meshTop(t);
}
