// =============================================================
// DivOS — rayBvh: компактный треугольный BVH для ховер-рейкастов
// (перф-аудит #237, п.2). Аудит: 700+ лучей на ребилд × merged slab-геометрия
// (сотни квадов) = полный проход треугольников каждый луч. BVH даёт
// log2(N) узлов на луч. Свои ~170 строк вместо three-mesh-bvh: внешний
// модуль импортирует bare 'three' (в браузере без import map не
// резолвится), а нам нужен только nearest-hit + side-семантика three.
//
// Контракт: СТРОГОЕ соответствие THREE.Raycaster.intersectObjects
// (ближайшее попадание, material.side Front/Back/Double, рекурсивно
// по потомкам) — закреплено golden-тестом hover6 (случайные лучи,
// сравнение point/normal/object с Raycaster).
// Меши предполагаются СТАТИЧНЫМИ (slabs/wallDecor): matrixWorld читается
// на build; движение мешей → инвалидация кеша (view3d._slabsVer).
// =============================================================
import * as THREE from './vendor/three.module.js';

const EPS = 1e-8;      // барицентрический допуск (границы рёбер — общие вершины квадов)
const T_MIN = 1e-6;    // min t (не hitting origin)
const LEAF = 8;        // треугольников в листе

/** Собрать плоские массивы треугольников (world-space) из мешей. */
function collectTris(meshes) {
  const T = {
    a: [], b: [], c: [],        // THREE.Vector3 world-вершины
    obj: [], side: [],
  };
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  const walk = (root) => {
    root.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const pos = o.geometry.attributes.position;
      if (!pos) return;
      const idx = o.geometry.index;
      const n = idx ? idx.count : pos.count;
      const side = o.material?.side ?? 0;
      for (let k = 0; k < n; k += 3) {
        const i0 = idx ? idx.getX(k) : k;
        const i1 = idx ? idx.getX(k + 1) : k + 1;
        const i2 = idx ? idx.getX(k + 2) : k + 2;
        va.fromBufferAttribute(pos, i0).applyMatrix4(o.matrixWorld);
        vb.fromBufferAttribute(pos, i1).applyMatrix4(o.matrixWorld);
        vc.fromBufferAttribute(pos, i2).applyMatrix4(o.matrixWorld);
        T.a.push(va.clone()); T.b.push(vb.clone()); T.c.push(vc.clone());
        T.obj.push(root);
        T.side.push(side);
      }
    });
  };
  for (const m of meshes) walk(m);
  return T;
}

/**
 * Построить BVH. Возвращает { intersect(origin, dir, maxFar) → hit|null },
 * hit = { point, normal, object, distance } (normal — world, геометрическая).
 */
