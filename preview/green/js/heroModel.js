// =============================================================
// DivOS — модели героя. Список моделей (glTF/glB) с возможностью выбора.
// см. assets/characters/ (oga-knight/, kaykit/, vuena/, wizards/, custom/).
// --------------------------------------------------------------
// Каждая модель: id, имя для UI, путь, рост в файле (м), visual-scale,
// скорость walk-клипа, поворот вокруг Y и алиасы анимаций.
// =============================================================
import { GLTFLoader } from './vendor/GLTFLoader.js';
import * as SkeletonUtils from './vendor/SkeletonUtils.js';

/** Алиасы анимаций по умолчанию (case-insensitive, частичное совпадение).
 *  Покрывают модели: oga-knight и wizard1 (Idle/Walk/Attack),
 *  kaykit (Idle/Walking_A/Hit_A), vuena (idle/walk/punch).
 *  Новые кастомные модели (custom/) — статичные позы без клипов, как capsule. */
export const HERO_ANIM_NAMES = {
  idle: ['Idle', 'idle', 'Idle_A', '2H_Melee_Idle', 'Unarmed_Idle'],
  walk: ['Walk', 'walk', 'Walking_A', 'Walking_B', 'Running_A'],
  attack: [
    'Attack',
    '1H_Melee_Attack_Chop',
    '1H_Melee_Attack_Stab',
    '2H_Melee_Attack_Chop',
    'Unarmed_Melee_Attack_Punch_A',
    'Spellcast_Shoot',
    'Hit_A',
    'Hit',
    'Punch',
  ],
};

/** Доступные модели героя. Первая — текущая («тактический рыцарь»). */
export const HERO_MODELS = [
  {
    id: 'oga-knight',
    name: 'Тактик-рыцарь',
    desc: 'OpenGameArt «Animated Knight» — классический рыцарь с копьём.',
    path: 'assets/characters/oga-knight/knight.gltf',
    heightM: 1.75,
    scale: 0.846, // на 10% ниже прежнего (0.94): рыцарь был слишком высок рядом с остальными
    walkSpeed: 1.55,
    yaw: 0,
  },
  {
    id: 'kaykit',
    name: 'Кай-рыцарь',
    desc: 'KayKit Adventurers (CC0) — объёмный рыцарь с богатой анимацией.',
    path: 'assets/characters/kaykit/knight.glb',
    heightM: 1.8,
    scale: 0.94,
    walkSpeed: 1.55,
    yaw: 0,
  },
  {
    id: 'vuena',
    name: 'Блоковый герой',
    desc: 'Vuena Free Low-Poly Characters (CC0) — стилизованный герой.',
    path: 'assets/characters/vuena/blocky_01_hero.glb',
    heightM: 1.7,
    scale: 0.94,
    walkSpeed: 1.55,
    yaw: 0,
  },
  {
    id: 'wizard1',
    name: 'Волшебник',
    desc: 'Волшебник в мантии со посохом.',
    path: 'assets/characters/wizards/wizard1.glb',
    heightM: 2.3, // от подошвы до макушки; острый колпак выше и не входит в рост
    scale: 0.94,
    walkSpeed: 1.55,
    yaw: 0,
  },
  {
    id: 'slug',
    name: 'Слизень',
    desc: 'Гуманоид-слизень: глазные стебельки, раковина на спине, ржавый кинжал.',
    path: 'assets/characters/custom/slug.glb',
    heightM: 1.55,
    scale: 0.94,
    walkSpeed: 1.0,
    yaw: 0,
  },
  {
    id: 'goblin-shaman',
    name: 'Гоблин-шаман',
    desc: 'Костяной головной убор, ожерелье, жезл с черепом и светящимся шаром.',
    path: 'assets/characters/custom/goblin-shaman.glb',
    heightM: 1.30,
    scale: 0.94,
    walkSpeed: 1.0,
    yaw: 0,
  },
  {
    id: 'goblin-archer',
    name: 'Гоблин-лучник',
    desc: 'Кожаный капюшон, колчан со стрелами, лук, кожаные ботинки.',
    path: 'assets/characters/custom/goblin-archer.glb',
    heightM: 1.32,
    scale: 0.94,
    walkSpeed: 1.0,
    yaw: 0,
  },
  {
    id: 'orc-warrior',
    name: 'Орк-воин',
    desc: 'Рогатый шлем, нагрудник, наплечники, двуручный топор.',
    path: 'assets/characters/custom/orc-warrior.glb',
    heightM: 1.92,
    scale: 0.94,
    walkSpeed: 1.0,
    yaw: 0,
  },
  {
    id: 'crusader',
    name: 'Крестоносец',
    desc: 'Great helm с крестом и плюмажем, сюрко, меч, каплевидный щит.',
    path: 'assets/characters/custom/crusader.glb',
    heightM: 1.78,
    scale: 0.94,
    walkSpeed: 1.0,
    yaw: 0,
  },
  {
    id: 'capsule',
    name: 'Простой',
    desc: 'Самая первая модель: капсула-тело и голова, без рук и ног.',
    path: null,
    procedural: true,
    heightM: 1.75,
    scale: 1,
    walkSpeed: 1,
    yaw: 0,
  },
];

