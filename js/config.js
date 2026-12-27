// =============================================================
// DivOS — конфигурация игровой системы (СГЕНЕРИРОВАНО tools/gen-config.mjs)
//
// НЕ ПРАВИТЬ РУКАМИ: карточки ELEMENTS/COMBOS/TILES/STATUSES/SPELLS
// генерируются из test/fixtures/golden-meta.json (≡ DivOS.Core.Config).
// Порядок изменения: Config.cs → MetaGoldenTests (обновить фикстуру) →
// node tools/gen-config.mjs. Проверка актуальности — tools/gen-config.mjs --check.
//
// ФАЗА B «Единый рантайм-источник»: этот файл — HEADLESS-ФИКСТУРА тестов и
// ЯВНЫЙ ФОЛБЭК носителей при недошедшей мете (parity-тест гарантирует, что
// копия ≡ golden-meta.json ≡ мете ядра). Живой режим читает мету снапшота.
// Новый импорт config.js в рантайм-модуле = красный test/import_lint.test.mjs.
// =============================================================
import { ACTOR_HEIGHT } from './scale.js';

export const MAP_W = 20;
export const MAP_H = 14;
export const ISO_TILE_W = 64;
export const ISO_TILE_H = 32;

// ---- Слэм (удар об препятствие при отбрасывании) ------------
export const SLAM = { DMG_PER_CELL: 4, TILE_DMG_PER_CELL: 7, STUN_MIN_REMAINING: 2, TIP_RAD: Math.PI * 0.45 };

// ---- Стихии ------------------------------------------------
export const ELEMENTS = {
  fire: { id: 'fire', name: 'Огонь', color: '#ff6a2b', glow: '#ffb347' },
  water: { id: 'water', name: 'Вода', color: '#2f8fff', glow: '#8fd0ff' },
  electricity: { id: 'electricity', name: 'Эл.', color: '#ffe45e', glow: '#fff7b0' },
  earth: { id: 'earth', name: 'Земля', color: '#c08a4a', glow: '#e0bd86' },
  air: { id: 'air', name: 'Воздух', color: '#9fe8ff', glow: '#d9f7ff' },
  poison: { id: 'poison', name: 'Яд', color: '#7ee063', glow: '#c2ff9c' },
  oil: { id: 'oil', name: 'Нефть', color: '#4a4a55', glow: '#7a7a88' },
  ice: { id: 'ice', name: 'Лед', color: '#a9e4ff', glow: '#e6f8ff' },
  arcane: { id: 'arcane', name: 'Магия', color: '#c46bff', glow: '#e8b3ff' },
  lava: { id: 'lava', name: 'Лава', color: '#ff4518', glow: '#ff944d' },
  gravity: { id: 'gravity', name: 'Гравитация', color: '#9b7cff', glow: '#d4c4ff' },
};

// ---- Погода и ветер (экологическая физика) -------------------
export const WEATHER = {
  clear: { id: 'clear', name: 'Ясно', icon: '☀️', desc: 'Спокойный воздух — стихии действуют стандартно.' },
  rain: { id: 'rain', name: 'Дождь', icon: '🌧', desc: 'Наполняет клетки водой и тушит слабый огонь.' },
  storm: { id: 'storm', name: 'Гроза', icon: '⛈', desc: 'Бьёт молнией по мокрым клеткам и лужам.' },
  drought: { id: 'drought', name: 'Жара', icon: '🔥', desc: 'Поджигает сухие кусты и нефть, усиливает пламя.' },
  fog: { id: 'fog', name: 'Туман', icon: '🌫', desc: 'Окутывает часть поля туманом, перекрывая обзор.' },
  snow: { id: 'snow', name: 'Снег', icon: '❄️', desc: 'Превращает лужи в лёд и охлаждает поле.' },
};

export const WIND_DIRS = [
  { dx: 1, dy: 0, name: 'Восток', arrow: '→' },
  { dx: 0, dy: 1, name: 'Юг', arrow: '↓' },
  { dx: -1, dy: 0, name: 'Запад', arrow: '←' },
  { dx: 0, dy: -1, name: 'Север', arrow: '↑' },
];

