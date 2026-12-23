// ТЕСТ 20 (#224, SHELL-ХОВЕР): экранная сферическая оболочка — приёмка
// парадигмы против марш-эталона. Признание shell только если:
//  - пол: заполненность по азимуту без дыр (12 секторов);
//  - стена: точки В ПЛОСКОСТИ грани, вертикальный разброс есть, под основанием нет;
//  - бочка: обтекание кривизны (точки на боку), растяжения нет (все точки ≤ r2+ε);
//  - матрица тело×дистанция теста 19 — те же предикаты по облаку точек;
//  - ЧЕСТНАЯ ВИДИМОСТЬ (решение юзера): поверхность за ящиком не рисуется;
//  - лимиты: ≤700 лучей на ребилд, кэш не пересобирает, камера сбрасывает.
// Марш (#223) остаётся дефолтом — тесты 17/18/19 не тронуты.
import { BoardView } from '../js/view3d.js';
import { HoverShell, HOVER_SHELL_PARAMS } from '../js/hoverShell.js';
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
// Контракт инвализации ховер-кэшей (#237): ручная подмена _slabs/_objMeshes
// в стенде обязана бампать версии — как это делает _rebuildSlabs/_rebuildObjects.
const bumpHoverCaches = () => { bv._slabsVer++; bv._objsVer++; bv._pickDirty = true; };
const { R_IN, R_OUT } = HOVER_SHELL_PARAMS;

const bv = Object.create(BoardView.prototype);
bv.world = { w: 26, h: 26, get: () => ({}) };
const floor = mkBox(0, 0, 30, 30, 0.05);
const wall = mkBox(-3.5, 0, 1, 9, 2.8, 0.05);            // фасад x=−3.0
const crate = mkBox(2.5, -1.5, 0.8, 0.8, 0.83, 0.05);    // фасад z=−1.1, крыша 0.83
const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.2, 16), new THREE.MeshBasicMaterial());
barrel.position.set(6, 0.65, 0); barrel.updateMatrixWorld(true); // ось (6,0), r=0.3
bv._slabs = [floor, wall];
bv._objMeshes = new Map([['crate', crate], ['barrel', barrel]]);
bv._slabsVer = 1; bv._objsVer = 1; // стартовая сцена — задать версии явно (контракт #237)
bv._hoverTerrain = bv._makeTerrainHover();
bv._hoverRingKey = null;
bv._makeGroundSampler = () => (() => 0.05);

// Камера: тактический ракурс на точку интереса.
bv.camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 120);
const aim = (wx, wy, wz, pos) => {
  bv.camera.position.copy(pos || V3(wx + 2.2, wy + 7.5, wz + 8.5));
  bv.camera.lookAt(wx, wy, wz);
  bv.camera.updateProjectionMatrix();
  bv.camera.updateMatrixWorld(true);
};

// Shell напрямую (sync-путь покрыт интеграционно через _hoverShellMode).
const shell = new HoverShell(bv);
shell.setEnabled(true);

let rays = 0;
const origRay = bv._hoverSurfRay.bind(bv);
bv._hoverSurfRay = (o, d, f) => { rays++; return origRay(o, d, f); };

const runShell = (p, camPos, normal) => {
  aim(p.x, p.y, p.z, camPos);
  bv._hoverRingKey = null;
  rays = 0;
  return shell.update({ point: p, normal: normal || V3(0, 1, 0) });
};

const bandPts = () => shell.grid.filter((s) => s.gBand > 0.004);
const fillPts = () => shell.grid.filter((s) => s.gFill > 0.004);

// Азимут В ПЛОСКОСТИ ГРАНИ: для вертикальных поверхностей по (y, z),
// для горизонтальных по (x, z) — XZ-азимут для стен негоден (кольцо на
// стене живёт в плоскости грани и по XZ всегда в 2-3 секторах).
const sectorsFull = (p, n) => {
  const nn = n || V3(0, 1, 0);
  const t1 = Math.abs(nn.y) > 0.5 ? V3(1, 0, 0) : V3(0, 1, 0);
  const t2 = new THREE.Vector3().crossVectors(nn, t1).normalize();
  const sectors = new Array(12).fill(0);
  for (const s of bandPts()) {
    const dx = s.p.x - p.x, dy = s.p.y - p.y, dz = s.p.z - p.z;
    const a = Math.atan2(dx * t2.x + dy * t2.y + dz * t2.z,
      dx * t1.x + dy * t1.y + dz * t1.z) + Math.PI;
    sectors[Math.min(11, Math.floor((a / (2 * Math.PI)) * 12))] += 1;
  }
  return sectors;
};

console.log('20) SHELL-ХОВЕР: экранная оболочка — приёмка парадигмы (#224)');

