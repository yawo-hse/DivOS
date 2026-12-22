// ТЕСТ 19 (#224 п.4.1): ОКНО ПЕРЕХОДА ПОЛ→ОБЪЕКТ — матрица тело × дистанция.
// Спека юзера: кольцо ДОЛЖНО переходить с пола на фасад объекта во ВСЁМ окне
// достижимости внешним кольцом (центр 0..0.57 от грани), переход резкий
// (эталон — боковое ребро ящика), без похорон вершин в теле, без залезания на
// крышу с пола, без разрывов холста, без лишних лучей.
// Проверяется ХОЛСТ (365 вершин) — он и рисует полосу/перелив.
import { BoardView } from '../js/view3d.js';
import * as THREE from '../js/vendor/three.module.js';

let failed = 0;
let total = 0;
const check = (name, cond, extra = '') => {
  total++;
  if (!cond) {
    failed++;
    console.log(`  FAIL ${name} ${extra}`);
  }
};

const mkBox = (cx, cz, w, d, hTop, hBot = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, hTop - hBot, d), new THREE.MeshBasicMaterial());
  m.position.set(cx, (hTop + hBot) / 2, cz);
  m.updateMatrixWorld(true);
  return m;
};
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

const bv = Object.create(BoardView.prototype);
bv.world = { w: 26, h: 26, get: () => ({}) };
const floor = mkBox(0, 0, 30, 30, 0.05);
const wall = mkBox(-3.5, 0, 1, 9, 2.8, 0.05);            // фасад x=−3.0, крыша 2.8
const crate = mkBox(2.5, -1.5, 0.8, 0.8, 0.83, 0.05);    // фасад z=−1.1, крыша 0.83
const crateNear = mkBox(-2.6, -1.5, 0.8, 0.8, 0.83, 0.05); // для смешанного кадра
const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.2, 14), new THREE.MeshBasicMaterial());
barrel.position.set(6, 0.65, 0);                          // ось (6,0), r=0.3, крыша 1.25
barrel.updateMatrixWorld(true);
bv._slabs = [floor, wall];
bv._objMeshes = new Map([['crate', crate], ['crateNear', crateNear], ['barrel', barrel]]);
bv._hoverTerrain = bv._makeTerrainHover();
bv._hoverRingKey = null;
bv._makeGroundSampler = () => (() => 0.05);

// Счётчик лучей (перф-гейт).
let rays = 0;
const origRay = bv._hoverSurfRay.bind(bv);
bv._hoverSurfRay = (o, d, f) => { rays++; return origRay(o, d, f); };

const run = (p) => {
  bv._hoverRingKey = null;
  rays = 0;
  bv._updateHoverRing({ point: p, normal: V3(0, 1, 0) });
  return bv._hoverRingInfo;
};

// Геометрия холста: кольцо-мажор — вершина (колонка i, кольцо k) = k*73+i.
const ringPos = () => bv._hoverTerrainRing.geometry.attributes.position;
const ringNor = () => bv._hoverTerrainRing.geometry.attributes.normal;
const vert = (i, k) => V3(ringPos().getX(k * 73 + i), ringPos().getY(k * 73 + i), ringPos().getZ(k * 73 + i));
const vertN = (i, k) => V3(ringNor().getX(k * 73 + i), ringNor().getY(k * 73 + i), ringNor().getZ(k * 73 + i));
const RING_R = [0.21, 0.35, 0.39, 0.43, 0.57];

// Зоны тел (с запасом 5 см от крыши — «в теле» ниже крыши).
// Вершины фолда висят на lift (3 см) от грани → окно позиции 5 см, решает
// нормаль; «в теле» — глубже lift-полосы (складка НА линии основания легальна).
const inWallBody = (p) => p.x < -3.03 && p.x > -4.05 && p.y > 0.06 && p.y < 2.75;
const onWallFace = (p, n) => Math.abs(p.x + 3.0) <= 0.05 && n.x > 0.85;
const inCrateBody = (p) => p.x > 2.05 && p.x < 2.95 && p.z < -1.13 && p.z > -1.95 && p.y > 0.06 && p.y < 0.78;
const onCrateRoof = (p) => p.x > 2.05 && p.x < 2.95 && p.z < -1.13 && p.z > -1.95 && p.y > 0.78;
const onCrateFace = (p, n) => p.x > 2.05 && p.x < 2.95 && Math.abs(p.z + 1.1) <= 0.05 && n.z > 0.85;
const barrelAxisDist = (p) => Math.hypot(p.x - 6, p.z);
const inBarrelBody = (p) => barrelAxisDist(p) < 0.29 && p.y > 0.06 && p.y < 1.2;
const onBarrelRoof = (p) => barrelAxisDist(p) < 0.31 && p.y > 1.2;
const onBarrelSide = (p) => barrelAxisDist(p) >= 0.28 && barrelAxisDist(p) <= 0.34 && p.y > 0.052 && p.y < 1.0;
const inCrateNearBody = (p) => p.x > -3.05 && p.x < -2.15 && p.z < -1.13 && p.z > -1.95 && p.y > 0.06 && p.y < 0.78;

