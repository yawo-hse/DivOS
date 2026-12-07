// Регрессионный тест модели героя (heroModel.js) без браузера.
// Проверяет структуру списка моделей, функцию lookup и разрешение анимаций
// через findAnimation — без загрузки GLB (fetch/GLTFLoader нужен только
// в loadHeroGltf, который здесь не вызывается).
import {
  HERO_MODELS,
  HERO_DEFAULT_MODEL,
  getHeroModel,
  findAnimation,
  HERO_ANIM_NAMES,
} from '../js/heroModel.js';

let failed = 0;
const ok = (cond, msg) => {
  if (cond) console.log('  OK  ' + msg);
  else { console.error('  FAIL ' + msg); failed++; }
};

console.log('▶ Модели героя');

// 1. Список содержит 2–12 моделей, каждый с обязательными полями.
ok(HERO_MODELS.length >= 2 && HERO_MODELS.length <= 12,
  `есть 2–12 моделей (найден${HERO_MODELS.length})`);
const reqFields = ['id', 'name', 'desc', 'heightM', 'scale', 'walkSpeed', 'yaw'];
let fieldsOk = true;
for (const m of HERO_MODELS) {
  for (const f of reqFields) {
    if (m[f] === undefined) { fieldsOk = false; console.error(`  пропущено поле ${f} в ${m.id}`); }
  }
  if (!m.procedural && !m.path) {
    fieldsOk = false;
    console.error(`  у ${m.id} нет path`);
  }
}
ok(fieldsOk, 'у каждой модели все обязательные поля (id/name/desc/path/heightM/scale/walkSpeed/yaw)');

// 2. Уникальные id.
const ids = HERO_MODELS.map((m) => m.id);
ok(new Set(ids).size === ids.length, 'id моделей уникальны: ' + ids.join(', '));

// 3. Дефолт есть в списке и lookup работает.
ok(HERO_DEFAULT_MODEL && getHeroModel(HERO_DEFAULT_MODEL) !== undefined,
  `дефолт-модель наличие: ${HERO_DEFAULT_MODEL}`);
ok(getHeroModel('nonexistent-xyz') !== undefined,
  'несуществующая модель → падает на дефолт (защитное поведение)');

// 4. Дефолт — тактик-рыцарь (по запросу игрока).
ok(HERO_DEFAULT_MODEL === 'oga-knight', 'дефолт = тактик-рыцарь (oga-knight)');
ok(HERO_MODELS.some((m) => m.id === 'capsule' && m.procedural && !m.path),
  'простая модель (тело и голова) есть в списке');

// 5. findAnimation: каждая модель разрешает idle/walk/attack через свои имена.
const animSamples = {
  'oga-knight': ['Idle', 'Walk', 'Attack'],
  kaykit: ['Idle', 'Walking_A', '1H_Melee_Attack_Chop', 'Hit_A'],
  vuena: ['idle', 'walk', 'punch'],
  wizard1: ['Idle', 'Walk', 'Attack'],
  // Новые кастомные модели — статичные позы (как capsule), но грузятся из GLB.
  // Тест проверяет разрешение алиасов по синтетическим именам клипов.
  slug: ['Idle', 'Walk', 'Attack'],
  'goblin-shaman': ['Idle', 'Walk', 'Attack'],
  'goblin-archer': ['Idle', 'Walk', 'Attack'],
  'orc-warrior': ['Idle', 'Walk', 'Attack'],
  crusader: ['Idle', 'Walk', 'Attack'],
};
for (const m of HERO_MODELS) {
  if (m.procedural) {
    ok(true, `${m.id}: без glTF-клипов`);
    continue;
  }
  const names = animSamples[m.id] || [];
  const anims = names.map((n) => ({ name: n }));
  const idle = findAnimation(anims, HERO_ANIM_NAMES.idle);
  const walk = findAnimation(anims, HERO_ANIM_NAMES.walk);
  const attack = findAnimation(anims, HERO_ANIM_NAMES.attack);
  ok(idle !== undefined, `${m.id}: анимация idle найдена`);
  ok(walk !== undefined, `${m.id}: анимация walk найдена`);
  ok(attack !== undefined, `${m.id}: анимация attack/attack-алиас найдена`);
  if (m.id === 'kaykit') {
    const fullKay = [
      '1H_Melee_Attack_Chop', 'Hit_A', 'Idle', 'Walking_A', '2H_Melee_Attack_Chop',
    ].map((n) => ({ name: n }));
    const atk = findAnimation(fullKay, HERO_ANIM_NAMES.attack);
    ok(atk?.name === '1H_Melee_Attack_Chop', 'kaykit: attack = удар мечом, не Hit_A');
  }
}

if (failed === 0) {
  console.log('\nТЕСТЫ МОДЕЛИ ГЕРОЯ ПРОЙДЕНЫ ✔');
  process.exit(0);
} else {
  console.error(`\nОШИБКА: ${failed} проверок не прошли.`);
  process.exit(1);
}
