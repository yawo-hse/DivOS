// =============================================================
// Полоски HP пропов + хоткей H (решение юзера 2026-11-29):
// 1) карточки несут maxHp (TileMetaDto.Hp → config.js hp) — данные для
//    ratio = hp / maxHp; 2) view3d: sync-цикл в _rebuildObjects, unlit-материал
//    (без тени), видимость по флагу _hpBars; 3) мост: Shift+клик доходит до
//    ядра (OnClick shift); 4) хоткей H в ui.js.
// view3d импортирует THREE (в node недоступен) — контрактная проверка исходника.
// =============================================================
import { readFileSync } from 'fs';
import { TILES } from '../js/config.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

console.log('Т1) карточки несут maxHp для полосок');
check('crate hp 30', TILES.CRATE?.hp === 30);
check('barrel hp 20', TILES.BARREL?.hp === 20);
check('bush hp 12', TILES.BUSH?.hp === 12);
check('lowWall hp 50', TILES.LOW_WALL?.hp === 50);
check('lowWallTall hp 60', TILES.LOW_WALL_TALL?.hp === 60);
check('культя: crate cutHp 15', TILES.CRATE?.cutHp === 15);
check('культя: lowWall cutHp 25', TILES.LOW_WALL?.cutHp === 25);

console.log('Т2) view3d: полоски пропов');
{
  const src = readFileSync('js/view3d.js', 'utf8');
  check('_syncPropHpBars существует', src.includes('_syncPropHpBars()'));
  check('вызов из _rebuildObjects', /this\._syncPropHpBars\(\);/.test(src));
  check('unlit-материал полоски (Basic — без тени)', src.includes("new THREE.MeshBasicMaterial({ color: 0x5fd35f })"));
  check('явный castShadow=false у полоски пропа', /bar\.castShadow = false/.test(src));
  check('правило показа: hp < maxHp', /cell\.hp >= maxHp\) continue/.test(src));
  check('культя: maxHp = cutHp', /cell\.cut \? \(meta\.cutHp \?\? meta\.hp \?\? 1\)/.test(src));
  check('полоска следует за мешем в _syncPropMeshes', /for \(const bar of this\._propBars\?\.values\(\) \|\| \[\]\) \{/.test(src));
  check('видимость по флагу хоткея', /bar\.visible = this\._hpBars !== false/.test(src));
}

console.log('Т3) полоски актёров без тени (unlit)');
{
  const src = readFileSync('js/view3d.js', 'utf8');
  const lambertBars = (src.match(/MeshLambertMaterial\(\{ color: 0x5fd35f \}\)/g) || []).length;
  check('полоска актёра больше не Lambert (0 вхождений)', lambertBars === 0);
  check('hp.visible по флагу при создании', (src.match(/hp\.visible = this\._hpBars !== false/g) || []).length === 2);
  check('setHpBars/toggleHpBars существуют', src.includes('setHpBars(on)') && src.includes('toggleHpBars()'));
  check('persist divosHpBars', src.includes("'divosHpBars'"));
}

console.log('Т4) мост: Shift+клик → ядро; хоткей H');
{
  const bridge = readFileSync('csharp/DivOS.Web/wwwroot/js/bridge.js', 'utf8');
  check('onClick принимает shift', /onClick: \(x, y, fx, fy, shift\) =>/.test(bridge));
  check('shift уходит в OnClick', /!!shift\)/.test(bridge));
  const ui = readFileSync('js/ui.js', 'utf8');
  check('ui.js передаёт e.shiftKey', /this\.cb\.onClick\(g\.x, g\.y, g\.fx, g\.fy, e\.shiftKey\)/.test(ui));
  check('хоткей KeyH', /e\.code === 'KeyH'/.test(ui));
  check('ui.toggleHpBars → view', /this\.view\?\.toggleHpBars\?\.\(\)/.test(ui));
}

console.log('Т5) C#: IUi.FloatDamageAt прошит везде');
{
  const iui = readFileSync('csharp/DivOS.Core/IUi.cs', 'utf8');
  check('интерфейс', iui.includes('void FloatDamageAt(int x, int y, int dmg, string el);'));
  const interop = readFileSync('csharp/DivOS.Web/Interop/UiInterop.cs', 'utf8');
  check('UiInterop.Fire("float")', interop.includes('public void FloatDamageAt(int x, int y, int dmg, string el)'));
  const combat = readFileSync('csharp/DivOS.Core/Combat.cs', 'utf8');
  check('DoAttackProp существует', combat.includes('public void DoAttackProp(Actor actor, Cell tile)'));
  check('shift-ветка в ClickMoveOrAttack', /if \(Dist\(actor, x, y\) <= actor\.Reach\) DoAttackProp\(actor, prop\);/.test(combat));
  check('HandleClick несёт shift', combat.includes('bool shift = false)'));
  const game = readFileSync('csharp/DivOS.Web/Game.razor', 'utf8');
  check('JSInvokable OnClick shift', game.includes('bool shift = false)'));
  const dto = readFileSync('csharp/DivOS.Web/Interop/StateDtos.cs', 'utf8');
  check('TileMetaDto.Hp', dto.includes('public int Hp { get; set; }'));
  // Фаза B (PR-A): маппинг обобщён — Hp в белом списке MetaBuilder.TileFields.
  const metaBuilder = readFileSync('csharp/DivOS.Web/Interop/MetaBuilder.cs', 'utf8');
  check('MetaBuilder.TileFields содержит Hp', /"CutTopM", "CutHp",\s*\n\s*\}/.test(metaBuilder) && metaBuilder.includes('"CutHp",'));
  check('Game.razor делегирует в MetaBuilder', game.includes('return MetaBuilder.Build(heroClass);'));
}

if (failed === 0) {
  console.log('\nПОЛОСКИ HP / УДАР ПО ПРОПАМ ПРОЙДЕНЫ ✔');
  process.exit(0);
} else {
  console.error(`\nОШИБКА: ${failed} проверок не прошли`);
  process.exit(1);
}
