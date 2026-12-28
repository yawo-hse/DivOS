// =============================================================
// DivOS.Web — мост Blazor WASM → существующие JS-модули.
// C#-ядро (DivOS.Core) ведёт бой и пушит состояние; здесь строится
// «тень» мира, которую рисуют js/ui.js + js/view3d.js. Игровых правил
// в этом файле нет: только доставка данных и координация подсистем.
// Подсистемы вынесены в отдельные модули (js/bridge*.js):
//   bridgeShadow   — ShadowWorld/ShadowActor (тень мира и актёров);
//   bridgeZones    — DTO зон хода → контур/геометрия для ui/view3d;
//   bridgeFx       — fx/combo/float/shot и звук (sfx/spellSfx/voice);
//   bridgeAdmin    — god-панель, слайдеры, чекбоксы «Вид», кнопки;
//   bridgeHotkeys  — хоткеи, Escape, цифры заклинаний;
//   bridgeSettings — localStorage-настройки, тюнинг, модалки, fullscreen;
//   bridgeTemplate — разметка #game-host (шапка, админка, панель, чат).
// Модули грузятся по ../js/… — на GitHub Pages это исходный корень
// сайта (без копирования), локально — копия в wwwroot/js.
// =============================================================
import { UI } from '../js/ui.js?v=dev-green-203';
import { SoundEngine } from '../js/sound.js';
import { decorateHumanoid, decorateSlime } from '../js/enemyAccessories.js';
import { installZoneDebugGlobal } from '../js/zoneDebug.js?v=dev-green-203';
// Boot-контракт CI (tools/ci/boot-probe.mjs): window.__DIVOS_BOOTED / __DIVOS_META_OK.
import { markBooted, markMeta } from '../js/bootContract.js';
import { applyCells, relinkTileMeta } from '../js/cellDelta.js';
import { ShadowActor, ShadowWorld } from '../js/bridgeShadow.js';
import { jumpZoneFromState, platformZoneFromState, groundZoneFromState, applyMoveZone } from '../js/bridgeZones.js';
import {
  attachFxContext, fx as bridgeFx, combo as bridgeCombo, float as bridgeFloat, shot as bridgeShot,
  sfx as bridgeSfx, spellSfx as bridgeSpellSfx, voice as bridgeVoice, playMaster as bridgePlayMaster,
} from '../js/bridgeFx.js';
import { attachAdminContext, initAdmin, getAdminMode, setAdminMode, syncAdminFlags } from '../js/bridgeAdmin.js';
import { attachHotkeyContext, bindHotkeys } from '../js/bridgeHotkeys.js';
import { gameHostHtml } from '../js/bridgeTemplate.js';
import {
  attachSettingsContext, loadSettings as bsLoadSettings, saveSettings as bsSaveSettings,
  applyAnimSpeed as bsApplyAnimSpeed, applyViewSettings as bsApplyViewSettings, applyAudio as bsApplyAudio,
  getSavedSettings as bsGetSavedSettings, loadTuning, initTuningPanel, showModelSelect, toggleFullscreen,
} from '../js/bridgeSettings.js';

let ui = null;
// Сигнал игровой сессии: модуль живёт всю вкладку, а init() зовётся на КАЖДЫЙ
// запуск уровня — глобальные слушатели прошлой сессии снимаются abort().
let sessionAc = null;
let audio = null;
let dotnet = null;
/** Корневой DOM игры (#gameRoot); нужен в state() вне init(). */
let gameHost = null;
let shadowWorld = null;
// Сетка высот рельефа из Core (инфраструктура саги «Свободный мир»): едет
// только при смене рельефа (TerrainVer). Живёт ВНЕ shadowWorld — переживает
// перестройку тени при смене карты. view3d/debris читают world._coreHeightGrid.
let coreHeightGrid = null;
let heroShadow = null;
const shadows = new Map();