// ---- Комбинации стихий (ядро «физики», как в DOS2) -----------
// a + b -> результат; порядок не важен (нормализуем comboKey).
export const COMBOS = {
  'fire+water': { name: 'Пар', color: '#cfe9ff', field: 'water', aoe: 1, chain: 0, statuses: null, obscure: true, fireBoost: true, slow: false, freeze: 0, dot: null, explode: false, push: false, lava: false, desc: 'Горящая вода испаряется: в облаке пары огонь бьёт в два раза сильнее, но видимость падает.', dmg: { el: 'fire', mul: 0.3 } },
  'fire+oil': { name: 'Взрыв', color: '#ffb347', field: 'fire', aoe: 2, chain: 0, statuses: null, obscure: false, fireBoost: false, slow: false, freeze: 0, dot: null, explode: true, push: true, lava: false, desc: 'Нефть вспыхивает: мощный взрыв с отбрасыванием и онемением.', dmg: { el: 'fire', mul: 1.4 } },
  'electricity+water': { name: 'Молния', color: '#fff7b0', field: null, aoe: 0, chain: 3, statuses: ['stun'], obscure: false, fireBoost: false, slow: false, freeze: 0, dot: null, explode: false, push: false, lava: false, desc: 'Ток разбегается по луже и цепью бьёт ближайших врагов, оглушая их.', dmg: { el: 'electricity', mul: 1 } },
  'fire+poison': { name: 'Токсичное облако', color: '#a8e86a', field: 'poison', aoe: 1, chain: 0, statuses: null, obscure: false, fireBoost: false, slow: false, freeze: 0, dot: 'poison', explode: false, push: false, lava: false, desc: 'Яд сгорает и превращается в смертельное облако, которое медленно губит тех, кто внутри.', dmg: { el: 'poison', mul: 0.35 } },
  'earth+water': { name: 'Грязь', color: '#7a5a33', field: 'earth', aoe: 1, chain: 0, statuses: null, obscure: false, fireBoost: false, slow: true, freeze: 0, dot: null, explode: false, push: false, lava: false, desc: 'Грязное дно замедляет всех, кто по нему ступает.', dmg: { el: 'earth', mul: 0.25 } },
  'earth+fire': { name: 'Лава', color: '#ff5a1f', field: 'fire', aoe: 1, chain: 0, statuses: ['burn'], obscure: false, fireBoost: false, slow: false, freeze: 0, dot: 'burn', explode: false, push: false, lava: true, desc: 'Раскалённая земля горит годами: по ней идти — значит гореть.', dmg: { el: 'fire', mul: 0.6 } },
  'ice+water': { name: 'Ледяная корка', color: '#d8f2ff', field: 'ice', aoe: 1, chain: 0, statuses: ['freeze'], obscure: false, fireBoost: false, slow: false, freeze: 0.5, dot: null, explode: false, push: false, lava: false, desc: 'Вода замерзает: враги на льду могут оказаться в ледяном плену.', dmg: { el: 'ice', mul: 0.4 } },
  'electricity+oil': { name: 'Взрыв', color: '#ffe45e', field: 'fire', aoe: 2, chain: 0, statuses: null, obscure: false, fireBoost: false, slow: false, freeze: 0, dot: null, explode: true, push: true, lava: false, desc: 'Электричество по нефтяной луже — чистая физика: шаровая молния и взрыв.', dmg: { el: 'electricity', mul: 1.3 } },
  'air+water': { name: 'Туман', color: '#dfeaff', field: 'water', aoe: 1, chain: 0, statuses: null, obscure: true, fireBoost: false, slow: false, freeze: 0, dot: null, explode: false, push: false, lava: false, desc: 'Воздух с мокрым паром сгущается в туман, скрывающий всё внутри.', dmg: { el: 'air', mul: 0.2 } },
  'air+earth': { name: 'Пыльный вихрь', color: '#e8d3a8', field: 'air', aoe: 1, chain: 0, statuses: null, obscure: true, fireBoost: false, slow: false, freeze: 0, dot: null, explode: false, push: true, lava: false, desc: 'Ветер поднимает пыль и бурю, отбрасывая врагов и перекрывая обзор.', dmg: { el: 'earth', mul: 0.45 } },
  'fire+ice': { name: 'Паровый лёд', color: '#b8e8ff', field: 'ice', aoe: 1, chain: 0, statuses: null, obscure: false, fireBoost: true, slow: true, freeze: 0, dot: null, explode: false, push: false, lava: false, desc: 'Лед испаряется с дымом: зона замедлена, а огонь в ней бьёт сильнее.', dmg: { el: 'fire', mul: 0.6 } },
};

