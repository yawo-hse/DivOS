// Регрессия: разметка боковой панели и state()-мост не должны ломать рендер героя/заклинаний.
import { readFileSync } from 'fs';

const BRIDGE = 'csharp/DivOS.Web/wwwroot/js/bridge.js';
const CSS = 'csharp/DivOS.Web/wwwroot/css/app.css';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else {
    failed++;
    console.error(`  FAIL ${name}`);
  }
}

const bridge = readFileSync(BRIDGE, 'utf8');
const css = readFileSync(CSS, 'utf8');

console.log('1) gameHost: state() не ссылается на локальный host из init()');
check('объявлен let gameHost', /\nlet gameHost = null;/.test(bridge));
check('init присваивает gameHost = host', /gameHost = host;/.test(bridge));
check('applyStateInner использует gameHost', /function applyStateInner[\s\S]*gameHost\?\.querySelector\('#btnJump'\)/.test(bridge));
check('applyStateInner без голого host.querySelector', !/function applyStateInner[\s\S]*\bhost\.querySelector/.test(bridge));

console.log('1b) зона Core: _externalZone до refresh (не legacy cells)');
check('willUseCoreMoveZone перед refresh', /willUseCoreMoveZone[\s\S]*ui\._externalZone = true[\s\S]*ui\.refresh\(\)/.test(bridge));

console.log('2) разметка боковой панели (порядок и обязательные узлы)');
const shellMatch = bridge.match(/host\.innerHTML = `([\s\S]*?)`;/);
check('шаблон innerHTML найден', !!shellMatch);
const shell = shellMatch?.[1] || '';
const dside = shell.match(/<aside class="dside">([\s\S]*?)<\/aside>/);
check('aside.dside', !!dside);
const side = dside?.[1] || '';
const heroIdx = side.indexOf('id="hero"');
const spellsIdx = side.indexOf('id="spells"');
const jumpIdx = side.indexOf('id="btnJump"');
const logIdx = side.indexOf('id="log"');
check('#hero в dside', heroIdx >= 0);
check('#spells в dside', spellsIdx >= 0);
check('#btnJump в dside', jumpIdx >= 0);
check('#log в dside', logIdx >= 0);
check('порядок hero → spells → jump', heroIdx < spellsIdx && spellsIdx < jumpIdx);
check('порядок jump → log', jumpIdx < logIdx);

console.log('3) CSS: боковая панель не схлопывается');
check('.dside flex-shrink: 0', /\.dside\s*\{[^}]*flex-shrink:\s*0/.test(css));
check('.dside > .dhero flex-shrink', /\.dside > \.dhero[\s\S]*flex-shrink:\s*0/.test(css));

if (failed) {
  console.error(`\nПАЛО ${failed}`);
  process.exit(1);
}
console.log('\nТЕСТ BRIDGE-UI-SHELL ПРОЙДЕН ✔');