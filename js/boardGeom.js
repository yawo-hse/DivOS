// @ts-check
// =============================================================
// DivOS — геометрия клетки/поверхности для ЖИВОГО графа (Blazor bridge →
// ui.js / view3d.js / hoverPick.js / zoneShapes.js).
//
// Чистые функции без состояния: высота меша/грунта/ленты зоны, крыша
// площадки, клетка по координате поля. Единственный источник геометрии
// живого графа; legacy js/world.js удалён на этапе 1 рефакторинга.
// =============================================================
import { FLOOR_TOP_M, STONE_TOP_M, TILE_TOPS } from './scale.js';
import { tuneValue } from './tuning.js';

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
  // Значения по умолчанию — из реестра настроек (Tuning.cs → js/tuning.js);
  // геттеры позволяют панели тюнинга менять их в рантайме без пересборки.
  get fill() { return tuneValue('visual.overlay.fill'); },                               // заливка зоны над рельефом/платформой/крышей пропа
  get ribbonAboveFill() { return tuneValue('visual.overlay.ribbonAboveFill'); },        // контурная лента над заливкой квада
  get outlineRibbon() { return tuneValue('visual.overlay.outlineRibbon'); },            // контур зоны хода над землёй / fallback ленты
  get flatWalkFill() { return tuneValue('visual.overlay.flatWalkFill'); },              // плоская заливка зоны хода над полом / диском
  get terrainOutlineDelta() { return tuneValue('visual.overlay.terrainOutlineDelta'); },// дельта ленты рельефа поверх fillLift
  get terrainOutline() { return this.fill + this.terrainOutlineDelta; },                // итог ленты рельефа при fillLift=fill
  get castZoneRibbon() { return tuneValue('visual.overlay.castZoneRibbon'); },          // контур зоны каста и сферы перестановки
  get aimGeoRibbon() { return tuneValue('visual.overlay.aimGeoRibbon'); },              // линия и лента прицела заклинаний
  get hoverNormal() { return tuneValue('visual.overlay.hoverNormal'); },                // отступ ховер-кольца вдоль нормали
  get hoverRingPlatform() { return tuneValue('visual.overlay.hoverRingPlatform'); },    // кольцо ховера над платформой
  get hoverRingGround() { return tuneValue('visual.overlay.hoverRingGround'); },        // кольцо ховера над грунтом
  get labelAboveRing() { return tuneValue('visual.overlay.labelAboveRing'); },          // подпись над кольцом курсора
  get labelAboveProp() { return tuneValue('visual.overlay.labelAboveProp'); },          // подпись над пропом
  get labelAboveActor() { return tuneValue('visual.overlay.labelAboveActor'); },        // подпись над актёром
  get labelAboveWall() { return tuneValue('visual.overlay.labelAboveWall'); },          // подпись над стеной
  get instMove() { return tuneValue('visual.overlay.instMove'); },                      // инстанс-подсветка клеток движения
  get instSpell() { return tuneValue('visual.overlay.instSpell'); },                    // инстанс-подсветка клеток заклинания
  get instAoe() { return tuneValue('visual.overlay.instAoe'); },                        // инстанс-подсветка клеток зоны поражения
  get instShade() { return tuneValue('visual.overlay.instShade'); },                    // тень прицеливания
  get fieldMarker() { return tuneValue('visual.overlay.fieldMarker'); },                // базовая высота маркера поля над грунтом
  get gravityCylinder() { return tuneValue('visual.overlay.gravityCylinder'); },        // центр столба гравитации над полом
  get gravityRing() { return tuneValue('visual.overlay.gravityRing'); },                // верхнее кольцо столба гравитации
  get lavaSphere() { return tuneValue('visual.overlay.lavaSphere'); },                  // сфера лавы над декалью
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
  get factor() { return tuneValue('visual.overlay.polygonOffsetFactor'); },
  get units() { return tuneValue('visual.overlay.polygonOffsetUnits'); },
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