// Контур зоны (полилинии) кешируется по версии мира: один и тот же экземпляр
// массива отдаётся в view3d каждый пуш, пока зона не сменилась — ключ
// пересборки ленты стабилен, геометрия не перестраивается впустую.
let _zoneLoopsCache = { key: '', loops: null };
// PR3: кэш превью каста (последний запрос hover). Ключ — снимок + точка.
let _castPreview = { key: '', value: null, pending: '' };

// PR3: превью клика заклинанием — ТОЛЬКО из ядра (PreviewCast →
// GameLoop.PreviewSpellClick → Combat.PlanCast — тот же расчёт, что
// исполнит клик). Аргументы — ровно как в cb.onClick. Синхронный вызов
// (Blazor WASM); если он недоступен — асинхронный, кадр подхватит кэш.
function previewCast(x, y, fx, fy, fz) {
  if (!dotnet || !mirror.selectedSpell) return null;
  const px = Number.isFinite(fx) ? fx : x;
  const py = Number.isFinite(fy) ? fy : y;
  const pz = Number.isFinite(fz) ? fz : 0.05;
  const key = `${mirror.stateSeq}|${x},${y}|${px},${py}|${pz}`;
  if (_castPreview.key === key) return _castPreview.value;
  if (typeof dotnet.invokeMethod === 'function') {
    try {
      const v = dotnet.invokeMethod('PreviewCast', x, y, px, py, pz) || null;
      _castPreview = { key, value: v, pending: '' };
      return v;
    } catch { /* синхронный вызов недоступен — ниже асинхронный */ }
  }
  if (_castPreview.pending !== key && typeof dotnet.invokeMethodAsync === 'function') {
    _castPreview.pending = key;
    dotnet.invokeMethodAsync('PreviewCast', x, y, px, py, pz).then((v) => {
      if (_castPreview.pending !== key) return;
      _castPreview = { key, value: v || null, pending: '' };
      ui?.updateAim?.();
    }).catch(() => { /* мост закрыт */ });
  }
  return null;
}

const mirror = {
  spells: {},
  elements: {},
  tiles: {},
  className: '',
  log: [],
  canMove: false,
  selectedSpell: null,
  stateSeq: 0, // номер снимка: кэш превью каста живёт до следующего state
  turn: 0,
};

// ---- Callbacks для ui.js -----------------------------------

const cb = {
  getPlayer: () => heroShadow,
  canMove: () => mirror.canMove,
  onClick: (x, y, fx, fy, shift, fz) => {
    // God-панель: активный режим перехватывает клик (спавн по клетке,
    // убрать/управлять — по врагу в клетке), обычный ход не выполняется.
    const adminMode = getAdminMode();
    if (adminMode) {
      const m = adminMode;
      setAdminMode(null);
      if (m.kind === 'spawn') return dotnet?.invokeMethodAsync('GodSpawnEnemy', m.tpl, x, y);
      if (m.kind === 'explode') return dotnet?.invokeMethodAsync('GodExplodeAt', x, y);
      const foe = [...shadows.values()].find((a) => a.x === x && a.y === y && !a.isPlayer);
      if (!foe) { toast('Здесь нет врага'); return; }
      return m.kind === 'remove'
        ? dotnet?.invokeMethodAsync('GodRemoveEnemy', foe.id)
        : dotnet?.invokeMethodAsync('GodControlEnemy', foe.id);
    }
    return dotnet?.invokeMethodAsync('OnClick', x, y,
      Number.isFinite(fx) ? fx : x, Number.isFinite(fy) ? fy : y, !!shift,
      Number.isFinite(fz) ? fz : 0.05);
  },
  onSpell: (id) => dotnet?.invokeMethodAsync('OnSpell', id),
  // Перестановка (живые пропы ч.2): вердикт ядра; отказ — предмет вернётся.
  relocateProp: (cmd) => {
    dotnet?.invokeMethodAsync('RelocateProp', cmd.oid, cmd.fx, cmd.fy, cmd.fz, cmd.sx, cmd.sy, cmd.sz)
      .then((ok) => {
        if (ok) return;
        ui?.view?.relocateAbort?.();
        toast('Здесь предмету не место (или не хватает MP/АП)');
      })
      .catch(() => { /* мост закрыт */ });
  },
  cancelSpell: () => dotnet?.invokeMethodAsync('CancelSpell'),
  getLog: () => mirror.log,
  getClassName: () => mirror.className || '',
  getSpell: (id) => mirror.spells[id],
  getSelectedSpell: () => mirror.selectedSpell,
  elementColor: (el) => (mirror.elements[el] || {}).glow || '#fff',
  // Спека стихии из МЕТЫ ядра (фаза B, PR-C): {color, glow, name} — цвета
  // float-логов, частиц и заголовок. null — меты нет (ранние кадры).
  elementSpec: (el) => mirror.elements[el] || null,
  getMirror: () => mirror,
  previewCast,
};

