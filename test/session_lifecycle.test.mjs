// =============================================================
// DivOS — жизненный цикл игровой сессии (повторный init моста).
//
// Регресс прода: второй запуск уровня со стартового экрана падал
// «Attempted to assign to readonly property» (zoneDebug ← getter-only
// __divos.zoneDebug). Корень шире: модуль bridge живёт всю сессию, а init()
// зовётся на каждый старт — прошлый UI/BoardView продолжал rAF-цикл на
// удалённом канвасе, слушатели window копились (хоткеи ×2, F8 ×2 = не
// работает, бейдж сборки дублировался). Контракт: UI.dispose() снимает ВСЕ
// слушатели window/document (AbortSignal), гасит цикл и бейдж; bridge.init
// вызывает dispose прошлой сессии и вешает свои глобальные слушатели на
// сигнал сессии.
// =============================================================
import { readFileSync } from 'node:fs';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const noop = () => {};
const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (k === 'measureText' ? () => ({ width: 1 }) : (k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : (/^create/.test(String(k)) ? () => ({ addColorStop: noop }) : noop)))), set: (t, k, v) => { t[k] = v; return true; } });
const listeners = [];
const mkTarget = (name) => ({ addEventListener(type, fn, opts) { listeners.push({ name, type, signal: opts?.signal || null }); }, removeEventListener() {} });
globalThis.localStorage = { getItem() { return null; }, setItem() {} };
const body = { children: [], appendChild(el) { this.children.push(el); el.parentNode = this; }, removeChild(el) { this.children = this.children.filter((c) => c !== el); } };
globalThis.document = Object.assign(mkTarget('document'), { body, createElement: () => ({ style: {}, width: 0, height: 0, getContext: () => ctx2d, remove() { body.removeChild(this); } }), getElementById: () => null });
globalThis.window = Object.assign(mkTarget('window'), { devicePixelRatio: 1 });
const canvas = Object.assign(mkTarget('canvas'), { clientWidth: 800, clientHeight: 600, getContext: () => null, getBoundingClientRect: () => ({ left: 0, top: 0 }) });
const { UI } = await import('../js/ui.js');

console.log('С1) UI: глобальные слушатели — на сигнале сессии');
const ui = new UI(canvas, {}, {});
ui.bind();
ui.start = function () { this.running = true; }; // без rAF в Node
ui.start();
const globals = listeners.filter((l) => l.name !== 'canvas');
check('есть глобальные слушатели', globals.length >= 6, String(globals.length));
const noSig = globals.filter((l) => !l.signal).map((l) => `${l.name}:${l.type}`);
check('у всех window/document-слушателей есть signal', noSig.length === 0, noSig.join(' '));
check('бейдж сборки в body', body.children.length === 1);

console.log('С2) UI.dispose: слушатели сняты, цикл и бейдж погашены');
check('dispose — функция', typeof ui.dispose === 'function');
ui.dispose?.();
check('все сигналы aborted', globals.length > 0 && globals.every((l) => l.signal?.aborted === true));
check('running = false', ui.running === false);
check('бейдж убран', body.children.length === 0);
let again = null;
try { ui.dispose?.(); } catch (err) { again = err; }
check('повторный dispose безопасен', again === null);

console.log('С3) bridge.init: прошлая сессия гасится, свои слушатели — на сигнале');
{
  const src = readFileSync(new URL('../csharp/DivOS.Web/wwwroot/js/bridge.js', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const init = src.slice(src.indexOf('export function init('), src.indexOf('export function meta('));
  const iDispose = init.search(/ui\?\.dispose\?\.\(\)|ui\.dispose\(\)/);
  const iNew = init.indexOf('new UI(');
  check('init: dispose прошлого UI до new UI', iDispose >= 0 && iNew > iDispose);
  // Вызов целиком — по балансу скобок (тело обработчика содержит «;»).
  const globalAdds = [];
  for (const m of init.matchAll(/(window|document)\.addEventListener\(/g)) {
    let j = m.index + m[0].length, depth = 1;
    while (depth && j < init.length) { const c = init[j++]; if (c === '(') depth++; else if (c === ')') depth--; }
    globalAdds.push(init.slice(m.index, j));
  }
  const bad = globalAdds.filter((a) => !/signal/.test(a));
  check('init: все window/document-слушатели с signal', globalAdds.length >= 3 && bad.length === 0, bad.map((b) => b.slice(0, 50)).join(' | '));
}

console.log(failed ? `\n✖ ЖИЗНЕННЫЙ ЦИКЛ СЕССИИ ПРОВАЛЕН: ${failed}` : '\nЖИЗНЕННЫЙ ЦИКЛ СЕССИИ ПРОЙДЕН ✔');
process.exit(failed ? 1 : 0);
