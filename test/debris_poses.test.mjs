// =============================================================
// Сага этап 1b «диски занятости»: репорт поз ОСЕВШИХ крупных обломков
// (js/debris.js drainDebrisPoses) → ядро (SetDebrisPoses). Контракты:
// только СПЯЩИЕ щепки (sleepState === 2), мелочь (< 0.15 м) — мусор
// (не репортится), формат { oid, fx, fy, roof, half } в полевых
// координатах (p.x/CELL_M + off), roof = верх тела (p.y + half.y).
// =============================================================
import { DebrisSystem } from '../js/debris.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

function mkSys() {
  const sys = new DebrisSystem();
  sys._world = {}; // мир создан (гейт drain-ов)
  sys._w = 16;
  sys._h = 12;
  return sys;
}

const chip = (oid, x, y, z, half, asleep = true) => ({
  body: { sleepState: asleep ? 2 : 1, position: { x, y, z } },
  mesh: null,
  half,
  born: oid,
  colorIdx: 0,
  age: 0,
  slow: 0,
});

console.log('Т1) формат: только спящие, полевые координаты');
{
  const sys = mkSys();
  // Щепка в мире (x=5, z=6): поле fx = 5/1 + (16-1)/2 = 12.5, fy = 6 + 5.5 = 11.5.
  sys._chips = [chip(7, 5, 0.15, 6, { x: 0.25, y: 0.15, z: 0.3 })];
  const poses = sys.drainDebrisPoses();
  check('одна поза', poses.length === 1);
  const p = poses[0];
  check('oid = born', p.oid === 7);
  check('fx полевая', Math.abs(p.fx - 12.5) < 1e-6, `fx=${p.fx}`);
  check('fy полевая', Math.abs(p.fy - 11.5) < 1e-6, `fy=${p.fy}`);
  check('roof = y + half.y', Math.abs(p.roof - 0.3) < 1e-6, `roof=${p.roof}`);
  check('half = max(x,z)', Math.abs(p.half - 0.3) < 1e-6, `half=${p.half}`);
  check('координаты округлены до мм', Math.abs(p.fx * 1000 - Math.round(p.fx * 1000)) < 1e-9);
}

console.log('Т2) порог мусора и летящие');
{
  const sys = mkSys();
  sys._chips = [
    chip(1, 2, 0.1, 2, { x: 0.12, y: 0.1, z: 0.12 }),   // мелочь < 0.15 — мусор
    chip(2, 3, 0.2, 3, { x: 0.2, y: 0.2, z: 0.2 }, false), // ещё не осела (SLEEPY)
    chip(3, 4, 0.2, 4, { x: 0.18, y: 0.2, z: 0.16 }),   // крупная, осела
  ];
  const poses = sys.drainDebrisPoses();
  check('мелочь не репортится', !poses.some((p) => p.oid === 1));
  check('летящая не репортится', !poses.some((p) => p.oid === 2));
  check('осевшая крупная репортится', poses.some((p) => p.oid === 3));
  check('ровно одна поза', poses.length === 1);
}

console.log('Т3) пустой мир / без мира');
{
  const sys = mkSys();
  sys._chips = [];
  check('без щепок — пусто', sys.drainDebrisPoses().length === 0);
  const noWorld = new DebrisSystem();
  check('без мира — пусто', noWorld.drainDebrisPoses().length === 0);
}

console.log(failed === 0 ? '\nДИСКИ ЗАНЯТОСТИ ОБЛОМКОВ ПРОЙДЕНЫ ✔' : `\n✖ провалов: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
