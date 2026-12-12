// Локальный Blazor: после сборки bridge.js и копии ../../js должны лежать в bin/wwwroot/js.
// Иначе Kestrel отдаёт ui.js из bin, а bridge — из другого корня; часто 404 и
// «Failed to fetch dynamically imported module: …/js/bridge.js».
import { existsSync, readFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { dirname, join } from 'path';
import { pathToFileURL } from 'url';
import { register } from 'node:module';

register(new URL('./strip-query-hook.mjs', import.meta.url), import.meta.url);

const WWWROOT_JS = 'csharp/DivOS.Web/bin/Release/net10.0/wwwroot/js';
const WWWROOT_SRC_JS = 'csharp/DivOS.Web/wwwroot/js';
const BRIDGE = `${WWWROOT_JS}/bridge.js`;
const REQUIRED = ['ui.js', 'view3d.js', 'sound.js', 'microgrid.js', 'vendor/three.module.js'];

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else {
    failed++;
    console.error(`  FAIL ${name}`);
  }
}

function ensureReleaseBuild() {
  if (existsSync(BRIDGE) && existsSync(`${WWWROOT_JS}/ui.js`)) return;
  console.log('  … dotnet build csharp/DivOS.Web -c Release');
  execFileSync(
    'dotnet',
    ['build', 'csharp/DivOS.Web/DivOS.Web.csproj', '-c', 'Release', '-v', 'q', '/nologo'],
    { stdio: 'inherit' },
  );
}

console.log('1) bin/wwwroot/js после сборки');
ensureReleaseBuild();
check('bridge.js в output', existsSync(BRIDGE));
for (const rel of REQUIRED) {
  check(rel, existsSync(join(WWWROOT_JS, rel)));
}

console.log('1b) физический wwwroot/js (dev-server читает ContentRoot 0)');
for (const rel of REQUIRED) {
  check(`source wwwroot/js/${rel}`, existsSync(join(WWWROOT_SRC_JS, rel)));
}

console.log('2) импорты bridge.js указывают на файлы в том же wwwroot/js');
{
  const src = readFileSync(BRIDGE, 'utf8');
  const re = /from\s+['"]([^'"]+)['"]/g;
  let m;
  let importMiss = 0;
  while ((m = re.exec(src))) {
    const spec = m[1].replace(/\?v=[\w.-]+/, '');
    if (!spec.startsWith('../js/') && !spec.startsWith('./')) continue;
    const base = spec.startsWith('../js/')
      ? join(WWWROOT_JS, spec.slice('../js/'.length))
      : join(WWWROOT_JS, spec.slice(2));
    if (!existsSync(base)) {
      importMiss++;
      console.error(`  FAIL import ${m[1]} → нет файла ${base}`);
    }
  }
  if (importMiss) failed += importMiss;
  else console.log('  OK   все относительные импорты bridge.js на диске');
}

console.log('3) цепочка ES-модулей из output (как в браузере при dotnet run)');
try {
  await import(pathToFileURL(BRIDGE).href);
  check('import bridge.js из bin/wwwroot/js', true);
} catch (e) {
  check(`import bridge.js (${e.message})`, false);
}

const baseUrl = process.env.DIVOS_BASE_URL?.replace(/\/$/, '');
if (baseUrl) {
  console.log(`4) HTTP ${baseUrl} (DIVOS_BASE_URL)`);
  const buildId = process.env.DIVOS_BUILD_ID || 'dev';
  const bridgeUrl = `${baseUrl}/js/bridge.js?v=${buildId}`;
  const res = await fetch(bridgeUrl);
  check(`${bridgeUrl} → ${res.status}`, res.ok);
  if (res.ok) {
    const text = await res.text();
    check('тело bridge.js похоже на мост', text.includes('DivOS.Web'));
    check('bridge.js не пустой (не Length: 0)', text.length > 1000);
  }
  const uiRes = await fetch(`${baseUrl}/js/ui.js?v=dev`);
  if (uiRes.ok) {
    const uiText = await uiRes.text();
    check('ui.js не пустой при HTTP (регрессия dev static)', uiText.length > 1000);
  } else {
    check(`ui.js HTTP ${uiRes.status}`, false);
  }
}

if (failed) {
  console.error(`\nПАЛО ${failed}`);
  process.exit(1);
}
console.log('\nТЕСТ BLAZOR-DEV-STATIC ПРОЙДЕН ✔');