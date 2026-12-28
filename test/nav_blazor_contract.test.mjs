// Регрессия: Blazor — единственный игровой клиент; зона только Core + zoneOutline.
import { readFileSync, existsSync } from 'fs';
import path from 'path';
import * as THREE from '../js/vendor/three.module.js';
import { BoardView } from '../js/view3d.js';
import { zoneDebugClear, zoneDebugEntries } from '../js/zoneDebug.js';
import { bootBridge, cellDto, heroDto } from './bridge_harness.mjs';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

const bridge = readFileSync('csharp/DivOS.Web/wwwroot/js/bridge.js', 'utf8');
const ui = readFileSync('js/ui.js', 'utf8');

console.log('1) main.js не входит в клиент');
try { readFileSync('js/main.js'); check('main.js удалён', false); } catch { check('main.js удалён', true); }

console.log('2) view3d без legacy-контура cells/+0.5 (поведение)');
check('нет _buildSmoothZoneOutline', !Object.getOwnPropertyNames(BoardView.prototype).includes('_buildSmoothZoneOutline'));
{
  const logs = [];
  const orig = { info: console.info, warn: console.warn, log: console.log };
  console.info = (...a) => logs.push(a.join(' ')); console.warn = (...a) => logs.push(a.join(' ')); console.log = (...a) => logs.push(a.join(' '));
  const v = Object.assign(Object.create(BoardView.prototype), {
    _moveHl: new THREE.Group(), _moveJumpHl: new THREE.Group(), _moveHlKey: '', _moveHlSet: new Set(),
    _moveJumpKeys: [], _moveClimbKeys: [], world: { w: 20, h: 14, get: () => ({ elevM: 0, tile: { id: 0, solid: false } }) },
  });
  v._rebuildPlatformHighlights = () => {};
  let entry = null;
  try {
    zoneDebugClear();
    v._syncMoveHighlight({ type: 'poly', ruleCore: true, disks: [{ x: 10, y: 7, r: 2 }], holes: [] }, [], [], []);
    entry = zoneDebugEntries().at(-1);
  } finally { console.info = orig.info; console.warn = orig.warn; console.log = orig.log; }
  check('контур зоны строится через buildZoneOutline (без legacy-пути)', entry?.tag === 'zone:render' && entry.data.loopsFrom === 'buildZoneOutline' && entry.data.renderPath === 'loops');
  check('нет legacy-smooth в логах рендера зоны', logs.every((l) => !l.includes('legacy-smooth')));
}

console.log('3) ui не строит зону через world.moveZone (живой UI)');
{
  const { UI } = await import('../js/ui.js');
  const canvas = { clientWidth: 400, clientHeight: 300, style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }), getContext: () => null };
  const actor = { id: 1, x: 5, y: 5, cellX: 5, cellY: 5, spells: [], mp: 5, ap: 3, level: 1, xp: 0, str: 1, dex: 1, int: 1, armor: 0, hp: 10, maxHp: 10, maxMp: 5, name: 'Г', template: 'warrior' };
  let called = 0;
  const u = new UI(canvas, {}, { getPlayer: () => actor, getSpell: () => ({}), getSelectedSpell: () => null, getMirror: () => ({}), getLog: () => [], getClassName: () => '' });
  u.world = { w: 10, h: 10, get: () => ({ elevM: 0, tile: { id: 0, solid: false } }), allActors: () => [actor], moveZone() { called++; return { type: 'cells' }; } };
  u.refresh();
  check('highlightMove не зовёт world.moveZone и не строит зону', called === 0 && u.moveZone === null && u.moveTiles.length === 0);
  u._externalZone = true;
  u.moveZone = { type: 'circle', cx: 5, cy: 5, r: 3 };
  u.highlightMove(actor);
  check('внешняя зона (Core) не затирается', u.moveZone?.type === 'circle');
}

