// Запуск всех тестов DivOS.
// Использование: node test/run-all.mjs
// Все тесты прогоняются до сборки. Падение любого теста — признак,
// что нужно проверить: сам тест или реализацию кода.
import { existsSync } from 'fs';
import { execFileSync } from 'child_process';

const tests = [
  // Регрессия: телекинез/слэм не должны запирать ход героя. Гоняется до остальных.
  'test/telekinesis_turn.test.mjs',
  'test/microgrid.test.mjs',
  'test/smoke.mjs',
  'test/bridge_syntax.test.mjs',
  'test/bridge_ui_shell.test.mjs',
  'test/blazor_dev_static.test.mjs',
  'test/game_boot_modules.test.mjs',
  'test/audio_master.test.mjs',
  'test/mechanics.test.mjs',
  'test/jump_reach.test.mjs',
  'test/ragdoll_floor.test.mjs',
  'test/ragdoll_flip.test.mjs',
  'test/pose_guard.test.mjs',
  'test/hero_model.test.mjs',
  'test/enemy_models.test.mjs',
  'test/neural_net.test.mjs',
  'test/map_editor.test.mjs',
  'test/zone_outline.test.mjs',
  'test/zone_debug.test.mjs',
  'test/nav_blazor_contract.test.mjs',
  'test/zone_shapes.test.mjs',
  'test/terrain_smooth.test.mjs',
  'test/zone_visual_contract.test.mjs',
  // PR3: превью заклинаний = вердикт ядра (PreviewCast / PlanCast).
  'test/spell_preview_contract.test.mjs',
  // Дальность заклинаний в метрах: контур зоны каста.
  'test/cast_zone.test.mjs',
  // PR11: заливка зоны хода с дырками (UI-001), контур «Перестановки».
  'test/zone_fill.test.mjs',
  // Повторный init моста: dispose прошлой сессии, слушатели на сигнале.
  'test/session_lifecycle.test.mjs',
  // Подпись над курсором: холст по тексту + перенос, без обрезки.
  'test/label_layout.test.mjs',
  // HOVER-005: сплошное останавливает луч указателя (без прострела).
  'test/hover_opaque.test.mjs',
  // Экстракция view3d.js: mixin-модули, спецификаторы ?v=, храповик размера.
  'test/view3d_split.test.mjs',
  'test/state_delta.test.mjs',
  'test/hover_pick.test.mjs',
  'test/hover2.test.mjs',
  'test/hover3.test.mjs',
  'test/hover4.test.mjs',
  'test/hover5.test.mjs',
  'test/hover6.test.mjs',
  'test/debris.test.mjs',
  // Сага «Свободный мир»: контракты инфраструктуры (факты, сетка высот).
  'test/free_world_infra.test.mjs',
  // Сага «Свободный мир», этап 1: диагностика зоны + 3D-полёт пропов.
  'test/zone_dump.test.mjs',
  'test/prop_bodies.test.mjs',
  'test/prop_relocate_chain.test.mjs',
  'test/prop_nonsquare.test.mjs',
  'test/prop_quads.test.mjs',
  'test/entity_cards.test.mjs',
  'test/debris_poses.test.mjs',
  'test/cut_prop.test.mjs',
  'test/hp_bars.test.mjs',
  'test/meta_parity.test.mjs',
  'test/import_lint.test.mjs',
  'test/c2_meta_only.test.mjs',
  // CI-вертикаль: boot-контракт моста для tools/ci/boot-probe.mjs.
  'test/boot_contract.test.mjs',
];

let failed = 0;
for (const t of tests) {
  if (!existsSync(t)) {
    console.log(`  НЕТ: ${t}`);
    failed++;
    continue;
  }
  console.log(`▶ ${t}`);
  try {
    const out = execFileSync('node', ['--import', './test/strip-query.mjs', t], { stdio: 'pipe', encoding: 'utf8' });
    process.stdout.write(out);
  } catch (e) {
    failed++;
    const out = (e.stdout || '') + (e.stderr || '');
    process.stdout.write(out);
    console.error(`✖ ${t} ПАЛ`);
    // Аннотация джобы читается через API, если лог недоступен.
    const tail = out.trim().split('\n').slice(-18).join('\n').slice(0, 3500);
    console.error(`::error title=DivOS suite failed: ${t}::${tail.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`);
  }
}

console.log('▶ csharp/DivOS.sln (dotnet test)');
try {
  const dotnetOut = execFileSync(
    'dotnet',
    ['test', 'csharp/DivOS.sln', '-c', 'Release', '--verbosity', 'minimal'],
    { stdio: 'pipe', encoding: 'utf8' },
  );
  process.stdout.write(dotnetOut);
} catch (e) {
  failed++;
  process.stdout.write((e.stdout || '') + (e.stderr || ''));
  console.error('✖ dotnet test ПАЛ');
}

if (failed === 0) {
  console.log('\nВСЕ ТЕСТЫ ПРОЙДЕНЫ ✔');
  process.exit(0);
} else {
  console.error(`\nОШИБКА: ${failed} тест(ов) не прошли — проверьте тест или реализацию кода.`);
  process.exit(1);
}
