// =============================================================
// Генератор js/config.js из единого артефакта связи C#↔JS —
// test/fixtures/golden-meta.json (сверяется с DivOS.Core.Config тестом
// MetaGoldenTests). Карточки ELEMENTS/COMBOS/TILES/STATUSES/SPELLS больше
// не правятся руками в config.js: меняем Config.cs → обновляем фикстуру
// (осознанно, по диффу golden-теста) → запускаем этот скрипт.
//
// Здесь же лежит «рендер-соль» UI, которой нет в мете ядра (по решению
// docs/entity-cards.md): погода, ветер, классы, существа, стартовая карта,
// слэм и размеры. Их правят в этом файле, а js/config.js — результат.
//
// Запуск: node tools/gen-config.mjs           — перегенерировать
//         node tools/gen-config.mjs --check   — проверить актуальность
// =============================================================
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const META_PATH = join(ROOT, 'test', 'fixtures', 'golden-meta.json');
const OUT_PATH = join(ROOT, 'js', 'config.js');

const q = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n') + "'";
const lit = (v) => {
  if (v === null) return 'null';
  if (v === undefined) return 'undefined';
  if (typeof v === 'string') return q(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return '[' + v.map(lit).join(', ') + ']';
  const key = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k));
  return '{ ' + Object.entries(v).map(([k, x]) => `${key(k)}: ${lit(x)}`).join(', ') + ' }';
};
const dictBlock = (name, entries) =>
  `export const ${name} = {\n` + entries.map(([k, v]) => `  ${k}: ${v},`).join('\n') + `\n};`;

const TILE_KEYS = ['FLOOR', 'STONE', 'WATER', 'OIL', 'CRATE', 'BARREL', 'BUSH', 'ICE', 'BRIDGE', 'CRYSTAL', 'LOW_WALL', 'LOW_WALL_TALL'];

