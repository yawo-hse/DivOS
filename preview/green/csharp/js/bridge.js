// =============================================================
// DivOS.Web — мост Blazor WASM → существующие JS-модули.
// C#-ядро (DivOS.Core) ведёт бой и пушит состояние; здесь строятся
// «тени» мира и актёров, которые рисуют js/ui.js + js/view3d.js без
// изменений. Звук — js/sound.js. Игровых правил в этом файле нет:
// только доставка данных и JS-анимации (шаг, снаряд).
// Модули грузятся по ../js/… — на GitHub Pages это исходный корень
// сайта (без копирования), локально — копия в wwwroot/js.
// =============================================================

import { UI } from '../js/ui.js?v=dev-green-189';
import { MICRO, microToBoard } from '../js/microgrid.js';
import { SoundEngine } from '../js/sound.js';
import { HERO_MODELS } from '../js/heroModel.js';
import { decorateHumanoid, decorateSlime } from '../js/enemyAccessories.js';
import { zoneAllows, buildZoneOutline } from '../js/zoneOutline.js';
import { landingPadsFromHoleDtos } from '../js/zoneShapes.js?v=dev-green-189';
import { zoneDebugPush, installZoneDebugGlobal } from '../js/zoneDebug.js?v=dev-green-189';
// Boot-контракт CI (tools/ci/boot-probe.mjs): window.__DIVOS_BOOTED / __DIVOS_META_OK.
import { markBooted, markMeta } from '../js/bootContract.js';
import { applyCells, relinkTileMeta } from '../js/cellDelta.js';
import { TUNING, TUNING_VALUES, applyTuning, tuningOverrides, tuningClipboardText } from '../js/tuning.js';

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
// God-панель (админка): режимы клика — спавн врага, убрать, управлять.
// Методы Core уже JSInvokable (Game.razor GodRewind/GodSpawnEnemy/GodRemoveEnemy/
// GodControlEnemy), панель — единственный их вызывающий в UI.
let godPanelEl = null;
let godEndControlEl = null;
let adminMode = null; // null | {kind:'spawn',tpl,btn,hint} | {kind:'remove'|'control',btn,hint}
let setAdminMode = null; // назначается в init(); нужен и в state(), и в обработчиках
let applyAdminFn = null; // видимость окна: adminOpen (localStorage) || godMode || control
let setAdminOpen = null; // открытие/закрытие окна (btnAdmin/хоткей/Esc/close)
let prevGodMode = null; // для авто-открытия окна при включении бог-режима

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

// ---- Тени мира и актёров ----------------------------------

class ShadowActor {
  constructor(dto) {
    this.id = dto.id;
    this.anim = { bob: Math.random() * Math.PI * 2, act: 0, hurt: 0, slam: 0 };
    this._movePath = null;
    this._moveStart = 0;
    this._moveMs = 300;
    this._moveStamp = -1;
    this.apply(dto);
  }

  apply(dto) {
    this.name = dto.name;
    this.x = dto.x;
    this.y = dto.y;
    // Непрерывная микро-позиция (уровень 2.1): отдых в точке посадки,
    // а не в центре якорной клетки. Нет в DTO — центр клетки (ИИ/спавны).
    this.mx = Number.isFinite(dto.mx) ? dto.mx : this.x * MICRO + 1;
    this.my = Number.isFinite(dto.my) ? dto.my : this.y * MICRO + 1;
    this.z = dto.z || 0;
    this.facing = dto.facing || 0;
    this.isPlayer = !!dto.isPlayer;
    this.isAlly = !!dto.isAlly;
    this.isSummon = !!dto.isSummon;
    this.team = dto.team;
    this.template = dto.template || '';
    this.color = dto.color || '#8a8a8a';
    this.hp = dto.hp;
    this.maxHp = dto.maxHp;
    this.mp = dto.mp;
    this.maxMp = dto.maxMp;
    this.level = dto.level;
    this.xp = dto.xp;
    this.str = dto.str;
    this.dex = dto.dex;
    this.int = dto.int;
    this.armor = dto.armor;
    this.ap = dto.ap;
    this.movePerAp = dto.movePerAp;
    this.moveBudgetM = Number.isFinite(dto.moveBudgetM) ? dto.moveBudgetM : dto.movePerAp;
    this.godMode = !!dto.godMode;
    this.crouched = !!dto.crouched;
    this.heightM = dto.heightM;
    this.spells = dto.spells || [];
  }

  // Порт Actor.renderPos из js/actors.js: интерполяция по пути.
  // Точка стояния на поле (дробная) — центр круга зоны хода (2.2).
  get standPoint() { return { x: microToBoard(this.mx), y: microToBoard(this.my) }; }

  renderPos() {
    const rest = { x: microToBoard(this.mx), y: microToBoard(this.my), z: this.z || 0 };
    const path = this._movePath;
    if (!path || path.length < 2) return rest;
    const u = Math.min(1, (Date.now() - this._moveStart) / this._moveMs);
    if (u >= 1) {
      this._movePath = null;
      return rest;
    }
    const n = path.length - 1;
    // Easing на весь путь (разгон → круиз → торможение): послегментный
    // smoothstep давал «остановку» в каждой клетке — движение читалось шагами.
    const ue = u * u * (3 - 2 * u);
    const t = ue * n;
    const i = Math.min(n - 1, Math.floor(t));
    const f = t - i;
    const a = path[i];
    const b = path[i + 1];
    return {
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      z: (a.z || 0) + ((b.z || 0) - (a.z || 0)) * f,
    };
  }

  xpToNext() { return 20 + this.level * 18; }
}

