// Зона каста: круг дальности (м) из ядра → контур (js/castZone.js).
import { readFileSync } from 'node:fs';
import * as THREE from '../js/vendor/three.module.js';
import { BoardView } from '../js/view3d.js';
import { OVERLAY_LIFT } from '../js/boardGeom.js';
import { castZoneField, castZoneLoops, spellDist, spellGeoAxis, spellGeoField, spellGeoLoops, spellZ } from '../js/castZone.js';
import { cornerHeights } from '../js/terrainSmooth.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}
const gridOf = (w, h, elevAt) => ({ g: cornerHeights(w, h, elevAt), w, h });

console.log('1) ровное поле: круг ∩ карта');
{
  const zone = { cx: 9.3, cy: 5.4, r: 6, z: 0.05 };
  const loops = castZoneLoops(zone, 20, 14, null);
  check('одна петля', loops.length === 1);
  const pts = loops[0];
  const onEdge = ([x, y]) => Math.abs(y + 0.5) < 0.02 || Math.abs(y - 13.5) < 0.02 || Math.abs(x + 0.5) < 0.02 || Math.abs(x - 19.5) < 0.02;
  check('точки на окружности r=6 или на кромке карты', pts.every((p) => Math.abs(Math.hypot(p[0] - 9.3, p[1] - 5.4) - 6) < 0.02 || onEdge(p)));
  check('внутри карты', pts.every(([x, y]) => x >= -0.5 - 1e-6 && x <= 19.5 + 1e-6 && y >= -0.5 - 1e-6 && y <= 13.5 + 1e-6));
  check('верх обрезан кромкой', pts.some(([, y]) => Math.abs(y + 0.5) < 0.02));
  check('точки контура часто (≤ 0.12 м) — лента повторяет рельеф', pts.every((p, k) => { const q = pts[(k + 1) % pts.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]) <= 0.12; }));
  check('нет зоны — пусто', castZoneLoops(null, 20, 14).length === 0 && castZoneLoops({ cx: 1, cy: 1, r: 0 }, 20, 14).length === 0);
  check('ровно: высота = пол 0.05', spellZ(null, 3.3, 4.4) === 0.05);
}

console.log('2) golden дистанций (общий с SpellHeightMetersTests.CastDistM_Golden_Plateau7)');
{
  const g = gridOf(7, 7, (x, y) => (x >= 1 && x <= 4 && y >= 1 && y <= 4 ? 0.3 : 0));
  const hc = spellZ(g, 0, 0);
  check('кастер в (0,0): 0.05', Math.abs(hc - 0.05) < 1e-12);
  const golden = [[3.5, 3.5, 4.958830507286975], [2.0, 1.0, 2.24735956179691], [0.7, 0.2, 0.7299015344551619], [5.3, 4.6, 7.017838431454518], [1.0, 0.4, 1.0814371225364885]];
  for (const [x, y, want] of golden) {
    check(`dist (${x},${y}) = ${want.toFixed(6)}`, Math.abs(spellDist(g, 0, 0, hc, x, y) - want) < 1e-9);
  }
}

console.log('3) холм: зона сжимается, контур — на нуле поля');
{
  // Холм 2 м: клетки x 11..13, y 4..8 (как SpellHeightMetersTests.HillScene).
  const g = gridOf(20, 14, (x, y) => (x >= 11 && x <= 13 && y >= 4 && y <= 8 ? 2 : 0));
  const zone = { cx: 6, cy: 6, r: 6, z: spellZ(g, 6, 6) };
  const loops = castZoneLoops(zone, 20, 14, g);
  check('петли есть', loops.length >= 1);
  const all = loops.flat();
  check('контур на нуле поля (|f| < 0.02)', all.every(([x, y]) => Math.abs(castZoneField(zone, g, 20, 14, x, y)) < 0.02));
  const east = all.filter(([, y]) => Math.abs(y - 6) < 0.1).reduce((m, [x]) => Math.max(m, x), -Infinity);
  check(`на восток (на холм) короче 6 м: ${east.toFixed(2)}`, east < 6 + 6 - 0.2);
  const west = all.filter(([, y]) => Math.abs(y - 6) < 0.1).reduce((m, [x]) => Math.min(m, x), Infinity);
  check(`на запад (ровно) ≈ 6 м: ${west.toFixed(2)}`, Math.abs(west - 0) < 0.05);
  check('точка (11.9, 6) вне зоны (6.23 м, как в C#)', castZoneField(zone, g, 20, 14, 11.9, 6) < 0);
  check('точка (10, 6) в зоне', castZoneField(zone, g, 20, 14, 10, 6) > 0);
}

