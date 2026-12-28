// @ts-check
// =============================================================
// DivOS — админка моста (god-панель): окно режимов клика (спавн,
// убрать/управлять врагом, взрыв), откат, слайдеры сессии, чекбоксы
// «Вид», тюнинг, кнопки отладки. Слушатели — на сигнале сессии;
// сам DOM панели приходит из bridgeTemplate.js.
// =============================================================
import {
  applyAnimSpeed, getSavedSettings, initTuningPanel, lsGet, lsSet,
  showHelp, showModelSelect, toggleFullscreen,
} from './bridgeSettings.js';

// Контекст сессии задаёт мост (attachAdminContext).
let _ctx = {
  /** @returns {any} */ getUi: () => null,
  /** @returns {any} */ getDotnet: () => null,
  /** @param {string} _m */ toast: (_m) => {},
};

/** @type {any} */ let godPanelEl = null;
/** @type {any} */ let godEndControlEl = null;
/** @type {any} */ let adminMode = null; // null | {kind:'spawn',tpl,btn,hint} | {kind:'remove'|'control'|'explode',btn,hint}
/** @type {((mode: any) => void) | null} */ let setAdminModeFn = null;
/** @type {(() => void) | null} */ let applyAdminFn = null;
/** @type {((v: boolean) => void) | null} */ let setAdminOpenFn = null;
let adminOpen = false;
/** @type {boolean | null} */ let prevGodMode = null;

/** @param {any} ctx */
export function attachAdminContext(ctx) {
  _ctx = { ..._ctx, ...ctx };
}

export function getAdminMode() { return adminMode; }

/** @param {any} mode */
export function setAdminMode(mode) { setAdminModeFn?.(mode); }

/** @param {boolean} v */
export function setAdminOpen(v) { setAdminOpenFn?.(v); }

/** Открыта ли панель сейчас (по классу .show — как в хоткее P). */
export function isAdminOpen() { return !!godPanelEl?.classList?.contains('show'); }

export function toggleAdminOpen() { setAdminOpen?.(!isAdminOpen()); }

/**
 * Синхронизация из state(): visibility-флаги передаёт мост (controlledId/godMode).
 * @param {boolean} god
 * @param {boolean} controlled
 */
export function syncAdminFlags(god, controlled) {
  if (!godPanelEl) return;
  // Авто-открытие окна при ВКЛЮЧЕНИИ бог-режима (переход, не каждый пуш).
  if (prevGodMode === false && god && !adminMode) setAdminOpen?.(true);
  prevGodMode = god;
  if (!god && !controlled && adminMode) setAdminMode?.(null);
  if (godEndControlEl) godEndControlEl.hidden = !controlled;
  applyAdminFn?.();
}

/**
 * Проводка окна админки: режимы клика, откат, слайдеры, чекбоксы «Вид»,
 * тюнинг, кнопки отладки. Вызывается из bridge.init() на живом host.
 * @param {any} host
 */
