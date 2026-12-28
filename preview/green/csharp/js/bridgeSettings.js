// @ts-check
// =============================================================
// DivOS — настройки моста (localStorage), панель тюнинга, модалки
// кнопок шапки (модель героя / помощь) и полный экран.
// Сохраняются между сессиями. applyAudio вызывается из Game.razor
// после загрузки и после сохранения настроек; в init() — повторно,
// когда SoundEngine уже создан.
// =============================================================
import { HERO_MODELS } from './heroModel.js';
import { TUNING, TUNING_VALUES, applyTuning, tuningOverrides, tuningClipboardText } from './tuning.js';

const LS_TUNING = 'divos_tuning';
const LS_SETTINGS = 'divos_settings';

/** @param {string} k */
export const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
/** @param {string} k @param {string} v */
export const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage закрыт */ } };

// Контекст сессии: ui/audio/подсказки/админка задаёт мост (attachSettingsContext).
let _ctx = { getUi: () => null, getAudio: () => null, toast: (/** @type {string} */ _m) => {}, getPanel: () => null };
/** @type {any} */
let savedSettings = null;

/**
 * Привязать живые объекты моста к модулю настроек/тюнинга/модалок.
 * @param {any} ctx
 */
export function attachSettingsContext(ctx) {
  _ctx = { ..._ctx, ...ctx };
}

export function getSavedSettings() { return savedSettings; }

// ---- Настройки (localStorage) --------------------------------

export function loadSettings() {
  const raw = lsGet(LS_SETTINGS);
  if (!raw) return null;
  try {
    savedSettings = JSON.parse(raw);
    return savedSettings;
  } catch { return null; }
}

/** @param {any} s */
export function saveSettings(s) {
  savedSettings = s;
  lsSet(LS_SETTINGS, JSON.stringify(s));
  applyViewSettings(s);
}

/** Скорость анимаций (0.25–4×): слайдер админки; живёт в localStorage. */
/** @param {number} v */
export function applyAnimSpeed(v) {
  const s = Math.min(4, Math.max(0.25, Number.isFinite(v) ? v : 1)) || 1;
  savedSettings = { ...(savedSettings || {}), animSpeed: s };
  lsSet(LS_SETTINGS, JSON.stringify(savedSettings));
  const ui = _ctx.getUi();
  if (ui) ui.animSpeed = s;
}

/** Клиентские настройки сцены (не ядро C#). */
/** @param {any} s */
export function applyViewSettings(s) {
  if (s) savedSettings = { ...(savedSettings || {}), ...s };
  const ui = _ctx.getUi();
  const on = savedSettings?.poseGuard ?? savedSettings?.PoseGuard ?? true;
  if (ui?.view) ui.view.poseGuardEnabled = !!on;
  const labelCenter = savedSettings?.hoverLabelAtTileCenter ?? savedSettings?.HoverLabelAtTileCenter ?? false;
  if (ui?.view) ui.view.labelAtTileCenter = !!labelCenter;
  // Тени от солнца: явный персист админки (localStorage) сильнее настроек;
  // без него — дефолт настроек (ВКЛ).
  const sunShadows = savedSettings?.sunShadows ?? savedSettings?.SunShadows ?? true;
  const storedSun = lsGet('divosSunShadows');
  if (storedSun === null) ui?.view?.setSunShadows?.(sunShadows !== false);
  const as = Number(savedSettings?.animSpeed);
  if (Number.isFinite(as) && ui) ui.animSpeed = Math.min(4, Math.max(0.25, as));
}

/** @param {any} s */
export function applyAudio(s) {
  if (s) savedSettings = s;
  const audio = _ctx.getAudio();
  if (!audio) return;
  const muted = savedSettings?.audioMuted ?? false;
  const sfxVol = (savedSettings?.sfxVolumePct ?? 55) / 100;
  const voiceVol = (savedSettings?.voiceVolumePct ?? 90) / 100;
  audio.setMuted?.(muted);
  audio.setSfxVolume?.(sfxVol);
  audio.setVoiceVolume?.(voiceVol);
}

// ---- Тюнинг (визуал и физика, localStorage divos_tuning) ------

export function loadTuning() {
  try { applyTuning(JSON.parse(lsGet(LS_TUNING) || '{}')); } catch { /* битый JSON */ }
}

function saveTuning() {
  /** @type {Record<string, number>} */
  const o = {};
  for (const it of tuningOverrides()) o[it.key] = it.value;
  lsSet(LS_TUNING, JSON.stringify(o));
}

