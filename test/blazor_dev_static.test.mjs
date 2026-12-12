// Локальный Blazor: MaterializeLinkedWwwroot должен дать физические js/* в wwwroot
// (dev-server отдаёт пустое тело, если файл только в MSBuild Link). Publish — как Pages.
import { existsSync, readFileSync, mkdtempSync } from 'fs';
import { execFileSync } from 'child_process';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { tmpdir } from 'os';
import { register } from 'node:module';

register(new URL('./strip-query-hook.mjs', import.meta.url), import.meta.url);

const WWWROOT_SRC_JS = 'csharp/DivOS.Web/wwwroot/js';
const BRIDGE_SRC = `${WWWROOT_SRC_JS}/bridge.js`;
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
  if (existsSync(BRIDGE_SRC) && existsSync(`${WWWROOT_SRC_JS}/ui.js`)) return;
  console.log('  … dotnet build csharp/DivOS.Web -c Release');
  execFileSync(
    'dotnet',
    ['build', 'csharp/DivOS.Web/DivOS.Web.csproj', '-c', 'Release', '-v', 'q', '/nologo'],
    { stdio: 'inherit' },
  );
}

console.log('1) wwwroot/js после MaterializeLinkedWwwroot (dotnet run читает отсюда)');
ensureReleaseBuild();
check('bridge.js', existsSync(BRIDGE_SRC));
for (const rel of REQUIRED) {
  check(rel, existsSync(join(WWWROOT_SRC_JS, rel)));
}

console.log('2) publish/wwwroot/js (как tools/ci/pages-assemble.sh)');
const publishDir = mkdtempSync(join(tmpdir(), 'divos-blazor-static-'));
execFileSync(
  'dotnet',
  ['publish', 'csharp/DivOS.Web/DivOS.Web.csproj', '-c', 'Release', '-o', publishDir, '-v', 'q', '/nologo'],
  { stdio: 'inherit' },
);
const PUB_JS = join(publishDir, 'wwwroot', 'js');
check('publish bridge.js', existsSync(join(PUB_JS, 'bridge.js')));
for (const rel of REQUIRED) {
  check(`publish ${rel}`, existsSync(join(PUB_JS, rel)));
}

console.log('3) импорты bridge.js → файлы в wwwroot/js');
{
  const src = readFileSync(BRIDGE_SRC, 'utf8');
  const re = /from\s+['"]([^'"]+)['"]/g;
  let m;
  let importMiss = 0;
  while ((m = re.exec(src))) {
    const spec = m[1].replace(/\?v=[\w.-]+/, '');
    if (!spec.startsWith('../js/') && !spec.startsWith('./')) continue;
    const base = spec.startsWith('../js/')
      ? join(WWWROOT_SRC_JS, spec.slice('../js/'.length))
      : join(WWWROOT_SRC_JS, spec.slice(2));
    if (!existsSync(base)) {
      importMiss++;
      console.error(`  FAIL import ${m[1]} → нет файла ${base}`);
    }
  }
  if (importMiss) failed += importMiss;
  else console.log('  OK   все относительные импорты bridge.js на диске');
}

console.log('4) цепочка ES-модулей из wwwroot (как в браузере при dotnet run)');
try {
  await import(pathToFileURL(BRIDGE_SRC).href);
  check('import bridge.js', true);
} catch (e) {
  check(`import bridge.js (${e.message})`, false);
}

const baseUrl = process.env.DIVOS_BASE_URL?.replace(/\/$/, '');
if (baseUrl) {
  console.log(`5) HTTP ${baseUrl} (DIVOS_BASE_URL)`);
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