// =============================================================
// DivOS — конфигурация игровой системы
// Элементы, комбинации стихий, заклинания, типы ходов, существа
//
// ФАЗА B «Единый рантайм-источник» (docs/entity-cards.md, PR-C): этот файл
// НЕ рантайм-источник живого режима. Он остаётся:
//   (а) HEADLESS-ФИКСТУРОЙ тестов (JS-ядро actors/combat/physics/dm/world),
//   (б) ЯВНЫМ ФОЛБЭКОМ носителей при недошедшей мете (ui/view3d/debris/
//       propFootprint — ветки помечены; parity-тест гарантирует, что копия
//       ≡ golden-meta.json ≡ мете ядра).
// Живой режим читает пер-типное поведение из меты снапшота (bridge.meta →
// mirror). Новый импорт config.js в рантайм-модуле = красный
// test/import_lint.test.mjs.
// =============================================================
import { ACTOR_HEIGHT, TILE_STAND, TILE_TOPS, FLOOR_TOP_M, CRATE_MESH_BEVEL_M } from './scale.js';

// ---- Размер карты и изометрия -------------------------------
export const MAP_W = 20;
export const MAP_H = 14;
export const ISO_TILE_W = 64; // ширина ромба в пикселях
export const ISO_TILE_H = 32; // высота ромба в пикселях

// ---- Слэм (удар об препятствие при отбрасывании) ------------
// Универсально для ВСЕХ толчков (телекинез, взрыв, вихрь): актёр, врезавшийся
// в стену/ящик/другого актёра, получает урон от «непройденного» импульса.
// Чем меньше клеток он прошёл до столкновения, тем жёстче удар.
export const SLAM = {
  DMG_PER_CELL: 4,         // урон актёру за каждую «непройденную» клетку импульса
  TILE_DMG_PER_CELL: 7,    // урон хрупкому предмету (ящик/бочка) за клетку импульса
  STUN_MIN_REMAINING: 2,   // при каком остатке импульса накладывать стан (контроль)
  TIP_RAD: Math.PI * 0.45, // наклон модели при анимации «свалился»
};

// ---- Стихии ------------------------------------------------
export const ELEMENTS = {
  fire:       { id: 'fire',       name: 'Огонь',  color: '#ff6a2b', glow: '#ffb347' },
  water:      { id: 'water',      name: 'Вода',   color: '#2f8fff', glow: '#8fd0ff' },
  electricity:{ id: 'electricity',name: 'Эл.',    color: '#ffe45e', glow: '#fff7b0' },
  earth:      { id: 'earth',      name: 'Земля',  color: '#c08a4a', glow: '#e0bd86' },
  air:        { id: 'air',        name: 'Воздух', color: '#9fe8ff', glow: '#d9f7ff' },
  poison:     { id: 'poison',     name: 'Яд',     color: '#7ee063', glow: '#c2ff9c' },
  oil:        { id: 'oil',        name: 'Нефть', color: '#4a4a55', glow: '#7a7a88' },
  ice:        { id: 'ice',        name: 'Лед',    color: '#a9e4ff', glow: '#e6f8ff' },
  arcane:     { id: 'arcane',     name: 'Магия',  color: '#c46bff', glow: '#e8b3ff' },
  lava:       { id: 'lava',       name: 'Лава',   color: '#ff4518', glow: '#ff944d' },
  gravity:    { id: 'gravity',    name: 'Гравитация', color: '#9b7cff', glow: '#d4c4ff' },
};

// ---- Погода и ветер (экологическая физика) -------------------
export const WEATHER = {
  clear:   { id: 'clear',   name: 'Ясно',   icon: '☀️', desc: 'Спокойный воздух — стихии действуют стандартно.' },
  rain:    { id: 'rain',    name: 'Дождь',  icon: '🌧', desc: 'Наполняет клетки водой и тушит слабый огонь.' },
  storm:   { id: 'storm',   name: 'Гроза',  icon: '⛈', desc: 'Бьёт молнией по мокрым клеткам и лужам.' },
  drought: { id: 'drought', name: 'Жара',   icon: '🔥', desc: 'Поджигает сухие кусты и нефть, усиливает пламя.' },
  fog:     { id: 'fog',     name: 'Туман',  icon: '🌫', desc: 'Окутывает часть поля туманом, перекрывая обзор.' },
  snow:    { id: 'snow',    name: 'Снег',   icon: '❄️', desc: 'Превращает лужи в лёд и охлаждает поле.' },
};

