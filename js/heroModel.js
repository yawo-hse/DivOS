// Герой: glTF/glB с ригом. См. assets/characters/ (oga-knight/, kaykit/, vuena/).
import { GLTFLoader } from './vendor/GLTFLoader.js';
import * as SkeletonUtils from './vendor/SkeletonUtils.js';

/** glTF (.gltf+.bin) или .glb; null — примитивный гуманоид. */
export const HERO_GLB_PATH = 'assets/characters/oga-knight/knight.gltf';
/** bump ?v= при смене файла — сброс кэша браузера. */
export const HERO_GLB_URL = HERO_GLB_PATH ? `${HERO_GLB_PATH}?v=1` : null;
const HERO_GLB_RESOURCE_PATH = HERO_GLB_PATH
  ? `${HERO_GLB_PATH.replace(/\/[^/]+$/, '/')}`
  : '';
/** Рост модели в файле (м), для scale = actorHeightM / HERO_GLB_HEIGHT_M. */
export const HERO_GLB_HEIGHT_M = 1.75;
/** Доп. множитель визуального масштаба (0.92–1 = чуть меньше логического роста). */
export const HERO_GLB_SCALE = 0.94;
/** Ускорение клипа Walk относительно длительности шага (MOVE_MS_PER_CELL). */
export const HERO_WALK_ANIM_SPEED = 1.55;
/** Доп. поворот модели вокруг Y (радианы), если «идёт боком». */
export const HERO_MODEL_YAW = 0;

export const HERO_ANIM_NAMES = {
  idle: ['Idle', 'idle', 'Idle_A', '2H_Melee_Idle'],
  walk: ['Walk', 'walk', 'Walking_A', 'Walking_B'],
  attack: ['Attack', 'Hit_A', 'Hit', 'Punch'],
};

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

let _template = null;
let _loadPromise = null;

async function loadHeroFile(loader) {
  if (HERO_GLB_PATH.endsWith('.glb')) {
    const res = await fetch(HERO_GLB_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${HERO_GLB_URL}`);
    const buf = await res.arrayBuffer();
    assertGlbComplete(buf);
    return loader.parseAsync(buf, HERO_GLB_RESOURCE_PATH);
  }
  // .gltf: JSON + knight.bin + knight.png — GLTFLoader сам догружает соседние файлы.
  return loader.loadAsync(HERO_GLB_URL);
}

export function loadHeroGltf() {
  if (!HERO_GLB_PATH || !HERO_GLB_URL) return Promise.resolve(null);
  if (_template) return Promise.resolve(_template);
  if (_loadPromise) return _loadPromise;
  if (typeof fetch === 'undefined') return Promise.resolve(null);
  const loader = new GLTFLoader();
  _loadPromise = loadHeroFile(loader)
    .then((gltf) => {
      _template = { scene: gltf.scene, animations: gltf.animations || [] };
      console.info(
        `Hero glTF OK (${_template.animations.length} clips): ${HERO_GLB_PATH}`,
      );
      return _template;
    })
    .catch((err) => {
      console.warn(
        'Hero glTF not loaded, fallback to primitives:',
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