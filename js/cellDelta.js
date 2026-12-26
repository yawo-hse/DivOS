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

const FALLBACK_TILE = (id) => ({ id, name: '?', color: '#5d6b47', solid: false, topM: 0.05 });

export function tileMetaOf(tilesMeta, id) {
  return tilesMeta?.[id] ?? tilesMeta?.[String(id)] ?? FALLBACK_TILE(id);
}

/** Применить DTO клетки к тени (на месте). true — клетка создана впервые. */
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

/** Все клетки тени заполнены (дельта применима). */
export function cellsComplete(world) {
  return (world._cellsFilled || 0) === world.w * world.h;
}

/**
 * Применить клетки снимка. Возвращает true, если клиенту нужен полный
 * снимок: пришла дельта (cellsFull === false), а тень неполная.
 * Снимок без поля cellsFull (старое ядро) — всегда полный: как раньше.
 */
export function applyCells(world, s, tilesMeta) {
  for (const c of s.cells || []) applyCellDto(world, c, tilesMeta);
  return s.cellsFull === false && !cellsComplete(world);
}

/** Мета тайлов пришла/сменилась — переразрешить tile у уже заполненных клеток
 *  (раньше это делал следующий полный пуш; с дельтой клетка может не прийти). */
export function relinkTileMeta(world, tilesMeta) {
  if (!world?.tiles) return;
  for (const row of world.tiles) for (const cell of row) if (cell) cell.tile = tileMetaOf(tilesMeta, cell.id);
}
