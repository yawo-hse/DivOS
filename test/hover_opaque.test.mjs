// HOVER-005: сплошная стена/проп останавливает луч указателя (без прострела).
// Любая грань СПЛОШНОГО тайла непрозрачна; прозрачны только юбки рельефа
// несплошных клеток. Поведение view3d — headless-вызовом BoardView.prototype.
import * as THREE from '../js/vendor/three.module.js';
import { BoardView } from '../js/view3d.js';
import { acceptsSlabHoverFace, slabPickMeta, acceptsPropHoverFace, propHitMeta, slabStopsPointer } from '../js/hoverPick.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};
const stone = { solid: true, destructible: false, jumpable: false, topM: 2.8 };
const lowWall = { solid: true, destructible: true, jumpable: false, topM: 1.0, model: 'lowWall' };
const crate = { solid: true, destructible: true, jumpable: true, movable: true, topM: 0.8 };
const floor = { solid: false, destructible: false, jumpable: false, topM: 0.05 };

console.log('H1) фасад разрушаемой стены — стена, а не прострел');
check('LOW_WALL фасад принимается', acceptsSlabHoverFace(0.02, 0.99, lowWall));
{
  const m = slabPickMeta(lowWall, 0.02, 0.99);
  check('LOW_WALL фасад: kind wall, pickDirect', m.kind === 'wall' && m.pickDirect === true, JSON.stringify(m));
}
check('камень — как раньше', acceptsSlabHoverFace(0.02, 0.99, stone) && slabPickMeta(stone, 0.02, 0.99).kind === 'wall');
check('юбка несплошной клетки — по-прежнему отвергается', !acceptsSlabHoverFace(0.02, 0.99, floor));
console.log('H2) слаб останавливает указатель: сплошной тайл (любой), юбка — нет');
check('камень', slabStopsPointer(stone) === true);
check('невысокая стена (destructible)', slabStopsPointer(lowWall) === true);
check('пол/юбка холма и null — нет', slabStopsPointer(floor) === false && slabStopsPointer(null) === false);
console.log('H3) меш пропа: боковая грань останавливает луч');
check('бок и верх ящика приняты', acceptsPropHoverFace(0, 1) === true && acceptsPropHoverFace(1, 0) === true);
{
  const w = propHitMeta(lowWall, 0.0, 1.0);
  check('меш невысокой стены, фасад → kind wall (подножие), pickDirect', w.kind === 'wall' && w.pickDirect === true, JSON.stringify(w));
  const top = propHitMeta(lowWall, 1.0, 0.0), c = propHitMeta(crate, 0.0, 1.0);
  check('верх стены и бок ящика → prop, pickDirect', top.kind === 'prop' && top.pickDirect === true && c.kind === 'prop' && c.pickDirect === true);
}
console.log('H4) поведение view3d: луч по стене и мешу пропа');
{
  // Карта 5×5: клетка (2,2) в мировом (0, 0); луч с юга (+Z) в фасад.
  const view = (tile) => {
    const v = Object.create(BoardView.prototype);
    Object.assign(v, { world: { w: 5, h: 5, get: () => ({ tile }) }, w: 800, h: 600, mode: 'tactical',
      _ndc: new THREE.Vector2(), raycaster: new THREE.Raycaster(), camera: new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 100),
      _ground: new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), _hit: new THREE.Vector3(), board: new THREE.Group(),
      _objects: new THREE.Group(), _actors: new Map(), _objMeshes: new Map(), _slabs: [], _wallDecor: null, syncCamera: () => {} });
    v._setRay = () => v.raycaster.set(new THREE.Vector3(0, 0.5, 10), new THREE.Vector3(0, 0, -1));
    return v;
  };
  const box = (userData) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    m.position.set(0, 0.5, 0); m.userData = userData; m.updateMatrixWorld(true); return m;
  };
  // Сплошная невысокая стена (destructible): фасад останавливает луч.
  const vWall = view(lowWall), slab = box({ slab: true });
  vWall._slabs = [slab]; vWall._setRay();
  const th = vWall._terrainSlabHit();
  check('_terrainSlabHit: невысокая стена останавливает луч', !!th && th.object === slab && Math.abs(th.point.z - 0.49) < 1e-6);
  const hs = vWall.pickHover(0, 0);
  check('pickHover по плите стены → kind wall, pickDirect', hs?.kind === 'wall' && hs.pickDirect === true);
  // Несплошной пол (юбка) — прозрачен, луч проходит.
  const vFloor = view(floor), skirt = box({ slab: true });
  vFloor._slabs = [skirt]; vFloor._setRay();
  check('_terrainSlabHit: юбка несплошной клетки прозрачна', vFloor._terrainSlabHit() === null);
  // Меш пропа: невысокая стена фасадом → wall, ящик → prop.
  const vProp = view(lowWall); vProp._objMeshes.set('2,2', box({ cellX: 2, cellY: 2 }));
  const hp = vProp.pickHover(0, 0);
  check('pickHover по мешу невысокой стены → kind wall, pickDirect', hp?.kind === 'wall' && hp.pickDirect === true);
  const vCrate = view(crate); vCrate._objMeshes.set('2,2', box({ cellX: 2, cellY: 2 }));
  const hc = vCrate.pickHover(0, 0);
  check('pickHover по боку ящика → kind prop, pickDirect', hc?.kind === 'prop' && hc.pickDirect === true);
}
console.log(failed ? `\n✖ HOVER-005 ПРОВАЛЕН: ${failed}` : '\nHOVER-005 ПРОЙДЕН ✔');
process.exit(failed ? 1 : 0);
