// =============================================================
// DivOS — простая 3D-сцена (Three.js)
// Правила боя этот модуль не знают: сюда приходят уже готовые
// клетки, актёры и подсветка. Замена картинки (Godot, нативный
// клиент) не должна трогать physics/combat/world.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { ELEMENTS, TILES } from './config.js';
import { FLOOR_TOP_M } from './scale.js';
import { Ragdoll } from './ragdoll.js?v=m193';
import { ENEMY_SPECS } from './enemyModels.js';
import { OVERLAY_LIFT, OVERLAY_ORDER, hoverRingHeightM } from './boardGeom.js?v=m193';
import { hoverBoardPosition } from './hoverPlacement.js?v=m193';
import { faceCells, jumpHoverFromDirectPick } from './hoverPick.js?v=m193';
import { HERO_DEFAULT_MODEL, loadHeroGltf } from './heroModel.js';
import { HoverShell } from './hoverShell.js';
import { zoneDebugDisplayLines } from './zoneDebug.js';
import { TILE, tileHeight, storeGet, storeSet, tickReport, disposeObject, createOverlayMesh, boardOffset } from './view3dShared.js';
import { tuneValue } from './tuning.js';
import {
  _makePanoramaTexture, _makeWaterTexture, _makeGroundTexture, _makeTerrainTexture,
  _makeMountainSpriteTexture, _makeCloudSpriteTexture, _makeStoneTexture, _makeWoodTexture,
  _makeFoliageTexture, _makeOilTexture,
} from './view3dTextures.js';
import { _collectZoneDiagnostics } from './view3dZoneDiagnostics.js';
import { debugReportMethods } from './view3dDebugReports.js';
import { cameraMethods } from './view3dCamera.js';
import { hoverMethods } from './view3dHover.js';
import { terrainMethods } from './view3dTerrain.js';
import { propMethods } from './view3dProps.js';
import { relocateMethods } from './view3dRelocate.js';
import { fieldMethods } from './view3dFields.js';
import { zoneMethods } from './view3dZones.js';
import { _ribbonGeometry, _ribbonMesh, _syncCastZone, _syncAimGeo } from './view3dCastZone.js';
import {
  _initSunShadowDefaults, _fitSunToBoard, _fitSunFrustum, _applyShadowFlags, _ensureShadowMap,
  _renderShadowDepth, _heroProbeExpect, setShadowCustomPass, setSunShadows,
} from './view3dShadows.js';
import { actorMethods } from './view3dActors.js';
import { actorModelMethods } from './view3dActorModels.js';
import { fxMethods } from './view3dFx.js';

export class BoardView {
  constructor(canvas) {
    this.canvas = canvas;
    this.w = canvas?.clientWidth || 800;
    this.h = canvas?.clientHeight || 600;
    this.dpr = 1;

    this.zoom = 1;
    this.rot = 0;
    this.yawDrag = 0;
    this.pitchDrag = 0;
    this.yaw0 = Math.PI / 4;
    this.pitch0 = tuneValue('visual.camera.pitchTactical');
    this.baseDistance = tuneValue('visual.camera.baseDistance');
    this.mode = 'tactical';
    this.follow = null;
    this.followDist = tuneValue('visual.camera.followDist');
    this.fpFov = tuneValue('visual.camera.fovFirst');
    /** Страж позы (poseGuard.js); снимается в настройках «Использовать position guard». */
    this.poseGuardEnabled = true;
    // Сглаженный угол поворота камеры по направлению героя (facing). В 1-м/3-м
    // лице камера следует за ходом героя, но плавно (ease), а не мгновенным
    // рывком, как было, когда yaw брался напрямую из who.facing. yawDrag
    // (drag пользователя) по-прежнему применяется синхронно.
    this._smoothFacingYaw = 0;
    this._smoothFacingStale = true;

    this.target = new THREE.Vector3();
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#8ec8ef');
    this.camera = new THREE.PerspectiveCamera(42, this.w / this.h, 0.05, 200);
    this.raycaster = new THREE.Raycaster();
    this._ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._hit = new THREE.Vector3();
    this._ndc = new THREE.Vector2();
    // Ховер-перф (#237): версии статики для кэшей targets/BVH + dirty-пик.
    this._slabsVer = 0;
    this._objsVer = 0;
    this._decorVer = 0;
    this._hoverTargetsCache = null;
    this._hoverBvhCache = null;
    this._hoverDynBvhCache = null;
    this._pickCache = null;
    this._pickDirty = true;
    this._pickCam = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 0 };
    this._dummy = new THREE.Object3D();
    this._fieldColors = new Map();

    this.world = null;
    this.renderer = null;
    this._slabs = [];
    this._tileOf = new Map();
    this._slabKey = '';
    this._actors = new Map();
    this._markers = new Map();
    this._floats = new Map();
    this._label = null;
    this._textures = {};
    this._cliff = null;
    this._skyMat = null;
    this._waterPlane = null;
    // Декор объектов поля (куст, ящик, бочка, кристалл, вода, нефть) —
    // отдельные меши со своими текстурами и плавной геометрией.
    this._objects = new THREE.Group();
    this._objMeshes = new Map();
    this._propSlides = new Map();
    // Полоски HP пропов (решение юзера 2026-11-29): сцен-левел unlit-меши,
    // следуют за мешом пропа (в т.ч. в полёте). Хоткей H — вкл/выкл вместе
    // с полосками актёров.
    this._propBars = new Map();
    this._propBarGroup = null;
    // «Живые пропы» ч.2: ПОСТОЯННЫЕ тела (cannon-es) — непрерывная поза у
    // физики, клетка у ядра; факты контактов и осадка — наверх (bridge).
    // Ленивая инициализация; карри-перестановка (мышь+Q/E) в this._relocate.
    this._propBodies = null;
    this._bodiesHfKey = null;
    this._bodiesStaticsSig = null;
    this.onPropFacts = null;
    this.onPropSettle = null; // [{oid, fx, fy}] — ядро следует за физикой
    this._relocate = null; // { oid, srcFx, srcFy, srcFz, h, aimFx, aimFy, sx, sy }
    this._relocateGroup = null;
    this._waterMeshes = [];
    this._gravCellsCache = null;
    this._gravReport = { zones: 0, lifts: 0, awake: 0 };
    this._liquids = new THREE.Group();
    this._liquidMeshes = [];
    this._liquidKey = '';