console.log('4) живой ShadowWorld без теневого moveZone и правил');
{
  const { ui: u0 } = await bootBridge();
  const world = u0.world;
  check('ShadowWorld найден', !!world && typeof world.get === 'function' && typeof world.canWalk === 'function');
  for (const m of ['moveZone', 'jumpTargets', 'lineTiles', 'canEnter', 'actorAt', 'actorsAt', 'reachableMeters'])
    check(`у ShadowWorld нет ${m}()`, typeof world?.[m] !== 'function');
  check('bridge не зовёт .moveZone(', !/\.moveZone\s*\(/.test(bridge));
}

console.log('5) живой bridge: зона хода и площадки прыжка из DTO ядра');
{
  const meta = { tiles: { 0: { id: 0, name: 'Пол' } }, spells: { fireball: { name: 'Огненный шар', range: 6, element: 'fire', ap: 2, mp: 3, desc: '' } }, elements: {}, className: '' };
  const { bridge: b, ui: u } = await bootBridge({ meta });
  let extAtRefresh = null;
  const origRefresh = u.refresh.bind(u);
  const origHl = u.highlightMove.bind(u);
  u.highlightMove = function (a) { if (this._externalZone !== true && extAtRefresh !== 'called') extAtRefresh = this._externalZone; return origHl(a); };
  u.refresh = function () { if (extAtRefresh === null) extAtRefresh = this._externalZone; return origRefresh(); };
  // Круглая зона хода: _externalZone выставлен ДО ui.refresh(); зона из снимка.
  b.state({
    W: 20, H: 14, cellsFull: true, cells: [cellDto(0, 0)], actors: [heroDto({ x: 5, y: 5 })],
    heroId: 1, canMove: true, moveZoneType: 'circle', moveZoneCx: 5, moveZoneCy: 5, moveZoneR: 3, moveZoneBudget: 3,
    moveTiles: [{ x: 5, y: 5 }], wind: [1, 0],
  });
  check('willUseCoreMoveZone: _externalZone=true до refresh()', extAtRefresh === true && u._externalZone === true);
  check('ui.moveZone из ядра (центр/cx/cy/budget, ruleCore)', u.moveZone?.cx === 5 && u.moveZone?.cy === 5 && u.moveZone?.budget === 3 && u.moveZone?.ruleCore === true);
  check('ui.moveHoverKeys из moveTiles', JSON.stringify(u.moveHoverKeys) === JSON.stringify(['5,5']));

  // jumpMode: зона-кольцо + площадки посадки из DTO ядра (landingPadsFromHoleDtos).
  extAtRefresh = null;
  b.state({
    W: 20, H: 14, cellsFull: false, cells: [], actors: [heroDto({ x: 5, y: 5 })],
    heroId: 1, canMove: true, jumpMode: true, selectedSpell: null,
    moveJumpCells: [{ x: 6, y: 5 }],
    moveZoneLandingPads: [{ x: 6, y: 5, kind: 'roundRect', halfW: 0.43, halfH: 0.43, cornerR: 0.05 }],
    wind: [1, 0],
  });
  check('jumpMode: _externalZone до refresh()', extAtRefresh === true);
  check('jump-зона: кольцо с jumpKeys и landingPads из DTO', u.moveZone?.type === 'circle' && u.moveZone.jumpRing === true
    && u.moveZone.jumpKeys.includes('6,5') && u.moveZone.landingPads?.[0]?.kind === 'roundRect'
    && u.moveZone.landingPads[0].halfW === 0.43 && u.moveZone.r > 1.5);

  // zoneOnObject → platform-зона из ядра.
  b.state({
    W: 20, H: 14, cellsFull: false, cells: [], actors: [heroDto({ x: 5, y: 5, z: 0.8 })],
    heroId: 1, canMove: true, zoneOnObject: true, moveTiles: [{ x: 5, y: 5 }],
    moveJumpCells: [{ x: 6, y: 5 }], moveClimbCells: [{ x: 4, y: 5 }],
    wind: [1, 0],
  });
  check('zoneOnObject: _externalZone и platform-зона', u._externalZone === true && u.moveZone?.type === 'platform'
    && u.moveZone.jumpKeys.includes('6,5') && u.moveZone.climbKeys.includes('4,5'));

  // При выбранном заклинании зона хода не строится, _externalZone=false.
  b.state({
    W: 20, H: 14, cellsFull: false, cells: [], actors: [heroDto({ x: 5, y: 5 })],
    heroId: 1, canMove: true, selectedSpell: 'fireball', moveZoneType: 'circle', moveZoneCx: 5, moveZoneCy: 5, moveZoneR: 3,
    wind: [1, 0],
  });
  check('выбранное заклинание → зона хода снята', u._externalZone === false && u.moveZone === null);
}

console.log('6) живой граф bridge не грузит удалённое legacy JS-ядро');
{
  const FROZEN = ['js/world.js', 'js/combat.js', 'js/actors.js', 'js/physics.js', 'js/dm.js', 'js/editorUI.js', 'js/mapEditor.js', 'js/neuralNet.js'];
  for (const fz of FROZEN) check(`${fz} удалён из репо`, !existsSync(fz));
  const seen = new Set(); const queue = [];
  const add = (from, spec) => {
    if (!spec.startsWith('.')) return;
    const f = path.normalize(path.join(path.dirname(from), spec.replace(/\?.*$/, '')));
    if (!seen.has(f)) { seen.add(f); queue.push(f); }
  };
  const imp = /(?:import|export)\s[^'";]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const m of bridge.matchAll(imp)) add('x/bridge.js', m[1] || m[2]);
  while (queue.length) {
    const f = queue.shift();
    if (!existsSync(f)) continue;
    for (const m of readFileSync(f, 'utf8').matchAll(imp)) add(f, m[1] || m[2]);
  }
  check(`граф собран (${seen.size} модулей)`, seen.has('js/ui.js') && seen.has('js/view3d.js') && seen.has('js/boardGeom.js'));
  for (const fz of FROZEN) check(`нет ${fz} в живом графе`, !seen.has(fz));
  const noComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const bad = [];
  for (const f of [...seen, 'x/bridge.js']) {
    if (f.includes('vendor') || f === 'js/jumpReach.js') continue;
    const src = noComments(f === 'x/bridge.js' ? bridge : (existsSync(f) ? readFileSync(f, 'utf8') : ''));
    if (/\.(canEnter|actorAt|actorsAt)\s*\(/.test(src)) bad.push(`${f}:ф-ции`);
    if (/jumpSegmentClear/.test(src)) bad.push(`${f}:jumpSegmentClear`);
  }
  if (bad.length) console.error('  bad:', bad.join(' '));
  check('живые модули не зовут .canEnter/.actorAt/.actorsAt и не импортируют jumpSegmentClear', bad.length === 0);
  void ui;
}

console.log('7) boardGeom.js — единый источник геометрии (standalone)');
{
  const geom = await import('../js/boardGeom.js');
  check('boardGeom экспортирует геометрию', geom.boardCellAt !== undefined && geom.platformSurfaceM !== undefined && Object.keys(geom).length >= 10);
  check('boardGeom.groundLevel/groundOccupant/walkRibbonHeight', typeof geom.groundLevel === 'function' && typeof geom.groundOccupant === 'function' && typeof geom.walkRibbonHeight === 'function');
  check('boardGeom: OVERLAY_LIFT / OVERLAY_ORDER / OVERLAY_POLYGON_OFFSET экспортированы', geom.OVERLAY_LIFT?.fill === 0.03 && geom.OVERLAY_ORDER?.fill === 5 && geom.OVERLAY_POLYGON_OFFSET?.factor === -2);
}

if (failed) { console.error(`\nПАЛО ${failed}`); process.exit(1); }
console.log('\nТЕСТ NAV-BLAZOR-CONTRACT ПРОЙДЕН ✔');
