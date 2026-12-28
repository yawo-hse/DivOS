// =============================================================
// DivOS — жизненный цикл игровой сессии (повторный init моста).
//
// Регресс прода: второй запуск уровня со стартового экрана падал
// «Attempted to assign to readonly property» (zoneDebug ← getter-only
// __divos.zoneDebug). Корень шире: модуль bridge живёт всю сессию, а init()
// зовётся на каждый старт — прошлый UI/BoardView продолжал rAF-цикл на
// удалённом канвасе, слушатели window копились (хоткеи ×2, F8 ×2 = не
// работает, бейдж сборки дублировался). Контракт: UI.dispose() снимает ВСЕ
// слушатели окна (AbortSignal), гасит цикл и бейдж; bridge.init вызывает
// dispose прошлой сессии и вешает свои глобальные слушатели на сигнал.
// =============================================================
import { bootBridge, envListeners, heroDto } from './bridge_harness.mjs';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};
const globalsOf = (from) => envListeners.slice(from).filter((l) => ['window', 'document', 'doc'].includes(l.el.tagName?.toLowerCase() || '') || l.el === globalThis.window || l.el === globalThis.document);
const idOf = (l) => (l.el === globalThis.window ? 'window' : 'document');

const state1 = { W: 20, H: 14, cellsFull: true, cells: [], actors: [heroDto()], heroId: 1, wind: [1, 0] };
const meta = { tiles: { 0: { id: 0, name: 'Пол' } }, spells: {}, elements: {}, className: 'Воин' };

// Первая сессия.
const start = envListeners.length;
const s1 = await bootBridge({ meta });
const ui1 = s1.ui;
const firstGlobals = globalsOf(start);
s1.bridge.state(state1);

console.log('С1) UI: глобальные слушатели — на сигнале сессии');
check('есть глобальные слушатели', firstGlobals.length >= 6, String(firstGlobals.length));
const noSig = firstGlobals.filter((l) => !l.signal).map((l) => `${idOf(l)}:${l.type}`);
check('у всех window/document-слушателей есть signal', noSig.length === 0, noSig.join(' '));
check('бейдж сборки в body', s1.doc.body.querySelectorAll('#divos-build').length === 1);

console.log('С2) повторный init: прошлая сессия гасится, новая жива');
const calls = [];
s1.dotnet.handlers.ToggleGodMode = () => calls.push('ToggleGodMode');
const mark = envListeners.length;
const ui1Sig = ui1._ac?.signal;
s1.bridge.init('gameRoot', s1.dotnet);
const ui2 = s1.win.__divos.ui;
const secondGlobals = globalsOf(mark);
check('создан новый UI', ui2 !== ui1);
check('прошлый UI: running = false', ui1.running === false);
check('прошлый UI: сигнал сессии aborted', ui1Sig?.aborted === true && ui1._ac === null);
check('прошлые глобальные слушатели сняты', firstGlobals.every((l) => l.signal?.aborted === true));
check('новые глобальные слушатели активны', secondGlobals.length >= 6 && secondGlobals.every((l) => l.signal && !l.signal.aborted));
check('бейдж сборки не дублируется', s1.doc.body.querySelectorAll('#divos-build').length === 1);
check('новый UI запущен (цикл)', ui2.running === true);

console.log('С3) хоткеи после повторного init срабатывают один раз');
{
  const before = ui2.view._hpBars;
  s1.win.dispatch('keydown', { code: 'KeyH', key: 'h' });
  check('H переключает полоски HP один раз', ui2.view._hpBars === !before);
  s1.bridge.state(state1);
  s1.win.dispatch('keydown', { code: 'KeyG', key: 'g' });
  check('G → ToggleGodMode один раз', calls.filter((c) => c === 'ToggleGodMode').length === 1, calls.join(','));
}

console.log('С4) UI.dispose идемпотентен');
{
  let again = null;
  try { ui2.dispose(); ui2.dispose(); } catch (err) { again = err; }
  check('повторный dispose безопасен', again === null && ui2.running === false);
  check('бейдж убран при dispose', s1.doc.body.querySelectorAll('#divos-build').length === 0);
}

console.log(failed ? `\n✖ ЖИЗНЕННЫЙ ЦИКЛ СЕССИИ ПРОВАЛЕН: ${failed}` : '\nЖИЗНЕННЫЙ ЦИКЛ СЕССИИ ПРОЙДЕН ✔');
process.exit(failed ? 1 : 0);
