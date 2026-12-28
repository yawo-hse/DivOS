// @ts-check
// =============================================================
// DivOS — зоны хода моста: DTO ядра → геометрия для ui/view3d.
// Правило = визуал: диски/дырки/цели едут из DivOS.Core; контур
// строится здесь (zoneOutline.js), кеш — по версии мира.
// =============================================================
import { microToBoard } from './microgrid.js';
import { zoneAllows, buildZoneOutline } from './zoneOutline.js';
import { landingPadsFromHoleDtos } from './zoneShapes.js';
import { zoneDebugPush } from './zoneDebug.js';

// Цены поверхностей (вариант A): ключ "x,y" → {ap, mode} для градиента подсветки.
/** @param {any} s */
function platformCostsMap(s) {
  const m = new Map();
  for (const c of s.platformCells || []) m.set(`${c.x},${c.y}`, c);
  return m;
}

// Ключи клеток "x,y" (set-совместимый формат зон/ховера) из DTO-списка.
/** @param {any[]} cells */
function cellKeys(cells) { return (cells || []).map((t) => `${t.x},${t.y}`); }

// Зона хода уровня 3.0: правило посадки — C# (CanLand по полю дисков минус
// дырки + занятость); в снапшот едут те же диски (прореженные, объединение
// равно полному) и дырки. Контур строится ЗДЕСЬ из этих же данных
// (~10 мс, кеш по версии мира) — правило = визуал по построению.
//
// ctx: { hero: ShadowActor|null, world: ShadowWorld, cache: { key, loops } }.

/** @param {any} s @param {any} ctx */
export function jumpZoneFromState(s, ctx) {
  // Прыжок: окружность-конверт по ФАКТИЧЕСКИМ целям (импульс, перелёт
  // вверх, кредит спуска), а не сетка квадратов на каждой клетке пола.
  // Квады остаются только на крышах объектов; клик/hover валидируются
  // по jumpKeys (точный список целей из ядра).
  const { hero } = ctx;
  const jumpCells = s.moveJumpCells || [];
  const jumpKeys = cellKeys(jumpCells);
  const landingPads = landingPadsFromHoleDtos(s.moveZoneLandingPads);
  const fx = microToBoard(hero?.mx ?? 0), fy = microToBoard(hero?.my ?? 0);
  let r = 0;
  for (const c of jumpCells) {
    const d = Math.hypot(c.x + 0.5 - fx, c.y + 0.5 - fy);
    if (d > r) r = d;
  }
  r += 0.5; // до внешней грани дальней клетки (как R = budget + 0.5 у зоны хода)
  /** @type {any} */
  const zone = {
    type: 'circle', cx: fx, cy: fy, r,
    jumpRing: true, originZ: hero?.z || 0,
    jumpKeys, climbKeys: [], landingPads, ruleCore: true,
    platformCosts: platformCostsMap(s),
  };
  zone.contains = (/** @type {number} */ px, /** @type {number} */ py) => zoneAllows(zone, px, py);
  return { zone, hoverKeys: jumpKeys, jumpKeys, climbKeys: [] };
}

/** @param {any} s @param {any} ctx */
export function platformZoneFromState(s, ctx) {
  // Актёр стоит НА объекте (origin — поверхность под ногами, земляная зона
  // подавлена в ядре): зона = верхние поверхности + лазание + спрыгивание.
  // На рельефной карте reachable — ВСЕ поверхности, включая пол.
  const { hero } = ctx;
  const jumpKeys = cellKeys(s.moveJumpCells);
  const climbKeys = cellKeys(s.moveClimbCells);
  // Клетка героя входит в reachable (CanLand разрешает свою клетку) — иначе
  // контур объединения рисует замкнутый квадрат-«дырку» вокруг героя.
  const heroKey = (Number.isFinite(hero?.x) && Number.isFinite(hero?.y))
    ? [`${hero.x},${hero.y}`] : [];
  const walkKeys = [...new Set([...cellKeys(s.moveTiles), ...heroKey])];
  /** @type {any} */
  const zone = { type: 'platform', terrain: !!s.terrain, walkKeys, platformCosts: platformCostsMap(s), jumpKeys, climbKeys, landingPads: [], ruleCore: true };
  // CanLand-паритет для hover-гейта view3d: точка ∈ reachable-клетке
  // (клетка из дробной точки поля — как boardCellAt). Без contains кольцо
  // посадки в ходьбе не показывается вовсе (гейт ruleCore требует contains).
  const hoverSet = new Set(walkKeys);
  zone.contains = (/** @type {number} */ px, /** @type {number} */ py) => hoverSet.has(`${Math.floor(px + 0.5)},${Math.floor(py + 0.5)}`);
  return { zone, hoverKeys: walkKeys, jumpKeys, climbKeys };
}

