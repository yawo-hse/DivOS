// =============================================================
// DivOS — простая 3D-сцена (Three.js)
// Правила боя этот модуль не знают: сюда приходят уже готовые
// клетки, актёры и подсветка. Замена картинки (Godot, нативный
// клиент) не должна трогать physics/combat/world.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import { ELEMENTS, TILES } from './config.js';
import {
  actorHeightM, ACTOR_RIG_REF_M, CELL_M, CRATE_MESH_BEVEL_M, eyeHeightM, FLOOR_TOP_M, MOVE_MS_PER_CELL,
  TILE_TOPS,
} from './scale.js';
import {
  collectLiquidCells, liquidAlpha, liquidComponents, liquidField, liquidKindAt,
  splitLiquidClusters, LIQUID_KINDS,
} from './liquidMesh.js';
import { isMovableProp, isSceneObject, PropSlide } from './props.js';
import { Ragdoll } from './ragdoll.js?v=dev-green-141';
import { DebrisSystem } from './debris.js';
import { PropBodySystem } from './propBodies.js';
import { capturePoseHome, enforceActorPose } from './poseGuard.js?v=dev-green-141';
import { decorateHumanoid, decorateSlime, decorateHeroGltfEnemy } from './enemyAccessories.js';
import { ENEMY_SPECS, getEnemySpec } from './enemyModels.js';
import { groundLevel, groundOccupant, hoverRingHeightM, meshTop, platformSurfaceM, walkRibbonHeight } from './boardGeom.js?v=dev-green-141';
import { hoverBoardPosition, shouldHighlightPlatform } from './hoverPlacement.js?v=dev-green-141';
import {
  acceptsPropHoverFace, acceptsSlabHoverFace, boardPointFromWorld,
  faceCells, jumpHoverFromDirectPick, propHitMeta, slabPickMeta, slabStopsPointer,
} from './hoverPick.js?v=dev-green-141';
import { buildRayBvh } from './rayBvh.js';
import {
  holeField, platformFillContour, platformLoop, platformSpec, regionLoops,
  lowPassClosedLoop, resampleClosedLoopN, drapeTriangle,
} from './zoneShapes.js';
import {
  cornerHeightAt, cornerNormalAt, nearTerrain, renderedSurfaceY, smoothSurfaceY,
  getSmoothGrid,
} from './terrainSmooth.js?v=dev-green-141';
import {
  cloneHeroScene, findAnimation, getHeroModel, HERO_ANIM_NAMES, HERO_DEFAULT_MODEL,
  loadHeroGltf,
} from './heroModel.js';
import { pathLooksLikeJump } from './jumpReach.js';
import { HoverShell } from './hoverShell.js';
import { buildZoneOutline } from './zoneOutline.js';
import { castZoneLoops, relocateFloorLoops, relocateRingRadius, spellGeoAxis, spellGeoLoops, spellZ } from './castZone.js';
import { triangulateFill } from './zoneFill.js';
import { layoutLabel } from './labelLayout.js';
import { zoneDebugPush, zoneDebugDisplayLines } from './zoneDebug.js';

const TILE = CELL_M;

function tileHeight(t) {
  return meshTop(t);
}

/**
 * Y стоп (м): логический z или верх пола/настила, чтобы ноги не уходили в слой.
 * На рельефной карте пол сглажен визуально (билинейные углы) — grounded-актёр
 * на полу встаёт на сглаженную поверхность (логический Z ядра не трогаем);
 * на объектах/в прыжке логический Z точен.
 */
function actorFootY(world, actor, pos, grounded = true) {
  const z = pos.z || 0;
  const t = world?.get(actor.x, actor.y);
  const footGrid = getSmoothGrid(world); // core-aware (как рендер — урок 📋-снапшота)
  if (grounded && footGrid && t && !t.destroyed && !(t.tile?.solid)) {
    const sy = renderedSurfaceY(footGrid, pos.x, pos.y); // как рендерится пол
    if (sy != null) {
      // Этап B (Z-путь): герой на крыше пропа, чей якорь — половая клетка
      // (тело накрывает соседнюю клетку): логический Z (крыша из GroundZ)
      // честнее сглаженного пола, иначе ноги тонут в полу на 0.85 м.
      if (z > sy + 0.3) return z;
      return sy;
    }
  }
  if (z > 0) return z;
  if (!t || t.destroyed) return FLOOR_TOP_M;
  if (t.cut && t.tile?.cutTopM != null) return t.tile.cutTopM; // культя (этап 2)
  if (t.tile?.solid && t.tile.standM != null) return t.tile.standM;
  return FLOOR_TOP_M;
}

