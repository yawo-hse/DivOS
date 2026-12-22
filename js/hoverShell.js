// SHELL-ХОВЕР (#224, эксперимент «сферическая оболочка»).
//
// Парадигма (обсуждена с юзером, план утверждён): маркер = все точки ВИДИМОЙ
// поверхности сцены в сферической оболочке r1 ≤ |p − c| ≤ r2 вокруг точки
// попадания луча указателя c. Кольцо/диск/обтекание — свойства предиката, а
// не геометрии: никакого дугового марша, станций, фолдов и SDF-холста.
//
// ДВА РЕЖИМА СЭМПЛИРОВАНИЯ (дев-фидбек dev-green-86):
// 1) ЭКРАННЫЙ СЛЕД (основной): сетка K×K лучей по проекции оболочки на экран;
//    каждый луч ловит видимую поверхность (честная видимость: за гребнем
//    разрыв — решение юзера). Фолбэк плоскости земли при промахе — ПАРИТЕТ
//    с pick (_hoverRayHit): за краем доски маркер обязан быть (март рисовал
//    плоский круг-догадку; без фолбэка кольцо рвалось в «()» у края).
// 2) ПОВЕРХНОСТНЫЙ ПРОХОД при скользящем ракурсе (|n·view| < 0.35): экранная
//    проекция оболочки на грани, почти содержащей луч взгляда, вырождается
//    в линию — сетка 20×20 в КАСАТЕЛЬНОЙ плоскости грани, лучи вдоль −n.
//    Кольцо живёт в плоскости грани (качество марша, скрины dev-green-86).
//
// Сплэты: биллборд-квады; размер — по фактическим соседям по сетке
// (0.5·макс.расстояние, кламп ≤2.5·шага) — плотность сама подстраивается
// под ракурс (компенсация растяжения). Лёгкое затухание при почти
// касательном ЛУЧЕ.
//
// Рендер: один динамический BufferGeometry, max-blending (MAX-уравнение,
// premultiplied) — перекрытия не «клацают» двойным смешением (урок #224).
//
// Приёмка: test/hover5.test.mjs + tools/hover-bug-gallery-shell.mjs —
// галерея #226 закрыта 9/9. Удаление марша — отдельный PR после живой
// сравки юзером (решение юзера №3).
import * as THREE from './vendor/three.module.js';