class ShadowWorld {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.tiles = [];
    for (let y = 0; y < h; y++) {
      const row = [];
      for (let x = 0; x < w; x++) row.push(null);
      this.tiles.push(row);
    }
    this.actors = [];
    this.weather = 'clear';
    this.nextWeather = 'rain';
    this.wind = { dx: 1, dy: 0, name: 'Восток', arrow: '→' };
  }

  get(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
    return this.tiles[y][x];
  }

  isSolid(x, y) {
    const t = this.get(x, y);
    if (!t || t.destroyed) return true;
    return !!t.tile?.solid;
  }

  canWalk(x, y) {
    const t = this.get(x, y);
    if (!t || t.destroyed) return false;
    return !t.tile?.solid;
  }

  allActors() {
    return this.actors.slice();
  }

  // Зоны хода у ShadowWorld НЕТ (PR5): зона только из DivOS.Core
  // (state → DTO → js/zoneOutline.js). Не добавлять JS-reach/moveZone.
  // Правила проходимости/занятости — тоже только в ядре: canEnter/actorAt/
  // actorsAt удалены как мёртвые (живой граф импортов их не вызывал;
  // контракт — test/state_delta.test.mjs). Тень = клетки + актёры + погода.
}

// ---- Callbacks для ui.js -----------------------------------

