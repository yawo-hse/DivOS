// =============================================================
// Фаза B «Единый рантайм-источник» (docs/entity-cards.md, PR-A), БУТСТРАП:
// первичная генерация test/fixtures/golden-meta.json из fallback-копии
// (js/config.js), пока в песочнице нет dotnet. После первого зелёного CI
// артефакт правит ТОЛЬКО C#-поток: MetaGoldenTests ловит расхождение с
// метой ядра и выносит пути диффа в аннотации — фикстуру обновляют
// осознанно, руками. Этот скрипт — не источник правды, а способ сделать
// первый снимок: parity-тест гарантирует, что config.js ≡ фиксура.
//
// Запуск: node tools/gen-golden-meta.mjs
// =============================================================
import { writeFileSync, mkdirSync } from 'fs';
import { TILES, SPELLS, ELEMENTS, CLASSES } from '../js/config.js';

const SPELL_FIELDS = ['id', 'name', 'desc', 'element', 'shape', 'delivery', 'ap', 'mp', 'range', 'radius', 'length', 'angle'];
const SPELL_DEFAULTS = { desc: null, element: null, shape: null, delivery: null, ap: 0, mp: 0, range: 0, radius: 0, length: 0, angle: 0 };
const TILE_FIELDS = ['id', 'name', 'color', 'solid', 'topM', 'standM', 'jumpable', 'destructible', 'hp', 'flammable', 'explodes', 'meltable', 'element', 'model', 'movable', 'footShape', 'footR', 'footHalfW', 'footHalfH', 'footCornerR', 'platformShape', 'platformR', 'platformHalfW', 'platformHalfH', 'platformCornerR', 'staticHalfX', 'staticHalfY', 'staticHalfZ', 'cutTopM', 'cutHp', 'platformM', 'fuel'];
const BODY_FIELDS = ['shape', 'half', 'mass', 'flightImpact'];

const meta = {
  className: CLASSES.warrior?.name ?? 'warrior',
  spells: {},
  elements: {},
  tiles: {},
};

for (const [key, s] of Object.entries(SPELLS)) {
  const dto = {};
  for (const f of SPELL_FIELDS) {
    const v = s[f];
    dto[f] = v === undefined ? (SPELL_DEFAULTS[f] ?? null) : v;
  }
  meta.spells[key] = dto;
}

for (const [key, e] of Object.entries(ELEMENTS)) {
  meta.elements[key] = { color: e.color ?? null, glow: e.glow ?? null, name: e.name ?? null };
}

for (const card of Object.values(TILES)) {
  const dto = {};
  for (const f of TILE_FIELDS) dto[f] = card[f] === undefined ? null : card[f];
  if (card.body) {
    const bd = {};
    for (const f of BODY_FIELDS) bd[f] = card.body[f] === undefined ? null : card.body[f];
    dto.body = bd;
  } else {
    dto.body = null;
  }
  meta.tiles[String(card.id)] = dto;
}

mkdirSync('test/fixtures', { recursive: true });
writeFileSync('test/fixtures/golden-meta.json', JSON.stringify(meta, null, 2) + '\n');
console.log(`golden-meta.json: spells ${Object.keys(meta.spells).length}, elements ${Object.keys(meta.elements).length}, tiles ${Object.keys(meta.tiles).length}`);