/** Панель тюнинга в админке: группы, слайдеры/селекты, сброс, копия для агента. */
export function initTuningPanel() {
  const godPanelEl = _ctx.getPanel();
  if (!godPanelEl) return;
  const list = godPanelEl.querySelector('#tuningList');
  if (!list) return;
  const groups = [];
  const byGroup = new Map();
  for (const p of TUNING) {
    if (!byGroup.has(p.group)) { byGroup.set(p.group, []); groups.push(p.group); }
    byGroup.get(p.group).push(p);
  }
  /** @type {Map<string, any>} */
  const rows = new Map();
  const refreshTuning = () => {
    const ui = _ctx.getUi();
    if (ui?.view?._syncPropQuads) ui.view._syncPropQuads();
    if (ui?.view) ui.view._hoverRingKey = null; // перечитать форму/цвет ховер-маркера
    ui?.refresh?.();
  };
  const sync = () => {
    for (const [key, row] of rows) {
      const p = row.p;
      const v = TUNING_VALUES[key];
      if (p.type === 'enum') {
        row.input.value = String(v);
      } else if (p.type === 'int') {
        row.input.value = String(v);
        row.val.textContent = String(v);
      } else {
        row.input.value = String(v);
        row.val.textContent = Number(v).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
      }
      const changed = v !== p.default;
      row.wrap.classList.toggle('tuning-changed', changed);
      row.reset.disabled = !changed;
      row.reset.title = changed ? `Сбросить ${p.key} → ${p.default}` : 'Уже значение по умолчанию';
    }
  };
  /** @param {string} key @param {number} raw */
  const commit = (key, raw) => {
    applyTuning({ [key]: raw });
    saveTuning();
    sync();
    refreshTuning();
  };
  /** @param {any} p */
  const resetOne = (p) => {
    applyTuning({ [p.key]: p.default });
    saveTuning();
    sync();
    refreshTuning();
  };
  for (const g of groups) {
    const h = document.createElement('h5');
    h.textContent = g;
    h.style.cssText = 'margin:8px 0 2px;font:600 11px ui-sans-serif,sans-serif;opacity:.75';
    list.appendChild(h);
    for (const p of byGroup.get(g)) {
      const wrap = document.createElement('div');
      wrap.className = 'god-num wide tuning-row';
      wrap.title = `${p.key} — ${p.hint}`;
      const cap = document.createElement('span');
      cap.textContent = p.hint;
      cap.style.cssText = 'flex:1 1 auto;white-space:normal;line-height:1.2';
      /** @type {any} */
      let input;
      /** @type {any} */
      let val = null;
      if (p.type === 'enum') {
        input = document.createElement('select');
        (p.enumValues || []).forEach((/** @type {string} */ label, /** @type {number} */ i) => {
          const o = document.createElement('option');
          o.value = String(i); o.textContent = label;
          input.appendChild(o);
        });
        input.addEventListener('change', () => commit(p.key, Number(input.value)));
        wrap.appendChild(cap); wrap.appendChild(input);
      } else {
        input = document.createElement('input');
        input.type = 'range';
        input.min = String(p.min); input.max = String(p.max); input.step = String(p.step || 0.01);
        input.value = String(p.default);
        input.addEventListener('input', () => commit(p.key, Number(input.value)));
        val = document.createElement('span');
        val.style.cssText = 'min-width:3.2em;text-align:right';
        wrap.appendChild(cap); wrap.appendChild(input); wrap.appendChild(val);
      }
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'dbtn sm tuning-reset';
      reset.textContent = '⟲';
      reset.addEventListener('click', (e) => { e.preventDefault(); resetOne(p); });
      wrap.appendChild(reset);
      rows.set(p.key, { p, wrap, input, val, reset });
      list.appendChild(wrap);
    }
  }
  sync();
  godPanelEl.querySelector('#tuneReset')?.addEventListener('click', () => {
    /** @type {Record<string, number>} */
    const o = {};
    for (const p of TUNING) o[p.key] = p.default;
    applyTuning(o);
    lsSet(LS_TUNING, '{}');
    sync();
    refreshTuning();
    _ctx.toast('Тюнинг: сброшено к дефолтам');
  });
  godPanelEl.querySelector('#tuneCopy')?.addEventListener('click', async () => {
    const build = document.querySelector('meta[name="divos-build"]')?.getAttribute('content') || 'dev';
    const comment = godPanelEl.querySelector('#tuneComment')?.value || '';
    const text = tuningClipboardText({ build, comment });
    try {
      await navigator.clipboard.writeText(text);
      _ctx.toast(`Тюнинг: скопировано (${tuningOverrides().length} параметров)`);
    } catch {
      console.log('[DivOS-Tuning]\n' + text);
      _ctx.toast('Тюнинг: в консоли (F12) — копирование недоступно');
    }
  });
}