const cb = {
  getPlayer: () => heroShadow,
  canMove: () => mirror.canMove,
  onClick: (x, y, fx, fy, shift, fz) => {
    // God-панель: активный режим перехватывает клик (спавн по клетке,
    // убрать/управлять — по врагу в клетке), обычный ход не выполняется.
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

// Цены поверхностей (вариант A): ключ "x,y" → {ap, mode} для градиента подсветки.
function platformCostsMap(s) {
  const m = new Map();
  for (const c of s.platformCells || []) m.set(`${c.x},${c.y}`, c);
  return m;
}

// Ключи клеток "x,y" (set-совместимый формат зон/ховера) из DTO-списка.
function cellKeys(cells) { return (cells || []).map((t) => `${t.x},${t.y}`); }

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
  host.innerHTML = `
    <div class="dgame">
      <div class="dgame-top">
        <span id="weatherBadge" class="dweather" title=""></span>
        <div class="dgame-btns">
          <button id="btnGod" class="dbtn sm" title="Бог-режим (G)">Бог</button>
          <button id="btnAdmin" class="dbtn sm" title="Админка: откат, спавн, управление врагами">Админ</button>
          <button id="btnDebug" class="dbtn sm" title="Отладка F8: ragdoll + зона хода. Консоль: __divosZoneDebug">Отладка</button>
          <button id="btnZoneDump" class="dbtn sm" title="Диагностика зоны хода → буфер обмена (вставь в чат для баг-репорта)">📋</button>
          <button id="btnModel" class="dbtn sm" title="Модель героя (M)">🗡</button>
          <button id="btnFull" class="dbtn sm" title="Полный экран (F)">⛶</button>
          <button id="btnSettings" class="dbtn sm" title="Настройки">⚙</button>
          <button id="btnHelp" class="dbtn sm" title="Как играть">?</button>
          <button id="btnRestart" class="dbtn sm" title="Заново">↻</button>
        </div>
        <span class="dhint">Правая кнопка — облёт · Shift+правая/WASD — сдвиг · колесо — зум · Q/E — поворот · V — вид · J — прыжок · 1–9 — заклинания · Пробел — отдых</span>
        <div id="toast" class="toast"></div>
        <div id="godPanel" class="ds-modal-overlay admin">
          <div class="ds-modal-card admin-card">
            <header class="dadmin-head">
              <strong>Админка</strong>
              <button type="button" id="adminClose" class="dbtn sm" title="Закрыть (Esc)">×</button>
            </header>
            <section class="dadmin-section">
              <h4>Режимы — следующий клик по полю</h4>
              <div class="dadmin-row">
                <button class="dbtn sm god-spawn" data-tpl="goblin" title="Спавн гоблина: клик по свободной клетке">+ Гоблин</button>
                <button class="dbtn sm god-spawn" data-tpl="archer" title="Спавн лучника: клик по свободной клетке">+ Лучник</button>
                <button class="dbtn sm god-spawn" data-tpl="brute" title="Спавн брута: клик по свободной клетке">+ Брут</button>
                <button id="godRemove" class="dbtn sm" title="Убрать врага: клик по врагу">× Враг</button>
                <button id="godControl" class="dbtn sm" title="Управлять врагом: клик по врагу — движение, атаки, прыжки и его заклинания">👁 Управлять</button>
                <button id="godExplode" class="dbtn sm" title="Взрыв: клик по клетке — бочка взлетает по правилам, пустая земля — демо-взрыв; сноп обломков (свободный мир ч.1)">💥 Взрыв</button>
              </div>
              <h4>Откат</h4>
              <div class="dadmin-row">
                <button id="godRewind" class="dbtn sm" title="Откат назад (снимки бог-режима)">⟲ Отмотать</button>
                <label class="god-num" title="На сколько ходов откатить">N
                  <input id="godRewindN" type="number" min="1" max="10" value="1" />
                </label>
              </div>
              <h4>Управление</h4>
              <div class="dadmin-row">
                <button id="godEndControl" class="dbtn sm" title="Вернуться за героя" hidden>Отпустить врага</button>
                <button id="godEndTurn" class="dbtn sm" title="Завершить ход вручную: раунд идёт, мир обновляется (под управлением врага ход не завершается сам)">⏭ Завершить ход</button>
              </div>
              <h4>Константы мира (сессия)</h4>
              <div class="dadmin-col">
                <label class="god-num wide">Импульс прыжка, м
                  <input id="tuneJump" type="range" min="1.5" max="6" step="0.05" value="3.05" />
                  <span id="tuneJumpVal">3.05</span>
                </label>
                <label class="god-num wide">Скорость героя, кл/АП
                  <input id="tuneMove" type="range" min="1" max="12" step="1" value="4" />
                  <span id="tuneMoveVal">4</span>
                </label>
                <label class="god-num wide">Действий за ход (АП)
                  <input id="tuneAp" type="range" min="1" max="9" step="1" value="3" />
                  <span id="tuneApVal">3</span>
                </label>
                <label class="god-num wide">Скорость анимаций
                  <input id="tuneAnim" type="range" min="0.25" max="4" step="0.05" value="1" />
                  <span id="tuneAnimVal">1.00×</span>
                </label>
              </div>
              <h4>Вид — тени от солнца</h4>
              <div class="dadmin-col">
                <label class="god-check"><input id="tuneZoneHighlight" type="checkbox" /> Подсветка зоны хода (белая)</label>
                <label class="god-check"><input id="tuneSunShadows" type="checkbox" /> Тени от солнца</label>
                <label class="god-check"><input id="tuneShadowDebug" type="checkbox" /> Отладка теней (фрустум + отчёт)</label>
                <label class="god-check"><input id="tuneGravityDebug" type="checkbox" /> Отладка гравитации (3D-зоны + отчёт)</label>
                <label class="god-check"><input id="tuneHoverDebug" type="checkbox" /> Отладка ховера (режим + грань)</label>
                <label class="god-check"><input id="tunePropQuadDebug" type="checkbox" /> Отладка квадов пропов (верхняя грань)</label>
                <label class="god-check"><input id="tuneVisibilityDebug" type="checkbox" /> Отладка видимости</label>
                <label class="god-check"><input id="tuneHoverShell" type="checkbox" /> Ховер: shell (новый) / марш (legacy)</label>
                <label class="god-check"><input id="tuneShadowNative" type="checkbox" /> Свой depth-пасс вместо three (запасной)</label>
              </div>
              <h4>Тюнинг (визуал и физика)</h4>
              <div class="dadmin-col">
                <div class="dadmin-row">
                  <button id="tuneReset" class="dbtn sm" title="Сбросить все переопределения">Сбросить всё</button>
                  <button id="tuneCopy" class="dbtn sm" title="Скопировать изменённые параметры в буфер (markdown)">Скопировать для агента</button>
                </div>
                <textarea id="tuneComment" rows="1" placeholder="Комментарий агенту (необязательно)" style="width:100%;box-sizing:border-box;font:11px ui-monospace,monospace"></textarea>
                <div id="tuningList" class="dadmin-col"></div>
              </div>
            </section>
          </div>
        </div>
      </div>
      <div class="dgame-main">
        <canvas id="game"></canvas>
        <aside class="dside">
          <div id="hero" class="dhero"></div>
          <div id="spells" class="dspells"></div>
          <div class="dbuttons">
            <button id="btnJump" class="dbtn" title="Прыжок / спрыгивание (1 АП)">Прыжок</button>
            <button id="btnPush" class="dbtn" title="Толкнуть проп/актёра (1 АП)">Толкнуть</button>
            <button id="btnCrouch" class="dbtn" title="Присесть / встать (0 АП)">Присесть</button>
            <button id="btnRest" class="dbtn">Отдых</button>
            <button id="btnPotion" class="dbtn">Зелье</button>
          </div>
          <div class="dlog-wrap">
            <div id="log" class="dlog"></div>
          </div>
        </aside>
      </div>
      <div class="ddm">
        <div class="ddm-head">
          <span id="dmStatus" class="dm-status">Мастер: ожидание</span>
        </div>
        <div id="dmChat" class="ddm-chat"></div>
        <div class="ddm-input">
          <input id="dmInput" placeholder="Спросить мастера…" />
          <button id="btnAsk" class="dbtn">→</button>
        </div>
      </div>
    </div>`;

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

  audio = new SoundEngine();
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
  applyViewSettings(savedSettings || loadSettings());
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

  // ---- Окно админки (как «Настройки», но поверх поля: канвас кликабелен) ----
  // Фон окна pointer-events:none — режимы клика работают при открытом окне.
  godPanelEl = host.querySelector('#godPanel');
  const godBtns = [...godPanelEl.querySelectorAll('.dadmin-row .dbtn')];
  setAdminMode = (mode) => {
    adminMode = mode;
    godBtns.forEach((b) => b.classList.toggle('active', mode != null && b === mode.btn));
    if (mode) toast(mode.hint);
  };
  // Откат на N ходов (один обработчик; раньше висели два — 1 и N сразу).
  godPanelEl.querySelector('#godRewind').addEventListener('click', () => {
    const n = Math.max(1, Math.min(10, parseInt(host.querySelector('#godRewindN').value, 10) || 1));
    dotnet.invokeMethodAsync('GodRewind', n);
  });
  // Кнопки режимов админки: та же кнопка повторно — снять режим.
  const toggleAdmin = (btn, mode) => setAdminMode(adminMode?.btn === btn ? null : mode);
  godBtns.filter((b) => b.dataset.tpl).forEach((b) => b.addEventListener('click', () =>
    toggleAdmin(b, { kind: 'spawn', tpl: b.dataset.tpl, btn: b, hint: 'Спавн: клик по свободной клетке' })));
  for (const [id, kind, hint] of [
    ['godRemove', 'remove', 'Убрать врага: клик по врагу'],
    ['godControl', 'control', 'Управление врагом: клик по врагу'],
    ['godExplode', 'explode', 'Взрыв: клик по клетке (бочка — по полным правилам)'],
  ]) {
    godPanelEl.querySelector('#' + id).addEventListener('click', (e) => toggleAdmin(e.currentTarget, { kind, btn: e.currentTarget, hint }));
  }
  godEndControlEl = godPanelEl.querySelector('#godEndControl');
  godEndControlEl.addEventListener('click', () => dotnet.invokeMethodAsync('EndControl'));
  // Завершить ход вручную: под управлением врага действия бесплатны и ход
  // сам не завершается — раунд идёт только по этой кнопке (или отпуская врага
  // и играя героем).
  godPanelEl.querySelector('#godEndTurn').addEventListener('click', () => dotnet.invokeMethodAsync('EndPlayerTurn'));
  // Открытие/закрытие окна: вручную кнопкой «Админ»/хоткей (запоминается),
  // автоматически — при включении бог-режима (переход, см. state()).
  let adminOpen = lsGet('divos-admin-open') === '1';
  setAdminOpen = (v) => {
    adminOpen = v;
    lsSet('divos-admin-open', v ? '1' : '0');
    applyAdminFn?.();
  };
  applyAdminFn = () => {
    if (!godPanelEl) return;
    const controlled = !!mirror.controlledId;
    // god НЕ держит окно открытым (иначе «×», P и Esc не закрывают — окно
    // возвращалось на каждом пуш-кадре): бог-режим лишь АВТО-открывает окно
    // один раз при включении (переход в state()).
    godPanelEl.classList.toggle('show', adminOpen || controlled);
    host.querySelector('#btnAdmin').classList.toggle('active', adminOpen);
  };
  applyAdminFn();
  host.querySelector('#btnAdmin').addEventListener('click', () => setAdminOpen(!adminOpen));
  godPanelEl.querySelector('#adminClose').addEventListener('click', () => setAdminOpen(false));
  // Слайдеры констант: прыжок/ходьба/АП — ядро (JSInvokable Tune*), анимации — клиент.
  const bindTune = (id, apply, fmt) => {
    const el = godPanelEl.querySelector('#' + id);
    const val = godPanelEl.querySelector('#' + id + 'Val');
    if (!el) return;
    el.addEventListener('input', () => {
      if (val) val.textContent = fmt ? fmt(el.value) : el.value;
      apply(parseFloat(el.value));
    });
  };
  bindTune('tuneJump', (v) => dotnet.invokeMethodAsync('TuneJump', v));
  bindTune('tuneMove', (v) => dotnet.invokeMethodAsync('TuneMove', Math.round(v)));
  bindTune('tuneAp', (v) => dotnet.invokeMethodAsync('TuneAp', Math.round(v)));
  bindTune('tuneAnim', (v) => applyAnimSpeed(v), (x) => `${parseFloat(x).toFixed(2)}×`);
  // Чекбоксы «Вид» админки: [id, геттер состояния, сеттер view, опция refresh].
  // Зона хода: персист view + немедленная перестройка (ui.refresh снимет/нарисует).
  for (const [id, get, set, refresh] of [
    ['tuneZoneHighlight', () => ui.view?.zoneHighlight !== false, (on) => ui.view?.setZoneHighlight?.(on), true],
    ['tuneSunShadows', () => ui.view?.sunShadows !== false, (on) => ui.view?.setSunShadows?.(on)],
    ['tuneShadowDebug', () => !!ui.view?._shadowDebug, (on) => ui.view?.setShadowDebug?.(on)],
    ['tuneGravityDebug', () => !!ui.view?._gravityDebug, (on) => ui.view?.setGravityDebug?.(on)],
    ['tuneHoverShell', () => !!ui.view?._hoverShellMode, (on) => ui.view?.setHoverShell?.(on)],
    ['tuneVisibilityDebug', () => !!ui.view?._visibilityDebug, (on) => ui.view?.setVisibilityDebug?.(on)],
    ['tuneHoverDebug', () => !!ui.view?._hoverDebug, (on) => ui.view?.setHoverDebug?.(on)],
    ['tunePropQuadDebug', () => !!ui.view?._propQuadDebug, (on) => ui.view?.setPropQuadDebug?.(on)],
    ['tuneShadowNative', () => !!ui.view?._shadowCustomPass, (on) => ui.view?.setShadowCustomPass?.(on)],
  ]) {
    const el = godPanelEl.querySelector('#' + id);
    if (!el) continue;
    el.checked = get();
    el.addEventListener('change', () => {
      set(el.checked);
      if (refresh) ui.refresh();
    });
  }
  // Слайдер анимаций показывает сохранённое значение (остальные — дефолты ядра).
  const animInput = godPanelEl.querySelector('#tuneAnim');
  if (animInput && Number.isFinite(Number(savedSettings?.animSpeed)) && savedSettings.animSpeed !== 1) {
    animInput.value = savedSettings.animSpeed;
    const val = godPanelEl.querySelector('#tuneAnimVal');
    if (val) val.textContent = `${Number(savedSettings.animSpeed).toFixed(2)}×`;
  }
  // ---- Тюнинг (визуал и физика): панель строится из реестра Tuning.cs ----
  // Переопределения живут в localStorage (divos_tuning) и не попадают в бой:
  // только визуал/физика; геймплейные константы в реестр не входят.
  initTuningPanel();
  host.querySelector('#btnDebug').addEventListener('click', () => ui.view?.setDebug?.(!ui.view._debug));
  // Диагностика зоны хода → буфер обмена (баг-репорт «зона плоская/под холмом»).
  host.querySelector('#btnZoneDump').addEventListener('click', async () => {
    let res;
    try { res = await window.__divosZoneDebug?.copyZoneSnapshot?.(); } catch (err) { res = { ok: false, error: String(err) }; }
    if (res?.ok && res.copied) toast(`Зона: ${Math.round(res.bytes / 1024)} КБ в буфере обмена — вставь в чат`);
    else if (res?.ok) { console.log('[DivOS-Zone] снапшот зоны (копирование недоступно):', res.json); toast('Зона: снапшот в консоли (F12) — скопируй оттуда'); }
    else toast(`Зона: не удалось — ${res?.error || 'нет данных'}`);
  });
  host.querySelector('#btnModel').addEventListener('click', () => showModelSelect());
  host.querySelector('#btnFull').addEventListener('click', () => toggleFullscreen());
  host.querySelector('#btnHelp').addEventListener('click', () => showHelp());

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
  // Горячие клавиши: дефолты + переназначение из настроек (SettingsDto.Hotkeys,
  // ключ — действие, значение — e.code). Escape и цифры 1–9 не переназначаются.
  const HOTKEY_DEFAULTS = { god: 'KeyG', admin: 'KeyP', model: 'KeyM', fullscreen: 'KeyF', jump: 'KeyJ', crouch: 'KeyC', rest: 'Space', push: 'KeyB' };
  const hotkeyFor = (action) => (savedSettings?.hotkeys || {})[action] || HOTKEY_DEFAULTS[action];
  // [действие → метод ядра (строка) | локальное действие, игнорировать автоповтор].
  const HOTKEYS = {
    rest: ['Rest', false], jump: ['ToggleJump', false], push: ['TogglePush', false], crouch: ['ToggleCrouch', false],
    god: ['ToggleGodMode', true],
    admin: [() => setAdminOpen?.(!godPanelEl?.classList.contains('show')), true],
    model: [showModelSelect, true], fullscreen: [toggleFullscreen, true],
  };
  window.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
    const code = e.code;
    for (const [action, [target, noRepeat]] of Object.entries(HOTKEYS)) {
      if (code !== hotkeyFor(action) || (noRepeat && e.repeat)) continue;
      e.preventDefault();
      if (typeof target === 'string') dotnet.invokeMethodAsync(target); else target();
      return;
    }
    if (e.key === 'Escape') {
      // Переноска «Перестановки»: предмет возвращается в точку взятия.
      if (ui?.view?._relocate) { ui.view.relocateAbort(); return; }
      if (adminMode) { setAdminMode(null); return; }
      if (godPanelEl?.classList.contains('show')) { setAdminOpen?.(false); return; }
      dotnet.invokeMethodAsync('CancelSpell');
      return;
    }
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= 9 && heroShadow?.spells?.[n - 1]) {
      dotnet.invokeMethodAsync('OnSpell', heroShadow.spells[n - 1]);
    }
  }, { signal: sessionSig });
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