export const WIND_DIRS = [
  { dx: 1,  dy: 0,  name: 'Восток', arrow: '→' },
  { dx: 0,  dy: 1,  name: 'Юг',     arrow: '↓' },
  { dx: -1, dy: 0,  name: 'Запад',  arrow: '←' },
  { dx: 0,  dy: -1, name: 'Север',  arrow: '↑' },
];

// ---- Комбинации стихий (ядро «физики», как в DOS2) -----------
// a + b -> результат. Порядок не важен (нормализуем).
// eff: эффекты на клетках, dmg: урон по зоне, aoe: радиус
//
// Пояснения к полям:
//   field      — стихия, которую оставляет на поверхность
//   dmg        — {el, mul} базовый урон (mul относится к мощности заклинания)
//   aoe        — радиус поражения в клетках (от точки влияния)
//   chain      — число цепочек (для молнии)
//   statuses   — применить состоянию врагам в зоне
//   obscure    — перекрывает обзор (пар, туман)
//   fireBoost  — следующий огонь в этой зоне бьёт вдвое, комбо заново не запускается
//   slow / freeze / dot / explode / push
export const COMBOS = {
  'fire+water': {
    name: 'Пар',
    color: '#cfe9ff',
    field: 'water', obscure: true, fireBoost: true, aoe: 1,
    dmg: { el: 'fire', mul: 0.3 },
    desc: 'Горящая вода испаряется: в облаке пары огонь бьёт в два раза сильнее, но видимость падает.',
  },
  'fire+oil': {
    name: 'Взрыв',
    color: '#ffb347',
    field: 'fire', aoe: 2, explode: true, push: true,
    dmg: { el: 'fire', mul: 1.4 },
    desc: 'Нефть вспыхивает: мощный взрыв с отбрасыванием и онемением.',
  },
  'electricity+water': {
    name: 'Молния',
    color: '#fff7b0',
    chain: 3, aoe: 0,
    dmg: { el: 'electricity', mul: 1.0 },
    statuses: ['stun'],
    desc: 'Ток разбегается по луже и цепью бьёт ближайших врагов, оглушая их.',
  },
  'fire+poison': {
    name: 'Токсичное облако',
    color: '#a8e86a',
    field: 'poison', dot: 'poison', aoe: 1,
    dmg: { el: 'poison', mul: 0.35 },
    desc: 'Яд сгорает и превращается в смертельное облако, которое медленно губит тех, кто внутри.',
  },
  'earth+water': {
    name: 'Грязь',
    color: '#7a5a33',
    field: 'earth', slow: true, aoe: 1,
    dmg: { el: 'earth', mul: 0.25 },
    desc: 'Грязное дно замедляет всех, кто по нему ступает.',
  },
  'earth+fire': {
    name: 'Лава',
    color: '#ff5a1f',
    field: 'fire', dot: 'burn', lava: true, aoe: 1,
    dmg: { el: 'fire', mul: 0.6 },
    statuses: ['burn'],
    desc: 'Раскалённая земля горит годами: по ней идти — значит гореть.',
  },
  'ice+water': {
    name: 'Ледяная корка',
    color: '#d8f2ff',
    field: 'ice', freeze: 0.5, aoe: 1,
    dmg: { el: 'ice', mul: 0.4 },
    statuses: ['freeze'],
    desc: 'Вода замерзает: враги на льду могут оказаться в ледяном плену.',
  },
  'electricity+oil': {
    name: 'Взрыв',
    color: '#ffe45e',
    field: 'fire', aoe: 2, explode: true, push: true,
    dmg: { el: 'electricity', mul: 1.3 },
    desc: 'Электричество по нефтяной луже — чистая физика: шаровая молния и взрыв.',
  },
  'air+water': {
    name: 'Туман',
    color: '#dfeaff',
    field: 'water', obscure: true, aoe: 1,
    dmg: { el: 'air', mul: 0.2 },
    desc: 'Воздух с мокрым паром сгущается в туман, скрывающий всё внутри.',
  },
  'air+earth': {
    name: 'Пыльный вихрь',
    color: '#e8d3a8',
    field: 'air', obscure: true, push: true, aoe: 1,
    dmg: { el: 'earth', mul: 0.45 },
    desc: 'Ветер поднимает пыль и бурю, отбрасывая врагов и перекрывая обзор.',
  },
  'fire+ice': {
    name: 'Паровый лёд',
    color: '#b8e8ff',
    field: 'ice', aoe: 1, slow: true, fireBoost: true,
    dmg: { el: 'fire', mul: 0.6 },
    desc: 'Лед испаряется с дымом: зона замедлена, а огонь в ней бьёт сильнее.',
  },
};

