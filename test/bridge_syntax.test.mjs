// bridge.js подхватывается Blazor при старте — синтаксис ломает всю игру.
import { execFileSync } from 'child_process';
import { existsSync } from 'fs';

const bridge = 'csharp/DivOS.Web/wwwroot/js/bridge.js';
if (!existsSync(bridge)) {
  console.error('FAIL: нет', bridge);
  process.exit(1);
}
try {
  execFileSync('node', ['--check', bridge], { stdio: 'pipe' });
  console.log('  OK   bridge.js парсится (node --check)');
} catch (e) {
  console.error('  FAIL bridge.js:', e.stderr?.toString() || e.message);
  process.exit(1);
}
console.log('\nТЕСТ BRIDGE-SYNTAX ПРОЙДЕН ✔');