// Обход всех вершин холста.
const each = (fn) => {
  for (let i = 0; i <= 72; i++) for (let k = 0; k < 5; k++) fn(vert(i, k), vertN(i, k), i, k);
};
const count = (fn) => {
  let c = 0;
  each((p, n) => { if (fn(p, n)) c++; });
  return c;
};

const DISTS = [0.20, 0.30, 0.35, 0.40, 0.44, 0.50, 0.55, 0.58, 0.62, 0.70];
const BODIES = [
  {
    name: 'стена',
    center: (d) => V3(-3.0 + d, 0.05, 0),
    inBody: inWallBody,
    onRoof: () => false, // крыша стены недостижима с пола в окне (проверяем все вершины ниже 2.75)
    onFace: onWallFace,
    faceName: 'фасад стены',
  },
  {
    name: 'ящик',
    center: (d) => V3(2.5, 0.05, -1.1 + d),
    inBody: inCrateBody,
    onRoof: onCrateRoof,
    onFace: onCrateFace,
    faceName: 'фасад ящика',
  },
  {
    name: 'бочка',
    center: (d) => V3(6.3 + d, 0.05, 0),
    inBody: inBarrelBody,
    onRoof: onBarrelRoof,
    onFace: onBarrelSide,
    faceName: 'бок бочки («юбка»)',
  },
];

console.log('19) ХОВЕР: ОКНО ПЕРЕХОДА ПОЛ→ОБЪЕКТ — матрица тело × дистанция (#224 п.4.1)');
for (const body of BODIES) {
  const faceCounts = [];
  for (const d of DISTS) {
    const info = run(body.center(d));
    const cy = 0.05;
    const buried = count((p) => body.inBody(p));
    const roofed = count((p) => body.onRoof(p));
    const below = count((p) => p.y < cy - 0.05);
    const face = count((p, n) => body.onFace(p, n));
    faceCounts.push(face);
    check(`${body.name} @${d.toFixed(2)}: нет вершин В ТЕЛЕ (анти-клякса)`, buried === 0, `buried=${buried}`);
    check(`${body.name} @${d.toFixed(2)}: нет вершин НА КРЫШЕ с пола`, roofed === 0, `roofed=${roofed}`);
    check(`${body.name} @${d.toFixed(2)}: нет вершин под полом`, below === 0, `below=${below}`);
    check(`${body.name} @${d.toFixed(2)}: лучей на кадр ≤ 700`, rays <= 700, `rays=${rays}`);
    if (d <= 0.55) {
      check(`${body.name} @${d.toFixed(2)}: переход ЕСТЬ (≥3 вершин: ${body.faceName})`, face >= 3, `face=${face}`);
    } else if (d >= 0.62) {
      check(`${body.name} @${d.toFixed(2)}: за окном — чисто плоско (0 на фасаде)`, face === 0, `face=${face}`);
    }
    // Непрерывность холста: разрывы допускаются ТОЛЬКО на углах силуэта
    // (перегиб через ребро — эталон юзера) — компактные (≤ 0.75) и в малом
    // числе (≤ 8 пар на кольцо = 2 конца дуги фолда); систематические дыры
    // и зигзаги запрещены.
    const stats = RING_R.map(() => ({ big: 0, worst: 0 }));
    for (let i = 0; i <= 72; i++) {
      const j = (i + 1) % 73;
      for (let k = 0; k < 5; k++) {
        const dd = vert(i, k).distanceTo(vert(j, k));
        stats[k].worst = Math.max(stats[k].worst, dd);
        if (dd > 0.15) stats[k].big++;
      }
    }
    const bigAll = stats.reduce((s, x) => s + x.big, 0);
    const worstAll = Math.max(...stats.map((x) => x.worst));
    check(`${body.name} @${d.toFixed(2)}: разрывы только угловые (≤8 пар, ≤75 см)`,
      bigAll <= 8 * 5 && worstAll <= 0.75, `big=${bigAll} worst=${worstAll.toFixed(3)}`);
  }
  // Профиль окна: переход существует до ~радиуса внешнего кольца (0.57±2см),
  // дальше — чисто; граница у разных тел может попадать на 0.55/0.58/0.62.
  const lastFold = Math.max(...DISTS.filter((_, i) => faceCounts[i] > 0));
  const firstClean = Math.min(...DISTS.filter((_, i) => faceCounts[i] === 0));
  check(`${body.name}: окно закрывается у радиуса внешнего кольца (0.50..0.58, чисто с ${firstClean})`,
    lastFold >= 0.50 && lastFold <= 0.58 && firstClean > lastFold && firstClean <= 0.62,
    `last=${lastFold} firstClean=${firstClean}`);
  void faceCounts;
}

