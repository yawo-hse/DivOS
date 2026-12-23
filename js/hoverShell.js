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

const K = 26;                    // лучей по стороне экранной сетки (676 ≤ 700)
const K2 = 20;                   // сетка поверхностного прохода
const R_IN = 0.35;               // внутренний радиус полосы (= марш #223)
const R_OUT = 0.43;              // внешний радиус полосы (= марш #223)
const AA = 0.012;                // сглаживание полосы (= uAA марша)
const FILL_FADE0 = 0.26;         // затухание заливки (= uFade0 марша)
const FILL_FADE1 = 0.38;         // (= uFade1 марша)
const REBUILD_SHIFT = 0.05;      // сдвиг центра → ребилд, м
const CAM_SHIFT = 0.05;          // сдвиг камеры → ребилд, м
const GRAZE = 0.45;              // |n·view| ниже → поверхностный проход
const SURF_LIFT = 2.5;           // старт поверхностного луча над плоскостью (крыши/заслоны)
const MAX_RAYS = 700;            // лимит лучей ЭКРАННОГО прохода (приёмка)
const MAX_RAYS_TOTAL = 1500;     // честный максимум: 676 экран + 400 сурфас + 400 видимость (п.5 аудита)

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
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this._pos, 3));
    geo.setAttribute('aBand', new THREE.BufferAttribute(this._band, 1));
    geo.setAttribute('aFill', new THREE.BufferAttribute(this._fill, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this._alpha, 1));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(this._maxVerts * 9), 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    // Premultiplied-over: белый = ЧИСТЫЙ белый на любом фоне (урок 88:
    // MAX-уравнение побеждалось светлым фоном — белый выглядел серым,
    // серый был невидим). Перекрытий нет — mesh-сетка непрерывна.
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffffff) },
        uOpacity: { value: 0.85 },
      },
      vertexShader: `
        attribute float aBand;
        attribute float aFill;
        attribute float aAlpha;
        varying float vB;
        varying float vF;
        varying float vA;
        void main() {
          vB = aBand; vF = aFill; vA = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vB;
        varying float vF;
        varying float vA;
        void main() {
          float a = uOpacity * vA * max(vB, vF * 0.6);
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor * a, a);
        }`,
      transparent: true,
      depthTest: false, // маркер поверх сцены (традиция марша)
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,            // premultiplied
      blendDst: THREE.OneMinusSrcAlphaFactor,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.renderOrder = 9;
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
    return camPos.distanceTo(this._lastCamPos) > CAM_SHIFT;
  }

  /** Поля полосы/заливки + затухание касательности. */
  _fields(d, normal, viewDir) {
    const gBand = smoothstep(R_IN - AA, R_IN + AA, d) * (1 - smoothstep(R_OUT - AA, R_OUT + AA, d));
    const gFill = 1 - smoothstep(FILL_FADE0, FILL_FADE1, d);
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
    const edgeNdc = proj(c.clone().addScaledVector(right, R_OUT));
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
        const eFwd = proj(c.clone().addScaledVector(fwdPlane.normalize(), R_OUT));
        rNdc = Math.min(rNdc * 3, Math.max(rNdc, Math.hypot(eFwd.x - cNdc.x, eFwd.y - cNdc.y)));
      }
    }
    const camDist = cam.position.distanceTo(c);
    const far = camDist + R_OUT + 0.5;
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
        if (d > R_OUT + AA || d < 0.02) continue;
        const viewDir = h.point.clone().sub(cam.position).normalize();
        const { gBand, gFill, fade } = this._fields(d, h.normal, viewDir);
        if (gBand < 0.004 && gFill < 0.004) continue;
        hits[j * K + i] = { p: h.point.clone(), n: h.normal.clone(), gBand, gFill, fade, d };
      }
    }
    return { hits, kk: K, rays };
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
    const t1 = new THREE.Vector3(0, 1, 0).cross(nS);
    if (t1.lengthSq() < 1e-4) t1.set(1, 0, 0).cross(nS);
    t1.normalize();
    const t2 = new THREE.Vector3().crossVectors(nS, t1).normalize();
    const step = (2 * R_OUT) / K2;
    const hits = new Array(K2 * K2).fill(null);
    const dn = nS.clone().negate();
    let rays = 0;
    for (let j = 0; j < K2; j++) {
      for (let i = 0; i < K2; i++) {
        const B = c.clone()
          .addScaledVector(t1, (i - (K2 - 1) / 2) * step)
          .addScaledVector(t2, (j - (K2 - 1) / 2) * step);
        const h = bv._hoverSurfRay(B.clone().addScaledVector(nS, SURF_LIFT), dn, SURF_LIFT + 1.2);
        rays++;
        if (!h) continue;
        const d = h.point.distanceTo(c);
        if (d > R_OUT + AA || d < 0.02) continue;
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
      || c.distanceTo(this._lastC) > REBUILD_SHIFT
      || this._cameraMoved(cam.position);
    if (!needRebuild && this.mesh.visible) {
      this.info.rays = 0; // кэш
      return this.info;
    }
    this._lastC = c.clone();
    this._lastCamPos = cam.position.clone();

    const nS = hit.normal.clone().normalize();
    const viewC = cam.position.clone().sub(c).normalize();
    const grazing = Math.abs(nS.dot(viewC));
    const geo = this.mesh.geometry;
    const idxAttr = geo.index;
    const idxArr = [];
    let vertTotal = 0;
    let rays = 0;
    let hybrid = false;

    // Проход 1: экран (всегда).
    const scr = this._screenGrid(cam, c, nS);
    rays += scr.rays;
    const s1 = this._gridToVerts(scr.hits, scr.kk, 0);
    this._gridToIdx(s1.vmap, scr.kk, idxArr);
    vertTotal = s1.vn;

    // Проход 2: поверхностный — при скользящем ракурсе ИЛИ страховкой от
    // «()» (пустые сектора экранного следа на средних ракурсах, 88).
    let sur = null;
    const needSurface = grazing < GRAZE || this._hasBandGaps(scr.hits, scr.kk, c);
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
      mode: 'shell',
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
  K, K2, R_IN, R_OUT, AA, FILL_FADE0, FILL_FADE1, REBUILD_SHIFT, GRAZE,
  SURF_LIFT, MAX_RAYS, MAX_RAYS_TOTAL,
};