const WIND_ARROWS = { '1,0': '→', '0,1': '↓', '-1,0': '←', '0,-1': '↑' };
const WIND_NAMES = { '1,0': 'Восток', '0,1': 'Юг', '-1,0': 'Запад', '0,-1': 'Север' };

function windKey(w) { return `${w[0]},${w[1]}`; }

// Одноразовые факты ядра (cuts/explosions) с дедупликацией по seq.
function appendUnique(world, key, list, mapFn) {
  if (!Array.isArray(list) || !list.length) return;
  const seenKey = '_seen' + key[0].toUpperCase() + key.slice(1);
  if (!world[seenKey]) world[seenKey] = new Set();
  if (!world[key]) world[key] = [];
  for (const item of list) {
    if (world[seenKey].has(item.seq)) continue;
    world[seenKey].add(item.seq);
    world[key].push(mapFn(item));
  }
}

// ---- Инициализация -----------------------------------------

export function init(containerId, dotnetRef) {
  dotnet = dotnetRef;
  const host = document.getElementById(containerId);
  if (!host) throw new Error(`Нет контейнера #${containerId}`);
  // Повторный запуск (стартовый экран → уровень, «Заново»): гасим прошлую
  // сессию — rAF-цикл старого UI, его слушатели window, F8/бейдж, WebGL.
  try { ui?.dispose?.(); } catch (err) { console.error('[DivOS] dispose прошлой сессии:', err); }
  ui = null;
  sessionAc?.abort();
  sessionAc = new AbortController();
  const sessionSig = sessionAc.signal;
  gameHost = host;
  host.innerHTML = gameHostHtml();

  const canvas = host.querySelector('#game');
  const els = {
    toast: host.querySelector('#toast'),
    log: host.querySelector('#log'),
    hero: host.querySelector('#hero'),
    spells: host.querySelector('#spells'),
    dmChat: host.querySelector('#dmChat'),
    dmStatus: host.querySelector('#dmStatus'),
    canvas,
  };

  shadows.clear();
  heroShadow = null;
  // Размер мира берётся из состояния (Custom maps из редактора могут быть
  // других размеров). До первого state используем размер стартовой карты.
  shadowWorld = new ShadowWorld(20, 14);
  shadowWorld.meta = { elements: mirror.elements, tiles: mirror.tiles, spells: mirror.spells }; // мета могла прийти раньше (рестарт)
  mirror.log = [];
  mirror.canMove = false;
  mirror.selectedSpell = null;
  mirror.jumpMode = false;
  mirror.pushMode = false;
  mirror.stateSeq = 0;
  _castPreview = { key: '', value: null, pending: '' };
  _zoneLoopsCache = { key: '', loops: null };

  audio = new SoundEngine();

  // Подсистемы моста: живые объекты сессии передаются один раз в init().
  attachSettingsContext({
    getUi: () => ui,
    getAudio: () => audio,
    toast: (m) => toast(m),
    getPanel: () => host.querySelector('#godPanel'),
  });
  attachFxContext({
    getUi: () => ui,
    getAudio: () => audio,
    getActor: (id) => shadows.get(id),
  });
  attachAdminContext({
    getUi: () => ui,
    getDotnet: () => dotnet,
    toast: (m) => toast(m),
  });
  attachHotkeyContext({
    getUi: () => ui,
    getDotnet: () => dotnet,
    getHero: () => heroShadow,
  });

  loadTuning(); // переопределения из localStorage ДО создания сцены
  applyAudio(); // применить сохранённые настройки громкости
  ui = new UI(canvas, els, cb);
  ui.setWorld(shadowWorld);
  ui.view.onPropFacts = queuePropFacts; // факты контактов пропов → ядро
  ui.view.onPropPoses = queuePropPoses; // позы осевших пропов → непрерывные крыши ядра
  ui.view.onDebrisPoses = queueDebrisPoses; // сага 1b: позы обломков → диски занятости ядра
  // Осадка пропов: тело лежит в новой клетке → ядро следует за физикой
  // (клетка — авторитет ядра, поза — у JS; решение юзера «отвязать от клеток»).
  ui.view.onPropSettle = (list) => {
    for (const it of list || []) {
      dotnet?.invokeMethodAsync('RelocateSettle', it.oid, it.fx, it.fy).catch(() => { /* */ });
    }
  };
  ui.resize();
  ui.start();
  applyViewSettings(bsGetSavedSettings() || loadSettings());

  // Ввод с канваса: клики, орбита камеры, WASD-панорама (как в js/main.js).
  ui.bind();

  // Звук требует жеста пользователя (как в js/main.js).
  const unlock = () => audio.unlock();
  document.addEventListener('pointerdown', unlock, { signal: sessionSig });
  document.addEventListener('keydown', unlock, { signal: sessionSig });

  // Кнопки действий и шапки: один обработчик invokeMethodAsync на пару [селектор, метод].
  for (const [sel, method] of [
    ['#btnJump', 'ToggleJump'], ['#btnPush', 'TogglePush'], ['#btnCrouch', 'ToggleCrouch'],
    ['#btnRest', 'Rest'], ['#btnPotion', 'UsePotion'], ['#btnGod', 'ToggleGodMode'],
    ['#btnSettings', 'ShowSettingsInGame'], ['#btnRestart', 'RestartGame'],
  ]) {
    host.querySelector(sel)?.addEventListener('click', () => dotnet.invokeMethodAsync(method));
  }
  const dmInput = host.querySelector('#dmInput');
  const ask = () => {
    const text = dmInput.value.trim();
    if (!text) return;
    dmInput.value = '';
    dotnet.invokeMethodAsync('AskDM', text);
  };
  dmInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); ask(); }
  });
  host.querySelector('#btnAsk').addEventListener('click', ask);

  // Окно админки, тюнинг, кнопки отладки (bridgeAdmin.js).
  initAdmin(host);

  // Отладочный хэндл: состояние моста в консоли браузера.
  installZoneDebugGlobal();
  window.__divos = {
    get ui() { return ui; },
    get mirror() { return mirror; },
    get shadows() { return shadows; },
    get world() { return shadowWorld; },
    get zoneDebug() { return window.__divosZoneDebug; },
    get coreBuild() { return mirror.coreBuild || null; }, // сборка РАБОТАЮЩЕГО .NET-ядра
  };

  // Хоткеи: цифры — заклинания, пробел — отдых, Esc — отмена заклинания.
  bindHotkeys(sessionSig);
}

