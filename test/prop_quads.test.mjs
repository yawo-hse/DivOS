// =============================================================
// DivOS — квад цели прыжка на живом пропе следует за телом КАЖДЫЙ кадр
// (_syncPropQuads; полная отвязка пропов: зона не пересобирается при
// осадке/толчке — статичный квад отрывался от ящика). Метод без three.js —
// тестируется headless через BoardView.prototype с чужим this.
// =============================================================
import { BoardView } from '../js/view3d.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};

const W = 20, H = 14, OFF_X = (W - 1) / 2, OFF_Y = (H - 1) / 2;

function mkFillStub() {
  const set = [];
  return {
    geometry: {
      attributes: { position: { setXYZ: (i, x, y, z) => { set[i] = [x, y, z]; }, needsUpdate: false } },
      computeBoundingSphere: () => {},
    },
    set,
  };
}

function mkStand({ bodyAt, half = 0.4 }) {
  const fill = mkFillStub();
  let ribbonGeo = { id: 'geo-0' }, ribbonRebuilt = 0;
  const view = {
    _propQuads: new Map(),
    _propBodies: {
      entryOf: () => ({ body: { position: { x: bodyAt.mx, y: bodyAt.my, z: bodyAt.mz } }, half }),
      bodyOf: () => ({ position: { x: bodyAt.mx, y: bodyAt.my, z: bodyAt.mz } }),
    },
    cellPos: (x, y, lift) => ({ x: (x - OFF_X) * 1, y: lift, z: (y - OFF_Y) * 1 }),
    _ribbonGeometry: () => { ribbonRebuilt++; return { id: `geo-${ribbonRebuilt}` }; },
  };
  // Квад вокруг клетки (10,8), вершины — полевые координаты (контур в порядке
  // триангуляции, как даёт _addBoardZoneHighlight).
  const x = 10, y = 8, d = 0.45, fillLift = 0.03;
  view._propQuads.set(1, {
    fill, ribbon: { geometry: ribbonGeo },
    fieldVerts: [[x - d, y - d], [x + d, y - d], [x + d, y + d], [x - d, y - d], [x + d, y + d], [x - d, y + d]],
    baseLoop: [[x - d, y - d], [x + d, y - d], [x + d, y + d], [x - d, y + d]],
    x, y, fillLift,
  });
  return { view, fill, quad: view._propQuads.get(1), state: { get rebuilt() { return ribbonRebuilt; } } };
}

console.log('Т1) квад следует за телом: смещение и крыша из физики');
{
  // Тело на (10.3, 7.8) — осел на полклетки вбок; центр на высоте 0.75.
  const s = mkStand({ bodyAt: { mx: 10.3 - OFF_X, mz: 7.8 - OFF_Y, my: 0.75 }, half: 0.4 });
  BoardView.prototype._syncPropQuads.call(s.view);
  const roof = 0.75 + 0.4 + 0.03; // центр + полувысота + fillLift
  const v0 = s.fill.set[0];
  // Вершина (9.55,7.55) поля → сцена с дельтами тела (+0.3, −0.2).
  const wantX = (9.55 + 0.3 - OFF_X) * 1;
  const wantZ = (7.55 - 0.2 - OFF_Y) * 1;
  check('вершина 0 следует за телом по X', Math.abs(v0[0] - wantX) < 1e-9, `x=${v0[0].toFixed(3)} want=${wantX.toFixed(3)}`);
  check('вершина 0 следует за телом по Y', Math.abs(v0[2] - wantZ) < 1e-9, `z=${v0[2].toFixed(3)} want=${wantZ.toFixed(3)}`);
  check('высота квада = крыша тела (центр+half+lift)', Math.abs(v0[1] - roof) < 1e-9, `y=${v0[1].toFixed(3)} want=${roof.toFixed(3)}`);
  check('needsUpdate выставлен', s.fill.geometry.attributes.position.needsUpdate === true);
  check('контур-лента пересобрана', s.state.rebuilt > 0, `rebuilt=${s.state.rebuilt}`);
  check('старая геометрия ленты освобождена', s.quad.ribbon.geometry.id !== 'geo-0');
}