// ── ПОЛ: азимутальная заполненность + честность поверхности ──
{
  const p = V3(-1, 0.05, 0);
  const info = runShell(p);
  const bp = bandPts();
  check('пол: ребилд случился, сплэты есть', info && info.splats > 40, `splats=${info?.splats}`);
  check('пол: полоса заполнена (≥12 сплэтов)', bp.length >= 12, `band=${bp.length}`);
  // 12 азимутальных секторов: каждый ≥1 точки полосы
  const sectors = sectorsFull(p, V3(0, 1, 0));
  check('пол: все 12 азимутальных секторов покрыты (без дыр)',
    sectors.every((n) => n >= 1), `sectors=[${sectors.join(',')}]`);
  check('пол: все точки полосы НА поверхности (y в [0.03, 0.09])',
    bp.every((s) => s.p.y > 0.03 && s.p.y < 0.09),
    `y=[${Math.min(...bp.map((s) => s.p.y)).toFixed(2)}..${Math.max(...bp.map((s) => s.p.y)).toFixed(2)}]`);
  check('пол: все точки в оболочке (≤ r_out+ε)',
    bp.every((s) => s.p.distanceTo(p) <= R_OUT + 0.03));
  check('пол: лимит лучей ≤ 700', rays <= 700, `rays=${rays}`);
  // Кэш: та же сцена — ноль лучей.
  aim(p.x, p.y, p.z);
  rays = 0;
  shell.update({ point: p, normal: V3(0, 1, 0) });
  check('пол: кэш — повторный вызов без сдвига не тратит лучи', rays === 0, `rays=${rays}`);
  // Сдвиг 6 см — ребилд; 4 см — кэш.
  rays = 0;
  shell.update({ point: p.clone().add(V3(0.04, 0, 0)), normal: V3(0, 1, 0) });
  check('пол: сдвиг 4 см — кэш держит', rays === 0, `rays=${rays}`);
  rays = 0;
  shell.update({ point: p.clone().add(V3(0.06, 0, 0)), normal: V3(0, 1, 0) });
  check('пол: сдвиг 6 см — ребилд', rays > 0, `rays=${rays}`);
}

// ── СТЕНА: точки в плоскости грани, вертикальное кольцо, честное основание ──
{
  const p = V3(-3.0, 1.2, 0); // центр на грани стены
  const info = runShell(p, V3(-1.2, 4.6, 5.5)); // ракурс чуть сбоку-сверху
  const bp = bandPts();
  check('стена: полоса есть (≥10 сплэтов)', bp.length >= 10, `band=${bp.length}`);
  check('стена: точки В ПЛОСКОСТИ грани (|x+3.0| ≤ 4 см)',
    bp.every((s) => Math.abs(s.p.x + 3.0) <= 0.04),
    `maxOff=${Math.max(...bp.map((s) => Math.abs(s.p.x + 3.0))).toFixed(3)}`);
  check('стена: вертикальный разброс есть (кольцо в плоскости грани, ≥0.25)',
    Math.max(...bp.map((s) => s.p.y)) - Math.min(...bp.map((s) => s.p.y)) >= 0.25);
  check('стена: под основанием ничего (y ≥ 0.03)',
    bp.every((s) => s.p.y >= 0.03));
}

// ── БОЧКА: обтекание кривизны без растяжения ──
{
  const p = V3(6.3, 0.65, 0); // центр на боку бочки (силуэт x=6.3)
  const info = runShell(p, V3(4.4, 4.4, 4.6));
  const bp = bandPts();
  check('бочка: полоса есть (≥10 сплэтов)', bp.length >= 10, `band=${bp.length}`);
  check('бочка: все точки НА бочке (ось-дистанция 0.28..0.34 либо крыша)',
    bp.every((s) => {
      const ad = Math.hypot(s.p.x - 6, s.p.z);
      return (ad > 0.28 && ad < 0.34) || (ad < 0.31 && s.p.y > 1.19);
    }));
  check('бочка: растяжения нет — все точки в оболочке (≤ r_out+ε)',
    bp.every((s) => s.p.distanceTo(p) <= R_OUT + 0.03));
}

// ── ЧЕСТНАЯ ВИДИМОСТЬ (решение юзера): поверхность ЗА стеной не рисуется ──
{
  // Точка пола за стеной (стена 2.8 м, камера у пола): ВСЕ лучи области
  // ловят фасад стены на ≥1.2 м от центра (вне оболочки) → маркер пуст.
  const p = V3(-4.2, 0.05, 0);
  const info = runShell(p, V3(-1.0, 3.0, 0));
  check('видимость: точка пола за стеной — полоса НЕ рисуется (0 сплэтов)',
    bandPts().length === 0, `band=${bandPts().length}`);
  check('видимость: и заливка не рисуется', fillPts().length === 0, `fill=${fillPts().length}`);
  // Контроль: без стены та же точка — полоса есть (камера 3 м: не касательный
  // ракурс — при почти скользящем кольцо может законно пустеть, см. док).
  // NB: Raycaster бьёт и по invisible-мешам, поэтому стену убираем из целей.
  const wallRef = bv._slabs[1];
  bv._slabs = [bv._slabs[0]];
  bumpHoverCaches();
  runShell(p, V3(-1.0, 3.0, 0));
  bv._slabs = [floor, wallRef];
  bumpHoverCaches();
  check('видимость: без стены та же точка — полоса ЕСТЬ (контроль)',
    bandPts().length >= 8, `band=${bandPts().length}`);
}

