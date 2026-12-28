// @ts-check
// =============================================================
// DivOS — разметка игрового хоста Blazor-моста (#game-host):
// шапка, админка, канвас, боковая панель и чат мастера.
// =============================================================

export function gameHostHtml() {
  return `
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
}
