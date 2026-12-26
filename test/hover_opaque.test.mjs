// =============================================================
// HOVER-005: стена между камерой и целью указателя.
// Луч указателя ПРОСТРЕЛИВАЛ непрозрачное: фасад «Невысокой стены»
// (LOW_WALL: Solid + Destructible) отвергался (wallFace требовал
// !destructible) и в _terrainSlabHit считался прозрачной «юбкой»; её меш
// (kind 'prop') и бока ящиков/бочек отбрасывал acceptsPropHoverFace →
// подпись/ховер вставали на врага или пол ЗА стеной.
// Контракт: любая грань СПЛОШНОГО тайла останавливает луч (правило =
// визуал); прозрачны только юбки рельефа несплошных клеток.
// =============================================================
import { readFileSync } from 'node:fs';
import {
  acceptsSlabHoverFace, slabPickMeta, acceptsPropHoverFace, propHitMeta, slabStopsPointer,
} from '../js/hoverPick.js';
import { view3dSource } from './view3d_source.mjs';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const stone = { solid: true, destructible: false, jumpable: false, topM: 2.8 };
const lowWall = { solid: true, destructible: true, jumpable: false, topM: 1.0, model: 'lowWall' };
const crate = { solid: true, destructible: true, jumpable: true, movable: true, topM: 0.8 };
const floor = { solid: false, destructible: false, jumpable: false, topM: 0.05 };

console.log('H1) фасад разрушаемой стены — стена, а не прострел');
check('LOW_WALL фасад принимается', acceptsSlabHoverFace(0.02, 0.99, lowWall));
{
  const m = slabPickMeta(lowWall, 0.02, 0.99);
  check('LOW_WALL фасад: kind wall, pickDirect', m.kind === 'wall' && m.pickDirect === true, JSON.stringify(m));
}
check('камень — как раньше', acceptsSlabHoverFace(0.02, 0.99, stone) && slabPickMeta(stone, 0.02, 0.99).kind === 'wall');
check('юбка несплошной клетки — по-прежнему отвергается', !acceptsSlabHoverFace(0.02, 0.99, floor));

console.log('H2) слаб останавливает указатель: сплошной тайл (любой), юбка — нет');
check('камень', slabStopsPointer(stone) === true);
check('невысокая стена (destructible)', slabStopsPointer(lowWall) === true);
check('пол/юбка холма', slabStopsPointer(floor) === false);
check('null', slabStopsPointer(null) === false);

console.log('H3) меш пропа: боковая грань останавливает луч');
check('бок ящика принят (не прострел)', acceptsPropHoverFace(0, 1) === true);
check('верх ящика принят', acceptsPropHoverFace(1, 0) === true);
{
  const w = propHitMeta(lowWall, 0.0, 1.0);
  check('меш невысокой стены, фасад → kind wall (подножие), pickDirect', w.kind === 'wall' && w.pickDirect === true, JSON.stringify(w));
  const top = propHitMeta(lowWall, 1.0, 0.0);
  check('меш невысокой стены, верх → prop', top.kind === 'prop' && top.pickDirect === true);
  const c = propHitMeta(crate, 0.0, 1.0);
  check('бок ящика → prop', c.kind === 'prop' && c.pickDirect === true);
}

console.log('H4) контракт view3d');
{
  const src = view3dSource();
  const i = src.indexOf('  _terrainSlabHit() {');
  const body = src.slice(i, src.indexOf('\n  }\n', i));
  check('_terrainSlabHit решает через slabStopsPointer', /slabStopsPointer\(/.test(body));
  check('_terrainSlabHit без «!tile.destructible»', !/!tile\.destructible/.test(body));
  const j = src.indexOf('  pickHover(sx, sy) {');
  const ph = src.slice(j, src.indexOf('\n  }\n', j));
  check('pickHover: проп через propHitMeta', /propHitMeta\(/.test(ph));
}

console.log(failed ? `\n✖ HOVER-005 ПРОВАЛЕН: ${failed}` : '\nHOVER-005 ПРОЙДЕН ✔');
process.exit(failed ? 1 : 0);