function hexColor(hex) {
  try { return new THREE.Color(hex); }
  catch { return new THREE.Color('#888888'); }
}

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
    this.pitch0 = 0.92;
    this.baseDistance = 22;
    this.mode = 'tactical';
    this.follow = null;
    this.followDist = 4.2;
    this.fpFov = 68;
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
    const hemi = new THREE.HemisphereLight(0xe8eeff, 0x3a342c, 0.62);
    const sun = new THREE.DirectionalLight(0xfff6ea, 1.6);
    sun.position.set(8, 14, 6);
    // Тени от солнца (запрос юзера): карта теней на направленном свете;
    // границы фрустума — под размер доски (_fitSunToBoard в setWorld).
    this.sunShadows = true;
    // Полоски HP (актёры + пропы): включены по умолчанию; хоткей H, persist.
    try { this._hpBars = localStorage.getItem('divosHpBars') !== '0'; } catch { this._hpBars = true; }
    // Персист тумблера админки — сильнее дефолта настроек: если юзер
    // выключил тени галкой админки, настройки их не включат обратно.
    try {
      const v = localStorage.getItem('divosSunShadows');
      if (v === '0') this.sunShadows = false;
      else if (v === '1') this.sunShadows = true;
    } catch { /* storage может быть закрыт */ }
    sun.castShadow = this.sunShadows;
    // Подсветка зоны доходимости: персист админки, дефолт ВКЛ.
    this.zoneHighlight = true;
    try {
      if (localStorage.getItem('divosZoneHighlight') === '0') this.zoneHighlight = false;
    } catch { /* storage может быть закрыт */ }
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    this.sun = sun;
    this._initSunShadowDefaults();
    // Видимое «условное солнце» (запрос юзера «источник света ты поставил?»):
    // яркий unlit-диск в положении источника — виден глазами и служит
    // проверкой свежести сборки; raycast выключен, теней не делает.
    const sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xfff3c4 }),
    );
    sunDisc.position.copy(sun.position);
    sunDisc.raycast = () => {};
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
    const fill = new THREE.DirectionalLight(0x9db4ff, 0.16);
    fill.position.set(-6, 8, -4);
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
    this.scene.add(this._moveInst, this._spellInst, this._aoeInst);

    // Курсор наведения — мягкий круг (диск + кольцо), а не квадрат клетки:
    // квадрат выдаёт сетку даже там, где её не должно быть видно.
    // UNLIT Basic (урок #211): Lambert на обмотке «фронт вниз» давал ЧЁРНОЕ
    // кольцо (шейдер DoubleSide переворачивает нормаль → тёмная полусфера);
    // ховер = UI-маркер, цвет должен быть стабильным как у зоны (эталон).
    this._hover = new THREE.Group();
    const hoverDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.4, 0.03, 24),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.18, depthWrite: false }),
    );
    const hoverRing = new THREE.Mesh(
      new THREE.RingGeometry(0.36, 0.44, 32),
      // Курсор всегда виден: за гребнем холма/ящиком дуга кольца не тонет
      // (перекрытие «дальней» стороны — главный residual на склонах).
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false, depthTest: false }),
    );
    hoverRing.rotation.x = -Math.PI / 2;
    hoverDisc.renderOrder = 6;
    hoverRing.renderOrder = 6;
    hoverDisc.raycast = () => {};
    hoverRing.raycast = () => {};
    this._hover.add(hoverDisc, hoverRing);
    // renderOrder 8: выше квадов зоны (7), ленты контура (6) и заливки (5) —
    // иначе полупрозрачные оверлеи зоны рисуются поверх кольца наведения.
    hoverDisc.renderOrder = 8;
    hoverRing.renderOrder = 8;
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
    try {
      if (localStorage.getItem('divosHoverShell') === '0') this._hoverShellMode = false;
    } catch { /* storage может быть закрыт */ }
    this._hoverShell.setEnabled(this._hoverShellMode);
    this._hover.renderOrder = 6;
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
    this._debug = false;
    this._debugLow = new Map();
    try { this._debug = localStorage.getItem('divosDebug') === '1'; } catch { /* storage может быть закрыт */ }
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
    try { localStorage.setItem('divosDebug', this._debug ? '1' : '0'); } catch { /* storage может быть закрыт */ }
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

  /**
   * Страж позы: переворот и тело под полом не остаются на экране.
   * Строка уходит в лог боя не чаще раза в две секунды на актёра.
   */
  _keepActorPose(actor, group) {
    if (this.poseGuardEnabled === false) return;
    const note = enforceActorPose(group, {
      name: actor.name || actor.template || 'актёр',
      now: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    });
    if (!note) return;
    (this.poseLog || (this.poseLog = [])).push({ text: note, kind: 'pose' });
    if (this.poseLog.length > 40) this.poseLog.shift();
    this.onPoseLog?.(note);
  }

  /** Нижняя точка меша в мире. Для кожи — вершины после костей, не bind-бокс. */
  _actorMeshMinY(group) {
    let min = Infinity;
    const v = new THREE.Vector3();
    group.updateMatrixWorld(true);
    group.traverse((o) => {
      if (!o.isMesh || o.userData?._accessory) return;
      if (o === group.userData.hp || o === group.userData.ring) return;
      const pos = o.geometry?.attributes?.position;
      if (!pos) return;
      const step = Math.max(1, Math.floor(pos.count / 180));
      for (let i = 0; i < pos.count; i += step) {
        v.fromBufferAttribute(pos, i);
        if (o.isSkinnedMesh) o.applyBoneTransform(i, v);
        v.applyMatrix4(o.matrixWorld);
        if (v.y < min) min = v.y;
      }
    });
    return Number.isFinite(min) ? min : group.position.y;
  }

  _makeInstances(color, opacity) {
    const mat = new THREE.MeshLambertMaterial({
      color, transparent: true, opacity, depthWrite: false,
    });
    const mesh = new THREE.InstancedMesh(this._geos.hl, mat, 400);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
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
    for (const mesh of this._slabs) {
      this.board.remove(mesh);
      mesh.geometry?.dispose?.();
      mesh.material?.dispose?.();
    }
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
    for (const mesh of this._objMeshes.values()) {
      this._objects.remove(mesh);
      mesh.traverse((o) => {
        if (o.isMesh) {
          o.geometry?.dispose?.();
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
          else o.material?.dispose?.();
        }
      });
    }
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
    while (this._wallDecor.children.length) {
      const child = this._wallDecor.children.pop();
      child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
  }

  _buildEnvironment() {
    // Скальный утёс под ареной, чтобы замок возвышался над водой
    this._cliff = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1.9, 1),
      new THREE.MeshLambertMaterial({ color: 0x3b424d }),
    );
    this._cliff.position.set(0, -0.95, 0);
    this._cliff.scale.set(20.7, 1, 14.7);
    this._cliff.raycast = () => {};
    this.env.add(this._cliff);

    if (typeof document === 'undefined') return;

    const skyTex = this._makePanoramaTexture();
    const waterTex = this._makeWaterTexture();

    // Панорамный спрайт-цилиндр/сфера неба, гор, облаков и водных массивов
    this._skyMat = new THREE.MeshBasicMaterial({
      map: skyTex,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(96, 36, 22), this._skyMat);
    skyDome.position.set(0, 4, 0);
    skyDome.raycast = () => {};
    this.env.add(skyDome);

    // Равнина вокруг замка и одна река. Океан в виде сверху закрывал весь горизонт.
    const groundTex = this._makeGroundTexture();
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(80, 64),
      new THREE.MeshLambertMaterial({ map: groundTex, color: 0xffffff }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0.02;
    ground.raycast = () => {};
    this.env.add(ground);

    const riverMap = waterTex.clone();
    riverMap.repeat.set(1.2, 14);
    riverMap.needsUpdate = true;
    const river = new THREE.Mesh(
      new THREE.PlaneGeometry(64, 2.6),
      new THREE.MeshLambertMaterial({ map: riverMap, color: 0xd8f2ff }),
    );
    river.rotation.x = -Math.PI / 2;
    river.position.set(0, 0.05, -16.5);
    river.raycast = () => {};
    this.env.add(river);

    // Горы (и объёмные, и плоские спрайты) в виде сверху прячем: сверху они мешают полю.
    this._overheadMountains = new THREE.Group();
    this._overheadMountains.visible = this.mode !== 'tactical';
    this.env.add(this._overheadMountains);
    this._addCloseMountains();

    const ridgeTex = this._makeMountainSpriteTexture();
    const cloudTex = this._makeCloudSpriteTexture();
    // Ближние облака над хребтом — их видно и сверху, и из-за стены.
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2 + 0.3;
      const dist = 15.5 + (i % 3) * 1.4;
      const cl = new THREE.Sprite(new THREE.SpriteMaterial({
        map: cloudTex,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      }));
      cl.scale.set(7 + (i % 3) * 2.2, 2.6, 1);
      cl.position.set(Math.cos(ang) * dist, 6.2 + (i % 3) * 0.7, Math.sin(ang) * dist * 0.82);
      cl.raycast = () => {};
      this.env.add(cl);
    }
    // Дальний ряд гор и облаков — для вида от первого и третьего лица.
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const dist = 28 + (i % 3) * 5;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: ridgeTex,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }));
      sp.scale.set(16 + (i % 3) * 4, 7 + (i % 2) * 2, 1);
      sp.position.set(Math.cos(ang) * dist, 2.4, Math.sin(ang) * dist);
      sp.raycast = () => {};
      this._overheadMountains.add(sp);
    }
  }

  _addCloseMountains() {
    const rockMat = new THREE.MeshLambertMaterial({ color: 0x8ea0b8 });
    const rockDark = new THREE.MeshLambertMaterial({ color: 0x667892 });
    const snowMat = new THREE.MeshLambertMaterial({ color: 0xf5f9ff });
    // x, высота, z, радиус основания — эллипс сразу за прямоугольным утёсом
    const peaks = [
      [-13.4, 6.6, 1.2, 2.5],
      [13.6, 5.8, -1.6, 2.2],
      [0.6, 7.4, -11.0, 2.7],
      [-1.4, 6.2, 10.6, 2.3],
      [-12.6, 8.2, -8.2, 2.9],
      [12.4, 7.0, 7.8, 2.6],
      [-7.2, 5.4, -11.2, 2.1],
      [6.8, 5.6, 10.8, 2.2],
      [14.8, 5.2, 4.6, 2.0],
      [-14.6, 6.4, 5.4, 2.3],
      [5.2, 7.6, -12.0, 2.5],
      [-6.0, 5.2, 11.6, 2.0],
    ];
    const add = (mesh) => {
      mesh.raycast = () => {};
      this._overheadMountains.add(mesh);
    };
    for (const [x, h, z, r] of peaks) {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(r, h, 7),
        (x + z) > 0 ? rockMat : rockDark,
      );
      cone.position.set(x, 0.02 + h / 2, z);
      add(cone);
      const capH = h * 0.3;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.46, capH, 7), snowMat);
      cap.position.set(x, 0.02 + h - capH * 0.32, z);
      add(cap);
    }
  }

  _makePanoramaTexture() {
    if (this._textures.sky) return this._textures.sky;
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 512;
    const ctx = c.getContext('2d');

    // Небо: от глубокого сапфирового зенита к тёплому золотистому горизонту и водной глади
    const skyGrad = ctx.createLinearGradient(0, 0, 0, 512);
    skyGrad.addColorStop(0.0, '#1d4e86');
    skyGrad.addColorStop(0.22, '#4d8ec4');
    skyGrad.addColorStop(0.42, '#9fd4f2');
    skyGrad.addColorStop(0.52, '#f2d2a8');
    skyGrad.addColorStop(0.58, '#6eb0d4');
    skyGrad.addColorStop(0.74, '#3d86b8');
    skyGrad.addColorStop(1.0, '#2f74a8');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, 1024, 512);

    // Солнце / закатный диск
    const sunGrad = ctx.createRadialGradient(260, 232, 6, 260, 232, 90);
    sunGrad.addColorStop(0, 'rgba(255, 244, 210, 0.95)');
    sunGrad.addColorStop(0.3, 'rgba(255, 198, 130, 0.45)');
    sunGrad.addColorStop(1, 'rgba(255, 198, 130, 0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(150, 130, 220, 220);

    // Облака в верхнем небе
    for (let i = 0; i < 24; i++) {
      const cx = (i * 97) % 1024;
      const cy = 95 + ((i * 53) % 120);
      const rx = 50 + (i % 4) * 28;
      const ry = 12 + (i % 3) * 6;
      const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
      cg.addColorStop(0, 'rgba(255, 246, 238, 0.45)');
      cg.addColorStop(1, 'rgba(255, 246, 238, 0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Дальние горные хребты
    const drawRange = (baseY, amp, step, fill, snow) => {
      ctx.beginPath();
      ctx.moveTo(0, baseY + 80);
      for (let x = 0; x <= 1024; x += step) {
        const y = baseY - Math.abs(Math.sin(x * 0.015 + baseY) * amp + Math.cos(x * 0.037) * amp * 0.45);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(1024, baseY + 80);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      if (snow) {
        ctx.fillStyle = 'rgba(235, 244, 255, 0.55)';
        for (let x = step; x < 1024; x += step * 2) {
          const py = baseY - Math.abs(Math.sin(x * 0.015 + baseY) * amp + Math.cos(x * 0.037) * amp * 0.45);
          ctx.beginPath();
          ctx.moveTo(x, py);
          ctx.lineTo(x - 14, py + 18);
          ctx.lineTo(x + 14, py + 18);
          ctx.closePath();
          ctx.fill();
        }
      }
    };
    drawRange(272, 52, 24, '#415b7c', true);
    drawRange(284, 34, 18, '#2b425e', false);

    // Блики воды и водные массивы ниже горизонта
    for (let i = 0; i < 90; i++) {
      const wx = (i * 131) % 1024;
      const wy = 305 + ((i * 29) % 160);
      ctx.fillStyle = 'rgba(195, 226, 255, 0.16)';
      ctx.fillRect(wx, wy, 28 + (i % 5) * 14, 2);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.sky = tex;
    return tex;
  }

  _makeWaterTexture() {
    if (this._textures.water) return this._textures.water;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 256, 256);
    g.addColorStop(0, '#3f97c9');
    g.addColorStop(0.5, '#2f7eb4');
    g.addColorStop(1, '#4aa6d4');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 48; i++) {
      const x = (i * 41) % 256;
      const y = (i * 67) % 256;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(214, 240, 255, 0.38)' : 'rgba(18, 70, 110, 0.16)';
      ctx.beginPath();
      ctx.ellipse(x, y, 22 + (i % 4) * 10, 3.5, i * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(16, 16);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.water = tex;
    return tex;
  }

  _makeGroundTexture() {
    if (this._textures.ground) return this._textures.ground;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#6d8a48';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 90; i++) {
      const x = (i * 47) % 256;
      const y = (i * 83) % 256;
      ctx.fillStyle = i % 4 === 0 ? 'rgba(92, 74, 42, 0.28)' : 'rgba(186, 214, 120, 0.22)';
      ctx.beginPath();
      ctx.ellipse(x, y, 10 + (i % 5) * 6, 6 + (i % 3) * 3, i * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(18, 18);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.ground = tex;
    return tex;
  }

  /** Мелкая трава и песок без крупных пятен — иначе они читаются как круги в лужах. */
  _makeTerrainTexture() {
    if (this._textures.terrain) return this._textures.terrain;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#6a8448';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i++) {
      const x = (i * 47) % 256;
      const y = (i * 83) % 256;
      const sand = i % 11 === 0;
      ctx.fillStyle = sand ? 'rgba(176, 148, 96, 0.35)' : `rgba(${70 + (i % 5) * 8}, ${110 + (i % 7) * 4}, 48, 0.28)`;
      ctx.fillRect(x, y, 2, 2);
    }
    for (let g = 0; g < 220; g++) {
      const px = (g * 19) % 256;
      const py = (g * 29) % 256;
      ctx.strokeStyle = `rgba(${46 + (g % 4) * 10}, ${96 + (g % 5) * 6}, 40, 0.4)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.sin(g) * 3, py - 4);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.terrain = tex;
    return tex;
  }

  _makeMountainSpriteTexture() {
    if (this._textures.ridge) return this._textures.ridge;
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d');
    // Задний горный силуэт
    ctx.beginPath();
    ctx.moveTo(0, 210);
    ctx.lineTo(75, 110);
    ctx.lineTo(145, 165);
    ctx.lineTo(245, 52);
    ctx.lineTo(340, 145);
    ctx.lineTo(425, 86);
    ctx.lineTo(512, 210);
    ctx.closePath();
    const g1 = ctx.createLinearGradient(0, 50, 0, 210);
    g1.addColorStop(0, '#5a789d');
    g1.addColorStop(1, '#294462');
    ctx.fillStyle = g1;
    ctx.fill();

    // Снежная вершина
    ctx.fillStyle = 'rgba(236, 245, 255, 0.85)';
    ctx.beginPath();
    ctx.moveTo(245, 52);
    ctx.lineTo(212, 95);
    ctx.lineTo(242, 88);
    ctx.lineTo(278, 96);
    ctx.closePath();
    ctx.fill();

    // Водное отражение/береговая дымка у подножия гор
    const waterG = ctx.createLinearGradient(0, 198, 0, 256);
    waterG.addColorStop(0, 'rgba(65, 125, 175, 0.85)');
    waterG.addColorStop(1, 'rgba(40, 95, 140, 0)');
    ctx.fillStyle = waterG;
    ctx.fillRect(0, 198, 512, 58);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.ridge = tex;
    return tex;
  }

  _makeCloudSpriteTexture() {
    if (this._textures.cloud) return this._textures.cloud;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d');
    const blobs = [[85, 68, 48], [130, 52, 56], [176, 68, 44], [125, 76, 62]];
    for (const [bx, by, br] of blobs) {
      const g = ctx.createRadialGradient(bx, by, 6, bx, by, br);
      g.addColorStop(0, 'rgba(244, 249, 255, 0.72)');
      g.addColorStop(1, 'rgba(244, 249, 255, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.cloud = tex;
    return tex;
  }

  _makeStoneTexture() {
    if (this._textures.stone) return this._textures.stone;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#4e5560';
    ctx.fillRect(0, 0, 128, 128);
    // Каменная кладка замка: светлые блоки и тёмный шов
    const rows = 4;
    const rh = 128 / rows;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * 32;
      for (let col = -1; col < 3; col++) {
        const bx = col * 64 + offset;
        const by = r * rh;
        const shade = ((r * 7 + col * 13) & 3) * 10;
        ctx.fillStyle = `rgb(${168 + shade}, ${174 + shade}, ${184 + shade})`;
        ctx.fillRect(bx + 3, by + 3, 58, rh - 6);
        if ((r + col) % 3 === 0) {
          ctx.fillStyle = 'rgba(62, 92, 58, 0.28)';
          ctx.fillRect(bx + 8, by + rh - 11, 18, 5);
        }
      }
    }
    ctx.strokeStyle = '#3a404a';
    ctx.lineWidth = 3;
    for (let r = 0; r <= rows; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * rh);
      ctx.lineTo(128, r * rh);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.stone = tex;
    return tex;
  }

  // Дерево для ящиков и бочек: волокна, узлы, тёмные швы.
  _makeWoodTexture() {
    if (this._textures.wood) return this._textures.wood;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#8a5a30';
    ctx.fillRect(0, 0, 128, 128);
    // Волокна
    for (let i = 0; i < 140; i++) {
      const x = Math.random() * 128;
      const y = Math.random() * 128;
      const len = 10 + Math.random() * 40;
      const ang = (Math.random() - 0.5) * 0.5;
      ctx.strokeStyle = `rgba(${60 + Math.random() * 30}, ${36 + Math.random() * 20}, ${16 + Math.random() * 14}, ${0.18 + Math.random() * 0.25})`;
      ctx.lineWidth = 0.6 + Math.random() * 1.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }
    // Доски: светлые полосы и тёмные швы
    ctx.fillStyle = 'rgba(150, 96, 50, 0.35)';
    ctx.fillRect(0, 31, 128, 2);
    ctx.fillRect(0, 64, 128, 2);
    ctx.fillRect(0, 97, 128, 2);
    ctx.fillStyle = 'rgba(50, 30, 14, 0.5)';
    ctx.fillRect(0, 33, 128, 1);
    ctx.fillRect(0, 66, 128, 1);
    ctx.fillRect(0, 99, 128, 1);
    // Узлы
    for (let i = 0; i < 4; i++) {
      const kx = 16 + Math.random() * 96;
      const ky = 16 + Math.random() * 96;
      const g = ctx.createRadialGradient(kx, ky, 2, kx, ky, 7);
      g.addColorStop(0, 'rgba(40, 24, 12, 0.8)');
      g.addColorStop(1, 'rgba(40, 24, 12, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(kx, ky, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.wood = tex;
    return tex;
  }

  // Листва куста: зелёный шум с пятнами светлых и тёмных листьев.
  _makeFoliageTexture() {
    if (this._textures.foliage) return this._textures.foliage;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#3c5a2a';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 220; i++) {
      const x = Math.random() * 128;
      const y = Math.random() * 128;
      const r = 3 + Math.random() * 9;
      const dark = Math.random() < 0.5;
      ctx.fillStyle = dark
        ? `rgba(${28 + Math.random() * 20}, ${60 + Math.random() * 30}, ${24 + Math.random() * 20}, 0.6)`
        : `rgba(${120 + Math.random() * 60}, ${170 + Math.random() * 50}, ${70 + Math.random() * 40}, 0.5)`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Повисшие тени
    for (let i = 0; i < 30; i++) {
      ctx.fillStyle = `rgba(20, 40, 18, ${0.1 + Math.random() * 0.15})`;
      ctx.beginPath();
      ctx.ellipse(Math.random() * 128, Math.random() * 128, 8 + Math.random() * 10, 3, Math.random(), 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.foliage = tex;
    return tex;
  }

  // Нефть: тёмная гладкая поверхность с радужным блеском и разводами.
  _makeOilTexture() {
    if (this._textures.oil) return this._textures.oil;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#1a1a22';
    ctx.fillRect(0, 0, 128, 128);
    // Радужные разводы
    const sheens = ['rgba(120,90,160,0.25)', 'rgba(60,120,170,0.22)', 'rgba(170,120,60,0.2)', 'rgba(90,160,120,0.18)'];
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = sheens[i % sheens.length];
      ctx.beginPath();
      ctx.ellipse(Math.random() * 128, Math.random() * 128, 14 + Math.random() * 22, 4 + Math.random() * 8, Math.random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // Тёмные пятна
    for (let i = 0; i < 18; i++) {
      const g = ctx.createRadialGradient(Math.random() * 128, Math.random() * 128, 1, Math.random() * 128, Math.random() * 128, 10);
      g.addColorStop(0, 'rgba(0,0,0,0.5)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(Math.random() * 128, Math.random() * 128, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.oil = tex;
    return tex;
  }

  // Плавный плавучий ящик: rounded-rect + chamfer через ExtrudeGeometry.
  // ExtrudeGeometry выдавливает вдоль Z — вращаем, чтобы высота шла вдоль Y.
  _makeCrateGeometry(w, h, d, bevel = 0.05) {
    const shape = new THREE.Shape();
    const x = -w / 2, y = -d / 2;
    const r = Math.min(bevel, w / 2, d / 2);
    shape.moveTo(x + r, y);
    shape.lineTo(x + w - r, y);
    shape.quadraticCurveTo(x + w, y, x + w, y + r);
    shape.lineTo(x + w, y + d - r);
    shape.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
    shape.lineTo(x + r, y + d);
    shape.quadraticCurveTo(x, y + d, x, y + d - r);
    shape.lineTo(x, y + r);
    shape.quadraticCurveTo(x, y, x + r, y);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: h, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, steps: 1,
    });
    geo.translate(0, 0, -h / 2);
    geo.rotateX(-Math.PI / 2); // высота (бывший Z) → Y
    geo.translate(0, h / 2, 0); // донашиваем до низа в y=0
    geo.computeVertexNormals();
    return geo;
  }

  cellPos(x, y, lift = 0) {
    const w = this.world?.w || 1;
    const h = this.world?.h || 1;
    return new THREE.Vector3(
      (x - (w - 1) / 2) * TILE,
      lift,
      (y - (h - 1) / 2) * TILE,
    );
  }

  worldToCell(wx, wz) {
    const w = this.world?.w || 1;
    const h = this.world?.h || 1;
    return {
      x: Math.round(wx / TILE + (w - 1) / 2),
      y: Math.round(wz / TILE + (h - 1) / 2),
    };
  }

  setMode(mode) {
    this.mode = mode === 'first' || mode === 'third' ? mode : 'tactical';
    this.yawDrag = 0;
    this.pitchDrag = 0;
    // При входе в 1-е/3-е лицо подставим текущее направление героя, чтобы
    // не было рывка из старого угла — сглаживание начинается с правильного
    // значения и плавно следует за последующим изменением facing (ходьба).
    if (this.mode === 'first' || this.mode === 'third') {
      this._smoothFacingYaw = this._facingAngle(this.follow?.facing ?? 0);
      this._smoothFacingStale = false;
    }
    this._syncVista();
    this.syncCamera();
  }

  // Плоские спрайты гор смотрят в камеру и в виде сверху выглядят как карточки.
  _syncVista() {
    if (this._overheadMountains) this._overheadMountains.visible = this.mode !== 'tactical';
  }

  _followPoint() {
    const a = this.follow;
    if (!a) return null;
    const p = a.renderPos?.() || { x: a.x, y: a.y, z: a.z || 0 };
    return { x: p.x, y: p.y, z: p.z || 0, facing: a.facing ?? 0, actor: a };
  }

  _facingAngle(facing) {
    // 8 направлений, шаг 45°: 0=север, 2=восток, 4=юг, 6=запад (нечётные — диагонали).
    // Углы эквивалентны старой таблице {0:0, 2:PI/2, 4:PI, 6:-PI/2} по модулю 2PI;
    // _easeAngle всегда доворачивает по кратчайшей дуге, так что скачка не видно.
    const f = ((Math.round(facing) % 8) + 8) % 8;
    return f * (Math.PI / 4);
  }

  _facingYaw(facing) {
    return this._facingAngle(facing) + this.yawDrag;
  }

  // Плавное приближение угла по кратчайшей дуге (без переворота через ±PI).
  _easeAngle(current, target, factor) {
    let d = target - current;
    d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    return current + d * factor;
  }

  // Угол камеры в 1-м/3-м лице: сглаженный facing + мгновенный yawDrag.
  _camYaw(facing) {
    if (this._smoothFacingStale) {
      this._smoothFacingYaw = this._facingAngle(facing);
      this._smoothFacingStale = false;
    }
    this._smoothFacingYaw = this._easeAngle(
      this._smoothFacingYaw, this._facingAngle(facing), 0.25);
    return this._smoothFacingYaw + this.yawDrag;
  }

  _applyLens(fov) {
    if (this.camera.fov !== fov) this.camera.fov = fov;
    this.camera.near = this.mode === 'tactical' ? 0.1 : 0.05;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  syncCamera() {
    const who = this._followPoint();
    if (this.mode === 'first' && who) this._syncFirst(who);
    else if (this.mode === 'third' && who) this._syncThird(who);
    else this._syncTactical();
    // Ховер-перф (#237): пик инвалидируется только при РЕАЛЬНОМ сдвиге
    // камеры (позиция/поворот/fov). WASD-панорама/облёт — каждый кадр;
    // в покое сравнение стоит 8 чисел и кадр пика не гоняет.
    const cam = this.camera;
    const pc = this._pickCam || (this._pickCam = { pos: cam.position.clone(), quat: cam.quaternion.clone(), fov: cam.fov });
    // Положительная проверка «НЕ изменилось»: NaN-сравнение должно
    // трактоваться как ИЗМЕНЕНИЕ (иначе отравленный NaN-кэш живёт вечно —
    // поймано тестом hover6).
    const unchanged = pc.pos.distanceToSquared(cam.position) <= 1e-12
      && Math.abs(1 - pc.quat.dot(cam.quaternion)) <= 1e-9
      && Math.abs(pc.fov - cam.fov) <= 1e-9;
    if (!unchanged) {
      pc.pos.copy(cam.position);
      pc.quat.copy(cam.quaternion);
      pc.fov = cam.fov;
      this._pickDirty = true;
    }
  }

  _syncTactical() {
    const pitch = Math.max(0.35, Math.min(1.25, this.pitch0 + this.pitchDrag));
    const yaw = this.yaw0 + this.rot * (Math.PI / 2) + this.yawDrag;
    const dist = this.baseDistance / this.zoom;
    this.camera.position.set(
      this.target.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      this.target.y + Math.sin(pitch) * dist,
      this.target.z + Math.cos(yaw) * Math.cos(pitch) * dist,
    );
    this.camera.lookAt(this.target);
    this._applyLens(42);
  }

  _syncFirst(who) {
    const actor = who.actor || this.follow;
    const footZ = who.z || 0;
    const eye = this.cellPos(who.x, who.y, eyeHeightM(actor) + footZ);
    const yaw = this._camYaw(who.facing);
    const pitch = Math.max(-0.15, Math.min(0.9, 0.28 + this.pitchDrag));
    const dir = new THREE.Vector3(
      Math.sin(yaw) * Math.cos(pitch),
      -Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch),
    );
    this.camera.position.copy(eye);
    this.camera.lookAt(eye.x + dir.x, eye.y + dir.y, eye.z + dir.z);
    this._applyLens(this.fpFov);
  }

  _syncThird(who) {
    const actor = who.actor || this.follow;
    const footZ = who.z || 0;
    const focus = this.cellPos(who.x, who.y, (actorHeightM(actor) * 0.55) + footZ);
    const yaw = this._camYaw(who.facing);
    const pitch = Math.max(0.18, Math.min(1.15, 0.48 + this.pitchDrag));
    const dist = Math.max(1.8, Math.min(8, this.followDist));
    const horiz = Math.cos(pitch) * dist;
    const backX = -Math.sin(yaw);
    const backZ = Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = Math.sin(yaw);
    const desired = new THREE.Vector3(
      focus.x + backX * horiz + rightX * 0.42,
      focus.y + Math.sin(pitch) * dist,
      focus.z + backZ * horiz + rightZ * 0.42,
    );
    this.camera.position.copy(this._pullOutOfWalls(focus, desired));
    this.camera.lookAt(focus.x - backX * 0.9, focus.y + 0.15, focus.z - backZ * 0.9);
    this._applyLens(52);
  }

  _pullOutOfWalls(from, to) {
    if (!this._slabs.length) return to;
    this.board.updateMatrixWorld(true);
    const dir = to.clone().sub(from);
    const len = dir.length();
    if (len < 0.2) return to;
    dir.multiplyScalar(1 / len);
    const prev = this.raycaster.far;
    this.raycaster.set(from, dir);
    this.raycaster.far = len;
    const hits = this.raycaster.intersectObjects(this._slabs, false);
    this.raycaster.far = prev;
    if (!hits.length || hits[0].distance >= len - 0.15) return to;
    return hits[0].point.clone().addScaledVector(dir, -0.35);
  }

  clampTarget() {
    if (!this.world) return;
    const limX = this.world.w * 0.55;
    const limZ = this.world.h * 0.55;
    this.target.x = Math.max(-limX, Math.min(limX, this.target.x));
    this.target.z = Math.max(-limZ, Math.min(limZ, this.target.z));
    this.target.y = 0;
    this.zoom = Math.max(0.45, Math.min(3.2, this.zoom));
  }

  project(x, y, lift = 0) {
    this.syncCamera();
    const v = this.cellPos(x, y, lift).project(this.camera);
    return {
      x: (v.x * 0.5 + 0.5) * this.w,
      y: (-v.y * 0.5 + 0.5) * this.h,
    };
  }

  _setRay(sx, sy) {
    this._ndc.set((sx / this.w) * 2 - 1, -(sy / this.h) * 2 + 1);
    this.raycaster.setFromCamera(this._ndc, this.camera);
    this._pickDirty = true; // указатель сдвинулся → пик по требованию (#237)
  }

  /**
   * Ближайшая поверхность под курсором (плиты: земля, холмы, стены).
   * ДИРЕКТИВА ЮЗЕРА (давно висело): стены НЕ прозрачны для луча указателя.
   * Прежний приоритет «верхних граней» пропускал луч СКВОЗЬ фасад стены:
   * фасад складывался в `any`, а луч летел дальше и возвращал пол ЗА стеной
   * (его верхняя грань) — hover вставал «там, где был бы без стены».
   * Теперь возвращается ПЕРВОЕ (ближайшее) попадание любой ориентации:
   * навёл на холм — верх холма (ближний), на фасад стены — фасад, в пол — пол.
   * Плоскость-фоллбек в hitGround осталась только для истинного промаха
   * (луч в небо за краем карты).
   */
  _terrainSlabHit() {
    // Цели: плиты + декор стен (мерлоны/башни — не прозрачны, отзыв юзера):
    // луч в зубец останавливается и резолвится в клетку стены, а не в пол за ней.
    const targets = [
      ...(this._slabs || []),
      ...(this._wallDecor ? this._wallDecor.children : []),
    ];
    if (!targets.length) return null;
    const hits = this.raycaster.intersectObjects(targets, false);
    for (const hit of hits) {
      if (!hit.face?.normal) continue;
      const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      if (n.y >= 0.55) return hit; // верх/скат — то, куда целимся
      // Крутая грань: СТЕНА останавливает луч (ДИРЕКТИВА ЮЗЕРА: стены не
      // прозрачны для указателя — «hover ровно там, где был бы без стены»),
      // юбка холма/плиты — ПРОЗРАЧНА (прежняя семантика: луч достреливает
      // до видимого верха за юбкой — на ней держится round-trip кликов по
      // углам карты, тест «поворот N°»). Стена vs юбка — по тайлу клетки
      // грани (точка на границе → сдвиг ВНУТРЬ по −нормали на 1 см).
      const cell = this.worldToCell(
        hit.point.x - n.x * 0.01,
        hit.point.z - n.z * 0.01,
      );
      const tile = this._tileAtCell(cell.x, cell.y);
      // HOVER-005: любая сплошная клетка (и невысокая разрушаемая стена).
      if (slabStopsPointer(tile)) {
        hit.point.addScaledVector(n, -0.01); // внутрь стены → её клетка
        return hit;
      }
      // несолидная юбка — пропустить (прозрачная для указателя, как было)
    }
    return null;
  }

  hitGround(sx, sy) {
    this.syncCamera();
    this._setRay(sx, sy);
    // Рельеф: клик/наведение по фактической поверхности (иначе луч уходит
    // «за» холм и клетка resolve'ится позади видимой точки).
    const th = this._terrainSlabHit();
    if (th) return th.point.clone();
    const hit = this.raycaster.ray.intersectPlane(this._ground, this._hit);
    return hit ? hit.clone() : null;
  }

  // Дробная точка поля под курсором: луч → плоскость земли, обратное
  // преобразование cellPos (x = wx/TILE + (w-1)/2). Уровень 2: клик и
  // курсор посадки работают с точкой, а не с целой клеткой.
  pickPoint(sx, sy) {
    const hit = this.hitGround(sx, sy);
    if (!hit) return null;
    const w = this.world?.w || 1;
    const h = this.world?.h || 1;
    return { fx: hit.x / TILE + (w - 1) / 2, fy: hit.z / TILE + (h - 1) / 2 };
  }

  pick(sx, sy) {
    if (!this.world) return null;
    this.syncCamera();
    this.board.updateMatrixWorld(true);
    this._setRay(sx, sy);
    // В тактике приоритет у плоскости земли — иначе боковины/верхи высоких стен
    // ломают углы карты. На рельефе наоборот: сначала фактическая поверхность.
    if (this.mode === 'tactical') {
      const th = this._terrainSlabHit();
      if (th) return this.worldToCell(th.point.x, th.point.z);
      const groundHit = this.raycaster.ray.intersectPlane(this._ground, this._hit);
      if (groundHit) return this.worldToCell(groundHit.x, groundHit.z);
    }
    const solids = [...this._slabs, ...this._actors.values()];
    const hits = this.raycaster.intersectObjects(solids, true);
    for (const hit of hits) {
      // Боковины высоких стен (2.8 м) иначе дают неверную клетку на углах карты.
      if (hit.face?.normal) {
        const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
        if (n.y < 0.55) continue;
      }
      let o = hit.object;
      while (o && !o.userData.cell && !o.userData.slab && o.parent) o = o.parent;
      if (o?.userData.cell) return { ...o.userData.cell };
      if (o?.userData.slab) return this.worldToCell(hit.point.x, hit.point.z);
    }
    const ground = this.raycaster.ray.intersectPlane(this._ground, this._hit);
    if (!ground) return null;
    return this.worldToCell(ground.x, ground.z);
  }

  _pickHoverRoot(hit) {
    let o = hit.object;
    while (o) {
      if (o.userData?.key && this._actors?.has(o.userData.key)) return { kind: 'actor', root: o };
      if (o.userData?.cellX != null && o.userData?.cellY != null) return { kind: 'prop', root: o };
      if (o.userData?.slab) return { kind: 'slab', root: o };
      o = o.parent;
    }
    return null;
  }

  _faceNormalWorld(hit) {
    if (!hit.face?.normal) return { ny: 0, horiz: 1 };
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    return { ny: n.y, horiz: Math.hypot(n.x, n.z) };
  }

  /**
   * Hover/указатель: луч в актёров, объекты, плиты/стены; затем пол.
   * Работает в тактике, 3-м и 1-м лице.
   */
  pickHover(sx, sy) {
    if (!this.world) return null;
    this.syncCamera();
    this.camera.updateMatrixWorld(true);
    this.board.updateMatrixWorld(true);
    this._objects?.updateMatrixWorld?.(true);
    this._setRay(sx, sy);
    const pickables = [...this._actors.values(), ...this._objMeshes.values(), ...this._slabs];
    const w = this.world.w;
    const h = this.world.h;
    if (pickables.length) {
      const hits = this.raycaster.intersectObjects(pickables, true);
      for (const hit of hits) {
        const n = hit.face?.normal?.clone().transformDirection(hit.object.matrixWorld) || new THREE.Vector3(0, 1, 0);
        const ny = n.y, horiz = Math.hypot(n.x, n.z);
        const root = this._pickHoverRoot(hit);
        if (!root) continue;
        const { fx, fy } = boardPointFromWorld(hit.point.x, hit.point.z, w, h);
        if (root.kind === 'actor') {
          const c = root.root.userData.cell;
          if (!c) continue;
          const actor = root.root.userData.actorRef;
          if (actor?.isPlayer && this.mode === 'first') continue;
          return { x: c.x, y: c.y, fx, fy, kind: 'actor', pickDirect: true };
        }
        if (root.kind === 'prop') {
          if (!acceptsPropHoverFace(ny, horiz)) continue;
          // HOVER-005: меш непрозрачен; фасад статичной постройки (невысокая
          // стена) — «стена» с нормалью (клик → подножие), иначе проп.
          const px = root.root.userData.cellX, py = root.root.userData.cellY;
          const meta = propHitMeta(this._tileAtCell(px, py), ny, horiz);
          return {
            x: px,
            y: py,
            fx,
            fy,
            ...(meta.kind === 'wall' ? { nx: n.x, nz: n.z } : {}),
            kind: meta.kind,
            oid: root.root.userData.oid ?? null,
            pickDirect: meta.pickDirect,
          };
        }
        const fc = faceCells({
          px: hit.point.x, pz: hit.point.z, ny,
          nx: n.x, nz: n.z,
          toCell: (x, z) => this.worldToCell(x, z),
        });
        // Тело грани: стена/плита — детерминированно, без шума границы клеток
        // (точка фасада лежит ровно на границе, round по ней флуктуировал).
        const cell = fc.back;
        const tile = this._tileAtCell(cell.x, cell.y);
        if (!acceptsSlabHoverFace(ny, horiz, tile)) continue;
        const meta = slabPickMeta(tile, ny, horiz);
        return {
          x: cell.x,
          y: cell.y,
          fx,
          fy,
          nx: n.x,
          nz: n.z,
          kind: meta.kind,
          pickDirect: meta.pickDirect,
        };
      }
    }
    const ground = this.raycaster.ray.intersectPlane(this._ground, this._hit);
    if (!ground) return null;
    const cell = this.worldToCell(ground.x, ground.z);
    const { fx, fy } = boardPointFromWorld(ground.x, ground.z, w, h);
    return { x: cell.x, y: cell.y, fx, fy, kind: 'ground', pickDirect: false };
  }

  /**
   * Сдвиг камеры по ГОРИЗОНТАЛЬНОЙ плоскости на высоте поверхности под
   * центром экрана (чистая функция — покрыта тестом). Направление панели
   * всегда совпадает с экранным: склоны его не искажают (раньше лучи били
   * в наклонную поверхность — на крутом холме A/D уводили камеру по
   * диагонали), а у стены/края луч всегда пересекает плоскость (раньше
   * промах мимо плиты давал фоллбек на y=0 ЗА стеной — камеру slam'ало
   * в край и W/S «умирали»).
   */
  _panPlaneShift(dx, dy, h0) {
    this.syncCamera();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -h0);
    this._setRay(this.w / 2, this.h / 2);
    const a = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    this._setRay(this.w / 2 + dx, this.h / 2 + dy);
    const b = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    if (!a || !b) return null;
    return [a.x - b.x, a.z - b.z]; // чисто горизонтальный сдвиг
  }

  panBy(dx, dy) {
    if (this.mode !== 'tactical') {
      this.orbitBy(dx, dy);
      return;
    }
    // Высота опорной плоскости = поверхность под центром экрана (плита или
    // рампа); промах (небо за краем) — уровень пола.
    const centerHit = this._terrainSlabHit?.() ?? null;
    let h0 = centerHit ? centerHit.point.y : FLOOR_TOP_M;
    if (!Number.isFinite(h0)) h0 = FLOOR_TOP_M;
    const shift = this._panPlaneShift(dx, dy, h0);
    if (!shift) return; // луч параллелен плоскости (не бывает у iso-камеры)
    this.target.x += shift[0];
    this.target.z += shift[1];
    this.clampTarget();
    this.syncCamera();
  }

  zoomBy(factor, sx, sy) {
    if (this.mode === 'third') {
      this.followDist = Math.max(1.8, Math.min(8, this.followDist / factor));
      this.syncCamera();
      return;
    }
    if (this.mode === 'first') {
      this.fpFov = Math.max(46, Math.min(85, this.fpFov / factor));
      this.syncCamera();
      return;
    }
    const before = this.hitGround(sx, sy);
    const next = Math.max(0.45, Math.min(3.2, this.zoom * factor));
    if (next === this.zoom) return;
    this.zoom = next;
    this.syncCamera();
    const after = this.hitGround(sx, sy);
    if (before && after) {
      this.target.add(before.sub(after));
      this.clampTarget();
      this.syncCamera();
    }
  }

  orbitBy(dx, dy) {
    if (this.mode === 'tactical') {
      this.yawDrag -= dx * 0.008;
      this.pitchDrag = Math.max(-0.5, Math.min(0.28, this.pitchDrag - dy * 0.004));
    } else {
      this.yawDrag -= dx * 0.006;
      const lim = this.mode === 'first' ? 0.7 : 0.55;
      this.pitchDrag = Math.max(-lim, Math.min(lim, this.pitchDrag - dy * 0.004));
    }
    this.syncCamera();
  }

  rotateSteps(dir) {
    if (this.mode !== 'tactical') {
      this.yawDrag += (dir < 0 ? -1 : 1) * (Math.PI / 2);
      this.syncCamera();
      return;
    }
    const anchor = this.pick(this.w / 2, this.h / 2);
    if (anchor && this.world?.get(anchor.x, anchor.y)) {
      const p = this.cellPos(anchor.x, anchor.y, 0);
      this.target.set(p.x, 0, p.z);
    }
    this.rot = ((this.rot + dir) % 4 + 4) % 4;
    // yawDrag не стираем: это пользовательский облёт, заданный наклоном
    // (wheel/orbit). Поворот должен влиять только на ориентацию решетки,
    // не обнулять вектор наклона камеры.
    this.clampTarget();
    this.syncCamera();
  }

  reset() {
    this.yawDrag = 0;
    this.pitchDrag = 0;
    if (this.mode !== 'tactical') {
      this.followDist = 4.2;
      this.fpFov = 68;
      this.syncCamera();
      return;
    }
    this.zoom = 1;
    this.rot = 0;
    this.target.set(0, 0, 0);
    this.clampTarget();
    this.syncCamera();
  }

  _cellSig(x, y) {
    const t = this.world.get(x, y);
    // Объектные клетки (куст, ящик, бочка, кристалл, вода, нефть) рисуются
    // как ровное основание — сам объект выставляется отдельной сеткой.
    const elev = t?.elevM || 0;
    if (t && (isSceneObject(t) || LIQUID_KINDS.includes(t.tile?.element))) {
      // Объекты/жидкости стоят НА рельефе: основание = пол + ElevM.
      const fc = this._floorColor();
      return { h: FLOOR_TOP_M + elev, color: fc, key: `${FLOOR_TOP_M + elev}|${fc}` };
    }
    const h = tileHeight(t) + elev;
    const color = t?.destroyed ? this._floorColor() : (t?.tile?.color || '#5d6b47');
    return { h, color, key: `${h}|${color}` };
  }

  /**
   * Клетка рендерится СГЛАЖЕННОЙ (единый источник истины для слэбов и
   * сэмплера земли): несолидный floor-цвет, в 3×3-окрестности есть рельеф.
   * ЖИДКОСТИ ТОЖЕ СГЛАЖИВАЮТСЯ («сначала всё — земля, потом наливаем»):
   * исключение — наследие плоских зеркал; с драпирующими зеркалами (m178+)
   * несглаженная плита жидкости выглядела «кубом» под лужей/нефтью, пока
   * соседи — рампой. Декали/зеркала/маркеры кладутся ПОВЕРХ сглаженной земли.
   */
  _cellSmoothed(x, y) {
    const w = this.world?.w, h = this.world?.h;
    if (!this.world || x < 0 || y < 0 || x >= w || y >= h) return false;
    const t = this.world.get(x, y);
    if (!t || t.tile?.solid) return false;
    if (this._cellSig(x, y).color !== this._floorColor()) return false;
    const elevAt = (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= w || gy >= h) return 0;
      return this.world.get(gx, gy)?.elevM || 0;
    };
    return nearTerrain(x, y, w, h, elevAt);
  }

  /**
   * Сэмплер ОТРИСОВАННОЙ поверхности земли (per-cell мемо) — ЕДИНЫЙ источник
   * для заливки зоны, ленты, hover-кольца, зеркал жидкостей и маркеров полей.
   * Рендер земли рисует: сглаженную клетку — рампой по smoothGrid;
   * несглаженную (лужи/объекты/камень) — плоской плитой на sig.h. Сэмплер
   * возвращает ТУ ЖЕ «выбранную» поверхность: рампа если клетка сглажена,
   * иначе плита. Чистая renderedSurfaceY проваливалась под плиту лужи на
   * холме (тёмная клетка без заливки), max(рампа, плита) — висел над плитой
   * в flank-клетке склона (плита 0.05, рампа 0.35).
   *
   * zoneSet (клетки зоны ходьбы): точки ВНЕ зоны → всегда плавная рампа.
   * Гладкий блоб зоны выходит за клетки на ±0.4 м: край попадаешь в клетку
   * СТЕНЫ → сэмплер возвращал её плиту (верх стены) → лента/заливка влезали
   * на стену; за гребнем холма → ныряли под склон (подсветка «уходит под
   * землю»). Вне зоны рисовать нечего — рампа соседей честнее плиты.
   *
   * ОТЗЫВ ЮЗЕРА (плоская зона дохождения на «Кургане»): кламп [min−0.2,
   * max+0.2] по высотам зоны УДАЛЁН. На зонe-плато (герой наверху) выпиры
   * сглаженного контура за границу клетки зажимались в max+0.2 = КОНСТАНТА
   * → плоская дуга, висящая над склоном, с «обрывами» у стен (окклюзия).
   * Теперь вне зоны — ТА ЖЕ честная рампа: драпировка непрерывна через
   * границу блоба; стены не climbs (грунт под столбом), а то, что за
   * рельефом, честно прячется (depthTest true).
   */
  /**
   * Высота ГРУНТА клетки (семантика «все клетки — земля»): у сплошных
   * не-объектных клеток (каменная стена) — база под столбом (пол + ElevM),
   * у объектов/сущностей — их ровное основание (пол + ElevM), у обычной
   * земли — высота плиты. Сэмплер земли и hover всегда видят ГРУНТ клетки,
   * а не верх стоящего на ней объекта.
   */
  _cellGroundH(x, y) {
    const t = this.world?.get(x, y);
    if (!t) return FLOOR_TOP_M;
    if (t.tile?.solid && !isSceneObject(t)) return FLOOR_TOP_M + (t.elevM || 0);
    return this._cellSig(x, y).h;
  }

  /**
   * Верх СТОЯЩЕГО на земле клетки (полный сэмплер, opts.full): сплошные
   * клетки → верх меша (стена 2.8, ящик 0.8, бочка 1.05), остальное —
   * высота плиты. Нужен пробникам hover по грани: диапазон «пол..верх»
   * должен видеть ВЕРХ стены, а не грунт под ней (#215).
   */
  _cellStandingTop(x, y) {
    const t = this.world?.get(x, y);
    if (t?.tile?.solid) return meshTop(t) + (t.elevM || 0);
    return this._cellSig(x, y).h;
  }

  _makeGroundSampler(zoneSet = null, opts = {}) {
    // Сетка рельефа — через getSmoothGrid (core-приоритет #240, fallback —
    // локальный расчёт). Прямое чтение world._smoothGrid давало ПЛОСКУЮ
    // зону в core-режиме: ядро кладёт сглаженную сетку в _coreSmoothGrid,
    // _smoothGrid остаётся null → рампа = FLOOR_TOP_M (снапшот 📋 юзера:
    // fill yMin=yMax=0.08, лента 0.188 при склоне до 0.83).
    const grid = getSmoothGrid(this.world);
    const w = this.world?.w, h = this.world?.h;
    const memo = new Map();
    const cellInfo = (cx, cy) => {
      const key = `${cx},${cy}`;
      let info = memo.get(key);
      if (!info) {
        info = {
          smoothed: this._cellSmoothed(cx, cy),
          // ПОЛНАЯ поверхность (opts.full — пробники hover по грани): верх
          // стоящего на земле; по умолчанию — ГРУНТ («все клетки — земля»,
          // #214): драп/заливка видят землю под стеной/объектом.
          flat: opts.full ? this._cellStandingTop(cx, cy) : this._cellGroundH(cx, cy),
        };
        memo.set(key, info);
      }
      return info;
    };
    const ramp = (px, py) => {
      const sy = renderedSurfaceY(grid, px, py);
      return sy != null ? sy : FLOOR_TOP_M;
    };
    return (px, py) => {
      const cx = Math.floor(px + 0.5), cy = Math.floor(py + 0.5);
      const inZone = !zoneSet || zoneSet.has(`${cx},${cy}`);
      // Внутри зоны — честная поверхность (рампа/плита): заливка ДРАПИРУЕТСЯ,
      // никак не «парит». Кламп m184 здесь поднимал заливку за гребнем на
      // высоту вершины → щели-«осколки» между ней и дальним склоном (скрин).
      if (inZone) {
        // info считается ДО раннего выхода (урок #215: при !grid — плоские
        // карты — прежний `return ramp` игнорировал flat, и пробник hover
        // в клетке стены возвращал грунт вместо верха столба).
        const info = cellInfo(cx, cy);
        if (!grid || cx < 0 || cy < 0 || cx >= w || cy >= h) {
          return info.smoothed ? ramp(px, py)
            : (Number.isFinite(info.flat) ? info.flat : ramp(px, py));
        }
        return info.smoothed ? ramp(px, py)
          : (Number.isFinite(info.flat) ? info.flat : FLOOR_TOP_M);
      }
      // Вне зоны: ТА ЖЕ честная рампа (без клампа — отзыв юзера: кламп
      // делал плоские дуги над склоном у зон-плато). Стены рампа не
      // поднимает (грунт под столбом), за рельефом честно спрячет окклюзия.
      return ramp(px, py);
    };
  }

  // Соседние клетки одного цвета — одна сетка: общие рёбра, без внутренних стенок и щелей.
  _rebuildSlabs() {
    if (!this.world) return;
    const w = this.world.w;
    const h = this.world.h;
    // Рельеф есть? Пикинг лучом идёт по плитам пола, а не по плоской плоскости.
    this._hasTerrain = false;
    for (let y = 0; y < h && !this._hasTerrain; y++) {
      for (let x = 0; x < w; x++) {
        if ((this.world.get(x, y)?.elevM || 0) > 0) { this._hasTerrain = true; break; }
      }
    }
    const parts = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sig = this._cellSig(x, y);
        parts.push(`${x},${y},${sig.key}`);
      }
    }
    const key = parts.join(';');
    if (key === this._slabKey) {
      // Объекты (бочка, ящик) на плите того же цвета/высоты — key не меняется,
      // но позиция меша в _objMeshes должна обновиться (телекинез и т.п.).
      this._rebuildObjects();
      this._rebuildLiquids();
      return;
    }
    this._slabKey = key;
    // Сглаженная сетка рельефа теперь живёт в terrainSmooth.getSmoothGrid
    // (ч.4 «Свободного мира»: единый владелец) — мемо по elevM-сигнатуре,
    // ручного сброса больше не нужно.

    for (const mesh of this._slabs) {
      this.board.remove(mesh);
      mesh.geometry?.dispose?.();
      mesh.material?.dispose?.();
    }
    this._slabs = [];
    this._tileOf.clear();

    const groups = new Map();
    const heightAt = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return 0;
      return this._cellSig(x, y).h;
    };
    // --- Рельеф: визуальное сглаживание (билинейные углы, шаг сетки = 1 м) ---
    // Логика остаётся ступенчатой (ElevM на центре клетки точен); геометрия
    // между центрами интерполируется. Сетку строит/кеширует ОБЩИЙ модуль:
    // одна поверхность для рендера, стопов, ховера и обломков.
    const grid = getSmoothGrid(this.world);
    const chGrid = grid ? grid.g : null;
    const CH = (cx, cy) => (chGrid ? cornerHeightAt(chGrid, w, h, cx, cy) : FLOOR_TOP_M);
    const CN = (cx, cy) => {
      if (!chGrid) return new THREE.Vector3(0, 1, 0);
      const n = cornerNormalAt(chGrid, w, h, cx, cy);
      return new THREE.Vector3(n.x, n.y, n.z);
    };
    const smoothCell = (x, y) => this._cellSmoothed(x, y); // единый источник истины с сэмплером земли
    const pushQuad4 = (g, vs, ns, uvs, reverse = false) => {
      const base = g.pos.length / 3;
      for (const v of vs) g.pos.push(v[0], v[1], v[2]);
      for (const n of ns) g.nrm.push(n.x, n.y, n.z);
      for (const uv of uvs) g.uv.push(uv[0], uv[1]);
      if (reverse) g.idx.push(base, base + 3, base + 2, base, base + 2, base + 1);
      else g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    const terrainTex = this._makeTerrainTexture();
    const push = (g, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, uScale = 1, vScale = 1, reverse = false, uvRect = null) => {
      const base = g.pos.length / 3;
      g.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
      g.nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
      if (uvRect) {
        g.uv.push(uvRect.u0, uvRect.v0, uvRect.u1, uvRect.v0, uvRect.u1, uvRect.v1, uvRect.u0, uvRect.v1);
      } else {
        g.uv.push(0, 0, uScale, 0, uScale, vScale, 0, vScale);
      }
      // Боковые квады собраны по часовой — без reverse FrontSide выкидывает грань,
      // которая смотрит в камеру, и стена/бочка/куст теряют ближнюю стенку.
      if (reverse) g.idx.push(base, base + 3, base + 2, base, base + 2, base + 1);
      else g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sig = this._cellSig(x, y);
        let g = groups.get(sig.color);
        if (!g) {
          g = { pos: [], nrm: [], uv: [], idx: [] };
          groups.set(sig.color, g);
        }
        const c = this.cellPos(x, y, 0);
        const x0 = c.x - 0.5, x1 = c.x + 0.5, z0 = c.z - 0.5, z1 = c.z + 0.5;
        const y1 = sig.h;
        const ground = sig.color === this._floorColor() && terrainTex;
        const uvScale = 0.42;
        const uvRect = ground
          ? { u0: x0 * uvScale, v0: z1 * uvScale, u1: x1 * uvScale, v1: z0 * uvScale }
          : null;
        // ЗЕМЛЯ ВЕЗДЕ (семантика юзера: «все клетки карты — земля; стены —
        // объект НА земле»): под сплошными клетками (каменная стена),
        // которые рисуются столбом от соседей до верха, добавляем грунт
        // (пол + ElevM, цвет/текстура земли) — лучи вниз, подсветка и
        // драп-кольцо видят землю ПОД стеной, как под ящиком/бочкой.
        const cellT = this.world.get(x, y);
        if (cellT?.tile?.solid && !isSceneObject(cellT)) {
          const fc = this._floorColor();
          let gF = groups.get(fc);
          if (!gF) {
            gF = { pos: [], nrm: [], uv: [], idx: [] };
            groups.set(fc, gF);
          }
          const bh = FLOOR_TOP_M + (cellT.elevM || 0);
          const gUv = terrainTex
            ? [[x0 * uvScale, z1 * uvScale], [x1 * uvScale, z1 * uvScale], [x1 * uvScale, z0 * uvScale], [x0 * uvScale, z0 * uvScale]]
            : [[0, 0], [1, 0], [1, 1], [0, 1]];
          pushQuad4(gF,
            [[x0, bh, z1], [x1, bh, z1], [x1, bh, z0], [x0, bh, z0]],
            [{ x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }],
            gUv);
        }
        if (smoothCell(x, y)) {
          // Сглаженный верх: 4 угла = среднее рельефа 4 смежных клеток,
          // нормали по градиенту сетки; центры клеток дают точный ElevM.
          const hA = CH(x, y), hB = CH(x + 1, y), hC = CH(x + 1, y + 1), hD = CH(x, y + 1);
          pushQuad4(g,
            [[x0, hD, z1], [x1, hC, z1], [x1, hB, z0], [x0, hA, z0]],
            [CN(x, y + 1), CN(x + 1, y + 1), CN(x + 1, y), CN(x, y)],
            uvRect
              ? [[uvRect.u0, uvRect.v0], [uvRect.u1, uvRect.v0], [uvRect.u1, uvRect.v1], [uvRect.u0, uvRect.v1]]
              : [[0, 0], [1, 0], [1, 1], [0, 1]]);
          // Юбки только к несглаженным соседям (камень/край карты/плита):
          // сглаженные стыкуются на общих углах без швов.
          const edges = [
            [1, 0, x1, z0, x1, z1, 1, 0, hB, hC],
            [-1, 0, x0, z1, x0, z0, -1, 0, hD, hA],
            [0, 1, x1, z1, x0, z1, 0, 1, hC, hD],
            [0, -1, x0, z0, x1, z0, 0, -1, hA, hB],
          ];
          const sideN = new THREE.Vector3();
          for (const [dx, dy, ax, az, bx, bz, nx, nz, ha, hb] of edges) {
            const gx = x + dx, gy = y + dy;
            const nIn = gx >= 0 && gy >= 0 && gx < w && gy < h;
            if (nIn && smoothCell(gx, gy)) continue;
            const nh = nIn ? this._cellSig(gx, gy).h : 0;
            if (nh >= Math.min(ha, hb) - 0.001) continue;
            const vS = Math.max(0.3, Math.max(ha, hb) - nh);
            sideN.set(nx, 0, nz);
            pushQuad4(g,
              [[ax, nh, az], [bx, nh, bz], [bx, hb, bz], [ax, ha, az]],
              [sideN, sideN, sideN, sideN],
              [[0, 0], [1, 0], [1, vS], [0, vS]], true);
          }
          continue;
        }
        push(g, x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, 0, 1, 0, 1, 1, false, uvRect);
        const sides = [
          [1, 0, x1, z0, x1, z1, 1, 0],
          [-1, 0, x0, z1, x0, z0, -1, 0],
          [0, 1, x1, z1, x0, z1, 0, 1],
          [0, -1, x0, z0, x1, z0, 0, -1],
        ];
        for (const [dx, dy, ax, az, bx, bz, nx, nz] of sides) {
          const nh = heightAt(x + dx, y + dy);
          if (nh >= y1 - 0.001) continue;
          push(g, ax, nh, az, bx, nh, bz, bx, y1, bz, ax, y1, az, nx, 0, nz, 1, Math.max(0.3, y1 - nh), true);
        }
      }
    }
    const stoneTex = this._makeStoneTexture();
    for (const [color, g] of groups) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.nrm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
      geo.setIndex(g.idx);
      geo.computeBoundingSphere();
      const matOpts = { color: hexColor(color) };
      if (color === this._floorColor() && terrainTex) {
        matOpts.map = terrainTex;
        matOpts.color = new THREE.Color('#ffffff');
      } else if (color === this._stoneColor() && stoneTex) {
        matOpts.map = stoneTex;
        matOpts.color = new THREE.Color('#ffffff');
      }
      const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial(matOpts));
      mesh.userData.slab = true;
      this.board.add(mesh);
      this._slabs.push(mesh);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (this._cellSig(x, y).color === color) this._tileOf.set(`${x},${y}`, mesh);
        }
      }
    }
    this._rebuildCastleWalls();
    this._rebuildObjects();
    this._rebuildLiquids();
    // Ховер-перф (#237): статика сменилась → кэши targets/BVH/пика invalidate.
    this._slabsVer++;
    this._pickDirty = true;
  }

  _computeLiquidKey() {
    if (!this.world) return '';
    const parts = [];
    for (let y = 0; y < this.world.h; y++) {
      for (let x = 0; x < this.world.w; x++) {
        const lk = liquidKindAt(this.world.get(x, y));
        if (lk) parts.push(`${x},${y}:${lk}`);
      }
    }
    return parts.join(';');
  }

  _disposeLiquidMeshes() {
    for (const mesh of this._liquidMeshes) {
      this._liquids.remove(mesh);
      mesh.geometry?.dispose?.();
      if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose?.());
      else mesh.material?.dispose?.();
    }
    this._liquidMeshes.length = 0;
    this._waterMeshes.length = 0;
  }

  _rebuildLiquids() {
    if (!this.world) return;
    const key = this._computeLiquidKey();
    if (key === this._liquidKey) return;
    this._liquidKey = key;
    this._disposeLiquidMeshes();
    const waterTex = this._makeWaterTexture();
    const oilTex = this._makeOilTexture();
    const grid = getSmoothGrid(this.world); // core-aware
    const groundAt = this._makeGroundSampler();
    for (const kind of LIQUID_KINDS) {
      const cells = collectLiquidCells(this.world, kind);
      if (!cells.length) continue;
      for (const comp of liquidComponents(cells)) {
        // Кластеры по высоте: соседние жидкие клетки на разных уровнях рельефа
        // (плита холма vs рампа соседа) в одном зеркале давали вертикальные
        // «шторы» (скрин m179) — вода не висит на уступе, это разные бассейны.
        const cellH = comp.map(({ x, y }) => (grid ? groundAt(x, y) : 0));
        const pools = grid ? splitLiquidClusters(comp, cellH, 0.3) : [comp];
        for (const pool of pools) {
          const centers = pool.map(({ x, y }) => this.cellPos(x, y, 0));
          const pad = 0.95;
          let minX = Infinity;
          let maxX = -Infinity;
          let minZ = Infinity;
          let maxZ = -Infinity;
          for (const c of centers) {
            minX = Math.min(minX, c.x);
            maxX = Math.max(maxX, c.x);
            minZ = Math.min(minZ, c.z);
            maxZ = Math.max(maxZ, c.z);
          }
          minX -= pad;
          maxX += pad;
          minZ -= pad;
          maxZ += pad;
          const width = Math.max(0.4, maxX - minX);
          const depth = Math.max(0.4, maxZ - minZ);
          const step = 0.12;
          const geo = new THREE.PlaneGeometry(
            width, depth,
            Math.max(6, Math.ceil(width / step)),
            Math.max(6, Math.ceil(depth / step)),
          );
          geo.rotateX(-Math.PI / 2);
          const liquidLift = kind === 'water' ? 0.022 : 0.018;
          if (grid) {
            // Плоскость строилась вокруг ОРИГИНА — переносим к бассейну ДО
            // сэмплов и alpha (иначе зеркало рисовалось в центре доски).
            geo.translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
            const lp = geo.attributes.position;
            // Земля ПОД жидкостью сглажена вместе со всеми (_cellSmoothed без
            // исключения жидкостей) — зеркало просто ДРАПИРУЕТСЯ по земле:
            // ни «кубов» плит, ни взвешенных полей/клампов (м180 больше не
            // нужны — перепадов высот внутри бассейна нет).
            for (let i = 0; i < lp.count; i++) {
              const fx = lp.getX(i) / CELL_M + (this.world.w - 1) / 2;
              const fz = lp.getZ(i) / CELL_M + (this.world.h - 1) / 2;
              lp.setY(i, groundAt(fx, fz) + liquidLift);
            }
            geo.computeVertexNormals();
          } else {
            geo.translate((minX + maxX) / 2, kind === 'water' ? 0.08 : 0.072, (minZ + maxZ) / 2);
          }
          const pos = geo.attributes.position;
          const cols = new Float32Array(pos.count * 4);
          for (let i = 0; i < pos.count; i++) {
            const a = liquidAlpha(liquidField(pos.getX(i), pos.getZ(i), centers));
            cols[i * 4] = 1;
            cols[i * 4 + 1] = 1;
            cols[i * 4 + 2] = 1;
            cols[i * 4 + 3] = a;
          }
          geo.setAttribute('color', new THREE.BufferAttribute(cols, 4));
          const mat = kind === 'water'
            ? new THREE.MeshLambertMaterial({
              color: 0x8ec8ee,
              map: waterTex,
              vertexColors: true,
              transparent: true,
              depthWrite: true,
              alphaTest: 0.4,
              emissive: 0x184a6a,
              emissiveIntensity: 0.18,
            })
            : new THREE.MeshLambertMaterial({
              color: 0x2a2a32,
              map: oilTex || undefined,
              vertexColors: true,
              transparent: true,
              depthWrite: true,
              alphaTest: 0.4,
              emissive: 0x0a0a12,
              emissiveIntensity: 0.2,
            });
          const mesh = new THREE.Mesh(geo, mat);
          mesh.userData.liquid = kind;
          mesh.userData.basePos = geo.attributes.position.array.slice(0);
          mesh.renderOrder = 1;
          this._liquids.add(mesh);
          this._liquidMeshes.push(mesh);
          if (kind === 'water') this._waterMeshes.push(mesh);
        }
      }
    }
  }

  _objectMeshKey(cell, x, y) {
    // Машина состояний (этап 2): разрез меняет геометрию — ключ с :cut.
    if (isMovableProp(cell) && cell.oid != null) return `oid:${cell.oid}${cell.cut ? ':cut' : ''}`;
    return `${x},${y}${cell.cut ? ':cut' : ''}`;
  }

  /** Меш объекта на клетке (для тестов и отладки). */
  objectMeshAt(x, y) {
    for (const mesh of this._objMeshes.values()) {
      if (mesh.userData.cellX === x && mesh.userData.cellY === y) return mesh;
    }
    return this._objMeshes.get(`${x},${y}`) || null;
  }

  /**
   * Толчок ящика/бочки (телекинез, взрыв — логическая клетка уже обновлена
   * ядром). Постоянное тело пропа получает баллистическую скорость из ЖИВОЙ
   * позы (никаких переигровок: фикс «телепорта» при повторном толчке).
   * cannon-es недоступен/упал — фолбэк на плоский PropSlide.
   */
  /**
   * Команда пуша ИЗ ЯДРА (state.propCmds → мост): запустить тело пропа в
   * полёт. Полная отвязка: клетка ядра уже ПУСТА («проп в воздухе»), герой/
   * враги могут занять старт; посадку якорит осадка (RelocateSettle). Никаких
   * дифф-догадок и гвардов — ядро единственный источник команд (фикс
   * «невидимой бочки» и съеденных толчков; pushTo перезапускает параболу из
   * живой позы — толчок в полёте легитимен).
   */
  startPropPush(cmd) {
    if (!cmd?.oid) return;
    const sys = this._ensurePropBodies();
    if (!sys) return;
    sys.pushTo(cmd.oid, cmd.fx, cmd.fy, { impulse: !!cmd.impulse });
    this._rebuildObjects();
  }

  /** Мир постоянных тел пропов (лениво): рельеф + статика по сигнатурам. */
  _ensurePropBodies() {
    const w = this.world?.w, h = this.world?.h;
    if (!w || !h) return null;
    if (!this._propBodies) {
      this._propBodies = new PropBodySystem({
        onFacts: (facts) => this.onPropFacts?.(facts),
      });
      this._bodiesHfKey = null;
    }
    const g = getSmoothGrid(this.world);
    const hfKey = `${w}x${h}:${this.world?._coreHeightGrid?.ver ?? (g ? 'L' : 'n')}`;
    if (hfKey !== this._bodiesHfKey) {
      this._bodiesHfKey = hfKey;
      const off = (w - 1) / 2;
      this._propBodies.ensureWorld(w, h, g
        ? (mx, mz) => renderedSurfaceY(g, mx / CELL_M + off, mz / CELL_M + (h - 1) / 2)
        : null);
    }
    return this._propBodies;
  }

  /**
   * Синхронизация тел пропов и статики (стены и пр. — НЕ пропы). Вызывается
   * из кадра; пересборка мешей (_rebuildObjects) синхронизирует список пропов.
   */
  _syncPropBodies(dt) {
    const sys = this._ensurePropBodies();
    if (!sys) return;
    // Статика: солидные НЕ-пропы (у пропов свои тела).
    let sig = '';
    const entries = [];
    const g = getSmoothGrid(this.world);
    const off = (this.world.w - 1) / 2;
    const surfaceOf = (x, y) => (g ? (renderedSurfaceY(g, x, y) ?? 0.05) : 0.05);
    for (let y = 0; y < this.world.h; y++) {
      for (let x = 0; x < this.world.w; x++) {
        const t = this.world.get(x, y);
        if (!t?.tile?.solid || t.destroyed) continue;
        if (t.oid != null && t.tile?.destructible) continue; // живой проп — у него тело
        const topM = t.tile?.topM ?? 2.8;
        sig += `${t.id},${x},${y},${t.elevM || 0};`;
        const p = this.cellPos(x, y, 0);
        entries.push({
          x, y,
          mx: p.x, mz: p.z,
          halfX: 0.5, halfZ: 0.5,
          halfY: Math.max(0.05, topM / 2),
          topM,
          surface: surfaceOf(x, y),
        });
      }
    }
    if (sig !== this._bodiesStaticsSig) {
      this._bodiesStaticsSig = sig;
      sys.syncStatics(entries);
    }
    sys.syncActors(this._actorProxyList());
    sys.update(dt);
    // Осадка: тело тихо лежит в новой клетке → ядро следует за правдой.
    const settles = sys.consumeSettles();
    if (settles.length) this.onPropSettle?.(settles);
    const poses = sys.drainRestPoses();
    if (poses.length) this.onPropPoses?.(poses); // непрерывные крыши → ядро (этап A)
    const dposes = this._debris?.drainDebrisPoses?.();
    if (dposes && dposes.length) this.onDebrisPoses?.(dposes); // сага 1b: диски занятости обломков → ядро
  }

  /** Прокси-список актёров для мира физики (позы групп рендера). */
  _actorProxyList() {
    const list = [];
    for (const [key, group] of this._actors || []) {
      if (!key.startsWith('id:')) continue;
      const id = Number(key.slice(3));
      if (Number.isFinite(id)) list.push({ id, mx: group.position.x, mz: group.position.z, y: group.position.y });
    }
    return list;
  }

  /** Список пропов для постоянных тел (после _rebuildObjects). */
  _syncPropBodyList() {
    const sys = this._ensurePropBodies();
    if (!sys) return;
    const list = [];
    for (const mesh of this._objMeshes.values()) {
      const oid = mesh.userData?.oid;
      if (oid == null) continue;
      if (mesh.userData?.cut) continue; // культя (этап 2) — тело пропа исчезло
      // Тело пропа — из КАРТОЧКИ сущности (мета ядра); kind — fallback-ключ.
      const card = mesh.userData.tileMeta?.body || null;
      list.push({ oid, kind: mesh.userData.obj === 'barrel' ? 'barrel' : 'crate', x: mesh.userData.cellX, y: mesh.userData.cellY, body: card });
    }
    sys.syncProps(list, (x, y) => { const p = this.cellPos(x, y, 0); return { mx: p.x, mz: p.z }; });
  }

  // ---- Перестановка (заклинание «Перестановка»): мышь — горизонталь,
  // Q/E — высота, сфера достижимости 9 м от точки взятия; отпущенный в
  // воздухе предмет честно падает (постоянное тело). ----

  /**
   * Взять предмет (клик по пропу с выбранным заклинанием). pick: {oid, x, y}.
   * Тело становится кинематическим; возвращает true, если перенос начался.
   */
  relocateStart(pick) {
    if (!pick?.oid || this._relocate) return false;
    const sys = this._ensurePropBodies();
    if (!sys) return false;
    this._syncPropBodyList();
    const held = sys.hold(pick.oid);
    if (!held) return false;
    const w = this.world.w, h = this.world.h;
    const off = (w - 1) / 2, offY = (h - 1) / 2; // Z-ось — свой офсет (неквадратные карты)
    this._relocate = {
      oid: pick.oid,
      srcFx: held.x / CELL_M + off, srcFy: held.z / CELL_M + offY, srcFz: held.y,
      h: held.y,
      aimFx: held.x / CELL_M + off, aimFy: held.z / CELL_M + offY,
      sx: null, sy: null,
    };
    this._relocateEnsureGroup();
    return true;
  }

  /** Мышь: горизонталь приземления (луч на горизонтальной плоскости высоты h). */
  relocateAim(sx, sy) {
    const r = this._relocate;
    if (!r) return;
    r.sx = sx; r.sy = sy;
    this.raycaster.setFromCamera({ x: (sx / (this.canvas?.clientWidth || 1)) * 2 - 1, y: -(sy / (this.canvas?.clientHeight || 1)) * 2 + 1 }, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -r.h);
    const hit = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    if (!hit) return;
    const w = this.world.w, h = this.world.h;
    r.aimFx = THREE.MathUtils.clamp(hit.x / CELL_M + (w - 1) / 2, -0.5, w - 0.5);
    r.aimFy = THREE.MathUtils.clamp(hit.z / CELL_M + (h - 1) / 2, -0.5, h - 0.5);
    this._relocateUpdateGhost();
  }

  /** Q (ниже) / E (выше): шаг высоты, м; затем повторный луч на новой плоскости. */
  relocateHeightDelta(d) {
    const r = this._relocate;
    if (!r) return;
    r.h = THREE.MathUtils.clamp(r.h + d, 0.15, 12);
    if (r.sx != null) this.relocateAim(r.sx, r.sy);
    else this._relocateUpdateGhost();
  }

  /** Сфера достижимости: центр — точка взятия; радиус — Range заклинания (9 м). */
  relocateInfo() {
    const r = this._relocate;
    if (!r) return null;
    const dx = r.aimFx - r.srcFx, dy = r.aimFy - r.srcFy, dz = r.h - r.srcFz;
    return { dist: Math.hypot(dx, dy, dz), fx: r.aimFx, fy: r.aimFy, h: r.h };
  }

  /**
   * Подтверждение (второй клик): точка клампится в сферу 9 м, тело
   * отпускается — честное падение. Возвращает команду ядру или null.
   */
  relocateConfirm(REACH_M = 9) {
    const r = this._relocate;
    if (!r) return null;
    const info = this.relocateInfo();
    let fx = info.fx, fy = info.fy, fz = r.h;
    if (info.dist > REACH_M) {
      const k = REACH_M / info.dist;
      fx = r.srcFx + (fx - r.srcFx) * k;
      fy = r.srcFy + (fy - r.srcFy) * k;
      fz = r.srcFz + (fz - r.srcFz) * k;
    }
    const sys = this._propBodies;
    const off = (this.world.w - 1) / 2, offY = (this.world.h - 1) / 2;
    sys.release(r.oid, (fx - off) * CELL_M, fz, (fy - offY) * CELL_M);
    const cmd = {
      oid: r.oid,
      fx: Math.round(fx * 1000) / 1000, fy: Math.round(fy * 1000) / 1000, fz: Math.round(fz * 1000) / 1000,
      sx: Math.round(r.srcFx * 1000) / 1000, sy: Math.round(r.srcFy * 1000) / 1000, sz: Math.round(r.srcFz * 1000) / 1000,
    };
    this._relocateClear();
    return cmd;
  }

  /** Отказ ядра/отмена: предмет возвращается в точку взятия. */
  relocateAbort() {
    const r = this._relocate;
    if (!r) return;
    const sys = this._propBodies;
    const off = (this.world.w - 1) / 2, offY = (this.world.h - 1) / 2;
    if (sys) {
      sys.hold(r.oid);
      sys.release(r.oid, (r.srcFx - off) * CELL_M, r.srcFz, (r.srcFy - offY) * CELL_M);
    }
    this._relocateClear();
  }

  _relocateEnsureGroup() {
    if (!this._relocateGroup) {
      // PR11: вместо wireframe-сферы — контур сферы 9 м у пола (по рельефу)
      // и кольцо сечения на высоте призрака (children[0] — группа лент).
      const sphere = new THREE.Group();
      const ghost = new THREE.Mesh(
        new THREE.BoxGeometry(0.86, 0.86, 0.86),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false }),
      );
      ghost.renderOrder = 9;
      ghost.raycast = () => {};
      const group = new THREE.Group();
      group.add(sphere, ghost);
      group.visible = false;
      this.scene.add(group);
      this._relocateGroup = group;
    }
    this._relocateGroup.visible = true;
    const w = this.world.w, h = this.world.h;
    const off = (w - 1) / 2;
    const r = this._relocate;
    // Контур у пола: точки рельефа в 9 м (3D) от точки взятия — та же формула,
    // что у зоны каста (js/castZone.js); строится раз на взятие.
    const floor = this._relocateGroup.children[0];
    floor.children.slice().forEach((m) => { floor.remove(m); m.geometry?.dispose?.(); m.material?.dispose?.(); });
    const grid = getSmoothGrid(this.world);
    const loops = relocateFloorLoops({ fx: r.srcFx, fy: r.srcFy, fz: r.srcFz }, w, h, grid);
    if (loops.length) {
      const m = new THREE.Mesh(
        this._ribbonGeometry(loops, 0.045, (px, py) => spellZ(grid, px, py) + 0.08),
        new THREE.MeshBasicMaterial({ color: 0x8fd0ff, transparent: true, opacity: 0.85, depthWrite: false }),
      );
      m.renderOrder = 9;
      m.raycast = () => {};
      floor.add(m);
    }
    this._relocateRingKey = '';
    this._relocateUpdateGhost();
  }

  _relocateUpdateGhost() {
    if (!this._relocateGroup || !this._relocate) return;
    const w = this.world.w, h = this.world.h;
    const off = (w - 1) / 2;
    const r = this._relocate;
    const info = this.relocateInfo();
    const ghost = this._relocateGroup.children[1];
    ghost.position.set((r.aimFx - off) * CELL_M, r.h, (r.aimFy - (h - 1) / 2) * CELL_M);
    const ok = info.dist <= 9.001;
    ghost.material.color.set(ok ? 0xffffff : 0xff5a4a);
    this._relocateSyncRing(r);
    // Призрак поворачивается за телом (куб/бочка — упрощённый куб).
    const pose = this._propBodies?.pose(r.oid);
    if (pose?.quat) ghost.quaternion.set(pose.quat.x, pose.quat.y, pose.quat.z, pose.quat.w);
  }

  /** Кольцо сечения сферы 9 м на высоте призрака (где он может висеть на этой высоте). */
  _relocateSyncRing(r) {
    const rad = relocateRingRadius({ fz: r.srcFz }, r.h);
    const key = `${rad.toFixed(3)}|${r.h.toFixed(3)}`;
    if (key === this._relocateRingKey) return;
    this._relocateRingKey = key;
    const group = this._relocateGroup;
    if (this._relocateRing) { group.remove(this._relocateRing); this._relocateRing.geometry.dispose(); this._relocateRing.material.dispose(); this._relocateRing = null; }
    if (!(rad > 0.05)) return;
    const w = this.world.w, h = this.world.h;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(Math.max(0, rad - 0.03), rad + 0.03, 96),
      new THREE.MeshBasicMaterial({ color: 0x8fd0ff, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set((r.srcFx - (w - 1) / 2) * CELL_M, r.h, (r.srcFy - (h - 1) / 2) * CELL_M);
    ring.renderOrder = 9;
    ring.raycast = () => {};
    group.add(ring);
    this._relocateRing = ring;
  }

  _relocateClear() {
    this._relocate = null;
    if (this._relocateGroup) this._relocateGroup.visible = false;
  }

  _placeObjectMesh(mesh, x, y) {
    const base = this.cellPos(x, y, 0);
    mesh.position.x = base.x;
    mesh.position.z = base.z;
    mesh.position.y = (mesh.userData.baseY ?? 0.05) + (this.world.get(x, y)?.elevM || 0); // НА рельефе
    mesh.rotation.set(0, 0, 0);
  }

  _tagObjectMesh(mesh, cell, x, y) {
    mesh.userData.cellX = x;
    mesh.userData.cellY = y;
    mesh.userData.oid = isMovableProp(cell) ? cell.oid : null;
    mesh.userData.cut = !!cell.cut; // машина состояний (этап 2)
    mesh.userData.tileMeta = cell.tile; // карточка сущности (тело пропа из меты)
  }

  _syncPropMeshes() {
    for (const mesh of this._objMeshes.values()) {
      if (mesh.userData.cellX == null) continue;
      const oid = mesh.userData.oid;
      const lx = mesh.userData.cellX;
      const ly = mesh.userData.cellY;
      const slide = oid != null ? this._propSlides.get(oid) : null;
      // «Живые пропы» ч.2: постоянное тело — непрерывная поза из физики
      // (происхождение меша учтено: ящик — низ, бочка — центр).
      const pose = oid != null ? this._propBodies?.pose(oid) : null;
      if (pose) {
        const q = pose.quat;
        mesh.quaternion.set(q.x, q.y, q.z, q.w);
        if (mesh.userData.obj === 'barrel') {
          mesh.position.set(pose.x, pose.y, pose.z); // origin = центр
        } else {
          const off = new THREE.Vector3(0, pose.half, 0).applyQuaternion(mesh.quaternion);
          mesh.position.set(pose.x - off.x, pose.y - off.y, pose.z - off.z); // origin = низ
        }
        continue;
      }
      const r = slide ? slide.renderPos(lx, ly) : { x: lx, y: ly, hop: 0, spin: 0, rollAxis: null };
      const base = this.cellPos(r.x, r.y, 0);
      mesh.position.x = base.x;
      mesh.position.z = base.z;
      mesh.position.y = (mesh.userData.baseY ?? 0.05) + (r.hop || 0) + (this.world.get(r.x, r.y)?.elevM || 0);
      // Полёт пропа (этап 1): честный поворот тела из физики.
      if (r.quat) {
        mesh.quaternion.set(r.quat.x, r.quat.y, r.quat.z, r.quat.w);
      } else if (mesh.userData.obj === 'barrel' && r.rollAxis) {
        const { dx, dy } = r.rollAxis;
        if (dx !== 0) mesh.rotation.z = (r.spin || 0) * (dx > 0 ? 1 : -1);
        else if (dy !== 0) mesh.rotation.x = (r.spin || 0) * (dy > 0 ? -1 : 1);
      } else if (mesh.userData.obj === 'crate' && r.spin) {
        mesh.rotation.y = r.spin * 0.35;
      } else if (!slide?.isAnimating()) {
        mesh.rotation.set(0, 0, 0);
      }
    }
    // Полоски HP пропов: следуют за мешем (в т.ч. полёт по позе физики).
    // Частичные заглушки view (тесты) могут не иметь _propBars — защита.
    for (const bar of this._propBars?.values() || []) {
      const m = bar.userData?.mesh;
      if (m) bar.position.set(m.position.x, m.position.y + (bar.userData.topOff ?? 1), m.position.z);
    }
  }

  /** Полоски HP пропов (решение юзера 2026-11-29): видимы у ПОВРЕЖДЁННЫХ
   * (hp < maxHp карточки; у культуры maxHp = CutHp), цвет как у актёров.
   * Unlit (MeshBasicMaterial) — не кастуют тень и не затемняются светом;
   * castShadow=false явно. Пересчитываются в _rebuildObjects (state-apply
   * меняет cell.hp/срезает ключ :cut → пересоздание). */
  _syncPropHpBars() {
    if (!this.scene || !this.world) return;
    if (!this._propBars) this._propBars = new Map(); // частичная заглушка view (тесты)
    if (!this._propBarGroup) {
      this._propBarGroup = new THREE.Group();
      this.scene.add(this._propBarGroup);
    }
    const wanted = new Map();
    for (const [key, mesh] of this._objMeshes) {
      const meta = mesh.userData?.tileMeta;
      if (!meta?.destructible) continue;
      const cell = this.world.get(mesh.userData.cellX, mesh.userData.cellY);
      if (!cell || cell.hp <= 0) continue;
      const maxHp = Math.max(1, cell.cut ? (meta.cutHp ?? meta.hp ?? 1) : (meta.hp ?? 1));
      if (cell.hp >= maxHp) continue; // целый проп — полоска не нужна
      wanted.set(key, { mesh, ratio: Math.max(0.05, cell.hp / maxHp) });
    }
    for (const [key, bar] of this._propBars) {
      if (wanted.has(key)) continue;
      this._propBarGroup.remove(bar);
      bar.geometry?.dispose?.();
      bar.material?.dispose?.();
      if (bar.userData?.mesh) bar.userData.mesh.userData.hpBar = null;
      this._propBars.delete(key);
    }
    for (const [key, it] of wanted) {
      let bar = this._propBars.get(key);
      if (!bar) {
        bar = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.055, 0.05), new THREE.MeshBasicMaterial({ color: 0x5fd35f }));
        bar.castShadow = false; // полоска без тени (решение юзера)
        bar.receiveShadow = false;
        this._propBarGroup.add(bar);
        this._propBars.set(key, bar);
        bar.userData.mesh = it.mesh;
        it.mesh.userData.hpBar = bar;
      }
      bar.visible = this._hpBars !== false;
      bar.scale.x = it.ratio;
      bar.material.color.set(it.ratio > 0.4 ? 0x5fd35f : 0xe05a3a);
      this._placePropBar(bar, it.mesh);
    }
  }

  /** Бар над мешем пропа: верх из мировой капсулы меша (честно для культи,
   * бочки-центра и куста). topOff кешируется, кадр только переносит позицию. */
  _placePropBar(bar, mesh) {
    try {
      const box = new THREE.Box3().setFromObject(mesh);
      bar.userData.topOff = Math.max(0.3, box.max.y - mesh.position.y) + 0.12;
    } catch { bar.userData.topOff = 1; }
    bar.position.set(mesh.position.x, mesh.position.y + bar.userData.topOff, mesh.position.z);
  }

  // ---- Объекты поля: текстурные меши с плавной геометрией ----
  _rebuildObjects() {
    if (!this.world) return;
    const w = this.world.w;
    const h = this.world.h;
    const wanted = new Map();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const t = this.world.get(x, y);
        if (t && isSceneObject(t)) {
          const key = this._objectMeshKey(t, x, y);
          wanted.set(key, { x, y, t, key });
        }
      }
    }
    for (const [key, mesh] of this._objMeshes) {
      if (!wanted.has(key)) {
        // Полная отвязка: клетка пропа в ядре ПУСТА, пока тело летит («проп в
        // воздухе») — меш не выбрасывать, рендерит поза тела физики. Когда
        // осадка якорит клетку и state вернёт тайл (ключ уже другой), старый
        // меш удаляем — по одному мешу на oid.
        const keepOid = mesh.userData.oid;
        if (keepOid != null && this._propBodies?.bodyOf(keepOid)) {
          let cellBack = false;
          for (const it of wanted.values()) { if (it.t?.oid === keepOid) { cellBack = true; break; } }
          if (!cellBack) continue;
        }
        this._objects.remove(mesh);
        mesh.traverse((o) => {
          if (o.isMesh) {
            o.geometry?.dispose?.();
            if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
            else o.material?.dispose?.();
          }
        });
        if (mesh.userData.oid != null) this._propSlides.delete(mesh.userData.oid);
        this._objMeshes.delete(key);
      }
    }
    for (const [key, item] of wanted) {
      let mesh = this._objMeshes.get(key);
      if (mesh) {
        this._tagObjectMesh(mesh, item.t, item.x, item.y);
        const slide = item.t.oid != null ? this._propSlides.get(item.t.oid) : null;
        if (!slide?.isAnimating()) this._placeObjectMesh(mesh, item.x, item.y);
        continue;
      }
      mesh = this._makeObjectMesh(item.t, item.x, item.y);
      if (mesh) {
        this._tagObjectMesh(mesh, item.t, item.x, item.y);
        this._objects.add(mesh);
        this._objMeshes.set(key, mesh);
      }
    }
    this._waterMeshes.length = 0;
    for (const mesh of this._objMeshes.values()) {
      if (mesh.userData.obj === 'water') this._waterMeshes.push(mesh);
    }
    this._syncPropBodyList(); // постоянные тела пропов (создать/убрать)
    this._syncPropMeshes();
    this._syncPropHpBars(); // полоски HP пропов (решение юзера 2026-11-29)
    // Ховер-перф (#237): живые меши сменились → кэши targets/пика invalidate
    // (BVH держит только статику slab'ов и не инвалидируется).
    this._objsVer++;
    this._pickDirty = true;
  }

  _makeObjectMesh(t, x, y) {
    const id = t.tile.id;
    const pos = this.cellPos(x, y, 0);
    // Карточка сущности (docs/entity-cards.md): модель — хинт из данных
    // (фабрики остаются в JS); id-цепочка — fallback для тайлов без Model.
    const model = t.tile.model || '';
    if (model === 'bush') return this._makeBush(pos, t);
    if (model === 'crate') return this._makeCrate(pos, t);
    if (model === 'barrel') return this._makeBarrel(pos, t);
    if (model === 'crystal') return this._makeCrystal(pos, t);
    if (model === 'lowWall') return this._makeLowWall(pos, t);
    if (id === TILES.BUSH.id) return this._makeBush(pos, t);
    if (id === TILES.CRATE.id) return this._makeCrate(pos, t);
    if (id === TILES.BARREL.id) return this._makeBarrel(pos, t);
    if (id === TILES.CRYSTAL.id) return this._makeCrystal(pos, t);
    if (id === TILES.LOW_WALL.id || id === TILES.LOW_WALL_TALL.id) return this._makeLowWall(pos, t);
    return null;
  }

  // Куст: куча сфер-листьёв с текстурой листва (не куб, а плавные объёмы).
  _makeBush(pos, t) {
    const group = new THREE.Group();
    const foliage = this._makeFoliageTexture();
    const baseMat = new THREE.MeshLambertMaterial({
      color: 0xffffff, map: foliage || undefined,
      emissive: 0x14230c, emissiveIntensity: 0.2,
    });
    const leafMat = new THREE.MeshLambertMaterial({
      color: 0xffffff, map: foliage || undefined,
      emissive: 0x1a2e0e, emissiveIntensity: 0.25,
    });
    // 3–5 сфер, слегка чередуясь — плавная кустовая форма.
    const blobs = [
      [0.0, 0.42, 0.0, 0.46],
      [0.24, 0.5, 0.1, 0.34],
      [-0.24, 0.5, -0.1, 0.34],
      [0.1, 0.66, -0.18, 0.28],
      [-0.12, 0.66, 0.16, 0.28],
    ];
    blobs.forEach(([bx, by, bz, br], i) => {
      const m = i === 0 ? baseMat : leafMat;
      const s = new THREE.Mesh(this._geos.sphere, m);
      s.position.set(bx, by, bz);
      s.scale.set(br, br * 0.85, br);
      s.rotation.y = i * 0.9;
      group.add(s);
    });
    // тонкий стебель/корень
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.06, 0.3, 6),
      new THREE.MeshLambertMaterial({ color: 0x4a3a22 }),
    );
    stem.position.y = 0.15;
    group.add(stem);
    group.position.copy(pos);
    group.userData.obj = 'bush';
    group.userData.baseY = group.position.y;
    return group;
  }

  // Ящик: скруглённый, чуть ниже исходной высоты.
  _makeCrate(pos, t) {
    // Машина состояний (этап 2): культя разрезанного ящика — CutTopM.
    const baseTop = t.cut ? (t.tile.cutTopM ?? (t.tile.topM || TILE_TOPS.CRATE) * 0.5) : (t.tile.topM || TILE_TOPS.CRATE);
    const topM = baseTop * 0.9;
    const geo = this._makeCrateGeometry(0.86, topM, 0.86, CRATE_MESH_BEVEL_M);
    const wood = this._makeWoodTexture();
    const mat = new THREE.MeshLambertMaterial({
      color: 0xffffff, map: wood || undefined,
      emissive: 0x2a1a08, emissiveIntensity: 0.15,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 0.05;
    mesh.userData.obj = 'crate';
    mesh.userData.baseY = mesh.position.y;
    // Деревянная стяжка-обод (прочность/декор) — локальная позиция.
    const band = new THREE.Mesh(
      new THREE.BoxGeometry(0.88, 0.05, 0.88),
      new THREE.MeshLambertMaterial({ color: 0x4a3018 }),
    );
    band.position.set(0, topM * 0.5, 0);
    mesh.add(band);
    return mesh;
  }

  _makeLowWall(pos, t) {
    const topM = t.tile.topM || TILE_TOPS.LOW_WALL;
    const geo = new THREE.BoxGeometry(0.92, topM, 0.22);
    const mat = new THREE.MeshLambertMaterial({ color: 0x8b7355, emissive: 0x2a2218, emissiveIntensity: 0.15 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 0.05 + topM / 2;
    mesh.userData.obj = 'low_wall';
    mesh.userData.baseY = mesh.position.y;
    return mesh;
  }

  // Бочка: цилиндр с деревом и металлическими обручами.
  _makeBarrel(pos, t) {
    const topM = t.tile.topM || TILE_TOPS.BARREL;
    const geo = new THREE.CylinderGeometry(0.34, 0.38, topM, 14, 1);
    const wood = this._makeWoodTexture();
    const mat = new THREE.MeshLambertMaterial({
      color: 0xffffff, map: wood || undefined,
      emissive: 0x241408, emissiveIntensity: 0.12,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 0.05 + topM / 2;
    mesh.userData.obj = 'barrel';
    mesh.userData.baseY = mesh.position.y;
    const metalMat = new THREE.MeshLambertMaterial({ color: 0x6a6a72, emissive: 0x222228, emissiveIntensity: 0.3 });
    for (const by of [-0.35, 0, 0.35]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.022, 6, 14), metalMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = by;
      mesh.add(ring);
    }
    return mesh;
  }

  // Кристалл: сглаженные многогранники.
  _makeCrystal(pos, t) {
    const topM = t.tile.topM || TILE_TOPS.CRYSTAL;
    const group = new THREE.Group();
    const geo = new THREE.IcosahedronGeometry(0.34, 1);
    const mat = new THREE.MeshLambertMaterial({
      color: 0xb9a3ff, emissive: 0x6a4cc4, emissiveIntensity: 0.55,
      transparent: true, opacity: 0.85,
    });
    const main = new THREE.Mesh(geo, mat);
    main.scale.set(0.7, topM / 0.64, 0.7);
    main.position.y = topM / 2 + 0.05;
    group.add(main);
    // Вспомогательный кристалл
    const small = new THREE.Mesh(geo, mat);
    small.scale.set(0.4, 0.55, 0.4);
    small.position.set(0.2, 0.3 + 0.05, 0.1);
    small.rotation.z = 0.3;
    group.add(small);
    group.position.copy(pos);
    group.userData.obj = 'crystal';
    return group;
  }

  // Вода (клетка): плоскость с подструктурой и водной текстурой, лёгкая волна.
  _makeWaterTile(pos, t) {
    const geo = new THREE.PlaneGeometry(0.94, 0.94, 8, 8);
    geo.rotateX(-Math.PI / 2);
    const waterTex = this._makeWaterTexture();
    const mat = new THREE.MeshLambertMaterial({
      color: 0xffffff, map: waterTex, transparent: true, opacity: 0.82,
      emissive: 0x184a6a, emissiveIntensity: 0.25,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 0.07;
    mesh.userData.obj = 'water';
    mesh.userData.basePos = geo.attributes.position.array.slice(0);
    this._waterMeshes.push(mesh);
    return mesh;
  }

  // Нефть (клетка): плоская тёмная поверхность с радужным блеском.
  _makeOilTile(pos, t) {
    const geo = new THREE.CircleGeometry(0.46, 18);
    geo.rotateX(-Math.PI / 2);
    const oilTex = this._makeOilTexture();
    const mat = new THREE.MeshLambertMaterial({
      color: 0xffffff, map: oilTex || undefined, transparent: true, opacity: 0.92,
      emissive: 0x0a0a12, emissiveIntensity: 0.3,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 0.065;
    mesh.userData.obj = 'oil';
    return mesh;
  }

  // Декор замка на каменных стенах: зубцы (мерлоны) и угловые башни с факелами
  _rebuildCastleWalls() {
    this._clearWallDecor();
    if (!this.world || !this._wallDecor) return;
    const w = this.world.w;
    const h = this.world.h;
    const stoneTex = this._makeStoneTexture();
    const wallMat = new THREE.MeshLambertMaterial(
      stoneTex ? { color: 0xffffff, map: stoneTex } : { color: 0xb7bec8 }
    );
    const roofMat = new THREE.MeshLambertMaterial({ color: 0x3f4c68 });
    const torchMat = new THREE.MeshLambertMaterial({ color: 0xffb347, emissive: 0xff6a2b, emissiveIntensity: 0.7 });
    const merlonGeo = new THREE.BoxGeometry(0.36, 0.46, 0.28);
    const towerGeo = new THREE.CylinderGeometry(0.58, 0.68, 1.7, 8);
    const roofGeo = new THREE.ConeGeometry(0.78, 0.82, 8);
    const torchGeo = new THREE.SphereGeometry(0.12, 8, 6);

    const isStone = (x, y) => {
      const t = this.world.get(x, y);
      return t && !t.destroyed && t.tile?.id === 1; // STONE — CORE-канонический id (Config.cs)
    };
    const corners = new Set([`0,0`, `${w - 1},0`, `0,${h - 1}`, `${w - 1},${h - 1}`]);
    const addDeco = (mesh, x, y, z) => {
      mesh.position.set(x, y, z);
      mesh.raycast = () => {};
      this._wallDecor.add(mesh);
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!isStone(x, y)) continue;
        const wallTop = TILE_TOPS.STONE;
        const p = this.cellPos(x, y, wallTop);
        if (corners.has(`${x},${y}`)) {
          const tower = new THREE.Mesh(towerGeo, wallMat);
          addDeco(tower, p.x, wallTop + 0.35, p.z);
          const roof = new THREE.Mesh(roofGeo, roofMat);
          addDeco(roof, p.x, wallTop + 2.0, p.z);
          const torch = new THREE.Mesh(torchGeo, torchMat);
          const inwardX = x === 0 ? 0.55 : -0.55;
          const inwardZ = y === 0 ? 0.55 : -0.55;
          addDeco(torch, p.x + inwardX, wallTop + 1.1, p.z + inwardZ);
          continue;
        }
        // Зубцы по внешнему краю: щель между ними читается как бойница
        if (y === 0 || y === h - 1) {
          const zEdge = y === 0 ? -0.34 : 0.34;
          addDeco(new THREE.Mesh(merlonGeo, wallMat), p.x - 0.22, p.y + 0.2, p.z + zEdge);
          addDeco(new THREE.Mesh(merlonGeo, wallMat), p.x + 0.22, p.y + 0.2, p.z + zEdge);
        } else if (x === 0 || x === w - 1) {
          const xEdge = x === 0 ? -0.34 : 0.34;
          const m1 = new THREE.Mesh(merlonGeo, wallMat);
          m1.rotation.y = Math.PI / 2;
          addDeco(m1, p.x + xEdge, p.y + 0.2, p.z - 0.22);
          const m2 = new THREE.Mesh(merlonGeo, wallMat);
          m2.rotation.y = Math.PI / 2;
          addDeco(m2, p.x + xEdge, p.y + 0.2, p.z + 0.22);
        }
      }
    }
  }

  _ensureTile(x, y, rebuildSlabs = true) {
    if (rebuildSlabs) this._rebuildSlabs();
    const t = this.world.get(x, y);
    this._syncField(x, y, t, this._makeGroundSampler()(x, y));
  }

  _syncField(x, y, t, top) {
    const key = `${x},${y}`;
    const f = t?.field;
    const el = f?.el;
    if (!el || !this._elementSpec(el)) {
      this._fieldColors.delete(key);
      const old = this._markers.get(key);
      if (old) {
        this.board.remove(old);
        old.userData?.puddleGeo?.dispose?.();
        this._markers.delete(key);
      }
      return;
    }
    const spec = this._elementSpec(el);
    const kind = f.lava || el === 'lava'
      ? 'lava'
      : (f.obscure ? `cloud:${el}:${f.fireBoost ? 'steam' : 'fog'}` : (f.slow && el === 'earth' ? 'mud' : (el === 'fire' ? 'fire:smoke' : el)));
    this._fieldColors.set(key, spec.color);
    let marker = this._markers.get(key);
    if (!marker || marker.userData.kind !== kind) {
      if (marker) { this.board.remove(marker); marker.userData?.puddleGeo?.dispose?.(); }
      marker = this._fieldMarker(el, spec, f, x, y);
      marker.userData.el = el;
      marker.userData.kind = kind;
      marker.userData.cell = { x, y };
      this.board.add(marker);
      this._markers.set(key, marker);
    }
    const p = this.cellPos(x, y, top + 0.06);
    marker.position.copy(p);
  }

  _fieldMarker(el, spec, f = null, cx = null, cy = null) {
    const group = new THREE.Group();

    // Пар и туман — столбом над клеткой. Синяя лужа под паром делала его неотличимым от воды.
    if (f?.obscure) {
      const isSteam = !!f.fireBoost;
      const isDust = el === 'earth' || el === 'air';
      const cloudColor = isSteam ? 0xf7fbff : (isDust ? 0xe8d3a8 : 0xd5e4f6);
      const puffs = isSteam
        ? [
            [0, 0.55, 0, 0.55],
            [0.04, 1.05, 0.02, 0.75],
            [-0.22, 1.7, 0.16, 1.35],
            [0.26, 1.85, -0.14, 1.25],
            [0.02, 2.25, 0.04, 1.15],
          ]
        : [
            [0, 1.05, 0, 1.4],
            [-0.22, 0.95, 0.14, 1.1],
            [0.24, 1.15, -0.12, 1.15],
          ];
      for (const [px, py, pz, s] of puffs) {
        const puff = new THREE.Mesh(
          this._geos.sphere,
          new THREE.MeshLambertMaterial({
            color: cloudColor,
            emissive: isSteam ? 0xd0e6ff : 0x263448,
            emissiveIntensity: isSteam ? 0.35 : 0.18,
            transparent: true,
            opacity: isSteam ? 0.8 : 0.58,
          }),
        );
        puff.position.set(px, py, pz);
        puff.scale.set(s * 1.15, s * 0.7, s * 1.15);
        group.add(puff);
      }
      group.userData.floating = true;
      return group;
    }

    if (el === 'water' || el === 'oil') {
      group.userData.liquidField = true;
      return group;
    }

    const isLava = !!(f?.lava || el === 'lava');
    // Напольная декаль (лёд/лава/грязь/лужа стихии) ДРАПИРУЕТСЯ по отрисованной
    // поверхности: плоский бокс на склоне тонул краями в землю / висел над ней.
    // Вершины плоскости = drape(local) относительно центра клетки; группа стоит
    // на top+0.06 (как раньше), поверхность декали ≈ земля + 0.045.
    const puddleGeo = new THREE.PlaneGeometry(0.86, 0.86, 6, 6);
    puddleGeo.rotateX(-Math.PI / 2);
    {
      const grid = getSmoothGrid(this.world); // core-aware
      const h0 = (cx != null && cy != null && grid) ? this._makeGroundSampler()(cx, cy) : null;
      const pp = puddleGeo.attributes.position;
      for (let i = 0; i < pp.count; i++) {
        let vy = 0.035; // плоская карта: как у прежнего бокса (верх +0.035)
        if (h0 != null) {
          const fx = cx + pp.getX(i) / CELL_M, fz = cy + pp.getZ(i) / CELL_M;
          vy = (this._makeGroundSampler()(fx, fz) - h0) - 0.015;
        }
        pp.setY(i, vy);
      }
      puddleGeo.computeVertexNormals();
      group.userData.puddleGeo = puddleGeo;
    }
    const puddle = new THREE.Mesh(
      puddleGeo,
      new THREE.MeshLambertMaterial({
        color: hexColor(isLava ? '#ff4518' : (f?.slow && el === 'earth' ? '#6b4c28' : spec.color)),
        emissive: isLava ? hexColor('#ff3300') : 0x000000,
        emissiveIntensity: isLava ? 0.5 : 0,
        transparent: true,
        opacity: el === 'oil' || isLava ? 0.92 : 0.78,
        depthWrite: false,
      }),
    );
    group.add(puddle);

    if (isLava) {
      const bubble = new THREE.Mesh(
        this._geos.sphere,
        new THREE.MeshLambertMaterial({ color: 0xffb347, emissive: 0xff5a1f, emissiveIntensity: 0.7 }),
      );
      bubble.position.y = 0.08;
      bubble.scale.set(0.9, 0.4, 0.9);
      group.add(bubble);
    } else if (el === 'fire') {
      const flame = new THREE.Mesh(
        this._geos.cone,
        new THREE.MeshLambertMaterial({ color: hexColor(spec.glow), emissive: hexColor(spec.color), emissiveIntensity: 0.4 }),
      );
      flame.position.y = 0.2;
      group.add(flame);
      // Дымовая шапка — те же полупрозрачные «пухи», что у пара/облаков поля.
      const smokePuffs = [
        [0, 0.45, 0.02, 0.36],
        [-0.09, 0.75, -0.05, 0.46],
        [0.11, 0.92, 0.06, 0.5],
        [-0.05, 1.18, 0.03, 0.58],
        [0.13, 1.38, -0.07, 0.66],
        [0.02, 1.62, 0.05, 0.62],
      ];
      for (const [px, py, pz, s] of smokePuffs) {
        const puff = new THREE.Mesh(
          this._geos.sphere,
          new THREE.MeshLambertMaterial({
            color: 0x9da3ad,
            emissive: 0x242428,
            emissiveIntensity: 0.12,
            transparent: true,
            opacity: 0.4,
            depthWrite: false,
          }),
        );
        puff.position.set(px, py, pz);
        puff.scale.set(s * 1.12, s * 0.68, s * 1.12);
        puff.renderOrder = 5;
        group.add(puff);
      }
      group.userData.floating = true;
    } else if (el === 'poison') {
      const fume = new THREE.Mesh(
        this._geos.sphere,
        new THREE.MeshLambertMaterial({ color: 0x9cff7a, transparent: true, opacity: 0.5 }),
      );
      fume.position.y = 0.3;
      fume.scale.set(1.1, 0.65, 1.1);
      group.add(fume);
    }
    return group;
  }

  fieldColor(x, y) {
    return this._fieldColors.get(`${x},${y}`) || null;
  }

  tileMesh(x, y) {
    return this._tileOf.get(`${x},${y}`) || null;
  }


  /**
   * ЕДИНЫЙ ОБТЕКАЮЩИЙ МАРКЕР: кольцо+диск на станциях, проецируемых на
   * фактические поверхности (любая ориентация). Полоса кольца — НЕ геометрия,
   * а SDF-аннулус во фрагментном шейдере по радиусному атрибуту (решение №3
   * из обсуждения #223: растяжение «холста» на кривизне не растягивает сам
   * круг; ширина полосы постоянна в радиусном пространстве). Деферред-декаль
   * через depth-буфер — задокументированный вариант «на потом» (docs/ideas.md).
   * Честная окклюзия: depthTest true + polygonOffset — маркер прячется за
   * персонажем/стеной (отзыв юзера), не цфайтя с поверхностью;
   * цвет через uniform — unlit, стабилен на земле/стенах/объектах (#211).
   */
  _makeTerrainHover() {
    const group = new THREE.Group();
    const shader = {
      vertex: `
        attribute float aRadius;
        varying float vR;
        void main() {
          vR = aRadius;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragment: `
        uniform vec3 uColor;
        uniform float uOpacity;
        uniform float uInner;
        uniform float uOuter;
        uniform float uAA;
        uniform float uMode;
        uniform float uFade0;
        uniform float uFade1;
        varying float vR;
        void main() {
          float a;
          if (uMode < 0.5) {
            float band = smoothstep(uInner - uAA, uInner + uAA, vR)
              * (1.0 - smoothstep(uOuter - uAA, uOuter + uAA, vR));
            a = uOpacity * band;
          } else {
            a = uOpacity * (1.0 - smoothstep(uFade0, uFade1, vR));
          }
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor, a);
        }`,
    };
    const mkMat = (u) => new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffffff) },
        uOpacity: { value: u.opacity },
        uInner: { value: 0.35 },
        uOuter: { value: 0.43 },
        uAA: { value: 0.012 },
        uMode: { value: u.mode },
        uFade0: { value: 0.26 },
        uFade1: { value: 0.38 },
      },
      vertexShader: shader.vertex,
      fragmentShader: shader.fragment,
      // ЧЕСТНАЯ ОККЛЮЗИЯ (отзыв юзера: «ховер виден поверх персонажа»):
      // depthTest false (m183/#221) рисовал маркер ПОВЕРХ актёров, стен и
      // рельефа. Теперь маркер честно прячется за персонажем/стеной;
      // polygonOffset прижимает фрагменты к камере, чтобы маркер,
      // лежащий ВПЛОТНУЮ на поверхности (фасад, пол), не цфайтил с ней.
      transparent: true, depthWrite: false, depthTest: true,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      side: THREE.DoubleSide,
    });
    this._hoverTerrainRingMat = mkMat({ opacity: 0.55, mode: 0 });
    this._hoverTerrainDiscMat = mkMat({ opacity: 0.2, mode: 1 });
    this._hoverTerrainRing = new THREE.Mesh(new THREE.BufferGeometry(), this._hoverTerrainRingMat);
    this._hoverTerrainDisc = new THREE.Mesh(new THREE.BufferGeometry(), this._hoverTerrainDiscMat);
    for (const m of [this._hoverTerrainRing, this._hoverTerrainDisc]) {
      m.renderOrder = 8; // выше оверлеев зоны (см. hoverDisc.renderOrder)
      m.raycast = () => {};
    }
    group.add(this._hoverTerrainRing, this._hoverTerrainDisc);
    group.visible = false;
    return group;
  }

  /**
   * Кэш целей ховер-рейкастов (#237, п.1): список и Sets собираются ОДИН раз
   * на версию статики, а не на каждый луч/кадр. includeDecor — пик-путь
   * (декор стен в списке; у него raycast отключён — поведение 1:1 со старым).
   */
  _hoverTargets(includeDecor = false) {
    // ver числами (без шаблонных строк в горячем пути), decор флагом.
    const v = (this._slabsVer || 0) * 4 + (this._objsVer || 0) * 2 + (this._decorVer || 0) + (includeDecor ? 0.5 : 0);
    if (this._hoverTargetsCache && this._hoverTargetsCache.ver === v) return this._hoverTargetsCache;
    const objs = this._objMeshes ? [...this._objMeshes.values()] : [];
    const list = [
      ...(this._slabs || []),
      ...objs,
      ...(includeDecor && this._wallDecor ? this._wallDecor.children : []),
    ];
    const cache = {
      ver: v, list,
      slabSet: new Set(this._slabs || []),
      objSet: new Set(objs),
      // Живые цели (объекты + декор): в BVH-дин (пересборка по позициям).
      dyn: includeDecor ? [...objs, ...(this._wallDecor ? this._wallDecor.children : [])] : objs,
    };
    this._hoverTargetsCache = cache;
    return cache;
  }

  /**
   * Позиционный хеш живых целей: телекинез/пуш двигают меши БЕЗ bump
   * версий — BVH-dyn перестраивается по факту сдвига. Столько мешей
   * суммируются в одно число (дрейф позиции → другое число).
   */
  _dynPosHash(dyn) {
    let h = 0;
    for (const m of dyn) h += m.position.x * 7 + m.position.y * 11 + m.position.z * 13;
    return h;
  }

  /**
   * BVH статичных slab'ов (#237, п.2):merged geometry рельефа/стен — сотни
   * квадов; 700+ лучей ребилда без BVH проходили их весь. Строится один раз
   * на версию _slabs; движение объектов/декора его не инвалидирует.
   */
  _hoverBvhGet() {
    const ver = this._slabsVer || 0;
    if (this._hoverBvhCache && this._hoverBvhCache.ver === ver) return this._hoverBvhCache.bvh;
    this._hoverBvhCache = { ver, bvh: buildRayBvh(this._slabs || []) };
    return this._hoverBvhCache.bvh;
  }

  /** BVH живых целей: пересборка при смене версии ИЛИ позиций мешей
   * (телекинез/пуш двигают без bump). 1–15 мешей — build микросекунды. */
  _hoverDynBvhGet(dyn) {
    const ver = (this._objsVer || 0) * 2 + (this._decorVer || 0);
    const ph = this._dynPosHash(dyn);
    if (this._hoverDynBvhCache && this._hoverDynBvhCache.ver === ver && this._hoverDynBvhCache.ph === ph) {
      return this._hoverDynBvhCache.bvh;
    }
    this._hoverDynBvhCache = { ver, ph, bvh: buildRayBvh(dyn) };
    return this._hoverDynBvhCache.bvh;
  }

  /**
   * Ближайшее попадание луча: ДВА BVH (статика slab'ов + живые цели) —
   * перф-аудит #237: Raycaster в перф-пути применяет matrixWorld к вершинам
   * треугольников на КАЖДЫЙ луч; BVH делает это один раз на build.
   * Возвращает hit { point, normal (world), object, distance } | null.
   */
  _hoverNearest(origin, dir, maxFar, includeDecor = false) {
    let best = null;
    const staticHit = this._hoverBvhGet().intersect(origin, dir, maxFar);
    if (staticHit) best = staticHit;
    const dyn = this._hoverTargets(includeDecor).dyn;
    if (dyn.length) {
      const dynHit = this._hoverDynBvhGet(dyn).intersect(origin, dir, maxFar);
      if (dynHit && (!best || dynHit.distance < best.distance)) best = dynHit;
    }
    return best;
  }

  /** Луч-проба по мешам рельефа/объектов: {point, normal} первого попадания или null. */
  _hoverSurfRay(origin, dir, maxFar) {
    const hit = this._hoverNearest(origin, dir, maxFar, false);
    if (!hit) return null;
    return { point: hit.point, normal: hit.normal };
  }

  /**
   * ЕДИНОЕ ОБТЕКАЮЩЕЕ КОЛЬЦО (#224: 2D-холст + луч «вперёд» + цвет по клетке).
   *
   * 2D-ХОЛСТ (индустриальное дочливание решения №3 — writeDecalGrid):
   * вместо ленты±веера — РАДИАЛЬНАЯ СЕТКА из колец [0.21, 0.35, 0.39, 0.43,
   * 0.57] × 72 направления; каждая вершина решается на поверхности под
   * своей направляющей. Ошибка одной вершины размазывается на крошечный
   * квад, а не на всю дугу; SDF-полоса (0.35..0.43) рисуется шейдером по
   * радиусному атрибуту — широкие кольца холста прозрачны вне полосы и
   * принимают локальные вмятины на себя. Кольцо 0.39 = СТАНЦИИ (источник
   * правды для тестов/отладки, _hoverRingInfo.stations).
   *
   * ЛУЧ «ВПЕРЁД» (скрины 2/5 #224): кольцо на полу перед стеной/ящиком не
   * имело щупальца, смотрящего на вертикаль впереди, — станции прижимались
   * к линии основания («спрямление»). Теперь горизонтальный центр первым
   * делом пускает наклонный луч вперёд: упёрся в крутую грань в пределах
   * радиуса — фолд станции на фасад вокруг линии основания (резкий поворот
   * за 2-3 станции, как на боковом ребре ящика).
   *
   * АНТИ-ШУМ/АНТИ-«УСЫ» (#224): диагональный луч ограничен 0.6 (локальные
   * рёбра); ветка «вниз» разрешает ТОЛЬКО спуск (прыжок станции на крышку
   * через луч вниз был источником белых клякс на скринах 1/3).
   */
  _updateHoverRing(hit) {
    const seg = 72;
    const rIn = 0.35, rOut = 0.43;
    const rMid = (rIn + rOut) / 2;
    const canvasRings = [0.21, 0.35, 0.39, 0.43, 0.57];
    const lift = 0.03, epsN = 0.08, epsUp = 0.12;
    const foldH = 0.12, foldCos = 0.91;
    const maxDist = 1.6 * rMid; // анти-«хвост капли»
    const diagFar = 0.9; // локальные рёбра (боковое огибание ~0.7); «усы» давит снап-проверка фолда (#224)
    const N = hit.normal.clone().normalize();
    const C = hit.point.clone();
    const key = `${C.x.toFixed(2)}|${C.y.toFixed(2)}|${C.z.toFixed(2)}`
      + `|${N.x.toFixed(2)}|${N.y.toFixed(2)}|${N.z.toFixed(2)}`;
    if (key === this._hoverRingKey) return;
    this._hoverRingKey = key;
    const up = new THREE.Vector3(0, 1, 0);
    // НЕПРЕРЫВНЫЙ БАЗИС (#222): t1 переносится с прошлого кадра — морф
    // вершина-в-вершину при смене ориентации грани.
    const t1 = this._hoverRingT1 ? this._hoverRingT1.clone() : new THREE.Vector3().crossVectors(up, N);
    t1.addScaledVector(N, -t1.dot(N));
    if (t1.lengthSq() < 1e-4) t1.crossVectors(up, N);
    if (t1.lengthSq() < 1e-4) t1.set(1, 0, 0);
    t1.normalize();
    this._hoverRingT1 = t1.clone();
    const t2 = new THREE.Vector3().crossVectors(N, t1).normalize();
    const horiz = N.y >= 0.55;
    const F = C.clone().addScaledVector(N, lift); // фокус конической пробы
    // Фолд: параметры линии ребра (пересечение плоскостей P1(N,C) и P2(n2,q2))
    // — считаются один раз на направление, применяются к ЛЮБОМУ радиусу.
    const foldParams = (n2, q2) => {
      const ax = new THREE.Vector3().crossVectors(N, n2);
      if (ax.lengthSq() < 1e-6 || Math.abs(N.dot(n2)) > 0.999) return null;
      ax.normalize();
      const v = new THREE.Vector3().crossVectors(ax, N).normalize();
      if (Math.abs(v.dot(n2)) < 1e-6) return null;
      const E = C.clone().addScaledVector(v, q2.point.clone().sub(C).dot(n2) / v.dot(n2));
      const th = Math.acos(Math.min(1, Math.max(-1, N.dot(n2))));
      return { E, ax, th, n2: n2.clone() };
    };
    const applyFold = (B, fp) => {
      const q = new THREE.Quaternion().setFromAxisAngle(fp.ax, fp.th);
      return B.clone().sub(fp.E).applyQuaternion(q).add(fp.E);
    };
    // Решатель направляющей: поверхность под точкой B (радиус rho от центра).
    // Возвращает {p, n, folded, fp} — fp (параметры фолда) переиспользуются
    // холстом этого направления без новых лучей.
    const solve = (B, rho, withForward) => {
      const rhat = B.clone().sub(C).normalize();
      // 1) ЛУЧ ВПЕРЁД (горизонтальный центр): крутая грань впереди → фолд на
      //    фасад вокруг линии основания (#224). Окно proj ≤ rho+0.20
      //    (п.4.1): покрывает центр на 0.39..0.59 от грани — когда внешние
      //    кольца холста (0.57) ещё пересекают линию основания, а станция
      //    ещё ДО неё. Точки до линии уводит под пол, но back-снап сажает
      //    их на низ фасада; если снап не попал и rotated под полом —
      //    обычный путь (проба/спуск). Холст обходится без луча «вперёд» —
      //    кромки проходят через наследование fp (экономия ~300 лучей/кадр).
      if (horiz && withForward) {
        const f = this._hoverSurfRay(
          B.clone().addScaledVector(up, 0.02),
          rhat.clone().addScaledVector(up, 0.45).normalize(), 0.5);
        if (f && Math.abs(f.normal.y) < 0.55) {
          const proj = f.point.clone().sub(C).dot(rhat);
          if (proj <= rho + 0.20) {
            const fp = foldParams(f.normal, f);
            if (fp) {
              const rotated = applyFold(B, fp).addScaledVector(fp.n2, lift);
              // Снап: позиция обязана лежать на фасаде; за его границей
              // (угол объекта) — проба вниз (спуск разрешён).
              const back = this._hoverSurfRay(rotated.clone().addScaledVector(fp.n2, 0.06), fp.n2.clone().negate(), 0.15);
              if (back) return { p: back.point.clone().addScaledVector(fp.n2, lift), n: fp.n2.clone(), folded: true, fp };
              if (rotated.y >= C.y - 0.02) return { p: rotated, n: fp.n2.clone(), folded: true, fp };
              // Точка ДО линии основания (окно предвосхищения): складка —
              // посадка на саму линию E (низ фасада). Back-луч под основанием
              // объекта не ловится (грань начинается от пола), rotated ушёл
              // под пол — прижимаем к стыку.
              return { p: fp.E.clone().addScaledVector(fp.n2, lift), n: fp.n2.clone(), folded: true, fp };
            }
          }
        }
      }
      // 2) проба поверхности под направляющей: горизонтальный центр —
      //    вертикально со старта на 0.5 выше (урок «пузыря»); крутой —
      //    вдоль −N, при промахе конически к фокусу (бочки).
      const origin = horiz ? B.clone().addScaledVector(up, 1.2) : B.clone().addScaledVector(N, epsN);
      const dir1 = horiz ? up.clone().negate() : N.clone().negate();
      let p = this._hoverSurfRay(origin, dir1, horiz ? 2.0 : 1.0);
      if (!p && !horiz) {
        p = this._hoverSurfRay(B.clone().addScaledVector(N, epsN), F.clone().sub(B).normalize(), 0.5);
      }
      const edgeHit = !!p && ((horiz && Math.abs(p.point.y - C.y) > foldH)
        || (!horiz && p.normal.dot(N) < foldCos));
      if (p && !edgeHit) {
        return { p: p.point.clone().addScaledVector(p.normal, lift), n: p.normal.clone(), folded: false, fp: null };
      }
      // 3) ребро/промах: диагональный луч → фолд на соседнюю поверхность.
      //    Запускается и при ЧИСТОМ промахе пробы (станция за боковым ребром
      //    ящика: проба летит мимо всего, диагональ находит боковую грань —
      //    #224, регресс «спрямления» на скринах 2/5).
      if (!p || edgeHit) {
        const diag = rhat.clone().negate().multiplyScalar(2).addScaledVector(N, -1).normalize();
        const adj = this._hoverSurfRay(B.clone().addScaledVector(N, epsN), diag, diagFar);
        const fp = adj ? foldParams(adj.normal, adj) : null;
        if (fp) {
          const rotated = applyFold(B, fp).addScaledVector(fp.n2, lift);
          const back = this._hoverSurfRay(rotated.clone().addScaledVector(fp.n2, 0.06), fp.n2.clone().negate(), 0.15);
          if (back) return { p: back.point.clone().addScaledVector(fp.n2, lift), n: fp.n2.clone(), folded: true, fp };
          return { p: rotated, n: fp.n2.clone(), folded: true, fp };
        }
        if (p) {
          const fp2 = foldParams(p.normal, p); // перепад без наклонной грани
          if (fp2) {
            return { p: applyFold(B, fp2).addScaledVector(fp2.n2, lift), n: fp2.n2.clone(), folded: true, fp: fp2 };
          }
        }
      }
      // 4) перелив вниз — ТОЛЬКО СПУСК (#224): прыжок станции на крышку
      //    через луч вниз давал белые кляксы на фасках (скрины 1/3).
      const dn = this._hoverSurfRay(B.clone().addScaledVector(up, epsUp), up.clone().negate(), 1.2);
      if (dn && dn.point.y <= Math.max(C.y, B.y) + 0.1) {
        return { p: dn.point.clone().addScaledVector(dn.normal, lift), n: dn.normal.clone(), folded: false, fp: null };
      }
      // 5) коллапс в касательную плоскость (открытые края, плоскость за картой).
      return { p: B.clone().addScaledVector(N, lift), n: N.clone(), folded: false, fp: null };
    };
    // Станции (кольцо 0.39): полный решатель + подъём в вогнутом углу +
    // кламп. Дельта сглаживания потом переносится на холст направления.
    const stations = [];
    const rawByDir = []; // исход решения станции (для переиспользования фолда холстом)
    const deltas = [];
    const clamps = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const B = C.clone()
        .addScaledVector(t1, Math.cos(a) * rMid)
        .addScaledVector(t2, Math.sin(a) * rMid);
      const raw = solve(B, rMid, true);
      let pos = raw.p, n = raw.n, fold = raw.folded;
      // 6) погружение (вогнутый угол: пол у стены) — подъём по стенке
      //    горизонтальным лучом от центра; станция закрепляется (фолд).
      const above = this._hoverSurfRay(pos.clone().addScaledVector(up, 4), up.clone().negate(), 6);
      if (above && above.point.y > pos.y + 0.15) {
        const dir = B.clone().sub(C);
        dir.y = 0;
        if (dir.lengthSq() > 1e-6) {
          dir.normalize();
          const climb = this._hoverSurfRay(
            C.clone().addScaledVector(up, 0.06).addScaledVector(N, lift), dir, rMid + 0.35);
          if (climb && Math.abs(climb.normal.y) < 0.55) {
            pos = climb.point.clone().addScaledVector(climb.normal, lift);
            n = climb.normal.clone();
            fold = true;
            // fp для холста: фолд вокруг линии основания найденной грани —
            // ринг-кольца этого направления загибаются без новых лучей.
            raw.fp = foldParams(climb.normal, climb);
          }
        }
      }
      // 7) кламп: станция не дальше maxDist от центра.
      let clampScale = 1;
      const dC = pos.distanceTo(C);
      if (dC > maxDist) {
        clampScale = maxDist / dC;
        pos = C.clone().addScaledVector(pos.clone().sub(C), clampScale);
      }
      stations.push({ p: pos, n, fold });
      deltas.push(pos.clone().sub(raw.p));
      clamps.push(clampScale);
      rawByDir.push(raw);
    }
    // 8) сглаживание: позиции — 1 лап (λ=0.35), фолды закреплены; нормали —
    //    3 лапа (стабильная ширина полосы).
    {
      const src = stations.map((st) => st.p.clone());
      for (let i = 0; i < seg; i++) {
        if (stations[i].fold) continue;
        const A = src[(i + seg - 1) % seg], Bs = src[(i + 1) % seg];
        const mid = A.clone().add(Bs).multiplyScalar(0.5);
        stations[i].p.lerpVectors(src[i], mid, 0.35);
      }
    }
    for (let lap = 0; lap < 3; lap++) {
      const src = stations.map((st) => st.n.clone());
      for (let i = 0; i < seg; i++) {
        const A = src[(i + seg - 1) % seg], Bs = src[(i + 1) % seg];
        stations[i].n.lerpVectors(src[i], A.clone().add(Bs).multiplyScalar(0.5), 0.35).normalize();
      }
    }
    // 2D-ХОЛСТ: вершина(ρ,θ) = решатель на радиусе ρ этого направления,
    // + дельта сглаживания станции (морф вершина-в-вершину по кольцу),
    // × кламп направления. Фолд-направления переиспользуют параметры фолда
    // станции (0 лучей) для станций ЗА линией ребра (ρ ≥ edgeDist).
    const cols = []; // cols[k][i] = {p, n} кольца canvasRings[k], направления i
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const dir = t1.clone().multiplyScalar(Math.cos(a)).addScaledVector(t2, Math.sin(a));
      const raw = rawByDir[i];
      // наследование fp: своя станция не сложилась, но соседняя сложилась
      // вокруг той же линии ребра (фасад длинный вдоль тангенса) → ринг-кольца
      // за ребром загибаются без лучей (#224, анти-клякса у кромок).
      let colFp = raw.fp;
      if (!colFp) {
        for (const nb of [rawByDir[(i + 1) % seg], rawByDir[(i - 1 + seg) % seg]]) {
          if (nb.fp && nb.fp.E.clone().sub(C).dot(dir) > 0.02) { colFp = nb.fp; break; }
        }
      }
      const col = canvasRings.map((rho) => {
        const B = C.clone().addScaledVector(dir, rho);
        if (colFp) {
          const edgeDist = colFp.E.clone().sub(C).dot(dir);
          if (rho >= edgeDist - 0.02) {
            // фолд без новых лучей: поворот направляющей вокруг линии ребра.
            // Back-снап (#224 п.4.1): фолд строится по касательной плоскости
            // грани — на изогнутых телах (бочка) он висит НАД поверхностью;
            // проба вдоль −n2 сажает вершину на реальную поверхность («юбка»).
            const rotated = applyFold(B, colFp);
            const back = this._hoverSurfRay(rotated.clone().addScaledVector(colFp.n2, 0.06), colFp.n2.clone().negate(), 0.15);
            // Near-base: back-луч под основанием тела не ловится, rotated под
            // полом. Кандидат: СВОЙ fp (та же направляющая) — складка на
            // линию E (низ фасада); НАСЛЕДОВАННЫЙ (чужая направляющая, у
            // изогнутых тел его E в стороне) — прижим к СВОЕЙ линии
            // основания. Кандидат валидируется лучом вдоль −n2: попали в
            // поверхность — вершина на ней; промах (позиция над открытым
            // полом / в стороне от тела) — ЧИСТО ПЛОСКАЯ вершина с нормалью
            // пола (анти-артефакт «стенной нормали над полом», #224 п.4.1).
            // Дельта станции — поправка КЛЕТКИ (climb у вогнутых углов,
            // сглаживание): на сложенные вершины переносится ТОЛЬКО там, где
            // позиция не валидирована лучом, и только вертикальная компонента
            // (горизонтальная часть delta = уход с поверхности → «парус»
            // у изогнутых тел, #224 п.4.1).
            let pos, nrm2, validated;
            if (back && back.point.y >= C.y - 0.02) {
              pos = back.point; nrm2 = colFp.n2; validated = true;
            } else if (rotated.y >= C.y - 0.02) {
              pos = rotated; nrm2 = colFp.n2; validated = false;
            } else {
              const cand = (colFp === raw.fp) ? colFp.E
                : C.clone().addScaledVector(dir, Math.max(0.05, edgeDist - 0.03));
              const chk = this._hoverSurfRay(cand.clone().addScaledVector(colFp.n2, 0.06), colFp.n2.clone().negate(), 0.15);
              if (chk && chk.point.y >= C.y - 0.02) { pos = chk.point; nrm2 = colFp.n2; validated = true; }
              else { pos = cand; nrm2 = N; validated = false; }
            }
            const pos2 = pos.clone().addScaledVector(nrm2, lift);
            if (!validated) pos2.addScaledVector(N, deltas[i].dot(N));
            let pos3 = pos2;
            if (clamps[i] !== 1) pos3 = C.clone().addScaledVector(pos2.clone().sub(C), clamps[i]);
            return { p: pos3, n: nrm2.clone() };
          }
        }
        // тот же решатель, но без луча «вперёд»: кромки холста загибаются
        // через общую ветку «ребро» — полоса 0.35..0.43 корректно ложится
        // на фасады у линии основания (#224).
        const r = solve(B, rho, false);
        let pos = r.p.add(deltas[i]);
        if (clamps[i] !== 1) pos = C.clone().addScaledVector(pos.clone().sub(C), clamps[i]);
        return { p: pos, n: r.n };
      });
      cols.push(col);
    }
    // Замыкание шва: колонка seg = копия колонки 0 (все кольца).
    cols.push(cols[0].map((v) => ({ p: v.p.clone(), n: v.n.clone() })));
    stations.push({ p: stations[0].p.clone(), n: stations[0].n.clone(), fold: stations[0].fold });
    // Геометрия-холст: 5 колец × 73 колонки; квад между СОСЕДНИМИ кольцами
    // (широкий холст — шейдер сам гасит всё вне полосы 0.35..0.43).
    const M = seg + 1;
    const K = canvasRings.length;
    const pos = [], nrm = [], rad = [], idx = [];
    for (let k = 0; k < K; k++) {
      for (let i = 0; i < M; i++) {
        const v = cols[i][k];
        pos.push(v.p.x, v.p.y, v.p.z);
        nrm.push(v.n.x, v.n.y, v.n.z);
        rad.push(canvasRings[k]);
      }
    }
    for (let k = 0; k + 1 < K; k++) {
      for (let i = 0; i + 1 < M; i++) {
        const a = k * M + i, b = a + 1, c = (k + 1) * M + i, d = c + 1;
        idx.push(a, c, d, a, d, b);
      }
    }
    this._setHoverGeometry(this._hoverTerrainRing, pos, nrm, idx, rad);
    // Диск-заливка: веер центр → станции (кольцо 0.39); клин срезается на
    // крутых фолдах (dot < 0.4); радиусный атрибут ведёт затухание кромки.
    const dpos = [C.x + N.x * lift, C.y + N.y * lift, C.z + N.z * lift];
    const dnrm = [N.x, N.y, N.z];
    const drad = [0];
    const didx = [];
    const dst = [];
    for (let i = 0; i < M; i++) {
      const st = stations[i];
      dst.push({ n: st.n, d: st.p.distanceTo(C) });
      dpos.push(st.p.x, st.p.y, st.p.z);
      dnrm.push(st.n.x, st.n.y, st.n.z);
      drad.push(rMid);
    }
    for (let i = 1; i < M; i++) {
      const A = dst[i - 1], Bs = dst[i];
      if (A.n.dot(N) < 0.4 || Bs.n.dot(N) < 0.4) continue;
      if (A.d > maxDist || Bs.d > maxDist) continue;
      didx.push(0, i, i + 1);
    }
    this._setHoverGeometry(this._hoverTerrainDisc, dpos, dnrm, didx, drad);
    // Перепад грани под вертикальным центром — для живого отчёта (#215).
    let yMin = null, yMax = null;
    if (this.world && Math.abs(N.y) < 0.55) {
      const smp = this._makeGroundSampler(null, { full: true });
      const bw = this.world?.w || 1, bh = this.world?.h || 1;
      const toF = (wx, wz) => [wx / TILE + (bw - 1) / 2, wz / TILE + (bh - 1) / 2];
      const hl = Math.hypot(N.x, N.z);
      if (hl > 1e-4) {
        const [lx, lz] = toF(C.x + (N.x / hl) * 0.15, C.z + (N.z / hl) * 0.15);
        const [hx, hz] = toF(C.x - (N.x / hl) * 0.15, C.z - (N.z / hl) * 0.15);
        yMin = smp(lx, lz);
        yMax = smp(hx, hz);
        if (yMin > yMax) [yMin, yMax] = [yMax, yMin];
      }
    }
    this._hoverRingInfo = {
      center: [C.x, C.y, C.z], n: N, t1, t2, yMin, yMax,
      // Станции (позиция на поверхности + нормаль + фолд) — источник правды
      // для тестов и живой отладки: холст прозрачен вне SDF-полосы.
      stations: stations.map((st) => ({ p: [st.p.x, st.p.y, st.p.z], n: [st.n.x, st.n.y, st.n.z], fold: st.fold })),
    };
  }

  _hoverSurfaceAt(fx, fy) {
    return this._makeGroundSampler()(fx, fy);
  }

  _setHoverGeometry(mesh, pos, nrm, idx, radius) {
    // NaN в позиции ломает boundingSphere и WebGL-поток: без guard'а такое
    // «иногда падает» (мышь ушла за сетку). Неконечные вершины отбрасываем.
    if (!pos.length || pos.some((v) => !Number.isFinite(v)) || nrm.some((v) => !Number.isFinite(v))) return;
    mesh.geometry?.dispose?.();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    if (radius && radius.length === pos.length / 3) {
      // Радиусный атрибут: форму полосы рисует фрагментный шейдер (SDF),
      // геометрия — только «холст» (решение №3, #223).
      geo.setAttribute('aRadius', new THREE.Float32BufferAttribute(radius, 1));
    }
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    mesh.geometry = geo;
    mesh.frustumCulled = false; // маркер виден целиком всегда (директива юзера)
  }


  /**
   * ЕДИНЫЙ ЛУЧ УКАЗАТЕЛЯ (переписано с нуля, #220): ближайшая поверхность
   * под курсором среди плит, объектов (рекурсивно — кусты-группы тоже
   * цели) и декора стен; промах → плоскость земли (плато за краем карты,
   * небо). Любая ориентация грани годна: горизонтальная → драп-кружок,
   * вертикальная → кружок в плоскости грани. Стены/декор НЕ прозрачны
   * (#218/#219), актёров в целях нет (кольцо на них скрывается).
   */
  /**
   * Пик-луч от камеры (#237, п.3): С DIRTY-КЭШОМ. Пик гонялся каждый кадр
   * даже в покое (указатель и камера неподвижны); теперь считается только
   * после инвализации — движение указателя (_setRay), камеры (syncCamera:
   * pos/quaternion/fov), смены статики/объектов/декора или мира. В покое
   * кадр стоит ноль. Кэш-объект read-only по контракту (мутаций нет).
   */
  _hoverRayHit() {
    if (!this._pickDirty && this._pickCache) return this._pickCache;
    const targets = this._hoverTargets(true);
    this.raycaster.setFromCamera(this._ndc, this.camera);
    let result = null;
    const hit = this._hoverNearest(this.raycaster.ray.origin, this.raycaster.ray.direction, this.raycaster.far, true);
    if (hit) {
      // Класс цели: плита рельефа или ОБЪЕКТ (луч бьёт и в детей групп).
      // Нужно драпу: с земли крышка объекта — не поверхность (грань вертикальна).
      let root = hit.object, kind = null;
      while (root) {
        if (targets.slabSet.has(root)) { kind = 'slab'; break; }
        if (targets.objSet.has(root)) { kind = 'obj'; break; }
        root = root.parent;
      }
      result = { point: hit.point, normal: hit.normal, mesh: root, kind };
    } else {
      const p = this.raycaster.ray.intersectPlane(this._ground, this._hit);
      result = p ? { point: p.clone(), normal: new THREE.Vector3(0, 1, 0), plane: true } : null;
    }
    this._pickCache = result;
    this._pickDirty = false;
    return result;
  }




  _clearMoveHighlight() {
    if (!this._moveHl) return;
    for (const mesh of this._moveHl.children) mesh.geometry?.dispose?.();
    this._moveHl.clear();
    this._clearWalkZoneFill();
    this._moveHlKey = '';
  }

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

  /** Живой проп, накрывающий клетку ≥25% (этап A): {oid, roof} | null. */
  _propCoverAt(x, y) {
    const bodies = this._propBodies;
    if (!bodies) return null;
    let best = null;
    for (const e of bodies.restingEntries()) {
      const p = e.body.position;
      const fx = p.x / CELL_M + (this.world.w - 1) / 2;
      const fy = p.z / CELL_M + (this.world.h - 1) / 2;
      const dx = Math.min(fx + e.half, x + 1) - Math.max(fx - e.half, x);
      if (dx <= 0) continue;
      const dy = Math.min(fy + e.half, y + 1) - Math.max(fy - e.half, y);
      if (dy <= 0) continue;
      if (dx * dy < 0.25) continue;
      const roof = p.y + e.half;
      if (!best || roof > best.roof) best = { oid: e.oid, roof };
    }
    return best;
  }

  /** Кадро-трекинг квадов целей, стоящих на живых пропах (полная отвязка:
   * поза тела — истина, зона не пересобирается при осадке/толчке).
   * Квад поворачивается ЗА ТЕЛОМ (yaw кватерниона физики; решение юзера
   * 2026-11-29: квад не должен отличаться углом от пропа, над которым
   * висит). Поворот в плоскости вокруг ЦЕНТРА ТЕЛА; кувырки тела (pitch/
   * roll) yaw не трогают — площадка остаётся горизонтальной. */
  _syncPropQuads() {
    if (!this._propQuads || !this._propQuads.size) return;
    for (const [oid, q] of this._propQuads) {
      const e = this._propBodies?.entryOf(oid);
      if (!e || !e.body) continue;
      const b = e.body;
      const c = this.cellPos(q.x, q.y, 0);
      const dxF = (b.position.x - c.x) / CELL_M;
      const dyF = (b.position.z - c.z) / CELL_M;
      // Крыша из физики (центр тела + полувысота) — и для квада цели, и для
      // квада накрытой клетки (flatRoof — та же формула).
      const roof = b.position.y + e.half;
      // Yaw тела (three-кватернион): atan2(2(wy+xz), 1−2(y²+z²)).
      const bq = b.quaternion || null;
      const yaw = bq
        ? Math.atan2(2 * (bq.w * bq.y + bq.x * bq.z), Math.max(1e-6, 1 - 2 * (bq.y * bq.y + bq.z * bq.z)))
        : 0;
      const cos = Math.cos(yaw), sin = Math.sin(yaw);
      // Точка поля (fx, fy) → смещение от центра тела (метры), поворот в
      // плоскости (three rotation.y: (x,z) → (cos·x + sin·z, −sin·x + cos·z)),
      // обратно в мировые или поля-координаты.
      const offX = (this.world?.w ?? 1) / 2 - 0.5, offY = (this.world?.h ?? 1) / 2 - 0.5;
      const worldOf = (fx, fy, z) => {
        const w = this.cellPos(fx, fy, z);
        const mx = w.x - b.position.x, mz = w.z - b.position.z;
        return {
          x: b.position.x + cos * mx + sin * mz,
          y: w.y,
          z: b.position.z - sin * mx + cos * mz,
        };
      };
      const fieldOf = (fx, fy) => {
        const w = worldOf(fx, fy, 0);
        return [w.x / CELL_M + offX, w.z / CELL_M + offY];
      };
      const pos = q.fill?.geometry?.attributes?.position;
      if (pos) {
        for (let i = 0; i < q.fieldVerts.length; i++) {
          const p = q.fieldVerts[i];
          const v = worldOf(p[0] + dxF, p[1] + dyF, roof + q.fillLift);
          pos.setXYZ(i, v.x, v.y, v.z);
        }
        pos.needsUpdate = true;
        q.fill.geometry.computeBoundingSphere();
      }
      if (q.ribbon) {
        const loop = q.baseLoop.map((p) => fieldOf(p[0] + dxF, p[1] + dyF));
        const geo = this._ribbonGeometry([loop], 0.05, roof + q.fillLift + 0.02);
        if (geo) { q.ribbon.geometry.dispose?.(); q.ribbon.geometry = geo; }
      }
    }
  }

  _clearJumpHighlights() {
    if (!this._moveJumpHl) return;
    for (const mesh of this._moveJumpHl.children) {
      mesh.geometry?.dispose?.();
      if (mesh === this._terrainRibbonMesh) mesh.material?.dispose?.(); // отдельный материал ленты
    }
    this._moveJumpHl.clear();
    if (this._propQuads) this._propQuads.clear();
    this._terrainRibbonMesh = null;
    this._terrainFillMat?.dispose?.(); // отдельный материал заливки (кэш)
    this._terrainFillMat = null;
    this._terrainFillMatJump = null;
  }

  /** Контур зоны: из снапшота или buildZoneOutline (Core-диски+дырки, без +0.5). */
  _resolveZoneLoops(zone) {
    if (!zone) return [];
    if (zone.loops?.length) return zone.loops;
    if (zone.ruleCore && zone.disks?.length) {
      return buildZoneOutline(zone.disks, zone.holes || [], zone.holeR ?? 0.62);
    }
    return [];
  }

  _syncMoveHighlight(zone, hoverKeys, jumpKeys, climbKeys, opts = {}) {
    if (opts.externalZone && zone && zone.type === 'cells' && !zone.ruleCore) {
      return;
    }
    // Галка админки «Подсветка зоны хода» (отзыв юзера: включать/выключать
    // подсветку): off — подсветка снята и не строится; ключ кэша сброшен,
    // чтобы включение перестроило зону сразу.
    if (this.zoneHighlight === false) {
      if (this._moveHlKey !== '' || this._moveHl.children.length || this._moveJumpHl.children.length) {
        this._clearMoveHighlight();
        this._moveJumpHl.clear();
        this._moveHlKey = '';
      }
      return;
    }
    const loops = this._resolveZoneLoops(zone);
    const zonePart = !zone ? '' : (loops.length
      ? `p:${loops.length}:${loops[0].length}:${(loops[0][0] || []).join(',')}`
      : zone.type === 'circle'
        ? `c:${zone.cx.toFixed(3)},${zone.cy.toFixed(3)},${zone.r.toFixed(3)}`
        : `k:${[...(zone.res?.dist?.keys() || [])].sort().join(';')}`);
    const jumpPart = (jumpKeys || []).slice().sort().join('|');
    const climbPart = (climbKeys || []).slice().sort().join('|');
    const walkPart = (zone?.walkKeys || []).slice().sort().join('|');
    // Цены поверхностей (вариант A): входят в ключ кеша (слайдер АП меняет градиент).
    const pc = zone?.platformCosts;
    const pcPart = pc && pc.size
      ? [...pc.entries()].map(([k, v]) => `${k}:${v.ap.toFixed(2)}:${v.mode?.[0] || 'w'}`).sort().join(';')
      : '';
    // Версия грида рельефа в ключе: если грид (core/локальный) появился или
    // сменился ПОСЛЕ первой отрисовки зоны — зона перестроится, а не останется
    // плоской (снапшот 📋: syncKey не менялся, плоская лента жила вечно).
    const gridStamp = getSmoothGrid(this.world)
      ? (this.world?._coreHeightGrid?.ver ?? 'L')
      : 'n';
    const key = `${zonePart}#j:${jumpPart}#c:${climbPart}#pc:${pcPart}#t:${zone?.terrain ? 1 : 0}#w:${walkPart}#gv:${gridStamp}`;
    this._moveHlSet = new Set(hoverKeys || []); // «курсор внутри зоны хода»
    this._moveJumpKeys = jumpKeys || [];
    this._moveClimbKeys = climbKeys || [];
    this._movePlatformCosts = pc || null;
    // Рельефная карта: квад-зона по всем reachable-поверхностям (включая пол).
    this._terrainZone = !!zone?.terrain;
    this._zoneWalkKeys = zone?.walkKeys || null;
    this._lastZone = zone || null; // диагностика 📋: параметры зоны снапшота
    if (key === this._moveHlKey) return;
    try {
      this._rebuildMoveHighlight(zone, key, jumpKeys, climbKeys);
    } catch (err) {
      // Перестройка зоны не должна ломать кадровый цикл: без зоны игра жива.
      console.error('moveHighlight rebuild failed:', err);
      this._clearMoveHighlight();
      this._moveHlKey = null;
    }
  }

  // Уровни цены (вариант A): 0 = ≤1 АП (ярко), 1 = ≤2 АП, 2 = дальше — приглушение.
  _platformTier(ap) { return ap <= 1.01 ? 0 : (ap <= 2.01 ? 1 : 2); }
  _moveHighlightMaterials(jumpStyle, tier = 0) {
    const line = jumpStyle ? 0x9aa3ad : 0xffffff;
    const fill = jumpStyle ? 0x889098 : 0xffffff;
    const lineOp = jumpStyle ? 0.72 : 0.9;
    const fillOp = jumpStyle ? 0.11 : 0.17;
    if (!this._moveHlMats || this._moveHlStyleJump !== jumpStyle) {
      this._moveHlMats?.forEach((m) => m?.dispose?.());
      this._moveWalkFillMats?.forEach((m) => m?.dispose?.());
      this._moveHlMats = [0, 1, 2].map((t) => {
        const d = [1, 0.55, 0.32][t];
        return new THREE.MeshBasicMaterial({ color: line, transparent: true, opacity: lineOp * d, depthWrite: false });
      });
      this._moveWalkFillMats = [0, 1, 2].map((t) => {
        const d = [1, 0.55, 0.32][t];
        // ВОЗВРАТ к эталону (отзыв юзера: «вернём белую подсветку… она
        // весьма капризна»): unlit MeshBasicMaterial — стабильный белый
        // независимо от света/теней (эксперимент #196 с Lambert отозван:
        // после ребаланса света #202 заливка темнела пятнами под тенями
        // и теряла «белую» идентичность). Честная окклюзия сохранена.
        return new THREE.MeshBasicMaterial({ color: fill, transparent: true, opacity: fillOp * d, depthWrite: false, depthTest: true, side: THREE.DoubleSide });
      });
      this._moveHlMat = this._moveHlMats[0];
      this._moveWalkFillMat = this._moveWalkFillMats[0];
      this._moveHlStyleJump = jumpStyle;
    }
    return { line: this._moveHlMats[Math.min(2, Math.max(0, tier))], fill: this._moveWalkFillMats[Math.min(2, Math.max(0, tier))] };
  }

  _rebuildMoveHighlight(zone, key, jumpKeys, climbKeys) {
    this._clearMoveHighlight();
    this._moveHlKey = key;
    this._moveHighlightJump = zone?.type === 'jump';
    if (!zone) {
      this._rebuildPlatformHighlights(jumpKeys, climbKeys);
      return;
    }
    this._moveHighlightMaterials(this._moveHighlightJump);
    const loops = this._resolveZoneLoops(zone);
    let geo = null;
    if (loops.length) {
      this._moveHlLoops = loops;
      geo = this._ribbonGeometry(loops);
      this._rebuildWalkZoneFill(loops);
    } else if (zone.type === 'circle') {
      // Большая белая окружность (открытая площадка / конверт прыжка):
      // тонкое кольцо 7 см, радиус = бюджет/импульс + 0.5 (до внешних граней).
      const shape = new THREE.Shape();
      shape.absarc(0, 0, zone.r + 0.035, 0, Math.PI * 2, false);
      const hole = new THREE.Path();
      hole.absarc(0, 0, zone.r - 0.035, 0, Math.PI * 2, true);
      shape.holes.push(hole);
      geo = new THREE.ShapeGeometry(shape, 64);
      geo.rotateX(-Math.PI / 2);
      // Прыжок: кольцо на высоте поверхности, с которой прыгаем (с крыши
      // ящика кольцо не тонет в полу); центр — точная позиция актёра.
      const lift = zone.jumpRing
        ? Math.max(walkRibbonHeight(this.world.get(Math.round(zone.cx), Math.round(zone.cy))), zone.originZ || 0) + 0.12
        : walkRibbonHeight(this.world.get(Math.round(zone.cx), Math.round(zone.cy))) + 0.12;
      const p = this.cellPos(zone.cx, zone.cy, lift);
      geo.translate(p.x, p.y, p.z);
      if (!zone.jumpRing) this._rebuildWalkZoneFillDisc(zone.cx, zone.cy, zone.r);
    }
    if (geo) {
      const mesh = new THREE.Mesh(geo, this._moveHlMat);
      mesh.renderOrder = 6;
      mesh.raycast = () => {};
      this._moveHl.add(mesh);
    }
    // Площадки прыжка — всегда (не зависят от успеха ленты ходьбы).
    this._rebuildPlatformHighlights(jumpKeys, climbKeys, zone?.walkKeys);

    let renderPath = 'none';
    let loopsFrom = 'none';
    if (loops.length) {
      renderPath = 'loops';
      loopsFrom = zone.loops?.length ? 'snapshot' : (zone.ruleCore ? 'buildZoneOutline' : 'unknown');
    } else if (zone.type === 'circle') renderPath = 'circle';
    else renderPath = 'core-empty-loops';

    zoneDebugPush('zone:render', {
      renderPath,
      loopsFrom,
      loopCount: loops.length,
      outerVerts: loops[0]?.length ?? 0,
      zoneType: zone.type,
      ruleCore: !!zone.ruleCore,
      circleCenter: zone.type === 'circle' ? `${zone.cx?.toFixed(3)},${zone.cy?.toFixed(3)}` : null,
      circleR: zone.type === 'circle' ? zone.r : null,
      syncKey: key?.slice?.(0, 96),
    });
    if (this._debug) this._refreshBuildBadge([]);
  }

  /**
   * Диагностика зоны хода → снапшот для баг-репорта (кнопка «📋» в топ-баре,
   * консоль: __divosZoneDebug.copyZoneSnapshot()). ТОЛЬКО данные, без DOM —
   * буфер обмена и тост в zoneDebug.copyZoneSnapshot. Собирает: параметры
   * зоны + walkKeys, syncKey, источник сетки рельефа (core/local) и её углы,
   * сырые петли контура (до сглаживания), итоговую ленту в координатах поля
   * + её провалы под отрисованную поверхность, статистику заливки (вершины
   * под поверхностью = «зона ушла под холм»), клетки bbox зоны (тип/elev)
   * и объекты сцены возле зоны (холм — проп или рельеф?).
   */
  _collectZoneDiagnostics() {
    const w = this.world;
    if (!w?.tiles) return null;
    const zone = this._lastZone || null;
    const walkKeys = this._zoneWalkKeys || zone?.walkKeys || [];
    const g = getSmoothGrid(w);
    const core = w._coreHeightGrid || null;
    const off = (w.w - 1) / 2;
    const r3 = (v) => Math.round(v * 1000) / 1000;
    const fieldX = (mx) => mx / CELL_M + off;
    const surfAt = (mx, mz) => (g ? renderedSurfaceY(g, fieldX(mx), fieldX(mz)) : null);

    // bbox зоны (для клеток/объектов рядом).
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const k of walkKeys) {
      const parts = String(k).split(',');
      const cx = Number(parts[0]), cy = Number(parts[1]);
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
      x0 = Math.min(x0, cx); y0 = Math.min(y0, cy);
      x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
    }
    const pad = 2;
    const inBbox = (x, y) => Number.isFinite(x0) && x >= x0 - pad && x <= x1 + pad && y >= y0 - pad && y <= y1 + pad;

    // Сырые петли контура (ДО сглаживания) — те же входы, что у рендера.
    let loopsRaw = null;
    try {
      loopsRaw = this._terrainWalkLoops(walkKeys).slice(0, 3).map((l) =>
        l.slice(0, 512).map(([px, py]) => [r3(px), r3(py)]));
    } catch { loopsRaw = null; }

    // Лента: координаты поля + провалы под отрисованную поверхность.
    const ribbonPts = [];
    let ribbonUnder = 0;
    let ribbonWorst = 0;
    const rb = this._terrainRibbonMesh;
    if (rb?.geometry?.attributes?.position) {
      const pos = rb.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const mx = pos.getX(i), my = pos.getY(i), mz = pos.getZ(i);
        const s = surfAt(mx, mz);
        if (s != null && s - my > 0.02) {
          ribbonUnder++;
          ribbonWorst = Math.max(ribbonWorst, s - my);
        }
        if (i % 2 === 0) ribbonPts.push([r3(fieldX(mx)), r3(fieldX(mz)), r3(my), s != null ? r3(s) : null]);
      }
    }

    // Заливка (все меши группы зоны, кроме ленты): провалы под поверхность —
    // «зона ушла под холм» видна здесь как under > 0.
    const fill = { meshes: 0, verts: 0, yMin: null, yMax: null, under: 0, worstUnder: 0, underSamples: [] };
    for (const ch of this._moveJumpHl.children) {
      if (ch === rb || !ch.isMesh || !ch.geometry?.attributes?.position) continue;
      const pos = ch.geometry.attributes.position;
      fill.meshes++;
      for (let i = 0; i < pos.count; i++) {
        const mx = pos.getX(i), my = pos.getY(i), mz = pos.getZ(i);
        fill.verts++;
        if (fill.yMin == null || my < fill.yMin) fill.yMin = r3(my);
        if (fill.yMax == null || my > fill.yMax) fill.yMax = r3(my);
        const s = surfAt(mx, mz);
        if (s != null && s - my > 0.02) {
          fill.under++;
          fill.worstUnder = Math.max(fill.worstUnder, r3(s - my));
          if (fill.underSamples.length < 40) fill.underSamples.push([r3(fieldX(mx)), r3(fieldX(mz)), r3(my), r3(s)]);
        }
      }
    }

    // Клетки bbox зоны: тип плитки + elevM (холм в ДАННЫХ рельефа?).
    const cells = [];
    if (Number.isFinite(x0)) {
      for (let y = Math.max(0, y0 - pad); y <= Math.min(w.h - 1, y1 + pad); y++) {
        for (let x = Math.max(0, x0 - pad); x <= Math.min(w.w - 1, x1 + pad); x++) {
          const t = w.get(x, y);
          if (!t) continue;
          const e = t.elevM || 0;
          const inside = x >= x0 && x <= x1 && y >= y0 && y <= y1;
          if (e > 0 || inside) cells.push(`${x},${y}:${t.tile?.id ?? '?'}${e ? `:${r3(e)}` : ''}`);
        }
      }
    }

    // Объекты сцены возле зоны (холм-проп? ящики? малые стены?).
    const objects = [];
    for (const mesh of this._objMeshes.values()) {
      const ux = mesh.userData?.cellX;
      const uy = mesh.userData?.cellY;
      if (ux == null || !inBbox(ux, uy)) continue;
      mesh.geometry?.computeBoundingSphere?.();
      objects.push({
        obj: mesh.userData?.obj ?? null,
        x: ux, y: uy,
        oid: mesh.userData?.oid ?? null,
        r: r3(mesh.geometry?.boundingSphere?.radius || 0),
      });
    }

    const pc = this._movePlatformCosts;
    return {
      ts: Date.now(),
      build: Ragdoll.build || null,
      coreBuild: (typeof window !== 'undefined' && window.__divos?.coreBuild) || null,
      world: { w: w.w, h: w.h },
      zone: zone ? {
        type: zone.type ?? null,
        terrain: !!zone.terrain,
        ruleCore: !!zone.ruleCore,
        cx: zone.cx ?? null, cy: zone.cy ?? null, r: zone.r ?? null,
        loopsSnapshot: zone.loops?.length ?? null,
        walkCount: walkKeys.length,
        walkKeys: walkKeys.slice().sort(),
        jumpCount: (this._moveJumpKeys || []).length,
        climbCount: (this._moveClimbKeys || []).length,
        platformCosts: pc && pc.size
          ? [...pc.entries()].map(([k, v]) => `${k}:${v.ap?.toFixed?.(2) ?? v.ap}:${v.mode?.[0] || 'w'}`)
          : [],
      } : null,
      syncKey: this._moveHlKey || null,
      grid: {
        src: core?.data?.length ? 'core' : (g ? 'local' : 'none'),
        coreVer: core?.ver ?? null,
        gw: g?.w ?? 0, gh: g?.h ?? 0,
        corners: g ? Array.from(g.g, (v) => r3(v)) : null,
      },
      outline: { loopsRaw, ribbonPts, ribbonUnder, ribbonWorstUnder: r3(ribbonWorst) },
      fill,
      cells,
      objects,
      terrainZone: !!this._terrainZone,
    };
  }

  _clearWalkZoneFill() {
    const old = this._moveWalkFill;
    if (old) {
      old.geometry?.dispose?.();
      this._moveHl.remove(old);
      this._moveWalkFill = null;
    }
  }

  _ringArea(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      a += x1 * y2 - x2 * y1;
    }
    return Math.abs(a) * 0.5;
  }

  /** Лёгкая заливка внутри внешнего контура зоны хода (как у прыжковых площадок). */
  _rebuildWalkZoneFill(loops) {
    this._clearWalkZoneFill();
    if (!loops?.length || !this._moveWalkFillMat) return;
    // UI-001: ВСЕ петли контура — внешние области со своими дырками (кольца
    // врагов, вырезы препятствий внутри зоны), а не только самая большая.
    const tris = triangulateFill(loops);
    if (!tris.length) return;
    const lift = FLOOR_TOP_M + 0.11;
    const pos = [];
    for (const tri of tris) {
      for (const p of tri) {
        const c = this.cellPos(p[0], p[1], lift);
        pos.push(c.x, c.y, c.z);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals(); // заливка освещаемая (Lambert, m195)
    const mesh = new THREE.Mesh(geo, this._moveWalkFillMat);
    mesh.renderOrder = 5;
    mesh.raycast = () => {};
    this._moveWalkFill = mesh;
    this._moveHl.add(mesh);
  }

  _rebuildWalkZoneFillDisc(cx, cy, r) {
    this._clearWalkZoneFill();
    if (!this._moveWalkFillMat || !Number.isFinite(r) || r <= 0) return;
    const acx = Math.round(cx);
    const acy = Math.round(cy);
    const hc = this.world.get(acx, acy);
    const lift = walkRibbonHeight(hc) + 0.11;
    const center = this.cellPos(acx, acy, lift);
    const geo = new THREE.CircleGeometry(r, 48);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, this._moveWalkFillMat);
    mesh.position.copy(center);
    mesh.renderOrder = 5;
    mesh.raycast = () => {};
    this._moveWalkFill = mesh;
    this._moveHl.add(mesh);
  }

  /**
   * Заливка + белая лента по контуру в координатах поля (как зона ходьбы).
   * @param {number[][]} loop — замкнутая полилиния board XY
   * @param {number} liftY — высота в метрах
   * @param {THREE.Group} parent
   */
  _addBoardZoneHighlight(loop, liftY, parent, tier = 0) {
    if (!loop?.length || loop.length < 3) return;
    const tierMats = this._moveHighlightMaterials(!!this._moveHighlightJump, tier);
    const contour = loop.map((p) => new THREE.Vector2(p[0], p[1]));
    let signed = 0;
    for (let i = 0; i < contour.length; i++) {
      const a = contour[i];
      const b = contour[(i + 1) % contour.length];
      signed += a.x * b.y - b.x * a.y;
    }
    if (signed < 0) contour.reverse();
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    let fill = null;
    const fieldVerts = [];
    if (tris.length) {
      const fpos = [];
      for (let ti = 0; ti < tris.length; ti++) {
        for (const idx of tris[ti]) {
          const p = contour[idx];
          fieldVerts.push([p.x, p.y]);
          const c = this.cellPos(p.x, p.y, liftY);
          fpos.push(c.x, c.y, c.z);
        }
      }
      const fillGeo = new THREE.BufferGeometry();
      fillGeo.setAttribute('position', new THREE.Float32BufferAttribute(fpos, 3));
      fill = new THREE.Mesh(fillGeo, tierMats.fill);
      fill.renderOrder = 6;
      fill.raycast = () => {};
      parent.add(fill);
    }
    const ribbonLift = liftY + 0.02;
    const ribbonGeo = this._ribbonGeometry([loop], 0.05, ribbonLift);
    let ribbon = null;
    if (ribbonGeo) {
      ribbon = new THREE.Mesh(ribbonGeo, tierMats.line);
      ribbon.renderOrder = 8;
      ribbon.raycast = () => {};
      parent.add(ribbon);
    }
    return { fill, ribbon, fieldVerts }; // fieldVerts — для кадро-трекинга квадов на живых пропах
  }

  /**
   * Контур и заливка на jumpable/climb-клетках (тот же стиль, что зона ходьбы).
   * На рельефной карте (walkKeys + _terrainZone): белая лента по КОНТУРУ
   * объединения walk-клеток (как зона хода на земле, а не «ковёр» квадов);
   * квадá — только на поднятых поверхностях (рельеф/крыши), градиент АП.
   */
  _rebuildPlatformHighlights(jumpKeys, climbKeys, walkKeys = null) {
    this._clearJumpHighlights();
    const keys = [...(walkKeys || []), ...(climbKeys || []), ...(jumpKeys || [])];
    if (!keys.length) return;
    // 0.03: запас над отрисованной поверхностью — стыки диагоналей слэбов
    // и драпировка дают расхождение ~1-2 см, 0.012 местами под землёй.
    const fillLift = 0.03;
    if (this._terrainZone && walkKeys?.length) {
      this._addTerrainWalkOutline(walkKeys, fillLift);
      this._addTerrainWalkFill(walkKeys, fillLift);
    }
    // Квадá в режиме ходьбы на рельефе ВЫКЛЮЧЕНЫ (геймдизайн-решение): пол
    // показан контуром + мягкой заливкой. Код квадов ниже сохранён —
    // включается флагом.
    const walkQuadsEnabled = false;
    if (this._terrainZone && !this._moveHighlightJump && !walkQuadsEnabled) return;
    const seen = new Set();
    for (const key of keys) {
      if (seen.has(key)) continue;
      seen.add(key);
      const [sx, sy] = key.split(',');
      const x = Number(sx);
      const y = Number(sy);
      const tile = this._tileAtCell(x, y);
      if (!tile) continue;
      if (!walkKeys?.includes(key)
        && !shouldHighlightPlatform(key, tile, this._moveJumpKeys, this._moveClimbKeys)) continue;
      // Квад только на поднятой поверхности (рельеф/крыша): плоский пол
      // показан контуром/конвертом — квад-«ковёр» на нём не нужен.
      const cellElev = this.world.get(x, y)?.elevM || 0;
      if (cellElev <= 0 && platformSurfaceM(tile) <= FLOOR_TOP_M + 0.02) continue;
      const cost = this._movePlatformCosts?.get(key); // {ap, mode} | undefined
      const tier = cost ? this._platformTier(cost.ap) : 0;
      const cell = this.world.get(x, y);
      // Рельефный пол: квад ВРОВЕНЬ со сглаженной поверхностью (те же углы и та
      // же диагональ треугольников, что у рендера земли — копланарно) — для
      // ЛЮБЫХ целей на рельефном мире (ходьба/лазание/прыжок). Жидкости —
      // без квада: зеркала воды/нефти на своей высоте, квад под ними тонет
      // (достижимость показывают контур зоны / конверт прыжка).
      if (cell && liquidKindAt(cell)) continue;
      // Накрытая живым пропом клетка: квад НА ЕГО КРЫШЕ и кадро-трекинг за
      // телом (этап A: ходьба по всему ящику — зона уже считает крышу).
      const cover = this._propCoverAt(x, y);
      if (cover) {
        const tierMats = this._moveHighlightMaterials(!!this._moveHighlightJump, tier);
        const loopFull = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
        const m = this._addBoardZoneHighlight(loopFull, cover.roof + fillLift, this._moveJumpHl, tier);
        if (m) {
          this._propQuads.set(cover.oid, {
            fill: m.fill, ribbon: m.ribbon, fieldVerts: m.fieldVerts,
            baseLoop: loopFull, x, y, fillLift, flatRoof: true,
          });
        }
        continue;
      }
      if (cell && !cell.tile?.solid && getSmoothGrid(this.world)) { // core-aware
        const tierMats = this._moveHighlightMaterials(!!this._moveHighlightJump, tier);
        this._addTerrainFlushQuad(x, y, fillLift, tierMats.fill);
        continue;
      }
      const spec = platformSpec(tile);
      const surfaceY = platformSurfaceM(tile) + cellElev; // крыша НА рельефе
      const liftY = surfaceY + fillLift;
      const loop = platformLoop(x, y, spec);
      // Полная отвязка пропов: квад цели на ЖИВОМ пропе едет за телом КАЖДЫЙ
      // кадр (осадка/толчок двигают ящик — зона не пересобирается, статичный
      // квад отрывался). Регистрация в _propQuads, позиции — _syncPropQuads.
      const liveProp = cell?.oid != null ? this._propBodies?.entryOf(cell.oid) : null;
      const meshes = this._addBoardZoneHighlight(loop, liftY, this._moveJumpHl, tier);
      if (liveProp && meshes) {
        this._propQuads.set(cell.oid, {
          fill: meshes.fill, ribbon: meshes.ribbon, fieldVerts: meshes.fieldVerts,
          baseLoop: loop, x, y, fillLift,
        });
      }
    }
    this._syncPropQuads(); // мгновенная посадка квадов на живые пропы (без мигания)
  }

  /**
   * Мягкая заливка walk-области = триангуляция СГЛАЖЕННОГО контура (та же
   * граница, что у ленты — заливка и линия совпадают бит-в-бит, без ступеней
   * и «квадратов»). Дырки: нес Walk-области внутри (вода/объекты/занято).
   * Высоты вершин — по отрисованной поверхности (заливка стелется по рельефу).
   */
  _addTerrainWalkFill(walkKeys, fillLift = 0.03) {
    const loops = this._terrainWalkLoops(walkKeys);
    if (!loops.length) return;
    const groundAt = this._makeGroundSampler(new Set(walkKeys));
    const liftAt = (px, py) => groundAt(px, py) + fillLift;
    // Внешние петли не лежат внутри других; петли внутри — их дырки.
    // Тест по ВЕРШИНЕ петли (центроид кольцеобразного контура попадает
    // в его же дырку и ложно назначает внешний петле внутреннюю).
    const hostOf = (loop) => {
      const pt = loop[0];
      for (const o of loops) {
        if (o !== loop && this._pointInLoops(pt[0], pt[1], [o])) return o;
      }
      return null;
    };
    const outers = [];
    const holesOf = new Map();
    for (const l of loops) {
      const host = hostOf(l);
      if (host) {
        if (!holesOf.has(host)) holesOf.set(host, []);
        holesOf.get(host).push(l);
      } else outers.push(l);
    }
    for (const outer of outers) {
      const holes = holesOf.get(outer) || [];
      const contour = outer.map((p) => new THREE.Vector2(p[0], p[1]));
      let signed = 0;
      for (let i = 0; i < contour.length; i++) {
        const a = contour[i], b = contour[(i + 1) % contour.length];
        signed += a.x * b.y - b.x * a.y;
      }
      if (signed < 0) contour.reverse();
      const hvecs = holes.map((h) => h.map((p) => new THREE.Vector2(p[0], p[1])));
      let tris = [];
      try {
        // Вырожденные/самопересечённые петли (редкий артефакт сглаживания)
        // бросают исключение — рендер зоны не должен ронять игру.
        tris = THREE.ShapeUtils.triangulateShape(contour, hvecs);
      } catch (err) {
        console.warn('zone fill triangulation skipped:', err?.message || err);
        tris = [];
      }
      if (!tris.length) continue;
      const verts = [...contour, ...hvecs.flat()];
      const pos = [];
      for (const t of tris) {
        // Драпировка: длинные хорды грани срезают горб рельефа → заливка
        // проваливается под землю (тёмные пятна). Разбиение до 0.55 м,
        // каждая вершина поднимается на отрисованные поверхность + lift.
        const pts = drapeTriangle(
          [verts[t[0]].x, verts[t[0]].y],
          [verts[t[1]].x, verts[t[1]].y],
          [verts[t[2]].x, verts[t[2]].y],
          liftAt,
        );
        for (let i = 0; i < pts.length; i += 9) {
          // Запрос юзера: почти вертикальные куски заливки (в допуске 3° от
          // вертикали) не отображаются — это грани стен: лежат на плоскости
          // стены, polygonOffset выталкивает их наружу (белые лоскуты).
          // Пологие скаты рисуются как раньше.
          if (this._triNearVertical(pts, i)) continue;
          for (let k = 0; k < 9; k += 3) {
            const cc = this.cellPos(pts[i + k], pts[i + k + 1], pts[i + k + 2]);
            pos.push(cc.x, cc.y, cc.z);
          }
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      // Нормали для Lambert (заливка освещаемая, m195): свет и тени
      // считаются по драпированной поверхности.
      geo.computeVertexNormals();
      // «Поверх своей земли, но ПОД стенами/объектами»: depthTest true +
      // polygonOffset (сдвиг глубины к камере) — заливка выигрывает глубину
      // у драпированной земли (lift 0.03 + offset), но честно заслоняется
      // стенами и объектами (запрос юзера: объекты перекрывают подсветку;
      // depthTest:false m185 рисовал tint ПОВЕРХ стены перед зоной).
      // Осколков за гребнем больше нет: кламп внутри зоны убран (m185) —
      // заливка драпирует дальний склон, а не парит над ним.
      const jumpStyle = !!this._moveHighlightJump;
      if (!this._terrainFillMat || this._terrainFillMatJump !== jumpStyle) {
        this._terrainFillMat?.dispose?.();
        // ВОЗВРАТ к эталону m185 (отзыв юзера: «вернём белую подсветку»):
        // unlit — стабильный белый вне зависимости от света и теней.
        // Честная окклюзия (m187) и вертикальное правило (m192) сохранены.
        this._terrainFillMat = new THREE.MeshBasicMaterial({
          color: jumpStyle ? 0x889098 : 0xffffff,
          transparent: true,
          opacity: jumpStyle ? 0.11 : 0.17,
          depthWrite: false,
          depthTest: true,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -4,
        });
        this._terrainFillMatJump = jumpStyle;
      }
      const mesh = new THREE.Mesh(geo, this._terrainFillMat);
      mesh.renderOrder = 5; // ниже ленты (6), выше земли; hover — 8
      mesh.raycast = () => {};
      this._moveJumpHl.add(mesh);
    }
  }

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
  }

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
  }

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
  }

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
  }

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
  }

  /**
   * Ожидаемая глубина позиции героя в карте тени (viewZToOrthographicDepth
   * three): (viewZ + near) / (near - far). null — нет данных для расчёта.
   */
  _heroProbeExpect() {
    if (!this._heroProbePos || !this.sun?.shadow?.camera?.matrixWorldInverse) return null;
    const cam = this.sun.shadow.camera;
    const v = this._heroProbePos.clone().applyMatrix4(cam.matrixWorldInverse);
    return (v.z + cam.near) / (cam.near - cam.far);
  }

  /**
   * Запасной depth-пасс (диагностика/фолбэк): true → свой проход (RT создаётся,
   * autoUpdate=false), false → родной пасс three (autoUpdate=true; три
   * рисует в существующую карту, non-null map не пересоздаёт).
   */
  setShadowCustomPass(on) {
    this._shadowCustomPass = !!on;
    if (this.renderer) this.renderer.shadowMap.autoUpdate = !on;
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

  /** Тумблер админки: тени от солнца вкл/выкл (без пересборки сцены). */
  setSunShadows(on = true) {
    this.sunShadows = !!on;
    if (this.sun) this.sun.castShadow = !!on;
    this._applyShadowFlags();
    try { localStorage.setItem('divosSunShadows', this.sunShadows ? '1' : '0'); } catch { /* storage может быть закрыт */ }
  }

  /** Хоткей H (решение юзера 2026-11-29): полоски HP актёров и пропов
   * вкл/выкл. Persist — divosHpBars ('0' = выключены). */
  setHpBars(on) {
    this._hpBars = !!on;
    for (const group of this._actors?.values() || []) if (group.userData?.hp) group.userData.hp.visible = this._hpBars;
    for (const bar of this._propBars?.values() || []) bar.visible = this._hpBars;
    try { localStorage.setItem('divosHpBars', this._hpBars ? '1' : '0'); } catch { /* storage может быть закрыт */ }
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
    try { localStorage.setItem('divosZoneHighlight', this.zoneHighlight ? '1' : '0'); } catch { /* storage может быть закрыт */ }
    if (!on) {
      this._clearMoveHighlight();
      this._moveJumpHl.clear();
    }
    this._moveHlKey = ''; // принудительная перестройка при включении
  }

  /**
   * Отладка теней (админка): helper фрустума + ЖИВОЙ отчёт теневого
   * конвейера (shadowMap/sun/фрустум/карта/счётчики мешей) — по нему
   * видно, где рвётся цепочка.
   */
  setShadowDebug(on) {
    this._shadowDebug = !!on;
    if (this._sunShadowHelper) this._sunShadowHelper.visible = this._shadowDebug;
    this._ensureShadowReport();
    if (this._shadowReportEl) this._shadowReportEl.hidden = !this._shadowDebug;
    if (this._shadowDebug) this._shadowReportEl.textContent = this._shadowReportText();
  }

  _ensureShadowReport() {
    if (this._shadowReportEl || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'divos-shadow-report';
    el.style.cssText = 'position:fixed;left:8px;bottom:96px;z-index:40;font:11px/1.4 ui-monospace,monospace;color:#ffe9b8;background:rgba(34,22,4,.92);padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(el);
    this._shadowReportEl = el;
  }

  /**
   * Отладка ховера (админка): живой отчёт указателя — режим (плоский/
   * рельеф-драпировка/ГРАНЬ), точка и нормаль попадания в грань,
   * диапазон зажима, базис, клетка hover. Правило AGENTS.md: сложная
   * фича → окно отладки в админке.
   */
  setHoverDebug(on) {
    this._hoverDebug = !!on;
    this._ensureHoverReport();
    if (this._hoverReportEl) this._hoverReportEl.hidden = !this._hoverDebug;
    if (this._hoverDebug && this._hoverReportEl) this._hoverReportEl.textContent = this._hoverReportText();
  }

  _ensureHoverReport() {
    if (this._hoverReportEl || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'divos-hover-report';
    el.style.cssText = 'position:fixed;left:8px;bottom:150px;z-index:40;font:11px/1.4 ui-monospace,monospace;color:#c8ffd4;background:rgba(6,30,14,.92);padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(el);
    this._hoverReportEl = el;
  }

  _hoverReportText() {
    const i = this._hoverSurfInfo || {};
    const f = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
    const vec = (v) => (v ? `(${f(v.x)}, ${f(v.y)}, ${f(v.z)})` : '—');
    const lines = [`ХОВЕР: режим=${i.mode || 'нет'}`];
    if (i.point) lines.push(`точка ${vec(i.point)}  нормаль ${vec(i.normal)} (n.y=${f(i.normal?.y)})`);
    if (i.mode === 'грань') {
      lines.push(
        `перепад y: ${i.yMin != null ? f(i.yMin) : '—'}..${i.yMax != null ? f(i.yMax) : '—'} → центр y=${f(i.center?.[1])}`,
      );
    }
    const tri = (m) => (m?.geometry?.index ? m.geometry.index.count / 3 : 0);
    lines.push(`кольцо: ${tri(this._hoverTerrainRing)} трис, диск: ${tri(this._hoverTerrainDisc)} трис`);
    if (i.cell) lines.push(`клетка hover: (${i.cell.x},${i.cell.y})  targeting=${i.targeting ? 'да' : 'нет'}`);
    if (i.tile) lines.push(`тайл клетки: ${i.tile}  на земле: ${i.ground || '—'}`);
    if (i.gray !== undefined) lines.push(`серый (вне зоны/стена): ${i.gray ? 'да' : 'нет'}`);
    if (i.mode === 'ошибка') lines.push(`ОШИБКА КАДРА: ${i.error || '—'}`);
    if (this._hoverLastError && i.mode !== 'ошибка') lines.push(`последняя ошибка: ${this._hoverLastError}`);
    return lines.join('\n');
  }

  /**
   * unpackRGBAToDepth — точная JS-копия канона three r170 (packing.glsl):
   * dot(bytes/255, (255/256)/vec4(1, 256, 65536, 16777216)). Белый фон
   * (255,255,255,255) → 1.0; упакованная глубина близкой поверхности —
   * заметно меньше.
   */
  _unpackDepthRGBA(r8, g8, b8, a8) {
    const s = 255 / 256;
    return (r8 / 255) * s
      + (g8 / 255) * (s / 256)
      + (b8 / 255) * (s / 65536)
      + (a8 / 255) * (1 / 16777216);
  }

  _shadowReportText() {
    const r = this.renderer;
    const s = this.sun;
    if (!r) return 'renderer НЕТ — webgl недоступен';
    let cast = 0, recv = 0, lambert = 0, basic = 0;
    this.scene?.traverse?.((o) => {
      if (!o.isMesh) return;
      if (o.castShadow === true) cast++;
      if (o.receiveShadow === true) recv++;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.some((m) => m?.isMeshLambertMaterial)) lambert++;
      if (mats.some((m) => m?.isMeshBasicMaterial)) basic++;
    });
    const cam = s?.shadow?.camera;
    const map = s?.shadow?.map;
    const sm = r.shadowMap;
    const lines = [
      'shadowMap: enabled=' + !!sm?.enabled + ' autoUpdate=' + !!sm?.autoUpdate + ' (наш пасс: autoUpdate=false — норма)',
      'тип=' + (sm?.type === THREE.PCFSoftShadowMap ? 'PCFSoft' : String(sm?.type)),
      'sun: castShadow=' + !!s?.castShadow + ' visible=' + !!s?.visible + ' в сцене=' + (s?.parent === this.scene),
      'target в сцене=' + (s ? s.target?.parent === this.scene : '?'),
      'интенсивность=' + (s?.intensity ?? '?'),
      'фрустум: x=' + (cam ? (cam.left + '..' + cam.right) : '?') + ' y=' + (cam ? (cam.bottom + '..' + cam.top) : '?') + ' near/far=' + (cam ? (cam.near + '/' + cam.far) : '?') + (cam && cam.bottom >= cam.top ? ' — ВЫРОЖДЕН (bottom≥top)!' : ''),
      'карта=' + (map ? (map.width + 'x' + map.height) : 'НЕТ') + ' · проход: ' + (this._shadowCustomPass ? 'СВОЙ (запасной)' : 'three (native)') + (this._shadowDepthDone ? ' · свой рендерился' : ''),
    ];
    // Счётчики СВОЕГО пасса: сколько вызовов/треугольников реально ушло в карту.
    if (this._shadowPassInfo) lines.push('пасс: ' + this._shadowPassInfo.calls + ' вызовов / ' + this._shadowPassInfo.tris + ' трис' + (this._shadowPassInfo.tris === 0 ? ' — НИЧЕГО НЕ НАРИСОВАНО!' : ''));
    // Матрицы/фрустум: дегенеративные значения = источник однородной карты.
    if (cam) {
      const p = cam.projectionMatrix?.elements || [];
      const planes = s?.shadow?._frustum?.planes || [];
      const pOk = p.length && p.every((v) => Number.isFinite(v));
      lines.push('проекция: p0=' + (p[0]?.toFixed(4) ?? '?') + ' p5=' + (p[5]?.toFixed(4) ?? '?') + ' p10=' + (p[10]?.toFixed(4) ?? '?') + (pOk ? '' : ' — ДЕГЕНЕРАЦИЯ!'));
      lines.push('фрустум-плоскости: ' + (planes.length ? planes.map((pl) => pl.constant.toFixed(1)).join(',') : '?') + (planes.some((pl) => !Number.isFinite(pl.constant)) ? ' — NaN: вырожденный фрустум!' : ''));
      const fmt3 = (v) => (Number.isFinite(v) ? v.toFixed(2) : '?');
      lines.push('камера тени: ' + (cam.position ? [cam.position.x, cam.position.y, cam.position.z].map(fmt3).join(',') : '?')
        + ' | свет: ' + (s?.position ? [s.position.x, s.position.y, s.position.z].map(fmt3).join(',') : '?'));
    }
    // Угол карты (10,10) — вне геометрии: должен быть белым (=далеко).
    if (map && typeof r.readRenderTargetPixels === 'function') {
      try {
        const b = new Uint8Array(4);
        r.readRenderTargetPixels(map, 10, 10, 1, 1, b);
        lines.push('угол карты (10,10): ' + b.join(',') + ' → ' + this._unpackDepthRGBA(b[0], b[1], b[2], b[3]).toFixed(3));
      } catch (e) { /* недоступно — не критично */ }
    }
    // Статистика карты после СВОЕГО прохода: центр 128², распаковка по
    // канону three (см. _unpackDepthRGBA): силуэт = глубина < 0.995.
    if (map && this._shadowDepthDone && typeof r.readRenderTargetPixels === 'function') {
      try {
        const S = 128;
        const buf = new Uint8Array(S * S * 4);
        r.readRenderTargetPixels(map, (map.width - S) >> 1, (map.height - S) >> 1, S, S, buf);
        let sil = 0, minD = 1, maxD = 0, sum = 0;
        for (let i = 0; i < buf.length; i += 4) {
          const d = this._unpackDepthRGBA(buf[i], buf[i + 1], buf[i + 2], buf[i + 3]);
          if (d < 0.995) { sil++; sum += d; if (d < minD) minD = d; if (d > maxD) maxD = d; }
        }
        let stat = 'центр 128²: силуэтов ' + sil + '/' + (S * S);
        if (sil) {
          stat += ' (ближняя ' + minD.toFixed(3) + ', ср ' + (sum / sil).toFixed(3) + ')';
          // Разброс < 0.005 → в карте одна поверхность (кастеры одной
          // высоты заполнили её целиком) — теней не будет: силуэтов нет.
          if (maxD - minD < 0.005) stat += ' · ОДНОРОДНА — в карте одна поверхность, теней не будет!';
        } else stat += ' — ПУСТО!';
        lines.push(stat);
      } catch (e) { lines.push('статистика недоступна: ' + (e?.message || e)); }
    }
    // Пиксельные пробы карты: фон карты — белый (255,255,255); силуэты
    // кастеров дают значения меньше 255. Все 255 → в карте НЕТ силуэтов.
    if (map && typeof r.readRenderTargetPixels === 'function') {
      try {
        const pts = [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]];
        const vals = [];
        for (const [fx, fy] of pts) {
          const b = new Uint8Array(4);
          r.readRenderTargetPixels(map, Math.min(map.width - 1, Math.floor(fx * map.width)), Math.min(map.height - 1, Math.floor(fy * map.height)), 1, 1, b);
          vals.push(b.join(','));
        }
        lines.push('пробы RGBA (центр/±25%): ' + vals.join(' | ') + (vals.every((v) => v === '255,255,255,255') ? ' — ВСЕ БЕЛЫЕ: силуэтов нет!' : ' — силуэты есть'));
      } catch (e) { lines.push('пробы недоступны: ' + (e?.message || e)); }
    } else if (!map) lines.push('пробы: карты ещё нет');
    // Проба героя: ожидаемая глубина (математика камеры тени) vs факт в карте.
    const heroExpect = this._heroProbeExpect();
    if (map && heroExpect != null && cam?.projectionMatrix && typeof r.readRenderTargetPixels === 'function') {
      try {
        const view = this._heroProbePos.clone().applyMatrix4(cam.matrixWorldInverse);
        const clip = view.clone().applyMatrix4(cam.projectionMatrix);
        const u = Math.floor((clip.x / clip.w * 0.5 + 0.5) * map.width);
        const vv = Math.floor((clip.y / clip.w * 0.5 + 0.5) * map.height);
        if (u >= 0 && vv >= 0 && u < map.width && vv < map.height) {
          const b = new Uint8Array(4);
          r.readRenderTargetPixels(map, u, vv, 1, 1, b);
          const fact = this._unpackDepthRGBA(b[0], b[1], b[2], b[3]);
          lines.push('герой: uv=(' + u + ',' + vv + ') ожид d=' + heroExpect.toFixed(3) + ', в карте d=' + fact.toFixed(3)
            + (Math.abs(fact - heroExpect) < 0.02 ? ' — СОВПАДАЕТ (герой в карте!)' : ' — РАСХОЖДЕНИЕ'));
        } else lines.push('герой: uv=(' + u + ',' + vv + ') вне карты');
      } catch (e) { lines.push('проба героя недоступна: ' + (e?.message || e)); }
    }
    // Хвост консоли (ошибки three/шейдеров пишутся в console.error —
    // crash-модуль держит кольцевой буфер и отдаёт через window).
    const cTail = (typeof window !== 'undefined' && window.__divosConsoleTail) || [];
    const errs = cTail.filter((l) => l.includes('[error]') && !l.includes('последний сбой')).slice(-2);
    if (errs.length) lines.push('консоль: ' + errs.join(' || ').slice(0, 380));
    lines.push('просмотр карты (правый нижний угол): чёрный фон=пусто, светлые пятна=силуэты', 'WebGL2=' + !!r.capabilities?.isWebGL2 + ' dpr=' + (this.dpr ?? '?'));
    lines.push('меши: cast=' + cast + ' receive=' + recv + ' Lambert=' + lambert + ' Basic(unlit)=' + basic);
    return lines.join('\n');
  }

  /**
   * Просмотр карты теней (отладка): маленький квадрат в правом нижнем углу
   * canvas — прямая картинка depth-текстуры света (RGBA-packed depth →
   * серые силуэты на чёрном). Scissor+viewport после основного рендера.
   */
  _drawShadowViewer() {
    const r = this.renderer;
    if (!r) return;
    const map = this.sun?.shadow?.map;
    if (!map) return;
    if (!this._shadowViewer || this._shadowViewerTex !== map.texture) {
      this._disposeShadowViewer();
      const quad = new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.ShaderMaterial({
          uniforms: { tDepth: { value: map.texture } },
          vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
          // unpackRGBAToDepth — ТОЧНЫЕ константы three r170 (packing.glsl):
          // UnpackFactors4 = (255/256) / vec4(1, 256, 65536, 16777216).
          // Фон (белый) → d≈1 → чёрный; силуэты (близко) → светлые пятна.
          fragmentShader: [
            'varying vec2 vUv;',
            'uniform sampler2D tDepth;',
            'const vec4 UF = (255.0 / 256.0) / vec4(1.0, 256.0, 256.0 * 256.0, 256.0 * 256.0 * 256.0);',
            'void main(){ float d = dot(texture2D(tDepth, vUv).rgba, UF); gl_FragColor = vec4(vec3(clamp(1.0 - d, 0.0, 1.0)), 1.0); }',
          ].join('\n'),
          depthTest: false,
          depthWrite: false,
        }),
      );
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const scene = new THREE.Scene();
      scene.add(quad);
      this._shadowViewer = { scene, cam };
      this._shadowViewerTex = map.texture;
    }
    const size = Math.max(120, Math.min(220, Math.round(this.h * 0.22)));
    const x = Math.max(0, Math.round(this.w) - size - 12);
    const y = 12;
    r.autoClear = false;
    r.setScissorTest(true);
    r.setViewport(x, y, size, size);
    r.setScissor(x, y, size, size);
    r.render(this._shadowViewer.scene, this._shadowViewer.cam);
    r.setScissorTest(false);
    r.setViewport(0, 0, this.w, this.h);
    r.autoClear = true;
  }

  _disposeShadowViewer() {
    if (!this._shadowViewer) return;
    this._shadowViewer.scene.traverse((o) => {
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => m?.dispose?.());
    });
    this._shadowViewer = null;
    this._shadowViewerTex = null;
  }

  /**
   * Почти вертикальный подтреугольник заливки (грань стены) — запрос юзера:
   * такие куски не отображать (допуск tiltDeg). Нормаль в pts-пространстве
   * (x, y — план, z — высота): у вертикального куска нормаль горизонтальна,
   * т.е. |n·up| / |n| ≤ sin(tiltDeg). Вырожденные (нулевая площадь) — тоже.
   */
  _triNearVertical(pts, i, tiltDeg = 3) {
    const ux = pts[i + 3] - pts[i], uy = pts[i + 4] - pts[i + 1], uh = pts[i + 5] - pts[i + 2];
    const vx = pts[i + 6] - pts[i], vy = pts[i + 7] - pts[i + 1], vh = pts[i + 8] - pts[i + 2];
    const nx = uy * vh - uh * vy;
    const ny = uh * vx - ux * vh;
    const nh = ux * vy - uy * vx; // |nh| — проекция нормали на вертикаль
    const len = Math.hypot(nx, ny, nh);
    if (len < 1e-9) return true;
    return Math.abs(nh) / len <= Math.sin((tiltDeg * Math.PI) / 180);
  }

  /**
   * Петли границы walk-области → ПЛАВНАЯ дуга (визуально как круг классики):
   * marching squares по гауссову полю (σ 0.4) → ровно 256 точек по дуге →
   * спектральный low-pass (первые 6 гармоник). «Лепестки» клеточных ступеней
   * (гармоника ~8) отфильтрованы полностью; крупные заливы/мысы (период
   * ≥ периметр/6) сохраняются; проверено: сохранность «укуса», дырок,
   * раздельность диагональных касаний, уход от raw-границы ≤ 0.46.
   */
  _terrainWalkLoops(walkKeys) {
    const cells = [];
    for (const key of walkKeys) {
      const [sx, sy] = key.split(',');
      cells.push({ x: Number(sx), y: Number(sy) });
    }
    const raw = regionLoops(cells);
    if (!raw.length) return [];
    return raw
      .map((l) => lowPassClosedLoop(resampleClosedLoopN(l, 256), 6))
      .filter((l) => this._ringArea(l) > 0.05);
  }

  /**
   * Белая лента по СГЛАЖЕННОМУ контуру walk-области (плавная дуга, как
   * кольцо зоны на «Поляне»); высоты — по отрисованной поверхности.
   */
  _addTerrainWalkOutline(walkKeys, fillLift = 0.012) {
    const loops = this._terrainWalkLoops(walkKeys);
    if (!loops.length) return;
    const groundAt = this._makeGroundSampler(new Set(walkKeys));
    const liftAt = (px, py) => {
      const h = groundAt(px, py) + fillLift + 0.108;
      return Number.isFinite(h) ? h : FLOOR_TOP_M + 0.108;
    };
    const geo = this._ribbonGeometry(loops, 0.05, liftAt);
    // ЧЕСТНАЯ окклюзия (depthTest true): depthTest:false (m183) заставлял
    // ленту ЗА гребнем/стеной просвечивать сквозь рельеф (артефакты на
    // вершине и на стене). Вместо этого край блоба зажат диапазоном высот
    // зоны — лента не взбирается на стену/обрыв и честно заслоняется ими.
    const lineMat = new THREE.MeshBasicMaterial({
      color: this._moveHighlightJump ? 0x9aa3ad : 0xffffff,
      transparent: true,
      opacity: this._moveHighlightJump ? 0.72 : 0.9,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, lineMat);
    mesh.renderOrder = 6;
    mesh.raycast = () => {};
    this._moveJumpHl.add(mesh);
    this._terrainRibbonMesh = mesh; // для dispose в _clearJumpHighlights
  }

  /** Квад пола вровень со сглаженной поверхностью рельефа (склоны — наклонные). */
  _addTerrainFlushQuad(x, y, lift, material, renderOrder = 7) {
    const grid = getSmoothGrid(this.world); // core-aware
    if (!grid || !material) return;
    const c = this.cellPos(x, y, 0);
    const x0 = c.x - 0.5, x1 = c.x + 0.5, z0 = c.z - 0.5, z1 = c.z + 0.5;
    const CH = (cx, cy) => cornerHeightAt(grid.g, grid.w, grid.h, cx, cy);
    const pos = [
      x0, CH(x, y + 1) + lift, z1,
      x1, CH(x + 1, y + 1) + lift, z1,
      x1, CH(x + 1, y) + lift, z0,
      x0, CH(x, y) + lift, z0,
    ];
    if (pos.some((v) => !Number.isFinite(v))) return; // guard: NaN-геометрия роняет WebGL
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.renderOrder = renderOrder;
    mesh.raycast = () => {};
    this._moveJumpHl.add(mesh);
  }


  /** Точка внутри замкнутых полилиний (even-odd, координаты поля). */
  _pointInLoops(px, py, loops) {
    let cross = 0;
    for (const pts of loops) {
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n];
        if ((y1 > py) !== (y2 > py) && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1) cross++;
      }
    }
    return cross % 2 === 1;
  }

  /**
   * Лента ~0.1 м вдоль замкнутых полилиний (координаты поля / board).
   */
  _ribbonGeometry(loops, halfW = 0.05, liftAt = null, closed = true) {
    const pos = [];
    const push = (p) => {
      let lift;
      if (liftAt != null) {
        lift = typeof liftAt === 'function' ? liftAt(p[0], p[1]) : liftAt;
      } else {
        const t = this.world.get(Math.floor(p[0]), Math.floor(p[1]));
        lift = (t ? walkRibbonHeight(t) : FLOOR_TOP_M) + 0.12;
      }
      const c = this.cellPos(p[0], p[1], lift);
      pos.push(c.x, c.y, c.z);
    };
    for (const pts of loops) {
      const n = pts.length;
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const a = pts[i], b = pts[(i + 1) % n];
        let dx = b[0] - a[0], dy = b[1] - a[1];
        const len = Math.hypot(dx, dy) || 1;
        dx /= len; dy /= len;
        const ox = -dy * halfW, oy = dx * halfW;
        push([a[0] + ox, a[1] + oy]); push([b[0] + ox, b[1] + oy]); push([b[0] - ox, b[1] - oy]);
        push([a[0] + ox, a[1] + oy]); push([b[0] - ox, b[1] - oy]); push([a[0] - ox, a[1] - oy]);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return geo;
  }



  /**
   * Зона каста: лента по кругу дальности заклинания (Range м от точки
   * стояния — правило Combat.PlanCast), обрезанному картой. Цвет — стихия.
   * Лента лежит у пола (как контур зоны хода) и честно заслоняется стенами.
   */
  _syncCastZone(zone, color) {
    const w = this.world?.w || 0, h = this.world?.h || 0;
    // Рельеф — та же сетка углов ядра, по которой C# считает высоту точки
    // (Surface.HeightAt ↔ renderedSurfaceY): контур = правило PlanCast.
    const grid = getSmoothGrid(this.world);
    const gridKey = grid ? `${this.world._coreGridVer ?? ''}|${this.world._smoothGridSig?.length ?? ''}|${grid.w}x${grid.h}` : 'flat';
    const key = zone
      ? `${zone.cx.toFixed(3)},${zone.cy.toFixed(3)},${zone.r},${(zone.z ?? 0).toFixed(3)},${color},${w},${h},${gridKey}`
      : '';
    if (key === this._castZoneKey) return;
    this._castZoneKey = key;
    if (this._castZoneMesh) {
      this.scene.remove(this._castZoneMesh);
      this._castZoneMesh.geometry.dispose();
      this._castZoneMesh.material.dispose();
      this._castZoneMesh = null;
    }
    const loops = castZoneLoops(zone, w, h, grid);
    if (!loops.length) return;
    // Лента — по ОТРИСОВАННОМУ рельефу в каждой вершине (точки контура
    // через ≤ 0.11 м): на холмах не ныряет под землю (раньше — ступенчатая
    // высота клетки, дырки на склонах).
    const liftAt = (px, py) => spellZ(grid, px, py) + 0.08;
    const mesh = new THREE.Mesh(
      this._ribbonGeometry(loops, 0.045, liftAt),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    mesh.renderOrder = 6;
    mesh.raycast = () => {};
    this.scene.add(mesh);
    this._castZoneMesh = mesh;
  }

  /**
   * PR9: честная зона эффекта под курсором (Combat.PlanCast → SpellGeo):
   * шар взрыва (disk) — контур по полю «R − dist3» на рельефе; луч (strip) —
   * контур полосы + ось; снаряд-линия (ray) — траектория. Та же геометрия
   * решает в ядре, кого задело (GeoHits) — без клеток.
   */
  _syncAimGeo(geo, color) {
    const w = this.world?.w || 0, h = this.world?.h || 0;
    const grid = getSmoothGrid(this.world);
    const gridKey = grid ? `${this.world._coreGridVer ?? ''}|${grid.w}x${grid.h}` : 'flat';
    const f = (v) => (Number.isFinite(v) ? v.toFixed(3) : '-');
    const key = geo
      ? `${geo.kind}|${f(geo.x0)},${f(geo.y0)},${f(geo.z0)}|${f(geo.x1)},${f(geo.y1)}|${f(geo.r)}|${color}|${w}x${h}|${gridKey}`
      : '';
    if (key === this._aimGeoKey) return;
    this._aimGeoKey = key;
    if (this._aimGeoGroup) {
      this.scene.remove(this._aimGeoGroup);
      this._aimGeoGroup.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
      this._aimGeoGroup = null;
    }
    if (!geo) return;
    const group = new THREE.Group();
    const liftAt = (px, py) => spellZ(grid, px, py) + 0.1;
    const add = (lines, halfW, closed, opacity) => {
      if (!lines.length || !lines.some((l) => l.length >= 2)) return;
      const m = new THREE.Mesh(
        this._ribbonGeometry(lines, halfW, liftAt, closed),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
      );
      m.renderOrder = 7;
      m.raycast = () => {};
      group.add(m);
    };
    add(spellGeoLoops(geo, w, h, grid), 0.055, true, 0.95);
    add([spellGeoAxis(geo)].filter((l) => l.length), geo.kind === 'ray' ? 0.035 : 0.02, false, geo.kind === 'ray' ? 0.95 : 0.6);
    if (!group.children.length) return;
    this.scene.add(group);
    this._aimGeoGroup = group;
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

  sync(state) {
    if (!this.world) return;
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
          marker.position.y = top + 0.06 + Math.sin(time * 1.8 + x * 0.7 + y * 0.5) * 0.05;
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
    if (this._waterMeshes.length) {
      const floorClear = FLOOR_TOP_M + 0.012;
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
    this._paintInstances(this._moveInst, [], 0.05, '#5dff9a');
    this._syncMoveHighlight(state.moveZone, state.moveHoverKeys, state.moveJumpKeys, state.moveClimbKeys, {
      externalZone: !!state.externalZone,
    });
    this._paintInstances(this._spellInst, state.spellTiles || [], 0.07, state.aimColor || '#ffffff');
    try { this._syncCastZone(state.castZone, state.aimColor || '#ffffff'); }
    catch (e) { console.warn('castZone', e); }
    this._paintInstances(this._aoeInst, state.aoeTiles || [], 0.09, state.aoeColor || state.aimColor || '#ffb347');
    try { this._syncAimGeo(state.aimGeo || null, state.aimColor || '#ffffff'); }
    catch (e) { console.warn('aimGeo', e); }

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
    this._syncPropQuads(); // квады целей на живых пропах — за телом
    this._syncFx(state, time);
    this._syncLabel(state.label, hover, hoverPlacement, hoverRingY, state.actors || []);
    this._applyShadowFlags(); // новые мешы (актёры/объекты/жидкости) получают флаги
    if (this._shadowCustomPass && this.sunShadows !== false && this.sun?.castShadow) this._renderShadowDepth(); // запасной depth-проход
    if (this.renderer) this.renderer.render(this.scene, this.camera);
    if (this._shadowDebug && this._shadowReportEl) {
      this._shadowFrame = (this._shadowFrame || 0) + 1;
      if (this._shadowFrame % 20 === 0) this._shadowReportEl.textContent = this._shadowReportText();
      this._drawShadowViewer();
    }
    // Живой отчёт отладки ховера — здесь, в sync (урок #215: живой цикл
    // ui.render зовёт только sync; renderFrame не участвует — отчёт,
    // обновляемый только в renderFrame, замирал на одном кадре).
    if (this._hoverDebug && this._hoverReportEl) {
      this._hoverFrame = (this._hoverFrame || 0) + 1;
      if (this._hoverFrame % 20 === 0) this._hoverReportEl.textContent = this._hoverReportText();
    }
    // Бейдж: строка «ядро: …» приходит с первым state — проверяем раз в ~30 кадров.
    this._shadowFrame = (this._shadowFrame || 0) + 1;
    if (this._shadowFrame % 30 === 0) {
      const core = (typeof window !== 'undefined' && window.__divos?.coreBuild) || null;
      if (core !== this._badgeCore) { this._badgeCore = core; this._refreshBuildBadge([]); }
    }
  }

  /** Позиция покоя актёра в мире: его логическая клетка (куда пришёл
   *  толчок/шаг) и высота ног в ней. Ровно сюда обычная синхронизация
   *  поставит группу после ragdoll, поэтому возврат из физики в rest
   *  не даёт рывка. Отличается от `cellPos(renderPos())`, пока идёт
   *  интерполяция шага (первые MOVE_MS_PER_CELL мс). */
  _actorRestPos(a) {
    // Rest для ragdoll: логическая точка посадки слэма (payload.to, дробные
    // метры). Не центр якорной клетки (рывок ⅓ м на стыке) и не renderPos:
    // в первый кадр слэма путь только начался, renderPos ≈ from — тела получили
    // rest = from, кламп пускал их на ±0.25 м и весь перелёт ломался.
    // Стояночный офсет УДАЛЁН (отзыв юзера): сдвиг моделей от центра клетки
    // был нужен, когда акторы умели стоять только в центре (микрогрида не
    // было); теперь посадка непрерывная — офсет лишь уводил акторов с
    // фактической позиции (заметнее всего на объектах: сдвиг с центра ящика).
    const pl = a.anim?.ragdoll;
    const rp = (pl && pl.to) ? pl.to : (a.renderPos?.() || { x: a.x, y: a.y, z: a.z || 0 });
    const lift = actorFootY(this.world, a, { x: a.x, y: a.y, z: a.z || 0 }, true);
    return this.cellPos(rp.x, rp.y, lift);
  }

  _syncActors(actors, time, flashes, dt = 0.016) {
    // Ragdoll-модуль: шаг физики раз в кадр (ленивая инициализация).
    if (!this._ragdoll) {
      Ragdoll.init({
        cellPos: (x, y, lift = 0) => this.cellPos(x, y, lift),
        obstacleHeightAt: (x, y) => this.world?.get(x, y)?.tile?.topM ?? 1.4,
        tileM: TILE,
      });
      this._ragdoll = Ragdoll;
    }
    try {
      this._ragdoll.update(dt);
    } catch (err) {
      console.error(err);
      this._ragdoll.clearAll();
    }
    // Свободный мир ч.1: обломки (физика + синк мешей; статика — по сигнатуре мира).
    if (this._debris) {
      try {
        this._debris.update(dt, this.world, {
          tileTop: (t) => (t.tile?.topM != null ? t.tile.topM : (t.tile?.solid ? 2.8 : 0.05)),
          cellCenter: (x, y) => { const p = this.cellPos(x, y, 0); return { mx: p.x, mz: p.z }; },
          // Сглаженная поверхность (renderedSurfaceY — та же функция, что у
          // рендера и стопов): обломки лежат на ВИДИМОМ рельефе, не на ступенях.
          surfaceAt: (mx, mz) => {
            const g = getSmoothGrid(this.world);
            if (!g) return null;
            return renderedSurfaceY(g, mx + (this.world.w - 1) / 2, mz + (this.world.h - 1) / 2);
          },
        });
      } catch (err) {
        console.error(err);
        this._debris.clear();
      }
    }

    const alive = new Set();
    for (const a of actors) {
      const key = a.id != null ? `id:${a.id}` : `p:${a.x},${a.y},${a.name}`;
      alive.add(key);
      const wantKind = this._actorModelKind(a);
      let group = this._actors.get(key);
      if (group && wantKind !== group.userData.modelKind) {
        this.board.remove(group);
        group.userData.mixer?.stopAllAction?.();
        this._actors.delete(key);
        group = null;
      }
      if (!group) {
        group = this._makeActor(a);
        this.board.add(group);
        this._actors.set(key, group);
        this._decorateEnemy(a, group); // детальные аксессуары врагов (оружие/одежда/глаза)
      }
      // Домашняя поза — до ragdoll и до процедурного завала, иначе страж
      // запомнит уже сломанный скелет.
      if (!group.userData.poseHome) capturePoseHome(group);
      const pos = a.renderPos?.() || { x: a.x, y: a.y, z: a.z || 0 };
      const phase = a.anim?.bob || 0;
      const path = a._movePath;
      const moving = !!(path && path.length >= 2);
      const jumping = moving && pathLooksLikeJump(path);
      const walking = moving && !jumping;
      const act = a.anim?.act || 0;
      const hurtAmt = a.anim?.hurt || 0;
      const bob = Math.sin(time * (walking ? 6.5 : jumping ? 3.2 : 2) + phase) * (walking ? 0.04 : jumping ? 0.008 : 0.012);
      const footY = actorFootY(this.world, a, pos, !jumping);
      const p = this.cellPos(pos.x, pos.y, footY);

      // Ragdoll (гибрид «hit-react»): физика ведёт позу на время слэма,
      // затем плавный возврат. Обычная процедурная анимация пропускается.
      // Rest — ЛОГИЧЕСКАЯ клетка актёра (итог толчка), а не текущая
      // интерполированная renderPos: на первом кадре слэма группа ещё стоит
      // в клетке «откуда», и возврат в неё после ragdoll был бы рывком в
      // итоговую клетку на следующем же кадре.
      let ragdollOn = false;
      try {
        ragdollOn = this._ragdoll.syncActor(a, group, this._actorRestPos(a));
      } catch (err) {
        console.error(err);
        this._ragdoll.clearAll();
      }
      if (ragdollOn) {
        const hurt = flashes.some((f) => f.actor === a) || hurtAmt > 0.15;
        this._setActorHurtTint(group, hurt, a.color || '#dddddd');
        const ratio = a.maxHp ? Math.max(0, a.hp / a.maxHp) : 1;
        group.userData.hp.scale.x = Math.max(0.05, ratio);
        group.userData.hp.material.color.set(ratio > 0.4 ? '#5fd35f' : '#e05a3a');
        group.userData.cell = { x: a.x, y: a.y };
        group.userData.actorRef = a;
        group.userData.key = key;
        this._keepActorPose(a, group);
        continue;
      }

      // Плавный поворот: при ходьбе — по направлению сегмента пути, иначе к facing.
      let targetYaw = Math.PI - this._facingAngle(a.facing ?? 0);
      let jumpPhase = 0;
      if (moving && path?.length >= 2) {
        const u = Math.min(1, (Date.now() - (a._moveStart || 0)) / (a._moveMs || MOVE_MS_PER_CELL));
        jumpPhase = u;
        const n = path.length - 1;
        const t = u * n;
        const i = Math.min(n - 1, Math.floor(t));
        const seg = path[i + 1];
        const from = path[i];
        const dx = seg.x - from.x;
        const dy = seg.y - from.y;
        if (dx || dy) targetYaw = Math.PI - Math.atan2(dx, -dy);
      }
      if (group.userData.visualYaw == null) group.userData.visualYaw = targetYaw;
      group.userData.visualYaw = this._easeAngle(group.userData.visualYaw, targetYaw, 0.17);
      const tiltX = jumping ? -0.38 * Math.sin(Math.PI * jumpPhase) : 0;
      group.rotation.set(tiltX, group.userData.visualYaw, 0);

      // Выпад при атаке / отскок при уроне — локально по Z (вперёд модели).
      const lunge = act * 0.28;
      const recoil = hurtAmt * 0.12;
      // Стояночный офсет удалён (отзыв юзера): микрогрид сажает акторов
      // непрерывно, офсет только уводил модель с фактической позиции.
      group.position.set(p.x, p.y, p.z);
      group.translateZ(lunge - recoil);
      if (group.userData.torso) {
        group.userData.torso.position.y = (group.userData.hipY ?? 0) + bob;
        if (group.userData.pelvis) {
          group.userData.pelvis.position.y = (group.userData.pelvisRestY ?? 0) + bob;
        }
      } else if (group.userData.blob) {
        group.userData.blob.position.y = (group.userData.blobRestY ?? 0) + bob;
      } else if (group.userData.core) {
        group.userData.core.position.y = (group.userData.coreRestY ?? 0) + bob;
      }

      // Конечности: idle / walk / attack (только у гуманоидов).
      if (group.userData.legs?.length) {
        const [hipL, hipR] = group.userData.legs;
        const [shL, shR] = group.userData.arms;
        const swing = walking
          ? Math.sin(time * 7.2 + phase) * 0.48
          : jumping
            ? Math.sin(Math.PI * jumpPhase) * 0.32
            : Math.sin(time * 1.6 + phase) * 0.08;
        const armAct = act * 1.1;
        hipL.rotation.x = swing;
        hipR.rotation.x = -swing;
        shL.rotation.x = -swing * 0.85 - armAct * 0.35;
        shR.rotation.x = swing * 0.85 - armAct * 0.9;
      }
      if (group.userData.head) {
        const rest = group.userData.headRestLocalY ?? (group.userData.headRestY ?? ACTOR_RIG_REF_M * 0.9);
        group.userData.head.position.y = rest + Math.sin(time * 1.8 + phase) * 0.015;
      }
      if (group.userData.blob) {
        const bs = group.userData.blobBaseScale || { x: 1, y: 1, z: 1 };
        const amp = walking ? 0.1 : 0.045;
        const squash = 1 + Math.sin(time * 3 + phase) * amp;
        group.userData.blob.scale.set(bs.x, bs.y * squash, bs.z);
      }
      if (group.userData.core) {
        group.userData.core.rotation.y = time * (group.userData.spin || 1.2);
      }
      if (group.userData.modelKind === 'heroGltf') {
        this._updateHeroGltfAnim(group, walking && !jumping, act, dt);
      }

      group.userData.cell = { x: a.x, y: a.y };
      group.userData.actorRef = a;
      group.userData.key = key;
      const hurt = flashes.some((f) => f.actor === a) || hurtAmt > 0.15;
      this._setActorHurtTint(group, hurt, a.color || '#dddddd');
      const ratio = a.maxHp ? Math.max(0, a.hp / a.maxHp) : 1;
      group.userData.hp.scale.x = Math.max(0.05, ratio);
      group.userData.hp.material.color.set(ratio > 0.4 ? '#5fd35f' : '#e05a3a');
      group.userData.ring.visible = (!!a.isPlayer || !!a.isAlly) && !(this.mode === 'first' && a.isPlayer);
      group.userData.ring.material.color.set(a.isPlayer ? '#ffe28a' : '#5dff9a');
      group.visible = !(this.mode === 'first' && a.isPlayer);
      this._keepActorPose(a, group);
    }
    this._refreshBuildBadge?.(actors);
    for (const [key, group] of this._actors) {
      if (!alive.has(key)) {
        this.board.remove(group);
        this._actors.delete(key);
      }
    }
  }

  /** Выбор модели героя: загружает (с кэшированием) и пересоздаёт героя. */
  setHeroModel(modelId) {
    this._heroModelId = modelId;
    const model = getHeroModel(modelId);
    if (!model.path) {
      this._heroGltf = null;
      this._rebuildPlayerActors();
      return;
    }
    loadHeroGltf(modelId).then((t) => {
      if (this._heroModelId !== modelId) return;
      this._heroGltf = t;
      this._rebuildPlayerActors();
    });
  }

  /** Текущий id модели героя. */
  getHeroModel() {
    return this._heroModelId;
  }

  _rebuildPlayerActors() {
    for (const [key, group] of this._actors) {
      if (!group.userData.isPlayer) continue;
      this.board.remove(group);
      group.userData.mixer?.stopAllAction?.();
      this._actors.delete(key);
    }
  }

  _actorModelKind(a) {
    const t = a.template || '';
    if (t === 'slime') return 'slime';
    if (t.includes('elemental')) return 'elemental';
    if (a.isPlayer && getHeroModel(this._heroModelId).procedural) return 'capsule';
    if (a.isPlayer && this._heroGltf) return 'heroGltf';
    // Враги-гуманоиды со skinned-моделью уровня героя (visual в enemyModels.js):
    // тот же пайплайн, что у героя; пока шаблон не загружен — процедурный fallback.
    if (!a.isPlayer) {
      const vis = getEnemySpec(t)?.visual;
      if (vis && this._enemyGltfs[vis.modelId]) return 'heroGltf';
    }
    return 'humanoid';
  }

  /**
   * Детальные аксессуары врагов (оружие, одежда, глаза — спеки из
   * enemyModels.js). Вызывается один раз при создании группы, поэтому
   * работает и в чистом JS-режиме, и под Blazor: bridge.js проверяет тот же
   * флаг _decorated и пропускает уже декорированные группы. Новые меши
   * помечаются _accessory — ragdoll не включает их в физический bbox.
   */
  _decorateEnemy(a, group) {
    if (group.userData.isPlayer || group.userData._decorated) return;
    const kind = group.userData.modelKind;
    if (kind === 'heroGltf') {
      // Skinned-враг: аксессуар из спека (лук лучника) в ноду-слот/руку.
      decorateHeroGltfEnemy(group, a.template);
      group.userData._decorated = true;
      return;
    }
    if (kind !== 'humanoid' && kind !== 'slime') return;
    const before = new Set();
    group.traverse((o) => before.add(o));
    if (kind === 'humanoid') decorateHumanoid(group, a.template);
    else if (group.userData.blob) decorateSlime(group, group.userData.blob);
    group.traverse((o) => {
      if (!before.has(o) && o.isMesh) o.userData._accessory = true;
    });
    group.userData._decorated = true;
  }

  _makeActor(a) {
    const kind = this._actorModelKind(a);
    if (kind === 'heroGltf') return this._makeHeroGltfActor(a);
    if (kind === 'capsule') return this._makeCapsuleActor(a);
    if (kind === 'slime') return this._makeSlimeActor(a);
    if (kind === 'elemental') return this._makeElementalActor(a);
    return this._makeHumanoidActor(a);
  }

  _makeCapsuleActor(a) {
    const group = new THREE.Group();
    const H = actorHeightM(a);
    const col = hexColor(a.color || '#d8d8e8');
    const radius = H * 0.16;
    const bodyH = H * 0.62;
    const cyl = Math.max(0.05, bodyH - radius * 2);
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(radius, cyl, 6, 12),
      new THREE.MeshLambertMaterial({ color: col, emissive: 0x000000 }),
    );
    body.position.y = (cyl + radius * 2) / 2;
    group.add(body);
    const headR = H * 0.13;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(headR, 14, 12),
      new THREE.MeshLambertMaterial({ color: col }),
    );
    head.position.y = body.position.y + cyl / 2 + radius + headR * 0.72;
    group.add(head);
    group.userData.modelKind = 'capsule';
    group.userData.blob = body;
    group.userData.blobRestY = body.position.y;
    group.userData.head = head;
    group.userData.headRestLocalY = head.position.y;
    return this._attachActorBasics(group, a, body, head.position.y, head.position.y + headR + H * 0.06);
  }

  _makeHeroGltfActor(a) {
    const group = new THREE.Group();
    // Игрок — выбранная модель героя; враг со спеком visual — его skinned-модель.
    const vis = a.isPlayer ? null : (getEnemySpec(a.template)?.visual || null);
    const tpl = a.isPlayer ? this._heroGltf : this._enemyGltfs[vis?.modelId];
    if (!tpl) return this._makeHumanoidActor(a); // шаблон ещё не готов — процедурный fallback
    const cfg = tpl.config;
    const model = cloneHeroScene(tpl);
    if (a.isPlayer) {
      // Клон делит материалы с шаблоном: вспышка урона героя (emissive) красила
      // бы и врагов на том же шаблоне (oga-knight = рыцарь + зелёный гоблин).
      // Клонируем материалы инстанса героя — изоляция эффектов.
      model.traverse((o) => {
        if (o.isMesh && o.material) {
          o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
        }
      });
    }
    model.traverse((o) => {
      if (o.isCamera || o.isLight) o.visible = false;
      // Скрыть запечённые ноды из спека (лишние щиты/мечи у врага).
      if (vis?.hide?.includes(o.name)) o.visible = false;
    });
    const height = actorHeightM(a);
    model.scale.setScalar((height / cfg.heightM) * cfg.scale * (vis?.scaleMul ?? 1));
    model.rotation.y = cfg.yaw;
    group.add(model);
    // Тинт врага: клонируем материалы (шаблон общий!) и умножаем цвет текстуры.
    if (vis?.tint) {
      const tint = new THREE.Color(vis.tint);
      const tintOne = (m) => { const c = m.clone(); if (c.color) c.color.multiply(tint); return c; };
      model.traverse((o) => {
        if (o.isMesh && o.material) {
          o.material = Array.isArray(o.material)
            ? o.material.map(tintOne)
            : tintOne(o.material);
        }
      });
    }
    model.updateMatrixWorld(true);
    const footBox = new THREE.Box3().setFromObject(model);
    model.position.y = -footBox.min.y;

    // Рука/слот под аксессуары (лук лучника из enemyAccessories).
    let handR = null, weaponSlot = null;
    model.traverse((o) => {
      const n = (o.name || '').replace(/^mixamorig:/, '').toLowerCase();
      if (!handR && ['hand.r', 'hand_r', 'palm.r', 'palm_r', 'righthand'].includes(n)) handR = o;
      if (vis?.weaponSlot && (o.name || '') === vis.weaponSlot) weaponSlot = o;
    });

    const mixer = new THREE.AnimationMixer(model);
    const anims = tpl.animations;
    const clips = {
      idle: findAnimation(anims, HERO_ANIM_NAMES.idle),
      walk: findAnimation(anims, HERO_ANIM_NAMES.walk),
      attack: findAnimation(anims, HERO_ANIM_NAMES.attack),
    };
    const actions = {};
    for (const [key, clip] of Object.entries(clips)) {
      if (!clip) continue;
      const action = mixer.clipAction(clip);
      if (key === 'attack') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      actions[key] = action;
    }
    if (actions.idle) actions.idle.play();
    if (a.isPlayer && typeof console !== 'undefined' && console.debug) {
      console.debug('Hero clips:', Object.fromEntries(
        Object.entries(actions).map(([k, a]) => [k, a.getClip().name]),
      ));
    }

    const box = new THREE.Box3().setFromObject(model);
    const barY = box.max.y + height * 0.04;

    const hp = new THREE.Mesh(
      new THREE.BoxGeometry(ACTOR_RIG_REF_M * 0.26, ACTOR_RIG_REF_M * 0.035, ACTOR_RIG_REF_M * 0.045),
      // Unlit (Basic): полоска не отбрасывает тень (_applyShadowFlags пропускает
      // isMeshBasicMaterial) и не затемняется светом (решение юзера 2026-11-29).
      new THREE.MeshBasicMaterial({ color: 0x5fd35f }),
    );
    hp.position.y = barY;
    hp.visible = this._hpBars !== false; // хоткей H
    group.add(hp);
    const ring = new THREE.Mesh(
      this._geos.ring,
      new THREE.MeshLambertMaterial({ color: 0xffe28a }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.03;
    group.add(ring);

    group.userData.modelKind = 'heroGltf';
    group.userData.isPlayer = !!a.isPlayer;
    group.userData.model = model;
    group.userData.mixer = mixer;
    group.userData.animActions = actions;
    group.userData.animState = actions.idle ? 'idle' : null;
    group.userData.walkSpeed = cfg.walkSpeed;
    group.userData.body = model;
    group.userData.hp = hp;
    group.userData.ring = ring;
    group.userData.cell = { x: a.x, y: a.y };
    group.userData.key = a.id ?? `${a.x},${a.y},${a.name}`;
    group.userData.meshes = [];
    model.traverse((o) => { if (o.isMesh) group.userData.meshes.push(o); });
    group.userData.handR = handR;
    group.userData.weaponSlot = weaponSlot;
    group.userData.visualModelId = vis?.modelId ?? null;
    return group;
  }

  _updateHeroGltfAnim(group, walking, act, dt) {
    const { mixer, animActions } = group.userData;
    if (!mixer || !animActions) return;
    const delta = Math.max(0, dt || 0.016);
    mixer.update(delta);
    const now = Date.now();
    const attackUntil = group.userData.attackUntil || 0;
    const playingAttack = attackUntil > 0 && now < attackUntil;

    const walkSpeed = group.userData.walkSpeed || 1.55;
    let next = walking ? 'walk' : 'idle';
    const wantAttack = !walking && act > 0.25 && animActions.attack;
    if (wantAttack) next = 'attack';

    if (playingAttack && next === 'attack') return;

    if (next === 'attack') {
      const { animState } = group.userData;
      if (animState !== 'attack' || now >= attackUntil) {
        const to = animActions.attack;
        const from = animState ? animActions[animState] : null;
        if (from && from !== to) from.fadeOut(0.08);
        const speed = 1.35;
        to.reset().setEffectiveTimeScale(speed).fadeIn(0.08).play();
        group.userData.animState = 'attack';
        group.userData.attackUntil = now + (to.getClip().duration / speed) * 1000;
      }
      return;
    }

    if (attackUntil && now >= attackUntil) group.userData.attackUntil = 0;
    if (!animActions[next]) return;
    const { animState } = group.userData;
    if (animState === 'walk' && animActions.walk) {
      animActions.walk.setEffectiveTimeScale(walkSpeed);
    }
    if (next === animState) return;
    const to = animActions[next];
    const from = animState ? animActions[animState] : null;
    const speed = next === 'walk' ? walkSpeed : 1;
    to.reset().setEffectiveTimeScale(speed).fadeIn(0.1).play();
    if (from && from !== to) from.fadeOut(0.1);
    group.userData.animState = next;
  }

  _setActorHurtTint(group, hurt, baseHex) {
    if (group.userData.modelKind === 'heroGltf') {
      for (const m of group.userData.meshes || []) {
        if (!m.material) continue;
        if (hurt) {
          m.material.emissive?.set('#ff3300');
          if (m.material.emissiveIntensity != null) m.material.emissiveIntensity = 0.45;
        } else {
          m.material.emissive?.set('#000000');
          if (m.material.emissiveIntensity != null) m.material.emissiveIntensity = 0;
        }
      }
      return;
    }
    group.userData.body?.material?.color?.set(hurt ? '#ff6b6b' : (baseHex || '#dddddd'));
    group.userData.body?.material?.emissive?.set(hurt ? '#ff3300' : '#000000');
  }

  _attachActorBasics(group, a, body, headY, barY) {
    const hp = new THREE.Mesh(
      new THREE.BoxGeometry(ACTOR_RIG_REF_M * 0.26, ACTOR_RIG_REF_M * 0.035, ACTOR_RIG_REF_M * 0.045),
      // Unlit (Basic): не кастует тень и не затемняется (см. heroGltf-ветку).
      new THREE.MeshBasicMaterial({ color: 0x5fd35f }),
    );
    hp.position.y = barY;
    hp.visible = this._hpBars !== false; // хоткей H
    group.add(hp);
    const ring = new THREE.Mesh(
      this._geos.ring,
      new THREE.MeshLambertMaterial({ color: a.isPlayer ? 0xffe28a : 0x5dff9a }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.03;
    ring.visible = !!a.isPlayer || !!a.isAlly;
    group.add(ring);
    group.userData.body = body;
    group.userData.hp = hp;
    group.userData.ring = ring;
    group.userData.cell = { x: a.x, y: a.y };
    group.userData.key = a.id ?? `${a.x},${a.y},${a.name}`;
    group.userData.isPlayer = !!a.isPlayer;
    if (headY != null) group.userData.headRestY = headY;
    return group;
  }

  _jointBall(r, color) {
    return new THREE.Mesh(
      new THREE.SphereGeometry(r, 8, 6),
      new THREE.MeshLambertMaterial({ color }),
    );
  }

  _makeHumanoidActor(a) {
    const group = new THREE.Group();
    const isGoblin = a.template === 'goblin';
    const H = actorHeightM(a);
    const ref = ACTOR_RIG_REF_M;
    group.scale.setScalar(H / ref);

    // У гоблинов ноги заметно короче при том же росте.
    const legLen = ref * (isGoblin ? 0.34 : 0.48);
    const legSpread = ref * (isGoblin ? 0.1 : 0.09);
    const bodyRadius = ref * (isGoblin ? 0.085 : 0.08);
    const bodyCyl = ref * (isGoblin ? 0.2 : 0.22);
    const torsoH = bodyRadius * 2 + bodyCyl;
    const jointR = ref * 0.058;
    const hipY = legLen + jointR;
    const shoulderY = hipY + torsoH - bodyRadius * 0.55;
    const armLen = ref * 0.26;
    // Плечи у поверхности капсулы, не в воздухе по бокам.
    const armSpread = bodyRadius * 1.08;
    const armHangAngle = 0.22; // низ руки наружу от торса (знак rotation.z разный слева/справа)
    const headY = hipY + torsoH + bodyRadius * 0.65;
    const headR = ref * (isGoblin ? 0.09 : 0.075);
    const barY = headY + headR + ref * 0.05;
    const col = hexColor(a.color || '#dddddd');
    const jointCol = isGoblin ? col : new THREE.Color(col).multiplyScalar(0.82);

    const legGeo = new THREE.CylinderGeometry(ref * 0.045, ref * 0.05, legLen, 6);
    const legMat = new THREE.MeshLambertMaterial({ color: isGoblin ? 0x3d5038 : 0x2a2a3a });

    const hipL = new THREE.Group();
    hipL.position.set(-legSpread, hipY, ref * 0.02);
    hipL.add(this._jointBall(jointR, jointCol));
    const legL = new THREE.Mesh(legGeo, legMat);
    legL.position.y = -jointR - legLen / 2;
    hipL.add(legL);

    const hipR = new THREE.Group();
    hipR.position.set(legSpread, hipY, ref * 0.02);
    hipR.add(this._jointBall(jointR, jointCol));
    const legR = new THREE.Mesh(legGeo, legMat);
    legR.position.y = -jointR - legLen / 2;
    hipR.add(legR);
    group.add(hipL, hipR);

    const pelvis = new THREE.Mesh(
      new THREE.BoxGeometry(legSpread * 2.35, ref * 0.09, ref * 0.13),
      new THREE.MeshLambertMaterial({ color: isGoblin ? col : 0x3a3a48 }),
    );
    const pelvisRestY = hipY - ref * 0.02;
    pelvis.position.set(0, pelvisRestY, ref * 0.02);
    group.add(pelvis);

    const torso = new THREE.Group();
    torso.position.y = hipY;
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(bodyRadius, bodyCyl, 4, 8),
      new THREE.MeshLambertMaterial({ color: col, emissive: 0x000000 }),
    );
    body.position.y = torsoH / 2;
    torso.add(body);

    const armGeo = new THREE.CylinderGeometry(ref * 0.026, ref * 0.029, armLen, 6);
    const armMat = new THREE.MeshLambertMaterial({ color: col });
    const shoulderLocalY = shoulderY - hipY;
    const shL = new THREE.Group();
    shL.position.set(-armSpread, shoulderLocalY, ref * 0.02);
    shL.rotation.z = -armHangAngle;
    shL.add(this._jointBall(jointR * 1.08, jointCol));
    const armL = new THREE.Mesh(armGeo, armMat);
    armL.position.set(-ref * 0.015, -jointR - armLen / 2, 0);
    shL.add(armL);
    const shR = new THREE.Group();
    shR.position.set(armSpread, shoulderLocalY, ref * 0.02);
    shR.rotation.z = armHangAngle;
    shR.add(this._jointBall(jointR * 1.08, jointCol));
    const armR = new THREE.Mesh(armGeo, armMat);
    armR.position.set(ref * 0.015, -jointR - armLen / 2, 0);
    shR.add(armR);
    torso.add(shL, shR);

    const headLocalY = shoulderY - hipY + bodyRadius * 0.85;
    const headGroup = new THREE.Group();
    headGroup.position.y = headLocalY;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(headR, 12, 10),
      new THREE.MeshLambertMaterial({ color: col }),
    );
    headGroup.add(head);
    if (isGoblin) {
      const earMat = new THREE.MeshLambertMaterial({ color: col });
      for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(headR * 0.38, headR * 0.95, 4), earMat);
        ear.position.set(side * headR * 1.02, headR * 0.15, 0);
        ear.rotation.z = side * 0.65;
        ear.rotation.x = -0.25;
        headGroup.add(ear);
      }
    }
    torso.add(headGroup);
    group.add(torso);

    this._attachActorBasics(group, a, body, headY, barY);
    group.userData.head = headGroup;
    group.userData.headRestLocalY = headLocalY;
    group.userData.legs = [hipL, hipR];
    group.userData.arms = [shL, shR];
    group.userData.torso = torso;
    group.userData.hipY = hipY;
    group.userData.pelvis = pelvis;
    group.userData.pelvisRestY = pelvisRestY;
    group.userData.modelKind = 'humanoid';
    return group;
  }

  _makeSlimeActor(a) {
    const group = new THREE.Group();
    const H = actorHeightM(a);
    const r = H * 0.45;
    const col = hexColor(a.color || '#6abf8a');
    const blob = new THREE.Mesh(
      new THREE.SphereGeometry(r, 14, 12),
      new THREE.MeshLambertMaterial({ color: col, emissive: col, emissiveIntensity: 0.08 }),
    );
    const blobRestY = r * 0.82;
    blob.position.y = blobRestY;
    blob.scale.set(1.15, 0.75, 1.15);
    group.add(blob);
    const barY = H * 0.95;
    this._attachActorBasics(group, a, blob, null, barY);
    group.userData.blob = blob;
    group.userData.blobRestY = blobRestY;
    group.userData.blobBaseScale = { x: 1.15, y: 0.75, z: 1.15 };
    group.userData.modelKind = 'slime';
    return group;
  }

  _makeElementalActor(a) {
    const group = new THREE.Group();
    const H = actorHeightM(a);
    const ref = ACTOR_RIG_REF_M;
    group.scale.setScalar(H / ref);
    const t = a.template || 'fire_elemental';
    const col = hexColor(a.color || '#ff6a2b');
    const core = new THREE.Group();
    const coreRestY = ref * 0.42;
    core.position.y = coreRestY;

    if (t.includes('fire')) {
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(ref * 0.12, 10, 8),
        new THREE.MeshLambertMaterial({ color: col, emissive: col, emissiveIntensity: 0.65 }),
      );
      core.add(orb);
      for (let i = 0; i < 4; i++) {
        const flame = new THREE.Mesh(
          new THREE.ConeGeometry(ref * 0.09, ref * 0.38, 5),
          new THREE.MeshLambertMaterial({ color: col, emissive: '#ffb347', emissiveIntensity: 0.4 }),
        );
        const ang = (i / 4) * Math.PI * 2;
        flame.position.set(Math.cos(ang) * ref * 0.16, ref * 0.22, Math.sin(ang) * ref * 0.16);
        core.add(flame);
      }
      group.userData.spin = 1.6;
    } else if (t.includes('water')) {
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(ref * 0.2, 12, 10),
        new THREE.MeshLambertMaterial({ color: col, emissive: '#8fd0ff', emissiveIntensity: 0.25, transparent: true, opacity: 0.88 }),
      );
      core.add(orb);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(ref * 0.26, ref * 0.04, 6, 16),
        new THREE.MeshLambertMaterial({ color: '#8fd0ff' }),
      );
      ring.rotation.x = Math.PI / 2;
      core.add(ring);
      group.userData.spin = 0.7;
    } else {
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(ref * 0.16, 10, 8),
        new THREE.MeshLambertMaterial({ color: col, emissive: col, emissiveIntensity: 0.35, transparent: true, opacity: 0.75 }),
      );
      core.add(orb);
      for (let i = 0; i < 3; i++) {
        const puff = new THREE.Mesh(
          new THREE.SphereGeometry(ref * 0.1, 8, 6),
          new THREE.MeshLambertMaterial({ color: col, transparent: true, opacity: 0.5 }),
        );
        puff.position.set((i - 1) * ref * 0.18, ref * 0.2, 0);
        core.add(puff);
      }
      group.userData.spin = 1.1;
    }
    group.add(core);
    const barY = ref * 0.98;
    this._attachActorBasics(group, a, core.children[0], null, barY);
    group.userData.core = core;
    group.userData.coreRestY = coreRestY;
    group.userData.modelKind = 'elemental';
    return group;
  }

  /** Разрез пропа (этап 2): ВЕРХНЯЯ половина улетает обломками от верха культи. */
  _spawnCutDebris(x, y, topM) {
    if (!this._debris) {
      this._debris = new DebrisSystem();
      this._debris.attach(this.scene);
    }
    const p = this.cellPos(x, y, 0);
    const g = getSmoothGrid(this.world);
    const baseY = g ? (renderedSurfaceY(g, x, y) ?? 0.05) : 0.05;
    this._debris.spawnBurst(p.x, p.z, baseY + topM, { count: 10, power: 0.8 });
  }

  /** Обломки взрыва бочки (свободные тела, cannon-es). */
  _spawnExplosionDebris(x, y) {
    if (!this._debris) {
      this._debris = new DebrisSystem();
      this._debris.attach(this.scene);
    }
    const p = this.cellPos(x, y, 0);
    // База снопа — сглаженная поверхность в клетке взрыва (рельеф), не плоскость.
    const g = getSmoothGrid(this.world);
    const baseY = g ? (renderedSurfaceY(g, x, y) ?? 0.05) : 0.05;
    this._debris.spawnBurst(p.x, p.z, baseY + 0.5, { count: 16 });
  }

  _syncFx(state, time) {
    this._clearFx();
    for (const e of state.effects || []) {
      // Свободный мир ч.1: boom с seq = факт взрыва бочки → сноп обломков.
      if (e.seq && !this._debrisSeenSeq) { this._debrisSeenSeq = new Set(); }
      if (e.seq && !this._debrisSeenSeq.has(e.seq)) {
        this._debrisSeenSeq.add(e.seq);
        try {
          if (e.kind === 'cut') this._spawnCutDebris(e.x, e.y, e.topM || 0.4); // этап 2
          else this._spawnExplosionDebris(e.x, e.y);
        } catch (err) { console.error(err); }
      }
      if (e.kind === 'burst' || e.kind === 'boom') {
        const mesh = new THREE.Mesh(
          this._geos.sphere,
          new THREE.MeshLambertMaterial({
            color: hexColor(e.color || '#ffb347'),
            transparent: true,
            opacity: Math.max(0, e.life) * 0.55,
          }),
        );
        const p = this.cellPos(e.x, e.y, e.z ?? 0.4);
        mesh.position.copy(p);
        // PR10: взрыв заклинания дорастает РОВНО до радиуса правила (Geo.R, м;
        // сфера-заготовка 0.18 м) — визуал = зона урона; combo-«boom» — как было.
        const s = e.kind === 'burst'
          ? ((e.radius || 1) / 0.18) * Math.min(1, 0.15 + (1 - e.life) / 0.6)
          : (e.radius || 1) * (1.4 - e.life);
        mesh.scale.setScalar(Math.max(0.2, s));
        this.fx.add(mesh);
      } else if (e.kind === 'beam') {
        const a = this.cellPos(e.x, e.y, e.z ?? 0.5);
        const b = this.cellPos(e.tx, e.ty, e.tz ?? e.z ?? 0.5);
        const dir = b.clone().sub(a);
        const len = dir.length();
        const mesh = new THREE.Mesh(
          new THREE.CylinderGeometry(0.05, 0.05, Math.max(0.1, len), 5),
          new THREE.MeshLambertMaterial({ color: hexColor(e.color || '#fff'), emissive: hexColor(e.color || '#fff'), emissiveIntensity: 0.3 }),
        );
        mesh.position.copy(a).addScaledVector(dir, 0.5);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        mesh.userData.disposeGeo = true;
        this.fx.add(mesh);
      } else if (e.kind === 'shot' && e.el === 'fire') {
        // Огненный шар: пульсирующая эмиссивная сфера (взрыв рисует 'burst' по прибытии).
        const mesh = new THREE.Mesh(
          this._geos.sphere,
          new THREE.MeshLambertMaterial({
            color: hexColor(e.color || '#ff8c3a'),
            emissive: hexColor(e.color || '#ff8c3a'),
            emissiveIntensity: 0.6,
            transparent: true,
            opacity: 0.92,
          }),
        );
        mesh.position.copy(this.cellPos(e.x, e.y, e.z ?? 0.55));
        mesh.scale.setScalar(0.2 + Math.sin(time * 18) * 0.025);
        this.fx.add(mesh);
      } else if (e.kind === 'shot') {
        // Нож: тонкий прямоугольный лезвие + рукоять. Лёгкий эмиссив.
        const group = new THREE.Group();
        const bladeLen = 0.45, bladeW = 0.06, bladeT = 0.015;
        const handleLen = 0.18, handleR = 0.035;

        const blade = new THREE.Mesh(
          new THREE.BoxGeometry(bladeW, bladeT, bladeLen),
          new THREE.MeshLambertMaterial({
            color: hexColor(e.color || '#e8e8e8'),
            emissive: hexColor(e.color || '#fff'),
            emissiveIntensity: 0.3,
          }),
        );
        blade.position.set(0, 0, -bladeLen / 2);
        group.add(blade);

        const handle = new THREE.Mesh(
          new THREE.CylinderGeometry(handleR, handleR, handleLen, 6),
          new THREE.MeshLambertMaterial({ color: '#3a2a1a' }),
        );
        handle.position.set(0, 0, handleLen / 2);
        group.add(handle);

        group.position.copy(this.cellPos(e.x, e.y, e.z ?? 0.55));
        // Ориентируем к цели: Z лезвия по направлению полёта, если задан e.tx/e.ty.
        if (e.tx !== undefined && e.ty !== undefined) {
          const from = this.cellPos(e.x, e.y, e.z ?? 0.55);
          const to = this.cellPos(e.tx, e.ty, e.tz ?? e.z ?? 0.55);
          const dir = to.clone().sub(from).normalize();
          group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir);
        }
        this.fx.add(group);
      } else if (e.kind === 'death') {
        for (let i = 0; i < 5; i++) {
          const bit = new THREE.Mesh(
            this._geos.head,
            new THREE.MeshLambertMaterial({ color: hexColor(e.color || '#fff') }),
          );
          const ang = (i / 5) * Math.PI * 2 + time;
          const p = this.cellPos(e.x, e.y, 0.4);
          bit.position.set(p.x + Math.cos(ang) * (1 - e.life), p.y, p.z + Math.sin(ang) * (1 - e.life));
          bit.scale.setScalar(0.35 * e.life);
          this.fx.add(bit);
        }
      }
    }
    for (const c of state.comboFlash || []) {
      const ring = new THREE.Mesh(
        this._geos.ring,
        new THREE.MeshLambertMaterial({ color: hexColor(c.color || '#fff') }),
      );
      ring.rotation.x = Math.PI / 2;
      const p = this.cellPos(c.x, c.y, 0.2);
      ring.position.copy(p);
      ring.scale.setScalar(1.2 + (1 - c.life) * 1.5);
      this.fx.add(ring);
    }
    this._syncFloats(state.floats || []);
  }

  _clearFx() {
    while (this.fx.children.length) {
      const child = this.fx.children.pop();
      if (child.userData.disposeGeo) child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
  }

  _syncFloats(floats) {
    if (typeof document === 'undefined') return;
    const keep = new Set();
    floats.forEach((f, i) => {
      const id = f.id ?? i;
      keep.add(id);
      let sprite = this._floats.get(id);
      if (!sprite || sprite.userData.text !== f.text) {
        sprite = this._textSprite(f.text, this._elementSpec(f.el)?.color || '#ffffff');
        sprite.userData.text = f.text;
        this.scene.add(sprite);
        this._floats.set(id, sprite);
      }
      const p = this.cellPos(f.x, f.y, 0.9 + (f.rise || 0));
      sprite.position.copy(p);
      sprite.material.opacity = Math.max(0, Math.min(1, f.life * 1.4));
    });
    for (const [i, sprite] of this._floats) {
      if (!keep.has(i)) {
        this.scene.remove(sprite);
        sprite.material.map?.dispose();
        sprite.material.dispose();
        this._floats.delete(i);
      }
    }
  }

  _disposeFloats() {
    for (const sprite of this._floats.values()) {
      this.scene.remove(sprite);
      sprite.material.map?.dispose();
      sprite.material.dispose();
    }
    this._floats.clear();
  }

  /**
   * Текстовый спрайт без горизонтальной обрезки: холст по ширине текста
   * (js/labelLayout.js), длинные строки переносятся по « · », « → », «, ».
   * Раньше холст был фиксированные 256 px — длинные подписи резались.
   * Плотность пикселей (px на метр по X/Y) — как была: короткие подписи
   * выглядят прежне. Нижняя строка — в точке спрайта, лишние растут вверх.
   */
  _textSprite(text, color, { maxW = Infinity, unitX = 256 / 0.9, unitY = 84 / 0.45 } = {}) {
    const FONT = 'bold 36px sans-serif';
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.font = FONT;
    const L = layoutLabel(text, (s) => ctx.measureText(s).width, { maxW, pad: 12, lineH: 44, padY: 20 });
    canvas.width = Math.min(4096, Math.max(2, L.width));
    canvas.height = Math.max(2, L.height);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = FONT; // смена размера холста сбрасывает состояние контекста
    ctx.textAlign = 'center';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.fillStyle = color;
    L.lines.forEach((line, i) => {
      const y = L.padY + i * L.lineH + 22; // базовая линия, как прежние 42 px при одной строке
      ctx.strokeText(line, canvas.width / 2, y);
      ctx.fillText(line, canvas.width / 2, y);
    });
    const tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter; // NPOT-ширина: без мип-карт
    tex.generateMipmaps = false;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(canvas.width / unitX, canvas.height / unitY, 1);
    sprite.center.set(0.5, (L.padY + L.lineH / 2) / canvas.height); // нижняя строка — в точке
    return sprite;
  }

  _syncLabel(text, hover, placement, hoverRingY, actors) {
    if (!text || !hover || typeof document === 'undefined') {
      if (this._label) this._label.visible = false;
      return;
    }
    if (!this._label || this._label.userData.text !== text) {
      if (this._label) {
        this.scene.remove(this._label);
        this._label.material.map?.dispose();
        this._label.material.dispose();
      }
      // Подпись курсора: прежняя плотность (1.6×0.5 м на 256×84 px), ширина —
      // по тексту, перенос строк шире ~6 м (960 px), без обрезки по бокам.
      this._label = this._textSprite(text, '#ffffff', { maxW: 960, unitX: 256 / 1.6, unitY: 84 / 0.5 });
      this._label.userData.text = text;
      this._label.renderOrder = 10;
      this.scene.add(this._label);
    }
    const anchor = this._labelAnchorPos(hover, actors);
    if (anchor) {
      this._label.position.copy(anchor);
    } else if (this.labelAtTileCenter) {
      const top = tileHeight(this.world.get(hover.x, hover.y));
      this._label.position.copy(this.cellPos(hover.x, hover.y, top + 0.55));
    } else {
      const lx = placement?.hx ?? hover.fx ?? hover.x;
      const ly = placement?.hy ?? hover.fy ?? hover.y;
      const y = (hoverRingY ?? walkRibbonHeight(this.world.get(hover.x, hover.y)) + 0.1) + 0.35;
      this._label.position.copy(this.cellPos(lx, ly, y));
    }
    this._label.visible = true;
    this._label.material.opacity = 1;
  }

  /** Подпись над объектом/врагом при прямом попадании луча, не над кольцом курсора. */
  _labelAnchorPos(hover, actors) {
    if (!hover?.pickDirect || hover.kind === 'ground') return null;
    if (hover.kind === 'actor') {
      const list = actors || [];
      const onCell = list.filter((a) => !a.isDead && a.x === hover.x && a.y === hover.y);
      const a = onCell.find((x) => !x.isPlayer) || onCell[0];
      if (!a) return this.cellPos(hover.x, hover.y, 1.1);
      const rp = a.renderPos?.() || { x: a.x, y: a.y, z: a.z || 0 };
      return this.cellPos(rp.x, rp.y, actorHeightM(a) + (rp.z || 0) + 0.38);
    }
    const cell = this.world.get(hover.x, hover.y);
    const tile = this._tileAtCell(hover.x, hover.y);
    if (hover.kind === 'prop' || (tile?.jumpable && hover.pickDirect)) {
      const y = (tile ? platformSurfaceM(tile) : FLOOR_TOP_M) + 0.42;
      return this.cellPos(hover.x, hover.y, y);
    }
    if (hover.kind === 'wall' || hover.kind === 'slab') {
      const top = tileHeight(cell);
      return this.cellPos(hover.x, hover.y, top + 0.55);
    }
    return null;
  }

  renderFrame() {
    if (this.renderer) this.renderer.render(this.scene, this.camera);
    // Живой отчёт отладки теней — обновление раз в ~20 кадров.
    if (this._shadowDebug && this._shadowReportEl) {
      this._shadowFrame = (this._shadowFrame || 0) + 1;
      if (this._shadowFrame % 20 === 0) this._shadowReportEl.textContent = this._shadowReportText();
    }
    // Живой отчёт отладки ховера (админка) — тот же ритм.
    if (this._hoverDebug && this._hoverReportEl) {
      this._hoverFrame = (this._hoverFrame || 0) + 1;
      if (this._hoverFrame % 20 === 0) this._hoverReportEl.textContent = this._hoverReportText();
    }
  }
}
