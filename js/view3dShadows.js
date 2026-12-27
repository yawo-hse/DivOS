// =============================================================
// DivOS — BoardView: тени солнца: карта теней, подгонка, флаги, кастомный проход.
// Функции-модуль (пункт 3, вариант A): экспорт — функции (view, ...).
// Делегаты с прежними именами — методы BoardView в js/view3d.js.
// Контракт — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { TILE, storeSet } from './view3dShared.js';

/**
 * Дефолты фрустума тени ДО setWorld (конструктор): скромная карта ±16 м —
 * тени в центре поля есть даже если setWorld ещё не звался; setWorld
 * перезаписывает точным фитом (fitSunToBoard).
 */
export function _initSunShadowDefaults(view) {
  view._fitSunFrustum(16);
}

/**
 * Фрустум карты теней солнца — под размер доски (запрос юзера: тени от
 * солнца). Ортокамера света смотрит на (0,0,0); полуширина — половина
 * диагонали доски + запас на драпированные края и кластеры жидкостей.
 */
export function _fitSunToBoard(view, world) {
  if (world) view._fitSunFrustum((Math.hypot(world.w, world.h) * TILE) / 2 + 3);
}

export function _fitSunFrustum(view, half) {
  if (!view.sun?.shadow?.camera) return;
  const cam = view.sun.shadow.camera;
  cam.left = -half;
  cam.right = half;
  cam.top = half;
  // РЕГРЕССИЯ #204: было `= half` (top===bottom → проекция вырождена:
  // p5=Infinity, фрустум NaN, карта пуста, теней нет)
  cam.bottom = -half;
  cam.near = 2;
  cam.far = 60;
  cam.updateProjectionMatrix();
}

/**
 * Флаги теней на мешах СЦЕНЫ (не только board: трава/скала/река в env
 * тоже принимают тени). Unlit (MeshBasicMaterial — небо, подсветка зоны,
 * лента) не трогаем: свет они не получают, а castShadow от небесного
 * купола затенил бы всё. Прозрачные (жидкости, маркеры, декали) не
 * КИДАЮТ (искусственные пятна), но чужие получают. Вызовы: setWorld,
 * sync состояния, setSunShadows — не каждый кадр.
 */
export function _applyShadowFlags(view) {
  if (!view.scene?.traverse) return;
  const on = view.sunShadows !== false;
  view.scene.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const unlit = mats.some((m) => m.isMeshBasicMaterial);
    if (unlit) return;
    const transparent = mats.every((m) => m.transparent === true);
    o.castShadow = on && !transparent;
    o.receiveShadow = on;
    // Свой depth-проход: кастеры не режутся фрустумом ни в глубине,
    // ни в основном проходе — устраняет целый класс culling-сбоев.
    if (o.castShadow) o.frustumCulled = false;
  });
  // Актёры кастуют ВСЕГДА, даже с alpha-материалами (отзыв юзера: герой
  // на ящиках не отбрасывает тень — GLTF-модели с плащами/волосами
  // часто прозрачные и по общему правилу выпадали из depth-прохода).
  // Unlit-части (полоски HP) не кастуют — плоские «блики» над тенью.
  for (const group of view._actors?.values() || []) {
    group.traverse((o) => {
      if (!o.isMesh || o.material?.isMeshBasicMaterial) return;
      o.castShadow = on;
      o.receiveShadow = on;
      if (on) o.frustumCulled = false;
    });
  }
  // env — декорации ВОКРУГ доски (травяной диск r=80, скала-цоколь,
  // река, горы): кастовать НЕ должны. Гигантский травяной диск (Lambert,
  // непрозрачный) заполнял ВСЮ карту теней своей глубиной ≈ дистанции до
  // центра доски — силуэтов не видно, а плиты на той же высоте давали
  // глубину карты → теней нет (пробы 0.272 во всех точках, мин=ср).
  // receiveShadow остаётся: тени стен падают на траву вокруг поля.
  if (view.env?.traverse) {
    view.env.traverse((o) => {
      if (o.isMesh) o.castShadow = false;
    });
  }
}

/**
 * Карта теней — СВОЯ: создаётся один раз и отдаётся в sun.shadow.map.
 * Родной пасс three отключается (shadowMap.autoUpdate=false), СЭМПЛИНГ
 * остаётся родным (shadowMap.enabled=true — юниформы света биндятся).
 */
