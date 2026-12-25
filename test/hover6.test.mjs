// ТЕСТ 22 (перф-аудит #237): BVH золотое сравнение + кэши targets/пика +
// честная метрика лучей. BVH (js/rayBvh.js) обязан СТРОГО совпадать с
// THREE.Raycaster (ближайший hit, side-семантика) — иначе ховер «плывёт».
import * as THREE from '../js/vendor/three.module.js';
import { BoardView } from '../js/view3d.js';
import { HoverShell } from '../js/hoverShell.js';
import { buildRayBvh } from '../js/rayBvh.js';

let failed = 0;
let total = 0;
const check = (name, cond, extra = '') => {
  total++;
  if (!cond) {
    failed++;
    console.log(`  FAIL ${name} ${extra}`);
  }
};

const mkBox = (cx, cz, w, d, hTop, hBot = 0, side = THREE.FrontSide) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, hTop - hBot, d), new THREE.MeshBasicMaterial({ side }));
  m.position.set(cx, (hTop + hBot) / 2, cz);
  m.updateMatrixWorld(true);
  return m;
};

// ---------- 1. Golden: BVH ≡ Raycaster на случайных лучах ----------
console.log('1) golden: BVH vs Raycaster (150 лучей, разные side)');
const meshes = [
  mkBox(0, 0, 30, 30, 0.05, 0, THREE.DoubleSide),      // пол
  mkBox(-3.5, 0, 1, 9, 2.8, 0.05, THREE.FrontSide),    // стена
  mkBox(2.5, -1.5, 0.8, 0.8, 0.83, 0.05),              // ящик
  (() => {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.2, 16), new THREE.MeshBasicMaterial());
    b.position.set(6, 0.6, 0); b.updateMatrixWorld(true);
    return b;
  })(),                                                 // бочка (FrontSide)
  mkBox(-6, 4, 1, 1, 2.0, 0.05, THREE.BackSide),        // back-only (стресс side)
];
const bvh = buildRayBvh(meshes);
const ray = new THREE.Raycaster();
const rng = (() => { let a = 177777; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
let mism = 0, hits = 0, misses = 0;
for (let i = 0; i < 150; i++) {
  // Лучи из окрестности сцены во случайных направлениях (вниз/вбок).
  const origin = V3(-8 + rng() * 16, 0.5 + rng() * 6, -8 + rng() * 16);
  const dir = V3(rng() - 0.5, -0.15 - rng() * 0.9, rng() - 0.5).normalize();
  const far = 2 + rng() * 30;
  ray.set(origin, dir);
  ray.near = 0; ray.far = far;
  const expected = ray.intersectObjects(meshes, false);
  const exp = expected.find((h) => h.face?.normal) || null;
  const got = bvh.intersect(origin, dir, far);
  if (!exp && !got) { misses++; continue; }
  if (!exp !== !got) { mism++; continue; }
  hits++;
  const dP = got.point.distanceTo(exp.point);
  const nA = got.normal, nB = exp.face.normal.clone().transformDirection(exp.object.matrixWorld);
  const dN = Math.abs(nA.dot(nB) - 1);
  const sameObj = got.object === exp.object;
  if (dP > 1e-4 || dN > 1e-3 || !sameObj) {
    mism++;
    if (mism <= 4) console.log(`  расхождение #${mism}: dP=${dP.toExponential(2)} dN=${dN.toExponential(2)} sameObj=${sameObj} got=${!!got} exp=${!!exp}`);
  }
}
check('сена: есть и попадания, и промахи (репрезентативно)', hits >= 40 && misses >= 10, `hits=${hits} miss=${misses}`);
check('BVH ≡ Raycaster (point/normal/object) на 150 лучах', mism === 0, `mism=${mism}/${hits + misses}`);

// ---------- 2. Кэш targets ----------
console.log('2) кэш targets: один список на версию статики');
const bv = Object.create(BoardView.prototype);
bv.world = { w: 20, h: 14, get: () => ({}) };
bv._slabs = [meshes[0], meshes[1]];
bv._objMeshes = new Map([['crate', meshes[2]], ['barrel', meshes[3]]]);
bv._wallDecor = { children: [meshes[4]] };
const t1 = bv._hoverTargets(true);
const t2 = bv._hoverTargets(true);
check('повторный вызов — тот же кэш-объект', t1 === t2);
check('в списке: slabs + objs + decor', t1.list.length === 5, `n=${t1.list.length}`);
check('dyn (пик) включает decor', t1.dyn.length === 3, `n=${t1.dyn.length}`);
const t3 = bv._hoverTargets(false);
check('без decor: dyn = только объекты', t3.dyn.length === 2 && t3.list.length === 4);
bv._slabsVer++;
const t4 = bv._hoverTargets(true);
check('bump версии → новый кэш', t4 !== t1);

// ---------- 3. Dirty-пик ----------
console.log('3) dirty-пик: в покое ноль вычислений');
bv.camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 120);
bv.raycaster = new THREE.Raycaster();
bv.target = new THREE.Vector3(0, 0, 0); // syncCamera в тактике читает target
bv.mode = 'tactical';                  // детерминированная тактическая камера
bv.baseDistance = 20; bv.pitch0 = 0.9; bv.yaw0 = 0; bv.zoom = 1;
bv.pitchDrag = 0; bv.yawDrag = 0; bv.rot = 0;
bv.w = 1000; bv.h = 800;
bv._ndc = new THREE.Vector2(0, 0);
bv._ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
bv._hit = new THREE.Vector3();
bv.syncCamera(); // фиксируем честную камеру (иинициализирует _pickCam)
bv._hoverRayHit(); // прогрев кэша пика
const h1 = bv._hoverRayHit();
check('первый пик что-то даёт (пол под камерой)', !!h1, JSON.stringify(h1 && { kind: h1.kind, plane: h1.plane }));
const h2 = bv._hoverRayHit();
check('второй вызов без сдвига — кэш (тот же объект)', h2 === h1);
const before = bv._pickDirty;
bv.syncCamera();
check('syncCamera в покое не инвалидирует пик', bv._pickDirty === before && bv._pickDirty === false);
// сдвиг указателя (через _setRay) → пересчёт
bv._setRay(650, 480);
const h3 = bv._hoverRayHit();
check('сдвиг указателя (_setRay) → новый пик', h3 !== h1);
// камера сдвинулась (орбита rot) → syncCamera пересчитал позицию → dirty
bv._hoverRayHit(); // пик по текущей камере → dirty=false
bv.rot = 1; // четверть-оборот орбиты
bv.syncCamera();
check('syncCamera при сдвиге камеры (орбита) инвалидирует пик', bv._pickDirty === true);

// ---------- 4. Честная метрика лучей ----------
console.log('4) метрика: visibility-лучи считаются в rays');
const shell = new HoverShell(bv);
shell.setEnabled(true);
const p = V3(-1, 0.05, 0);
bv.camera.position.set(p.x + 2.2, 4.6, p.z + 8.5);
bv.camera.lookAt(p.x, p.y, p.z);
bv.camera.updateProjectionMatrix();
bv.camera.updateMatrixWorld(true);
bv._slabs = [mkBox(0, 0, 30, 30, 0.05), mkBox(-3.5, 0, 1, 9, 2.8, 0.05)];
bv._slabsVer++;
const info = shell.update({ point: p, normal: V3(0, 1, 0) });
// П.5 аудита: счётчик честный. Пол (горизонталь) теперь РАДИАЛЬНЫЙ проход
// (89): 5 колец × 72 направления = 360 камерных лучей; для стен экранный
// = 676. Порог 300 ловит оба.
check('лучей: радиальный/экранный проход посчитан честно', info.rays >= 300, `rays=${info.rays}`);
check('кап честный (1500) и не превышен', info.rayLimitTotal === 1500 && info.rays <= 1500, `rays=${info.rays}`);
check('кэш-вызов без сдвига: rays = 0', (shell.update({ point: p, normal: V3(0, 1, 0) })).rays === 0);

console.log(`\nТЕСТ 22 ХОВЕР-ПЕРФ ${failed === 0 ? 'ПРОЙДЕН' : 'ПРОВАЛЕН'} ✔ (${total - failed}/${total}${failed ? `, FAIL: ${failed}` : ''})`);
process.exit(failed === 0 ? 0 : 1);