// Нормализуем ключи: "fire+water" === "water+fire"
export function comboKey(a, b) {
  const parts = [a, b].sort();
  return parts[0] + '+' + parts[1];
}

export function getCombo(a, b) {
  if (!a || !b) return null;
  if (a === b) return null; // однородное наложение — без комбо
  return COMBOS[comboKey(a, b)] || null;
}

// ---- Типы ходов -------------------------------------------
export const TILES = {
  FLOOR:  { id: 0, name: 'Земля',    color: '#5d6b47', topM: TILE_TOPS.FLOOR,  solid: false },
  STONE:  { id: 1, name: 'Камень',   color: '#6b6f78', topM: TILE_TOPS.STONE,   solid: true,
    footShape: 'roundRect', footHalfW: 0.48, footHalfH: 0.48, footCornerR: 0.03, platformShape: 'roundRect', platformHalfW: 0.44, platformHalfH: 0.44, platformCornerR: 0.02 },
  WATER:  { id: 2, name: 'Вода',     color: '#1c5fa8', topM: TILE_TOPS.WATER,   solid: false, element: 'water' },
  OIL:    { id: 3, name: 'Нефть',    color: '#33333c', topM: TILE_TOPS.OIL,     solid: false, element: 'oil', fuel: true   },
  // Карточка сущности (docs/entity-cards.md): пер-типное поведение — данные.
  // Золотые значения прежних if-таблиц (footprint/debris/bodySpec) перенесены
  // сюда; рантайм в игре получает их из меты ЯДРА (TileMetaDto), config.js —
  // базовая копия для headless-режима.
  CRATE:  { id: 4, name: 'Ящик',     color: '#a9793f', topM: TILE_TOPS.CRATE,  standM: TILE_STAND.CRATE,  solid: true, jumpable: true, destructible: true, hp: 30, flammable: true, element: null,
    // Формула крыши (вычислена при регистрации; см. Config.cs CRATE):
    platformM: FLOOR_TOP_M + TILE_TOPS.CRATE * 0.9 + CRATE_MESH_BEVEL_M,
    sceneObject: true, model: 'crate', movable: true, footShape: 'roundRect', footHalfW: 0.43, footHalfH: 0.43, footCornerR: 0.04, platformShape: 'roundRect', platformHalfW: 0.43, platformHalfH: 0.43, platformCornerR: 0.05, staticHalfX: 0.43, staticHalfY: 0.4, staticHalfZ: 0.43, body: { shape: 'box', half: 0.4, mass: 40, flightImpact: 'damp' }, cutTopM: 0.4, cutHp: 15 },
  BARREL: { id: 5, name: 'Бочка',    color: '#7a5230', topM: TILE_TOPS.BARREL, standM: TILE_STAND.BARREL, solid: true, jumpable: true, destructible: true, hp: 20, flammable: true, element: 'oil', explodes: true,
    // Формула крыши: полная высота меша над полом.
    platformM: FLOOR_TOP_M + TILE_TOPS.BARREL,
    sceneObject: true, model: 'barrel', movable: true, footShape: 'circle', footR: 0.38, platformShape: 'circle', platformR: 0.34, staticHalfX: 0.36, staticHalfY: 0.525, staticHalfZ: 0.36, body: { shape: 'sphere', half: 0.38, mass: 60, flightImpact: 'bounce' } },
  BUSH:   { id: 6, name: 'Куст',     color: '#3c5a2a', topM: TILE_TOPS.BUSH,   solid: false, destructible: true, hp: 12, flammable: true, element: null, model: 'bush', fuel: true, sceneObject: true },
  ICE:    { id: 7, name: 'Лед',      color: '#bfe8ff', topM: TILE_TOPS.ICE,     solid: false, meltable: true, element: 'ice' },
  BRIDGE: { id: 8, name: 'Мост',     color: '#8a6a3a', topM: TILE_TOPS.BRIDGE, standM: TILE_STAND.BRIDGE, solid: false, destructible: true, hp: 40, element: null },
  CRYSTAL:{ id: 9, name: 'Кристалл', color: '#7a5cc4', topM: TILE_TOPS.CRYSTAL, standM: TILE_STAND.CRYSTAL, solid: true, jumpable: true, element: 'arcane',
    sceneObject: true, model: 'crystal', footShape: 'roundRect', footHalfW: 0.34, footHalfH: 0.34, footCornerR: 0.08, platformShape: 'roundRect', platformHalfW: 0.32, platformHalfH: 0.32, platformCornerR: 0.08, staticHalfX: 0.34, staticHalfY: 0.5, staticHalfZ: 0.34 },
  LOW_WALL:{ id: 10, name: 'Невысокая стена', color: '#8b7355', topM: TILE_TOPS.LOW_WALL, standM: TILE_STAND.LOW_WALL, solid: true, destructible: true, hp: 50, model: 'lowWall', cutTopM: 0.65, cutHp: 25 },
  LOW_WALL_TALL:{ id: 11, name: 'Невысокая стена (1,8 м)', color: '#7a6a52', topM: TILE_TOPS.LOW_WALL_TALL, standM: TILE_STAND.LOW_WALL_TALL, solid: true, destructible: true, hp: 60, model: 'lowWall', cutTopM: 0.9, cutHp: 30 },
};

