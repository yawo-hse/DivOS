// ТЕСТ 18 (#223, гибрид): ОБТЕКАЮЩЕЕ КОЛЬЦО — дуговой марш (направляющие на
// окружности + проба поверхности) + фолды через рёбра + SDF-полоса в шейдере.
// Спека юзера: кольцо обтекает объекты и рельеф без растяжения («капля»,
// «зигзаг», «смятие» со скринов #223); у ребра нет ни упора, ни перескока.
// Метрика — СТАНЦИИ из _hoverRingInfo (холст прозрачен вне SDF-полосы).
import { BoardView } from '../js/view3d.js';
import * as THREE from '../js/vendor/three.module.js';

let failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`  ${cond ? 'OK  ' : 'FAIL'} ${name}${cond ? '' : ` ${extra}`}`);
  if (!cond) failed++;
};

const mkBox = (cx, cz, w, d, hTop, hBot = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, hTop - hBot, d), new THREE.MeshBasicMaterial());
  m.position.set(cx, (hTop + hBot) / 2, cz);
  m.updateMatrixWorld(true);
  return m;
};
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

const makeStand = () => {
  const bv = Object.create(BoardView.prototype);
  bv.world = { w: 26, h: 26, get: () => ({}) };
  const floor = mkBox(0, 0, 30, 30, 0.05);
  const wall = mkBox(-3.5, 0, 1, 9, 2.8, 0.05);          // фасад x=−3, крыша 2.8
  const crate = mkBox(2.5, -1.5, 0.8, 0.8, 0.83, 0.05);  // фасад z=−1.1, крыша 0.83
  const slope = mkBox(-8, 0, 6, 6, 0.6, 0.5);            // наклонная плита ниже
  slope.rotation.x = (20 * Math.PI) / 180;
  slope.position.set(-8, 0.1, 0);
  slope.updateMatrixWorld(true);
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.45, 1.2, 24, 1, true),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  barrel.position.set(6, 0.6, 0);
  barrel.updateMatrixWorld(true);
  bv._slabs = [floor, wall, slope];
  bv._objMeshes = new Map([['crate', crate], ['barrel', barrel]]);
  bv._hoverTerrain = bv._makeTerrainHover();
  bv._hoverRingKey = null;
  bv._makeGroundSampler = () => (() => 0.05);
  return bv;
};

const run = (bv, hit) => {
  bv._hoverRingKey = null;
  bv._updateHoverRing(hit);
  return bv._hoverRingInfo;
};
// Отклонение станций от направляющих: растяжение = большое отклонение.
const guideDev = (info) => {
  const C = info.center, rMid = 0.39;
  let maxDev = 0;
  const M = info.stations.length - 1; // последняя = копия первой
  for (let i = 0; i < M; i++) {
    const a = (i / M) * Math.PI * 2;
    const gx = C[0] + info.t1.x * Math.cos(a) * rMid + info.t2.x * Math.sin(a) * rMid;
    const gy = C[1] + info.t1.y * Math.cos(a) * rMid + info.t2.y * Math.sin(a) * rMid;
    const gz = C[2] + info.t1.z * Math.cos(a) * rMid + info.t2.z * Math.sin(a) * rMid;
    const st = info.stations[i];
    maxDev = Math.max(maxDev, Math.hypot(st.p[0] - gx, st.p[1] - gy, st.p[2] - gz));
  }
  return maxDev;
};
const normStats = (info, pick) => {
  let n = 0;
  for (const st of info.stations) if (pick(st.n)) n++;
  return n;
};