export function buildRayBvh(meshes) {
  const T = collectTris(meshes);
  const nT = T.a.length;
  if (!nT) return { intersect: () => null, triangles: 0 };

  // Индексы треугольников + центроиды (для сплита).
  const order = new Uint32Array(nT);
  const cx = new Float64Array(nT), cy = new Float64Array(nT), cz = new Float64Array(nT);
  const lo = new Float64Array(nT * 3), hi = new Float64Array(nT * 3);
  for (let i = 0; i < nT; i++) {
    order[i] = i;
    const { a, b, c } = T;
    cx[i] = (a[i].x + b[i].x + c[i].x) / 3;
    cy[i] = (a[i].y + b[i].y + c[i].y) / 3;
    cz[i] = (a[i].z + b[i].z + c[i].z) / 3;
    const o = i * 3;
    lo[o] = Math.min(a[i].x, b[i].x, c[i].x); hi[o] = Math.max(a[i].x, b[i].x, c[i].x);
    lo[o + 1] = Math.min(a[i].y, b[i].y, c[i].y); hi[o + 1] = Math.max(a[i].y, b[i].y, c[i].y);
    lo[o + 2] = Math.min(a[i].z, b[i].z, c[i].z); hi[o + 2] = Math.max(a[i].z, b[i].z, c[i].z);
  }

  // Узлы: { x0,y0,z0, x1,y1,z1, start, count, left, right }.
  const nodes = [];
  const build = (start, count) => {
    let x0 = 1e30, y0 = 1e30, z0 = 1e30, x1 = -1e30, y1 = -1e30, z1 = -1e30;
    for (let k = start; k < start + count; k++) {
      const o = order[k] * 3;
      if (lo[o] < x0) x0 = lo[o]; if (lo[o + 1] < y0) y0 = lo[o + 1]; if (lo[o + 2] < z0) z0 = lo[o + 2];
      if (hi[o] > x1) x1 = hi[o]; if (hi[o + 1] > y1) y1 = hi[o + 1]; if (hi[o + 2] > z1) z1 = hi[o + 2];
    }
    const node = { x0, y0, z0, x1, y1, z1, start, count, left: -1, right: -1 };
    nodes.push(node);
    const here = nodes.length - 1;
    if (count <= LEAF) return here;
    // Сплит по длиннейшей оси центроидов (median).
    const ex1 = x1 - x0, ey1 = y1 - y0, ez1 = z1 - z0;
    const axis = ex1 >= ey1 && ex1 >= ez1 ? 0 : (ey1 >= ez1 ? 1 : 2);
    const key = (i) => (axis === 0 ? cx[i] : axis === 1 ? cy[i] : cz[i]);
    const sub = Array.from(order.subarray(start, start + count)).sort((p, q) => key(p) - key(q));
    for (let k = 0; k < count; k++) order[start + k] = sub[k];
    // Вырожденность: все центроиды равны → лист.
    const mid = count >> 1;
    const kp = key(order[start + mid - 1]), kq = key(order[start + mid]);
    if (Math.abs(kp - kq) < 1e-12) return here;
    node.left = build(start, mid);
    node.right = build(start + mid, count - mid);
    return here;
  };
  build(0, nT);

  const intersect = (origin, dir, maxFar) => {
    const ox = origin.x, oy = origin.y, oz = origin.z;
    const dx = dir.x, dy = dir.y, dz = dir.z;
    const idx = dx === 0 ? 1e30 : 1 / dx, idy = dy === 0 ? 1e30 : 1 / dy, idz = dz === 0 ? 1e30 : 1 / dz;
    const stack = [0];
    let bestT = maxFar, bestTri = -1;
    while (stack.length) {
      const nd = nodes[stack.pop()];
      // AABB slab-тест (без делений на ноль: ±1e30 корректно в swap-схеме).
      let t0 = (nd.x0 - ox) * idx, t1 = (nd.x1 - ox) * idx;
      let tn = Math.min(t0, t1), tf = Math.max(t0, t1);
      t0 = (nd.y0 - oy) * idy; t1 = (nd.y1 - oy) * idy;
      tn = Math.max(tn, Math.min(t0, t1)); tf = Math.min(tf, Math.max(t0, t1));
      t0 = (nd.z0 - oz) * idz; t1 = (nd.z1 - oz) * idz;
      tn = Math.max(tn, Math.min(t0, t1)); tf = Math.min(tf, Math.max(t0, t1));
      if (tn > tf || tf < T_MIN || tn > bestT) continue;
      if (nd.left < 0) {
        // Лист: Möller–Trumbore, side-семантика three.
        for (let k = nd.start; k < nd.start + nd.count; k++) {
          const ti = order[k];
          const A = T.a[ti], B = T.b[ti], C = T.c[ti];
          const e1x = B.x - A.x, e1y = B.y - A.y, e1z = B.z - A.z;
          const e2x = C.x - A.x, e2y = C.y - A.y, e2z = C.z - A.z;
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-12) continue;
          const inv = 1 / det;
          const sx = ox - A.x, sy = oy - A.y, sz = oz - A.z;
          const u = (sx * px + sy * py + sz * pz) * inv;
          if (u < -EPS || u > 1 + EPS) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * inv;
          if (v < -EPS || u + v > 1 + EPS) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (t < T_MIN || t > bestT) continue;
          // Сторонность: геометрическая нормаль против луча.
          const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
          const facing = dx * nx + dy * ny + dz * nz < 0; // луч бьёт в лицевую?
          const side = T.side[ti];
          if (side === 0 && !facing) continue;
          if (side === 1 && facing) continue;
          bestT = t; bestTri = ti;
        }
        continue;
      }
      stack.push(nd.left, nd.right);
    }
    if (bestTri < 0) return null;
    const A = T.a[bestTri], B = T.b[bestTri], C = T.c[bestTri];
    const e1x = B.x - A.x, e1y = B.y - A.y, e1z = B.z - A.z;
    const e2x = C.x - A.x, e2y = C.y - A.y, e2z = C.z - A.z;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz) || 1;
    return {
      point: new THREE.Vector3(ox + dx * bestT, oy + dy * bestT, oz + dz * bestT),
      normal: new THREE.Vector3(nx / len, ny / len, nz / len),
      object: T.obj[bestTri],
      distance: bestT,
    };
  };
  return { intersect, triangles: nT };
}
