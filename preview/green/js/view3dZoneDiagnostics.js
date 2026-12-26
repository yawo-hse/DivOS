// =============================================================
// DivOS — диагностика зоны хода (кнопка «📋», __divosZoneDebug.
// copyZoneSnapshot): снапшот для баг-репорта — только данные, без DOM.
// Вынесено из js/view3d.js (экстракция монолита); подмешивается в
// BoardView.prototype. Спецификаторы импортов — ТЕ ЖЕ, что в view3d.js
// (с ?v=): иной query = второй экземпляр модуля в браузере (свой кэш сетки).
// =============================================================
import { CELL_M } from './scale.js';
import { Ragdoll } from './ragdoll.js?v=dev-green-175';
import * as THREE from './vendor/three.module.js';
import { getSmoothGrid, renderedSurfaceY } from './terrainSmooth.js?v=dev-green-175';

// Округление до 3 знака для диагностических значений (модульный уровень —
// видно во всех блоках, включая props).
const r3 = (v) => Math.round(v * 1000) / 1000;

export const zoneDiagnosticsMethods = {
  /**
   * Диагностика зоны хода → снапшот для баг-репорта (кнопка «📋» в топ-баре,
   * консоль: __divosZoneDebug.copyZoneSnapshot()). ТОЛЬКО данные, без DOM —
   * буфер обмена и тост в zoneDebug.copyZoneSnapshot. Собирает: параметры
   * зоны + walkKeys, syncKey, источник сетки рельефа (core/local) и её углы,
   * сырые петли контура (до сглаживания), итоговую ленту в координатах поля
   * + её провалы под отрисованную поверхность, статистику заливки (вершины
   * под поверхностью = «зона ушла под холм»), клетки bbox зоны (тип/elev)
   * и объекты сцены возле зоны (холм — проп или рельеф?).
   */
  _collectZoneDiagnostics() {
    const w = this.world;
    if (!w?.tiles) return null;
    const zone = this._lastZone || null;
    const walkKeys = this._zoneWalkKeys || zone?.walkKeys || [];
    const g = getSmoothGrid(w);
    const core = w._coreHeightGrid || null;
    const off = (w.w - 1) / 2;
    const fieldX = (mx) => mx / CELL_M + off;
    const surfAt = (mx, mz) => (g ? renderedSurfaceY(g, fieldX(mx), fieldX(mz)) : null);

    // bbox зоны (для клеток/объектов рядом).
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const k of walkKeys) {
      const parts = String(k).split(',');
      const cx = Number(parts[0]), cy = Number(parts[1]);
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
      x0 = Math.min(x0, cx); y0 = Math.min(y0, cy);
      x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
    }
    const pad = 2;
    const inBbox = (x, y) => Number.isFinite(x0) && x >= x0 - pad && x <= x1 + pad && y >= y0 - pad && y <= y1 + pad;

    // Сырые петли контура (ДО сглаживания) — те же входы, что у рендера.
    let loopsRaw = null;
    try {
      loopsRaw = this._terrainWalkLoops(walkKeys).slice(0, 3).map((l) =>
        l.slice(0, 512).map(([px, py]) => [r3(px), r3(py)]));
    } catch { loopsRaw = null; }

    // Лента: координаты поля + провалы под отрисованную поверхность.
    const ribbonPts = [];
    let ribbonUnder = 0;
    let ribbonWorst = 0;
    const rb = this._terrainRibbonMesh;
    if (rb?.geometry?.attributes?.position) {
      const pos = rb.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const mx = pos.getX(i), my = pos.getY(i), mz = pos.getZ(i);
        const s = surfAt(mx, mz);
        if (s != null && s - my > 0.02) {
          ribbonUnder++;
          ribbonWorst = Math.max(ribbonWorst, s - my);
        }
        if (i % 2 === 0) ribbonPts.push([r3(fieldX(mx)), r3(fieldX(mz)), r3(my), s != null ? r3(s) : null]);
      }
    }

    // Заливка (все меши группы зоны, кроме ленты): провалы под поверхность —
    // «зона ушла под холм» видна здесь как under > 0.
    const fill = { meshes: 0, verts: 0, yMin: null, yMax: null, under: 0, worstUnder: 0, underSamples: [] };
    for (const ch of this._moveJumpHl.children) {
      if (ch === rb || !ch.isMesh || !ch.geometry?.attributes?.position) continue;
      const pos = ch.geometry.attributes.position;
      fill.meshes++;
      for (let i = 0; i < pos.count; i++) {
        const mx = pos.getX(i), my = pos.getY(i), mz = pos.getZ(i);
        fill.verts++;
        if (fill.yMin == null || my < fill.yMin) fill.yMin = r3(my);
        if (fill.yMax == null || my > fill.yMax) fill.yMax = r3(my);
        const s = surfAt(mx, mz);
        if (s != null && s - my > 0.02) {
          fill.under++;
          fill.worstUnder = Math.max(fill.worstUnder, r3(s - my));
          if (fill.underSamples.length < 40) fill.underSamples.push([r3(fieldX(mx)), r3(fieldX(mz)), r3(my), r3(s)]);
        }
      }
    }

    // Клетки bbox зоны: тип плитки + elevM (холм в ДАННЫХ рельефа?).
    const cells = [];
    if (Number.isFinite(x0)) {
      for (let y = Math.max(0, y0 - pad); y <= Math.min(w.h - 1, y1 + pad); y++) {
        for (let x = Math.max(0, x0 - pad); x <= Math.min(w.w - 1, x1 + pad); x++) {
          const t = w.get(x, y);
          if (!t) continue;
          const e = t.elevM || 0;
          const inside = x >= x0 && x <= x1 && y >= y0 && y <= y1;
          if (e > 0 || inside) cells.push(`${x},${y}:${t.tile?.id ?? '?'}${e ? `:${r3(e)}` : ''}`);
        }
      }
    }

    // Объекты сцены возле зоны (холм-проп? ящики? малые стены?).
    const objects = [];
    for (const mesh of this._objMeshes.values()) {
      const ux = mesh.userData?.cellX;
      const uy = mesh.userData?.cellY;
      if (ux == null || !inBbox(ux, uy)) continue;
      mesh.geometry?.computeBoundingSphere?.();
      objects.push({
        obj: mesh.userData?.obj ?? null,
        x: ux, y: uy,
        oid: mesh.userData?.oid ?? null,
        r: r3(mesh.geometry?.boundingSphere?.radius || 0),
      });
    }

    const pc = this._movePlatformCosts;
    // Пропы: данные о телах и квадах (для диагностики «квад на боковой грани»).
    const props = [];
    if (this._propBodies && typeof this._propBodies.bodies === 'function') {
      const up = new THREE.Vector3(0, 1, 0);
      for (const [oid, e] of this._propBodies.bodies()) {
        if (!e || !e.body) continue;
        const b = e.body;
        const bq = b.quaternion;
        const q = bq ? new THREE.Quaternion(bq.x, bq.y, bq.z, bq.w) : null;
        const tc = this._propTopCorners ? this._propTopCorners(e) : null;
        let topDot = null;
        let isPropTop = null;
        if (q && tc) {
          const h = e.half;
          const faces = [
            new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0),
            new THREE.Vector3(-1, 0, 0), new THREE.Vector3(1, 0, 0),
            new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, 1),
          ];
          let best = -Infinity;
          for (const n of faces) {
            const nw = n.clone().applyQuaternion(q);
            best = Math.max(best, nw.dot(up));
          }
          topDot = r3(best);
          isPropTop = best >= 0.9;
        }
        // Текущий флаг quad, если есть запись в реестре квадов.
        const quadFlag = this._propQuads ? this._propQuads.get(oid)?.isPropTop : null;
        props.push({
          oid,
          kind: e.kind ?? null,
          half: r3(e.half),
          pos: [r3(b.position.x), r3(b.position.y), r3(b.position.z)],
          quat: bq ? [r3(bq.x), r3(bq.y), r3(bq.z), r3(bq.w)] : null,
          roof: tc ? r3(tc.roof) : (bq ? r3(b.position.y + e.half) : null),
          isPropTop: quadFlag ?? isPropTop,
          topDotWorldUp: topDot,
          topCorners: tc ? tc.corners.map(([x, z]) => [r3(x), r3(z)]) : null,
        });
      }
    }

    return {
      ts: Date.now(),
      build: Ragdoll.build || null,
      coreBuild: (typeof window !== 'undefined' && window.__divos?.coreBuild) || null,
      world: { w: w.w, h: w.h },
      zone: zone ? {
        type: zone.type ?? null,
        terrain: !!zone.terrain,
        ruleCore: !!zone.ruleCore,
        cx: zone.cx ?? null, cy: zone.cy ?? null, r: zone.r ?? null,
        loopsSnapshot: zone.loops?.length ?? null,
        walkCount: walkKeys.length,
        walkKeys: walkKeys.slice().sort(),
        jumpCount: (this._moveJumpKeys || []).length,
        climbCount: (this._moveClimbKeys || []).length,
        platformCosts: pc && pc.size
          ? [...pc.entries()].map(([k, v]) => `${k}:${v.ap?.toFixed?.(2) ?? v.ap}:${v.mode?.[0] || 'w'}`)
          : [],
      } : null,
      syncKey: this._moveHlKey || null,
      grid: {
        src: core?.data?.length ? 'core' : (g ? 'local' : 'none'),
        coreVer: core?.ver ?? null,
        gw: g?.w ?? 0, gh: g?.h ?? 0,
        corners: g ? Array.from(g.g, (v) => r3(v)) : null,
      },
      outline: { loopsRaw, ribbonPts, ribbonUnder, ribbonWorstUnder: r3(ribbonWorst) },
      fill,
      cells,
      objects,
      props,
      terrainZone: !!this._terrainZone,
    };
  },
};