// ── МАТРИЦА тело×дистанция (тест 19, но по shell-облаку) ──
{
  const inCrateBody = (pt) => pt.x > 2.05 && pt.x < 2.95 && pt.z < -1.13 && pt.z > -1.95 && pt.y > 0.06 && pt.y < 0.78;
  const onCrateFace = (pt, n) => pt.x > 2.05 && pt.x < 2.95 && Math.abs(pt.z + 1.1) <= 0.05 && n.z > 0.85;
  const onWallFace = (pt, n) => Math.abs(pt.x + 3.0) <= 0.05 && n.x > 0.85;
  const inWallBody = (pt) => pt.x < -3.03 && pt.x > -4.05 && pt.y > 0.06 && pt.y < 2.75;
  const BODIES = [
    { name: 'стена', center: (d) => V3(-3.0 + d, 0.05, 0), onFace: onWallFace, inBody: inWallBody, cam: (d) => V3(-3.0 + d + 2.6, 3.4, 3.6) },
    { name: 'ящик', center: (d) => V3(2.5, 0.05, -1.1 + d), onFace: onCrateFace, inBody: inCrateBody, cam: (d) => V3(2.5 + 2.0, 2.6, -1.1 + d + 2.4) },
  ];
  // Окно перехода shell = РАДИУС СФЕРЫ (0.43): у марша внешние кольца
  // 0.57 давали окно шире; парадигма честнее — оболочка не достаёт дальше
  // своего радиуса. Поэтому переход 0.2/0.35/0.40, чисто с 0.50.
  for (const body of BODIES) {
    for (const d of [0.20, 0.35, 0.40]) {
      const p = body.center(d);
      runShell(p, body.cam(d));
      const bp = bandPts();
      const face = bp.filter((s) => body.onFace(s.p, s.n)).length;
      const buried = bp.filter((s) => body.inBody(s.p)).length;
      check(`${body.name} @${d}: переход ЕСТЬ (≥3 точек на фасаде)`, face >= 3, `face=${face} band=${bp.length}`);
      check(`${body.name} @${d}: нет точек В ТЕЛЕ`, buried === 0, `buried=${buried}`);
    }
    {
      const p = body.center(0.50); // за радиусом сферы — чисто
      runShell(p, body.cam(0.50));
      const face = bandPts().filter((s) => body.onFace(s.p, s.n)).length;
      check(`${body.name} @0.50: за окном чисто (0 на фасаде)`, face === 0, `face=${face}`);
    }
  }
}

// ── ЗА КРАЕМ ДОСКИ: паритет с pick — плоскость земли (дев-фидбек 86, «()») ──
{
  // Доска-плита 10×10 (края ±5), курсор ЗА краем на 1.5 — весь диск в «пустоте».
  bv._slabs = [mkBox(0, 0, 10, 10, 0.05), wall];
  bv._objMeshes = new Map(); // пустой край: без объектов (бочка затеняла бы плоскость — честная видимость)
  bumpHoverCaches();
  bv._ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0); // как в view3d
  const p = V3(6.5, 0.05, 0);
  const info = runShell(p, V3(6.0, 5.5, 2.5));
  const bp = bandPts();
  check('за краем: полоса ЕСТЬ (фолбэк плоскости, ≥10 сплэтов)', bp.length >= 10, `band=${bp.length}`);
  const sectors = new Array(12).fill(0);
  for (const s of bp) {
    const a = Math.atan2(s.p.z - p.z, s.p.x - p.x) + Math.PI;
    sectors[Math.min(11, Math.floor((a / (2 * Math.PI)) * 12))] += 1;
  }
  check('за краем: кольцо ПОЛНОЕ (все 12 секторов — без «()»)',
    sectors.every((n) => n >= 1), `sectors=[${sectors.join(',')}]`);
  check('за краем: сплэты на плоскости (y = 0 ± 1 см)',
    bp.every((s) => Math.abs(s.p.y) <= 0.01), `y=${bp[0]?.p.y?.toFixed(3)}`);
  bv._slabs = [floor, wall]; // восстановить сцену
  bv._objMeshes = new Map([['crate', crate], ['barrel', barrel]]);
  bumpHoverCaches();
  bv._ground = undefined;
}