console.log('4) PR9: честная зона эффекта (SpellGeo) вне клеток');
{
  // Шар (disk) — то же поле, что зона каста.
  const disk = { kind: 'disk', x0: 10, y0: 6, z0: 0.05, r: 2 };
  const dl = spellGeoLoops(disk, 20, 14, null);
  check('шар: одна петля', dl.length === 1);
  check('шар: точки на окружности r=2 (не по клеткам)', dl[0].every(([x, y]) => Math.abs(Math.hypot(x - 10, y - 6) - 2) < 0.02));
  check('шар: точка (8.9, 5.9) внутри, (12, 6.6) снаружи (как SpellGeoHitsTests)', spellGeoField(disk, null, 20, 14, 8.9, 5.9) > 0 && spellGeoField(disk, null, 20, 14, 12, 6.6) < 0);
  // Холм: шар сжат по высоте, контур на нуле поля.
  const g = gridOf(20, 14, (x, y) => (x >= 11 && x <= 13 && y >= 4 && y <= 8 ? 2 : 0));
  const hd = { kind: 'disk', x0: 9.5, y0: 6, z0: spellZ(g, 9.5, 6), r: 2 };
  const hl = spellGeoLoops(hd, 20, 14, g).flat();
  check('шар на склоне: контур на нуле поля', hl.length > 0 && hl.every(([x, y]) => Math.abs(spellGeoField(hd, g, 20, 14, x, y)) < 0.02));
  const eastX = hl.filter(([, y]) => Math.abs(y - 6) < 0.1).reduce((m, [x]) => Math.max(m, x), -Infinity);
  const westX = hl.filter(([, y]) => Math.abs(y - 6) < 0.1).reduce((m, [x]) => Math.min(m, x), Infinity);
  check(`шар у холма: к холму короче (${(eastX - 9.5).toFixed(2)} м), по ровному 2 м (${(9.5 - westX).toFixed(2)})`, eastX - 9.5 < 1.9 && Math.abs(9.5 - westX - 2) < 0.05);

  // Полоса луча (strip): от кастера (6,6) к (6+2.83, 6+2.83), полуширина 0.5.
  const k = 4 / Math.SQRT2;
  const strip = { kind: 'strip', x0: 6, y0: 6, z0: 0.05, x1: 6 + k, y1: 6 + k, r: 0.5 };
  check('полоса: (7.3, 6.9) внутри, (7.9, 7.1) снаружи (как SpellGeoHitsTests)', spellGeoField(strip, null, 20, 14, 7.3, 6.9) > 0 && spellGeoField(strip, null, 20, 14, 7.9, 7.1) < 0);
  check('полоса: кастер и точка за концом — снаружи', spellGeoField(strip, null, 20, 14, 5.9, 5.9) < 0 && spellGeoField(strip, null, 20, 14, 6 + k + 0.1, 6 + k + 0.1) < 0);
  const sl = spellGeoLoops(strip, 20, 14, null);
  check('полоса: одна петля, контур на нуле поля', sl.length === 1 && sl[0].every(([x, y]) => Math.abs(spellGeoField(strip, null, 20, 14, x, y)) < 0.02));
  const ax = spellGeoAxis(strip);
  check('ось луча: от кастера до конца, шаг ≤ 0.1', ax.length > 2 && Math.hypot(ax[0][0] - 6, ax[0][1] - 6) < 1e-9 && Math.hypot(ax.at(-1)[0] - strip.x1, ax.at(-1)[1] - strip.y1) < 1e-9 && ax.every((p, i) => i === 0 || Math.hypot(p[0] - ax[i - 1][0], p[1] - ax[i - 1][1]) <= 0.1 + 1e-9));
  // Снаряд-линия (ray): только траектория.
  const ray = { kind: 'ray', x0: 6, y0: 6, x1: 8.5, y1: 6, r: 0 };
  check('ray: контура нет, есть траектория', spellGeoLoops(ray, 20, 14).length === 0 && spellGeoAxis(ray).length > 2);
  check('нет геометрии — пусто', spellGeoLoops(null, 20, 14).length === 0 && spellGeoAxis(null).length === 0);
}

