// =============================================================
// DivOS — общие хелперы BoardView (view3d.js и его mixin-модули).
// =============================================================
import * as THREE from './vendor/three.module.js';
import { CELL_M, FLOOR_TOP_M } from './scale.js';
import { meshTop } from './boardGeom.js?v=dev-green-201';
import { renderedSurfaceY, getSmoothGrid } from './terrainSmooth.js?v=dev-green-201';

export const TILE = CELL_M;

export function tileHeight(t) {
  return meshTop(t);
}

/**
 * Y стоп (м): логический z или верх пола/настила, чтобы ноги не уходили в слой.
 * На рельефной карте пол сглажен визуально (билинейные углы) — grounded-актёр
 * на полу встаёт на сглаженную поверхность (логический Z ядра не трогаем);
 * на объектах/в прыжке логический Z точен.
 */
export function actorFootY(world, actor, pos, grounded = true) {
  const z = pos.z || 0;
  const t = world?.get(actor.x, actor.y);
  const footGrid = getSmoothGrid(world); // core-aware (как рендер — урок 📋-снапшота)
  if (grounded && footGrid && t && !t.destroyed && !(t.tile?.solid)) {
    const sy = renderedSurfaceY(footGrid, pos.x, pos.y); // как рендерится пол
    if (sy != null) {
      // Этап B (Z-путь): герой на крыше пропа, чей якорь — половая клетка
      // (тело накрывает соседнюю клетку): логический Z (крыша из GroundZ)
      // честнее сглаженного пола, иначе ноги тонут в полу на 0.85 м.
      if (z > sy + 0.3) return z;
      return sy;
    }
  }
  if (z > 0) return z;
  if (!t || t.destroyed) return FLOOR_TOP_M;
  if (t.cut && t.tile?.cutTopM != null) return t.tile.cutTopM; // культя (этап 2)
  if (t.tile?.solid && t.tile.standM != null) return t.tile.standM;
  return FLOOR_TOP_M;
}

export function hexColor(hex) {
  try { return new THREE.Color(hex); }
  catch { return new THREE.Color('#888888'); }
}

/** Округление до 3 знаков (диагностика/квады). */
export const r3 = (v) => Math.round(v * 1000) / 1000;

/** Оверлейный меш (лента/квад/призрак): renderOrder + не участвует в raycast. */
export function createOverlayMesh(geo, mat, renderOrder = null) {
  const m = new THREE.Mesh(geo, mat);
  if (renderOrder != null) m.renderOrder = renderOrder;
  m.raycast = () => {};
  return m;
}

/** BufferGeometry из готовых массивов (позиции + опционально normal/uv/индексы). */
export function createBufferGeo(pos, { normal = null, uv = null, idx = null } = {}) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (normal) geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  if (uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (idx) geo.setIndex(idx);
  return geo;
}

/** Офсеты центра доски для перевода мир ↔ поле (неквадратные карты: X и Y свои). */
export function boardOffset(world) {
  const w = world?.w || 1, h = world?.h || 1;
  return { offX: (w - 1) / 2, offY: (h - 1) / 2 };
}

export function disposeMaterial(mat) {
  if (Array.isArray(mat)) { for (const m of mat) m?.dispose?.(); return; }
  mat?.dispose?.();
}

/** Освободить дерево объектов (геометрии + материалы); parent — снять с родителя. */
export function disposeObject(obj, parent = null) {
  if (!obj) return;
  if (parent) parent.remove(obj);
  obj.traverse((o) => { o.geometry?.dispose?.(); disposeMaterial(o.material); });
}

export function storeGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function storeSet(key, value) {
  try { localStorage.setItem(key, value); } catch { /* storage может быть закрыт */ }
}

/** Один тик живого отчёта отладки (раз в 20 вызовов). */
export function tickReport(view, flagKey, elKey, frameKey, textKey) {
  if (!view[flagKey] || !view[elKey]) return false;
  view[frameKey] = (view[frameKey] || 0) + 1;
  if (view[frameKey] % 20 === 0) view[elKey].textContent = view[textKey]();
  return true;
}

/** Фиксированный div живого отчёта отладки (админка). */
export function createReportEl(id, bottom, color, bg) {
  if (typeof document === 'undefined') return null;
  const el = document.createElement('div');
  el.id = id;
  el.style.cssText = `position:fixed;left:8px;bottom:${bottom}px;z-index:40;font:11px/1.4 ui-monospace,monospace;color:${color};background:${bg};padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre`;
  document.body.appendChild(el);
  return el;
}

/** Тумблер отчёта админки: флаг, ensure, показ/скрытие div, текст при вкл. */
export function setDebugReport(view, flag, elKey, ensure, textKey, on) {
  view[flag] = !!on;
  view[ensure]();
  const el = view[elKey];
  if (el) el.hidden = !view[flag];
  if (view[flag] && el) el.textContent = view[textKey]();
}

/** Процедурная canvas-текстура THREE (sRGB; опционально RepeatWrapping). */
export function makeCanvasTexture(w, h, draw, { wrap = false, repX = 1, repY = 1 } = {}) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), c);
  const tex = new THREE.CanvasTexture(c);
  if (wrap) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    if (repX !== 1 || repY !== 1) tex.repeat.set(repX, repY);
  }
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
