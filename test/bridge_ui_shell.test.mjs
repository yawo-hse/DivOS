// Регрессия: разметка боковой панели и state()-мост не должны ломать рендер героя/заклинаний.
// Поведение: живой bridge.init() строит DOM, state() переключает кнопки и .dgame.peaceful.
import { bootBridge, heroDto } from './bridge_harness.mjs';

let failed = 0;
const check = (name, cond) => { if (cond) console.log(`  OK   ${name}`); else { failed++; console.error(`  FAIL ${name}`); } };

const { host, doc, bridge } = await bootBridge({
  meta: { tiles: { 0: { id: 0, name: 'Пол' } }, spells: { fireball: { name: 'Огненный шар', range: 6, element: 'fire', ap: 2, mp: 3, desc: '' } }, elements: {}, className: 'Воин' },
});

console.log('1) gameHost: разметка боковой панели (порядок и обязательные узлы)');
{
  const game = host.querySelector('.dgame');
  const aside = game?.querySelector('aside.dside');
  check('.dgame и aside.dside созданы init()', !!game && !!aside);
  const hero = aside?.querySelector('#hero');
  const spells = aside?.querySelector('#spells');
  const jump = aside?.querySelector('#btnJump');
  const log = aside?.querySelector('#log');
  check('#hero в dside', !!hero);
  check('#spells в dside', !!spells);
  check('#btnJump в dside', !!jump);
  check('#log в dside', !!log);
  const kids = aside?.children || [];
  const iHero = kids.indexOf(hero), iSpells = kids.indexOf(spells), iJump = kids.findIndex((c) => c.querySelector?.('#btnJump'));
  const iLog = kids.findIndex((c) => c.children.includes(log));
  check('порядок hero → spells → jump', iHero >= 0 && iSpells > iHero && iJump > iSpells);
  check('порядок jump → log', iJump >= 0 && iLog > iJump);
}

console.log('2) state(): кнопки режимов и .dgame.peaceful обновляются на живом DOM');
{
  const game = host.querySelector('.dgame');
  const jump = host.querySelector('#btnJump');
  const push = host.querySelector('#btnPush');
  const crouch = host.querySelector('#btnCrouch');
  bridge.state({
    W: 20, H: 14, cellsFull: true, cells: [], actors: [heroDto({ jumpMode: false, crouched: true })],
    heroId: 1, jumpMode: true, pushMode: false, peaceful: true, wind: [1, 0],
  });
  check('jumpMode → #btnJump.active', jump.classList.contains('active'));
  check('pushMode=false → #btnPush без active', !push.classList.contains('active'));
  check('crouched → #btnCrouch «Встать»+active и «присед» в панели', crouch.classList.contains('active') && crouch.textContent === 'Встать' && host.querySelector('#hero')?.innerHTML.includes('присед'));
  check('peaceful → .dgame.peaceful', game.classList.contains('peaceful'));
  check('hero-панель отрисована', (host.querySelector('#hero')?.innerHTML || '').includes('Герой'));
  bridge.state({
    W: 20, H: 14, cellsFull: true, cells: [], actors: [heroDto()],
    heroId: 1, jumpMode: false, pushMode: true, peaceful: false, wind: [1, 0],
  });
  check('pushMode → #btnPush.active, jump снят', push.classList.contains('active') && !jump.classList.contains('active'));
  check('peaceful снят → .dgame без peaceful', !game.classList.contains('peaceful'));
  check('hero без приседа → «Присесть»', crouch.textContent === 'Присесть' && !crouch.classList.contains('active'));
}

console.log('3) кнопки действий зовут методы ядра');
{
  const calls = [];
  bridge.init('gameRoot', { invokeMethodAsync: (name, ...args) => { calls.push([name, ...args]); return Promise.resolve(); }, invokeMethod: () => null });
  doc.getElementById('btnJump').dispatch('click');
  doc.getElementById('btnRest').dispatch('click');
  check('клик #btnJump → ToggleJump', calls.some((c) => c[0] === 'ToggleJump'));
  check('клик #btnRest → Rest', calls.some((c) => c[0] === 'Rest'));
}

if (failed) {
  console.error(`\nПАЛО ${failed}`);
  process.exit(1);
}
console.log('\nТЕСТ BRIDGE-UI-SHELL ПРОЙДЕН ✔');
