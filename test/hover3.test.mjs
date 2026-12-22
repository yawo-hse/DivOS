// ТЕСТ 18 (#222, вариант A): ОБТЕКАЮЩЕЕ КОЛЬЦО — станции проецируются на
// фактические поверхности и перетекают через рёбра. Спека юзера: ховер
// плавно переходит с объекта на объект, «обтекая» их; у ребра нет ни
// «упора», ни «перескакивания». Плоские случаи вырождаются точно.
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

const makeStand = () => {
  const bv = Object.create(BoardView.prototype);
  bv.world = { w: 26, h: 26, get: () => ({}) };
  const floor = mkBox(0, 0, 30, 30, 0.05);
  const wall = mkBox(-3.5, 0, 1, 9, 2.8, 0.05);      // фасад x=−3, крыша y=2.8
  const crate = mkBox(2.5, -1.5, 0.8, 0.8, 0.83, 0.05); // фасад z=−1.1, крыша 0.83
  bv._slabs = [floor, wall];
  bv._objMeshes = new Map([['crate', crate]]);
  bv._hoverTerrain = bv._makeTerrainHover();
  bv._hoverRingKey = null;
  return bv;
};

const ringGeom = (bv) => bv._hoverTerrainRing.geometry;
const ringStats = (bv) => {
  const g = ringGeom(bv);
  const p = g.attributes.position, n = g.attributes.normal;
  let lo = 1e9, hi = -1e9, nUp = 0, nSide = 0;
  for (let v = 0; v < p.count; v++) {
    lo = Math.min(lo, p.getY(v));
    hi = Math.max(hi, p.getY(v));
    if (n.getY(v) > 0.9) nUp++;
    else if (Math.abs(n.getY(v)) < 0.5) nSide++;
  }
  return { lo, hi, nUp, nSide, tris: g.index.count / 3 };
};