// ---- Метаданные (один раз после init) -----------------------

export function meta(m) {
  mirror.spells = m.spells || {};
  mirror.elements = m.elements || {};
  mirror.tiles = m.tiles || {};
  mirror.className = m.className || '';
  markMeta(mirror.tiles); // boot-контракт: __DIVOS_META_OK / __DIVOS_META_TILES
  // Фаза B (PR-C): мета доступна рендеру и через мир (view3d читает
  // world.meta.elements — до первого setWorld мир не создан).
  if (shadowWorld) shadowWorld.meta = { elements: mirror.elements, tiles: mirror.tiles, spells: mirror.spells };
  // Delta cells: заполненные клетки не придут повторно — тайл из новой меты сразу.
  if (shadowWorld) relinkTileMeta(shadowWorld, mirror.tiles);
}

// ---- Состояние игры (каждый SyncUi) -------------------------

// ---- Батч-отправка фактов физики (250 мс) → C# ----
// JS-физика репортит факты/позы, вердикт — ядро (GameLoop). Три очереди:
//  • ReportPropImpacts — факты контактов полёта (дебаунс 0.5 с — propBodies.js),
//    накапливаются пачкой;
//  • PropPoses — позы осевших пропов (снимок заменяет предыдущий);
//  • DebrisPoses — позы обломков (снимок заменяет; идентичный не шлём —
//    иначе ядро сбросит кеш зон зря).
function createBatchQueue(method, { replace = false, checkDiff = false } = {}) {
  let queue = [];
  let timer = null;
  let last = '';
  return function (items) {
    if (!Array.isArray(items) || (!replace && !items.length)) return;
    if (checkDiff) {
      const snap = JSON.stringify(items);
      if (snap === last) return;
      last = snap;
    }
    if (replace) queue = items;
    else queue.push(...items);
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const batch = queue;
      queue = [];
      if (!batch.length || !dotnet) return;
      dotnet.invokeMethodAsync(method, JSON.stringify(batch)).catch(() => { /* мост закрыт */ });
    }, 250);
  };
}
const queuePropFacts = createBatchQueue('ReportPropImpacts');
const queuePropPoses = createBatchQueue('PropPoses', { replace: true });
const queueDebrisPoses = createBatchQueue('DebrisPoses', { replace: true, checkDiff: true });

