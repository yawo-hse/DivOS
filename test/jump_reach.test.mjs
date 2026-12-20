import {
  buildJumpArcPath, jumpImpulseAllows, jumpImpulseCost, JUMP_MAX_IMPULSE_M, pathLooksLikeJump,
} from '../js/jumpReach.js';

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  OK   ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

check('flat 2m', jumpImpulseCost(2, 0, 0) <= JUMP_MAX_IMPULSE_M);
check('up 2.8m horiz 1m denied', !jumpImpulseAllows(1.5, 1.5, 0, 0, 1, 2.85));
check('down from crate extends', jumpImpulseAllows(4.5, 2.5, 0.85, 2, 2, 0));
const arc = buildJumpArcPath(3.5, 2.5, 0, 5, 2, 0);
check('arc path reads as jump', pathLooksLikeJump(arc));

if (failed) process.exit(1);
console.log('\nТЕСТ JUMP-REACH ПРОЙДЕН ✔');