// Фаза B «Единый рантайм-источник» (docs/entity-cards.md, PR-A): в config.js
// ПЕРЕЧИСЛЕНЫ дефолты полей C#-карточки (TileDef/PropBodyCard, Config.cs) —
// fallback-копия строго равна мете ядра (golden-meta.json), parity-тест
// сравнивает ПО КАЖДОМУ ПОЛЮ без допущений. Значения карточек не меняются:
// заполняются только пропуски.
const TILE_CORE_DEFAULTS = {
  solid: false, jumpable: false, destructible: false, flammable: false, explodes: false, meltable: false,
  hp: 0, element: null, standM: null, movable: false, platformM: null, fuel: false, sceneObject: false,
  model: '', footShape: null,
  footR: 0.5, footHalfW: 0.5, footHalfH: 0.5, footCornerR: 0.05,
  platformShape: null, platformR: 0.41, platformHalfW: 0.41, platformHalfH: 0.41, platformCornerR: 0.05,
  staticHalfX: null, staticHalfY: null, staticHalfZ: null,
  cutTopM: null, cutHp: null, body: null,
};
for (const card of Object.values(TILES)) {
  for (const [k, v] of Object.entries(TILE_CORE_DEFAULTS)) if (card[k] === undefined) card[k] = v;
}

// ---- Состояния (станы) -----------------------------------
export const STATUSES = {
  burn:   { name: 'Горение',   color: '#ff6a2b', tick: true,  dmg: 0.25, el: 'fire' },
  poison: { name: 'Отравление', color: '#7ee063', tick: true,  dmg: 0.22, el: 'poison' },
  stun:   { name: 'Оглушение', color: '#ffe45e', skip: true },
  freeze: { name: 'Ледяной плен', color: '#a9e4ff', skip: true },
  slow:   { name: 'Замедление', color: '#9fe8ff', mod: 'slow' },
};

// Фаза B (PR-D): дефолты whitelist-полей C#-карточек Combo/ComboDmg/StatusDef
// (Config.cs) — strict-parity с golden-meta.json без допущений.
const COMBO_CORE_DEFAULTS = {
  field: null, dmg: null, aoe: 0, chain: 0, statuses: null,
  obscure: false, fireBoost: false, slow: false, freeze: 0, dot: null,
  explode: false, push: false, lava: false, desc: null,
};
for (const c of Object.values(COMBOS)) {
  for (const [k, v] of Object.entries(COMBO_CORE_DEFAULTS)) if (c[k] === undefined) c[k] = v;
  if (c.dmg && c.dmg.el === undefined) c.dmg.el = null;
}
const STATUS_CORE_DEFAULTS = { tick: false, dmg: 0, el: null, skip: false, mod: null };
for (const st of Object.values(STATUSES)) {
  for (const [k, v] of Object.entries(STATUS_CORE_DEFAULTS)) if (st[k] === undefined) st[k] = v;
}

