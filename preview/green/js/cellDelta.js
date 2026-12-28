// @ts-check
// =============================================================
// DivOS — слияние клеток снимка ядра в тень мира (bridge.js).
// Delta cells (план «большие карты», шаг 2): ядро шлёт ВСЕ клетки только
// при cellsFull (первый пуш уровня, новый мир, запрос клиента), иначе —
// только изменившиеся с прошлого пуша. Тень держит клетки между пушами,
// поэтому слияние = применить пришедшие поверх (applyCell меняет клетку
// на месте). Неполная тень + дельта или ошибка применения = клиент просит
// полный снимок (RequestFullState) — рассинхрон самолечится.
// Чистый модуль (без DOM) — тестируется в node (test/state_delta.test.mjs).
// =============================================================

/** @typedef {{ el?: string, turns?: number, power?: number, obscure?: boolean, fireBoost?: boolean, slow?: boolean, dot?: string | null, lava?: boolean, gravityScale?: number }} CellField */
/** @typedef {{ id: number, name: string, color?: string, solid?: boolean, topM?: number }} TileMeta */
/** @typedef {{ [key: string]: TileMeta } | null | undefined} TilesMeta */
/** @typedef {{ x: number, y: number, id?: number, hp?: number, destroyed?: boolean, oid?: number, elevM?: number, cut?: boolean, field?: CellField | null, fields?: CellField[] | null }} CellDto */
/** @typedef {{ cellsFull?: boolean, cells?: CellDto[] }} DeltaSnapshot */
/** @typedef {{ x: number, y: number, flash?: number, elevation?: number, id?: number, elevM?: number, tile?: TileMeta, hp?: number, destroyed?: boolean, cut?: boolean | undefined, oid?: number | undefined, fields?: CellField[] | null, field?: CellField | null }} ShadowCell */
/** @typedef {{ w: number, h: number, tiles: (ShadowCell | null)[][], _cellsFilled?: number }} DeltaWorld */

/** @param {number} id @returns {TileMeta} */
const FALLBACK_TILE = (id) => ({ id, name: '?', color: '#5d6b47', solid: false, topM: 0.05 });

/**
 * @param {TilesMeta} tilesMeta
 * @param {number} id
 * @returns {TileMeta}
 */
export function tileMetaOf(tilesMeta, id) {
  return tilesMeta?.[id] ?? tilesMeta?.[String(id)] ?? FALLBACK_TILE(id);
}

/** Применить DTO клетки к тени (на месте). true — клетка создана впервые.
 * @param {DeltaWorld} world
 * @param {CellDto} c
 * @param {TilesMeta} tilesMeta
 * @returns {boolean}
 */
export function applyCellDto(world, c, tilesMeta) {
  let cell = world.tiles[c.y][c.x];
  let created = false;
  if (!cell) {
    cell = { x: c.x, y: c.y, flash: 0, elevation: 0 };
    world.tiles[c.y][c.x] = cell;
    world._cellsFilled = (world._cellsFilled || 0) + 1;
    created = true;
  }
  cell.id = c.id;
  cell.elevM = c.elevM || 0;
  cell.tile = tileMetaOf(tilesMeta, c.id);
  cell.hp = c.hp;
  cell.destroyed = c.destroyed;
  cell.cut = c.cut || undefined; // машина состояний (этап 2)
  cell.oid = c.oid || undefined;
  // Набор полей (вода + гравитация + …): массив — источник истины, field —
  // первый элемент (совместимость одиночных читателей).
  const dtoFields = c.fields || (c.field ? [c.field] : null);
  cell.fields = dtoFields ? dtoFields.map((f) => ({
    el: f.el,
    turns: f.turns,
    power: f.power,
    obscure: f.obscure,
    fireBoost: f.fireBoost,
    slow: f.slow,
    dot: f.dot,
    lava: f.lava,
    gravityScale: f.gravityScale,
  })) : null;
  cell.field = cell.fields?.[0] ?? null;
  return created;
}

/** Все клетки тени заполнены (дельта применима).
 * @param {DeltaWorld} world
 * @returns {boolean}
 */
export function cellsComplete(world) {
  return (world._cellsFilled || 0) === world.w * world.h;
}

/**
 * Применить клетки снимка. Возвращает true, если клиенту нужен полный
 * снимок: пришла дельта (cellsFull === false), а тень неполная.
 * Снимок без поля cellsFull (старое ядро) — всегда полный: как раньше.
 * @param {DeltaWorld} world
 * @param {DeltaSnapshot} s
 * @param {TilesMeta} tilesMeta
 * @returns {boolean}
 */
export function applyCells(world, s, tilesMeta) {
  for (const c of s.cells || []) applyCellDto(world, c, tilesMeta);
  return s.cellsFull === false && !cellsComplete(world);
}

/** Мета тайлов пришла/сменилась — переразрешить tile у уже заполненных клеток
 *  (раньше это делал следующий полный пуш; с дельтой клетка может не прийти).
 * @param {DeltaWorld | null | undefined} world
 * @param {TilesMeta} tilesMeta
 */
export function relinkTileMeta(world, tilesMeta) {
  if (!world?.tiles) return;
  for (const row of world.tiles) for (const cell of row) if (cell) cell.tile = tileMetaOf(tilesMeta, cell.id);
}
