// =============================================================
// DivOS — этап A «ходьба по пропам без клеток»: дренаж поз ОСЕВШИХ пропов
// (drainRestPoses) — JS-физика истина позы, ядро считает непрерывные крыши
// (World.GroundZ/PropRoofZ). Поза только в покое; дельта >2 см.
// =============================================================
import { PropBodySystem } from '../js/propBodies.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

let tNow = 0;
const sys = new PropBodySystem({ now: () => tNow });
sys.ensureWorld(16, 16, () => 0.05);
const off = 7.5;
const cc = (x, y) => ({ mx: (x - off) * 1, mz: (y - off) * 1 });
const frame = (n = 1) => { for (let i = 0; i < n; i++) { tNow += 1000 / 60; sys.update(1 / 60); } };

sys.syncProps([{ oid: 1, kind: 'crate', x: 3, y: 3 }, { oid: 2, kind: 'barrel', x: 8, y: 8 }], cc);
frame(60); // покой обоих (осадка 350 мс)

console.log('Т1) покой: поза с полевыми координатами и крышей (центр+полувысота)');
{
  const poses = sys.drainRestPoses();
  const p1 = poses.find((p) => p.oid === 1), p2 = poses.find((p) => p.oid === 2);
  check('оба осевших в снимке', !!p1 && !!p2, `n=${poses.length}`);
  // Конвенция JS-сцены: центр клетки x = целое поле (клики/мешы/позы согласованы).
  check('fx/fy = центр клетки в поле (целое)', p1 && Math.abs(p1.fx - 3) < 0.02 && Math.abs(p1.fy - 3) < 0.02, p1 && `fx=${p1.fx} fy=${p1.fy}`);
  check('roof = центр + полувысота (crate 0.4)', p1 && Math.abs(p1.roof - 0.85) < 0.02, p1 && `roof=${p1.roof}`);
  check('roof бочки = 0.43+0.38', p2 && Math.abs(p2.roof - 0.81) < 0.02, p2 && `roof=${p2.roof}`);
  check('half прислана (для AABB ядра)', p1?.half === 0.4 && p2?.half === 0.38);
}

console.log('Т2) грязь-чек: без движения повторный дренаж пуст');
{
  const poses = sys.drainRestPoses();
  check('пусто (позы не менялись >2 см)', poses.length === 0, `n=${poses.length}`);
}

console.log('Т3) толчок: в полёте позы НЕ шлются, после осадки — шлются');
{
  sys.pushTo(1, 6, 6, {});
  frame(10);
  const inFlight = sys.drainRestPoses();
  check('летящий не в снимке (стоять на нём нельзя)', !inFlight.some((p) => p.oid === 1), `n=${inFlight.length}`);
  frame(240); // осадка в клетке (6,6) (цель = центр клетки в поле (6,6))
  const settled = sys.drainRestPoses();
  const p1 = settled.find((p) => p.oid === 1);
  check('после осадки поза уехала с телом (6,6)', !!p1 && Math.abs(p1.fx - 6) < 0.1 && Math.abs(p1.fy - 6) < 0.1, p1 && `fx=${p1.fx} fy=${p1.fy}`);
  check('roof не изменился', p1 && Math.abs(p1.roof - 0.85) < 0.03, p1 && `roof=${p1.roof}`);
}

console.log('Т4) hold: поза не шлётся (стоять на предмете в руке нельзя)');
{
  sys.hold(2);
  sys.holdPose(2, cc(5, 5).mx, 2.5, cc(5, 5).mz);
  frame(30);
  const held = sys.drainRestPoses();
  check('held не в снимке', !held.some((p) => p.oid === 2), `n=${held.length}`);
}

console.log('Т5) удаление: проп исчез из снимка (замена целиком на ядре)');
{
  sys.syncProps([{ oid: 1, kind: 'crate', x: 6, y: 6 }], cc); // oid 2 удалён
  frame(30);
  const poses = sys.drainRestPoses();
  check('oid 2 не присылается', !poses.some((p) => p.oid === 2), `n=${poses.length}`);
}

console.log(failed ? `\n✖ ПОЗЫ ПРОПОВ ПРОВАЛЕНЫ: ${failed}` : '\nПОЗЫ ПРОПОВ ПРОЙДЕНЫ ✔');
process.exit(failed ? 1 : 0);