// Delta cells: ядро шлёт только изменившиеся клетки (cellsFull — полный
// массив). Неполная тень + дельта или ошибка применения → просим полный
// снимок; повторный запрос — только после прихода полного.
let _fullCellsRequested = false;
function requestFullCells(reason) {
  if (_fullCellsRequested || !dotnet) return;
  _fullCellsRequested = true;
  console.warn(`DivOS state: запрос полного снимка клеток (${reason})`);
  dotnet.invokeMethodAsync('RequestFullState').catch(() => { _fullCellsRequested = false; });
}

function applyActor(dto) {
  let a = shadows.get(dto.id);
  if (!a) {
    a = new ShadowActor(dto);
    shadows.set(dto.id, a);
    shadowWorld.actors.push(a);
  } else {
    a.apply(dto);
  }
  // Анимация шага: штамп сменился — запускаем интерполяцию заново.
  if (dto.moveStamp !== a._moveStamp) {
    a._moveStamp = dto.moveStamp;
    if (dto.movePath && dto.movePath.length >= 2) {
      a._movePath = dto.movePath.map((p) => ({ x: p[0], y: p[1], z: p[2] || 0 }));
      a._moveStart = Date.now();
      a._moveMs = dto.moveMs || 300;
    } else {
      a._movePath = null;
    }
  }
  // Импульсы анимации (one-shot из C#: ядро сбрасывает их после пуша).
  if (dto.anim) {
    const imp = (k) => Number(dto.anim[k] ?? dto.anim[k[0].toUpperCase() + k.slice(1)]) || 0;
    const act = imp('act');
    const hurt = imp('hurt');
    const slam = imp('slam');
    if (act > 0) a.anim.act = Math.max(a.anim.act, act);
    if (hurt > 0) a.anim.hurt = Math.max(a.anim.hurt, hurt);
    if (slam > 0) a.anim.slam = Math.max(a.anim.slam, slam);
    if (dto.anim.ragdoll) {
      // DTO из C# (camelCase) -> формат js/ragdoll.js: dir/from/to — точки,
      // obstacle — клетка статик-препятствия или null, flight — свободный полёт.
      const r = dto.anim.ragdoll;
      a.anim.ragdoll = {
        dir: { x: r.dirX || 0, y: r.dirY || 0 },
        remaining: r.remaining ?? 1,
        from: { x: r.fromX ?? a.x, y: r.fromY ?? a.y },
        to: { x: r.toX ?? a.x, y: r.toY ?? a.y },
        obstacle: (r.obstacleX != null && r.obstacleY != null)
          ? { x: r.obstacleX, y: r.obstacleY }
          : null,
        flight: !!r.flight,
      };
      if (a.anim.ragdoll.dir.x === 0 && a.anim.ragdoll.dir.y === 0) a.anim.ragdoll.dir.y = 1;
    }
  }
  return a;
}

