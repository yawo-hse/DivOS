// =============================================================
// Слитные визуальные лужи (вода, нефть) — логика клеток без изменений.
// =============================================================
import { TILES } from './config.js';

export const LIQUID_KINDS = ['water', 'oil'];

export function liquidKindAt(cell) {
  if (!cell || cell.destroyed) return null;
  if (cell.id === TILES.WATER.id) return 'water';
  if (cell.id === TILES.OIL.id) return 'oil';
  const el = cell.field?.el;
  if (cell.field?.obscure) return null;
  if (el === 'water') return 'water';
  if (el === 'oil') return 'oil';
  return null;
}

export function collectLiquidCells(world, kind) {
  const cells = [];
  for (let y = 0; y < world.h; y++) {
    for (let x = 0; x < world.w; x++) {
      const t = world.get(x, y);
      if (liquidKindAt(t) === kind) cells.push({ x, y });
    }
  }
  return cells;
}

function neighbors4(x, y) {
  return [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
}

export function liquidComponents(cells) {
  const set = new Set(cells.map((c) => `${c.x},${c.y}`));
  const seen = new Set();
  const out = [];
  for (const { x, y } of cells) {
    const k = `${x},${y}`;
    if (seen.has(k)) continue;
    const comp = [];
    const q = [{ x, y }];
    seen.add(k);
    while (q.length) {
      const c = q.pop();
      comp.push(c);
      for (const [nx, ny] of neighbors4(c.x, c.y)) {
        const nk = `${nx},${ny}`;
        if (!set.has(nk) || seen.has(nk)) continue;
        seen.add(nk);
        q.push({ x: nx, y: ny });
      }
    }
    out.push(comp);
  }
  return out;
}

/** Сумма «капель»: соседние клетки дают одно пятно, край плавно сходит на землю. */
export function liquidField(px, pz, centers, sigma = 0.46) {
  let f = 0;
  const inv = 1 / (2 * sigma * sigma);
  for (const c of centers) {
    const dx = px - c.x;
    const dz = pz - c.z;
    f += Math.exp(-(dx * dx + dz * dz) * inv);
  }
  return f;
}

export function liquidAlpha(field) {
  // Тело лужи непрозрачное, иначе круги песка на текстуре земли просвечивают.
  // Мягкий край — только снаружи пятна.
  const edge0 = 0.2;
  const edge1 = 0.42;
  const t = Math.max(0, Math.min(1, (field - edge0) / (edge1 - edge0)));
  const s = t * t * (3 - 2 * t);
  return s > 0.92 ? 1 : s;
}