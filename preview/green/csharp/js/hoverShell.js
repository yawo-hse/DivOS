// SHELL-ХОВЕР (#224, эксперимент «сферическая оболочка»).
//
// Парадигма (обсуждена с юзером, план утверждён): маркер = все точки ВИДИМОЙ
// поверхности сцены в сферической оболочке r1 ≤ |p − c| ≤ r2 вокруг точки
// попадания луча указателя c. Кольцо/диск/обтекание — свойства предиката, а
// не геометрии: никакого дугового марша, станций, фолдов и SDF-холста.
//
// Сэмплирование: экранный след — сетка K×K лучей по проекции сферы r2 на
// экран; каждый луч ловит ВИДИМУЮ поверхность (честная видимость: за гребнем
// холма/ящиком разрыв — по решению юзера, директива #164 «всегда видимо»
// отменена как отладочная). Точки между сферами собираются сами: фасад,
// крыша, кривизна — частные случаи предиката.
//
// Сплэты: биллборд-квады в точках попадания; размер — по фактическим
// соседям по сетке (0.5·макс.расстояние), кламп к шагу лучей на этой
// глубине — плотность сама подстраивается под ракурс (компенсация
// растяжения на скользящих поверхностях, главный риск парадигмы — мерится
// в hover5 и галерее). Лёгкое затухание при почти касательном луче.
//
// Рендер: один динамический BufferGeometry, max-blending (MAX-уравнение,
// premultiplied) — перекрытия не «клацают» двойным смешением (урок #224).
// Цвет — uniform по клетке под курсором (п.2 #224), как у марша.
//
// Приёмка: test/hover5.test.mjs + tools/hover-bug-gallery-shell.mjs —
// shell обязан закрыть галерею #226 (G1–G9) теми же порогами, иначе марш
// остаётся. Удаление марша — отдельный PR после живой сравки юзером.
import * as THREE from './vendor/three.module.js';

