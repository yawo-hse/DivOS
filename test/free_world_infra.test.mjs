// Контракты инфраструктуры сагы «Свободный мир» (этап 1): канал фактов
// столкновений (JS-физика репортит — ядро судит) + сетка высот рельефа
// в снапшоте (убийство зеркала-двойника Surface). C#-сторона —
// csharp/DivOS.Core.Tests/FreeWorldInfraTests.cs. Поля менять СИНХРОННО.
import { readFileSync } from 'fs';

let failed = 0;
function check(name, cond, extra = '') {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name} ${extra}`); }
}

const types = readFileSync('csharp/DivOS.Core/Types.cs', 'utf8');
const dtos = readFileSync('csharp/DivOS.Web/Interop/StateDtos.cs', 'utf8');
const uiInterop = readFileSync('csharp/DivOS.Web/Interop/UiInterop.cs', 'utf8');
const worldCs = readFileSync('csharp/DivOS.Core/World.cs', 'utf8');
const bridge = readFileSync('csharp/DivOS.Web/wwwroot/js/bridge.js', 'utf8');
const terrainSmooth = readFileSync('js/terrainSmooth.js', 'utf8');

console.log('1) CollisionFact: форма факта на обеих сторонах');
const factFields = ['Seq', 'BodyId', 'BodyKind', 'TargetKind', 'TargetActorId', 'Px', 'Py', 'Speed', 'Mass', 'DamageEstimate', 'AppliedDamage'];
const dtoFields = ['Seq', 'BodyId', 'BodyKind', 'TargetKind', 'TargetActorId', 'Px', 'Py', 'Speed', 'Mass', 'DamageEstimate', 'AppliedDamage'];
check('Core CollisionFact объявлен', types.includes('public sealed class CollisionFact'));
check('CollisionFact: все 11 полей', factFields.every((f) => new RegExp(`public [\\w?]+ ${f} \\{ get; set; \\}`).test(types)), factFields.join(','));
check('Web CollisionDto объявлен', dtos.includes('public class CollisionDto'));
check('CollisionDto: все 11 полей (camelCase мост)', dtoFields.every((f) => new RegExp(`public [\\w?]+ ${f} \\{ get; set; \\}`).test(dtos)));
check('World: RaiseCollision + DrainCollisions (одноразовый дрейн)',
  worldCs.includes('public CollisionFact RaiseCollision') && worldCs.includes('public List<CollisionFact> DrainCollisions'));
check('BuildState дренирует коллизии в снапшот', uiInterop.includes('world.DrainCollisions()'));

console.log('2) CollisionFact: семантика (физика репортит — ядро судит)');
check('факт несёт честную оценку урона (ядро не обязана принимать)',
  /DamageEstimate[\s\S]{0,120}честн/i.test(types));
check('факт несёт применённый урон (v1 кап = 1, баланс позже)',
  /AppliedDamage[\s\S]{0,120}v1/i.test(types));
check('дебаунс пары (тело, цель) — сторона JS (детекция)',
  bridge.includes('collisionFacts'));

console.log('3) Сетка высот: снапшот → JS, зеркало-двойник убит');
check('GameStateDto: terrainVer/heightGrid (W+1)x(H+1) углы',
  dtos.includes('public int TerrainVer') && dtos.includes('public List<double> HeightGrid'));
check('BuildState: грид едет ТОЛЬКО при смене рельефа (сигнатура elevM)',
  uiInterop.includes('terrainSig') && uiInterop.includes('Surface.CornerHeight'));
check('bridge: принимает heightGrid и держит между пушами',
  bridge.includes('s.heightGrid') && bridge.includes('coreHeightGrid'));
check('terrainSmooth: приоритет ядра, fallback локальный',
  terrainSmooth.includes('_coreHeightGrid') && terrainSmooth.includes('cornerHeights(w, h, elevAt)'));

console.log(failed ? `\nПАЛО ${failed}` : '\nТЕСТ ИНФРАСТРУКТУРЫ СВОБОДНОГО МИРА ПРОЙДЕН ✔');
process.exit(failed ? 1 : 0);
