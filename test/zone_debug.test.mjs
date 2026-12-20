import assert from 'node:assert/strict';
import { zoneDebugPush, zoneDebugClear, zoneDebugDisplayLines } from '../js/zoneDebug.js';

zoneDebugClear();
zoneDebugPush('zone:snapshot', {
  coreLines: ['type=poly'],
  moveZoneType: 'poly',
  useCircleZone: false,
  heroX: 4,
  heroY: 2,
  heroZ: 0.9,
  diskCount: 12,
  holeCount: 3,
  climbCount: 1,
  loopsLen: 2,
});
zoneDebugPush('zone:render', {
  renderPath: 'loops',
  loopsFrom: 'buildZoneOutline',
  loopCount: 2,
  outerVerts: 120,
});
const lines = zoneDebugDisplayLines();
assert.ok(lines.some((l) => l.includes('type=poly') || l.includes('srv type=poly')));
assert.ok(lines.some((l) => l.includes('path=loops')));
console.log('ТЕСТ ZONE-DEBUG ПРОЙДЕН ✔');