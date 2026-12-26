// =============================================================
// DivOS — боевая система: очки действий, очередь, цель, ИИ
// Куда вставлять прыжок и снаряд: docs/game-logic.md
// =============================================================
import { SPELLS, STATUSES, ELEMENTS } from './config.js';
import { createCreature } from './actors.js';
import { applySpellToTile, applyStatus, computeDamage, makeField, resolveSlam } from './physics.js';
import { footLift, JUMP_REACH } from './world.js';
import { buildJumpArcPath, jumpDurationMs, jumpHorizMeters, jumpSegmentClear } from './jumpReach.js';
import { MOVE_MS_PER_CELL } from './scale.js';
import { clampMicroInCell, MICRO } from './microgrid.js';

export class Combat {
  constructor(world, ui) {
    this.world = world;
    this.ui = ui;
    this.turn = 0;
    this.selectedSpell = null;
    this.jumpMode = false;
    this.pushMode = false;
    this.busy = false;
    this.log = [];
    this.over = false;
    this.outcome = null;
    this.audio = null;
    this._actionGen = 0;
    this._actionTimer = null;
  }

  cancelPendingAction() {
    this._actionGen += 1;
    if (this._actionTimer) { clearTimeout(this._actionTimer); this._actionTimer = null; }
  }

  _scheduleAfterAction(actor, ms) {
    this._actionGen += 1;
    const gen = this._actionGen;
    if (this._actionTimer) clearTimeout(this._actionTimer);
    const delay = Math.max(0, Math.min(ms, 1200));
    this._actionTimer = setTimeout(() => {
      if (gen !== this._actionGen) return;
      this._actionTimer = null;
      this.busy = false;
      this.afterAction(actor);
    }, delay);
    this._actionTimer.unref?.();
  }

  addLog(text, kind = '') {
    this.log.push({ text, kind, turn: this.turn });
    if (this.log.length > 120) this.log.shift();
    this.ui?.renderLog();
  }

  startTurn(actor) {
    if (actor.isPlayer) this.audio?.sfx('turn');
    if (actor.isPlayer) this._mpReset = false;
    if (!this._mpReset) { actor.mp = actor.maxMp; this._mpReset = true; }
    const dmg = actor.tickStatuses(1);
    for (const d of dmg) {
      this.addLog(`${actor.name} горит/отравлен (${d.dmg})`, 'tick');
      this.ui?.flashActor(actor, d.el);
    }
    actor.endTurn();
    actor.statuses.forEach((s, k) => {
      if (STATUSES[k]?.skip) {
        this.addLog(`${actor.name} в состоянии «${STATUSES[k].name}» — пропускает ход`, 'status');
        actor.skipTurn = true;
      }
    });
    this.resolveDeaths(null);
  }

  selectSpell(id) {
    if (this.busy || this.over) return;
    const actor = this.world.actors.find((a) => a.isPlayer);
    if (!actor) return;
    if (!actor.knowsSpell(id)) return;
    const spell = SPELLS[id];
    if (actor.mp < spell.mp) { this.ui?.toast('Недостаточно маны'); return; }
    this.cancelJump();
    this.selectedSpell = id;
    this.ui?.setTargeting(spell);
  }

  cancelSpell() { this.selectedSpell = null; this.ui?.setTargeting(null); }

  selectJump() {
    if (this.busy || this.over) return;
    this.cancelSpell();
    this.jumpMode = true;
    this.ui?.setJumpMode?.(true);
  }

  cancelJump() {
    this.jumpMode = false;
    this.ui?.setJumpMode?.(false);
  }

  toggleJump() {
    if (this.jumpMode) this.cancelJump();
    else this.selectJump();
    this.ui?.refresh();
  }

  selectPush() {
    if (this.busy || this.over) return;
    this.cancelSpell();
    this.pushMode = true;
  }

  cancelPush() {
    this.pushMode = false;
  }

  togglePush() {
    if (this.pushMode) this.cancelPush();
    else this.selectPush();
    this.ui?.refresh();
  }