// ---- Заклинания -------------------------------------------
// shape: self | point | line | cone | zone
// delivery: нет поля — удар сразу по всем клеткам формы.
//           'projectile' — Combat.deliverProjectile, рецепт в docs/game-logic.md
// cost: ap, mp на самом заклинании
// power: масштабируемый урон (урон = power * comboMul)
export const SPELLS = {
  fireball: {
    id: 'fireball', name: 'Огненный шар', element: 'fire', shape: 'zone',
    ap: 1, mp: 8, range: 6, radius: 2, power: 2.2,
    delivery: 'projectile',
    desc: 'Летящий шар, взрыв пламени на 2 клетки вокруг цели.',
  },
  flameWall: {
    id: 'flameWall', name: 'Стена огня', element: 'fire', shape: 'line',
    ap: 2, mp: 14, range: 5, length: 4, power: 1.4,
    leavesField: 'fire', fieldTurns: 3,
    desc: 'Строит стену огня на 4 клетки. Горит несколько раундов.',
  },
  iceSpear: {
    id: 'iceSpear', name: 'Ледяные копья', element: 'ice', shape: 'line',
    ap: 1, mp: 8, range: 6, length: 4, power: 2.0,
    desc: 'Холодный луч по прямой, замедляет попавших.',
    statuses: ['slow'],
  },
  frostNova: {
    id: 'frostNova', name: 'Морозный шторм', element: 'ice', shape: 'zone',
    ap: 2, mp: 16, range: 5, radius: 3, power: 1.8,
    desc: 'Вымораживает всех в радиусе 3.',
    statuses: ['freeze'],
  },
  lightning: {
    id: 'lightning', name: 'Молния', element: 'electricity', shape: 'line',
    ap: 1, mp: 9, range: 7, length: 5, power: 2.4,
    desc: 'Цепной разряд по прямой.',
  },
  chainLightning: {
    id: 'chainLightning', name: 'Цепная молния', element: 'electricity', shape: 'point',
    ap: 2, mp: 18, range: 6, radius: 0, power: 1.9, chain: 3,
    desc: 'Бьёт 3 самых близких врага, перескоки через воду увеличат урон.',
    statuses: ['stun'],
  },
  createWater: {
    id: 'createWater', name: 'Создать воду', element: 'water', shape: 'zone',
    ap: 1, mp: 6, range: 6, radius: 2, power: 0,
    leavesField: 'water', fieldTurns: 4,
    desc: 'Вызывает лужу воды — основа для комбинаций.',
  },
  mud: {
    id: 'mud', name: 'Земляной груз', element: 'earth', shape: 'zone',
    ap: 1, mp: 8, range: 6, radius: 2, power: 1.0,
    leavesField: 'earth', fieldTurns: 3, slow: true,
    desc: 'Грязная лужа замедляет врагов.',
    statuses: ['slow'],
  },
  stoneSpike: {
    id: 'stoneSpike', name: 'Каменный столб', element: 'earth', shape: 'zone',
    ap: 2, mp: 14, range: 5, radius: 2, power: 2.3,
    desc: 'Каменный столб из-под земли ломает хрупкие ящики.',
    statuses: [],
  },
  poisonCloud: {
    id: 'poisonCloud', name: 'Ядовитое облако', element: 'poison', shape: 'zone',
    ap: 1, mp: 10, range: 5, radius: 2, power: 0.5,
    leavesField: 'poison', fieldTurns: 3, dot: 'poison',
    desc: 'Облако яда медленно, но верно убивает.',
  },
  oilSlick: {
    id: 'oilSlick', name: 'Нефтяная лужа', element: 'oil', shape: 'zone',
    ap: 1, mp: 7, range: 6, radius: 2, power: 0,
    leavesField: 'oil', fieldTurns: 4,
    desc: 'Готовая подставка под огненный шар.',
  },
  whirlwind: {
    id: 'whirlwind', name: 'Вихрь', element: 'air', shape: 'zone',
    ap: 2, mp: 12, range: 4, radius: 2, power: 1.2,
    desc: 'Смещает врагов и вещи в центр зоны.',
    push: true,
  },
  arcaneBolt: {
    id: 'arcaneBolt', name: 'Магический снаряд', element: 'arcane', shape: 'line',
    ap: 1, mp: 8, range: 7, length: 5, power: 2.1,
    desc: 'Прямой удар чистой магией. Игнорирует укрытия.',
  },
  throwingKnife: {
    id: 'throwingKnife', name: 'Метательный нож', element: 'physical', shape: 'line',
    delivery: 'projectile',
    ap: 1, mp: 0, range: 6, length: 6, power: 2.0,
    desc: 'Летит по прямой и бьёт первую цель или препятствие.',
  },
  relocate: {
    id: 'relocate', name: 'Перестановка', element: null, shape: 'relocate',
    ap: 1, mp: 6, range: 9, power: 0,
    desc: 'Переставляет ящик или бочку в любую точку сферы 9 м от места взятия: мышь — горизонталь, Q/E — высота. Отпущенный в воздухе предмет честно падает.',
  },
  telekinesis: {
    id: 'telekinesis', name: 'Телекинетика', element: null, shape: 'point',
    ap: 1, mp: 6, range: 5, power: 0,
    desc: 'Сдвигает врага, ящик или бочку на 2 клетки в сторону.',
    push: true, pushForce: 2,
  },
  smokeScreen: {
    id: 'smokeScreen', name: 'Завеса дыма', element: 'air', shape: 'zone',
    ap: 1, mp: 8, range: 5, radius: 2, power: 0,
    leavesField: 'water', fieldTurns: 3, obscure: true,
    desc: 'Туман скрывает перемещения.',
  },
  gravityZone: {
    id: 'gravityZone', name: 'Поле гравитации', element: 'arcane', shape: 'zone',
    ap: 1, mp: 12, range: 7, radius: 2, power: 0,
    leavesField: 'gravity', fieldTurns: 8, gravityScale: 0.35,
    desc: 'Зона с пониженной g (0.35×): пропы и прыжки ведут себя легче.',
  },
  reverseGravity: {
    id: 'reverseGravity', name: 'Перевёрнутая g', element: 'arcane', shape: 'zone',
    ap: 2, mp: 14, range: 6, radius: 2, power: 0,
    leavesField: 'gravity', fieldTurns: 5, gravityScale: -1.0,
    desc: 'Зона с гравитацией вверх: предметы отрываются от земли.',
  },
  summonFire: {
    id: 'summonFire', name: 'Призыв: Огненный', element: 'fire', shape: 'point',
    ap: 1, mp: 10, range: 4, power: 0, summon: 'fire_elemental',
    desc: 'Призывает огненного элементаля-союзника. При ударе и смерти поджигает клетки.',
  },
  summonWater: {
    id: 'summonWater', name: 'Призыв: Водяной', element: 'water', shape: 'point',
    ap: 1, mp: 10, range: 4, power: 0, summon: 'water_elemental',
    desc: 'Призывает водяного элементаля-союзника. Оставляет лужи воды при ударе и смерти.',
  },
  summonPoison: {
    id: 'summonPoison', name: 'Призыв: Ядовитый', element: 'poison', shape: 'point',
    ap: 1, mp: 10, range: 4, power: 0, summon: 'poison_elemental',
    desc: 'Призывает ядовитого элементаля-союзника. Создаёт ядовитое облако при ударе и смерти.',
  },
};

