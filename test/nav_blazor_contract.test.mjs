// Регрессия: Blazor — единственный игровой клиент; зона только Core + zoneOutline.
import { readFileSync, existsSync } from 'fs';
import path from 'path';
import * as THREE from '../js/vendor/three.module.js';
import { BoardView } from '../js/view3d.js';
import { zoneDebugClear, zoneDebugEntries } from '../js/zoneDebug.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

const bridge = readFileSync('csharp/DivOS.Web/wwwroot/js/bridge.js', 'utf8');
const ui = readFileSync('js/ui.js', 'utf8');

console.log('1) main.js не входит в клиент');
try {
  readFileSync('js/main.js');
  check('main.js удалён', false);
} catch {
  check('main.js удалён', true);
}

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

console.log('3) ui не строит зону через world.moveZone');
check('highlightMove без world.moveZone', !/highlightMove[\s\S]*world\.moveZone/.test(ui));

console.log('4) нет теневого moveZone (PR5)');
const shadowCls = bridge.slice(bridge.indexOf('class ShadowWorld'), bridge.indexOf('// ---- Callbacks для ui.js'));
check('ShadowWorld найден', shadowCls.length > 100);
check('у ShadowWorld нет moveZone()', !/^\s*moveZone\s*\(/m.test(shadowCls));
check('у ShadowWorld нет jumpTargets()/lineTiles()', !/^\s*(jumpTargets|lineTiles)\s*\(/m.test(shadowCls));
check('нет reachableMeters в ShadowWorld', !/reachableMeters\s*\(/.test(bridge));
check('bridge не зовёт .moveZone(', !/\.moveZone\s*\(/.test(bridge));
const hm = ui.slice(ui.indexOf('  highlightMove(actor) {'), ui.indexOf('  // Якорная клетка актёра'))
  .replace(/\/\/.*$/gm, ''); // только код, без комментариев
check('highlightMove найден', hm.length > 50);
check('highlightMove ничего не считает (нет jumpTargets/canEnter/JUMP_REACH/world.)',
  !/jumpTargets|canEnter|JUMP_REACH|this\.world\./.test(hm));

console.log('5) bridge: externalZone до refresh');
check('jump-зона берёт площадки из DTO ядра', /jumpZoneFromState[\s\S]*?landingPadsFromHoleDtos\(s\.moveZoneLandingPads\)/.test(bridge));
check('jump-зона не сканирует shadowWorld.get(...).tile', !/landingPadsFromJumpCells/.test(bridge));
check('shadowWorld.meta несёт spells', /spells:\s*mirror\.spells/.test(bridge));
check('willUseCoreMoveZone', /willUseCoreMoveZone/.test(bridge));
check('willUseCoreMoveZone покрывает zoneOnObject',
  /willUseCoreMoveZone\s*=[^;]*zoneOnObject/.test(bridge));

console.log('6) живой граф bridge не грузит удалённое legacy JS-ядро');
{
  const FROZEN = ['js/world.js', 'js/combat.js', 'js/actors.js', 'js/physics.js', 'js/dm.js', 'js/editorUI.js', 'js/mapEditor.js', 'js/neuralNet.js'];
  for (const fz of FROZEN) check(`${fz} удалён из репо`, !existsSync(fz));
  const seen = new Set();
  const queue = [];
  const add = (from, spec) => {
    if (!spec.startsWith('.')) return;
    const f = path.normalize(path.join(path.dirname(from), spec.replace(/\?.*$/, '')));
    if (!seen.has(f)) { seen.add(f); queue.push(f); }
  };
  // bridge тянет ../js/… с корня сайта — резолвим как будто он лежит в site/x/
  const imp = /(?:import|export)\s[^'";]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const m of bridge.matchAll(imp)) add('x/bridge.js', m[1] || m[2]);
  while (queue.length) {
    const f = queue.shift();
    if (!existsSync(f)) continue;
    for (const m of readFileSync(f, 'utf8').matchAll(imp)) add(f, m[1] || m[2]);
  }
  check(`граф собран (${seen.size} модулей)`, seen.has('js/ui.js') && seen.has('js/view3d.js') && seen.has('js/boardGeom.js'));
  for (const fz of FROZEN) check(`нет ${fz} в живом графе`, !seen.has(fz));

  // Тень без правил (масштабирование, остаток): canEnter/actorAt/actorsAt
  // удалены из ShadowWorld как мёртвые. Живой код их не зовёт.
  check('у ShadowWorld нет canEnter/actorAt/actorsAt', !/^\s*(canEnter|actorAt|actorsAt)\s*\(/m.test(shadowCls));
  const noComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const f of [...seen, 'x/bridge.js']) {
    const file = f === 'x/bridge.js' ? null : f;
    if (file && (!existsSync(file) || file.includes('vendor'))) continue;
    const src = noComments(file ? readFileSync(file, 'utf8') : bridge);
    if (file === 'js/jumpReach.js') continue;
    check(`${f}: не зовёт .canEnter/.actorAt/.actorsAt`, !/\.(canEnter|actorAt|actorsAt)\s*\(/.test(src));
    check(`${f}: не импортирует jumpSegmentClear`, !/jumpSegmentClear/.test(src));
  }
}

console.log('7) boardGeom.js — единый источник геометрии (standalone)');
{
  const geom = await import('../js/boardGeom.js');
  check('boardGeom экспортирует геометрию', geom.boardCellAt !== undefined && geom.platformSurfaceM !== undefined && Object.keys(geom).length >= 10);
  check('boardGeom.groundLevel/groundOccupant/walkRibbonHeight',
    typeof geom.groundLevel === 'function' && typeof geom.groundOccupant === 'function' && typeof geom.walkRibbonHeight === 'function');
  check('boardGeom: OVERLAY_LIFT / OVERLAY_ORDER / OVERLAY_POLYGON_OFFSET экспортированы',
    geom.OVERLAY_LIFT?.fill === 0.03 && geom.OVERLAY_ORDER?.fill === 5 && geom.OVERLAY_POLYGON_OFFSET?.factor === -2);
}

if (failed) {
  console.error(`\nПАЛО ${failed}`);
  process.exit(1);
}
console.log('\nТЕСТ NAV-BLAZOR-CONTRACT ПРОЙДЕН ✔');