// Нормализуем ключи: "fire+water" === "water+fire"
export function comboKey(a, b) {
  const p = [a, b].sort();
  return p[0] + '+' + p[1];
}

export function getCombo(a, b) {
  if (!a || !b || a === b) return null;
  return COMBOS[comboKey(a, b)] || null;
}

// ---- Типы ходов (карточки сущностей) ------------------------
export const TILES = {
  FLOOR: { id: 0, name: 'Земля', color: '#5d6b47', solid: false, topM: 0.05, standM: null, jumpable: false, destructible: false, hp: 0, flammable: false, explodes: false, meltable: false, element: null, model: '', movable: false, footShape: null, footR: 0.5, footHalfW: 0.5, footHalfH: 0.5, footCornerR: 0.05, platformShape: null, platformR: 0.41, platformHalfW: 0.41, platformHalfH: 0.41, platformCornerR: 0.05, staticHalfX: null, staticHalfY: null, staticHalfZ: null, cutTopM: null, cutHp: null, platformM: null, fuel: false, sceneObject: false, body: null },
  STONE: { id: 1, name: 'Камень', color: '#6b6f78', solid: true, topM: 2.8, standM: null, jumpable: false, destructible: false, hp: 0, flammable: false, explodes: false, meltable: false, element: null, model: '', movable: false, footShape: 'roundRect', footR: 0.5, footHalfW: 0.48, footHalfH: 0.48, footCornerR: 0.03, platformShape: 'roundRect', platformR: 0.41, platformHalfW: 0.44, platformHalfH: 0.44, platformCornerR: 0.02, staticHalfX: null, staticHalfY: null, staticHalfZ: null, cutTopM: null, cutHp: null, platformM: null, fuel: false, sceneObject: false, body: null },
  WATER: { id: 2, name: 'Вода', color: '#1c5fa8', solid: false, topM: 0.05, standM: null, jumpable: false, destructible: false, hp: 0, flammable: false, explodes: false, meltable: false, element: 'water', model: '', movable: false, footShape: null, footR: 0.5, footHalfW: 0.5, footHalfH: 0.5, footCornerR: 0.05, platformShape: null, platformR: 0.41, platformHalfW: 0.41, platformHalfH: 0.41, platformCornerR: 0.05, staticHalfX: null, staticHalfY: null, staticHalfZ: null, cutTopM: null, cutHp: null, platformM: null, fuel: false, sceneObject: false, body: null },
  OIL: { id: 3, name: 'Нефть', color: '#33333c', solid: false, topM: 0.05, standM: null, jumpable: false, destructible: false, hp: 0, flammable: false, explodes: false, meltable: false, element: 'oil', model: '', movable: false, footShape: null, footR: 0.5, footHalfW: 0.5, footHalfH: 0.5, footCornerR: 0.05, platformShape: null, platformR: 0.41, platformHalfW: 0.41, platformHalfH: 0.41, platformCornerR: 0.05, staticHalfX: null, staticHalfY: null, staticHalfZ: null, cutTopM: null, cutHp: null, platformM: null, fuel: true, sceneObject: false, body: null },
  CRATE: { id: 4, name: 'Ящик', color: '#a9793f', solid: true, topM: 0.8, standM: 0.8, jumpable: true, destructible: true, hp: 30, flammable: true, explodes: false, meltable: false, element: null, model: 'crate', movable: true, footShape: 'roundRect', footR: 0.5, footHalfW: 0.43, footHalfH: 0.43, footCornerR: 0.04, platformShape: 'roundRect', platformR: 0.41, platformHalfW: 0.43, platformHalfH: 0.43, platformCornerR: 0.05, staticHalfX: 0.43, staticHalfY: 0.4, staticHalfZ: 0.43, cutTopM: 0.4, cutHp: 15, platformM: 0.8300000000000001, fuel: false, sceneObject: true, body: { shape: 'box', half: 0.4, mass: 40, flightImpact: 'damp' } },
  BARREL: { id: 5, name: 'Бочка', color: '#7a5230', solid: true, topM: 1.05, standM: 1.05, jumpable: true, destructible: true, hp: 20, flammable: true, explodes: true, meltable: false, element: 'oil', model: 'barrel', movable: true, footShape: 'circle', footR: 0.38, footHalfW: 0.5, footHalfH: 0.5, footCornerR: 0.05, platformShape: 'circle', platformR: 0.34, platformHalfW: 0.41, platformHalfH: 0.41, platformCornerR: 0.05, staticHalfX: 0.36, staticHalfY: 0.525, staticHalfZ: 0.36, cutTopM: null, cutHp: null, platformM: 1.1, fuel: false, sceneObject: true, body: { shape: 'sphere', half: 0.38, mass: 60, flightImpact: 'bounce' } },
  BUSH: { id: 6, name: 'Куст', color: '#3c5a2a', solid: false, topM: 1, standM: null, jumpable: false, destructible: true, hp: 12, flammable: true, explodes: false, meltable: false, element: null, model: 'bush', movable: false, footShape: null, footR: 0.5, footHalfW: 0.5, footHalfH: 0.5, footCornerR: 0.05, platformShape: null, platformR: 0.41, platformHalfW: 0.41, platformHalfH: 0.41, platformCornerR: 0.05, staticHalfX: null, staticHalfY: null, staticHalfZ: null, cutTopM: null, cutHp: null, platformM: null, fuel: true, sceneObject: true, body: null },
  ICE: { id: 7, name: 'Лед', color: '#bfe8ff', solid: false, topM: 0.05, standM: null, jumpable: false, destructible: false, hp: 0, flammable: false, explodes: false, meltable: true, element: 'ice', model: '', movable: false, footShape: null, footR: 0.5, footHalfW: 0.5, footHalfH: 0.5, footCornerR: 0.05, platformShape: null, platformR: 0.41, platformHalfW: 0.41, platformHalfH: 0.41, platformCornerR: 0.05, staticHalfX: null, staticHalfY: null, staticHalfZ: null, cutTopM: null, cutHp: null, platformM: null, fuel: false, sceneObject: false, body: null },
  BRIDGE: { id: 8, name: 'Мост', color: '#8a6a3a', solid: false, topM: 0.22, standM: 0.15, jumpable: false, destructible: true, hp: 40, flammable: false, explodes: false, meltable: false, element: null, model: '', movable: false, footShape: null, footR: 0.5, footHalfW: 0.5, footHalfH: 0.5, footCornerR: 0.05, platformShape: null, platformR: 0.41, platformHalfW: 0.41, platformHalfH: 0.41, platformCornerR: 0.05, staticHalfX: null, staticHalfY: null, staticHalfZ: null, cutTopM: null, cutHp: null, platformM: null, fuel: false, sceneObject: false, body: null },
  CRYSTAL: { id: 9, name: 'Кристалл', color: '#7a5cc4', solid: true, topM: 1.75, standM: 1.75, jumpable: true, destructible: false, hp: 0, flammable: false, explodes: false, meltable: false, element: 'arcane', model: 'crystal', movable: false, footShape: 'roundRect', footR: 0.5, footHalfW: 0.34, footHalfH: 0.34, footCornerR: 0.08, platformShape: 'roundRect', platformR: 0.41, platformHalfW: 0.32, platformHalfH: 0.32, platformCornerR: 0.08, staticHalfX: 0.34, staticHalfY: 0.5, staticHalfZ: 0.34, cutTopM: null, cutHp: null, platformM: null, fuel: false, sceneObject: true, body: null },
  LOW_WALL: { id: 10, name: 'Невысокая стена', color: '#8b7355', solid: true, topM: 1.3, standM: 1.3, jumpable: false, destructible: true, hp: 50, flammable: false, explodes: false, meltable: false, element: null, model: 'lowWall', movable: false, footShape: null, footR: 0.5, footHalfW: 0.5, footHalfH: 0.5, footCornerR: 0.05, platformShape: null, platformR: 0.41, platformHalfW: 0.41, platformHalfH: 0.41, platformCornerR: 0.05, staticHalfX: null, staticHalfY: null, staticHalfZ: null, cutTopM: 0.65, cutHp: 25, platformM: null, fuel: false, sceneObject: false, body: null },
  LOW_WALL_TALL: { id: 11, name: 'Невысокая стена (1,8 м)', color: '#7a6a52', solid: true, topM: 1.8, standM: 1.8, jumpable: false, destructible: true, hp: 60, flammable: false, explodes: false, meltable: false, element: null, model: 'lowWall', movable: false, footShape: null, footR: 0.5, footHalfW: 0.5, footHalfH: 0.5, footCornerR: 0.05, platformShape: null, platformR: 0.41, platformHalfW: 0.41, platformHalfH: 0.41, platformCornerR: 0.05, staticHalfX: null, staticHalfY: null, staticHalfZ: null, cutTopM: 0.9, cutHp: 30, platformM: null, fuel: false, sceneObject: false, body: null },
};