const K = 24;                    // лучей по стороне ограничивающего квадрата
const R_IN = 0.35;               // внутренний радиус полосы (= марш #223)
const R_OUT = 0.43;              // внешний радиус полосы (= марш #223)
const AA = 0.012;                // сглаживание полосы (= uAA марша)
const FILL_FADE0 = 0.26;         // затухание заливки (= uFade0 марша)
const FILL_FADE1 = 0.38;         // (= uFade1 марша)
const REBUILD_SHIFT = 0.05;      // сдвиг центра → ребилд, м
const CAM_SHIFT = 0.05;          // сдвиг камеры → ребилд, м
const MAX_RAYS = 700;            // приёмочный лимит лучей на ребилд

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class HoverShell {
  /** @param bv BoardView — нужны camera, _hoverSurfRay, scene. */
  constructor(bv) {
    this.bv = bv;
    this.enabled = false;
    this._lastC = null;
    this._lastCamPos = null;
    this._rays = 0;
    // Предвыделенные буферы: максимум K² сплэтов × 4 вершины × 2 триса.
    this._maxSplats = K * K;
    this._pos = new Float32Array(this._maxSplats * 4 * 3);
    this._band = new Float32Array(this._maxSplats * 4);
    this._fill = new Float32Array(this._maxSplats * 4);
    this._alpha = new Float32Array(this._maxSplats * 4);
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
    // Грид попаданий последнего ребилда (для тестов/галереи: соседские метрики).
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

  /** Камера сдвинулась/повернулась достаточно для ребилда? */
  _cameraMoved(camPos) {
    if (!this._lastCamPos) return true;
    return camPos.distanceTo(this._lastCamPos) > CAM_SHIFT;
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
    const shifted = !this._lastC || c.distanceTo(this._lastC) > REBUILD_SHIFT;
    const camMoved = this._cameraMoved(cam.position);
    const needRebuild = shifted || camMoved
      || false; // (страховка от дрейфа состояний не нужна: предикат чистый)
    if (!needRebuild && this.mesh.visible) {
      this.info.rays = 0; // кэш: ни одного нового луча
      return this.info;
    }
    // Троттла нет: ~600 аналитических лучей — тот же класс затрат, что у
    // марша, ребилдящего кадр при каждом движении указателя. Оптимизация
    // «полусеткой» при чисто-камерном обновлении — на потом (док §Оптимизации).
    this._lastC = c.clone();
    this._lastCamPos = cam.position.clone();

    // База камеры: right/up из мировой матрицы (биллборды).
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).normalize();
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1).normalize();
    // Радиус оболочки в NDC: проекция center ± right·R_OUT.
    const proj = (p) => p.clone().project(cam);
    const cNdc = proj(c);
    const edgeNdc = proj(c.clone().addScaledVector(right, R_OUT));
    const rNdc = Math.hypot(edgeNdc.x - cNdc.x, edgeNdc.y - cNdc.y);
    const camDist = cam.position.distanceTo(c);
    const far = camDist + R_OUT + 0.5;
    const stepNdc = (2 * rNdc) / K;
    // Мировой шаг сетки на глубине центра (для клампа размеров).
    const fovRad = (cam.fov * Math.PI) / 180;
    const worldPerNdc = 2 * Math.tan(fovRad / 2) * camDist;
    const stepWorld = Math.max(0.02, stepNdc * worldPerNdc);

    // Проход 1: лучи по сетке K×K (квадрат вокруг диска).
    const hits = new Array(K * K).fill(null);
    const v = new THREE.Vector3();
    let rays = 0;
    for (let j = 0; j < K; j++) {
      for (let i = 0; i < K; i++) {
        const nx = cNdc.x + (i - (K - 1) / 2) * stepNdc;
        const ny = cNdc.y + (j - (K - 1) / 2) * stepNdc;
        v.set(nx, ny, 0.5).unproject(cam);
        const dir = v.sub(cam.position).normalize();
        const h = bv._hoverSurfRay(cam.position, dir, far);
        rays++;
        if (!h) continue;
        const d = h.point.distanceTo(c);
        if (d > R_OUT + AA || d < 0.02) continue; // вне оболочки (внутри 2 см — шум центра)
        const gBand = smoothstep(R_IN - AA, R_IN + AA, d) * (1 - smoothstep(R_OUT - AA, R_OUT + AA, d));
        const gFill = 1 - smoothstep(FILL_FADE0, FILL_FADE1, d);
        if (gBand < 0.004 && gFill < 0.004) continue;
        // Затухание почти касательного луча (бахрома на острых ракурсах).
        const viewDir = h.point.clone().sub(cam.position).normalize();
        const grazing = Math.abs(h.normal.dot(viewDir));
        const fade = 0.5 + 0.5 * Math.min(1, grazing / 0.2);
        hits[j * K + i] = { p: h.point.clone(), n: h.normal.clone(), gBand, gFill, fade, d };
      }
    }
    this._rays = rays;

    // Проход 2: размер сплэта — по фактическим соседям (компенсация
    // растяжения на скользящих поверхностях: там лучи разрежены,
    // расстояния между соседями больше — сплэты растягиваются сами).
    const splats = [];
    for (let j = 0; j < K; j++) {
      for (let i = 0; i < K; i++) {
        const h = hits[j * K + i];
        if (!h) continue;
        let maxNb = 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || ni >= K || nj < 0 || nj >= K) continue;
          const nb = hits[nj * K + ni];
          if (nb) maxNb = Math.max(maxNb, nb.p.distanceTo(h.p));
        }
        const size = maxNb > 0
          ? Math.min(Math.max(0.5 * maxNb, 0.6 * stepWorld), 2.5 * stepWorld)
          : stepWorld;
        splats.push({ p: h.p, n: h.n, gBand: h.gBand, gFill: h.gFill, fade: h.fade, size, gi: i, gj: j });
      }
    }

    // Проход 3: буферы (биллборд-квады).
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
      center: [c.x, c.y, c.z],
      yMin: n ? Math.max(0, yMin) : null,
      yMax: n ? yMax : null,
      splats: n,
      bandSplats,
      fillSplats,
      rays,
      rayLimit: MAX_RAYS,
    };
    return this.info;
  }
}

export const HOVER_SHELL_PARAMS = {
  K, R_IN, R_OUT, AA, FILL_FADE0, FILL_FADE1, REBUILD_SHIFT, MAX_RAYS,
};