  // fx, fy — дробная точка клика (уровень 2): точечная посадка при ходе,
  // точечный прицел зон у заклинаний.
  handleClick(x, y, fx, fy) {
    if (!this.world || this.busy || this.over) return;
    const actor = this.world.actors.find((a) => a.isPlayer);
    if (!actor) return;
    const tile = this.world.get(x, y);
    if (!tile) return;
    if (this.jumpMode) { this.clickJump(actor, x, y); return; }
    if (this.pushMode) { this.doPush(actor, x, y); return; }
    if (!this.selectedSpell) { this.clickMoveOrAttack(actor, x, y, fx, fy); return; }
    const spell = SPELLS[this.selectedSpell];
    if (actor.mp < spell.mp) { this.cancelSpell(); return; }
    this.castSpell(actor, spell, x, y, fx, fy);
  }

  dist(a, b) { return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)); }

  clickMoveOrAttack(actor, x, y, fx, fy) {
    const target = this.world.actorAt(x, y);
    if (target && !actor.isFriendlyTo(target) && this.dist(actor, target) <= actor.reach) { this.doAttack(actor, target); return; }
    const hop = this.dist(actor, { x, y });
    if (x === actor.x && y === actor.y) { this.doMove(actor, x, y, fx, fy); return; }
    // Зона хода (2.2): правило = клетка в метрах пути (Дейкстра); круг —
    // евклид от точки стояния. Прыжки ловятся веткой выше.
    const sp = actor.standPoint || { x: actor.x, y: actor.y };
    const zone = this.world.moveZone(actor.x, actor.y, actor.movePerAp, sp.x, sp.y);
    const inZone = zone.type === 'circle'
      ? Math.hypot((fx ?? x) - zone.cx, (fy ?? y) - zone.cy) <= zone.r + 1e-6
      : zone.res.dist.has(`${x},${y}`);
    if (inZone) this.doMove(actor, x, y, fx, fy);
    else this.ui?.toast('Слишком далеко');
  }

  clickJump(actor, x, y) {
    if (actor.ap <= 0) { this.ui?.toast('Нет действий'); return; }
    if (!jumpSegmentClear(this.world, actor, x, y)) { this.ui?.toast('На пути препятствие'); return; }
    if (!this.world.canJumpTo(actor, x, y)) { this.ui?.toast('Сюда нельзя прыгнуть'); return; }
    this.doJump(actor, x, y);
  }

  doAttack(actor, target) {
    actor.facing = actor.facingTo(target.x, target.y);
    const dmg = computeDamage(actor.attack + actor.str, 'physical', target, 1);
    target.takeDamage(dmg, { el: 'physical', source: 'attack', name: actor.name });
    this.audio?.sfx('hit');
    actor.anim.act = 1;
    this.ui?.flashActor(target, 'physical');
    this.ui?.floatDamage(target, dmg, 'physical');
    this.addLog(`${actor.name} бьёт ${target.name} — ${dmg}`, target.isDead ? 'kill' : 'hit');
    this._applyOnHitField(actor, target);
    this.spendAp(actor, 1);
    this.resolveDeaths(actor);
    this.afterAction(actor);
  }

  _applyOnHitField(actor, target) {
    const hitField = actor.onHitField || actor.templateData?.onHitField;
    if (!hitField) return;
    const { el, turns = 2, radius = 0 } = hitField;
    const tiles = radius > 0 ? this.world.tilesInRadius(target.x, target.y, radius) : [this.world.get(target.x, target.y)];
    const hitSpell = { id: 'elemental_hit', name: actor.name, element: el, power: 0.6, leavesField: el, fieldTurns: turns };
    this.applyShape(actor, hitSpell, tiles, { who: actor.isAlly ? 'player' : 'enemy' });
  }

  // fx, fy — дробная точка клика: непрерывная посадка в точку (уровень 2.1),
  // не в узел 3×3. ИИ без точки — в центр клетки (fx=x → mx=3x+1).
  doMove(actor, x, y, fx, fy) {
    const node = clampMicroInCell(x, y, fx ?? x, fy ?? y);
    if (x === actor.x && y === actor.y) {
      if (node.mx === actor.mx && node.my === actor.my) { this.ui?.toast('Уже на этом месте'); return; }
      actor.moveToMicro(node.mx, node.my, this.world, null);
      this.spendAp(actor, 1);
      this.addLog(`${actor.name} меняет позицию`, 'move');
      this.busy = true;
      this._scheduleAfterAction(actor, actor._moveMs || MOVE_MS_PER_CELL);
      return;
    }
    const path = this.world.findPath(actor.x, actor.y, x, y, actor);
    if (!path || path.length < 2) { this.ui?.toast('Нет пути'); return; }
    // Метры пути (2.2): сумма длин сегментов ≤ бюджет + запас 0.75 м на
    // посадку в дробную точку у края клетки.
    let pathM = 0;
    for (let i = 1; i < path.length; i++) pathM += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
    if (pathM > actor.movePerAp + 0.75) { this.ui?.toast('Слишком далеко'); return; }
    actor.moveToMicro(node.mx, node.my, this.world, path);
    this.spendAp(actor, 1);
    this.addLog(`${actor.name} перемещается`, 'move');
    this._applyFieldEffect(actor, this.world.get(x, y));
    this.resolveDeaths(null);
    if (actor.isDead || this.over) return;
    this.busy = true;
    this._scheduleAfterAction(actor, actor._moveMs || MOVE_MS_PER_CELL);
  }

  doJump(actor, x, y) {
    const fromZ = actor.z || 0;
    const land = footLift(this.world.get(x, y));
    const fx0 = actor.boardFx ?? actor.x;
    const fy0 = actor.boardFy ?? actor.y;
    const horiz = jumpHorizMeters(fx0, fy0, x, y);
    const arc = buildJumpArcPath(fx0, fy0, fromZ, x, y, land);
    actor.moveTo(x, y, this.world, arc);
    actor._moveMs = jumpDurationMs(horiz);
    actor.anim = actor.anim || {};
    actor.anim.jump = 1;
    this.spendAp(actor, 1);
    const down = land < fromZ - 0.05;
    this.addLog(down ? `${actor.name} спрыгивает` : `${actor.name} запрыгивает`, 'move');
    this.cancelJump();
    this._applyFieldEffect(actor, this.world.get(x, y));
    this.resolveDeaths(null);
    if (actor.isDead || this.over) return;
    this.busy = true;
    this._scheduleAfterAction(actor, actor._moveMs || MOVE_MS_PER_CELL);
  }

  // Толкнуть проп/актёра из соседней клетки (1 АП, как прыжок).
  doPush(actor, x, y) {
    if (actor.ap <= 0) { this.ui?.toast('Нет действий'); return; }
    const dx = Math.sign(x - actor.x);
    const dy = Math.sign(y - actor.y);
    if (dx === 0 && dy === 0) { this.ui?.toast('Себя не толкнуть'); return; }
    const tile = this.world.get(x, y);
    if (!tile) { this.ui?.toast('Вне поля'); return; }

    // Актёр на цели: отбрасывание + слэм об препятствие.
    const victim = this.world.actorAt(x, y);
    if (victim && !victim.isDead && victim !== actor) {
      const kr = victim.knockback(dx, dy, 1);
      if (kr.moved) victim.moveToMicro(kr.to.x * MICRO + 1, kr.to.y * MICRO + 1, this.world, null);
      const ctx = { world: this.world };
      const hits = resolveSlam(ctx, victim, kr);
      if (kr.moved || hits.length) {
        for (const h of hits) if (h.actor) h.actor.takeDamage(h.dmg, { el: 'physical', source: 'push', name: 'Толчок' });
        this.addLog(`${actor.name} отбросил ${victim.name}`, 'hit');
      } else {
        this.addLog(`${actor.name} толкнул ${victim.name}`, 'hit');
      }
      this.spendAp(actor, 1);
      this.cancelPush();
      this.resolveDeaths(actor);
      this.afterAction(actor);
      return;
    }

    // Проп: толчок через ядро.
    if (tile.tile?.solid && tile.tile?.destructible && tile.hp > 0) {
      const moved = this.world.pushDestructible(tile.x, tile.y, dx, dy, 1);
      if (moved) {
        this.addLog(`${actor.name} толкнул ${tile.tile.name}`, 'move');
        this.spendAp(actor, 1);
      } else this.ui?.toast('Проп не сдвинется');
    } else {
      this.ui?.toast('Ничего толкать тут нельзя');
    }
    this.cancelPush();
  }

  _applyFieldEffect(actor, tile) {
    if (!tile?.fields || actor.isDead) return;
    for (const f of tile.fields) {
      if (actor.isDead) break;
      if (f.el === 'fire' || f.el === 'lava') {
        const dmg = Math.max(1, Math.round(4 * (actor.armor ? 0.5 : 1)));
        actor.takeDamage(dmg, { el: 'fire', source: 'field', name: 'Горящее поле' });
        this.ui?.floatDamage(actor, dmg, 'fire');
        if (!actor.isDead) applyStatus(actor, 'burn', 1, 2);
      } else if (f.el === 'poison') { applyStatus(actor, 'poison', 1, 2); }
      else if (f.el === 'earth') { applyStatus(actor, 'slow', 1, 2); }
    }
  }

  castSpell(actor, spell, tx, ty, fx, fy) {
    const d = this.dist(actor, { x: tx, y: ty });
    if (d > spell.range) { this.ui?.toast(`Вне дальности (${spell.range})`); return; }
    if (spell.summon) {
      if (!this.world.canWalk(tx, ty) || this.world.actorAt(tx, ty)) { this.ui?.toast('Клетка занята или недоступна'); return; }
      const activeSummons = this.world.allActors().filter((a) => a.isSummon && a.ownerId === actor.id);
      if (activeSummons.length >= 2) { this.ui?.toast('Максимум 2 призванных элементаля'); return; }
    }
    actor.mp -= spell.mp;
    actor.facing = actor.facingTo(tx, ty);
    actor.anim.act = 1;
    this.audio?.spellSfx(spell);
    this.selectedSpell = null;
    this.ui?.setTargeting(null);
    this.busy = true;
    try {
      if (spell.summon) {
        const summon = createCreature(spell.summon, tx, ty, { team: actor.team, isAlly: actor.isPlayer || actor.isAlly, ownerId: actor.id });
        summon.world = this.world;
        this.world.addActor(summon);
        this.ui?.castEffect(actor, spell, tx, ty, [this.world.get(tx, ty)]);
        this.addLog(`${actor.name} призывает: ${summon.name}`, 'spell');
        this.spendAp(actor, spell.ap);
        return;
      }
      if (spell.element === 'air' && this.world.setWindFromCast) {
        const wind = this.world.setWindFromCast(actor.x, actor.y, tx, ty);
        this.addLog(`Ветер сменился: ${wind.name} ${wind.arrow}`, 'effect');
      }
      const tiles = this.shapeTiles(actor, spell, tx, ty, fx, fy);
      const applied = this.deliverSpell(actor, spell, tiles, { who: actor.isPlayer ? 'player' : 'enemy' });
      const totalDmg = applied.totalDmg;
      try { this.ui?.castEffect(actor, spell, tx, ty, tiles); } catch (err) { console.error(err); }
      this.resolveDeaths(actor);
      this.addLog(spell.power > 0 ? `${actor.name} применяет ${spell.name}${totalDmg ? ` (${totalDmg})` : ''}` : `${actor.name} применяет ${spell.name}`, 'spell');
      this.spendAp(actor, spell.ap);
    } finally { this.cancelPendingAction(); this.busy = false; this.afterAction(actor); }
  }

  applyNpcSpell(actor, spell, tx, ty, fx, fy) {
    const tiles = this.shapeTiles(actor, spell, tx, ty, fx, fy);
    actor.mp = Math.max(0, actor.mp - spell.mp);
    actor.facing = actor.facingTo(tx, ty);
    actor.anim.act = 1;
    this.audio?.spellSfx(spell);
    const applied = this.deliverSpell(actor, spell, tiles, { who: 'enemy' });
    this.ui?.castEffect(actor, spell, tx, ty, tiles);
    this.resolveDeaths(actor);
    const totalDmg = applied.totalDmg;
    this.addLog(spell.power > 0 ? `${actor.name} применяет ${spell.name}${totalDmg ? ` (${totalDmg})` : ''}` : `${actor.name} применяет ${spell.name}`, 'spell');
  }

  deliverSpell(actor, spell, tiles, opts) {
    if (spell.delivery === 'projectile') return this.deliverProjectile(actor, spell, tiles, opts);
    return this.applyShape(actor, spell, tiles, opts);
  }

  deliverProjectile(actor, spell, tiles, opts) {
    const path = tiles.filter((t) => t && (t.x !== actor.x || t.y !== actor.y));
    let hitIndex = -1;
    for (let i = 0; i < path.length; i++) {
      const t = path[i];
      const obscured = (t.fields?.some((f) => f.obscure) || !!t.field?.obscure) && !spell.pierceObscure;
      const someone = this.world.actorsAt(t.x, t.y).some((a) => a !== actor && !a.isDead);
      const blocked = !t.destroyed && !!t.tile?.solid;
      if (obscured || someone || blocked) { hitIndex = i; break; }
    }
    const end = hitIndex >= 0 ? hitIndex : path.length - 1;
    const hit = hitIndex >= 0 ? path[hitIndex] : null;
    const applied = hit ? this.applyShape(actor, spell, [hit], opts) : { totalDmg: 0, combo: null, slammed: false };
    const effects = this.ui?.effects;
    if (hit && Array.isArray(effects) && end >= 0) {
      const color = ELEMENTS[spell.element]?.color || '#e8e8e8';
      const targetTile = path[end];
      const fx = { kind: 'shot', x: actor.x, y: actor.y, z: 0.55 + (actor.z || 0), color, life: 1, hold: true, tx: targetTile.x, ty: targetTile.y };
      effects.push(fx);
      let i = 0;
      const timer = setInterval(() => {
        const t = path[Math.min(i, end)];
        fx.x = t.x; fx.y = t.y; fx.z = 0.55 + (actor.z || 0);
        i += 1;
        if (i > end) { fx.hold = false; clearInterval(timer); }
      }, 70);
      timer.unref?.();
    }
    return applied;
  }

  // fx, fy — дробная точка клика (уровень 2): зоны таргетируются в точку.
  shapeTiles(actor, spell, tx, ty, fx, fy) {
    const px = fx ?? tx;
    const py = fy ?? ty;
    switch (spell.shape) {
      case 'self': return [this.world.get(actor.x, actor.y)];
      case 'point': return [this.world.get(tx, ty)];
      case 'zone': return this.world.tilesInRadiusAt(px, py, spell.radius ?? 1);
      case 'line': return this.world.lineTiles(actor.x, actor.y, tx, ty).slice(0, spell.length ?? 99);
      case 'cone': return this.world.coneTiles(actor.x, actor.y, actor.facingTo(tx, ty), spell.angle ?? 90, spell.range ?? 4);
      default: return [this.world.get(tx, ty)];
    }
  }

  spendAp(actor, amount) { actor.ap = Math.max(0, actor.ap - amount); actor.lastAction = 'action'; }

  afterAction(actor) {
    if (this.suppressTurnEnd) return;
    if (this.busy) return;
    if (!actor?.isPlayer) { this.ui?.refresh?.(); return; }
    if (actor.ap <= 0 || actor.skipTurn) { actor.skipTurn = false; this.ui?.endPlayerTurn?.(); return; }
    this.ui?.refresh?.();
  }

  resolveDeaths(killer) {
    if (!this.world) return;
    let enemyDied = false;
    const player = this.world.actors.find((x) => x.isPlayer && !x.isDead);
    for (const a of this.world.actors.filter((x) => x.justDied)) {
      a.justDied = false;
      if (a.team === 'enemy') enemyDied = true;
      if (!a.isPlayer) {
        const xpHolder = killer && killer.isPlayer ? killer : (killer?.isAlly ? player : null);
        if (a.team === 'enemy' && xpHolder && !xpHolder.isDead) {
          const xp = a.templateData?.xp ?? 10;
          if (xp > 0) { const leveled = xpHolder.gainXp(xp); if (leveled) this.audio?.sfx('levelup'); this.addLog(`${xpHolder.name} получает ${xp} опыта за ${a.name}`, 'xp'); }
        }
        this.audio?.sfx('death');
        this.onEnemyDeath(a);
        this.ui?.onActorDeath?.(a);
      }
      this.world.removeActor(a);
    }
    this._syncOutcome(enemyDied);
  }

  _syncOutcome(enemyDied) {
    if (this.over || !this.world) return;
    const player = this.world.actors.find((a) => a.isPlayer && !a.isDead);
    if (!player) { this.over = true; this.outcome = 'defeat'; }
    else if (enemyDied && !this.world.actors.some((a) => a.team === 'enemy' && !a.isDead)) { this.over = true; this.outcome = 'victory'; }
    if (this.over) this.onOutcome?.(this.outcome);
  }

  onEnemyDeath(a) {
    if (a.templateData?.onDeath?.field) {
      const { field, radius = 1 } = a.templateData.onDeath;
      for (const t of this.world.tilesInRadius(a.x, a.y, radius)) {
        if (!this.world.isSolid(t.x, t.y)) this.world.setField(t, makeField(field, 3, 1));
      }
      const how = a.isSummon ? 'рассыпается и оставляет стихию' : 'разрывается, оставляя стихию';
      this.addLog(`${a.name} ${how}`, 'effect');
    }
  }

  async allyTurn(actor) {
    if (actor.isDead || actor.skipTurn) { actor.skipTurn = false; actor.ap = 2; return; }
    actor.ap = 2;
    const target = this.world.nearestActor(actor.x, actor.y, (a) => a.team === 'enemy' && !a.isDead, 99);
    if (!target) { actor.ap = 0; return; }
    const d = this.dist(actor, target);
    if (d <= actor.reach) {
      this.suppressTurnEnd = true; this.doAttack(actor, target); this.suppressTurnEnd = false;
      await this.wait(MOVE_MS_PER_CELL);
    } else {
      const step = this.stepTowards(actor, target);
      if (step) {
        const path = this.world.findPath(actor.x, actor.y, step.x, step.y, actor);
        actor.moveTo(step.x, step.y, this.world, path);
        this.addLog(`${actor.name} движется к врагу`, 'move');
        await this.wait(actor._moveMs || MOVE_MS_PER_CELL);
        actor.ap -= 1;
        if (this.dist(actor, target) <= actor.reach && actor.ap > 0) {
          this.suppressTurnEnd = true; this.doAttack(actor, target); this.suppressTurnEnd = false;
          await this.wait(MOVE_MS_PER_CELL);
        }
      }
    }
    actor.ap = 0;
  }

  enemyTurn(actor) {
    if (actor.isDead || actor.skipTurn) { actor.skipTurn = false; actor.ap = 3; return Promise.resolve(); }
    actor.ap = 3;
    const player = this.world.actors.find((a) => a.isPlayer);
    if (!player || player.isDead) { this.over = true; return Promise.resolve(); }
    const target = this.world.nearestActor(actor.x, actor.y, (a) => a.team === 'player' && !a.isDead, 99) || player;
    return this.aiAct(actor, target).then(() => { actor.ap = 0; });
  }

  async aiAct(actor, target) {
    const d = this.dist(actor, target);
    for (const sid of actor.spells || []) {
      const spell = SPELLS[sid];
      if (!spell || actor.mp < spell.mp) continue;
      if (d <= spell.range && spell.shape !== 'self') {
        const aim = this.pickSpellTarget(actor, target, spell);
        if (aim) {
          const shape = this.shapeTiles(actor, spell, aim.x, aim.y).filter(Boolean);
          const hitsOwn = shape.some((t) => this.world.actorsAt(t.x, t.y).some((a) => a !== actor && a.isFriendlyTo(actor)));
          if (hitsOwn) continue;
          const { x, y } = aim;
          actor.mp -= spell.mp;
          actor.facing = actor.facingTo(x, y);
          this.suppressTurnEnd = true;
          const tiles = this.shapeTiles(actor, spell, x, y);
          this.deliverSpell(actor, spell, tiles, { who: 'enemy' });
          this.ui?.castEffect(actor, spell, x, y, tiles);
          this.addLog(`${actor.name} колдует ${spell.name}`, 'spell');
          this.suppressTurnEnd = false;
          actor.ap -= spell.ap;
          await this.wait(340);
          this.resolveDeaths(actor);
          break;
        }
      }
    }
    if (d <= actor.reach && actor.ap > 0 && !target.isDead) {
      const dmg = computeDamage(actor.attack + actor.str, 'physical', target, 1);
      target.takeDamage(dmg, { el: 'physical', source: 'attack', name: actor.name });
      actor.facing = actor.facingTo(target.x, target.y);
      this.ui?.flashActor(target, 'physical');
      this.ui?.floatDamage(target, dmg, 'physical');
      this.addLog(`${actor.name} бьёт ${target.name} — ${dmg}`, target.isDead ? 'kill' : 'hit');
      actor.ap -= 1;
      await this.wait(260);
      this.resolveDeaths(actor);
      if (target.isPlayer && target.isDead) { this.over = true; return; }
    }
    if (actor.ap > 0) {
      const step = this.stepTowards(actor, target);
      if (step) {
        const path = this.world.findPath(actor.x, actor.y, step.x, step.y, actor);
        actor.moveTo(step.x, step.y, this.world, path);
        this.addLog(`${actor.name} приближается`, 'move');
        await this.wait(actor._moveMs || MOVE_MS_PER_CELL);
        actor.ap -= 1;
      }
    }
  }

  pickSpellTarget(actor, player, spell) { return { x: player.x, y: player.y }; }

  applyShape(actor, spell, tiles, { who = 'player' } = {}) {
    let totalDmg = 0; let combo = null; let comboUsed = false;
    let sceneObjectsDirty = false; let slammed = false; let slamRemaining = 0; let movedActors = false;
    for (const t of tiles) {
      if (!t) continue;
      if (spell.shape === 'line' && (t.fields?.some((f) => f.obscure) || !!t.field?.obscure) && !spell.pierceObscure) break;
      const res = applySpellToTile({ world: this.world, combat: this, origin: { x: actor.x, y: actor.y }, originFacing: actor.facing }, spell, t, t.field, spell.power, { allowCombo: !comboUsed });
      if (res.combo && !comboUsed) {
        comboUsed = true; combo = res.combo;
        const text = who === 'enemy' ? `${actor.name} вызывает комбинацию: ${res.combo.name}` : `Комбинация: ${res.combo.name}`;
        this.addLog(text, 'combo');
        this.ui?.flashCombo(t.x, t.y, res.combo.color);
        this.audio?.sfx(res.combo.explode ? 'explosion' : 'combo');
        this.audio?.voice(res.combo.explode ? 'explosion' : 'combo');
      }
      totalDmg += res.damage.reduce((s, hit) => s + hit.dmg, 0);
      for (const hit of res.damage) this.ui?.floatDamage(hit.actor, hit.dmg, hit.el);
      res.statuses.forEach((s) => this.ui?.flashStatus(s.actor, s.status));
      if (res.slammed) slammed = true;
      if (res.slamRemaining) slamRemaining = Math.max(slamRemaining, res.slamRemaining);
      if (res.pushed?.length) movedActors = true;
      t.flash = 1;
      if (res.pushedTile?.oid) this.ui?.view?.startPropPush?.(res.pushedTile);
      else if (res.pushedTile || res.brokenTile) sceneObjectsDirty = true;
    }
    if (sceneObjectsDirty) this.ui?.view?._rebuildObjects?.();
    return { totalDmg, combo, slammed, slamRemaining, movedActors };
  }

  stepTowards(actor, target) {
    const path = this.world.findPath(actor.x, actor.y, target.x, target.y, actor);
    if (path && path.length >= 2) {
      const next = path[1];
      if (this.world.actorAt(next.x, next.y)) return null;
      return next;
    }
    const dirs = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
    let best = null;
    let bestD = Math.hypot(actor.x - target.x, actor.y - target.y);
    for (const [dx, dy] of dirs) {
      const nx = actor.x + dx, ny = actor.y + dy;
      if (dx && dy) {
        if (!this.world.canWalk(actor.x + dx, actor.y) || this.world.actorAt(actor.x + dx, actor.y)) continue;
        if (!this.world.canWalk(actor.x, actor.y + dy) || this.world.actorAt(actor.x, actor.y + dy)) continue;
      }
      if (!this.world.canWalk(nx, ny) || this.world.actorAt(nx, ny)) continue;
      const d = Math.hypot(nx - target.x, ny - target.y);
      if (d < bestD) { bestD = d; best = { x: nx, y: ny }; }
    }
    return best;
  }

  wait(ms) { return new Promise((r) => setTimeout(r, ms)); }
}