// Фаза B (PR-A): дефолты whitelist-полей C#-карточки заклинания (Spell,
// Config.cs) — strict-parity с golden-meta.json без допущений.
const SPELL_CORE_DEFAULTS = {
  desc: null, element: null, shape: null, delivery: null,
  ap: 0, mp: 0, range: 0, radius: 0, length: 0, angle: 0,
};
for (const s of Object.values(SPELLS)) {
  for (const [k, v] of Object.entries(SPELL_CORE_DEFAULTS)) if (s[k] === undefined) s[k] = v;
}

// ---- Классы героев ------------------------------------------
export const CLASSES = {
  warrior: {
    name: 'Воин',
    hp: 46, mp: 8, str: 4, dex: 2, int: 1,
    proficiency: 'physical',
    spells: ['throwingKnife', 'flameWall', 'telekinesis', 'relocate', 'summonWater'],
    startItems: { potion: 2 },
    desc: 'Брона, меч и толстая броня. Низкая магия, но выживаемость.',
  },
  mage: {
    name: 'Маг',
    hp: 28, mp: 22, str: 1, dex: 2, int: 5,
    proficiency: 'arcane',
    spells: ['fireball', 'createWater', 'lightning', 'arcaneBolt', 'throwingKnife', 'relocate', 'gravityZone', 'reverseGravity', 'summonFire'],
    startItems: { potion: 1 },
    desc: 'Полный спектр стихий. Слаб физически, но разрушителен.',
  },
  trickster: {
    name: 'Трикстер',
    hp: 34, mp: 15, str: 3, dex: 4, int: 3,
    proficiency: 'mixed',
    spells: ['throwingKnife', 'oilSlick', 'whirlwind', 'poisonCloud', 'telekinesis', 'relocate', 'summonPoison'],
    startItems: { potion: 2 },
    desc: 'Контроль поля: нефть, ветер, облака. Задаёт условия для комбо.',
  },
};