// ---- Состояния (станы) -----------------------------------
export const STATUSES = {
  burn: { name: 'Горение', color: '#ff6a2b', tick: true, dmg: 0.25, el: 'fire', skip: false, mod: null },
  poison: { name: 'Отравление', color: '#7ee063', tick: true, dmg: 0.22, el: 'poison', skip: false, mod: null },
  stun: { name: 'Оглушение', color: '#ffe45e', tick: false, dmg: 0, el: null, skip: true, mod: null },
  freeze: { name: 'Ледяной плен', color: '#a9e4ff', tick: false, dmg: 0, el: null, skip: true, mod: null },
  slow: { name: 'Замедление', color: '#9fe8ff', tick: false, dmg: 0, el: null, skip: false, mod: 'slow' },
};

// ---- Заклинания -------------------------------------------
// shape: self | point | line | cone | zone; delivery: projectile | null
export const SPELLS = {
  fireball: { id: 'fireball', name: 'Огненный шар', desc: 'Летящий шар, взрыв пламени на 2 клетки вокруг цели.', element: 'fire', shape: 'zone', delivery: 'projectile', ap: 1, mp: 8, range: 6, radius: 2, length: 0, angle: 0 },
  flameWall: { id: 'flameWall', name: 'Стена огня', desc: 'Строит стену огня на 4 клетки. Горит несколько раундов.', element: 'fire', shape: 'line', delivery: null, ap: 2, mp: 14, range: 5, radius: 0, length: 4, angle: 0 },
  iceSpear: { id: 'iceSpear', name: 'Ледяные копья', desc: 'Холодный луч по прямой, замедляет попавших.', element: 'ice', shape: 'line', delivery: null, ap: 1, mp: 8, range: 6, radius: 0, length: 4, angle: 0 },
  frostNova: { id: 'frostNova', name: 'Морозный шторм', desc: 'Вымораживает всех в радиусе 3.', element: 'ice', shape: 'zone', delivery: null, ap: 2, mp: 16, range: 5, radius: 3, length: 0, angle: 0 },
  lightning: { id: 'lightning', name: 'Молния', desc: 'Цепной разряд по прямой.', element: 'electricity', shape: 'line', delivery: null, ap: 1, mp: 9, range: 7, radius: 0, length: 5, angle: 0 },
  chainLightning: { id: 'chainLightning', name: 'Цепная молния', desc: 'Бьёт 3 самых близких врага, перескоки через воду увеличат урон.', element: 'electricity', shape: 'point', delivery: null, ap: 2, mp: 18, range: 6, radius: 0, length: 0, angle: 0 },
  createWater: { id: 'createWater', name: 'Создать воду', desc: 'Вызывает лужу воды — основа для комбинаций.', element: 'water', shape: 'zone', delivery: null, ap: 1, mp: 6, range: 6, radius: 2, length: 0, angle: 0 },
  mud: { id: 'mud', name: 'Земляной груз', desc: 'Грязная лужа замедляет врагов.', element: 'earth', shape: 'zone', delivery: null, ap: 1, mp: 8, range: 6, radius: 2, length: 0, angle: 0 },
  stoneSpike: { id: 'stoneSpike', name: 'Каменный столб', desc: 'Каменный столб из-под земли ломает хрупкие ящики.', element: 'earth', shape: 'zone', delivery: null, ap: 2, mp: 14, range: 5, radius: 2, length: 0, angle: 0 },
  poisonCloud: { id: 'poisonCloud', name: 'Ядовитое облако', desc: 'Облако яда медленно, но верно убивает.', element: 'poison', shape: 'zone', delivery: null, ap: 1, mp: 10, range: 5, radius: 2, length: 0, angle: 0 },
  oilSlick: { id: 'oilSlick', name: 'Нефтяная лужа', desc: 'Готовая подставка под огненный шар.', element: 'oil', shape: 'zone', delivery: null, ap: 1, mp: 7, range: 6, radius: 2, length: 0, angle: 0 },
  whirlwind: { id: 'whirlwind', name: 'Вихрь', desc: 'Смещает врагов и вещи в центр зоны.', element: 'air', shape: 'zone', delivery: null, ap: 2, mp: 12, range: 4, radius: 2, length: 0, angle: 0 },
  arcaneBolt: { id: 'arcaneBolt', name: 'Магический снаряд', desc: 'Прямой удар чистой магией. Игнорирует укрытия.', element: 'arcane', shape: 'line', delivery: null, ap: 1, mp: 8, range: 7, radius: 0, length: 5, angle: 0 },
  throwingKnife: { id: 'throwingKnife', name: 'Метательный нож', desc: 'Летит по прямой и бьёт первую цель или препятствие.', element: 'physical', shape: 'line', delivery: 'projectile', ap: 1, mp: 0, range: 6, radius: 0, length: 6, angle: 0 },
  relocate: { id: 'relocate', name: 'Перестановка', desc: 'Переставляет ящик или бочку в любую точку сферы 9 м от места взятия: мышь — горизонталь, Q/E — высота. Отпущенный в воздухе предмет честно падает.', element: null, shape: 'relocate', delivery: null, ap: 1, mp: 6, range: 9, radius: 0, length: 0, angle: 0 },
  gravityZone: { id: 'gravityZone', name: 'Поле гравитации', desc: 'Зона с пониженной g (0.35×): пропы и прыжки ведут себя легче.', element: 'arcane', shape: 'zone', delivery: null, ap: 1, mp: 12, range: 7, radius: 2, length: 0, angle: 0 },
  reverseGravity: { id: 'reverseGravity', name: 'Перевёрнутая g', desc: 'Зона с гравитацией вверх: предметы отрываются от земли.', element: 'arcane', shape: 'zone', delivery: null, ap: 2, mp: 14, range: 6, radius: 2, length: 0, angle: 0 },
  telekinesis: { id: 'telekinesis', name: 'Телекинетика', desc: 'Сдвигает врага, ящик или бочку на 2 клетки в сторону.', element: null, shape: 'point', delivery: null, ap: 1, mp: 6, range: 5, radius: 0, length: 0, angle: 0 },
  smokeScreen: { id: 'smokeScreen', name: 'Завеса дыма', desc: 'Туман скрывает перемещения.', element: 'air', shape: 'zone', delivery: null, ap: 1, mp: 8, range: 5, radius: 2, length: 0, angle: 0 },
  summonFire: { id: 'summonFire', name: 'Призыв: Огненный', desc: 'Призывает огненного элементаля-союзника. При ударе и смерти поджигает клетки.', element: 'fire', shape: 'point', delivery: null, ap: 1, mp: 10, range: 4, radius: 0, length: 0, angle: 0 },
  summonWater: { id: 'summonWater', name: 'Призыв: Водяной', desc: 'Призывает водяного элементаля-союзника. Оставляет лужи воды при ударе и смерти.', element: 'water', shape: 'point', delivery: null, ap: 1, mp: 10, range: 4, radius: 0, length: 0, angle: 0 },
  summonPoison: { id: 'summonPoison', name: 'Призыв: Ядовитый', desc: 'Призывает ядовитого элементаля-союзника. Создаёт ядовитое облако при ударе и смерти.', element: 'poison', shape: 'point', delivery: null, ap: 1, mp: 10, range: 4, radius: 0, length: 0, angle: 0 },
};

