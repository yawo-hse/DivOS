// Регрессия: Blazor — единственный игровой клиент; зона только Core + zoneOutline.
import { readFileSync } from 'fs';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

const bridge = readFileSync('csharp/DivOS.Web/wwwroot/js/bridge.js', 'utf8');
const view3d = readFileSync('js/view3d.js', 'utf8');
const ui = readFileSync('js/ui.js', 'utf8');

console.log('1) main.js не входит в клиент');
try {
  readFileSync('js/main.js');
  check('main.js удалён', false);
} catch {
  check('main.js удалён', true);
}

console.log('2) view3d без legacy-контура cells/+0.5');
check('нет _buildSmoothZoneOutline', !view3d.includes('_buildSmoothZoneOutline'));
check('нет legacy-smooth в логах', !view3d.includes('legacy-smooth+0.5'));

console.log('3) ui не строит зону через world.moveZone');
check('highlightMove без world.moveZone', !/highlightMove[\s\S]*world\.moveZone/.test(ui));

console.log('4) ShadowWorld.moveZone — deprecated stub');
check('moveZone помечен deprecated', /@deprecated[\s\S]*moveZone/.test(bridge));
check('нет reachableMeters в ShadowWorld', !/reachableMeters\s*\(/.test(bridge));

console.log('5) bridge: externalZone до refresh');
check('willUseCoreMoveZone', /willUseCoreMoveZone/.test(bridge));

if (failed) {
  console.error(`\nПАЛО ${failed}`);
  process.exit(1);
}
console.log('\nТЕСТ NAV-BLAZOR-CONTRACT ПРОЙДЕН ✔');