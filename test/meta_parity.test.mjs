// =============================================================
// Фаза B «Единый рантайм-источник» (docs/entity-cards.md, PR-A): parity.
// golden-meta.json — ЕДИНСТВЕННЫЙ артефакт связи C#↔JS: C#-тест
// (MetaGoldenTests) сверяет его с метой ядра, этот тест — с js/config.js
// ПО КАЖДОМУ ПОЛЮ белого списка. Дрейф с любой стороны краснеет
// независимо. Числа — допуск 1e-9; null ≡ undefined.
// Headless: без THREE, только данные.
// =============================================================
import { readFileSync } from 'fs';
import { TILES, SPELLS, ELEMENTS, CLASSES, COMBOS, STATUSES, comboKey, getCombo } from '../js/config.js';

const fixture = JSON.parse(readFileSync('test/fixtures/golden-meta.json', 'utf8'));

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}

function eq(a, b) {
  if (a === b) return true;
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9;
  if (Array.isArray(a) && Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b); // statuses
  return false;
}

function compareFields(label, fixtureObj, configObj, fields) {
  for (const f of fields) {
    check(`${label}.${f}`, eq(fixtureObj[f], configObj[f]),
      `fixture=${JSON.stringify(fixtureObj[f])} config=${JSON.stringify(configObj[f])}`);
  }
}

const SPELL_FIELDS = ['id', 'name', 'desc', 'element', 'shape', 'delivery', 'ap', 'mp', 'range', 'radius', 'length', 'angle'];
const TILE_FIELDS = ['id', 'name', 'color', 'solid', 'topM', 'standM', 'jumpable', 'destructible', 'hp', 'flammable', 'explodes', 'meltable', 'element', 'model', 'movable', 'footShape', 'footR', 'footHalfW', 'footHalfH', 'footCornerR', 'platformShape', 'platformR', 'platformHalfW', 'platformHalfH', 'platformCornerR', 'staticHalfX', 'staticHalfY', 'staticHalfZ', 'cutTopM', 'cutHp', 'platformM', 'fuel', 'sceneObject'];
const BODY_FIELDS = ['shape', 'half', 'mass', 'flightImpact'];

console.log('1) класс героя');
check('className = CLASSES.warrior.name', fixture.className === CLASSES.warrior?.name);

console.log('2) заклинания');
{
  const fKeys = Object.keys(fixture.spells).sort();
  const cKeys = Object.keys(SPELLS).sort();
  check('ключи = SPELLS', JSON.stringify(fKeys) === JSON.stringify(cKeys),
    `fixture=[${fKeys}] config=[${cKeys}]`);
  for (const k of fKeys) compareFields(`spells.${k}`, fixture.spells[k], SPELLS[k] || {}, SPELL_FIELDS);
}

console.log('3) стихии');
{
  const fKeys = Object.keys(fixture.elements).sort();
  const cKeys = Object.keys(ELEMENTS).sort();
  check('ключи = ELEMENTS', JSON.stringify(fKeys) === JSON.stringify(cKeys));
  for (const k of fKeys) {
    check(`elements.${k}.color`, fixture.elements[k].color === ELEMENTS[k]?.color);
    check(`elements.${k}.glow`, fixture.elements[k].glow === ELEMENTS[k]?.glow);
    check(`elements.${k}.name`, fixture.elements[k].name === ELEMENTS[k]?.name);
  }
}

console.log('4) тайлы');
{
  const fIds = Object.keys(fixture.tiles).sort((a, b) => Number(a) - Number(b));
  const cIds = Object.values(TILES).map((t) => String(t.id)).sort((a, b) => Number(a) - Number(b));
  check('ключи (id) = TILES', JSON.stringify(fIds) === JSON.stringify(cIds),
    `fixture=[${fIds}] config=[${cIds}]`);
  for (const id of fIds) {
    const name = Object.values(TILES).find((t) => String(t.id) === id)?.name ?? id;
    compareFields(`tiles.${name}`, fixture.tiles[id], Object.values(TILES).find((t) => String(t.id) === id) || {}, TILE_FIELDS);
    const fb = fixture.tiles[id].body ?? null;
    const cb = Object.values(TILES).find((t) => String(t.id) === id)?.body ?? null;
    if (fb === null || cb === null) {
      check(`tiles.${name}.body null≡null`, (fb === null || fb === undefined) && (cb === null || cb === undefined));
    } else {
      compareFields(`tiles.${name}.body`, fb, cb, BODY_FIELDS);
    }
  }
}

console.log('5) комбо: параметр правила целиком в фикстуре');
{
  const COMBO_FIELDS = ['name', 'color', 'field', 'aoe', 'chain', 'statuses', 'obscure', 'fireBoost', 'slow', 'freeze', 'dot', 'explode', 'push', 'lava', 'desc'];
  const DMG_FIELDS = ['el', 'mul'];
  const fKeys = Object.keys(fixture.combos).sort();
  const cKeys = Object.keys(COMBOS).sort();
  check('ключи = COMBOS (11 пар стихий)', JSON.stringify(fKeys) === JSON.stringify(cKeys),
    `fixture=[${fKeys}] config=[${cKeys}]`);
  for (const k of fKeys) {
    for (const f of COMBO_FIELDS) {
      check(`combos.${k}.${f}`, eq(fixture.combos[k][f], COMBOS[k][f]),
        `fixture=${JSON.stringify(fixture.combos[k][f])} config=${JSON.stringify(COMBOS[k][f])}`);
    }
    for (const f of DMG_FIELDS) {
      check(`combos.${k}.dmg.${f}`, eq(fixture.combos[k].dmg?.[f], COMBOS[k].dmg?.[f]));
    }
  }
}

console.log('6) статусы: правила JS-ядра в фикстуре');
{
  const STATUS_FIELDS = ['name', 'color', 'tick', 'dmg', 'el', 'skip', 'mod'];
  const fKeys = Object.keys(fixture.statuses).sort();
  const cKeys = Object.keys(STATUSES).sort();
  check('ключи = STATUSES', JSON.stringify(fKeys) === JSON.stringify(cKeys));
  for (const k of fKeys) {
    for (const f of STATUS_FIELDS) {
      check(`statuses.${k}.${f}`, eq(fixture.statuses[k][f], STATUSES[k][f]));
    }
  }
}

console.log('7) нормализация ключа комбо (JS ↔ C# ComboKey)');
{
  check('comboKey сортирует', comboKey('water', 'fire') === 'fire+water');
  check('comboKey симметричен', comboKey('fire', 'water') === comboKey('water', 'fire'));
  check('getCombo симметричен', getCombo('water', 'fire') === getCombo('fire', 'water'));
  check('однородное — без комбо', getCombo('fire', 'fire') === null);
}

console.log('8) denylist: правила ядра НЕ утекают в рендер');
{
  const spellSample = fixture.spells.fireball;
  check('у SpellDto нет power/push/statuses', !('power' in spellSample) && !('push' in spellSample) && !('statuses' in spellSample));
  const tileSample = fixture.tiles['4'];
  check('у TileMetaDto нет поля вне белого списка', Object.keys(tileSample).every((k) => TILE_FIELDS.includes(k) || k === 'body'));
}

if (failed === 0) {
  console.log('\nPARITY config.js ≡ golden-meta.json ✔');
  process.exit(0);
} else {
  console.error(`\nОШИБКА: ${failed} проверок не прошли — config.js разошёлся с метой ядра (фикстура)`);
  process.exit(1);
}
