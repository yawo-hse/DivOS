// =============================================================
// DivOS — диагностика зоны хода (смещение контура, circle vs poly).
// Чистый JS: ring-buffer, localStorage, опционально POST на relay.
// =============================================================

const MAX_ENTRIES = 100;
const LS_KEY = 'divosZoneDebugLog';
const LS_RELAY_KEY = 'divosZoneRelay';
const RELAY_URL = 'http://127.0.0.1:9876/zone-debug';

/** @type {{ ts: number, tag: string, data: object }[]} */
let entries = [];

function loadFromStorage() {
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) entries = parsed.slice(-MAX_ENTRIES);
  } catch { /* ignore */ }
}

function saveToStorage() {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)));
  } catch { /* quota */ }
}

loadFromStorage();

function relayEnabled() {
  if (typeof localStorage === 'undefined') return false;
  try {
    if (localStorage.getItem(LS_RELAY_KEY) === '0') return false;
  } catch { return false; }
  if (typeof location !== 'undefined' && (location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    return true;
  }
  try { return localStorage.getItem(LS_RELAY_KEY) === '1'; } catch { return false; }
}

function postRelay(entry) {
  if (!relayEnabled() || typeof fetch === 'undefined') return;
  fetch(RELAY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
    keepalive: true,
  }).catch(() => { /* relay не запущен */ });
}

/**
 * @param {string} tag
 * @param {Record<string, unknown>} data
 */
export function zoneDebugPush(tag, data = {}) {
  const entry = { ts: Date.now(), tag, data };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
  saveToStorage();
  postRelay(entry);
  if (typeof console !== 'undefined') {
    console.info(`[DivOS-Zone] ${tag}`, data);
  }
  return entry;
}

export function zoneDebugEntries() {
  return entries.slice();
}

export function zoneDebugClear() {
  entries = [];
  saveToStorage();
}

/** Короткие строки для оверлея (F8). */
export function zoneDebugDisplayLines(max = 14) {
  const last = entries.filter((e) =>
    e.tag === 'zone:snapshot' || e.tag === 'zone:render').slice(-2);
  if (!last.length) return ['зона: (нет записей — сделай ход на ящике)'];
  const lines = [];
  for (const e of last) {
    const d = e.data || {};
  if (e.tag === 'zone:snapshot') {
      lines.push(`снапшот ${new Date(e.ts).toLocaleTimeString()}`);
      if (d.coreLines) for (const L of d.coreLines) lines.push(`  core: ${L}`);
      lines.push(`  srv type=${d.moveZoneType} useCircle=${d.useCircleZone}`);
      lines.push(`  hero (${d.heroX},${d.heroY}) z=${d.heroZ} solid=${d.heroSolid} climbTile=${d.heroOnClimbTile}`);
      lines.push(`  disks=${d.diskCount} holes=${d.holeCount} climbCells=${d.climbCount} loopsCache=${d.loopsLen}`);
      if (d.firstHole) lines.push(`  hole[0] ${d.firstHole}`);
      if (d.firstDisk) lines.push(`  disk[0] ${d.firstDisk}`);
    }
    if (e.tag === 'zone:render') {
      lines.push(`рендер ${new Date(e.ts).toLocaleTimeString()}`);
      lines.push(`  path=${d.renderPath} loopsFrom=${d.loopsFrom} loops=${d.loopCount} verts=${d.outerVerts}`);
      if (d.circleCenter) lines.push(`  circle @ ${d.circleCenter} r=${d.circleR}`);
      if (d.syncKey) lines.push(`  syncKey=${d.syncKey}`);
    }
  }
  return lines.slice(0, max);
}

export function installZoneDebugGlobal() {
  if (typeof window === 'undefined') return;
  const api = {
    push: zoneDebugPush,
    entries: zoneDebugEntries,
    clear: zoneDebugClear,
    display: zoneDebugDisplayLines,
    downloadJsonl() {
      const blob = new Blob(
        entries.map((e) => `${JSON.stringify(e)}\n`),
        { type: 'application/x-ndjson' },
      );
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `divos-zone-debug-${Date.now()}.jsonl`;
      a.click();
      URL.revokeObjectURL(a.href);
    },
    setRelay(on) {
      try { localStorage.setItem(LS_RELAY_KEY, on ? '1' : '0'); } catch { /* */ }
    },
    /**
     * Диагностика зоны хода → буфер обмена (кнопка «📋», отзыв юзера:
     * «нажать и получить в буфер всю нужную информацию из рантайма»).
     * Снапшот собирает BoardView._collectZoneDiagnostics; в журнал пишем
     * только размер (объём снапшота — десятки КБ). Fallback — console.log
     * (копирование из консоли), если clipboard недоступен.
     * @returns {Promise<{ok: boolean, bytes?: number, copied?: boolean, json?: string, error?: string}>}
     */
    async copyZoneSnapshot() {
      const view = (typeof window !== 'undefined' && window.__divos?.ui?.view) || null;
      if (!view || typeof view._collectZoneDiagnostics !== 'function') {
        return { ok: false, error: 'нет BoardView (мир не загружен?)' };
      }
      let snap;
      try {
        snap = view._collectZoneDiagnostics();
      } catch (err) {
        return { ok: false, error: String(err?.message || err) };
      }
      if (!snap) return { ok: false, error: 'мир не готов' };
      const json = JSON.stringify(snap);
      let copied = false;
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(json);
          copied = true;
        }
      } catch { copied = false; }
      if (!copied && typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = json;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        try { copied = document.execCommand('copy'); } catch { copied = false; }
        ta.remove();
      }
      zoneDebugPush('zone:dump', { bytes: json.length, copied });
      return { ok: true, bytes: json.length, copied, json };
    },
  };
  window.__divosZoneDebug = api;
  // Хэндл моста отдаёт zoneDebug ГЕТТЕРОМ (→ window.__divosZoneDebug), а при
  // повторном init (новый запуск уровня) он уже существует: присваивание
  // getter-only/замороженному свойству в strict-модуле бросало TypeError и
  // роняло запуск («Attempted to assign to readonly property»). Пишем, только
  // если свойство действительно записываемо.
  const d = window.__divos;
  if (d && typeof d === 'object') {
    const desc = Object.getOwnPropertyDescriptor(d, 'zoneDebug');
    const writable = desc ? (desc.writable === true || typeof desc.set === 'function') : Object.isExtensible(d);
    if (writable) {
      try { d.zoneDebug = api; } catch { /* хэндл только для чтения — api доступен через window.__divosZoneDebug */ }
    }
  }
}