console.log('18) ОБТЕКАЮЩЕЕ КОЛЬЦО: перелив через рёбра без перескоков (вариант A, #222)');
{
  const bv = makeStand();
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

  // ── 1. Плоские вырождения точны ──
  bv._hoverRingKey = null;
  bv._updateHoverRing({ point: V3(0.5, 0.05, 0.5), normal: V3(0, 1, 0) });
  let st = ringStats(bv);
  check('пол: плоский кружок (разброс Y < 1 см), все нормали вверх',
    st.hi - st.lo < 0.01 && st.nUp === 146, `dY=${(st.hi - st.lo).toFixed(3)} nUp=${st.nUp}`);
  check('пол: полное кольцо и полный диск (144/72 трис)',
    st.tris === 144 && bv._hoverTerrainDisc.geometry.index.count / 3 === 72);
  const rp = ringGeom(bv).attributes.position;
  const radiiOk = [];
  for (let v = 0; v < rp.count; v++) {
    const r = Math.hypot(rp.getX(v) - 0.5, rp.getZ(v) - 0.5);
    radiiOk.push(Math.abs(r - 0.35) < 0.012 || Math.abs(r - 0.43) < 0.012
      || Math.abs(r - 0.39) < 0.012); // rMid-станции диска тоже в кольце
  }
  check('пол: вершины на кромках 0.35/0.43 (±1.2 см)', radiiOk.every(Boolean));
  bv._hoverRingKey = null;
  bv._updateHoverRing({ point: V3(-3, 1.4, 0), normal: V3(1, 0, 0) });
  st = ringStats(bv);
  check('стена: вертикальное кольцо в плоскости грани (все нормали горизонтальны)',
    st.nSide === 146 && st.hi - st.lo > 0.85, `nSide=${st.nSide} dY=${(st.hi - st.lo).toFixed(2)}`);

  // ── 2. Перелив через ВЕРХНЕЕ ребро стены на крышу ──
  bv._hoverRingKey = null;
  bv._updateHoverRing({ point: V3(-3, 2.75, 0), normal: V3(1, 0, 0) });
  st = ringStats(bv);
  check('стена у верхнего ребра: часть станций легла НА КРЫШУ (нормали вверх)',
    st.nUp > 20, `nUp=${st.nUp}`);
  check('стена у верхнего ребра: станции на крыше на высоте крыши (Y ≥ 2.8)',
    st.hi > 2.79 && st.lo < 2.75, `Y[${st.lo.toFixed(2)}..${st.hi.toFixed(2)}]`);
  const dtris = bv._hoverTerrainDisc.geometry.index.count / 3;
  check('стена у верхнего ребра: клинья диска на фолде срезаны (диск < 72 трис)',
    dtris < 72 && dtris > 0, `d=${dtris}`);

  // ── 3. Огибание БОКОВОГО ребра ящика: дуга продолжается на боковую грань ──
  bv._hoverRingKey = null;
  bv._updateHoverRing({ point: V3(2.85, 0.5, -1.1), normal: V3(0, 0, 1) });
  st = ringStats(bv);
  let onSide = 0;
  const rnS = ringGeom(bv).attributes.normal;
  for (let v = 0; v < rnS.count; v++) if (rnS.getX(v) > 0.85) onSide++;
  check('ящик у бокового ребра: дуга завернула на БОКОВУЮ грань (нормали (+1,0,0))',
    onSide > 20, `onSide=${onSide} nUp=${st.nUp}`);
  check('ящик у бокового ребра: станции не висят в воздухе (Y ≤ 0.9 при крыше 0.83)',
    st.hi < 0.9, `hi=${st.hi.toFixed(2)}`);

  // ── 4. Вогнутый угол: пол у стены — подъём ПО СТЕНКЕ (без погружения) ──
  bv._hoverRingKey = null;
  bv._updateHoverRing({ point: V3(-2.8, 0.05, 0), normal: V3(0, 1, 0) });
  st = ringStats(bv);
  check('пол у стены: станции поднялись по фасаду (есть горизонтальные нормали)',
    st.nSide > 20, `nSide=${st.nSide}`);
  check('пол у стены: подъём у основания (Y в диапазоне 0.06..0.6)',
    st.lo > 0.055 && st.hi < 0.6, `Y[${st.lo.toFixed(2)}..${st.hi.toFixed(2)}]`);
  // Вершины на фасаде: climbed-станции стоят на x = −3 + lift
  let onFace = 0;
  const rn = ringGeom(bv).attributes.normal;
  for (let v = 0; v < rn.count; v++) if (rn.getX(v) > 0.9) onFace++;
  check('пол у стены: станции СТОЯТ на фасаде (нормаль (+1,0,0) у части вершин)',
    onFace > 20, `onFace=${onFace}`);

  // ── 5. НЕПРЕРЫВНОСТЬ: указатель пересекает верхнее ребро ──
  // 8 шагов: фасад (y 2.6→2.78) → крыша (x −3.05→−3.3). Вершины 1:1 —
  // максимальное смещение вершины между шагами обязано быть малым.
  const steps = [
    { point: V3(-3, 2.6, 0), normal: V3(1, 0, 0) },
    { point: V3(-3, 2.7, 0), normal: V3(1, 0, 0) },
    { point: V3(-3, 2.78, 0), normal: V3(1, 0, 0) },
    { point: V3(-3.05, 2.8, 0), normal: V3(0, 1, 0) },
    { point: V3(-3.15, 2.8, 0), normal: V3(0, 1, 0) },
    { point: V3(-3.3, 2.8, 0), normal: V3(0, 1, 0) },
  ];
  let prev = null, maxJump = 0;
  for (const h of steps) {
    bv._hoverRingKey = null;
    bv._updateHoverRing(h);
    const g = ringGeom(bv).attributes.position;
    if (prev) {
      for (let v = 0; v < g.count; v++) {
        const d = Math.hypot(g.getX(v) - prev.getX(v), g.getY(v) - prev.getY(v), g.getZ(v) - prev.getZ(v));
        maxJump = Math.max(maxJump, d);
      }
    } else {
      prev = ringGeom(bv).attributes.position;
    }
    prev = g;
  }
  check('непрерывность через ребро: макс смещение вершины за шаг < 0.35 (нет перескока)',
    maxJump < 0.35, `maxJump=${maxJump.toFixed(3)}`);

  // ── 6. Кеш: тот же hit не пересобирает геометрию ──
  bv._hoverRingKey = null;
  bv._updateHoverRing({ point: V3(-3, 1.4, 0), normal: V3(1, 0, 0) });
  const g1 = ringGeom(bv);
  bv._updateHoverRing({ point: V3(-3, 1.4, 0), normal: V3(1, 0, 0) });
  check('кеш: повторный вызов с той же точкой/нормалью не пересобирает геометрию',
    ringGeom(bv) === g1);
}

console.log(failed ? `\n✖ ОБТЕКАНИЕ: ПРОВАЛЕНО ${failed}` : '\nТЕСТ 18 ОБТЕКАЮЩЕЕ КОЛЬЦО ПРОЙДЕН ✔');
process.exit(failed ? 1 : 0);