// ---- Статические таблицы UI (не едут в MetaDto — «рендер-соль») ----
const STATIC = {
  MAP_W: 20,
  MAP_H: 14,
  ISO_TILE_W: 64,
  ISO_TILE_H: 32,
  SLAM: { DMG_PER_CELL: 4, TILE_DMG_PER_CELL: 7, STUN_MIN_REMAINING: 2, TIP_RAD: 'Math.PI * 0.45' },
  WEATHER: {
    clear: { id: 'clear', name: 'Ясно', icon: '☀️', desc: 'Спокойный воздух — стихии действуют стандартно.' },
    rain: { id: 'rain', name: 'Дождь', icon: '🌧', desc: 'Наполняет клетки водой и тушит слабый огонь.' },
    storm: { id: 'storm', name: 'Гроза', icon: '⛈', desc: 'Бьёт молнией по мокрым клеткам и лужам.' },
    drought: { id: 'drought', name: 'Жара', icon: '🔥', desc: 'Поджигает сухие кусты и нефть, усиливает пламя.' },
    fog: { id: 'fog', name: 'Туман', icon: '🌫', desc: 'Окутывает часть поля туманом, перекрывая обзор.' },
    snow: { id: 'snow', name: 'Снег', icon: '❄️', desc: 'Превращает лужи в лёд и охлаждает поле.' },
  },
  WIND_DIRS: [
    { dx: 1, dy: 0, name: 'Восток', arrow: '→' },
    { dx: 0, dy: 1, name: 'Юг', arrow: '↓' },
    { dx: -1, dy: 0, name: 'Запад', arrow: '←' },
    { dx: 0, dy: -1, name: 'Север', arrow: '↑' },
  ],
  CLASSES: {
    warrior: {
      name: 'Воин', hp: 46, mp: 8, str: 4, dex: 2, int: 1, proficiency: 'physical',
      spells: ['throwingKnife', 'flameWall', 'telekinesis', 'relocate', 'summonWater'],
      startItems: { potion: 2 }, desc: 'Брона, меч и толстая броня. Низкая магия, но выживаемость.',
    },
    mage: {
      name: 'Маг', hp: 28, mp: 22, str: 1, dex: 2, int: 5, proficiency: 'arcane',
      spells: ['fireball', 'createWater', 'lightning', 'arcaneBolt', 'throwingKnife', 'relocate', 'gravityZone', 'reverseGravity', 'summonFire'],
      startItems: { potion: 1 }, desc: 'Полный спектр стихий. Слаб физически, но разрушителен.',
    },
    trickster: {
      name: 'Трикстер', hp: 34, mp: 15, str: 3, dex: 4, int: 3, proficiency: 'mixed',
      spells: ['throwingKnife', 'oilSlick', 'whirlwind', 'poisonCloud', 'telekinesis', 'relocate', 'summonPoison'],
      startItems: { potion: 2 }, desc: 'Контроль поля: нефть, ветер, облака. Задаёт условия для комбо.',
    },
  },
  LEARN_AT_LEVEL: {
    2: { mage: ['iceSpear'], trickster: ['mud'], warrior: ['flameWall'] },
    3: { mage: ['frostNova', 'summonWater'], trickster: ['frostNova', 'summonFire'], warrior: ['mud'] },
    4: { mage: ['chainLightning'], trickster: ['fireball'], warrior: ['frostNova'] },
    5: { mage: ['smokeScreen'], trickster: ['lightning'], warrior: ['arcaneBolt'] },
  },
  CREATURES: {
    goblin: { name: 'Гоблин', hp: 22, mp: 4, str: 3, dex: 3, int: 1, ai: 'melee', xp: 12, attack: 5, reach: 1, color: '#7fae4a', spells: [], height: 'GOBLIN' },
    archer: { name: 'Стрелок', hp: 18, mp: 6, str: 2, dex: 4, int: 2, ai: 'ranged', xp: 14, attack: 4, reach: 4, color: '#b07a3a', spells: [], height: 'HUMAN' },
    brute: { name: 'Дикарь', hp: 40, mp: 0, str: 5, dex: 2, int: 1, ai: 'melee', xp: 26, attack: 8, reach: 1, color: '#8a5a3a', spells: [], height: 'BRUTE' },
    mage_foe: { name: 'Чернокнижник', hp: 26, mp: 18, str: 1, dex: 2, int: 4, ai: 'caster', xp: 28, attack: 5, reach: 5, color: '#6a4a8a', spells: ['fireball', 'lightning'], height: 'HUMAN' },
    slime: { name: 'Слизень', hp: 24, mp: 0, str: 2, dex: 1, int: 0, ai: 'melee', xp: 10, attack: 3, reach: 1, color: '#6abf8a', spells: [], height: 'SLIME', onDeath: { field: 'water', radius: 1 }, statuses: ['poison'] },
    fire_elemental: { name: 'Огненный элементаль', hp: 22, mp: 0, str: 3, dex: 3, int: 3, ai: 'melee', xp: 0, attack: 5, reach: 1, color: '#ff6a2b', spells: [], height: 'ELEMENTAL', isSummon: true, onHitField: { el: 'fire', turns: 2, radius: 0 }, onDeath: { field: 'fire', radius: 1 } },
    water_elemental: { name: 'Водяной элементаль', hp: 26, mp: 0, str: 2, dex: 3, int: 3, ai: 'melee', xp: 0, attack: 4, reach: 1, color: '#2f8fff', spells: [], height: 'ELEMENTAL', isSummon: true, onHitField: { el: 'water', turns: 3, radius: 1 }, onDeath: { field: 'water', radius: 1 } },
    poison_elemental: { name: 'Ядовитый элементаль', hp: 22, mp: 0, str: 2, dex: 4, int: 3, ai: 'melee', xp: 0, attack: 4, reach: 1, color: '#7ee063', spells: [], height: 'ELEMENTAL', isSummon: true, onHitField: { el: 'poison', turns: 3, radius: 0 }, onDeath: { field: 'poison', radius: 1 } },
  },
  STARTER_MAP: [
    '11111111111111111111',
    '1..................1',
    '1..44..22..33......1',
    '1..44....22.33.....1',
    '1..................1',
    '1.....5.....4......1',
    '1..................1',
    '1..6....5.....6....1',
    '1..................1',
    '1....77..33..22....1', // лед на воде
    '1....88..33..22....1', // мост через воду
    '1..................1',
    '1..................1',
    '11111111111111111111',
  ],
};