    this._geos = {
      field: new THREE.BoxGeometry(0.86, 0.07, 0.86),
      hl: new THREE.BoxGeometry(1, 0.04, 1),
      body: new THREE.CapsuleGeometry(0.28, 0.4, 4, 8),
      head: new THREE.SphereGeometry(0.2, 12, 10),
      bar: new THREE.BoxGeometry(0.46, 0.06, 0.08),
      cone: new THREE.ConeGeometry(0.13, 0.32, 6),
      ring: new THREE.TorusGeometry(0.22, 0.035, 6, 14),
      sphere: new THREE.SphereGeometry(0.18, 10, 8),
    };

    // Контраст теней (отзыв юзера: «тени еле видно»): линейный перепад
    // 46% после sRGB-конверсии выглядит на ~25% — washout от амбиента.
    // Новые значения держат общую освещённость той же (~2.1, см.
    // _scaleColorLit), но режут тени до ~0.375 шкалы (визуально −36%).
    const hemi = new THREE.HemisphereLight(0xe8eeff, 0x3a342c, tuneValue('visual.light.hemi'));
    const sun = new THREE.DirectionalLight(0xfff6ea, tuneValue('visual.light.sun'));
    sun.position.set(
      tuneValue('visual.light.sunX'),
      tuneValue('visual.light.sunY'),
      tuneValue('visual.light.sunZ'),
    );
    this._hemi = hemi;
    // Тени от солнца (запрос юзера): карта теней на направленном свете;
    // границы фрустума — под размер доски (_fitSunToBoard в setWorld).
    this.sunShadows = true;
    // Полоски HP (актёры + пропы): включены по умолчанию; хоткей H, persist.
    this._hpBars = storeGet('divosHpBars') !== '0';
    // Персист тумблера админки — сильнее дефолта настроек: если юзер
    // выключил тени галкой админки, настройки их не включат обратно.
    const sunPref = storeGet('divosSunShadows');
    if (sunPref === '0') this.sunShadows = false;
    else if (sunPref === '1') this.sunShadows = true;
    sun.castShadow = this.sunShadows;
    // Подсветка зоны доходимости: персист админки, дефолт ВКЛ.
    this.zoneHighlight = storeGet('divosZoneHighlight') !== '0';
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = tuneValue('visual.shadow.bias');
    sun.shadow.normalBias = tuneValue('visual.shadow.normalBias');
    this.sun = sun;
    this._initSunShadowDefaults();
    // Видимое «условное солнце» (запрос юзера «источник света ты поставил?»):
    // яркий unlit-диск в положении источника — виден глазами и служит
    // проверкой свежести сборки; raycast выключен, теней не делает.
    const sunDisc = createOverlayMesh(
      new THREE.SphereGeometry(0.55, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xfff3c4 }),
    );
    sunDisc.position.copy(sun.position);
    this._sunDisc = sunDisc;
    this.scene.add(sunDisc);
    // Helper фрустума тени — в debug-режиме (setDebug).
    this._sunShadowHelper = new THREE.CameraHelper(sun.shadow.camera);
    this._sunShadowHelper.visible = false;
    this.scene.add(this._sunShadowHelper);
    // Собственный depth-проход (bypass): родной пасс three (r170) на этом
    // рантайме даёт ПУСТУЮ карту (пробы 255,255,255,255 — белая = «далеко»)
    // при здоровой конфигурации. Рисуем силуэты сами тем же материалом
    // (MeshDepthMaterial RGBADepthPacking) в ту же карту; сэмплинг — родной.
    this._shadowDepthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this._shadowMapRT = null;
    this._shadowDepthDone = false;
    // Дефолт — РОДНОЙ пасс three: пустая карта была следствием вырожденной
    // проекции (top===bottom, #204), а не пасса. Свой depth-проход —
    // запасной режим (галка админки, setShadowCustomPass).
    this._shadowCustomPass = false;
    const fill = new THREE.DirectionalLight(0x9db4ff, tuneValue('visual.light.fill'));
    fill.position.set(-6, 8, -4);
    this._fill = fill;
    this.scene.add(hemi, sun, fill);
    // Цель направленного света обязана быть в графе сцены (каноничное
    // требование three для DirectionalLight): у не-добавленной цели
    // matrixWorld не обновляется автоматически. Дефолт (0,0,0) — центр поля.
    this.scene.add(sun.target);

    this.env = new THREE.Group();
    this.scene.add(this.env);
    this.board = new THREE.Group();
    this.scene.add(this.board);
    this._wallDecor = new THREE.Group();
    this.board.add(this._wallDecor);
    this.board.add(this._objects);
    this.board.add(this._liquids);
    this._moveHl = new THREE.Group();
    this._moveJumpHl = new THREE.Group();
    this._propQuads = new Map(); // oid → квад цели прыжка, следующий за телом
    this._moveHlKey = '';
    this.labelAtTileCenter = false;
    this._moveHlMat = null;
    this._moveJumpFillMat = null;
    this._moveWalkFillMat = null;
    this.scene.add(this._moveHl);
    this.scene.add(this._moveJumpHl);
    this.fx = new THREE.Group();
    this.scene.add(this.fx);
    this._buildEnvironment();

    this._moveInst = this._makeInstances(0x5dff9a, 0.55);
    this._spellInst = this._makeInstances(0xffffff, 0.28);
    this._aoeInst = this._makeInstances(0xffb347, 0.5);
    this._shadeInst = this._makeInstances(0x1a1a22, 0.45);
    this.scene.add(this._moveInst, this._spellInst, this._aoeInst, this._shadeInst);

    // Курсор наведения — мягкий круг (диск + кольцо), а не квадрат клетки:
    // квадрат выдаёт сетку даже там, где её не должно быть видно.
    // UNLIT Basic (урок #211): Lambert на обмотке «фронт вниз» давал ЧЁРНОЕ
    // кольцо (шейдер DoubleSide переворачивает нормаль → тёмная полусфера);
    // ховер = UI-маркер, цвет должен быть стабильным как у зоны (эталон).
    this._hover = new THREE.Group();
    const hoverDisc = createOverlayMesh(
      new THREE.CylinderGeometry(0.4, 0.4, 0.03, 24),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.18, depthWrite: false }),
      OVERLAY_ORDER.hoverMarker,
    );
    const hoverRing = createOverlayMesh(
      new THREE.RingGeometry(0.36, 0.44, 32),
      // Курсор всегда виден: за гребнем холма/ящиком дуга кольца не тонет
      // (перекрытие «дальней» стороны — главный residual на склонах).
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false, depthTest: false }),
      OVERLAY_ORDER.hoverMarker,
    );
    hoverRing.rotation.x = -Math.PI / 2;
    this._hover.add(hoverDisc, hoverRing);
    // hoverMarker: выше квадов зоны (flushQuad) и ленты контура (outline) —
    // иначе оверлеи зоны рисуются поверх кольца наведения.
    this._hoverFlatParts = [hoverDisc, hoverRing]; // плоский вариант (карты без рельефа)
    this._hoverTerrain = this._makeTerrainHover(); // ЕДИНЫЙ ховер-кружок: живёт В СЦЕНЕ (мировые координаты)
    this.scene.add(this._hoverTerrain);
    // SHELL-ХОВЕР (#224, эксперимент): экранная сферическая оболочка.
    // Тумблер админки (традиция #198/#207/#210); марш остаётся дефолтом
    // до живой сравки юзером. Видимость честная: сплэты только на видимых
    // поверхностях (решение юзера, отладочная директива «всегда видимо»
    // отменена).
    this._hoverShell = new HoverShell(this);
    // ДЕФОЛТ — SHELL (вердикт юзера после живой сравки dev-green-86..88:
    // «на порядки лучше... принципиально реалистичнее», веха в main).
    // Марш #207–#223 живёт как legacy за тумблером админки (unchecked);
    // удаление — отдельный PR после обкатки дефолта.
    this._hoverShellMode = true;
    this.scene.add(this._hoverShell.mesh);
    if (storeGet('divosHoverShell') === '0') this._hoverShellMode = false;
    this._hoverShell.setEnabled(this._hoverShellMode);
    this._hover.renderOrder = OVERLAY_ORDER.outline;
    this._hover.visible = false;
    this.scene.add(this._hover);
    // Вертикальный ховер как отдельный маркер упразднён (#222, вариант A):
    // один обтекающий маркер _hoverTerrain обслуживает ЛЮБУЮ ориентацию.

    this._heroGltf = null;
    this._heroModelId = HERO_DEFAULT_MODEL;
    this.setHeroModel(HERO_DEFAULT_MODEL);

    // Skinned-модели врагов (спеки visual в enemyModels.js): предзагрузка
    // с кэшем loadHeroGltf. Когда шаблон готов, _actorModelKind начинает
    // возвращать 'heroGltf' и группа пересобирается сама (проверка kind).
    this._enemyGltfs = {};
    for (const spec of Object.values(ENEMY_SPECS)) {
      const v = spec.visual;
      if (!v || this._enemyGltfs[v.modelId]) continue;
      loadHeroGltf(v.modelId).then((t) => {
        if (t) this._enemyGltfs[v.modelId] = t;
      });
    }

    this._tryRenderer();
    this.syncCamera();
    this._ensureBuildBadge();
  }

  /** Штамп сборки всегда на экране: по нему видно, что подтянулся новый ragdoll.js, а не кэш. */
  _ensureBuildBadge() {
    if (this._debugBadge || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'divos-build';
    el.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:40;font:11px/1.35 ui-monospace,monospace;color:#e8f6ff;background:rgba(8,16,28,.92);padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre;max-width:48vw;max-height:42vh;overflow:auto';
    document.body.appendChild(el);
    this._debugBadge = el;
    this._debug = storeGet('divosDebug') === '1';
    this._debugLow = new Map();
    this._ac ??= new AbortController();
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'F8') return;
      e.preventDefault();
      this.setDebug(!this._debug);
    }, { signal: this._ac.signal }); // dispose() снимает: иначе 2-я сессия = F8 ×2
    this._refreshBuildBadge([]);
  }

  /**
   * Конец сессии (повторный init моста): F8-слушатель снят, бейдж сборки
   * убран (не дублируется), WebGL-контекст освобождён (лимит контекстов
   * браузера). Идемпотентно.
   */
  dispose() {
    try { this._ac?.abort(); } catch { /* */ }
    this._ac = null;
    this._debugBadge?.remove?.();
    this._debugBadge = null;
    const r = this.renderer;
    this.renderer = null;
    if (r) {
      try { r.setAnimationLoop?.(null); r.dispose?.(); r.forceContextLoss?.(); } catch { /* контекст уже потерян */ }
    }
  }

  setDebug(on) {
    this._debug = !!on;
    storeSet('divosDebug', this._debug ? '1' : '0');
    this._refreshBuildBadge([]);
  }

  _refreshBuildBadge(actors) {
    const el = this._debugBadge;
    if (!el) return;
    const build = Ragdoll.build || 'ragdoll.js из кэша';
    const core = (typeof window !== 'undefined' && window.__divos?.coreBuild) || null;
    const lines = [`сборка ${build}`];
    if (core) lines.push(`ядро: ${core}`); // расхождение с «сборка» = устаревший .NET-кэш
    const lastPose = this.poseLog?.[this.poseLog.length - 1];
    if (lastPose && this._debug) lines.push(lastPose.text);
    if (this._debug) {
      lines.push('отладка F8: вкл · 📋 зона → буфер · __divosZoneDebug.copyZoneSnapshot()');
      for (const zl of zoneDebugDisplayLines(12)) lines.push(zl);
      for (const a of actors || []) {
        if (a.isPlayer) continue;
        const key = a.id != null ? `id:${a.id}` : `p:${a.x},${a.y},${a.name}`;
        const group = this._actors?.get(key);
        if (!group) continue;
        const minY = this._actorMeshMinY(group);
        const low = Math.min(this._debugLow.get(key) ?? minY, minY);
        this._debugLow.set(key, low);
        const rag = this._ragdoll?.activeFor?.(a) ? 'ragdoll' : 'стойка';
        const under = minY < 0.02;
        lines.push(`${a.template || a.name} ${rag} minY=${minY.toFixed(3)} low=${low.toFixed(3)} groupY=${group.position.y.toFixed(3)}${under ? ' ПОД ПОЛОМ' : ''}`);
      }
    }
    el.textContent = lines.join('\n');
    el.style.color = lines.some((l) => l.includes('ПОД ПОЛОМ') || l.includes('кэша')) ? '#ffb4a8' : '#e8f6ff';
  }

  _makeInstances(color, opacity) {
    const mat = new THREE.MeshLambertMaterial({
      color, transparent: true, opacity, depthWrite: false,
    });
    const mesh = new THREE.InstancedMesh(this._geos.hl, mat, 400);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.renderOrder = OVERLAY_ORDER.fill;
    return mesh;
  }

  _tryRenderer() {
    const canvas = this.canvas;
    if (!canvas || typeof canvas.getContext !== 'function') return;
    if (typeof WebGLRenderingContext === 'undefined') return;
    let gl = null;
    try {
      gl = canvas.getContext('webgl2', { antialias: true, alpha: false })
        || canvas.getContext('webgl', { antialias: true, alpha: false });
    } catch { return; }
    if (!gl || typeof gl.getParameter !== 'function') return;
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true, alpha: false });
      this.renderer.setPixelRatio(this.dpr);
      this.renderer.setSize(this.w, this.h, false);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      // Shadow map включена ДО первого рендера (после — требовала бы
      // needsUpdate на всех материалах). Тени режутся флагом sun.castShadow.
      // Дефолт — РОДНОЙ пасс three (autoUpdate=true): вырожденная матрица
      // была единственной причиной пустой карты (#204), кастомный пасс —
      // запасной режим (галка админки).
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this._shadowCustomPass = false;
    } catch {
      this.renderer = null;
    }
  }

  resize(w, h, dpr = 1) {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.dpr = dpr;
    this.camera.aspect = this.w / this.h;
    this.camera.updateProjectionMatrix();
    if (this.renderer) {
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(this.w, this.h, false);
    }
    this.syncCamera();
  }

  /** Спека стихии: МЕТА мира (world.meta.elements — фаза B, PR-C) первична;
   * ELEMENTS — ЯВНЫЙ fallback для headless-тестов и кадров до первой меты
   * (parity гарантирует равенство меты и fallback-копии). */
  _elementSpec(el) {
    if (!el) return null;
    return this.world?.meta?.elements?.[el] || ELEMENTS[el] || null;
  }

  /** Карточка из МЕТЫ по каноническому id (фаза B, C2): палитра/текстуры —
   * данные карточки; null — меты нет (ранние кадры) → fallback TILES
   * (parity-фикстура ≡ мета). id — CORE-канонические константы (Config.cs). */
  _metaTile(id) { return this.world?.meta?.tiles?.[String(id)] || null; }
  _floorColor() { return this._metaTile(0)?.color || TILES.FLOOR.color; }
  _stoneColor() { return this._metaTile(1)?.color || TILES.STONE.color; }

  setWorld(world) {
    this.world = world;
    this._clearBoard();
    // Новый мир = новая нумерация фактов взрывов (seq монотонен внутри
    // одного ядра) — дедупликатор обломков сбрасывается.
    this._debrisSeenSeq = null;
    this._slabsVer++;
    this._objsVer++;
    this._pickDirty = true;
    if (!world) return;
    if (this._cliff) {
      this._cliff.scale.set(world.w + 0.7, 1, world.h + 0.7);
    }
    this.baseDistance = Math.max(12, Math.hypot(world.w, world.h) * 0.92);
    this.target.set(0, 0, 0);
    this._slabKey = '';
    this._rebuildSlabs();
    this._fitSunToBoard(world); // фрустум тени — под размер доски
    this._applyShadowFlags();
    // Страховка: shadowMap обязана быть включена до первого рендера —
    // после потребовался бы needsUpdate всех материалов.
    if (this.renderer && !this._shadowCustomPass) {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.autoUpdate = true; // native-дефолт
    }
    if (this._sunShadowHelper) this._sunShadowHelper.visible = false;
    // Маркеры полей (огонь/лужи/туман) стоят на ОТРИСОВАННОЙ поверхности:
    // tileHeight без elevM топил маркер под плиту холма.
    const groundAt = this._makeGroundSampler();
    for (let y = 0; y < world.h; y++) {
      for (let x = 0; x < world.w; x++) this._syncField(x, y, world.get(x, y), groundAt(x, y));
    }
    this.syncCamera();
  }

  _clearBoard() {
    for (const mesh of this._slabs) disposeObject(mesh, this.board);
    this._slabs = [];
    this._tileOf.clear();
    this._slabKey = '';
    this._slabsVer++;
    this._clearWallDecor();
    for (const group of this._actors.values()) this.board.remove(group);
    for (const mesh of this._markers.values()) this.board.remove(mesh);
    this._actors.clear();
    this._markers.clear();
    this._fieldColors.clear();
    this._disposeFloats();
    this._clearObjects();
    this._clearMoveHighlight();
  }

  _clearObjects() {
    for (const mesh of this._objMeshes.values()) disposeObject(mesh, this._objects);
    this._objMeshes.clear();
    this._propSlides.clear();
    this._clearLiquids();
    this._waterMeshes.length = 0;
  }

  _clearLiquids() {
    this._disposeLiquidMeshes();
    this._liquidKey = '';
  }

  _clearWallDecor() {
    if (!this._wallDecor) return;
    this._decorVer++;
    this._pickDirty = true;
    while (this._wallDecor.children.length) disposeObject(this._wallDecor.children.pop());
  }

  cellPos(x, y, lift = 0) {
    const { offX, offY } = boardOffset(this.world);
    return new THREE.Vector3((x - offX) * TILE, lift, (y - offY) * TILE);
  }

  worldToCell(wx, wz) {
    const { offX, offY } = boardOffset(this.world);
    return {
      x: Math.round(wx / TILE + offX),
      y: Math.round(wz / TILE + offY),
    };
  }

  // ---- Перестановка (заклинание «Перестановка»): мышь — горизонталь,
  // Q/E — высота, сфера достижимости 9 м от точки взятия; отпущенный в
  // воздухе предмет честно падает (постоянное тело). ----

  /** Мета тайла для подсветки: shadowWorld из bridge иногда без jumpable в cell.tile. */
  _tileAtCell(x, y) {
    const cell = this.world?.get(x, y);
    if (!cell) return null;
    if (cell.tile) return cell.tile;
    if (cell.id != null) {
      for (const t of Object.values(TILES)) {
        if (t.id === cell.id) return t;
      }
    }
    return null;
  }

  /**
   * Цвет заливки для ОСВЕЩАЕМОГО материала: суммарный свет сцены на
   * горизонтальной поверхности (солнце ~1.0 + hemi ~0.9 + fill ~0.26)
   * ≈ 2.1 от шкалы — множитель 0.47 даёт под полным солнцем прежний
   * белый; в тени солнца заливка темнеет вместе с землёй.
   */
  /** Тумблер админки: ховер марш (эталон) vs shell-сэмплер (#224, эксперимент). */
  setHoverShell(on = false) {
    this._hoverShellMode = !!on;
    this._hoverShell.setEnabled(this._hoverShellMode);
    if (!on) this._hoverRingKey = null; // марш перестраивается при возврате
  }

  /** Хоткей H (решение юзера 2026-11-29): полоски HP актёров и пропов
   * вкл/выкл. Persist — divosHpBars ('0' = выключены). */
  setHpBars(on) {
    this._hpBars = !!on;
    for (const group of this._actors?.values() || []) if (group.userData?.hp) group.userData.hp.visible = this._hpBars;
    for (const bar of this._propBars?.values() || []) bar.visible = this._hpBars;
    storeSet('divosHpBars', this._hpBars ? '1' : '0');
  }

  toggleHpBars() { this.setHpBars(!this._hpBars); return this._hpBars; }

  /**
   * Тумблер админки: подсветка зоны доходимости (лента + заливка + площадки
   * прыжка). off — текущая подсветка снимается и новые зоны не строятся;
   * on — ключ кэша сбрасывается, следующая синхронизация перестроит.
   * Прицеливание заклинаниями не затрагивается (отдельный визуал).
   */
  setZoneHighlight(on = true) {
    this.zoneHighlight = !!on;
    storeSet('divosZoneHighlight', this.zoneHighlight ? '1' : '0');
    if (!on) {
      this._clearMoveHighlight();
      this._moveJumpHl.clear();
    }
    this._moveHlKey = ''; // принудительная перестройка при включении
  }

  _paintInstances(inst, cells, yLift, colorHex) {
    const use = Math.min(cells.length, 400);
    if (colorHex) inst.material.color.set(colorHex);
    for (let i = 0; i < use; i++) {
      const t = cells[i];
      const tile = this.world?.get(t.x, t.y);
      const top = tileHeight(tile);
      const p = this.cellPos(t.x, t.y, top + yLift);
      this._dummy.position.copy(p);
      this._dummy.scale.set(1, 1, 1);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.updateMatrix();
      inst.setMatrixAt(i, this._dummy.matrix);
    }
    inst.count = use;
    inst.instanceMatrix.needsUpdate = true;
  }

  /** Живые параметры света/теней из панели тюнинга (перечитываются в sync). */
  _syncLightTuning() {
    const seen = this._lightTune || (this._lightTune = {});
    const num = (key, obj, prop) => {
      const v = tuneValue(key);
      if (seen[key] !== v) { seen[key] = v; if (obj) obj[prop] = v; }
    };
    num('visual.light.hemi', this._hemi, 'intensity');
    num('visual.light.fill', this._fill, 'intensity');
    num('visual.light.sun', this.sun, 'intensity');
    const sx = tuneValue('visual.light.sunX'), sy = tuneValue('visual.light.sunY'), sz = tuneValue('visual.light.sunZ');
    const sKey = `${sx}|${sy}|${sz}`;
    if (seen.sunPos !== sKey) {
      seen.sunPos = sKey;
      if (this.sun) {
        this.sun.position.set(sx, sy, sz);
        if (this._sunDisc) this._sunDisc.position.copy(this.sun.position);
      }
    }
    if (this.sun?.shadow) {
      const b = tuneValue('visual.shadow.bias');
      if (seen.bias !== b) { seen.bias = b; this.sun.shadow.bias = b; }
      const nb = tuneValue('visual.shadow.normalBias');
      if (seen.normalBias !== nb) { seen.normalBias = nb; this.sun.shadow.normalBias = nb; }
    }
  }

  sync(state) {
    if (!this.world) return;
    this._syncLightTuning();
    const time = state.time || 0;
    this._rebuildSlabs();
    for (let y = 0; y < this.world.h; y++) {
      for (let x = 0; x < this.world.w; x++) this._ensureTile(x, y, false);
    }
    if ([...this._markers.values()].some((m) => m.userData.floating)) {
      const groundAt = this._makeGroundSampler();
      for (const marker of this._markers.values()) {
        if (marker.userData.floating && marker.userData.cell) {
          const { x, y } = marker.userData.cell;
          const top = groundAt(x, y); // рельеф: tileHeight топил облако под холм
          marker.position.y = top + OVERLAY_LIFT.fieldMarker + Math.sin(time * 1.8 + x * 0.7 + y * 0.5) * 0.05;
        }
        if (marker.userData.gravPulse && marker.userData.cell) {
          // Пульс 3D-столба гравитации: лёгкое «дыхание» радиуса/прозрачности.
          const gp = marker.userData.gravPulse;
          const pulse = Math.sin(time * 2.4 + gp.phase) * 0.5 + 0.5;
          const cyl = marker.children.find((c) => c.geometry?.type === 'CylinderGeometry');
          if (cyl) {
            cyl.material.opacity = 0.12 + pulse * 0.1;
            cyl.scale.x = cyl.scale.z = 1 + pulse * 0.06;
          }
        }
      }
    }
    if (this._textures.water) {
      this._textures.water.offset.x = (time * 0.015) % 1;
      this._textures.water.offset.y = (time * 0.008) % 1;
    }
    // Волна только вверх-вниз в пределах зазора над полом.
    // Пол на FLOOR_TOP_M (0.05), вода на 0.08: амплитуда больше ~0.02
    // уводит вершины под землю, и в луже появляются дыры. У нефти волны нет.
    // Антигравитация над водой поднимает поверхность столбом к потолку зоны
    // («вода взлетела»): подъём тает к краям зоны и по высоте клетки.
    if (this._waterMeshes.length) {
      const floorClear = FLOOR_TOP_M + 0.012;
      const gcells = this._waterGravCells(time);
      for (const m of this._waterMeshes) {
        const geo = m.geometry;
        const arr = geo.attributes.position.array;
        const base = m.userData.basePos;
        const cx = m.position.x;
        const cz = m.position.z;
        for (let i = 0; i < arr.length; i += 3) {
          const dx = base[i] + cx;
          const dz = base[i + 2] + cz;
          const ripple = Math.sin(time * 2.2 + dx * 3 + dz * 3) * 0.008
            + Math.sin(time * 1.4 + dx * 5 - dz * 4) * 0.004;
          arr[i + 1] = Math.max(floorClear, base[i + 1] + ripple);
          if (gcells) {
            let near = null;
            for (const gc of gcells) {
              const d2 = (dx - gc.mx) ** 2 + (dz - gc.mz) ** 2;
              if (!near || d2 < near.d2) near = { d2, gc };
            }
            if (near && near.d2 < 1.2) {
              const fall = Math.max(0, 1 - Math.sqrt(near.d2) / 1.1); // тает к краю зоны
              const surge = near.gc.k * fall;
              arr[i + 1] += (near.gc.ceil - 0.1 - arr[i + 1]) * surge * 0.04; // взлетает к потолку
              arr[i + 1] += Math.sin(time * 3 + dx * 4 + dz * 4) * 0.05 * surge; // живая рябь подъёма
            }
          }
        }
        geo.attributes.position.needsUpdate = true;
      }
    }
    if (this._skyMat && state.weather) {
      const tint = {
        clear: '#ffffff',
        rain: '#9cb8d6',
        storm: '#6d7fa3',
        drought: '#ffd6ad',
        fog: '#cfdbe6',
        snow: '#e3f0ff',
      }[state.weather] || '#ffffff';
      this._skyMat.color.set(tint);
    }
    this._paintInstances(this._moveInst, [], OVERLAY_LIFT.instMove, '#5dff9a');
    this._syncMoveHighlight(state.moveZone, state.moveHoverKeys, state.moveJumpKeys, state.moveClimbKeys, {
      externalZone: !!state.externalZone,
    });
    this._paintInstances(this._spellInst, state.spellTiles || [], OVERLAY_LIFT.instSpell, state.aimColor || '#ffffff');
    try { this._syncCastZone(state.castZone, state.aimColor || '#ffffff'); }
    catch (e) { console.warn('castZone', e); }
    this._paintInstances(this._aoeInst, state.aoeTiles || [], OVERLAY_LIFT.instAoe, state.aoeColor || state.aimColor || '#ffb347');
    try { this._syncAimGeo(state.aimGeo || null, state.aimColor || '#ffffff'); }
    catch (e) { console.warn('aimGeo', e); }
    if (this._shadeInst) this._paintInstances(this._shadeInst, state.aimShade || [], OVERLAY_LIFT.instShade, '#1a1a22');

    const hover = state.hover && this.world.get(state.hover.x, state.hover.y) ? state.hover : null;
    let hoverPlacement = null;
    let hoverRingY = null;
    // СТРАХОВКА КАДРА (урок #210–#212: скрытый TypeError в ховере дважды
    // «убивал» кольцо). Ховер не имеет права ломать кадр: ошибка ловится
    // и попадает в отчёт отладки (режим «ошибка»).
    try {
      // Валидность (ЦВЕТ кольца): прежние правила посадки (CanLand-паритет).
      let showHover = !!hover;
      if (showHover && !state.targeting) {
        const z = state.moveZone;
        const hx0 = Number.isFinite(hover.fx) ? hover.fx : hover.x;
        const hy0 = Number.isFinite(hover.fy) ? hover.fy : hover.y;
        const heroA = (state.actors || []).find((a) => a.isPlayer);
        const ownCell = !!heroA && heroA.x === hover.x && heroA.y === hover.y;
        const occupied = (state.actors || []).some((a) =>
          (!heroA || a !== heroA) && a.x === hover.x && a.y === hover.y);
        const directJump = jumpHoverFromDirectPick({
          pickDirect: !!hover.pickDirect,
          x: hover.x,
          y: hover.y,
          jumpKeys: this._moveJumpKeys || [],
          climbKeys: this._moveClimbKeys || [],
          occupied,
          ownCell,
        });
        if (directJump === true) {
          showHover = true;
        } else if (directJump === false) {
          showHover = false;
        } else if (z && z.ruleCore) {
          showHover = ownCell || (!occupied && typeof z.contains === 'function' && z.contains(hx0, hy0));
        } else if (this._moveHlSet && this._moveHlSet.size > 0
            && !this._moveHlSet.has(`${hover.x},${hover.y}`)) {
          const zl = z && z.loops;
          showHover = !!(zl && zl.length && this._pointInLoops(hx0, hy0, zl));
        } else if (!z) {
          // Мирная карта (нет активной зоны хода): белый ховер, если можно дойти.
          // В мирном режиме бесконечное расстояние ходьбы. Достаточно canWalk
          // на самой клетке ИЛИ наличие проходящего соседа (можно дойти до
          // основания стены/ящика и встать рядом).
          const walkable = this.world.canWalk(hover.x, hover.y);
          let reachable = walkable;
          if (!walkable) {
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              if (this.world.canWalk(hover.x + dx, hover.y + dy)) { reachable = true; break; }
            }
          }
          showHover = reachable && !(occupied && !ownCell);
        }
        if (occupied && !ownCell) showHover = false;
      }
      this._hoverValid = showHover;
      // Данные для подписи (клеточные, без визуальных эффектов).
      if (hover) {
        const ht = this.world.get(hover.x, hover.y);
        const tile = this._tileAtCell(hover.x, hover.y) ?? ht?.tile;
        hoverPlacement = hoverBoardPosition({
          hover,
          tile,
          jumpKeys: this._moveJumpKeys,
          climbKeys: this._moveClimbKeys,
        });
        hoverRingY = hoverRingHeightM(ht, tile, hoverPlacement.onPlatform);
      }
      // ═══ ЕДИНЫЙ ХОВЕР ОТ ЛУЧА (переписано с нуля, #220, спека юзера) ═══
      // Кольцо ВСЕГДА у указателя, на БЛИЖАЙШЕЙ поверхности под курсором:
      // - горизонтальная (пол, холм, крыша объекта/плато, верх стены) →
      //   горизонтальный драп-кружок (мировые координаты); у стены прижат
      //   к основанию, БЕЗ заползания на стену;
      // - вертикальная грань (стена, борт ящика/бочки) → ровный кружок в
      //   плоскости грани, зажат в перепад пол..верх;
      // - переход пол↔стена непрерывен («перелазит»): луч переезжает с
      //   поверхности на поверхность, кружок следует за ним.
      // Скрытие: ТОЛЬКО на актёрах и когда курсор покинул канвас. За краем
      // карты луч ловит плоскость земли — кружок есть всегда.
      const actorHover = !!(hover?.pickDirect && hover.kind === 'actor');
      const onCanvas = this._pointerOnCanvas !== false;
      const hit = (!actorHover && onCanvas) ? this._hoverRayHit() : null;
      // ЕДИНЫЙ ОБТЕКАЮЩИЙ МАРКЕР (вариант A, #222): одна геометрия на все
      // ориентации — станции кольца проецируются на фактические поверхности
      // и перетекают через рёбра (пол↔стена↔крышка) без перескоков.
      this._hoverTerrain.visible = false;
      this._hover.visible = false; // плоский курсор-заглушка заменён лучом
      this._hoverShell?.hide();
      if (hit) {
        if (this._hoverShellMode && this._hoverShell) {
          // SHELL-режим: сплэт-ковёр видимой поверхности в оболочке r1..r2.
          this._hoverShell.update(hit);
        } else {
          this._hoverTerrain.visible = true;
          this._updateHoverRing(hit);
        }
      }
      // Клетки грани: точка фасада лежит РОВНО на границе клеток — round по
      // ней флуктуировал с точностью BVH (±1e-4) → мерцание белый/серый
      // вдоль одной стены. faceCells разрешает ОБЕ стороны детерминированно:
      // front — основание (валидность = зона хода клетки перед стеной),
      // back — тело (цель прыжка/лазания). Горизонтальные грани — как было.
      const fc = hit ? faceCells({
        px: hit.point.x, pz: hit.point.z,
        ny: hit.normal.y, nx: hit.normal.x, nz: hit.normal.z,
        toCell: (x, z) => this.worldToCell(x, z),
      }) : null;
      let hcell = fc ? fc.point : null;
      const hcellBack = fc ? fc.back : null;
      // Фасад СПЛОШНОЙ НЕРАЗРУШИМОЙ плиты (каменная стена) — основание
      // (front): герой ходит к подножию. Ящики/бочки/невысокие стены
      // (destructible) — прыгаемые/ломаемые цели: клетка точки, как раньше;
      // юбки холмов (не solid) — тоже.
      if (hit && !fc.horizontal) {
        const bt = this._tileAtCell(hcellBack.x, hcellBack.y);
        if (bt?.solid && !bt.destructible) hcell = fc.front;
      }
      this._hoverSurfInfo = hit ? {
        mode: hit.normal.y >= 0.55 ? 'поверхность' : 'грань',
        point: hit.point, normal: hit.normal,
        cell: hcell,
        bodyCell: hcellBack,
        tile: hcell ? (this._tileAtCell(hcell.x, hcell.y)?.name || '—') : '—',
        plane: !!hit.plane,
        center: (this._hoverShellMode && this._hoverShell ? this._hoverShell.info?.center : this._hoverRingInfo?.center) ?? null,
        yMin: (this._hoverShellMode && this._hoverShell ? this._hoverShell.info?.yMin : this._hoverRingInfo?.yMin) ?? null,
        yMax: (this._hoverShellMode && this._hoverShell ? this._hoverShell.info?.yMax : this._hoverRingInfo?.yMax) ?? null,
      } : { mode: actorHover ? 'актор' : 'нет' };
      // Цвет БЕЛЫЙ/СЕРЫЙ. SHELL (#224, дев-фидбек 87): маркер рисуется
      // ВСЕГДА (и вне зоны доходимости — серым). Фасад стены раскрашивается
      // по клетке ОСНОВАНИЯ (hcell = front): герой ходит к подножию, поэтому
      // цвет = «дойти до основания стены здесь можно» (отзыв юзера: вдоль
      // доходимой стены ховер обязан быть одного цвета). Прыжок/лазание
      // проверяются ещё и по клетке тела (back: верх стены/объекта).
      let hcol = this._hoverValid === false ? 0x9aa0a8 : 0xffffff;
      if (this._hoverShellMode && hit && hcell) {
        const zk2 = state.moveZone;
        const heroA2 = (state.actors || []).find((a) => a.isPlayer);
        const own2 = !!heroA2 && heroA2.x === hcell.x && heroA2.y === hcell.y;
        const occ2 = (state.actors || []).some((a) =>
          (!heroA2 || a !== heroA2) && a.x === hcell.x && a.y === hcell.y);
        const key2 = `${hcell.x},${hcell.y}`;
        const keyB = hcellBack ? `${hcellBack.x},${hcellBack.y}` : key2;
        let sv = own2
          || (!occ2 && !!zk2 && typeof zk2.contains === 'function' && zk2.contains(hcell.x, hcell.y))
          || (this._moveJumpKeys || []).includes(key2)
          || (this._moveClimbKeys || []).includes(key2)
          || (this._moveJumpKeys || []).includes(keyB)
          || (this._moveClimbKeys || []).includes(keyB);
        if (!zk2) {
          // Мирная карта (нет зоны хода): белый, если можно дойти.
          // Бесконечное расстояние ходьбы — достаточно canWalk или проходимого соседа.
          const walkable = this.world.canWalk(hcell.x, hcell.y);
          let reachable = walkable;
          if (!walkable) {
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              if (this.world.canWalk(hcell.x + dx, hcell.y + dy)) { reachable = true; break; }
            }
          }
          sv = reachable && !(occ2 && !own2);
        }
        if (occ2 && !own2) sv = false;
        if (state.targeting) sv = true;
        hcol = sv ? 0xffffff : 0x9aa0a8;
      }
      this._hoverTerrainRingMat.uniforms.uColor.value.setHex(hcol);
      this._hoverTerrainDiscMat.uniforms.uColor.value.setHex(hcol);
      if (this._hoverShell) this._hoverShell.setColor(hcol);
      if (this._hoverSurfInfo) this._hoverSurfInfo.gray = hcol !== 0xffffff;
    } catch (e) {
      this._hoverLastError = String(e?.message || e);
      this._hoverSurfInfo = { mode: 'ошибка', error: this._hoverLastError };
    }
    // Подпись клетки — независимо от исхода ховера (метки не зависят от кружка);
    // вызов _syncLabel ниже (после _syncFx) сохранён: placement/ringY = null
    // (старое «кольцо посадки» заменено единым декалем от луча).

    this._syncActors(state.actors || [], time, state.flashes || [], state.dt);
    const heroProbe = (state.actors || []).find((a) => a.isPlayer);
    this._heroProbePos = heroProbe ? this.cellPos(heroProbe.x, heroProbe.y, 0.3) : null;
    // «Живые пропы» ч.2: постоянные тела — шаг мира, статика, прокси актёров,
    // осадка (клетка следует за физикой), затем _syncPropMeshes возьмёт позы.
    if (this._propBodies || (this.world?.w && this._objMeshes.size)) {
      try {
        this._syncPropBodies(state.dt || 0.016);
        if (this._relocate) this._relocateUpdateGhost();
      } catch (err) {
        console.error('prop bodies:', err);
      }
    }
    this._syncPropMeshes();
    try { this._syncPropQuads(); } catch (err) { console.error('prop quads:', err); }
    // 3D-зоны антигравитации: разбудить пропы в объёме зоны — переворот g
    // сразу поднимает спящие тела (cannon-es не просыпается от силы сам).
    if (this._propBodies) this.onGravityFieldTouched();
    tickReport(this, '_gravityDebug', '_gravityReportEl', '_gravityFrame', '_gravityReportText');
    this._syncFx(state, time);
    this._syncLabel(state.label, hover, hoverPlacement, hoverRingY, state.actors || []);
    this._applyShadowFlags(); // новые мешы (актёры/объекты/жидкости) получают флаги
    if (this._shadowCustomPass && this.sunShadows !== false && this.sun?.castShadow) this._renderShadowDepth(); // запасной depth-проход
    if (this.renderer) this.renderer.render(this.scene, this.camera);
    if (tickReport(this, '_shadowDebug', '_shadowReportEl', '_shadowFrame', '_shadowReportText')) this._drawShadowViewer();
    this._syncDebugReports();
    // Бейдж: строка «ядро: …» приходит с первым state — проверяем раз в ~30 кадров.
    this._shadowFrame = (this._shadowFrame || 0) + 1;
    if (this._shadowFrame % 30 === 0) {
      const core = (typeof window !== 'undefined' && window.__divos?.coreBuild) || null;
      if (core !== this._badgeCore) { this._badgeCore = core; this._refreshBuildBadge([]); }
    }
  }

  /** Живые отчёты отладки (ховер/видимость/квады) — раз в ~20 кадров. */
  _syncDebugReports() {
    // Урок #215: живой цикл ui.render зовёт только sync; renderFrame не участвует —
    // отчёт, обновляемый только в renderFrame, замирал на одном кадре.
    tickReport(this, '_hoverDebug', '_hoverReportEl', '_hoverFrame', '_hoverReportText');
    tickReport(this, '_visibilityDebug', '_visibilityReportEl', '_visibilityFrame', '_visibilityReportText');
    tickReport(this, '_propQuadDebug', '_propQuadReportEl', '_propQuadFrame', '_propQuadReportText');
  }

  renderFrame() {
    if (this.renderer) this.renderer.render(this.scene, this.camera);
    // Живые отчёты отладки — обновление раз в ~20 кадров.
    tickReport(this, '_shadowDebug', '_shadowReportEl', '_shadowFrame', '_shadowReportText');
    this._syncDebugReports();
  }

  // ---- Делегаты функций-модулей (пункт 3, вариант A) ----
  // Прежние имена методов BoardView сохранены; реализация — в модулях.

  // view3dTextures.js
  _makePanoramaTexture() { return _makePanoramaTexture(this); }
  _makeWaterTexture() { return _makeWaterTexture(this); }
  _makeGroundTexture() { return _makeGroundTexture(this); }
  _makeTerrainTexture() { return _makeTerrainTexture(this); }
  _makeMountainSpriteTexture() { return _makeMountainSpriteTexture(this); }
  _makeCloudSpriteTexture() { return _makeCloudSpriteTexture(this); }
  _makeStoneTexture() { return _makeStoneTexture(this); }
  _makeWoodTexture() { return _makeWoodTexture(this); }
  _makeFoliageTexture() { return _makeFoliageTexture(this); }
  _makeOilTexture() { return _makeOilTexture(this); }
  _collectZoneDiagnostics() { return _collectZoneDiagnostics(this); }

  // view3dCastZone.js
  _ribbonGeometry(loops, halfW, liftAt, closed) { return _ribbonGeometry(this, loops, halfW, liftAt, closed); }
  _ribbonMesh(loops, halfW, liftAt, color, opacity, order) { return _ribbonMesh(this, loops, halfW, liftAt, color, opacity, order); }
  _syncCastZone(zone, color) { return _syncCastZone(this, zone, color); }
  _syncAimGeo(geo, color) { return _syncAimGeo(this, geo, color); }

  // view3dShadows.js
  _initSunShadowDefaults() { return _initSunShadowDefaults(this); }
  _fitSunToBoard(world) { return _fitSunToBoard(this, world); }
  _fitSunFrustum(half) { return _fitSunFrustum(this, half); }
  _applyShadowFlags() { return _applyShadowFlags(this); }
  _ensureShadowMap() { return _ensureShadowMap(this); }
  _renderShadowDepth() { return _renderShadowDepth(this); }
  _heroProbeExpect() { return _heroProbeExpect(this); }
  setShadowCustomPass(on) { return setShadowCustomPass(this, on); }
  setSunShadows(on = true) { return setSunShadows(this, on); }
}

// Экстракция монолита: методы, вынесенные в модули, подмешиваются в прототип
// (имена и this-контекст прежние; инстанс-стабы в тестах работают как раньше).
Object.assign(BoardView.prototype, debugReportMethods);
Object.assign(BoardView.prototype, cameraMethods);
Object.assign(BoardView.prototype, hoverMethods);
Object.assign(BoardView.prototype, terrainMethods);
Object.assign(BoardView.prototype, propMethods);
Object.assign(BoardView.prototype, relocateMethods);
Object.assign(BoardView.prototype, fieldMethods);
Object.assign(BoardView.prototype, zoneMethods);
Object.assign(BoardView.prototype, actorMethods);
Object.assign(BoardView.prototype, actorModelMethods);
Object.assign(BoardView.prototype, fxMethods);
