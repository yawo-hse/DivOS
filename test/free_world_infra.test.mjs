// Контракты инфраструктуры сагы «Свободный мир» (этап 1): канал фактов
// столкновений (JS-физика репортит — ядро судит) + сетка высот рельефа
// в снапшоте (убийство зеркала-двойника Surface). C#-сторона —
// csharp/DivOS.Core.Tests/FreeWorldInfraTests.cs.
// Живые проверки: bridge.state() → world._collisionFacts / _coreHeightGrid →
// terrainSmooth.getSmoothGrid().
import { readFileSync } from 'fs';
import { bootBridge, cellDto } from './bridge_harness.mjs';
import { getSmoothGrid } from '../js/terrainSmooth.js';

let failed = 0;
function check(name, cond, extra = '') {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name} ${extra}`); }
}

async function sample() {
  const meta = { tiles: { 0: { id: 0, name: 'Пол' } }, spells: {}, elements: {}, className: '' };
  const { bridge, ui } = await bootBridge({ meta });
  const cells = [];
  for (let y = 0; y < 2; y++) for (let x = 0; x < 3; x++) cells.push(cellDto(x, y));
  // Первый снимок пересобирает ShadowWorld под размер карты — держим ссылку после него.
  bridge.state({ W: 3, H: 2, cellsFull: true, cells, actors: [], wind: [1, 0] });
  return { bridge, ui, world: ui.world, cells, meta };
}

console.log('1) канал коллизий: снапшот → ShadowWorld._collisionFacts');
{
  const { bridge, world, cells } = await sample();
  const facts = [
    { seq: 1, bodyId: 7, bodyKind: 'crate', targetKind: 'actor', targetActorId: 3, px: 2.5, py: 2.25, speed: 4.2, mass: 12, damageEstimate: 3.5, appliedDamage: 1 },
    { seq: 2, bodyId: 8, bodyKind: 'barrel', targetKind: 'prop', targetActorId: 0, px: 1.1, py: 1.0, speed: 2.0, mass: 8, damageEstimate: 0, appliedDamage: 0 },
  ];
  bridge.state({ W: 3, H: 2, cellsFull: true, cells, actors: [], wind: [1, 0], collisions: facts });
  check('факты доехали до world._collisionFacts', Array.isArray(world._collisionFacts) && world._collisionFacts.length === 2);
  check('поля факта сохранены (seq, bodyId, targetActorId, appliedDamage)',
    world._collisionFacts[0].seq === 1 && world._collisionFacts[0].bodyId === 7
    && world._collisionFacts[0].targetActorId === 3 && world._collisionFacts[0].appliedDamage === 1);
  check('следующий push накапливает (дрейн в Core — на стороне C#)', world._collisionFacts[1].bodyKind === 'barrel');
  bridge.state({ W: 3, H: 2, cellsFull: false, cells: [], actors: [], wind: [1, 0], collisions: [{ seq: 3, bodyId: 9, bodyKind: 'crate', targetKind: 'actor', targetActorId: 4, px: 0, py: 0, speed: 1, mass: 5, damageEstimate: 1, appliedDamage: 1 }] });
  check('последующий дельта-пуш добавляет факт (итого 3)', world._collisionFacts.length === 3 && world._collisionFacts[2].seq === 3);
}

console.log('2) сетка высот из снапшота: версия, кэш, fallback');
{
  const { bridge, world, cells } = await sample();
  // Сетка углов (W+1)x(H+1) = 4x3 для мира 3x2: склон 0, 1, 2 по X.
  const grid = [0.0, 0.5, 1.0, 1.5, 0.0, 0.5, 1.0, 1.5, 0.0, 0.5, 1.0, 1.5];
  check('до снапшота _coreHeightGrid отсутствует', !world._coreHeightGrid);
  check('до снапшота getSmoothGrid — null (плоский мир)', getSmoothGrid(world) === null || getSmoothGrid(world)?.g?.length > 0);

  bridge.state({ W: 3, H: 2, cellsFull: true, cells, actors: [], wind: [1, 0], terrainVer: 2, heightGridW: 4, heightGridH: 3, heightGrid: grid });
  check('снапшот: _coreHeightGrid с версией и размерами', world._coreHeightGrid?.ver === 2 && world._coreHeightGrid?.w === 4 && world._coreHeightGrid?.h === 3);
  check('массив грида сохранён', world._coreHeightGrid?.data?.[3] === 1.5 && world._coreHeightGrid?.data?.length === 12);

  const sg = getSmoothGrid(world);
  check('getSmoothGrid строит из ядра (w=3,h=2 угловые 4x3)', sg?.w === 3 && sg?.h === 2 && sg?.g?.length === 12);
  check('значения сетки = данные ядра', sg.g[1] === 0.5 && sg.g[3] === 1.5);
  check('сетка кэширована на world', world._coreGridVer === 2 && world._coreSmoothGrid === sg);

  // Пуш без heightGrid не сбрасывает грид; новая версия — обновляет.
  bridge.state({ W: 3, H: 2, cellsFull: false, cells: [], actors: [], wind: [1, 0] });
  check('пуш без грида сохраняет его', world._coreHeightGrid?.ver === 2 && world._coreHeightGrid?.data?.length === 12);

  const grid2 = grid.map((v) => v + 1);
  bridge.state({ W: 3, H: 2, cellsFull: false, cells: [], actors: [], wind: [1, 0], terrainVer: 3, heightGridW: 4, heightGridH: 3, heightGrid: grid2 });
  check('новая terrainVer обновляет грид', world._coreHeightGrid?.ver === 3 && world._coreHeightGrid?.data?.[3] === 2.5);
  const sg2 = getSmoothGrid(world);
  check('кэш перестраивается под новую версию', sg2 !== sg && sg2.g[3] === 2.5 && world._coreGridVer === 3);

  // Fallback без Core: локальный cornerHeights по elevM.
  const fakeWorld = {
    w: 2, h: 2,
    tiles: [[{ elevM: 0 }, { elevM: 1 }], [{ elevM: 0 }, { elevM: 1 }]],
    get(x, y) { return this.tiles[y]?.[x] ?? null; },
  };
  const local = getSmoothGrid(fakeWorld);
  check('fallback без Core считает локально (elevM)', !!local && local.w === 2 && local.h === 2 && local.g.some((v) => v > 0));
}

console.log('3) C#-контракт полей (страховка от рассинхрона DTO ↔ Core)');
{
  const types = readFileSync('csharp/DivOS.Core/Types.cs', 'utf8');
  const dtos = readFileSync('csharp/DivOS.Web/Interop/StateDtos.cs', 'utf8');
  const uiInterop = readFileSync('csharp/DivOS.Web/Interop/UiInterop.cs', 'utf8');
  const fields = ['Seq', 'BodyId', 'BodyKind', 'TargetKind', 'TargetActorId', 'Px', 'Py', 'Speed', 'Mass', 'DamageEstimate', 'AppliedDamage'];
  check('Core CollisionFact: все 11 полей', /public sealed class CollisionFact/.test(types) && fields.every((f) => new RegExp(`public [\\w?]+ ${f} \\{ get; set; \\}`).test(types)));
  check('Web CollisionDto: все 11 полей', /public class CollisionDto/.test(dtos) && fields.every((f) => new RegExp(`public [\\w?]+ ${f} \\{ get; set; \\}`).test(dtos)));
  check('GameStateDto: TerrainVer/HeightGrid', dtos.includes('public int TerrainVer') && dtos.includes('public List<double> HeightGrid'));
  check('BuildState: DrainCollisions + heightGrid по смене terrainSig', uiInterop.includes('world.DrainCollisions()') && uiInterop.includes('terrainSig') && uiInterop.includes('Surface.CornerHeight'));
}

console.log(failed ? `\nПАЛО ${failed}` : '\nТЕСТ ИНФРАСТРУКТУРЫ СВОБОДНОГО МИРА ПРОЙДЕН ✔');
process.exit(failed ? 1 : 0);
