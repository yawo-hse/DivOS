// Полоски HP пропов и актёров, хоткей H, Shift+клик по пропу.
// Поведение view3d проверяется headless-вызовом методов BoardView.prototype.
import { readFileSync } from 'fs';
import * as THREE from '../js/vendor/three.module.js';
import { TILES } from '../js/config.js';
import { BoardView } from '../js/view3d.js';

let failed = 0;
const check = (n, c) => { if (c) console.log(`  OK   ${n}`); else { failed++; console.error(`  FAIL ${n}`); } };
console.log('Т1) карточки несут maxHp для полосок');
for (const [n, t, hp, cut] of [['crate', TILES.CRATE, 30, 15], ['barrel', TILES.BARREL, 20], ['bush', TILES.BUSH, 12], ['lowWall', TILES.LOW_WALL, 50, 25], ['lowWallTall', TILES.LOW_WALL_TALL, 60]]) {
  check(`${n} hp ${hp}`, t?.hp === hp);
  if (cut) check(`культя: ${n} cutHp ${cut}`, t?.cutHp === cut);
}
console.log('Т2) view3d: полоски пропов (поведение)');
{
  const view = Object.create(BoardView.prototype);
  Object.assign(view, { scene: new THREE.Scene(), _objMeshes: new Map(), _propBars: new Map(), _propSlides: new Map(), _actors: new Map(), _hpBars: true, _propBodies: null });
  const cells = { '1,1': { hp: 15, cut: false, elevM: 0 }, '2,2': { hp: 30, cut: false, elevM: 0 }, '3,3': { hp: 10, cut: true, elevM: 0 } };
  view.world = { w: 5, h: 5, get: (x, y) => cells[`${x},${y}`] || null };
  const add = (x, y, meta) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8));
    m.position.set(x, 0.4, y); m.userData = { cellX: x, cellY: y, tileMeta: meta };
    view._objMeshes.set(`${x},${y}`, m); return m;
  };
  const m1 = add(1, 1, { destructible: true, hp: 30 });
  add(2, 2, { destructible: true, hp: 30 });
  add(3, 3, { destructible: true, hp: 30, cutHp: 15 });
  view._syncPropHpBars();
  const bar1 = view._propBars.get('1,1');
  check('полоска для повреждённого пропа: unlit, castShadow=false, масштаб hp/maxHp',
    !!bar1 && bar1.material.isMeshBasicMaterial === true && bar1.castShadow === false && Math.abs(bar1.scale.x - 0.5) < 1e-3);
  check('целый проп без полоски', !view._propBars.has('2,2'));
  check('культя: maxHp=cutHp (10/15)', Math.abs(view._propBars.get('3,3')?.scale.x - 10 / 15) < 1e-3);
  view.setHpBars(false);
  check('setHpBars(false) скрывает, toggleHpBars() возвращает', bar1.visible === false && view.toggleHpBars() === true && bar1.visible === true);
  view._syncPropMeshes();
  check('полоска следует за мешем', Math.abs(bar1.position.x - m1.position.x) < 1e-6 && Math.abs(bar1.position.z - m1.position.z) < 1e-6);
  const ag = new THREE.Group(); ag.userData = { hp: new THREE.Mesh() };
  view._actors.set('a', ag); view.setHpBars(false);
  check('setHpBars скрывает и актёров', ag.userData.hp.visible === false);
  cells['1,1'] = { hp: 30, cut: false, elevM: 0 };
  view._syncPropHpBars();
  check('выздоровевший проп теряет полоску', !view._propBars.has('1,1'));
}
console.log('Т3) полоски актёров без тени (unlit)');
{
  const view = Object.create(BoardView.prototype);
  view._geos = { ring: new THREE.TorusGeometry(0.22, 0.035, 6, 14) };
  view._hpBars = true;
  const { hp, ring } = view._makeActorHpRing(new THREE.Group(), 1.2, 0xffe28a, true);
  check('полоска актёра unlit 0x5fd35f, кольцо видно', hp.material.isMeshBasicMaterial === true && hp.material.color.getHex() === 0x5fd35f && ring.visible === true);
  view._hpBars = false;
  const g2 = view._attachActorBasics(new THREE.Group(), { x: 1, y: 2, name: 'x' }, null, 1, 1.2);
  check('hp.visible по флагу при создании', g2.userData.hp.visible === false && view.toggleHpBars() === true);
}
console.log('Т4) мост: Shift+клик → ядро; хоткей H');
{
  const bridge = readFileSync('csharp/DivOS.Web/wwwroot/js/bridge.js', 'utf8');
  const ui = readFileSync('csharp/DivOS.Web/wwwroot/js/ui.js', 'utf8');
  check('onClick принимает shift и шлёт !!shift', /onClick: \(x, y, fx, fy, shift, fz\) =>/.test(bridge) && /!!shift/.test(bridge));
  check('ui.js передаёт e.shiftKey', /this\.cb\.onClick\(g\.x, g\.y, g\.fx, g\.fy, e\.shiftKey/.test(ui));
  check('хоткей KeyH → toggleHpBars', /e\.code === 'KeyH'/.test(ui) && /this\.view\?\.toggleHpBars\?\.\(\)/.test(ui));
}
console.log('Т5) C#: IUi.FloatDamageAt прошит везде');
{
  const r = (p) => readFileSync(p, 'utf8');
  check('интерфейс', r('csharp/DivOS.Core/IUi.cs').includes('void FloatDamageAt(int x, int y, int dmg, string el);'));
  check('UiInterop.Fire("float")', r('csharp/DivOS.Web/Interop/UiInterop.cs').includes('public void FloatDamageAt(int x, int y, int dmg, string el)'));
  const combat = r('csharp/DivOS.Core/Combat.cs');
  check('DoAttackProp и shift-ветка', combat.includes('public void DoAttackProp(Actor actor, Cell tile)')
    && /if \(Dist\(actor, x, y\) <= actor\.Reach\) DoAttackProp\(actor, prop\);/.test(combat) && combat.includes('bool shift = false)'));
  const game = r('csharp/DivOS.Web/Game.razor');
  check('JSInvokable OnClick shift, MetaBuilder, TileMetaDto.Hp', game.includes('bool shift = false')
    && game.includes('return MetaBuilder.Build(heroClass);') && r('csharp/DivOS.Web/Interop/StateDtos.cs').includes('public int Hp { get; set; }')
    && r('csharp/DivOS.Web/Interop/MetaBuilder.cs').includes('"Hp", "PlatformM", "Fuel"'));
}
if (failed === 0) { console.log('\nПОЛОСКИ HP / УДАР ПО ПРОПАМ ПРОЙДЕНЫ ✔'); process.exit(0); }
console.error(`\nОШИБКА: ${failed} проверок не прошли`); process.exit(1);