// ---- Зоны хода из DTO ядра (правило = визуал; контур — zoneOutline) ----
// Зона хода уровня 3.0: правило посадки — C# (CanLand по полю дисков минус
// дырки + занятость); в снапшот едут те же диски (прореженные, объединение
// равно полному) и дырки. Контур строится ЗДЕСЬ из этих же данных
// (~10 мс, кеш по версии мира) — правило = визуал по построению.

function jumpZoneFromState(s) {
  // Прыжок: окружность-конверт по ФАКТИЧЕСКИМ целям (импульс, перелёт
  // вверх, кредит спуска), а не сетка квадратов на каждой клетке пола.
  // Квады остаются только на крышах объектов; клик/hover валидируются
  // по jumpKeys (точный список целей из ядра).
  const jumpCells = s.moveJumpCells || [];
  const jumpKeys = cellKeys(jumpCells);
  const landingPads = landingPadsFromHoleDtos(s.moveZoneLandingPads);
  const fx = microToBoard(heroShadow?.mx ?? 0), fy = microToBoard(heroShadow?.my ?? 0);
  let r = 0;
  for (const c of jumpCells) {
    const d = Math.hypot(c.x + 0.5 - fx, c.y + 0.5 - fy);
    if (d > r) r = d;
  }
  r += 0.5; // до внешней грани дальней клетки (как R = budget + 0.5 у зоны хода)
  const zone = {
    type: 'circle', cx: fx, cy: fy, r,
    jumpRing: true, originZ: heroShadow?.z || 0,
    jumpKeys, climbKeys: [], landingPads, ruleCore: true,
    platformCosts: platformCostsMap(s),
  };
  zone.contains = (px, py) => zoneAllows(zone, px, py);
  return { zone, hoverKeys: jumpKeys, jumpKeys, climbKeys: [] };
}