/** Модель по умолчанию (тактический рыцарь). */
export const HERO_DEFAULT_MODEL = 'oga-knight';

/** Версия для сброса кэша браузера (?v=). */
const GLB_VERSION = '1';

export function getHeroModel(id) {
  return HERO_MODELS.find((m) => m.id === id) || HERO_MODELS[0];
}

const HERO_GLB_MIN_BYTES = 50_000;

function assertGlbComplete(buf) {
  const u8 = new Uint8Array(buf);
  const magic = new TextDecoder().decode(u8.subarray(0, 4));
  if (magic !== 'glTF') {
    throw new Error('Ответ не GLB (магия glTF отсутствует) — проверь URL и кэш');
  }
  const declared = new DataView(buf).getUint32(8, true);
  if (buf.byteLength < HERO_GLB_MIN_BYTES) {
    throw new Error(
      `Файл слишком мал (${buf.byteLength} B, в заголовке ${declared} B)`,
    );
  }
  if (declared !== buf.byteLength) {
    throw new Error(
      `GLB обрезан: скачано ${buf.byteLength} B, заявлено ${declared} B`,
    );
  }
}

/** Кэш шаблонов по id: { scene, animations, config }. */
const _templates = {};
const _loadPromises = {};

function resourcePathFor(path) {
  return path.replace(/\/[^/]+$/, '/');
}

async function loadHeroFile(loader, model) {
  const url = `${model.path}?v=${GLB_VERSION}`;
  if (model.path.endsWith('.glb')) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const buf = await res.arrayBuffer();
    assertGlbComplete(buf);
    return loader.parseAsync(buf, resourcePathFor(model.path));
  }
  // .gltf: JSON + knight.bin + knight.png — GLTFLoader сам догружает соседние файлы.
  return loader.loadAsync(url);
}

/**
 * Кламп PBR-материалов glTF под сцену DivOS (без envMap): у metallic≈1 цвет
 * живёт только в отражениях окружения — с нашей схемой света металл почти
 * чёрный (рыцарь-«силуэт», атлас не виден). Металл → диэлектрик с матовой
 * шероховатостью: рассеянный цвет текстуры отображается как задуман.
 */
export function fixGltfMaterials(root) {
  (root || []).traverse?.((o) => {
    if (!o.isMesh || !o.material) return;
    const clamp = (m) => {
      if (m.metalness != null && m.metalness > 0.2) m.metalness = 0.2;
      if (m.roughness != null && m.roughness < 0.75) m.roughness = 0.75;
      return m;
    };
    o.material = Array.isArray(o.material) ? o.material.map(clamp) : clamp(o.material);
  });
}

/** Загружает (с кэшированием) шаблон модели героя.
 *  Возвращает { scene, animations, config } или null при ошибке. */
export function loadHeroGltf(modelId = HERO_DEFAULT_MODEL) {
  const model = getHeroModel(modelId);
  if (!model?.path) return Promise.resolve(null);
  if (_templates[model.id]) return Promise.resolve(_templates[model.id]);
  if (_loadPromises[model.id]) return _loadPromises[model.id];
  if (typeof fetch === 'undefined') return Promise.resolve(null);
  const loader = new GLTFLoader();
  _loadPromises[model.id] = loadHeroFile(loader, model)
    .then((gltf) => {
      // Кламп материалов ДО кэширования: шаблон общий (герой + враги-скины),
      // фиксы наследуют все клоны (SkeletonUtils делит материалы).
      fixGltfMaterials(gltf.scene);
      const template = {
        scene: gltf.scene,
        animations: gltf.animations || [],
        config: model,
      };
      _templates[model.id] = template;
      console.info(
        `Hero glTF OK [${model.id}] (${template.animations.length} clips): ${model.path}`,
      );
      return template;
    })
    .catch((err) => {
      console.warn(
        `Hero glTF [${model.id}] not loaded, fallback to primitives:`,
        err?.message || err,
      );
      _loadPromises[model.id] = null;
      return null;
    });
  return _loadPromises[model.id];
}

/** Клон сцен моделей (сохраняет скелет). */
export function cloneHeroScene(template) {
  return SkeletonUtils.clone(template.scene);
}

/** Поиск анимации по списку алиасов (case-insensitive, частичное совпадение). */
export function findAnimation(animations, nameOrAliases) {
  const names = Array.isArray(nameOrAliases) ? nameOrAliases : [nameOrAliases];
  for (const want of names) {
    const low = want.toLowerCase();
    const exact = animations.find((c) => c.name.toLowerCase() === low);
    if (exact) return exact;
  }
  for (const want of names) {
    const low = want.toLowerCase();
    if (low.length < 4) continue;
    const partial = animations.find((c) => c.name.toLowerCase().includes(low));
    if (partial) return partial;
  }
  return null;
}
