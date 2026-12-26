// Старт Blazor: bridge → ui.js → view3d.js → boardGeom.js. Падает при отсутствии экспорта
// (типичный кейс: новый import в view3d + забытый экспорт в boardGeom.js).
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

console.log('1) ui/view3d/hoverPick → boardGeom: экспорты существуют');
{
  // Геометрия клетки живого графа — js/boardGeom.js (legacy world.js удалён).
  for (const importer of ['js/view3d.js', 'js/ui.js', 'js/hoverPick.js']) {
    const src = readFileSync(importer, 'utf8');
    for (const { names, path } of parseNamedImports(src, 'js')) {
      if (!path.endsWith('/boardGeom.js')) continue;
      const mod = await import(pathToFileURL(path).href);
      for (const n of names) {
        check(`${importer}: ${path.split('/').pop()}.${n}`, mod[n] !== undefined);
      }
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