console.log('2) контракт: правило в ядре, клиент только рисует');
{
  const bridge = readFileSync(new URL('../csharp/DivOS.Web/wwwroot/js/bridge.js', import.meta.url), 'utf8');
  check('bridge берёт castZone из снимка (с высотой z)', /ui\.castZone = s\.castZone \?/.test(bridge) && /z: s\.castZone\.z/.test(bridge));
  check('клеточной подсветки дальности нет', /ui\.spellTiles = \[\];/.test(bridge));
  const ui = readFileSync(new URL('../js/ui.js', import.meta.url), 'utf8');
  check('ui передаёт castZone только при прицеле', /castZone: this\.targeting \? \(this\.castZone \|\| null\) : null/.test(ui));
  const view = Object.create(BoardView.prototype);
  Object.assign(view, { scene: new THREE.Scene(), world: { w: 20, h: 14, get: () => ({ elevM: 0, tile: { id: 0, solid: false } }) } });
  view._syncCastZone({ cx: 9.3, cy: 5.4, r: 6, z: 0.05 }, '#ffffff');
  const czPos = view._castZoneMesh?.geometry?.attributes?.position;
  check('view3d рисует ленту по castZoneLoops и рельефу (y = рельеф + castZoneRibbon)', view._castZoneMesh?.parent === view.scene && czPos?.count > 0 && Math.abs(czPos.getY(0) - (0.05 + OVERLAY_LIFT.castZoneRibbon)) < 1e-5);
  const interop = readFileSync(new URL('../csharp/DivOS.Web/Interop/UiInterop.cs', import.meta.url), 'utf8');
  check('UiInterop: CastZone из Combat.CastZone', /game\.Combat\.CastZone\(spactor, spell\)/.test(interop));
  const combat = readFileSync(new URL('../csharp/DivOS.Core/Combat.cs', import.meta.url), 'utf8');
  check('PlanCast: дальность в метрах', /CastDistM\(actor, tx, ty, fx, fy, fz\) > spell\.Range/.test(combat));
  // PR9: геометрия ядра → превью; клетки шара/луча не рисуются.
  check('PlanCast: цели шара/луча — GeoHits', /var geoHits = GeoHits\(actor, geo\)/.test(combat) && /plan\.HitsByGeo = true/.test(combat));
  check('CastSpell/ИИ бьют теми же целями', (combat.match(/plan\.HitsByGeo \? plan\.Hits : null/g) || []).length >= 2);
  check('UiInterop: Geo в превью', /dto\.Geo = new SpellGeoDto/.test(interop));
  check('ui: p.geo → aimGeo вместо клеток', /const g = p\.geo;/.test(ui) && /aimGeo: this\.targeting \? \(this\.aimGeo \|\| null\) : null/.test(ui));
  // PR10: визуал каста — в точке геометрии (не в центре клетки), с высотами.
  check('Combat: визуал каста по плану (герой и ИИ)', (combat.match(/TryCastEffect\(actor, spell, plan\)/g) || []).length >= 2);
  check('UiInterop: CastEffectPlan — снаряд/луч/взрыв из Geo', /public void CastEffectPlan\(Actor actor, Spell spell, CastPlan plan\)/.test(interop) && /Radius = g\.Kind == "disk" \? g\.R : 0/.test(interop));
  check('bridge: снаряд летит по высоте fromZ → toZ', /fxObj\.z = z0 \+ \(z1 - z0\)/.test(bridge) && /z: Number\.isFinite\(s\.toZ\)/.test(bridge));
  const fv = Object.create(BoardView.prototype);
  Object.assign(fv, { scene: new THREE.Scene(), fx: new THREE.Group(), _geos: { sphere: new THREE.SphereGeometry(0.18, 6, 4) }, _floats: new Map(), world: { w: 20, h: 14, get: () => ({ elevM: 0, tile: { id: 0 } }) } });
  fv._syncFx({ effects: [{ kind: 'burst', x: 10, y: 6, z: 0.4, radius: 2, life: 0 }] }, 0);
  const bm = fv.fx.children[0];
  check('view3d: взрыв дорастает до радиуса правила (scale = R/0.18)', Math.abs(bm?.scale.x - 2 / 0.18) < 1e-6 && Math.abs(bm?.position.y - 0.4) < 1e-6);
  view._syncAimGeo({ kind: 'disk', x0: 10, y0: 6, z0: 0.05, r: 2 }, '#ffffff');
  check('view3d: _syncAimGeo disk — лента контура и полусфера-купол', view._aimGeoGroup?.parent === view.scene && view._aimGeoGroup.children.map((c) => c.type).join(',') === 'Mesh,Mesh');
  view._syncAimGeo({ kind: 'ray', x0: 6, y0: 6, x1: 8.5, y1: 6, r: 0 }, '#ffffff');
  check('view3d: _syncAimGeo ray — только линия траектории в 3D', view._aimGeoGroup?.children.length === 1 && view._aimGeoGroup.children[0].isLine === true);
}

if (failed) { console.error(`\ncast_zone: ${failed} FAIL`); process.exit(1); }
console.log('\ncast_zone: OK');