export function _ensureShadowMap(view) {
  if (view._shadowMapRT || !view.renderer || !view.sun) return;
  const rt = new THREE.WebGLRenderTarget(2048, 2048, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat,
  });
  rt.texture.name = 'divos.shadowMap';
  view.sun.shadow.map = rt;
  view._shadowMapRT = rt;
  view._shadowMapOwn = true;
  view.renderer.shadowMap.autoUpdate = false; // пасс three off, сэмплинг on
}

/**
 * Свой depth-проход: силуэты кастеров в карту теней (MeshDepthMaterial
 * RGBADepthPacking — тот же, что у three). Не-кастеры (unlit/небо/hover/
 * fx/диск солнца) на время прохода скрываются. До рендера: updateMatrices
 * (матрица сэмплинга shadow.matrix + камера света).
 */
export function _renderShadowDepth(view) {
  const r = view.renderer;
  const s = view.sun;
  if (!r || !s?.castShadow || !view.scene) return;
  view._ensureShadowMap();
  const rt = view._shadowMapRT;
  if (!rt) return;
  s.updateMatrixWorld(true);
  s.shadow.camera.updateProjectionMatrix(); // страховка от устаревшей проекции
  s.shadow.updateMatrices(s); // shadow.matrix (сэмплинг) + камера + фрустум
  const hide = [];
  view.scene.traverse((o) => {
    if (!o.isMesh && !o.isSprite && !o.isPoints && !o.isLine) return;
    if (o.visible === false) return;
    if (o.castShadow === true) return; // кастер — остаётся
    o.visible = false;
    hide.push(o);
  });
  const prevOverride = view.scene.overrideMaterial;
  view.scene.overrideMaterial = view._shadowDepthMat;
  const prevRT = r.getRenderTarget();
  const prevClearColor = new THREE.Color();
  r.getClearColor(prevClearColor);
  const prevClearAlpha = r.getClearAlpha();
  const prevAutoReset = r.info?.autoReset;
  if (r.info) r.info.autoReset = false; // счётчики пасса не сбросятся до чтения
  const callsB = r.info?.render?.calls ?? 0, trisB = r.info?.render?.triangles ?? 0;
  r.setClearColor(0xffffff, 1); // «далеко» = белый (конвенция packed depth)
  r.setRenderTarget(rt);
  r.clear();
  r.render(view.scene, s.shadow.camera);
  if (r.info) {
    view._shadowPassInfo = {
      calls: r.info.render.calls - callsB,
      tris: r.info.render.triangles - trisB,
    };
    r.info.autoReset = prevAutoReset;
  } else view._shadowPassInfo = null;
  view.scene.overrideMaterial = prevOverride;
  r.setRenderTarget(prevRT);
  r.setClearColor(prevClearColor, prevClearAlpha);
  for (const o of hide) o.visible = true;
  view._shadowDepthDone = true;
}

/**
 * Ожидаемая глубина позиции героя в карте тени (viewZToOrthographicDepth
 * three): (viewZ + near) / (near - far). null — нет данных для расчёта.
 */
export function _heroProbeExpect(view) {
  if (!view._heroProbePos || !view.sun?.shadow?.camera?.matrixWorldInverse) return null;
  const cam = view.sun.shadow.camera;
  const v = view._heroProbePos.clone().applyMatrix4(cam.matrixWorldInverse);
  return (v.z + cam.near) / (cam.near - cam.far);
}

/**
 * Запасной depth-пасс (диагностика/фолбэк): true → свой проход (RT создаётся,
 * autoUpdate=false), false → родной пасс three (autoUpdate=true; три
 * рисует в существующую карту, non-null map не пересоздаёт).
 */
export function setShadowCustomPass(view, on) {
  view._shadowCustomPass = !!on;
  if (view.renderer) view.renderer.shadowMap.autoUpdate = !on;
}

/** Тумблер админки: тени от солнца вкл/выкл (без пересборки сцены). */
export function setSunShadows(view, on = true) {
  view.sunShadows = !!on;
  if (view.sun) view.sun.castShadow = !!on;
  view._applyShadowFlags();
  storeSet('divosSunShadows', view.sunShadows ? '1' : '0');
}