// ---- Классы героев ------------------------------------------
export const CLASSES = {
  warrior: { name: 'Воин', hp: 46, mp: 8, str: 4, dex: 2, int: 1, proficiency: 'physical', spells: ['throwingKnife', 'flameWall', 'telekinesis', 'relocate', 'summonWater'], startItems: { potion: 2 }, desc: 'Брона, меч и толстая броня. Низкая магия, но выживаемость.' },
  mage: { name: 'Маг', hp: 28, mp: 22, str: 1, dex: 2, int: 5, proficiency: 'arcane', spells: ['fireball', 'createWater', 'lightning', 'arcaneBolt', 'throwingKnife', 'relocate', 'gravityZone', 'reverseGravity', 'summonFire'], startItems: { potion: 1 }, desc: 'Полный спектр стихий. Слаб физически, но разрушителен.' },
  trickster: { name: 'Трикстер', hp: 34, mp: 15, str: 3, dex: 4, int: 3, proficiency: 'mixed', spells: ['throwingKnife', 'oilSlick', 'whirlwind', 'poisonCloud', 'telekinesis', 'relocate', 'summonPoison'], startItems: { potion: 2 }, desc: 'Контроль поля: нефть, ветер, облака. Задаёт условия для комбо.' },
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
  goblin: { name: 'Гоблин', hp: 22, mp: 4, str: 3, dex: 3, int: 1, ai: 'melee', xp: 12, attack: 5, reach: 1, color: '#7fae4a', spells: [], heightM: ACTOR_HEIGHT.GOBLIN },
  archer: { name: 'Стрелок', hp: 18, mp: 6, str: 2, dex: 4, int: 2, ai: 'ranged', xp: 14, attack: 4, reach: 4, color: '#b07a3a', spells: [], heightM: ACTOR_HEIGHT.HUMAN },
  brute: { name: 'Дикарь', hp: 40, mp: 0, str: 5, dex: 2, int: 1, ai: 'melee', xp: 26, attack: 8, reach: 1, color: '#8a5a3a', spells: [], heightM: ACTOR_HEIGHT.BRUTE },
  mage_foe: { name: 'Чернокнижник', hp: 26, mp: 18, str: 1, dex: 2, int: 4, ai: 'caster', xp: 28, attack: 5, reach: 5, color: '#6a4a8a', spells: ['fireball', 'lightning'], heightM: ACTOR_HEIGHT.HUMAN },
  slime: { name: 'Слизень', hp: 24, mp: 0, str: 2, dex: 1, int: 0, ai: 'melee', xp: 10, attack: 3, reach: 1, color: '#6abf8a', spells: [], onDeath: { field: 'water', radius: 1 }, statuses: ['poison'], heightM: ACTOR_HEIGHT.SLIME },
  fire_elemental: { name: 'Огненный элементаль', hp: 22, mp: 0, str: 3, dex: 3, int: 3, ai: 'melee', xp: 0, attack: 5, reach: 1, color: '#ff6a2b', spells: [], isSummon: true, onHitField: { el: 'fire', turns: 2, radius: 0 }, onDeath: { field: 'fire', radius: 1 }, heightM: ACTOR_HEIGHT.ELEMENTAL },
  water_elemental: { name: 'Водяной элементаль', hp: 26, mp: 0, str: 2, dex: 3, int: 3, ai: 'melee', xp: 0, attack: 4, reach: 1, color: '#2f8fff', spells: [], isSummon: true, onHitField: { el: 'water', turns: 3, radius: 1 }, onDeath: { field: 'water', radius: 1 }, heightM: ACTOR_HEIGHT.ELEMENTAL },
  poison_elemental: { name: 'Ядовитый элементаль', hp: 22, mp: 0, str: 2, dex: 4, int: 3, ai: 'melee', xp: 0, attack: 4, reach: 1, color: '#7ee063', spells: [], isSummon: true, onHitField: { el: 'poison', turns: 3, radius: 0 }, onDeath: { field: 'poison', radius: 1 }, heightM: ACTOR_HEIGHT.ELEMENTAL },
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
  '1....77..33..22....1',
  '1....88..33..22....1',
  '1..................1',
  '1..................1',
  '11111111111111111111',
];