function platformZoneFromState(s) {
  // Актёр стоит НА объекте (origin — поверхность под ногами, земляная зона
  // подавлена в ядре): зона = верхние поверхности + лазание + спрыгивание.
  // На рельефной карте reachable — ВСЕ поверхности, включая пол.
  const jumpKeys = cellKeys(s.moveJumpCells);
  const climbKeys = cellKeys(s.moveClimbCells);
  // Клетка героя входит в reachable (CanLand разрешает свою клетку) — иначе
  // контур объединения рисует замкнутый квадрат-«дырку» вокруг героя.
  const heroKey = (Number.isFinite(heroShadow?.x) && Number.isFinite(heroShadow?.y))
    ? [`${heroShadow.x},${heroShadow.y}`] : [];
  const walkKeys = [...new Set([...cellKeys(s.moveTiles), ...heroKey])];
  const zone = { type: 'platform', terrain: !!s.terrain, walkKeys, platformCosts: platformCostsMap(s), jumpKeys, climbKeys, landingPads: [], ruleCore: true };
  // CanLand-паритет для hover-гейта view3d: точка ∈ reachable-клетке
  // (клетка из дробной точки поля — как boardCellAt). Без contains кольцо
  // посадки в ходьбе не показывается вовсе (гейт ruleCore требует contains).
  const hoverSet = new Set(walkKeys);
  zone.contains = (px, py) => hoverSet.has(`${Math.floor(px + 0.5)},${Math.floor(py + 0.5)}`);
  return { zone, hoverKeys: walkKeys, jumpKeys, climbKeys };
}

