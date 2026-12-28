// @ts-check
// =============================================================
// DivOS — горячие клавиши моста: хоткеи действий (переназначение из
// SettingsDto.Hotkeys), Escape (переноска/админка/отмена заклинания)
// и цифры 1–9 (выбор заклинания героя). Слушатель — на сигнале сессии.
// =============================================================
import { getSavedSettings, showModelSelect, toggleFullscreen } from './bridgeSettings.js';
import { getAdminMode, isAdminOpen, setAdminMode, setAdminOpen, toggleAdminOpen } from './bridgeAdmin.js';

/** @type {any} */
let _ctx = {
  /** @returns {any} */ getUi: () => null,
  /** @returns {any} */ getDotnet: () => null,
  /** @returns {any} */ getHero: () => null,
};

/** @param {any} ctx */
export function attachHotkeyContext(ctx) {
  _ctx = { ..._ctx, ...ctx };
}

// Горячие клавиши: дефолты + переназначение из настроек (SettingsDto.Hotkeys,
// ключ — действие, значение — e.code). Escape и цифры 1–9 не переназначаются.
const HOTKEY_DEFAULTS = { god: 'KeyG', admin: 'KeyP', model: 'KeyM', fullscreen: 'KeyF', jump: 'KeyJ', crouch: 'KeyC', rest: 'Space', push: 'KeyB' };

/**
 * Хоткеи сессии: один window-keydown-слушатель на сигнале.
 * @param {AbortSignal} signal
 */
export function bindHotkeys(signal) {
  const hotkeyFor = (/** @type {string} */ action) => (getSavedSettings()?.hotkeys || {})[action] || HOTKEY_DEFAULTS[action];
  // [действие → метод ядра | локальное действие, игнорировать автоповтор].
  /** @type {Record<string, [string | (() => void), boolean]>} */
  const HOTKEYS = {
    rest: ['Rest', false], jump: ['ToggleJump', false], push: ['TogglePush', false], crouch: ['ToggleCrouch', false],
    god: ['ToggleGodMode', true],
    admin: [toggleAdminOpen, true],
    model: [showModelSelect, true], fullscreen: [toggleFullscreen, true],
  };
  window.addEventListener('keydown', (e) => {
    const target = /** @type {any} */ (e.target);
    const tag = target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
    const code = e.code;
    for (const [action, [act, noRepeat]] of Object.entries(HOTKEYS)) {
      if (code !== hotkeyFor(action) || (noRepeat && e.repeat)) continue;
      e.preventDefault();
      if (typeof act === 'string') _ctx.getDotnet()?.invokeMethodAsync(act); else act();
      return;
    }
    if (e.key === 'Escape') {
      const ui = _ctx.getUi();
      // Переноска «Перестановки»: предмет возвращается в точку взятия.
      if (ui?.view?._relocate) { ui.view.relocateAbort(); return; }
      if (getAdminMode()) { setAdminMode(null); return; }
      if (isAdminOpen()) { setAdminOpen(false); return; }
      _ctx.getDotnet()?.invokeMethodAsync('CancelSpell');
      return;
    }
    const n = parseInt(e.key, 10);
    const hero = _ctx.getHero();
    if (n >= 1 && n <= 9 && hero?.spells?.[n - 1]) {
      _ctx.getDotnet()?.invokeMethodAsync('OnSpell', hero.spells[n - 1]);
    }
  }, { signal });
}
