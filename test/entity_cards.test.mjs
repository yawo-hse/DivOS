// =============================================================
// DivOS — карточки сущностей (docs/entity-cards.md): JS-носители читают
// пер-типное поведение из ДАННЫХ (мета ядра / config.js), не из if-таблиц.
// (1) Золотые значения прежних if-ов воспроизведены; (2) НОВАЯ карточка
// (тестовый тайл) работает во всех носителях без правок кода.
// =============================================================
import { footHoleSpec, platformSpecForTile } from '../js/propFootprint.js';
import { propStaticHalf } from '../js/debris.js';
import { PropBodySystem } from '../js/propBodies.js';
import { TILES } from '../js/config.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const eq = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

console.log('Т1) золотые значения: карточки config.js == прежние if-таблицы');
{
  const c = TILES.CRATE, b = TILES.BARREL, k = TILES.CRYSTAL, s = TILES.STONE;
  check('barrel.foot circle r=0.38', b.footShape === 'circle' && eq(b.footR, 0.38));
  check('crate.foot roundRect 0.43/0.43/0.04', c.footShape === 'roundRect' && eq(c.footHalfW, 0.43) && eq(c.footCornerR, 0.04));
  check('crystal.foot 0.34/0.08', eq(k.footHalfW, 0.34) && eq(k.footCornerR, 0.08));
  check('stone.foot 0.48/0.03', eq(s.footHalfW, 0.48) && eq(s.footCornerR, 0.03));
  check('platform: barrel circle 0.34', b.platformShape === 'circle' && eq(b.platformR, 0.34));
  check('platform: crate 0.43/0.05', eq(c.platformHalfW, 0.43) && eq(c.platformCornerR, 0.05));
  check('staticHalf: crate 0.43/0.4/0.43', eq(c.staticHalfX, 0.43) && eq(c.staticHalfY, 0.4) && eq(c.staticHalfZ, 0.43));
  check('body: barrel sphere 0.38/60/bounce', b.body.shape === 'sphere' && eq(b.body.half, 0.38) && eq(b.body.mass, 60) && b.body.flightImpact === 'bounce');
  check('body: crate box 0.4/40/damp', c.body.shape === 'box' && eq(c.body.mass, 40) && c.body.flightImpact === 'damp');
}

console.log('Т2) носители читают карточку (footprint/debris через tile-объект)');
{
  const hole = footHoleSpec(TILES.BARREL);
  check('footHoleSpec из карточки', hole.kind === 'circle' && eq(hole.r, 0.38), JSON.stringify(hole));
  const plat = platformSpecForTile(TILES.CRATE);
  check('platformSpecForTile из карточки', plat.kind === 'roundRect' && eq(plat.cornerR, 0.05), JSON.stringify(plat));
  const half = propStaticHalf({ tile: TILES.BARREL });
  check('propStaticHalf из карточки', eq(half.x, 0.36) && eq(half.y, 0.525), JSON.stringify(half));
  const none = propStaticHalf({ tile: { id: 0, staticHalfX: null } });
  check('без карточки статик — null (пол)', none === null);
}

console.log('Т3) НОВАЯ карточка: «рунный камень» — ноль правок кода');
{
  // Новый тип = данные на тайле; все носители работают из коробки.
  const rune = {
    id: 9001, name: 'Рунный камень', topM: 1.2, solid: true,
    model: 'rune', movable: true,
    footShape: 'circle', footR: 0.45,
    platformShape: 'circle', platformR: 0.4,
    staticHalfX: 0.45, staticHalfY: 0.6, staticHalfZ: 0.45,
    body: { shape: 'sphere', half: 0.45, mass: 80, flightImpact: 'bounce' },
  };
  const hole = footHoleSpec(rune);
  check('дырка зоны из карточки', hole.kind === 'circle' && eq(hole.r, 0.45), JSON.stringify(hole));
  const plat = platformSpecForTile(rune);
  check('площадка прыжка из карточки', plat.kind === 'circle' && eq(plat.r, 0.4));
  const half = propStaticHalf({ tile: rune });
  check('статик обломков из карточки', eq(half.x, 0.45) && eq(half.y, 0.6));
}

console.log('Т4) тело пропа из карточки (syncProps body override)');
{
  let tNow = 0;
  const sys = new PropBodySystem({ now: () => tNow });
  sys.ensureWorld(10, 10, () => 0.05);
  const cc = (x, y) => ({ mx: (x - 4.5) * 1, mz: (y - 4.5) * 1 });
  // Мобильный «рунный камень» из Т3: тело из карточки (sphere 0.45/80/bounce).
  sys.syncProps([{ oid: 1, kind: 'rune', x: 5, y: 5, body: runeBody() }], cc);
  const e = sys.entryOf(1);
  function runeBody() { return { shape: 'sphere', half: 0.45, mass: 80, flightImpact: 'bounce' }; }
  check('тело создано по карточке (half/mass)', e && eq(e.half, 0.45) && eq(e.mass, 80), e && `half=${e.half} mass=${e.mass}`);
  check('spec сохранён в записи (flightImpact из карточки)', e?.spec?.flightImpact === 'bounce' && e?.spec?.shape === 'sphere');
  // Удар о стену — bounce по карточке (не по имени kind): тело отскочит.
  sys.syncStatics([{ x: 7, y: 5, mx: cc(7, 5).mx, mz: cc(7, 5).mz, halfX: 0.5, halfZ: 0.5, halfY: 1.4, topM: 2.8, surface: 0.05 }]);
  sys.pushTo(1, 8, 5, {});
  for (let i = 0; i < 200; i++) { tNow += 1000 / 60; sys.update(1 / 60); }
  const fx = sys.bodyOf(1).position.x + 4.5;
  check('flightImpact=bounce работает для нового типа (отскок назад)', fx < 6.5, `fx=${fx.toFixed(2)}`);
}

console.log('Т5) regress: пропы-имена (без body-карточки) — fallback bodySpec не сломан');
{
  let tNow = 0;
  const sys = new PropBodySystem({ now: () => tNow });
  sys.ensureWorld(10, 10, () => 0.05);
  const cc = (x, y) => ({ mx: (x - 4.5) * 1, mz: (y - 4.5) * 1 });
  sys.syncProps([{ oid: 2, kind: 'crate', x: 3, y: 3 }], cc); // без body — таблица
  const e = sys.entryOf(2);
  check('fallback: crate box 0.4/40', e && eq(e.half, 0.4) && eq(e.mass, 40) && e.spec.flightImpact === 'damp');
}

console.log(failed ? `\n✖ КАРТОЧКИ СУЩНОСТЕЙ ПРОВАЛЕНЫ: ${failed}` : '\nКАРТОЧКИ СУЩНОСТЕЙ ПРОЙДЕНЫ ✔');
process.exit(failed ? 1 : 0);
