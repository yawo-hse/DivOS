// Герой: glTF с ригом и клипами. См. assets/characters/ (kaykit/, vuena/).
import { GLTFLoader } from './vendor/GLTFLoader.js';
import * as SkeletonUtils from './vendor/SkeletonUtils.js';

/**
 * Активная модель героя. null — примитивный гуманоид, пока не выбран .glb.
 * KayKit knight: assets/characters/kaykit/knight.glb (в репе как референс).
 */
export const HERO_GLB_PATH = null;
/** Сброс кэша браузера после замены файла — bump при обновлении модели. */
export const HERO_GLB_URL = HERO_GLB_PATH ? `${HERO_GLB_PATH}?v=1` : null;
const HERO_GLB_RESOURCE_PATH = HERO_GLB_PATH
  ? `${HERO_GLB_PATH.replace(/\/[^/]+$/, '/')}`
  : '';
/** Рост модели в файле (м), для scale = actorHeightM / HERO_GLB_HEIGHT_M. */
export const HERO_GLB_HEIGHT_M = 1.75;
/** Доп. поворот модели вокруг Y (радианы), если «идёт боком». */
export const HERO_MODEL_YAW = 0;

/** Приоритет имён клипов (KayKit / Mixamo-стиль). */
export const HERO_ANIM_NAMES = {
  idle: ['Idle_A', 'Idle_B', 'Idle', '2H_Melee_Idle', 'idle'],
  walk: ['Walking_A', 'Walking_B', 'Walk', 'walk'],
  attack: ['Hit_A', 'Hit_B', 'Punch', 'punch', 'Attack'],
};

/** Меньше — почти наверняка обрезанная загрузка (полный Knight ~1–4 MB). */
const HERO_GLB_MIN_BYTES = 200_000;

function assertGlbComplete(buf) {
  const u8 = new Uint8Array(buf);
  const magic = new TextDecoder().decode(u8.subarray(0, 4));
  if (magic !== 'glTF') {
    throw new Error('Ответ не GLB (магия glTF отсутствует) — проверь URL и кэш');
  }
  const declared = new DataView(buf).getUint32(8, true);
  if (buf.byteLength < HERO_GLB_MIN_BYTES) {
    throw new Error(
      `Файл слишком мал (${buf.byteLength} B, в заголовке ${declared} B). Докачайте knight.glb — assets/characters/kaykit/README.txt`,
    );
  }
  if (declared !== buf.byteLength) {
    throw new Error(
      `GLB обрезан: скачано ${buf.byteLength} B, в файле заявлено ${declared} B. Cmd+Shift+R или перекачайте knight.glb`,
    );
  }
}

let _template = null;
let _loadPromise = null;

export function loadHeroGltf() {
  if (!HERO_GLB_PATH || !HERO_GLB_URL) return Promise.resolve(null);
  if (_template) return Promise.resolve(_template);
  if (_loadPromise) return _loadPromise;
  if (typeof fetch === 'undefined') return Promise.resolve(null);
  const loader = new GLTFLoader();
  _loadPromise = fetch(HERO_GLB_URL)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${HERO_GLB_URL}`);
      return res.arrayBuffer();
    })
    .then((buf) => {
      assertGlbComplete(buf);
      return loader.parseAsync(buf, HERO_GLB_RESOURCE_PATH);
    })
    .then((gltf) => {
      _template = { scene: gltf.scene, animations: gltf.animations || [] };
      console.info(
        `Hero GLB OK (${_template.animations.length} clips): ${HERO_GLB_PATH}`,
      );
      return _template;
    })
    .catch((err) => {
      console.warn(
        'Hero GLB not loaded, fallback to primitives:',
        err?.message || err,
        `(запрос: ${HERO_GLB_URL})`,
      );
      _loadPromise = null;
      return null;
    });
  return _loadPromise;
}

export function cloneHeroScene(template) {
  return SkeletonUtils.clone(template.scene);
}

export function findAnimation(animations, nameOrAliases) {
  const names = Array.isArray(nameOrAliases) ? nameOrAliases : [nameOrAliases];
  for (const want of names) {
    const low = want.toLowerCase();
    const hit = animations.find((c) => c.name.toLowerCase() === low)
      || animations.find((c) => c.name.toLowerCase().includes(low));
    if (hit) return hit;
  }
  return null;
}