function groundZoneFromState(s) {
  const jumpKeys = [];
  const climbKeys = cellKeys(s.moveClimbCells);
  const landingPads = landingPadsFromHoleDtos(s.moveZoneLandingPads);
  const heroZ = heroShadow?.z ?? 0;
  const heroOnPlatform = heroZ > 0.15;
  const hx = heroShadow?.x;
  const hy = heroShadow?.y;
  const heroOnClimbTile = Number.isFinite(hx) && Number.isFinite(hy)
    && shadowWorld?.isSolid?.(hx, hy)
    && !shadowWorld?.canWalk?.(hx, hy);
  const useCircleZone = s.moveZoneType === 'circle'
    && !heroOnPlatform
    && !heroOnClimbTile
    && !(s.moveClimbCells || []).length
    && !(s.moveZoneHoles || []).length;
  let zone;
  if (useCircleZone) {
    const circle = { type: 'circle', cx: s.moveZoneCx, cy: s.moveZoneCy, r: s.moveZoneR, budget: s.moveZoneBudget,
      loops: [], jumpKeys, climbKeys, landingPads, ruleCore: true, platformCosts: platformCostsMap(s) };
    // CanLand-паритет для hover: круг = евклид ≤ R (как PointInZone в C#)
    circle.contains = (px, py) => zoneAllows(circle, px, py);
    zone = circle;
  } else {
    const disks = (s.moveZoneDisks || []).map((d) => ({ x: d.x, y: d.y, r: d.r }));
    const holes = (s.moveZoneHoles || []).map((h) => ({
      x: h.x, y: h.y, kind: h.kind, r: h.r,
      halfW: h.halfW, halfH: h.halfH, cornerR: h.cornerR,
    }));
    const holesSig = holes.map((h) => `${h.x},${h.y},${h.kind}`).join(';');
    const disksSig = disks.map((d) => `${d.x.toFixed(2)},${d.y.toFixed(2)},${d.r.toFixed(2)}`).join(';');
    const cacheKey = `${s.moveZoneVersion}:${s.moveZoneType}:${s.moveZoneBudget}:${holesSig}:${disksSig}`;
    if (_zoneLoopsCache.key !== cacheKey || !_zoneLoopsCache.loops) {
      _zoneLoopsCache = { key: cacheKey, loops: buildZoneOutline(disks, holes, s.moveZoneHoleR) };
    }
    zone = {
      type: 'poly', budget: s.moveZoneBudget, cx: s.moveZoneCx, cy: s.moveZoneCy,
      disks, holes, holeR: s.moveZoneHoleR, landingPads, ruleCore: true,
      platformCosts: platformCostsMap(s),
      loops: _zoneLoopsCache.loops, jumpKeys, climbKeys,
      // стабильный ключ для view3d, если контур не построился (пустые диски)
      res: { dist: new Map(disks.map((d) => [`${d.x},${d.y}`, d.r])) },
    };
    // CanLand-паритет для hover: то же поле дисков минус дырки (занятость
    // и своё-клетку view3d проверяет по state.actors, как Combat).
    zone.contains = (px, py) => zoneAllows(zone, px, py);
  }
  const d0 = (zone.disks || s.moveZoneDisks || [])[0];
  const h0 = (zone.holes || s.moveZoneHoles || [])[0];
  zoneDebugPush('zone:snapshot', {
    coreLines: s.moveZoneDebug || [],
    moveZoneType: s.moveZoneType,
    useCircleZone,
    heroX: hx,
    heroY: hy,
    heroZ,
    heroOnPlatform,
    heroOnClimbTile,
    heroSolid: Number.isFinite(hx) && Number.isFinite(hy) ? shadowWorld?.isSolid?.(hx, hy) : null,
    diskCount: (zone.disks || s.moveZoneDisks || []).length,
    holeCount: (zone.holes || s.moveZoneHoles || []).length,
    climbCount: (s.moveClimbCells || []).length,
    loopsLen: zone.loops?.length ?? 0,
    clientType: zone.type,
    firstDisk: d0 ? `(${d0.x?.toFixed?.(2) ?? d0.X},${d0.y?.toFixed?.(2) ?? d0.Y}) r=${(d0.r ?? d0.R)?.toFixed?.(2)}` : null,
    firstHole: h0 ? `(${h0.x?.toFixed?.(2) ?? h0.X},${h0.y?.toFixed?.(2) ?? h0.Y}) ${h0.kind ?? h0.Kind}` : null,
    loopsCacheKey: _zoneLoopsCache?.key?.slice?.(0, 80),
  });
  return { zone, hoverKeys: cellKeys(s.moveTiles), jumpKeys, climbKeys };
}