// ── СКОЛЬЗЯЩИЙ РАКУРС: поверхностный проход — кольцо в плоскости грани ──
{
  // Камера почти ВДОЛЬ стены (плоскость грани содержит луч взгляда):
  // экранный след вырождается в линию — нужен поверхностный проход.
  const p = V3(-3.0, 1.2, 0);
  const info = runShell(p, V3(-2.7, 2.0, 8.0), new THREE.Vector3(1, 0, 0));
  const bp = bandPts();
  check('скользящий ракурс: поверхностный проход включён', info?.surfacePass === true);
  check('скользящий ракурс: полоса есть (≥12 сплэтов)', bp.length >= 12, `band=${bp.length}`);
  check('скользящий ракурс: точки в плоскости грани (|x+3| ≤ 4 см)',
    bp.every((s) => Math.abs(s.p.x + 3.0) <= 0.04),
    `maxOff=${Math.max(...bp.map((s) => Math.abs(s.p.x + 3.0))).toFixed(3)}`);
  const zSpread = Math.max(...bp.map((s) => s.p.z)) - Math.min(...bp.map((s) => s.p.z));
  const ySpread = Math.max(...bp.map((s) => s.p.y)) - Math.min(...bp.map((s) => s.p.y));
  check('скользящий ракурс: кольцо РАЗВЕРНУТО в плоскости грани (z- и y-размах ≥ 0.4)',
    zSpread >= 0.4 && ySpread >= 0.4, `z=${zSpread.toFixed(2)} y=${ySpread.toFixed(2)}`);
}

// ── КОЛЬЦО БЕЗ «()» НА РАЗНЫХ РАКУРСАХ (дев-фидбек 87) ──

{
  // Почти горизонтальная камера над полом → поверхностный проход по земле.
  const p = V3(-1, 0.05, 0);
  const info = runShell(p, V3(p.x + 2.2, 1.2, p.z + 8.5));
  const sec = sectorsFull(p, V3(0, 1, 0));
  check('горизонт-камера: радиальный проход (89 — круг как у легаси)',
    info?.mode === 'radial', `mode=${info?.mode}`);
  check('горизонт-камера: кольцо полное (12/12 секторов, без «()»)',
    sec.every((n) => n >= 1), `sectors=[${sec.join(',')}]`);
  check('горизонт-камера: сплэты на земле (y ≤ 0.09)',
    bandPts().every((s) => s.p.y <= 0.09));
}
{
  // Средний ракурс (|n·view| ≈ 0.45, экранный след): эллипс-расширение должно
  // накрывать вытянутый след — все 12 секторов.
  const p = V3(-1, 0.05, 0);
  runShell(p, V3(p.x + 2.2, 4.6, p.z + 8.5));
  const sec = sectorsFull(p, V3(0, 1, 0));
  check('средний ракурс: кольцо полное (12/12 секторов, без «()»)',
    sec.every((n) => n >= 1), `sectors=[${sec.join(',')}]`);
}

// ── СРЕДНИЙ РАКУРС СТЕНЫ (25° от нормали, дев-фидбек 88): гибрид-страховка ──
{
  const p = V3(-3.0, 1.2, 0);
  const L = 6;
  const camPos = V3(p.x + L * Math.cos(0.4363), p.y + 0.4, p.z + L * Math.sin(0.4363)); // ~25°
  const info = runShell(p, camPos, new THREE.Vector3(1, 0, 0));
  const sec = sectorsFull(p, new THREE.Vector3(1, 0, 0));
  check('стена 25°: кольцо полное (12/12 секторов — гибрид/эллипс)',
    sec.every((n) => n >= 1), `sectors=[${sec.join(',')}]`);
  check('стена 25°: точки в плоскости грани (|x+3| ≤ 4 см)',
    bandPts().every((s) => Math.abs(s.p.x + 3.0) <= 0.04),
    `maxOff=${Math.max(...bandPts().map((s) => Math.abs(s.p.x + 3.0))).toFixed(3)}`);
  void info;
}

// ── Камера-кэш: поворот камеры сбрасывает ребилд ──
{
  const p = V3(-1, 0.05, 0);
  runShell(p, V3(1.2, 7.5, 8.5));
  rays = 0;
  aim(p.x, p.y, p.z, V3(2.2, 7.5, 8.5)); // камера сдвинулась
  shell.update({ point: p, normal: V3(0, 1, 0) });
  check('кэш: сдвиг камеры ≥ 5 см → ребилд', rays > 0, `rays=${rays}`);
}

console.log(`${failed ? `✖ ПРОВАЛЕНО: ${failed} (из ${total})` : `ТЕСТ 20 SHELL-ХОВЕР ПРОЙДЕН ✔ (${total} проверок)`}`);
process.exit(failed ? 1 : 0);