console.log('Т2) тело уехало далеко (посадка в другой клетке) — квад едет с ним');
{
  const s = mkStand({ bodyAt: { mx: 14.5 - OFF_X, mz: 12.5 - OFF_Y, my: 1.25 }, half: 0.38 });
  BoardView.prototype._syncPropQuads.call(s.view);
  const v0 = s.fill.set[0];
  // (9.55 + 4.5, 7.55 + 4.5) — квад уехал вместе с бочкой (вершина 0 = левый край).
  check('X: квад на (14.05)', Math.abs(v0[0] - (14.05 - OFF_X)) < 1e-9, `x=${v0[0].toFixed(3)}`);
  check('Y: квад на (12.05)', Math.abs(v0[2] - (12.05 - OFF_Y)) < 1e-9, `z=${v0[2].toFixed(3)}`);
  check('крыша бочки (1.25+0.38+0.03)', Math.abs(v0[1] - 1.66) < 1e-9, `y=${v0[1].toFixed(3)}`);
}

console.log('Т3) тело пропало (проп удалён) — квад заморожен, без падений');
{
  const s = mkStand({ bodyAt: { mx: 0, mz: 0, my: 0.45 } });
  s.view._propBodies = { entryOf: () => null, bodyOf: () => null };
  const before = JSON.stringify(s.fill.set[0]);
  BoardView.prototype._syncPropQuads.call(s.view);
  check('позиции не тронуты', s.fill.set[0] === undefined || JSON.stringify(s.fill.set[0]) === before || s.fill.set.length === 0);
}

console.log('Т4) квад поворачивается за телом (yaw физики) — решение юзера 2026-11-29');
{
  // Тело в центре квада (10,8) повернуто на 90° (yaw π/2, кватернион three:
  // x=0, y=sin(π/4), z=0, w=cos(π/4)). Вершина 0 (смещение (−0.45,−0.45) от
  // центра) должна уехать в (−0.45,+0.45): квад сонаправлен пропу.
  const q45 = Math.SQRT1_2;
  const s = mkStand({ bodyAt: { mx: 10.5 - OFF_X, mz: 8.5 - OFF_Y, my: 0.7 }, half: 0.4 });
  s.view._propBodies.entryOf = () => ({
    half: 0.4,
    body: { position: { x: 10.5 - OFF_X, y: 0.7, z: 8.5 - OFF_Y }, quaternion: { x: 0, y: q45, z: 0, w: q45 } },
  });
  BoardView.prototype._syncPropQuads.call(s.view);
  const v0 = s.fill.set[0];
  const wantX = 1.0 - 0.45;   // b.x + mx' (поворот (−0.45,−0.45) → (−0.45,+0.45))
  const wantZ = 2.0 + 0.45;   // b.z + mz'
  const eps = 1e-6; // cos(π/2)≈6e-17 — float-погрешность поворота
  check('вершина 0 повернулась за телом по X', Math.abs(v0[0] - wantX) < eps, `x=${v0[0]?.toFixed(4)} want=${wantX}`);
  check('вершина 0 повернулась за телом по Z', Math.abs(v0[2] - wantZ) < eps, `z=${v0[2]?.toFixed(4)} want=${wantZ}`);
  check('крыша не сместилась поворотом', Math.abs(v0[1] - (0.7 + 0.4 + 0.03)) < eps);
  // Контур-лента тоже повернута (пересобрана по повёрнутым точкам поля).
  check('лента пересобрана с поворотом', s.state.rebuilt > 0);
}

console.log('Т5) пустой реестр — ранний выход, без падений');
{
  BoardView.prototype._syncPropQuads.call({ _propQuads: new Map() });
  BoardView.prototype._syncPropQuads.call({});
  check('без исключений', true);
}

console.log(failed ? `\n✖ КВАДЫ-ТРЕКЕР ПРОВАЛЕНЫ: ${failed}` : '\nКВАДЫ-ТРЕКЕР ПРОЙДЕНЫ ✔');
process.exit(failed ? 1 : 0);