// Зоны хода: построение в bridgeZones.js, здесь — контекст тени и публикация.
function zoneCtx() {
  return { hero: heroShadow, world: shadowWorld, cache: _zoneLoopsCache };
}

export function state(s) {
  if (!ui || !shadowWorld) { console.error('DivOS state: bridge не инициализирован'); return; }
  try {
    applyStateInner(s);
    markBooted(); // boot-контракт: первый УСПЕШНЫЙ снапшот → __DIVOS_BOOTED
  } catch (e) {
    console.error('DivOS state: ошибка применения состояния', e, s);
    requestFullCells('ошибка применения'); // дельта могла лечь частично
  }
}

function applyStateInner(s) {
  // Размер мира мог измениться (другая карта из редактора): перестроить тень.
  if (s && s.W && s.H && (shadowWorld.w !== s.W || shadowWorld.h !== s.H)) {
    shadowWorld = new ShadowWorld(s.W, s.H);
    shadowWorld.meta = { elements: mirror.elements, tiles: mirror.tiles, spells: mirror.spells }; // мета сохраняется при пересборке мира
    shadows.clear();
    heroShadow = null;
    shadowWorld.actors.length = 0;
    ui.setWorld(shadowWorld);
  }
  if (s.cellsFull !== false) _fullCellsRequested = false;
  if (applyCells(shadowWorld, s, mirror.tiles)) requestFullCells('дельта в неполную тень');
  // Сетка высот из ядра: строим ТОЛЬКО при новой версии (старую держим —
  // может приехать пуш без грида). world._coreHeightGrid потребляет
  // terrainSmooth.getSmoothGrid — физика и рендер на данных ядра.
  if (s.heightGrid && s.terrainVer !== coreHeightGrid?.ver) {
    coreHeightGrid = { ver: s.terrainVer, w: s.heightGridW, h: s.heightGridH, data: s.heightGrid };
  }
  shadowWorld._coreHeightGrid = coreHeightGrid;
  // Факты столкновений (этап 1): JS-физика будет дренировать (по Seq).
  if (s.collisions?.length) {
    shadowWorld._collisionFacts = shadowWorld._collisionFacts || [];
    shadowWorld._collisionFacts.push(...s.collisions);
  }
  const seen = new Set();
  for (const dto of s.actors || []) {
    applyActor(dto);
    seen.add(dto.id);
  }
  shadowWorld.actors = shadowWorld.actors.filter((a) => seen.has(a.id));
  // Под управлением врагом (s.controlledId) весь «геройский» UI — панель,
  // заклинания, АП, зона хода — следует управляемому актёру (override в Core).
  mirror.controlledId = s.controlledId || 0;
  const uiActorId = mirror.controlledId || s.heroId;
  heroShadow = uiActorId ? shadows.get(uiActorId) || null : null;

  mirror.log = s.log || [];
  mirror.canMove = !!s.canMove;
  mirror.selectedSpell = s.selectedSpell;
  mirror.jumpMode = !!s.jumpMode;
  mirror.pushMode = !!s.pushMode;
  mirror.coreBuild = s.coreBuild || null; // сборка работающего ядра (бейдж сверяет с build.json)
  gameHost?.querySelector('#btnJump')?.classList.toggle('active', !!s.jumpMode);
  gameHost?.querySelector('#btnPush')?.classList.toggle('active', !!s.pushMode);
  const crouchBtn = gameHost?.querySelector('#btnCrouch');
  if (crouchBtn) {
    crouchBtn.classList.toggle('active', !!heroShadow?.crouched);
    crouchBtn.textContent = heroShadow?.crouched ? 'Встать' : 'Присесть';
  }
  mirror.stateSeq++;
  mirror.turn = s.turn;
  mirror.peaceful = !!s.peaceful;
  const dgame = gameHost?.querySelector('.dgame');
  const wasPeaceful = !!dgame?.classList.contains('peaceful');
  dgame?.classList.toggle('peaceful', !!s.peaceful);
  // Скрытие .ddm меняет высоту канваса: без resize луч ховера и aspect камеры
  // остаются от старого размера — указатель уезжает от курсора.
  if (wasPeaceful !== !!s.peaceful) ui?.resize?.();

  // God-панель: авто-открытие при включении бог-режима (переход),
  // скрытие «Отпустить врага» и сброс активного режима клика (bridgeAdmin).
  syncAdminFlags(!!heroShadow?.godMode, !!mirror.controlledId);

  // Свободный мир ч.1: одноразовые факты ядра → мир-тень (ui.update сливает
  // их в boom-эффекты с seq; view3d по новому seq спавнит обломки). Dedupe по
  // seq — страховка от повторного пуша того же снимка.
  appendUnique(shadowWorld, 'cuts', s.cuts, (c) => ({ x: c.x, y: c.y, seq: c.seq, topM: c.topM }));
  appendUnique(shadowWorld, 'explosions', s.explosions, (ex) => ({ x: ex.x, y: ex.y, seq: ex.seq }));

  shadowWorld.weather = s.weather || 'clear';
  shadowWorld.nextWeather = s.nextWeather || 'rain';
  const wk = windKey(s.wind || [1, 0]);
  shadowWorld.wind = { dx: s.wind[0], dy: s.wind[1], name: WIND_NAMES[wk] || 'Восток', arrow: WIND_ARROWS[wk] || '→' };

  ui.targeting = s.selectedSpell ? (mirror.spells[s.selectedSpell] || null) : null;
  // Зона каста: круг дальности (м) из ядра (Combat.CastZone); клеточной
  // подсветки дальности больше нет — контур рисует view3d (js/castZone.js).
  ui.spellTiles = [];
  ui.castZone = s.castZone ? { cx: s.castZone.cx, cy: s.castZone.cy, r: s.castZone.r, z: s.castZone.z } : null;
  ui.aoeTiles = [];
  // Превью под курсором пересчитать по новому снимку (PreviewCast).
  if (s.selectedSpell) ui.updateAim?.();
  if (s.selectedSpell) {
    ui.moveTiles = [];
  } else {
    ui.moveTiles = (s.moveTiles || []).map((t) => ({ x: t.x, y: t.y }));
  }

  ui.renderLog();
  if (heroShadow) {
    ui.renderHero(heroShadow);
    ui.renderSpells(heroShadow);
  }
  ui.renderWeather(shadowWorld);
  // Полная отвязка пропов от клеток: команды пуша ядро шлёт НАПРЯМУЮ
  // (World.PropCommands → state.propCmds, дренируются здесь) — никакой
  // догадки по diff клеток. Клетка пропа пуста, пока тело летит; посадку
  // якорит осадка (RelocateSettle).
  for (const pc of s.propCmds || []) ui.view?.startPropPush?.(pc);
  // До refresh(): иначе highlightMove() рисует замороженный JS-путь (cells,
  // +0.5) и перезатирает зону до прихода Core за тем же applyState.
  // zoneOnObject — тоже зона ядра (PlatformZone): без него refresh() шёл в
  // локальный highlightMove (теперь он ничего не считает — PR5).
  const willUseCoreMoveZone = !!(s.canMove && s.heroId && !s.selectedSpell
    && (s.jumpMode || (!s.peaceful && (s.moveZoneType || s.zoneOnObject))));
  if (willUseCoreMoveZone) ui._externalZone = true;
  else if (!s.selectedSpell) ui._externalZone = false;
  ui.refresh();

  // Зона хода (уровень 3.0, прыжок, поверхность объекта): строится ПОСЛЕ
  // ui.refresh() (иначе локальный highlightMove замороженного JS-пути
  // перезапишет), см. jumpZoneFromState/platformZoneFromState/groundZoneFromState.
  if (s.jumpMode && s.canMove) {
    ui._externalZone = true;
    applyMoveZone(ui, jumpZoneFromState(s, zoneCtx()));
  } else if (s.zoneOnObject && s.canMove && !s.selectedSpell) {
    ui._externalZone = true;
    applyMoveZone(ui, platformZoneFromState(s, zoneCtx()));
  } else if (!s.peaceful && s.moveZoneType && !s.selectedSpell && !s.jumpMode) {
    ui._externalZone = true;
    applyMoveZone(ui, groundZoneFromState(s, zoneCtx()));
  } else {
    ui._externalZone = false;
    ui.moveZone = null;
    ui.moveHoverKeys = [];
    ui.moveJumpKeys = [];
    ui.moveClimbKeys = [];
  }

  // Украшаем новых актёров-врагов аксессуарами (оружие, одежда, глаза).
  // Декорация одноразовая: флаг _decorated не даёт повторно навешивать
  // меши на уже собранную модель.
  const actorMap = ui.view?._actors;
  if (actorMap) {
    for (const [id, group] of actorMap) {
      if (group.userData._decorated || group.userData.isPlayer) continue;
      const actor = shadows.get(id);
      if (!actor) continue;
      if (group.userData.modelKind === 'humanoid') decorateHumanoid(group, actor.template);
      else if (group.userData.modelKind === 'slime') decorateSlime(group, group.userData.blob);
      group.userData._decorated = true;
    }
  }
}