// ---- Кнопки шапки: модалки и полный экран -------------------
// Модель и помощь — JS-модалки (данные в браузере, ядро не участвует).
// Полный экран — CSS-класс на .dgame: прячет боковую панель и мастера.

let fullscreen = false;

export function toggleFullscreen() {
  fullscreen = !fullscreen;
  document.querySelector('.dgame')?.classList.toggle('ds-fullscreen', fullscreen);
  _ctx.getUi()?.resize?.();
}

// Общая фабрика модалок (модель героя / помощь): оверлей, закрытие по клику
// мимо карточки или по data-close; onClick(e) — необязательный обработчик карточки.
/** @param {string} id @param {string} html @param {(e: any, modal: any) => void} [onClick] */
function openModal(id, html, onClick) {
  let modal = document.getElementById(id);
  if (!modal) {
    modal = document.createElement('div');
    modal.id = id;
    modal.className = 'ds-modal-overlay';
    modal.innerHTML = `<div class="ds-modal-card">${html}</div>`;
    document.body.appendChild(modal);
    modal.addEventListener('click', (/** @type {any} */ e) => {
      if (e.target === modal || e.target?.dataset?.close) modal.classList.remove('show');
      onClick?.(e, modal);
    });
  }
  modal.classList.add('show');
}

export function showModelSelect() {
  const grid = HERO_MODELS.map((m) =>
    `<button class="ds-model-card" data-id="${m.id}">
      <div class="cc-name">${m.name}</div>
      <div class="cc-desc">${m.desc || ''}</div>
    </button>`
  ).join('');
  openModal('dsModelModal', `
    <h2>Модель героя</h2>
    <p class="ds-set-hint">Выберите внешность персонажа. Можно менять в любой момент.</p>
    <div class="ds-model-grid">${grid}</div>
    <div class="ds-modal-actions">
      <button class="ds-btn" data-close="1">Закрыть</button>
    </div>`, (e, modal) => {
    const card = e.target.closest('.ds-model-card');
    if (!card) return;
    const ui = _ctx.getUi();
    ui.view?.setHeroModel?.(card.dataset.id);
    modal.classList.remove('show');
    ui.toast?.(`Модель: ${HERO_MODELS.find((m) => m.id === card.dataset.id)?.name || card.dataset.id}`);
  });
}

export function showHelp() {
  openModal('dsHelpModal', `
    <h2>Как играть</h2>
    <ul class="ds-help-list">
      <li><b>Ход:</b> у героя 3 действия (АП). Перемещение — 1 АП, атака — 1 АП, заклинание — 1–2 АП. Кнопка <b>Прыжок</b> — режим прыжка на ящики/бочки или спрыгивание с высоты (1 АП), Escape — отмена. <b>Присесть</b> (C) — 0 АП: ниже рост и глаза, ходьба вдвое короче.</li>
      <li><b>Комбинации стихий</b> — суть игры. Нанесите один элемент, потом второй на ту же клетку:
        <ul>
          <li>Огонь + Вода = <b>Пар</b> (обзор падает, огонь бьёт сильнее)</li>
          <li>Огонь + Нефть = <b>Взрыв</b> (урон и отбрасывание)</li>
          <li>Вода + Электричество = <b>Молния</b> (цепь по врагам)</li>
          <li>Огонь + Яд = <b>Токсичное облако</b></li>
          <li>Вода + Земля = <b>Грязь</b> (замедление)</li>
        </ul>
      </li>
      <li><b>Управление:</b> клик по клетке, цифры 1–9 — заклинания, Esc — отмена, Пробел — отдых.</li>
      <li><b>Камера:</b> правая кнопка — облёт, Shift+правая/WASD — сдвиг, колесо — зум, Q/E — поворот, V — вид.</li>
      <li><b>G</b> — бог-режим, <b>F</b> — полный экран, <b>M</b> — выбор модели героя.</li>
      <li><b>Дружественный огонь:</b> зоны заклинаний и комбо бьют всех в зоне, включая союзников.</li>
    </ul>
    <div class="ds-modal-actions">
      <button class="ds-btn" data-close="1">Понятно</button>
    </div>`);
}
