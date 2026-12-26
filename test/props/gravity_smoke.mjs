// =============================================================
// DivOS — smoke 3D-зон гравитации: пробуждение пропа перевёрнутой g
// (wakeUp → полёт к потолку зоны), вода и левитация актёра. Не входит
// в run-all (ручной прогон при правках гравитации).
// =============================================================
import { PropBodySystem } from '../../js/propBodies.js';
import { CELL_M, GRAVITY_ZONE_H } from '../../js/scale.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const cc = (x, y) => ({ mx: (x - 7.5) * CELL_M, mz: (y - 7.5) * CELL_M });

console.log('Г1) перевёрнутая g: спящий проп сразу взлетает к потолку зоны');
{
  const sys = new PropBodySystem({ now: () => t });
  let t = 0;
  sys.tick = (dt = 1 / 60) => { t += dt * 1000; sys.update(dt); };
  sys.ensureWorld(16, 16, () => 0.05);
  sys.syncProps([{ oid: 1, kind: 'crate', x: 3, y: 3 }], cc);
  for (let i = 0; i < 40; i++) sys.tick(); // уснул
  const b = sys.bodyOf(1);
  check('проп спит до заклинания', b.sleepState === 2, `state=${b.sleepState}`);
  // Зона: клетка (3,3), g = -1 (вверх).
  sys._gravityAt = (mx, mz, my) => {
    const fx = mx / CELL_M + 7.5, fy = mz / CELL_M + 7.5;
    const x = Math.round(fx), y = Math.round(fy);
    if (x !== 3 || y !== 3) return { x: 0, y: -9.82, z: 0 };
    if (my != null && my > 0.05 + GRAVITY_ZONE_H) return { x: 0, y: -9.82, z: 0 }; // потолок зоны
    return { x: 0, y: 9.82, z: 0 };
  };
  for (let i = 0; i < 240; i++) sys.tick(); // 4 с в зоне
  const y4 = sys.bodyOf(1).position.y;
  check('проп проснулся и летит вверх', y4 > 1.5, `y=${y4.toFixed(2)}`);
  check('не выше потолка зоны (парит у потолка)', y4 <= 0.05 + GRAVITY_ZONE_H + 0.05, `y=${y4.toFixed(2)} потолок=${(0.05 + GRAVITY_ZONE_H).toFixed(2)}`);
  for (let i = 0; i < 240; i++) sys.tick();
  const y8 = sys.bodyOf(1).position.y;
  check('остаётся у потолка (не улетает)', y8 <= 0.05 + GRAVITY_ZONE_H + 0.05 && y8 > 1, `y=${y8.toFixed(2)}`);
}

console.log('Г2) выход из зоны: над потолком — обычная g, проп падает обратно');
{
  const sys = new PropBodySystem({ now: () => t });
  let t = 0;
  sys.tick = (dt = 1 / 60) => { t += dt * 1000; sys.update(dt); };
  sys.ensureWorld(16, 16, () => 0.05);
  sys.syncProps([{ oid: 2, kind: 'barrel', x: 5, y: 5 }], cc);
  for (let i = 0; i < 40; i++) sys.tick();
  const zone = (mx, mz, my) => {
    const fx = mx / CELL_M + 7.5, fy = mz / CELL_M + 7.5;
    const x = Math.round(fx), y = Math.round(fy);
    if (x !== 5 || y !== 5) return { x: 0, y: -9.82, z: 0 };
    if (my != null && my > 0.05 + GRAVITY_ZONE_H) return { x: 0, y: -9.82, z: 0 };
    return { x: 0, y: 9.82, z: 0 };
  };
  sys._gravityAt = zone;
  for (let i = 0; i < 200; i++) sys.tick();
  // Сдвигаем зону влево: бочка больше не в поле — падает.
  sys._gravityAt = () => ({ x: 0, y: -9.82, z: 0 });
  for (let i = 0; i < 300; i++) sys.tick();
  const y = sys.bodyOf(2).position.y;
  // Бочка — сфера r=0.38: центр покоя = поверхность 0.05 + 0.38 = 0.43.
  check('бочка упала на землю после снятия зоны', Math.abs(y - 0.43) < 0.05, `y=${y.toFixed(3)}`);
}

console.log(failed ? `\n✖ ГРАВИТАЦИОННЫЙ SMOKE ПРОВАЛЕН: ${failed}` : '\nГРАВИТАЦИОННЫЙ SMOKE ПРОЙДЕН ✔');
process.exit(failed ? 1 : 0);
