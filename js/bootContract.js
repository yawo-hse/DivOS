// =============================================================
// Boot-контракт для CI (tools/ci/boot-probe.mjs).
//
// Факты, а не тайминги: мост выставляет флаги на window, probe в headless
// Chromium их ждёт. Ничего не делает в игре кроме записи трёх-четырёх полей.
//
//   __DIVOS_BOOTED      — true после ПЕРВОГО успешно применённого снапшота
//                         ядра (bridge.state → applyStateInner без исключения).
//   __DIVOS_BOOT_MS     — performance.now() в этот момент (от начала навигации;
//                         телеметрия probe, не гейт).
//   __DIVOS_META_TILES  — число ключей mirror.tiles после bridge.meta().
//   __DIVOS_META_OK     — META_TILES > 0. Probe дополнительно сверяет
//                         META_TILES с test/fixtures/golden-meta.json.
// =============================================================

/** Первый успешный снапшот ядра. Повторные вызовы ничего не меняют. */
export function markBooted(g = globalThis) {
  if (!g || g.__DIVOS_BOOTED === true) return false;
  g.__DIVOS_BOOTED = true;
  try {
    g.__DIVOS_BOOT_MS = (g.performance && typeof g.performance.now === 'function')
      ? Math.round(g.performance.now())
      : null;
  } catch (e) { g.__DIVOS_BOOT_MS = null; }
  return true;
}

/** Мета зеркала потреблена: число тайлов + флаг «не пусто». */
export function markMeta(tiles, g = globalThis) {
  const n = (tiles && typeof tiles === 'object') ? Object.keys(tiles).length : 0;
  if (g) {
    g.__DIVOS_META_TILES = n;
    g.__DIVOS_META_OK = n > 0;
  }
  return n;
}
