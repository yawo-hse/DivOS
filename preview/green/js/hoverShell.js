// SHELL-ХОВЕР (#224, эксперимент «сферическая оболочка»).
//
// Парадигма: маркер = все точки ВИДИМОЙ поверхности сцены в сферической
// оболочке r1 ≤ |p − c| ≤ r2 вокруг точки попадания луча указателя c.
// Кольцо/диск/обтекание — свойства предиката, а не геометрии.
//
// РЕНДЕР (дев-фидбек 88: «кусочки», «белый как серый»): точки проходов
// соединяются в НЕПРЕРЫВНУЮ TRIANGLE-СЕТКУ (ячейка = 2 треугольника по 3-4
// углам) — гладкая лента, интерполяция полей между точками, почти идеальный
// круг как у марша. СМЕШЕНИЕ — обычное premultiplied-over (без MAX-уравнения:
// на светлом фоне max «побеждался» фоном и белый выглядел серым, серый был
// невидим). Перекрытий нет — сетка непрерывна, двойного смешения тоже.
//
// ПРОХОДЫ:
// 1) ЭКРАННЫЙ СЛЕД (основной): сетка K×K лучей по проекции оболочки;
//    фолбэк плоскости земли — паритет с pick (за краем доски маркер есть);
//    охват расширен по проекции взгляда на касательную плоскость поверхности
//    (след на плоскости — эллипс ×1/sin).
// 2) ПОВЕРХНОСТНЫЙ (скользящий ракурс |n·view| < GRAZE ИЛИ СТРАХОВКА «()»):
//    сетка K2×K2 в касательной плоскости грани, лучи вдоль −n. Гибрид:
//    если у экранного прохода есть пустые азимутальные сектора («()» на
//    средних ракурсах — дев-фидбек 88), поверхностный проход ДОБАВЛЯЕТ свой
//    полный кольцевой меш (честно: лучи ловят реальные окна/дыры).
//
// Честная видимость (решение юзера): за гребнем/объектом разрыв.
// Приёмка: test/hover5.test.mjs (46+), tools/hover-bug-gallery-shell.mjs.
import * as THREE from './vendor/three.module.js';
import { OVERLAY_ORDER, OVERLAY_POLYGON_OFFSET } from './boardGeom.js?v=dev-green-202';
import { tuneValue } from './tuning.js';