function generate() {
  const meta = JSON.parse(readFileSync(META_PATH, 'utf8'));
  const out = [];
  out.push(
    '// =============================================================',
    '// DivOS — конфигурация игровой системы (СГЕНЕРИРОВАНО tools/gen-config.mjs)',
    '//',
    '// НЕ ПРАВИТЬ РУКАМИ: карточки ELEMENTS/COMBOS/TILES/STATUSES/SPELLS',
    '// генерируются из test/fixtures/golden-meta.json (≡ DivOS.Core.Config).',
    '// Порядок изменения: Config.cs → MetaGoldenTests (обновить фикстуру) →',
    '// node tools/gen-config.mjs. Проверка актуальности — tools/gen-config.mjs --check.',
    '//',
    '// ФАЗА B «Единый рантайм-источник»: этот файл — HEADLESS-ФИКСТУРА тестов и',
    '// ЯВНЫЙ ФОЛБЭК носителей при недошедшей мете (parity-тест гарантирует, что',
    '// копия ≡ golden-meta.json ≡ мете ядра). Живой режим читает мету снапшота.',
    '// Новый импорт config.js в рантайм-модуле = красный test/import_lint.test.mjs.',
    '// =============================================================',
    "import { ACTOR_HEIGHT } from './scale.js';",
    '',
    `export const MAP_W = ${STATIC.MAP_W};`,
    `export const MAP_H = ${STATIC.MAP_H};`,
    `export const ISO_TILE_W = ${STATIC.ISO_TILE_W};`,
    `export const ISO_TILE_H = ${STATIC.ISO_TILE_H};`,
    '',
    '// ---- Слэм (удар об препятствие при отбрасывании) ------------',
    `export const SLAM = { DMG_PER_CELL: ${STATIC.SLAM.DMG_PER_CELL}, TILE_DMG_PER_CELL: ${STATIC.SLAM.TILE_DMG_PER_CELL}, STUN_MIN_REMAINING: ${STATIC.SLAM.STUN_MIN_REMAINING}, TIP_RAD: ${STATIC.SLAM.TIP_RAD} };`,
    '',
    '// ---- Стихии ------------------------------------------------',
    dictBlock('ELEMENTS', Object.entries(meta.elements).map(([k, e]) => [k, lit({ id: k, name: e.name, color: e.color, glow: e.glow })])),
    '',
    '// ---- Погода и ветер (экологическая физика) -------------------',
    dictBlock('WEATHER', Object.entries(STATIC.WEATHER).map(([k, v]) => [k, lit(v)])),
    '',
    'export const WIND_DIRS = [',
    ...STATIC.WIND_DIRS.map((w) => `  ${lit(w)},`),
    '];',
    '',
    '// ---- Комбинации стихий (ядро «физики», как в DOS2) -----------',
    '// a + b -> результат; порядок не важен (нормализуем comboKey).',
    dictBlock('COMBOS', Object.entries(meta.combos).map(([k, c]) => [q(k), lit(c)])),
    '',
    '// Нормализуем ключи: "fire+water" === "water+fire"',
    'export function comboKey(a, b) {',
    '  const p = [a, b].sort();',
    "  return p[0] + '+' + p[1];",
    '}',
    '',
    'export function getCombo(a, b) {',
    '  if (!a || !b || a === b) return null;',
    '  return COMBOS[comboKey(a, b)] || null;',
    '}',
    '',
    '// ---- Типы ходов (карточки сущностей) ------------------------',
    dictBlock('TILES', TILE_KEYS.map((key, id) => [key, lit(meta.tiles[String(id)])])),
    '',
    '// ---- Состояния (станы) -----------------------------------',
    dictBlock('STATUSES', Object.entries(meta.statuses).map(([k, v]) => [k, lit(v)])),
    '',
    '// ---- Заклинания -------------------------------------------',
    '// shape: self | point | line | cone | zone; delivery: projectile | null',
    dictBlock('SPELLS', Object.entries(meta.spells).map(([k, v]) => [k, lit(v)])),
    '',
    '// ---- Классы героев ------------------------------------------',
    dictBlock('CLASSES', Object.entries(STATIC.CLASSES).map(([k, v]) => [k, lit(v)])),
    '',
    '// Заклинания, доступные при уровне (добавляются к изначальным)',
    dictBlock('LEARN_AT_LEVEL', Object.entries(STATIC.LEARN_AT_LEVEL).map(([k, v]) => [k, lit(v)])),
    '',
    '// ---- Существа ----------------------------------------------',
    dictBlock('CREATURES', Object.entries(STATIC.CREATURES).map(([k, c]) => {
      const { height, ...rest } = c;
      return [k, lit(rest).replace(/ \}$/, `, heightM: ACTOR_HEIGHT.${height} }`)];
    })),
    '',
    '// ---- Состав карты (для первой миссии) ----------------------',
    '// 0 floor, 1 stone, 2 water, 3 oil, 4 crate, 5 barrel, 6 bush, 7 ice, 8 bridge, 9 crystal',
    'export const STARTER_MAP = [',
    ...STATIC.STARTER_MAP.map((row) => `  ${q(row)},`),
    '];',
    '',
  );
  return out.join('\n');
}

const next = generate();
if (process.argv.includes('--check')) {
  const cur = readFileSync(OUT_PATH, 'utf8');
  if (cur !== next) {
    console.error('js/config.js устарел — запусти: node tools/gen-config.mjs');
    process.exit(1);
  }
  console.log('js/config.js актуален (≡ tools/gen-config.mjs)');
} else {
  writeFileSync(OUT_PATH, next);
  console.log(`js/config.js сгенерирован: ${next.split('\n').length} строк`);
}