export function initAdmin(host) {
  adminMode = null;
  prevGodMode = null;
  // ---- Окно админки (как «Настройки», но поверх поля: канвас кликабелен) ----
  // Фон окна pointer-events:none — режимы клика работают при открытом окне.
  godPanelEl = host.querySelector('#godPanel');
  if (!godPanelEl) return;
  const godBtns = [...godPanelEl.querySelectorAll('.dadmin-row .dbtn')];
  setAdminModeFn = (mode) => {
    adminMode = mode;
    godBtns.forEach((b) => b.classList.toggle('active', mode != null && b === mode.btn));
    if (mode) _ctx.toast(mode.hint);
  };
  // Откат на N ходов (один обработчик; раньше висели два — 1 и N сразу).
  godPanelEl.querySelector('#godRewind')?.addEventListener('click', () => {
    const n = Math.max(1, Math.min(10, parseInt(host.querySelector('#godRewindN')?.value, 10) || 1));
    _ctx.getDotnet()?.invokeMethodAsync('GodRewind', n);
  });
  // Кнопки режимов админки: та же кнопка повторно — снять режим.
  const toggleAdmin = (btn, mode) => setAdminModeFn?.(adminMode?.btn === btn ? null : mode);
  godBtns.filter((b) => b.dataset.tpl).forEach((b) => b.addEventListener('click', () =>
    toggleAdmin(b, { kind: 'spawn', tpl: b.dataset.tpl, btn: b, hint: 'Спавн: клик по свободной клетке' })));
  for (const [id, kind, hint] of [
    ['godRemove', 'remove', 'Убрать врага: клик по врагу'],
    ['godControl', 'control', 'Управление врагом: клик по врагу'],
    ['godExplode', 'explode', 'Взрыв: клик по клетке (бочка — по полным правилам)'],
  ]) {
    godPanelEl.querySelector('#' + id)?.addEventListener('click', (e) => toggleAdmin(e.currentTarget, { kind, btn: e.currentTarget, hint }));
  }
  godEndControlEl = godPanelEl.querySelector('#godEndControl');
  godEndControlEl?.addEventListener('click', () => _ctx.getDotnet()?.invokeMethodAsync('EndControl'));
  // Завершить ход вручную: под управлением врага действия бесплатны и ход
  // сам не завершается — раунд идёт только по этой кнопке (или отпуская врага
  // и играя героем).
  godPanelEl.querySelector('#godEndTurn')?.addEventListener('click', () => _ctx.getDotnet()?.invokeMethodAsync('EndPlayerTurn'));

  // Открытие/закрытие окна: вручную кнопкой «Админ»/хоткей (запоминается),
  // автоматически — при включении бог-режима (переход, см. syncAdminFlags).
  adminOpen = lsGet('divos-admin-open') === '1';
  setAdminOpenFn = (v) => {
    adminOpen = v;
    lsSet('divos-admin-open', v ? '1' : '0');
    applyAdminFn?.();
  };
  applyAdminFn = () => {
    if (!godPanelEl) return;
    // god НЕ держит окно открытым (иначе «×», P и Esc не закрывают — окно
    // возвращалось на каждом пуш-кадре): бог-режим лишь АВТО-открывает окно
    // один раз при включении (переход в state()).
    const ui = _ctx.getUi();
    const controlled = !!ui?.cb?.getMirror?.()?.controlledId;
    godPanelEl.classList.toggle('show', adminOpen || controlled);
    host.querySelector('#btnAdmin')?.classList.toggle('active', adminOpen);
  };
  applyAdminFn();
  host.querySelector('#btnAdmin')?.addEventListener('click', () => setAdminOpenFn?.(!adminOpen));
  godPanelEl.querySelector('#adminClose')?.addEventListener('click', () => setAdminOpenFn?.(false));

  // Слайдеры констант: прыжок/ходьба/АП — ядро (JSInvokable Tune*), анимации — клиент.
  /** @param {string} id @param {(v: number) => void} apply @param {(x: string|number) => string} [fmt] */
  const bindTune = (id, apply, fmt) => {
    const el = godPanelEl.querySelector('#' + id);
    const val = godPanelEl.querySelector('#' + id + 'Val');
    if (!el) return;
    el.addEventListener('input', () => {
      if (val) val.textContent = fmt ? fmt(el.value) : el.value;
      apply(parseFloat(el.value));
    });
  };
  bindTune('tuneJump', (v) => _ctx.getDotnet()?.invokeMethodAsync('TuneJump', v));
  bindTune('tuneMove', (v) => _ctx.getDotnet()?.invokeMethodAsync('TuneMove', Math.round(v)));
  bindTune('tuneAp', (v) => _ctx.getDotnet()?.invokeMethodAsync('TuneAp', Math.round(v)));
  bindTune('tuneAnim', (v) => applyAnimSpeed(v), (x) => `${parseFloat(String(x)).toFixed(2)}×`);

  // Чекбоксы «Вид» админки: [id, геттер состояния, сеттер view, опция refresh].
  // Зона хода: персист view + немедленная перестройка (ui.refresh снимет/нарисует).
  /** @type {Array<[string, () => boolean, (on: boolean) => void, boolean]>} */
  const viewToggles = [
    ['tuneZoneHighlight', () => _ctx.getUi()?.view?.zoneHighlight !== false, (on) => _ctx.getUi()?.view?.setZoneHighlight?.(on), true],
    ['tuneSunShadows', () => _ctx.getUi()?.view?.sunShadows !== false, (on) => _ctx.getUi()?.view?.setSunShadows?.(on), false],
    ['tuneShadowDebug', () => !!_ctx.getUi()?.view?._shadowDebug, (on) => _ctx.getUi()?.view?.setShadowDebug?.(on), false],
    ['tuneGravityDebug', () => !!_ctx.getUi()?.view?._gravityDebug, (on) => _ctx.getUi()?.view?.setGravityDebug?.(on), false],
    ['tuneHoverShell', () => !!_ctx.getUi()?.view?._hoverShellMode, (on) => _ctx.getUi()?.view?.setHoverShell?.(on), false],
    ['tuneVisibilityDebug', () => !!_ctx.getUi()?.view?._visibilityDebug, (on) => _ctx.getUi()?.view?.setVisibilityDebug?.(on), false],
    ['tuneHoverDebug', () => !!_ctx.getUi()?.view?._hoverDebug, (on) => _ctx.getUi()?.view?.setHoverDebug?.(on), false],
    ['tunePropQuadDebug', () => !!_ctx.getUi()?.view?._propQuadDebug, (on) => _ctx.getUi()?.view?.setPropQuadDebug?.(on), false],
    ['tuneShadowNative', () => !!_ctx.getUi()?.view?._shadowCustomPass, (on) => _ctx.getUi()?.view?.setShadowCustomPass?.(on), false],
  ];
  for (const [id, get, set, refresh] of viewToggles) {
    const el = godPanelEl.querySelector('#' + id);
    if (!el) continue;
    el.checked = get();
    el.addEventListener('change', () => {
      set(el.checked);
      if (refresh) _ctx.getUi()?.refresh?.();
    });
  }
  // Слайдер анимаций показывает сохранённое значение (остальные — дефолты ядра).
  const animInput = godPanelEl.querySelector('#tuneAnim');
  const saved = getSavedSettings();
  if (animInput && Number.isFinite(Number(saved?.animSpeed)) && saved.animSpeed !== 1) {
    animInput.value = saved.animSpeed;
    const val = godPanelEl.querySelector('#tuneAnimVal');
    if (val) val.textContent = `${Number(saved.animSpeed).toFixed(2)}×`;
  }
  // ---- Тюнинг (визуал и физика): панель строится из реестра Tuning.cs ----
  // Переопределения живут в localStorage (divos_tuning) и не попадают в бой:
  // только визуал/физика; геймплейные константы в реестр не входят.
  initTuningPanel();
  host.querySelector('#btnDebug')?.addEventListener('click', () => {
    const view = _ctx.getUi()?.view;
    view?.setDebug?.(!view._debug);
  });
  // Диагностика зоны хода → буфер обмена (баг-репорт «зона плоская/под холмом»).
  host.querySelector('#btnZoneDump')?.addEventListener('click', async () => {
    const w = /** @type {any} */ (window);
    let res;
    try { res = await w.__divosZoneDebug?.copyZoneSnapshot?.(); } catch (err) { res = { ok: false, error: String(err) }; }
    if (res?.ok && res.copied) _ctx.toast(`Зона: ${Math.round(res.bytes / 1024)} КБ в буфере обмена — вставь в чат`);
    else if (res?.ok) { console.log('[DivOS-Zone] снапшот зоны (копирование недоступно):', res.json); _ctx.toast('Зона: снапшот в консоли (F12) — скопируй оттуда'); }
    else _ctx.toast(`Зона: не удалось — ${res?.error || 'нет данных'}`);
  });
  host.querySelector('#btnModel')?.addEventListener('click', () => showModelSelect());
  host.querySelector('#btnFull')?.addEventListener('click', () => toggleFullscreen());
  host.querySelector('#btnHelp')?.addEventListener('click', () => showHelp());
}