const K = 26;                    // лучей по стороне экранной сетки (676 ≤ 700)
const K2 = 20;                   // сетка поверхностного прохода
// Радиусы/сглаживание — общие с маршем (живые из реестра настроек).
const R_IN = () => tuneValue('visual.hover.inner');
const R_OUT = () => tuneValue('visual.hover.outer');
const AA = () => tuneValue('visual.hover.aa');
const FILL_FADE0 = () => tuneValue('visual.hover.fillFade0');
const FILL_FADE1 = () => tuneValue('visual.hover.fillFade1');
const REBUILD_SHIFT = () => tuneValue('visual.hoverShell.rebuildShift');
const CAM_SHIFT = () => tuneValue('visual.hoverShell.rebuildShift');
const GRAZE = () => tuneValue('visual.hoverShell.graze');
const SURF_LIFT = () => tuneValue('visual.hoverShell.surfLift');
const MAX_RAYS = 700;            // лимит лучей ЭКРАННОГО прохода (приёмка)
const MAX_RAYS_TOTAL = 1500;     // честный максимум: 676 экран + 400 сурфас + 400 видимость (п.5 аудита)
// РАДИАЛЬНЫЙ ПРОХОД (дев-фидбек 89: «идеально круглое кольцо без пикселей»):
// горизонтальные поверхности (пол/склоны/крыши) строятся КАК У МАРША —
// кольца × N_A направлений, полоса = SDF по радиусу в шейдере (кромка —
// точные дуги, не хорды квадрата сетки). Лучи честные (_hoverSurfRay).
const N_A = 72;                  // направлений по азимуту (= марш)
const RADIAL_RINGS = [0.21, 0.35, 0.39, 0.43, 0.57]; // кольца (= марш #223)
const RADIAL_MIN_UP = () => tuneValue('visual.hoverShell.radialMinUp');
const RADIAL_RAYS_CAP = 750;     // 360 down + 360 видимость — контракт теста «пол»

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class HoverShell {
  /** @param bv BoardView — нужны camera, _hoverSurfRay, _ground. */
  constructor(bv) {
    this.bv = bv;
    this.enabled = false;
    this._lastC = null;
    this._lastCamPos = null;
    this._maxVerts = K * K + K2 * K2;
    this._pos = new Float32Array(this._maxVerts * 3);
    this._band = new Float32Array(this._maxVerts);
    this._fill = new Float32Array(this._maxVerts);
    this._alpha = new Float32Array(this._maxVerts);
    // Радиус вершины (радиальный проход) или −1 (экранный/поверхностный —
    // поля уже посчитаны). По vR шейдер рисует полосу SDF-ом — точные дуги.
    this._r = new Float32Array(this._maxVerts).fill(-1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this._pos, 3));
    geo.setAttribute('aBand', new THREE.BufferAttribute(this._band, 1));
    geo.setAttribute('aFill', new THREE.BufferAttribute(this._fill, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this._alpha, 1));
    geo.setAttribute('aR', new THREE.BufferAttribute(this._r, 1));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(this._maxVerts * 9), 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    // Premultiplied-over: белый = ЧИСТЫЙ белый на любом фоне (урок 88:
    // MAX-уравнение побеждалось светлым фоном — белый выглядел серым,
    // серый был невидим). Перекрытий нет — mesh-сетка непрерывна.
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffffff) },
        uOpacity: { value: tuneValue('visual.hoverShell.opacity') },
        uRIn: { value: R_IN() },
        uROut: { value: R_OUT() },
        uAA: { value: AA() },
        uF0: { value: FILL_FADE0() },
        uF1: { value: FILL_FADE1() },
      },
      vertexShader: `
        attribute float aBand;
        attribute float aFill;
        attribute float aAlpha;
        attribute float aR;
        varying float vB;
        varying float vF;
        varying float vA;
        varying float vR;
        void main() {
          vB = aBand; vF = aFill; vA = aAlpha; vR = aR;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vB;
        varying float vF;
        varying float vA;
        varying float vR;
        // Радиальный проход (vR >= 0): полоса = SDF по РАДИУСУ — идеально
        // круглые кромки (интерполированный радиус между спицами ≈ точный,
        // 72 направления дают провисание хорды < 0.5 мм на r=0.43).
        uniform float uRIn;
        uniform float uROut;
        uniform float uAA;
        uniform float uF0;
        uniform float uF1;
        void main() {
          float band = vB;
          float fill = vF;
          if (vR >= 0.0) {
            band = smoothstep(uRIn - uAA, uRIn + uAA, vR) * (1.0 - smoothstep(uROut - uAA, uROut + uAA, vR));
            fill = 1.0 - smoothstep(uF0, uF1, vR);
          }
          float a = uOpacity * vA * max(band, fill * 0.6);
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor * a, a);
        }`,
      transparent: true,
      // Честная окклюзия (отзыв юзера: «ховер виден поверх персонажа»):
      // маркер прячется за актёрами/стенами; polygonOffset против цфайта
      // с поверхностью, на которую лента легла ВПЛОТНУЮ (фасад, пол).
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: OVERLAY_POLYGON_OFFSET.factor,
      polygonOffsetUnits: OVERLAY_POLYGON_OFFSET.units,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,            // premultiplied
      blendDst: THREE.OneMinusSrcAlphaFactor,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.renderOrder = OVERLAY_ORDER.hoverShell;
    this.mesh.raycast = () => {};
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // Точки последнего ребилда (метрики тестов/галереи).
    this.grid = [];
    this.info = null;
  }

  setColor(hex) {
    this.mat.uniforms.uColor.value.setHex(hex);
  }

  hide() {
    this.mesh.visible = false;
    this.info = null;
  }

  /** Тумблер админки. */
  setEnabled(on) {
    this.enabled = !!on;
    if (!on) this.hide();
    try { localStorage.setItem('divosHoverShell', on ? '1' : '0'); } catch { /* storage может быть закрыт */ }
  }

  _cameraMoved(camPos) {
    if (!this._lastCamPos) return true;
    return camPos.distanceTo(this._lastCamPos) > CAM_SHIFT();
  }

  /** Поля полосы/заливки + затухание касательности. */
  _fields(d, normal, viewDir) {
    const rIn = R_IN(), rOut = R_OUT(), aa = AA();
    const gBand = smoothstep(rIn - aa, rIn + aa, d) * (1 - smoothstep(rOut - aa, rOut + aa, d));
    const gFill = 1 - smoothstep(FILL_FADE0(), FILL_FADE1(), d);
    const grazing = Math.abs(normal.dot(viewDir));
    const fade = 0.5 + 0.5 * Math.min(1, grazing / 0.2);
    return { gBand, gFill, fade };
  }

  /** Точки грида (с полями) в буферы вершин; offset — старт пула. */
  _gridToVerts(hits, kk, offset) {
    let vn = offset;
    const vmap = new Int32Array(kk * kk).fill(-1);
    for (let q = 0; q < kk * kk; q++) {
      const h = hits[q];
      if (!h) continue;
      vmap[q] = vn;
      this._pos[vn * 3] = h.p.x;
      this._pos[vn * 3 + 1] = h.p.y;
      this._pos[vn * 3 + 2] = h.p.z;
      this._band[vn] = h.gBand;
      this._fill[vn] = h.gFill;
      this._alpha[vn] = h.fade;
      this._r[vn] = (h.r != null) ? h.r : -1;
      vn++;
    }
    return { vmap, vn };
  }

  /** Треугольники сетки: ячейка = 2 трис по 3-4 непустым углам. */
  _gridToIdx(vmap, kk, idxArr) {
    for (let j = 0; j + 1 < kk; j++) {
      for (let i = 0; i + 1 < kk; i++) {
        const a = vmap[j * kk + i];
        const b = vmap[j * kk + i + 1];
        const c = vmap[(j + 1) * kk + i];
        const d = vmap[(j + 1) * kk + i + 1];
        if (a >= 0 && c >= 0 && d >= 0) idxArr.push(a, c, d);
        if (a >= 0 && d >= 0 && b >= 0) idxArr.push(a, d, b);
      }
    }
  }

  /** ЭКРАННЫЙ СЛЕД: сетка K×K лучей по проекции оболочки (+фолбэк плоскости). */
  _screenGrid(cam, c, nS) {
    const bv = this.bv;
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).normalize();
    const proj = (p) => p.clone().project(cam);
    const cNdc = proj(c);
    const rOut = R_OUT(), aa = AA();
    const edgeNdc = proj(c.clone().addScaledVector(right, rOut));
    let rNdc = Math.hypot(edgeNdc.x - cNdc.x, edgeNdc.y - cNdc.y);
    // След оболочки на ПЛОСКОСТИ поверхности — эллипс ×1/sin вдоль проекции
    // взгляда на касательную плоскость: квадратная сетка вокруг «круглой»
    // проекции срезала дальнюю дугу («()»). Кламп ×3 — совсем уж касательные
    // (|n·view| < GRAZE) ловит поверхностный проход.
    if (nS) {
      const fwd = new THREE.Vector3();
      cam.getWorldDirection(fwd);
      const fwdPlane = fwd.clone().addScaledVector(nS, -fwd.dot(nS));
      if (fwdPlane.lengthSq() > 1e-6) {
        const eFwd = proj(c.clone().addScaledVector(fwdPlane.normalize(), rOut));
        rNdc = Math.min(rNdc * 3, Math.max(rNdc, Math.hypot(eFwd.x - cNdc.x, eFwd.y - cNdc.y)));
      }
    }
    const camDist = cam.position.distanceTo(c);
    const far = camDist + rOut + 0.5;
    const stepNdc = (2 * rNdc) / K;
    const fovRad = (cam.fov * Math.PI) / 180;
    const worldPerNdc = 2 * Math.tan(fovRad / 2) * camDist;
    const stepWorld = Math.max(0.02, stepNdc * worldPerNdc);

    const hits = new Array(K * K).fill(null);
    const v = new THREE.Vector3();
    const UP = new THREE.Vector3(0, 1, 0);
    const ray = new THREE.Ray();
    const pt = new THREE.Vector3();
    let rays = 0;
    for (let j = 0; j < K; j++) {
      for (let i = 0; i < K; i++) {
        const nx = cNdc.x + (i - (K - 1) / 2) * stepNdc;
        const ny = cNdc.y + (j - (K - 1) / 2) * stepNdc;
        v.set(nx, ny, 0.5).unproject(cam);
        const dir = v.sub(cam.position).normalize();
        let h = bv._hoverSurfRay(cam.position, dir, far);
        rays++;
        if (!h && bv._ground) {
          // Паритет с pick (_hoverRayHit): за краем доски — плоскость земли
          // (дев-фидбек 86: без фолбэка кольцо рвалось в «()» у края).
          ray.set(cam.position, dir);
          if (ray.intersectPlane(bv._ground, pt)) {
            h = { point: pt.clone(), normal: UP.clone(), plane: true };
          }
        }
        if (!h) continue;
        const d = h.point.distanceTo(c);
        if (d > rOut + aa || d < 0.02) continue;
        const viewDir = h.point.clone().sub(cam.position).normalize();
        const { gBand, gFill, fade } = this._fields(d, h.normal, viewDir);
        if (gBand < 0.004 && gFill < 0.004) continue;
        hits[j * K + i] = { p: h.point.clone(), n: h.normal.clone(), gBand, gFill, fade, d };
      }
    }
    return { hits, kk: K, rays };
  }

  /**
   * РАДИАЛЬНЫЙ ПРОХОД (дев-фидбек 89): кольца × N_A направлений, КАК У
   * ЛЕГАСИ-МАРША — поэтому круг идеально круглый. Каждая вершина решается
   * ЛУЧОМ ИЗ КАМЕРЫ через проекцию цели («на поверхности под своей
   * направляющей», метод марша): на плоском полу луч точно попадает в цель
   * (vR = r, круг точен), на фасадах/склонах вершина честно садится на
   * фактическую поверхность — переходы «перелазит». Честная видимость
   * ПО ПОСТРОЕНИЮ: первое попадание камерного луча = видимое (отдельные
   * occ-лучи не нужны). Полоса = SDF по aRadius в шейдере (точные дуги).
   * Guards: d3 отрывается от кольца (дыра/далёкая поверхность) или перепад
   * высоты больше радиуса (крыша стены) → вершина пропускается.
   */
  _radialGrid(cam, c, nS) {
    const bv = this.bv;
    const rings = RADIAL_RINGS;
    const na = N_A;
    const hits = new Array(rings.length * na).fill(null);
    const ray = new THREE.Ray();
    const pt = new THREE.Vector3();
    const UP = new THREE.Vector3(0, 1, 0);
    const v = new THREE.Vector3();
    const camDist = cam.position.distanceTo(c);
    let rays = 0;
    for (let i = 0; i < rings.length; i++) {
      const r = rings[i];
      for (let j = 0; j < na; j++) {
        const a = (j / na) * Math.PI * 2;
        // Цель — точка горизонтальной плоскости вокруг курсора.
        const tx = c.x + Math.cos(a) * r;
        const tz = c.z + Math.sin(a) * r;
        v.set(tx, c.y, tz).project(cam);
        v.set(v.x, v.y, 0.5).unproject(cam);
        const dir = v.sub(cam.position).normalize();
        const far = camDist + r + 1.2;
        let h = bv._hoverSurfRay(cam.position, dir, far);
        rays++;
        if (!h && bv._ground) {
          // Паритет с экранного прохода: за краем доски — плоскость земли.
          ray.set(cam.position, dir);
          if (ray.intersectPlane(bv._ground, pt)) {
            h = { point: pt.clone(), normal: UP.clone(), plane: true };
          }
        }
        if (!h) continue;
        const p = h.point;
        const d3 = p.distanceTo(c);
        // Кольцо обязано сесть РЯДОМ с целью (дыра под целью → дальний пол
        // за ней не рисуется вместо неё); склоны: d3 до ~r/cos(45°).
        if (d3 > r + 0.4 || d3 < Math.max(0.05, r - 0.4)) continue;
        // Крыша стены рядом с полом: перепад высоты больше радиуса — не наша
        // поверхность (забегание на вертикаль запрещено).
        if (Math.abs(p.y - c.y) > r + 0.05) continue;
        const viewDir = p.clone().sub(cam.position).normalize();
        const fields = this._fields(d3, h.normal, viewDir);
        if (fields.gBand < 0.004 && fields.gFill < 0.004) continue;
        hits[i * na + j] = { p: p.clone(), n: h.normal.clone(), gBand: fields.gBand, gFill: fields.gFill, fade: fields.fade, d: d3, r: d3 };
      }
    }
    return { hits, rings: rings.length, na, rays };
  }

  /** Вершины радиального грида (кольца × азимут). */
  _radialToVerts(rad, offset) {
    let vn = offset;
    const vmap = new Int32Array(rad.rings * rad.na).fill(-1);
    for (let q = 0; q < rad.rings * rad.na; q++) {
      const h = rad.hits[q];
      if (!h) continue;
      vmap[q] = vn;
      this._pos[vn * 3] = h.p.x;
      this._pos[vn * 3 + 1] = h.p.y;
      this._pos[vn * 3 + 2] = h.p.z;
      this._band[vn] = h.gBand;
      this._fill[vn] = h.gFill;
      this._alpha[vn] = h.fade;
      this._r[vn] = h.r;
      vn++;
    }
    return { vmap, vn };
  }

  /** Треугольники радиального грида: квад = 2 триса, азимут замкнут. */
  _radialToIdx(vmap, rings, na, idxArr) {
    for (let i = 0; i + 1 < rings; i++) {
      for (let j = 0; j < na; j++) {
        const j2 = (j + 1) % na;
        const a = vmap[i * na + j];
        const b = vmap[i * na + j2];
        const c2 = vmap[(i + 1) * na + j];
        const d = vmap[(i + 1) * na + j2];
        if (a >= 0 && c2 >= 0 && d >= 0) idxArr.push(a, c2, d);
        if (a >= 0 && d >= 0 && b >= 0) idxArr.push(a, d, b);
      }
    }
  }

  /**
   * ПОВЕРХНОСТНЫЙ ПРОХОД: сетка K2×K2 в касательной плоскости грани, лучи
   * вдоль −n. Старт С ВЫСОТОЙ SURF_LIFT над плоскостью: вертикальный луч
   * честно застревает в ЗАСЛОНАХ (стена/ящик накрывают пол — точки «под
   * телом» ловили верх заслона и отбрасывались дистанцией, урок 88:
   * гибрид рисовал пол под стеной). Полосные точки дополнительно
   * фильтруются видимостью ОТ КАМЕРЫ (вертикальная честность ≠ честность
   * от камеры: пол за тылом стены существует сверху, но закрыт сбоку).
   */
  _surfaceGrid(cam, c, nS) {
    const bv = this.bv;
    const rOut = R_OUT(), aa = AA(), surfLift = SURF_LIFT();
    const t1 = new THREE.Vector3(0, 1, 0).cross(nS);
    if (t1.lengthSq() < 1e-4) t1.set(1, 0, 0).cross(nS);
    t1.normalize();
    const t2 = new THREE.Vector3().crossVectors(nS, t1).normalize();
    const step = (2 * rOut) / K2;
    const hits = new Array(K2 * K2).fill(null);
    const dn = nS.clone().negate();
    let rays = 0;
    for (let j = 0; j < K2; j++) {
      for (let i = 0; i < K2; i++) {
        const B = c.clone()
          .addScaledVector(t1, (i - (K2 - 1) / 2) * step)
          .addScaledVector(t2, (j - (K2 - 1) / 2) * step);
        const h = bv._hoverSurfRay(B.clone().addScaledVector(nS, surfLift), dn, surfLift + 1.2);
        rays++;
        if (!h) continue;
        const d = h.point.distanceTo(c);
        if (d > rOut + aa || d < 0.02) continue;
        // Видимость ОТ КАМЕРЫ: первый луч камеры к точке обязан попадать в
        // саму точку (иначе между ними заслон — точка невидима).
        const p = h.point;
        const toP = p.clone().sub(cam.position);
        const distP = toP.length();
        // Перф-аудит (#237, п.5): луч видимости СЧИТАЕТСЯ в rays — иначе
        // заявленный кап занижен (реальный ребилд ≈ 676+400+400 лучей).
        rays++;
        const occ = bv._hoverSurfRay(cam.position, toP.normalize(), distP);
        if (occ && occ.point.distanceTo(p) > 0.05) continue;
        const viewDir = toP.normalize();
        const { gBand, gFill, fade } = this._fields(d, h.normal, viewDir);
        if (gBand < 0.004 && gFill < 0.004) continue;
        hits[j * K2 + i] = { p: p.clone(), n: h.normal.clone(), gBand, gFill, fade, d };
      }
    }
    return { hits, kk: K2, rays };
  }

  /** Пустые азимутальные сектора полосы (страховка «()»). */
  _hasBandGaps(hits, kk, c) {
    const sectors = new Array(12).fill(false);
    for (const h of hits) {
      if (!h || h.gBand < 0.004) continue;
      const a = Math.atan2(h.p.z - c.z, h.p.x - c.x) + Math.PI;
      sectors[Math.min(11, Math.floor((a / (2 * Math.PI)) * 12))] = true;
    }
    return sectors.some((s) => !s);
  }

  /**
   * Ребилд mesh-маркера. hit = {point, normal}. Возвращает info или null.
   */
  update(hit) {
    if (!this.enabled) return null;
    const bv = this.bv;
    const cam = bv.camera;
    const c = hit.point;
    const needRebuild = !this._lastC
      || c.distanceTo(this._lastC) > REBUILD_SHIFT()
      || this._cameraMoved(cam.position);
    if (!needRebuild && this.mesh.visible) {
      this.info.rays = 0; // кэш
      return this.info;
    }
    this._lastC = c.clone();
    this._lastCamPos = cam.position.clone();
    // Живые параметры формы из панели тюнинга (uniform-ы шейдера).
    {
      const u = this.mat.uniforms;
      u.uOpacity.value = tuneValue('visual.hoverShell.opacity');
      u.uRIn.value = R_IN(); u.uROut.value = R_OUT(); u.uAA.value = AA();
      u.uF0.value = FILL_FADE0(); u.uF1.value = FILL_FADE1();
    }

    const nS = hit.normal.clone().normalize();
    const viewC = cam.position.clone().sub(c).normalize();
    const grazing = Math.abs(nS.dot(viewC));
    const geo = this.mesh.geometry;
    const idxAttr = geo.index;
    const idxArr = [];
    let vertTotal = 0;
    let rays = 0;
    let hybrid = false;
    let mode = 'shell';

    // РАДИАЛЬНЫЙ ПРОХОД (89): почти горизонтальные поверхности (пол, склоны,
    // крыши) — кольца×направления как у легаси, SDF-полоса по радиусу в
    // шейдере → идеально круглый маркер без «квадратизации» сетки.
    if (nS.y >= RADIAL_MIN_UP()) {
      mode = 'radial';
      const rad = this._radialGrid(cam, c, nS);
      rays += rad.rays;
      const s1 = this._radialToVerts(rad, 0);
      this._radialToIdx(s1.vmap, rad.rings, rad.na, idxArr);
      vertTotal = s1.vn;
      const grid = [];
      for (const h of rad.hits) if (h) grid.push(h);
      let bandPts = 0, fillPts = 0, yMin = 1e9, yMax = -1e9;
      for (const h of grid) {
        if (h.gBand > 0.004) { bandPts++; yMin = Math.min(yMin, h.p.y); yMax = Math.max(yMax, h.p.y); }
        if (h.gFill > 0.004) fillPts++;
      }
      if (bandPts >= 8) {
        // Нормальный радиальный след — ранняя отдача (ниже — фолбэк).
        this.grid = grid;
        idxAttr.array.set(idxArr);
        idxAttr.needsUpdate = true;
        geo.setDrawRange(0, idxArr.length);
        geo.attributes.position.needsUpdate = true;
        geo.attributes.aBand.needsUpdate = true;
        geo.attributes.aFill.needsUpdate = true;
        geo.attributes.aAlpha.needsUpdate = true;
        geo.attributes.aR.needsUpdate = true;
        this.mesh.visible = idxArr.length >= 3;
        this.info = {
          mode,
          surfacePass: false,
          center: [c.x, c.y, c.z],
          yMin: grid.length ? Math.max(0, yMin) : null,
          yMax: grid.length ? yMax : null,
          splats: grid.length,
          bandSplats: bandPts,
          fillSplats: fillPts,
          verts: vertTotal,
          tris: idxArr.length / 3,
          rays,
          rayLimit: MAX_RAYS,
          rayLimitTotal: MAX_RAYS_TOTAL,
        };
        return this.info;
      }
      // Фолбэк (89): радиальный след пуст → экранный/поверхностный проход.
      mode = 'shell';
    }

    // Проход 1: экран (вертикальные/наклонные грани).
    const scr = this._screenGrid(cam, c, nS);
    rays += scr.rays;
    const s1 = this._gridToVerts(scr.hits, scr.kk, 0);
    this._gridToIdx(s1.vmap, scr.kk, idxArr);
    vertTotal = s1.vn;

    // Проход 2: поверхностный — при скользящем ракурсе ИЛИ страховкой от
    // «()» (пустые сектора экранного следа на средних ракурсах, 88).
    let sur = null;
    const needSurface = grazing < GRAZE() || this._hasBandGaps(scr.hits, scr.kk, c);
    if (needSurface && rays < MAX_RAYS_TOTAL) {
      sur = this._surfaceGrid(cam, c, nS);
      rays += sur.rays;
      const s2 = this._gridToVerts(sur.hits, sur.kk, vertTotal);
      this._gridToIdx(s2.vmap, sur.kk, idxArr);
      vertTotal = s2.vn;
      hybrid = true;
    }

    idxAttr.array.set(idxArr);
    idxAttr.needsUpdate = true;
    geo.setDrawRange(0, idxArr.length);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aBand.needsUpdate = true;
    geo.attributes.aFill.needsUpdate = true;
    geo.attributes.aAlpha.needsUpdate = true;
    geo.attributes.aR.needsUpdate = true;
    this.mesh.visible = idxArr.length >= 3;

    // Метрики: объединённое облако точек полосы/заливки.
    const grid = [];
    for (const h of scr.hits) if (h) grid.push(h);
    if (sur) for (const h of sur.hits) if (h) grid.push(h);
    let yMin = 1e9, yMax = -1e9, bandPts = 0, fillPts = 0;
    for (const h of grid) {
      if (h.gBand > 0.004) {
        bandPts++;
        yMin = Math.min(yMin, h.p.y);
        yMax = Math.max(yMax, h.p.y);
      }
      if (h.gFill > 0.004) fillPts++;
    }
    this.grid = grid;
    this.info = {
      mode,
      surfacePass: hybrid,
      center: [c.x, c.y, c.z],
      yMin: grid.length ? Math.max(0, yMin) : null,
      yMax: grid.length ? yMax : null,
      splats: grid.length,
      bandSplats: bandPts,
      fillSplats: fillPts,
      verts: vertTotal,
      tris: idxArr.length / 3,
      rays,
      rayLimit: MAX_RAYS,
      rayLimitTotal: MAX_RAYS_TOTAL,
    };
    return this.info;
  }
}

export const HOVER_SHELL_PARAMS = {
  K, K2, R_IN: R_IN(), R_OUT: R_OUT(), AA: AA(), FILL_FADE0: FILL_FADE0(), FILL_FADE1: FILL_FADE1(),
  REBUILD_SHIFT: REBUILD_SHIFT(), GRAZE: GRAZE(), SURF_LIFT: SURF_LIFT(),
  MAX_RAYS, MAX_RAYS_TOTAL, N_A, RADIAL_RINGS, RADIAL_MIN_UP: RADIAL_MIN_UP(),
  RADIAL_RAYS_CAP,
};