// Публикация готовой зоны в UI и view3d (единый хвост всех веток зоны хода).
function applyMoveZone(mz) {
  ui.moveZone = mz.zone;
  ui.moveHoverKeys = mz.hoverKeys;
  ui.moveJumpKeys = mz.jumpKeys;
  ui.moveClimbKeys = mz.climbKeys;
  ui.view?._syncMoveHighlight?.(ui.moveZone, mz.hoverKeys, mz.jumpKeys, mz.climbKeys, { externalZone: true });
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

  // God-панель появляется только в бог-режиме (hero.godMode из DTO).
  // При выключении — активный режим клика сбрасывается. ВНИМАНИЕ: в снапшоте
  // нет поля s.hero — герой приходит через s.heroId + shadows (строкой выше);
  // godMode применён к heroShadow до этой строки.
  if (godPanelEl) {
    const god = !!(heroShadow && heroShadow.godMode);
    // Авто-открытие окна при ВКЛЮЧЕНИИ бог-режима (переход, не каждый пуш).
    if (prevGodMode === false && god && !adminMode) setAdminOpen?.(true);
    prevGodMode = god;
    if (!god && !mirror.controlledId && adminMode) setAdminMode(null);
    if (godEndControlEl) godEndControlEl.hidden = !mirror.controlledId;
    applyAdminFn?.(); // видимость = adminOpen || godMode || управление (см. init)
  }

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
    applyMoveZone(jumpZoneFromState(s));
  } else if (s.zoneOnObject && s.canMove && !s.selectedSpell) {
    ui._externalZone = true;
    applyMoveZone(platformZoneFromState(s));
  } else if (!s.peaceful && s.moveZoneType && !s.selectedSpell && !s.jumpMode) {
    ui._externalZone = true;
    applyMoveZone(groundZoneFromState(s));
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

// ---- Одноразовые события ------------------------------------

export function fx(f) {
  if (!ui) return;
  const life = f.life ?? 1;
  const kind = f.kind;
  if (kind === 'flash' || kind === 'status') {
    const actor = shadows.get(f.actorId);
    if (actor) ui.effects.push({ kind, actor, x: actor.x, y: actor.y, el: f.el || 'physical', life });
    return;
  }
  switch (kind) {
    case 'beam':
      // PR10: дробные точки геометрии каста + высоты (z/tz; null — по умолчанию вида).
      ui.effects.push({ kind, x: f.x, y: f.y, z: f.z ?? undefined, tx: f.tx, ty: f.ty, tz: f.tz ?? undefined, color: f.color || '#fff', life });
      break;
    case 'burst':
      ui.effects.push({ kind, x: f.x, y: f.y, z: f.z ?? undefined, color: f.color || '#fff', radius: f.radius || 1, life });
      break;
    case 'death':
      ui.effects.push({ kind, x: f.x, y: f.y, color: f.color || '#fff', life });
      break;
  }
}

export function combo(x, y, color) {
  if (!ui) return;
  ui.comboFlash.push({ x, y, color: color || '#fff', life: 1 });
  ui.effects.push({ kind: 'boom', x, y, color: color || '#fff', life: 1 });
}

export function float(f) {
  if (!ui) return;
  ui.floats.push({
    id: ++ui._floatSeq,
    x: f.x, y: f.y, rise: f.rise ?? 0.15,
    text: f.text, el: f.el || 'physical', life: 1,
  });
}

// Снаряд (метательный нож): летит по отрезку, потом гаснет.
// Урон уже применён в C# — это чистая анимация.
export function shot(s) {
  if (!ui) return;
  // PR10: от точки стояния кастера (fromZ — его высота + грудь) к точке
  // удара геометрии (toZ — рельеф в точке); без высот — прежние 0.55.
  const z0 = Number.isFinite(s.fromZ) ? s.fromZ : 0.55;
  const z1 = Number.isFinite(s.toZ) ? s.toZ : z0;
  const fxObj = {
    kind: 'shot', x: s.fromX, y: s.fromY, z: z0,
    color: s.color || '#e8e8e8', el: s.el || 'physical', life: 1, hold: true,
    tx: s.toX, ty: s.toY, tz: z1,
  };
  ui.effects.push(fxObj);
  const dist = Math.max(Math.abs(s.toX - s.fromX), Math.abs(s.toY - s.fromY), 1);
  const steps = Math.max(6, Math.min(18, Math.round(dist * 2)));
  let i = 0;
  const timer = setInterval(() => {
    i += 1;
    fxObj.x = s.fromX + (s.toX - s.fromX) * (i / steps);
    fxObj.y = s.fromY + (s.toY - s.fromY) * (i / steps);
    const t = i / steps;
    fxObj.z = z0 + (z1 - z0) * t + 4 * 0.35 * t * (1 - t);
    if (i >= steps) {
      fxObj.hold = false;
      clearInterval(timer);
      // Взрыв по прибытии (радиус от ядра): расширяющаяся сфера + звук.
      if (s.radius >= 1) {
        ui.effects.push({ kind: 'burst', x: s.toX, y: s.toY, z: Number.isFinite(s.toZ) ? s.toZ : undefined, color: s.color || '#ffb347', radius: s.radius, life: 1 });
        audio?.sfx?.('explosion');
      }
    }
  }, 60);
}

// Конец хода героя: ядро (Combat.AfterAction) сообщает, что АП кончились —
// мост возвращает управление в Blazor-компонент, тот запускает раунд.
export function endPlayerTurn() { dotnet?.invokeMethodAsync('EndPlayerTurn'); }

export function toast(msg) { ui?.toast?.(msg); }

export function dmMessage(text, source) { ui?.addDMMessage?.(text, source); }

export function dmStatus(status) { ui?.setDMStatus?.(status); }

// ---- Звук ----------------------------------------------------

export function sfx(name) { audio?.sfx?.(name); }

export function spellSfx(id, element) {
  audio?.spellSfx?.({ id, element });
}

export function voice(name) { audio?.voice?.(name); }

export function playMaster(voiceKey) {
  audio?.playMaster?.({ voice: voiceKey });
}

// ---- Кнопки шапки: модалки и полный экран -------------------
// Модель и помощь — JS-модалки (данные в браузере, ядро не участвует).
// Полный экран — CSS-класс на .dgame: прячет боковую панель и мастера.

let fullscreen = false;

function toggleFullscreen() {
  fullscreen = !fullscreen;
  document.querySelector('.dgame')?.classList.toggle('ds-fullscreen', fullscreen);
  ui?.resize?.();
}

// Общая фабрика модалок (модель героя / помощь): оверлей, закрытие по клику
// мимо карточки или по data-close; onClick(e) — необязательный обработчик карточки.
function openModal(id, html, onClick) {
  let modal = document.getElementById(id);
  if (!modal) {
    modal = document.createElement('div');
    modal.id = id;
    modal.className = 'ds-modal-overlay';
    modal.innerHTML = `<div class="ds-modal-card">${html}</div>`;
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal || e.target.dataset.close) modal.classList.remove('show');
      onClick?.(e, modal);
    });
  }
  modal.classList.add('show');
}