// Заклинания, доступные при уровне (добавляются к изначальным)
export const LEARN_AT_LEVEL = {
  2: { mage: ['iceSpear'], trickster: ['mud'], warrior: ['flameWall'] },
  3: { mage: ['frostNova', 'summonWater'], trickster: ['frostNova', 'summonFire'], warrior: ['mud'] },
  4: { mage: ['chainLightning'], trickster: ['fireball'], warrior: ['frostNova'] },
  5: { mage: ['smokeScreen'], trickster: ['lightning'], warrior: ['arcaneBolt'] },
};

// ---- Существа ----------------------------------------------
export const CREATURES = {
  goblin: {
    name: 'Гоблин', hp: 22, mp: 4, str: 3, dex: 3, int: 1,
    ai: 'melee', xp: 12, attack: 5, reach: 1, color: '#7fae4a',
    spells: [], heightM: ACTOR_HEIGHT.GOBLIN,
  },
  archer: {
    name: 'Стрелок', hp: 18, mp: 6, str: 2, dex: 4, int: 2,
    ai: 'ranged', xp: 14, attack: 4, reach: 4, color: '#b07a3a',
    spells: [], heightM: ACTOR_HEIGHT.HUMAN,
  },
  brute: {
    name: 'Дикарь', hp: 40, mp: 0, str: 5, dex: 2, int: 1,
    ai: 'melee', xp: 26, attack: 8, reach: 1, color: '#8a5a3a',
    spells: [], heightM: ACTOR_HEIGHT.BRUTE,
  },
  mage_foe: {
    name: 'Чернокнижник', hp: 26, mp: 18, str: 1, dex: 2, int: 4,
    ai: 'caster', xp: 28, attack: 5, reach: 5, color: '#6a4a8a',
    spells: ['fireball', 'lightning'], heightM: ACTOR_HEIGHT.HUMAN,
  },
  slime: {
    name: 'Слизень', hp: 24, mp: 0, str: 2, dex: 1, int: 0,
    ai: 'melee', xp: 10, attack: 3, reach: 1, color: '#6abf8a',
    spells: [], heightM: ACTOR_HEIGHT.SLIME, onDeath: { field: 'water', radius: 1 },
    statuses: ['poison'],
  },
  fire_elemental: {
    name: 'Огненный элементаль', hp: 22, mp: 0, str: 3, dex: 3, int: 3,
    ai: 'melee', xp: 0, attack: 5, reach: 1, color: '#ff6a2b',
    spells: [], heightM: ACTOR_HEIGHT.ELEMENTAL, isSummon: true,
    onHitField: { el: 'fire', turns: 2, radius: 0 },
    onDeath: { field: 'fire', radius: 1 },
  },
  water_elemental: {
    name: 'Водяной элементаль', hp: 26, mp: 0, str: 2, dex: 3, int: 3,
    ai: 'melee', xp: 0, attack: 4, reach: 1, color: '#2f8fff',
    spells: [], heightM: ACTOR_HEIGHT.ELEMENTAL, isSummon: true,
    onHitField: { el: 'water', turns: 3, radius: 1 },
    onDeath: { field: 'water', radius: 1 },
  },
  poison_elemental: {
    name: 'Ядовитый элементаль', hp: 22, mp: 0, str: 2, dex: 4, int: 3,
    ai: 'melee', xp: 0, attack: 4, reach: 1, color: '#7ee063',
    spells: [], heightM: ACTOR_HEIGHT.ELEMENTAL, isSummon: true,
    onHitField: { el: 'poison', turns: 3, radius: 0 },
    onDeath: { field: 'poison', radius: 1 },
  },
};

// ---- Состав карты (для первой миссии) ----------------------
// 0 floor, 1 stone, 2 water, 3 oil, 4 crate, 5 barrel, 6 bush, 7 ice, 8 bridge, 9 crystal
export const STARTER_MAP = [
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
];
