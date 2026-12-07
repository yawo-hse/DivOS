// Старт Blazor: bridge → ui.js → view3d.js → world.js. Падает при отсутствии экспорта
// (типичный кейс: новый import в view3d, закэшированный world.js в браузере + забытый экспорт).
import { readFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { register } from 'node:module';

register(new URL('./strip-query-hook.mjs', import.meta.url), import.meta.url);

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

function parseNamedImports(source, importerDir) {
  const out = [];
  const re = /import\s*\{([^}]+)\}\s*from\s*['"](\.\/[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(source))) {
    const names = m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);
    const rel = m[2].replace(/\?v=[\w.-]+/, '');
    const path = new URL(rel, pathToFileURL(`${importerDir}/`)).pathname;
    out.push({ names, path });
  }
  return out;
}

console.log('1) view3d → world: экспорты существуют');
{
  const view3d = readFileSync('js/view3d.js', 'utf8');
  const worldMod = await import(pathToFileURL('js/world.js').href);
  for (const { names, path } of parseNamedImports(view3d, 'js')) {
    if (!path.endsWith('/world.js')) continue;
    for (const n of names) {
      check(`world.${n}`, worldMod[n] !== undefined);
    }
  }
}

console.log('2) ui.js + view3d.js загружаются в Node (как при старте игры)');
try {
  await import(pathToFileURL('js/ui.js').href);
  check('import js/ui.js', true);
} catch (e) {
  check(`import js/ui.js (${e.message})`, false);
}

if (failed) {
  console.error(`\nПАЛО ${failed}`);
  process.exit(1);
}
console.log('\nТЕСТ GAME-BOOT-MODULES ПРОЙДЕН ✔');