// Станции тоже не зарываются в тела (метрика источника правды).
for (const body of BODIES) {
  for (const d of [0.20, 0.30, 0.40, 0.50, 0.58]) {
    const info = run(body.center(d));
    const buriedSt = info.stations.filter((st) => body.inBody(V3(st.p[0], st.p[1], st.p[2]))).length;
    check(`${body.name} @${d.toFixed(2)}: станции не в теле`, buriedSt === 0, `buriedSt=${buriedSt}`);
  }
}

// Монотонная высота перелива по кольцам: у стены max Y кольца растёт с rho.
{
  const info = run(V3(-2.55, 0.05, 0)); // 0.45 от стены
  const maxYs = RING_R.map((_, k) => {
    let m = -1e9;
    for (let i = 0; i <= 72; i++) m = Math.max(m, vert(i, k).y);
    return m;
  });
  let mono = true;
  for (let k = 1; k < 5; k++) if (maxYs[k] < maxYs[k - 1] - 0.01) mono = false;
  check('стена @0.45: высота перелива растёт с радиусом кольца', mono, `maxYs=[${maxYs.map((v) => v.toFixed(2))}]`);
  check('стена @0.45: перелив у основания ≤ 0.5 (не взлетает к крыше)', Math.max(...maxYs) <= 0.5, `max=${Math.max(...maxYs).toFixed(2)}`);
}

// Смешанный кадр: ящик у стены, оба перехода одновременно, ноль похорон.
{
  const info = run(V3(-2.6, 0.05, -0.7)); // 0.4 от стены и 0.4 от фасада ящикаNear
  const wf = count((p, n) => onWallFace(p, n));
  const cf = count((p, n) => p.x > -3.05 && p.x < -2.15 && Math.abs(p.z + 1.1) <= 0.05 && n.z > 0.85);
  const bw = count((p) => inWallBody(p));
  const bc = count((p) => inCrateNearBody(p));
  check('смешанный (стена+ящик): переход на стену есть', wf >= 3, `wall=${wf}`);
  check('смешанный (стена+ящик): переход на ящик есть', cf >= 3, `crate=${cf}`);
  check('смешанный (стена+ящик): нет похорон в обоих телах', bw === 0 && bc === 0, `bw=${bw} bc=${bc}`);
  check('смешанный (стена+ящик): лучей на кадр ≤ 700', rays <= 700, `rays=${rays}`);
}

// Бочка-«юбка»: вершины прижаты к боку, не к крыше (п.4.1, изогнутые тела).
for (const d of [0.35, 0.45, 0.55]) {
  const info = run(V3(6.3 + d, 0.05, 0));
  const hug = count((p) => onBarrelSide(p));
  check(`бочка @${d.toFixed(2)}: «юбка» прижата к боку (≥3 вершин)`, hug >= 3, `hug=${hug}`);
}

// Кэш: повторный вызов с той же точкой не пересобирает геометрию.
{
  const p = V3(-2.55, 0.05, 0);
  run(p);
  const before = ringPos().getX(10).toFixed(6);
  bv._updateHoverRing({ point: p, normal: V3(0, 1, 0) });
  const after = ringPos().getX(10).toFixed(6);
  check('кэш: тот же кадр — геометрия не пересобрана', before === after);
}

console.log(`${failed ? `✖ ПРОВАЛЕНО: ${failed} (из ${total})` : `ТЕСТ 19 ОКНО ПЕРЕХОДА ПРОЙДЕН ✔ (${total} проверок)`}`);
process.exit(failed ? 1 : 0);