/** @param {any} s @param {any} ctx */
export function groundZoneFromState(s, ctx) {
  const { hero, world, cache } = ctx;
  const jumpKeys = [];
  const climbKeys = cellKeys(s.moveClimbCells);
  const landingPads = landingPadsFromHoleDtos(s.moveZoneLandingPads);
  const heroZ = hero?.z ?? 0;
  const heroOnPlatform = heroZ > 0.15;
  const hx = hero?.x;
  const hy = hero?.y;
  const heroOnClimbTile = Number.isFinite(hx) && Number.isFinite(hy)
    && world?.isSolid?.(hx, hy)
    && !world?.canWalk?.(hx, hy);
  const useCircleZone = s.moveZoneType === 'circle'
    && !heroOnPlatform
    && !heroOnClimbTile
    && !(s.moveClimbCells || []).length
    && !(s.moveZoneHoles || []).length;
  /** @type {any} */
  let zone;
  if (useCircleZone) {
    const circle = { type: 'circle', cx: s.moveZoneCx, cy: s.moveZoneCy, r: s.moveZoneR, budget: s.moveZoneBudget,
      loops: [], jumpKeys, climbKeys, landingPads, ruleCore: true, platformCosts: platformCostsMap(s) };
    // CanLand-паритет для hover: круг = евклид ≤ R (как PointInZone в C#)
    circle.contains = (/** @type {number} */ px, /** @type {number} */ py) => zoneAllows(circle, px, py);
    zone = circle;
  } else {
    const disks = (s.moveZoneDisks || []).map((/** @type {any} */ d) => ({ x: d.x, y: d.y, r: d.r }));
    const holes = (s.moveZoneHoles || []).map((/** @type {any} */ h) => ({
      x: h.x, y: h.y, kind: h.kind, r: h.r,
      halfW: h.halfW, halfH: h.halfH, cornerR: h.cornerR,
    }));
    const holesSig = holes.map((/** @type {any} */ h) => `${h.x},${h.y},${h.kind}`).join(';');
    const disksSig = disks.map((/** @type {any} */ d) => `${d.x.toFixed(2)},${d.y.toFixed(2)},${d.r.toFixed(2)}`).join(';');
    const cacheKey = `${s.moveZoneVersion}:${s.moveZoneType}:${s.moveZoneBudget}:${holesSig}:${disksSig}`;
    if (cache.key !== cacheKey || !cache.loops) {
      cache.key = cacheKey;
      cache.loops = buildZoneOutline(disks, holes, s.moveZoneHoleR);
    }
    zone = {
      type: 'poly', budget: s.moveZoneBudget, cx: s.moveZoneCx, cy: s.moveZoneCy,
      disks, holes, holeR: s.moveZoneHoleR, landingPads, ruleCore: true,
      platformCosts: platformCostsMap(s),
      loops: cache.loops, jumpKeys, climbKeys,
      // стабильный ключ для view3d, если контур не построился (пустые диски)
      res: { dist: new Map(disks.map((/** @type {any} */ d) => [`${d.x},${d.y}`, d.r])) },
    };
    // CanLand-паритет для hover: то же поле дисков минус дырки (занятость
    // и своё-клетку view3d проверяет по state.actors, как Combat).
    zone.contains = (/** @type {number} */ px, /** @type {number} */ py) => zoneAllows(zone, px, py);
  }
  const d0 = (zone.disks || s.moveZoneDisks || [])[0];
  const h0 = (zone.holes || s.moveZoneHoles || [])[0];
  zoneDebugPush('zone:snapshot', {
    coreLines: s.moveZoneDebug || [],
    moveZoneType: s.moveZoneType,
    useCircleZone,
    heroX: hx,
    heroY: hy,
    heroZ,
    heroOnPlatform,
    heroOnClimbTile,
    heroSolid: Number.isFinite(hx) && Number.isFinite(hy) ? world?.isSolid?.(hx, hy) : null,
    diskCount: (zone.disks || s.moveZoneDisks || []).length,
    holeCount: (zone.holes || s.moveZoneHoles || []).length,
    climbCount: (s.moveClimbCells || []).length,
    loopsLen: zone.loops?.length ?? 0,
    clientType: zone.type,
    firstDisk: d0 ? `(${d0.x?.toFixed?.(2) ?? d0.X},${d0.y?.toFixed?.(2) ?? d0.Y}) r=${(d0.r ?? d0.R)?.toFixed?.(2)}` : null,
    firstHole: h0 ? `(${h0.x?.toFixed?.(2) ?? h0.X},${h0.y?.toFixed?.(2) ?? h0.Y}) ${h0.kind ?? h0.Kind}` : null,
    loopsCacheKey: cache?.key?.slice?.(0, 80),
  });
  return { zone, hoverKeys: cellKeys(s.moveTiles), jumpKeys, climbKeys };
}

// Публикация готовой зоны в UI и view3d (единый хвост всех веток зоны хода).
/** @param {any} ui @param {any} mz */
export function applyMoveZone(ui, mz) {
  ui.moveZone = mz.zone;
  ui.moveHoverKeys = mz.hoverKeys;
  ui.moveJumpKeys = mz.jumpKeys;
  ui.moveClimbKeys = mz.climbKeys;
  ui.view?._syncMoveHighlight?.(ui.moveZone, mz.hoverKeys, mz.jumpKeys, mz.climbKeys, { externalZone: true });
}
