// Vuena CC0 — https://github.com/Vuena/free-low-poly-characters-cc0
import { GLTFLoader } from './vendor/GLTFLoader.js';
import * as SkeletonUtils from './vendor/SkeletonUtils.js';

export const HERO_GLB_URL = 'assets/characters/vuena/blocky_01_hero.glb';
/** В glTF ~1.8 м; подгонка под ACTOR_HEIGHT.HERO. */
export const HERO_GLB_HEIGHT_M = 1.8;

let _template = null;
let _loadPromise = null;

export function loadHeroGltf() {
  if (_template) return Promise.resolve(_template);
  if (_loadPromise) return _loadPromise;
  if (typeof fetch === 'undefined') return Promise.resolve(null);
  const loader = new GLTFLoader();
  _loadPromise = loader.loadAsync(HERO_GLB_URL)
    .then((gltf) => {
      _template = { scene: gltf.scene, animations: gltf.animations || [] };
      return _template;
    })
    .catch((err) => {
      console.warn('Hero GLB not loaded, fallback to primitives:', err?.message || err);
      _loadPromise = null;
      return null;
    });
  return _loadPromise;
}

export function cloneHeroScene(template) {
  return SkeletonUtils.clone(template.scene);
}

export function findAnimation(animations, name) {
  const low = name.toLowerCase();
  return animations.find((c) => c.name.toLowerCase() === low)
    || animations.find((c) => c.name.toLowerCase().includes(low));
}