const K = 24;                    // лучей по стороне ограничивающего квадрата
const K2 = 20;                   // сетка поверхностного прохода (скользящий ракурс)
const R_IN = 0.35;               // внутренний радиус полосы (= марш #223)
const R_OUT = 0.43;              // внешний радиус полосы (= марш #223)
const AA = 0.012;                // сглаживание полосы (= uAA марша)
const FILL_FADE0 = 0.26;         // затухание заливки (= uFade0 марша)
const FILL_FADE1 = 0.38;         // (= uFade1 марша)
const REBUILD_SHIFT = 0.05;      // сдвиг центра → ребилд, м
const CAM_SHIFT = 0.05;          // сдвиг камеры → ребилд, м
const GRAZE = 0.45;              // |n·view| ниже → поверхностный проход
const MAX_RAYS = 700;            // приёмочный лимит лучей на ребилд

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class HoverShell {
  /** @param bv BoardView — нужны camera, _hoverSurfRay, _ground, scene. */
  constructor(bv) {
    this.bv = bv;
    this.enabled = false;
    this._lastC = null;
    this._lastCamPos = null;
    this._maxSplats = K * K;
    this._pos = new Float32Array(this._maxSplats * 4 * 3);
    this._band = new Float32Array(this._maxSplats * 4);
    this._fill = new Float32Array(this._maxSplats * 4);
    this._alpha = new Float32Array(this._maxSplats * 4);
    // UV квада (−1..1): радиальный спад в шейдере — круглые мягкие сплэты
    // вместо квадратных (де-пикселизация, дев-фидбек 87).
    this._uv = new Float32Array(this._maxSplats * 4 * 2);
    for (let s = 0; s < this._maxSplats; s++) {
      const uvs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (let k = 0; k < 4; k++) {
        this._uv.set(uvs[k], (s * 4 + k) * 2);
      }
    }
    this._idx = new Uint16Array(this._maxSplats * 6);
    for (let s = 0; s < this._maxSplats; s++) {
      const v = s * 4;
      this._idx.set([v, v + 1, v + 2, v, v + 2, v + 3], s * 6);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this._pos, 3));
    geo.setAttribute('aBand', new THREE.BufferAttribute(this._band, 1));
    geo.setAttribute('aFill', new THREE.BufferAttribute(this._fill, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this._alpha, 1));
    geo.setAttribute('aUv', new THREE.BufferAttribute(this._uv, 2));
    geo.setIndex(new THREE.BufferAttribute(this._idx, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4); // отсечение выключено
    // max-blending: premultiplied-цвет, MAX-уравнение — «конверт» без
    // двойного смешения перекрывающихся квадов.
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffffff) },
        uOpacity: { value: 0.55 },
      },
      vertexShader: `
        attribute float aBand;
        attribute float aFill;
        attribute float aAlpha;
        attribute vec2 aUv;
        varying float vB;
        varying float vF;
        varying float vA;
        varying vec2 vUv;
        void main() {
          vB = aBand; vF = aFill; vA = aAlpha; vUv = aUv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vB;
        varying float vF;
        varying float vA;
        varying vec2 vUv;
        void main() {
          // Круглый мягкий сплэт: радиальный спад от 0.62 до 1.0 радиуса —
          // швы сетки закрашиваются перекрытием, край без ступеньки.
          float soft = 1.0 - smoothstep(0.62, 1.0, length(vUv));
          float a = uOpacity * vA * soft * max(vB, vF * 0.6);
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor * a, a);
        }`,
      transparent: true,
      depthTest: false, // маркер поверх сцены (традиция марша)
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.renderOrder = 9; // выше марша (8) — shell поверх при сравке
    this.mesh.raycast = () => {};
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // Сплэты последнего ребилда (для тестов/галереи: соседские метрики).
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

  /** Камера сдвинулась достаточно для ребилда? */
  _cameraMoved(camPos) {
    if (!this._lastCamPos) return true;
    return camPos.distanceTo(this._lastCamPos) > CAM_SHIFT;
  }

  /** Поля полосы/заливки точки hit на дистанции d от центра. */
  _fields(d, normal, viewDir) {
    const gBand = smoothstep(R_IN - AA, R_IN + AA, d) * (1 - smoothstep(R_OUT - AA, R_OUT + AA, d));
    const gFill = 1 - smoothstep(FILL_FADE0, FILL_FADE1, d);
    // Затухание почти касательного луча (бахрома на острых ракурсах).
    const grazing = Math.abs(normal.dot(viewDir));
    const fade = 0.5 + 0.5 * Math.min(1, grazing / 0.2);
    return { gBand, gFill, fade };
  }

  /** Размер сплэтов по фактическим соседям сетки (компенсация грейза). */
  _neighborSizes(hits, kk, stepWorld) {
    const splats = [];
    for (let j = 0; j < kk; j++) {
      for (let i = 0; i < kk; i++) {
        const h = hits[j * kk + i];
        if (!h) continue;
        let maxNb = 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || ni >= kk || nj < 0 || nj >= kk) continue;
          const nb = hits[nj * kk + ni];
          if (nb) maxNb = Math.max(maxNb, nb.p.distanceTo(h.p));
        }
        // Радиус 0.72·maxNb: сосед на maxNb, полрасстояния 0.5·maxNb —
        // перекрытие ~44% закрашивает швы сетки (де-пикселизация,
        // дев-фидбек 87); кламп 3.0·шага против гигантов на грейзе.
        const size = maxNb > 0
          ? Math.min(Math.max(0.72 * maxNb, 0.6 * stepWorld), 3.0 * stepWorld)
          : stepWorld;
        splats.push({ p: h.p, n: h.n, gBand: h.gBand, gFill: h.gFill, fade: h.fade, size, gi: i, gj: j });
      }
    }
    return splats;
  }

  /** ЭКРАННЫЙ СЛЕД: сетка K×K лучей по проекции оболочки (+фолбэк плоскости). */
  _screenGrid(cam, c, nS) {
    const bv = this.bv;
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).normalize();
    const proj = (p) => p.clone().project(cam);
    const cNdc = proj(c);
    const edgeNdc = proj(c.clone().addScaledVector(right, R_OUT));
    let rNdc = Math.hypot(edgeNdc.x - cNdc.x, edgeNdc.y - cNdc.y);
    // След оболочки на ПЛОСКОСТИ поверхности — эллипс, вытянутый вдоль
    // проекции взгляда НА ЭТУ плоскость (×1/sin угла). Квадратная сетка
    // вокруг «круглой» проекции срезала дальнюю дугу кольца (пустые
    // сектора, «()» у края/на склонах/средних ракурсах). Расширяем охват
    // по проекции взгляда на КАСАТЕЛЬНУЮ плоскость поверхности (нормаль
    // известна) — точная ось растяжения для земли, склонов и крыш.
    // Кламп ×3 — совсем уж касательные (|n·view| < GRAZE) ловит
    // поверхностный проход.
    const fwd = new THREE.Vector3();
    cam.getWorldDirection(fwd);
    if (nS) {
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
          // Паритет с pick (_hoverRayHit): за краем доски луч ловит плоскость
          // земли. Без фолбэка кольцо рвалось в «()» у края/угла карты
          // (дев-фидбек dev-green-86, скрины 2/3).
          const pt = new THREE.Vector3();
          if (new THREE.Ray(cam.position, dir).intersectPlane(bv._ground, pt)) {
            h = { point: pt, normal: UP.clone(), plane: true };
          }
        }
        if (!h) continue;
        const d = h.point.distanceTo(c);
        if (d > R_OUT + AA || d < 0.02) continue; // вне оболочки
        const viewDir = h.point.clone().sub(cam.position).normalize();
        const { gBand, gFill, fade } = this._fields(d, h.normal, viewDir);
        if (gBand < 0.004 && gFill < 0.004) continue;
        hits[j * K + i] = { p: h.point.clone(), n: h.normal.clone(), gBand, gFill, fade, d };
      }
    }
    return { splats: this._neighborSizes(hits, K, stepWorld), rays, stepWorld };
  }

  /** ПОВЕРХНОСТНЫЙ ПРОХОД: сетка K2×K2 в касательной плоскости грани. */
  _surfaceGrid(cam, c, nS) {
    const bv = this.bv;
    const t1 = new THREE.Vector3(0, 1, 0).cross(nS);
    if (t1.lengthSq() < 1e-4) t1.set(1, 0, 0).cross(nS);
    t1.normalize();
    const t2 = new THREE.Vector3().crossVectors(nS, t1).normalize();
    const step = (2 * R_OUT) / K2; // мировой шаг в плоскости грани
    const hits = new Array(K2 * K2).fill(null);
    let rays = 0;
    for (let j = 0; j < K2; j++) {
      for (let i = 0; i < K2; i++) {
        const B = c.clone()
          .addScaledVector(t1, (i - (K2 - 1) / 2) * step)
          .addScaledVector(t2, (j - (K2 - 1) / 2) * step);
        const h = bv._hoverSurfRay(B.clone().addScaledVector(nS, 0.5), nS.clone().negate(), 1.2);
        rays++;
        if (!h) continue;
        const d = h.point.distanceTo(c);
        if (d > R_OUT + AA || d < 0.02) continue;
        const viewDir = h.point.clone().sub(cam.position).normalize();
        const { gBand, gFill, fade } = this._fields(d, h.normal, viewDir);
        if (gBand < 0.004 && gFill < 0.004) continue;
        hits[j * K2 + i] = { p: h.point.clone(), n: h.normal.clone(), gBand, gFill, fade, d };
      }
    }
    return { splats: this._neighborSizes(hits, K2, step), rays, stepWorld: step };
  }

  /**
   * Ребилд сплэт-ковра. hit = {point, normal} — точка попадания луча
   * указателя (та же, что у марша). Возвращает info или null.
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
      this.info.rays = 0; // кэш: ни одного нового луча
      return this.info;
    }
    this._lastC = c.clone();
    this._lastCamPos = cam.position.clone();

    // Скользящий ракурс: плоскость грани почти содержит луч взгляда →
    // экранная проекция оболочки вырождается в линию → поверхностный проход.
    const viewC = cam.position.clone().sub(c).normalize();
    const surfacePass = Math.abs(hit.normal.dot(viewC)) < GRAZE;
    const nS = hit.normal.clone().normalize();
    const res = surfacePass
      ? this._surfaceGrid(cam, c, nS)
      : this._screenGrid(cam, c, nS);
    const splats = res.splats;

    // Буферы (биллборд-квады).
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).normalize();
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1).normalize();
    let yMin = 1e9, yMax = -1e9;
    let bandSplats = 0, fillSplats = 0;
    let n = 0;
    for (const s of splats) {
      if (s.gBand > 0.004) {
        bandSplats++;
        yMin = Math.min(yMin, s.p.y);
        yMax = Math.max(yMax, s.p.y);
      }
      if (s.gFill > 0.004) fillSplats++;
      const o = n * 12;
      const corners = [
        s.p.clone().addScaledVector(right, -s.size).addScaledVector(up, -s.size),
        s.p.clone().addScaledVector(right, s.size).addScaledVector(up, -s.size),
        s.p.clone().addScaledVector(right, s.size).addScaledVector(up, s.size),
        s.p.clone().addScaledVector(right, -s.size).addScaledVector(up, s.size),
      ];
      for (let k = 0; k < 4; k++) {
        this._pos[o + k * 3] = corners[k].x;
        this._pos[o + k * 3 + 1] = corners[k].y;
        this._pos[o + k * 3 + 2] = corners[k].z;
        const vi = n * 4 + k;
        this._band[vi] = s.gBand;
        this._fill[vi] = s.gFill;
        this._alpha[vi] = s.fade;
      }
      n++;
      if (n >= this._maxSplats) break;
    }
    const geo = this.mesh.geometry;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aBand.needsUpdate = true;
    geo.attributes.aFill.needsUpdate = true;
    geo.attributes.aAlpha.needsUpdate = true;
    geo.setDrawRange(0, n * 6);
    this.mesh.visible = n > 0;

    this.grid = splats;
    this.info = {
      mode: 'shell',
      surfacePass,
      center: [c.x, c.y, c.z],
      yMin: n ? Math.max(0, yMin) : null,
      yMax: n ? yMax : null,
      splats: n,
      bandSplats,
      fillSplats,
      rays: res.rays,
      rayLimit: MAX_RAYS,
    };
    return this.info;
  }
}

export const HOVER_SHELL_PARAMS = {
  K, K2, R_IN, R_OUT, AA, FILL_FADE0, FILL_FADE1, REBUILD_SHIFT, GRAZE, MAX_RAYS,
};