function showModelSelect() {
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
    ui.view?.setHeroModel?.(card.dataset.id);
    modal.classList.remove('show');
    ui.toast?.(`Модель: ${HERO_MODELS.find((m) => m.id === card.dataset.id)?.name || card.dataset.id}`);
  });
}

function showHelp() {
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

// ---- Настройки (localStorage) --------------------------------
// Сохраняются между сессиями. applyAudio вызывается из Game.razor
// после загрузки и после сохранения настроек; в init() — повторно,
// когда SoundEngine уже создан.

const LS_TUNING = 'divos_tuning';

function loadTuning() {
  try { applyTuning(JSON.parse(lsGet(LS_TUNING) || '{}')); } catch { /* битый JSON */ }
}

function saveTuning() {
  const o = {};
  for (const it of tuningOverrides()) o[it.key] = it.value;
  lsSet(LS_TUNING, JSON.stringify(o));
}

/** Панель тюнинга в админке: группы, слайдеры/селекты, сброс, копия для агента. */
function initTuningPanel() {
  if (!godPanelEl) return;
  const list = godPanelEl.querySelector('#tuningList');
  if (!list) return;
  const groups = [];
  const byGroup = new Map();
  for (const p of TUNING) {
    if (!byGroup.has(p.group)) { byGroup.set(p.group, []); groups.push(p.group); }
    byGroup.get(p.group).push(p);
  }
  const rows = new Map();
  const refreshTuning = () => {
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
  const commit = (key, raw) => {
    applyTuning({ [key]: raw });
    saveTuning();
    sync();
    refreshTuning();
  };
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
      let input, val = null;
      if (p.type === 'enum') {
        input = document.createElement('select');
        (p.enumValues || []).forEach((label, i) => {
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
    const o = {};
    for (const p of TUNING) o[p.key] = p.default;
    applyTuning(o);
    lsSet(LS_TUNING, '{}');
    sync();
    refreshTuning();
    toast('Тюнинг: сброшено к дефолтам');
  });
  godPanelEl.querySelector('#tuneCopy')?.addEventListener('click', async () => {
    const build = document.querySelector('meta[name="divos-build"]')?.content || 'dev';
    const comment = godPanelEl.querySelector('#tuneComment')?.value || '';
    const text = tuningClipboardText({ build, comment });
    try {
      await navigator.clipboard.writeText(text);
      toast(`Тюнинг: скопировано (${tuningOverrides().length} параметров)`);
    } catch {
      console.log('[DivOS-Tuning]\n' + text);
      toast('Тюнинг: в консоли (F12) — копирование недоступно');
    }
  });
}

let savedSettings = null;

const LS_SETTINGS = 'divos_settings';
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage закрыт */ } };

export function loadSettings() {
  const raw = lsGet(LS_SETTINGS);
  if (!raw) return null;
  try {
    savedSettings = JSON.parse(raw);
    return savedSettings;
  } catch { return null; }
}

export function saveSettings(s) {
  savedSettings = s;
  lsSet(LS_SETTINGS, JSON.stringify(s));
  applyViewSettings(s);
}

/** Скорость анимаций (0.25–4×): слайдер админки; живёт в localStorage. */
export function applyAnimSpeed(v) {
  const s = Math.min(4, Math.max(0.25, Number.isFinite(v) ? v : 1)) || 1;
  savedSettings = { ...(savedSettings || {}), animSpeed: s };
  lsSet(LS_SETTINGS, JSON.stringify(savedSettings));
  if (ui) ui.animSpeed = s;
}

/** Клиентские настройки сцены (не ядро C#). */
export function applyViewSettings(s) {
  if (s) savedSettings = { ...(savedSettings || {}), ...s };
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

export function applyAudio(s) {
  if (s) savedSettings = s;
  if (!audio) return;
  const muted = savedSettings?.audioMuted ?? false;
  const sfxVol = (savedSettings?.sfxVolumePct ?? 55) / 100;
  const voiceVol = (savedSettings?.voiceVolumePct ?? 90) / 100;
  audio.setMuted?.(muted);
  audio.setSfxVolume?.(sfxVol);
  audio.setVoiceVolume?.(voiceVol);
}
