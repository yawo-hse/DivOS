// =============================================================
// DivOS — BoardView: тени солнца: карта теней, подгонка, флаги, кастомный проход.
// Mixin, вынесен из монолита js/view3d.js дословно (имена и this прежние):
// view3d.js подмешивает объект в BoardView.prototype через Object.assign.
// Контракт экстракции — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { TILE } from './view3dShared.js';

export const shadowMethods = {
  /**
   * Дефолты фрустума тени ДО setWorld (конструктор): скромная карта ±16 м —
   * тени в центре поля есть даже если setWorld ещё не звался; setWorld
   * перезаписывает точным фитом (_fitSunToBoard).
   */
  _initSunShadowDefaults() {
    if (!this.sun?.shadow?.camera) return;
    const cam = this.sun.shadow.camera;
    cam.left = -16;
    cam.right = 16;
    cam.top = 16;
    cam.bottom = -16;
    cam.near = 2;
    cam.far = 60;
    cam.updateProjectionMatrix();
  },

  /**
   * Фрустум карты теней солнца — под размер доски (запрос юзера: тени от
   * солнца). Ортокамера света смотрит на (0,0,0); полуширина — половина
   * диагонали доски + запас на драпированные края и кластеры жидкостей.
   */
  _fitSunToBoard(world) {
    if (!this.sun?.shadow?.camera || !world) return;
    const half = (Math.hypot(world.w, world.h) * TILE) / 2 + 3;
    const cam = this.sun.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half; // РЕГРЕССИЯ #204: было `= half` (top===bottom →
    // проекция вырождена: p5=Infinity, фрустум NaN, карта пуста, теней нет)
    cam.near = 2;
    cam.far = 60;
    cam.updateProjectionMatrix();
  },

  /**
   * Флаги теней на мешах СЦЕНЫ (не только board: трава/скала/река в env
   * тоже принимают тени). Unlit (MeshBasicMaterial — небо, подсветка зоны,
   * лента) не трогаем: свет они не получают, а castShadow от небесного
   * купола затенил бы всё. Прозрачные (жидкости, маркеры, декали) не
   * КИДАЮТ (искусственные пятна), но чужие получают. Вызовы: setWorld,
   * sync состояния, setSunShadows — не каждый кадр.
   */
  _applyShadowFlags() {
    if (!this.scene?.traverse) return;
    const on = this.sunShadows !== false;
    this.scene.traverse((o) => {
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
    for (const group of this._actors?.values() || []) {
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
    if (this.env?.traverse) {
      this.env.traverse((o) => {
        if (o.isMesh) o.castShadow = false;
      });
    }
  },

  /**
   * Карта теней — СВОЯ: создаётся один раз и отдаётся в sun.shadow.map.
   * Родной пасс three отключается (shadowMap.autoUpdate=false), СЭМПЛИНГ
   * остаётся родным (shadowMap.enabled=true — юниформы света биндятся).
   */
  _ensureShadowMap() {
    if (this._shadowMapRT || !this.renderer || !this.sun) return;
    const rt = new THREE.WebGLRenderTarget(2048, 2048, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
    });
    rt.texture.name = 'divos.shadowMap';
    this.sun.shadow.map = rt;
    this._shadowMapRT = rt;
    this._shadowMapOwn = true;
    this.renderer.shadowMap.autoUpdate = false; // пасс three off, сэмплинг on
  },

  /**
   * Свой depth-проход: силуэты кастеров в карту теней (MeshDepthMaterial
   * RGBADepthPacking — тот же, что у three). Не-кастеры (unlit/небо/hover/
   * fx/диск солнца) на время прохода скрываются. До рендера: updateMatrices
   * (матрица сэмплинга shadow.matrix + камера света).
   */
  _renderShadowDepth() {
    const r = this.renderer;
    const s = this.sun;
    if (!r || !s?.castShadow || !this.scene) return;
    this._ensureShadowMap();
    const rt = this._shadowMapRT;
    if (!rt) return;
    s.updateMatrixWorld(true);
    s.shadow.camera.updateProjectionMatrix(); // страховка от устаревшей проекции
    s.shadow.updateMatrices(s); // shadow.matrix (сэмплинг) + камера + фрустум
    const hide = [];
    this.scene.traverse((o) => {
      if (!o.isMesh && !o.isSprite && !o.isPoints && !o.isLine) return;
      if (o.visible === false) return;
      if (o.castShadow === true) return; // кастер — остаётся
      o.visible = false;
      hide.push(o);
    });
    const prevOverride = this.scene.overrideMaterial;
    this.scene.overrideMaterial = this._shadowDepthMat;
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
    r.render(this.scene, s.shadow.camera);
    if (r.info) {
      this._shadowPassInfo = {
        calls: r.info.render.calls - callsB,
        tris: r.info.render.triangles - trisB,
      };
      r.info.autoReset = prevAutoReset;
    } else this._shadowPassInfo = null;
    this.scene.overrideMaterial = prevOverride;
    r.setRenderTarget(prevRT);
    r.setClearColor(prevClearColor, prevClearAlpha);
    for (const o of hide) o.visible = true;
    this._shadowDepthDone = true;
  },

  /**
   * Ожидаемая глубина позиции героя в карте тени (viewZToOrthographicDepth
   * three): (viewZ + near) / (near - far). null — нет данных для расчёта.
   */
  _heroProbeExpect() {
    if (!this._heroProbePos || !this.sun?.shadow?.camera?.matrixWorldInverse) return null;
    const cam = this.sun.shadow.camera;
    const v = this._heroProbePos.clone().applyMatrix4(cam.matrixWorldInverse);
    return (v.z + cam.near) / (cam.near - cam.far);
  },

  /**
   * Запасной depth-пасс (диагностика/фолбэк): true → свой проход (RT создаётся,
   * autoUpdate=false), false → родной пасс three (autoUpdate=true; три
   * рисует в существующую карту, non-null map не пересоздаёт).
   */
  setShadowCustomPass(on) {
    this._shadowCustomPass = !!on;
    if (this.renderer) this.renderer.shadowMap.autoUpdate = !on;
  },

  /** Тумблер админки: тени от солнца вкл/выкл (без пересборки сцены). */
  setSunShadows(on = true) {
    this.sunShadows = !!on;
    if (this.sun) this.sun.castShadow = !!on;
    this._applyShadowFlags();
    try { localStorage.setItem('divosSunShadows', this.sunShadows ? '1' : '0'); } catch { /* storage может быть закрыт */ }
  },
};