console.log('18) ОБТЕКАЮЩЕЕ КОЛЬЦО #223: дуговой марш без растяжения, SDF-полоса');
{
  const bv = makeStand();

  // ── 1. Плоские вырождения точны ──
  let info = run(bv, { point: V3(0.5, 0.05, 0.5), normal: V3(0, 1, 0) });
  check('пол: станции на земле (Y ≈ 0.08), нормали вверх (все 73 с замыканием)',
    info.stations.every((st) => Math.abs(st.p[1] - 0.08) < 0.02)
    && normStats(info, (n) => n[1] > 0.9) === info.stations.length);
  check('пол: без растяжения (отклонение от направляющих ≤ halfW+5мм)',
    guideDev(info) <= 0.23, `dev=${guideDev(info).toFixed(3)}`);
  check('пол: полный холст 5 колец (576 трис) и веер диска (72 трис)',
    bv._hoverTerrainRing.geometry.index.count / 3 === 576
    && bv._hoverTerrainDisc.geometry.index.count / 3 === 72);
  const rp = bv._hoverTerrainRing.geometry.attributes.position;
  const rr = bv._hoverTerrainRing.geometry.attributes.aRadius;
  // 2D-ХОЛСТ (#224): радиальная сетка — вершина(ρ,θ) лежит на поверхности
  // на расстоянии ≈ ρ от центра (плоский пол: горизонтальная проекция).
  const C = info.center;
  let canvasOk = rr.count === rp.count && rp.count === 365;
  const seenR = new Set();
  for (let v = 0; v < rp.count && canvasOk; v++) {
    const rho = rr.getX(v);
    seenR.add(rho.toFixed(2));
    const d = Math.hypot(rp.getX(v) - C[0], rp.getZ(v) - C[2]);
    if (Math.abs(d - rho) > 0.03) canvasOk = false;
  }
  check('пол: холст — радиальная сетка 5 колец (0.21..0.57), вершины на своих радиусах (±3 см)',
    canvasOk && seenR.size === 5, `rings=${[...seenR].join(',')}`);
  check('полоса рисуется шейдером: uniforms uInner=0.35, uOuter=0.43, mode кольца/диски различны',
    bv._hoverTerrainRingMat.uniforms.uInner.value === 0.35
    && bv._hoverTerrainRingMat.uniforms.uOuter.value === 0.43
    && bv._hoverTerrainRingMat.uniforms.uMode.value === 0
    && bv._hoverTerrainDiscMat.uniforms.uMode.value === 1);

  // ── 2. Вертикальная грань: кольцо в плоскости грани ──
  info = run(bv, { point: V3(-3, 1.4, 0), normal: V3(1, 0, 0) });
  check('стена: кольцо в плоскости грани (станции на x=−2.97±1см, нормали горизонтальны)',
    info.stations.every((st) => Math.abs(st.p[0] + 2.97) < 0.01)
    && normStats(info, (n) => Math.abs(n[1]) < 0.5) === info.stations.length);
  check('стена: без растяжения', guideDev(info) <= 0.23, `dev=${guideDev(info).toFixed(3)}`);

  // ── 3. КРИВИЗНА — главный регресс скринов #223 ──
  // Наклонная плита 20°: старый луч-от-центра давал «пузырь/хвост».
  const slopeN = V3(0, Math.cos(0.349), Math.sin(0.349)).normalize();
  info = run(bv, { point: V3(-8, 0.147, 0), normal: slopeN });
  check('склон 20°: станции на плите (нормали ≈ нормали склона), без растяжения',
    guideDev(info) <= 0.23 && normStats(info, (n) => n[1] > 0.8) >= info.stations.length - 3,
    `dev=${guideDev(info).toFixed(3)}`);
  // Бочка (вертикальная кривизна): старый код давал dev 1.15.
  info = run(bv, { point: V3(6, 0.6, 0.45), normal: V3(0, 0, 1) });
  check('бочка: кольцо обтекает вертикальную кривизну без растяжения (dev ≤ 0.25)',
    guideDev(info) <= 0.25, `dev=${guideDev(info).toFixed(3)}`);
  check('бочка: станции на поверхности бочки (нормали горизонтальны, Y в границах 0..1.2)',
    normStats(info, (n) => Math.abs(n[1]) < 0.5) === info.stations.length
    && info.stations.every((st) => st.p[1] > 0 && st.p[1] < 1.21));

  // ── 4. Перелив через верхнее ребро стены на крышу (обтекание #222) ──
  info = run(bv, { point: V3(-3, 2.75, 0), normal: V3(1, 0, 0) });
  check('стена у верхнего ребра: часть станций заворачивает НА КРЫШУ (нормали вверх, Y=2.83)',
    normStats(info, (n) => n[1] > 0.9) > 15
    && Math.max(...info.stations.map((st) => st.p[1])) > 2.79,
    `nUp=${normStats(info, (n) => n[1] > 0.9)}`);

  // ── 5. Огибание бокового ребра ящика на боковую грань ──
  info = run(bv, { point: V3(2.85, 0.5, -1.1), normal: V3(0, 0, 1) });
  check('ящик у бокового ребра: дуга завернула на боковую грань (нормали (+1,0,0))',
    normStats(info, (n) => n[0] > 0.85) > 15, `nSide=${normStats(info, (n) => n[0] > 0.85)}`);
  check('ящик у бокового ребра: станции НЕ висят в воздухе (Y ≤ крыша+5см, ≥ пол−1см)',
    info.stations.every((st) => st.p[1] <= 0.9 && st.p[1] >= 0.04),
    `Ymax=${Math.max(...info.stations.map((st) => st.p[1])).toFixed(2)}`);

  // ── 5b. ПОЛ → СТЕНА: луч «вперёд» — кольцо загибается на фасад (#224) ──
  info = run(bv, { point: V3(-2.7, 0.05, 0), normal: V3(0, 1, 0) }); // 0.3 от фасада
  check('пол у стены (0.3): часть станций ЗАГИБАЕТСЯ на фасад (нормали (+1,0,0))',
    normStats(info, (n) => n[0] > 0.9) > 15, `nFace=${normStats(info, (n) => n[0] > 0.9)}`);
  check('пол у стены (0.3): загиб у основания — станции Y ≤ 0.35, без провалов',
    info.stations.every((st) => st.p[1] >= -0.01 && st.p[1] <= 0.35),
    `Ymax=${Math.max(...info.stations.map((st) => st.p[1])).toFixed(2)}`);
  info = run(bv, { point: V3(-2.4, 0.05, 0), normal: V3(0, 1, 0) }); // 0.6 от фасада
  check('пол у стены (0.6): кольцо плоское на полу (фасад за радиусом — не загибается)',
    normStats(info, (n) => n[0] > 0.9) === 0
    && info.stations.every((st) => Math.abs(st.p[1] - 0.08) < 0.02),
    `nFace=${normStats(info, (n) => n[0] > 0.9)}`);

  // ── 6. Вогнутый угол: пол у стены — подъём по стенке ──
  info = run(bv, { point: V3(-2.8, 0.05, 0), normal: V3(0, 1, 0) });
  check('пол у стены: станции поднялись по фасаду (нормали (+1,0,0) у части станций)',
    normStats(info, (n) => n[0] > 0.9) > 15, `nFace=${normStats(info, (n) => n[0] > 0.9)}`);
  check('пол у стены: подъём у основания (станции Y ≤ 0.6, не проваливаются под пол)',
    info.stations.every((st) => st.p[1] >= -0.01 && st.p[1] <= 0.6),
    `Ymax=${Math.max(...info.stations.map((st) => st.p[1])).toFixed(2)}`);

  // ── 7. НЕПРЕРЫВНОСТЬ через ребро: морф станции-в-станцию ──
  const steps = [
    { point: V3(-3, 2.6, 0), normal: V3(1, 0, 0) },
    { point: V3(-3, 2.7, 0), normal: V3(1, 0, 0) },
    { point: V3(-3, 2.78, 0), normal: V3(1, 0, 0) },
    { point: V3(-3.05, 2.8, 0), normal: V3(0, 1, 0) },
    { point: V3(-3.15, 2.8, 0), normal: V3(0, 1, 0) },
    { point: V3(-3.3, 2.8, 0), normal: V3(0, 1, 0) },
  ];
  // Направленный Хаусдорф (prev → cur): каждая старая станция обязана
  // найти новую соседа рядом. Индексное сравнение некорректно: при скачке
  // нормали на 90° азимутальная нумерация поворачивается (в игре нормаль
  // меняется плавно, поэтому индексы непрерывны — здесь проверяем геометрию).
  let maxJump = 0;
  let prev = null;
  for (const h of steps) {
    const cur = run(bv, h).stations;
    if (prev) {
      for (const a of prev) {
        let best = 1e9;
        for (const b of cur) {
          best = Math.min(best, Math.hypot(
            a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]));
        }
        maxJump = Math.max(maxJump, best);
      }
    }
    prev = cur;
  }
  check('непрерывность через ребро: Хаусдорф станций за шаг < 0.3 (слежение за указателем, без снапа)',
    maxJump < 0.3, `maxJump=${maxJump.toFixed(3)}`);

  // ── 8. Кеш: тот же hit не пересобирает геометрию ──
  run(bv, { point: V3(-3, 1.4, 0), normal: V3(1, 0, 0) });
  const g1 = bv._hoverTerrainRing.geometry;
  bv._updateHoverRing({ point: V3(-3, 1.4, 0), normal: V3(1, 0, 0) });
  check('кеш: повторный вызов с той же точкой/нормалью не пересобирает геометрию',
    bv._hoverTerrainRing.geometry === g1);
}

console.log(failed ? `\n✖ ОБТЕКАНИЕ #223: ПРОВАЛЕНО ${failed}` : '\nТЕСТ 18 ОБТЕКАЮЩЕЕ КОЛЬЦО (ГИБРИД) ПРОЙДЕН ✔');
process.exit(failed ? 1 : 0);