// ---- Одноразовые события и звук (bridgeFx.js) ----------------

export function fx(f) { bridgeFx(f); }

export function combo(x, y, color) { bridgeCombo(x, y, color); }

export function float(f) { bridgeFloat(f); }

export function shot(s) { bridgeShot(s); }

// Конец хода героя: ядро (Combat.AfterAction) сообщает, что АП кончились —
// мост возвращает управление в Blazor-компонент, тот запускает раунд.
export function endPlayerTurn() { dotnet?.invokeMethodAsync('EndPlayerTurn'); }

export function toast(msg) { ui?.toast?.(msg); }

export function dmMessage(text, source) { ui?.addDMMessage?.(text, source); }

export function dmStatus(status) { ui?.setDMStatus?.(status); }

export function sfx(name) { bridgeSfx(name); }

export function spellSfx(id, element) { bridgeSpellSfx(id, element); }

export function voice(name) { bridgeVoice(name); }

export function playMaster(voiceKey) { bridgePlayMaster(voiceKey); }

// ---- Настройки (localStorage) --------------------------------

export function loadSettings() { return bsLoadSettings(); }

export function saveSettings(s) { bsSaveSettings(s); }

export function applyAnimSpeed(v) { bsApplyAnimSpeed(v); }

export function applyViewSettings(s) { bsApplyViewSettings(s); }

export function applyAudio(s) { bsApplyAudio(s); }
