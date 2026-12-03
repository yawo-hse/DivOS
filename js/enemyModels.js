// =============================================================
// DivOS — спецификации моделей врагов.
// Чистый JS, без импорта Three.js — тестируется в Node.
// view3d.js и enemyAccessories.js читают эти спеки, чтобы строить
// детальные 3D-модели (оружие, одежда, глаза) для каждого шаблона.
// =============================================================

/** Шаблоны врагов, которым нужна детальная модель. */
export const ENEMY_TEMPLATES = [
  'goblin', 'archer', 'brute', 'mage_foe',
  'slime', 'fire_elemental', 'water_elemental', 'poison_elemental',
];

/**
 * Спек модели для каждого шаблона врага.
 * bodyType: 'humanoid' | 'slime' | 'elemental'
 * weapon: { type, color } — тип оружия и его цвет
 * features: массив строк-флагов для аксессуаров
 * proportions: переопределения пропорций тела (доли от ACTOR_RIG_REF_M)
 * visual: skinned-модель уровня героя (heroModel.js): modelId, scaleMul,
 *   tint (умножается на текстуру), hide (скрыть запечённые ноды),
 *   weaponSlot (нода-слот под аксессуар, напр. 'handslot.r' у kaykit)
 */
export const ENEMY_SPECS = {
  goblin: {
    bodyType: 'humanoid',
    weapon: { type: 'club', color: '#6b4a2a' },
    features: ['ears', 'loincloth', 'pointed_teeth'],
    proportions: { legLen: 0.34, legSpread: 0.10, bodyRadius: 0.085, bodyCyl: 0.20, headR: 0.09 },
    // Skinned-модель (уровень героя): oga-knight, маленький зелёный копейщик.
    visual: { modelId: 'oga-knight', scaleMul: 0.72, tint: '#8fc95c' },
  },
  archer: {
    bodyType: 'humanoid',
    weapon: { type: 'bow', color: '#8a6a3a' },
    features: ['quiver', 'hood'],
    proportions: {},
    // Skinned-модель: kaykit без запечённого оружия, лук в handslot.l.
    visual: {
      modelId: 'kaykit', scaleMul: 0.94, tint: '#c9a06a',
      hide: ['1H_Sword', '2H_Sword', '1H_Sword_Offhand', 'Badge_Shield', 'Rectangle_Shield', 'Round_Shield', 'Spike_Shield'],
      weaponSlot: 'handslot.r',
    },
  },
  brute: {
    bodyType: 'humanoid',
    weapon: { type: 'greataxe', color: '#b8b8c0' },
    features: ['barechest', 'warpaint', 'furred_shoulders'],
    proportions: { bodyRadius: 0.10, bodyCyl: 0.26, legLen: 0.52, headR: 0.08 },
    // Skinned-модель: крупный kaykit с двуручником, лишние щиты скрыты.
    visual: {
      modelId: 'kaykit', scaleMul: 1.22, tint: '#a03a2a',
      hide: ['1H_Sword', '1H_Sword_Offhand', 'Badge_Shield', 'Rectangle_Shield', 'Round_Shield', 'Spike_Shield'],
    },
  },
  mage_foe: {
    bodyType: 'humanoid',
    weapon: { type: 'staff', color: '#3a2a4a', orbColor: '#c46bff' },
    features: ['robe', 'hood', 'glowing_orb'],
    proportions: {},
    // Skinned-модель: wizard1 (посох, мантия, шляпа — запечены), тёмный фиолет.
    visual: { modelId: 'wizard1', scaleMul: 1.0, tint: '#7a5cc4' },
  },
  slime: {
    bodyType: 'slime',
    weapon: null,
    features: ['eyes', 'nucleus', 'drips'],
    proportions: {},
  },
  fire_elemental: {
    bodyType: 'elemental',
    element: 'fire',
    weapon: null,
    features: ['flame_core', 'orbiting_flames', 'ember_particles'],
    proportions: {},
  },
  water_elemental: {
    bodyType: 'elemental',
    element: 'water',
    weapon: null,
    features: ['water_orb', 'ripple_ring', 'droplet_orbiters'],
    proportions: {},
  },
  poison_elemental: {
    bodyType: 'elemental',
    element: 'poison',
    weapon: null,
    features: ['poison_core', 'bubble_puffs', 'skull_mark'],
    proportions: {},
  },
};

/** Возвращает спек модели для шаблона или null. */
export function getEnemySpec(template) {
  return ENEMY_SPECS[template] || null;
}

/** Возвращает true, если шаблон имеет спек модели. */
export function hasEnemySpec(template) {
  return template in ENEMY_SPECS;
}

/** Все валидные bodyType. */
export const VALID_BODY_TYPES = new Set(['humanoid', 'slime', 'elemental']);

/** Все валидные типы оружия. */
export const VALID_WEAPON_TYPES = new Set([
  'club', 'bow', 'greataxe', 'staff',
]);

/**
 * Проверяет, что спек валиден.
 * @returns массив строк-ошибок (пустой = ОК)
 */
export function validateSpec(name, spec) {
  const errors = [];
  if (!spec || typeof spec !== 'object') {
    errors.push(`${name}: spec не объект`);
    return errors;
  }
  if (!VALID_BODY_TYPES.has(spec.bodyType)) {
    errors.push(`${name}: bodyType «${spec.bodyType}» не валиден`);
  }
  if (spec.weapon !== null && spec.weapon !== undefined) {
    if (!spec.weapon.type || !VALID_WEAPON_TYPES.has(spec.weapon.type)) {
      errors.push(`${name}: weapon.type «${spec.weapon?.type}» не валиден`);
    }
    if (!spec.weapon.color || typeof spec.weapon.color !== 'string') {
      errors.push(`${name}: weapon.color не строка`);
    }
  }
  if (!Array.isArray(spec.features)) {
    errors.push(`${name}: features не массив`);
  }
  if (spec.proportions && typeof spec.proportions !== 'object') {
    errors.push(`${name}: proportions не объект`);
  }
  return errors;
}

/**
 * Проверяет все спеки.
 * @returns массив строк-ошибок (пустой = все ОК)
 */
export function validateAllSpecs() {
  const errors = [];
  for (const name of ENEMY_TEMPLATES) {
    const spec = ENEMY_SPECS[name];
    if (!spec) {
      errors.push(`${name}: нет спека в ENEMY_SPECS`);
      continue;
    }
    errors.push(...validateSpec(name, spec));
  }
  // Проверка на лишние ключи (не в ENEMY_TEMPLATES)
  for (const key of Object.keys(ENEMY_SPECS)) {
    if (!ENEMY_TEMPLATES.includes(key)) {
      errors.push(`${key}: лишний ключ в ENEMY_SPECS (нет в ENEMY_TEMPLATES)`);
    }
  }
  return errors;
}
