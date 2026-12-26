// =============================================================
// DivOS — физическая/элементальная система
// Поля (fields) на клетках, их взаимодействие, комбо, урон по обстоятельствам
// =============================================================
import { COMBOS, getCombo, ELEMENTS, STATUSES, SLAM } from './config.js';

// Поле на клетке: { el, turns, power, ...флаги комбо }
// power — накопленная «зарядка» (для однородного наложения одного заклинания за другим)
// flags — долгие эффекты комбо: obscure, fireBoost, slow, dot
export function makeField(el, turns = 3, power = 1, flags = {}) {
  return { el, turns, power, ...flags };
}

// Флаги комбо, которые нужно перенести на созданное поле
function comboFlags(combo) {
  const f = {};
  if (combo.obscure) f.obscure = true;
  if (combo.fireBoost) f.fireBoost = true;
  if (combo.slow) f.slow = true;
  if (combo.dot) f.dot = combo.dot;
  if (combo.lava) f.lava = true;
  return f;
}

// Сжигание стауса в конце раунда (применение DoT)
export function tickStatuses(actor, dt = 1) {
  if (!actor.statuses) return [];
  const out = [];
  for (const key of [...actor.statuses.keys()]) {
    const st = STATUSES[key];
    if (!st) continue;
    if (st.tick) {
      const dmg = Math.max(1, Math.round(actor.maxHp * st.dmg * actor.statusPower(key)));
      if (typeof actor.takeDamage === 'function') {
        actor.takeDamage(dmg, { el: st.el, source: 'status', name: st.name });
      } else {
        actor.hp = Math.max(0, actor.hp - dmg);
      }
      if (!actor.godMode) {
        out.push({ actor, dmg, el: st.el, kind: 'tick', name: st.name });
      }
    }
    if (actor.isDead || actor.hp <= 0) break;
  }
  return out;
}

// Применяем состояние к актору
export function applyStatus(actor, key, power = 1, turns = 2) {
  if (!STATUSES[key]) return;
  if (actor.statuses.has(key)) {
    const prev = actor.statuses.get(key);
    actor.statuses.set(key, { turns: Math.max(prev.turns, turns), power: Math.max(prev.power, power) });
  } else {
    actor.statuses.set(key, { turns, power });
  }
}

// ---- Расчёт урона с учётом брони и множителей ----------------
// base: число, el: стихия (может быть null для физического)
// target: actor или объект с armor / maxHp
// mul: дополнительный множитель (от комбо, стекания и т.д.)
export function computeDamage(base, el, target, mul = 1) {
  let dmg = base * mul;
  // Элементальность: некоторые существа уязвимы
  const vuln = target.vulnerability?.[el] || 0;
  const resist = target.resistance?.[el] || 0;
  dmg *= (1 + vuln - resist);
  // Броня снижает физический и немагический урон
  const armor = target.armor || 0;
  if (el === 'physical' || el === 'arcane') {
    dmg = Math.max(1, dmg - armor * 0.6);
  } else {
    dmg = Math.max(1, dmg - armor * 0.25);
  }
  return Math.max(1, Math.round(dmg));
}

// ---- Слэм: удар об препятствие при отбрасывании --------------
// result — объект, который вернул actor.knockback. Урон растёт от
// «непройденного» импульса: врезался в стену сразу (0 клеток пути) =
// жёстче, чем затормозил на второй клетке. Универсально для ВСЕХ толчков
// (телекинез, взрыв, вихрь). Возвращает массив хитов для всплывающих цифр.
//  - актёр, врезавшийся в стену/ящик/актёра, получает урон;
//  - удар о другого актёра бьёт обоих;
//  - удар о хрупкий предмет (ящик/бочка) повреждает сам предмет
//    (можно «пробить укрытие» телом врага);
//  - жёсткий слэм (остаток импульса >= STUN_MIN_REMAINING) накладывает стан —
//    превращает слэм в тактику контроля, а не только в урон.
export function resolveSlam(ctx, actor, result) {
  if (!result) return [];
  // Свободный полёт (препятствий на пути не было): актёра должно сбивать
  // с ног и перекатывать в новую клетку. Урона нет — весь импульс ушел
  // в полёт; рагдолл отыгрывает взлёт/кувырок/приземление (view3d).
  if (!result.blockedBy) {
    if (result.moved && actor.anim && !actor.isDead && !actor.godMode) {
      const kd = result.dir || { x: 0, y: 0 };
      const hasDir = kd.x !== 0 || kd.y !== 0;
      actor.anim.ragdoll = {
        dir: hasDir ? { x: kd.x, y: kd.y } : { x: 0, y: 1 },
        remaining: Math.max(1, result.impact ?? ((result.requested ?? 1) - (result.steps ?? 0))),
        from: { x: result.from?.x ?? actor.x, y: result.from?.y ?? actor.y },
        to: { x: result.to?.x ?? actor.x, y: result.to?.y ?? actor.y },
        obstacle: null,
        flight: true, // полёт без препятствия: дуга повыше, кувырок мягче
      };
    }
    return [];
  }
  const world = ctx.world;
  // Импульс в клеточных единицах: микро-сдвиг внутри клетки перед стеной не сжигает его.
  const remaining = Math.max(1, result.impact ?? (result.requested - result.steps));
  const base = remaining * SLAM.DMG_PER_CELL;
  const mul = ctx.slamMul ?? 1;
  const hits = [];

  const slamActor = (a) => {
    if (!a || a.isDead || a.godMode) return;
    const dmg = computeDamage(base, 'physical', a, mul);
    a.takeDamage(dmg, { el: 'physical', source: 'slam', name: 'Удар об препятствие' });
    a.anim = a.anim || {};
    a.anim.slam = 1;
    hits.push({ actor: a, dmg, el: 'physical', slam: true });
    if (remaining >= SLAM.STUN_MIN_REMAINING) applyStatus(a, 'stun', 1, 1);
  };

  // Тот, кого отбросило, бьётся об препятствие.
  slamActor(actor);

  // Само препятствие реагирует на удар.
  const ob = result.obstacle;

  // Ragdoll-пайлоад для view3d (гибрид C «hit-react»): физика берёт позу
  // актёра только на время слэма, потом плавный возврат в idle.
  // dir/remaining задают импульс; obstacle — клетка препятствия (статик-бокс).
  if (actor.anim) {
    const kd = result.dir || { x: 0, y: 0 };
    const hasDir = kd.x !== 0 || kd.y !== 0;
    actor.anim.ragdoll = {
      // Ноль компоненты легитимен (чисто горизонтальный толчок) — дефолт
      // только для вектора (0,0), когда направление неизвестно вовсе.
      dir: hasDir ? { x: kd.x, y: kd.y } : { x: 0, y: 1 },
      remaining,
      from: { x: result.from?.x ?? actor.x, y: result.from?.y ?? actor.y },
      to: { x: result.to?.x ?? actor.x, y: result.to?.y ?? actor.y },
      obstacle: ob && !ob.actor ? { x: ob.x, y: ob.y } : null,
    };
  }

  if (ob?.actor && ob.actor !== actor) {
    slamActor(ob.actor); // удар о другого актёра — страдают оба
  } else if (ob?.tile?.destructible) {
    world.damageTile(ob.x, ob.y, remaining * SLAM.TILE_DMG_PER_CELL); // повреждаем укрытие
  }
  return hits;
}

// ---- Запуск комбинации на клетке ---------------------------
// ctx: { world, combat, origin:{x,y}, radius, dmgMul, power, log }
// Клетка уже содержит поле `existing` (стихию, с которой взаимодействует заклинание)
export function resolveCombo(ctx, tile, existing, spellEl, spellPower, extraMul = 1) {
  const combo = getCombo(spellEl, existing);
  if (!combo) return null;

  const world = ctx.world;
  const cx = tile.x, cy = tile.y;
  const radius = combo.aoe ?? 0;

  // Источник заклинания (кто кастил) — его не бьём в своей зоне
  const isOrigin = (a) => ctx.origin && a.x === ctx.origin.x && a.y === ctx.origin.y;

  // Зона поражения комбо
  const zone = world.tilesInRadius(cx, cy, radius);
  const dmgBase = combo.dmg ? combo.dmg.mul * spellPower * 2 : 0;

  // Применяем урон всем в зоне
  const hits = [];
  if (dmgBase > 0) {
    for (const t of zone) {
      for (const a of world.actorsAt(t.x, t.y)) {
        if (a.isDead || isOrigin(a)) continue;
        // fireBoost: огонь в паре бьёт в два раза сильнее —
        // множитель по огненному урону комбо, а не по запускающей стихии
        const mul = combo.fireBoost && combo.dmg?.el === 'fire' ? 2 : 1;
        const dmg = computeDamage(dmgBase, combo.dmg.el, a, mul * extraMul);
        a.takeDamage(dmg, { el: combo.dmg.el, source: 'combo', name: combo.name });
        hits.push({ actor: a, dmg, el: combo.dmg.el });
      }
    }
  }

  // Специфичные эффекты комбо
  if (combo.explode) {
    // Взрыв ломает хрупкие предметы в зоне
    for (const t of zone) {
      if (t.tile?.destructible) world.damageTile(t.x, t.y, 2.5 * spellPower);
    }
  }
  if (combo.chain && spellEl === 'electricity' && existing === 'water') {
    // Цепная молния: бьём ближайших врагов от точки
    hits.push(...chainLightning(ctx, cx, cy, combo.chain, spellPower));
  }
  // Актёров в зоне собираем один раз — иначе после первого knockback
  // враг может оказаться на другой клетке зоны и получить отбрасывание вторично
  const zoneActors = [];
  let slammed = false;
  for (const t of zone) {
    for (const a of world.actorsAt(t.x, t.y)) {
      if (!a.isDead && !isOrigin(a) && !zoneActors.includes(a)) zoneActors.push(a);
    }
  }
  if (combo.explode) {
    // Отбрасывание при взрыве
    for (const a of zoneActors) {
      const kr = a.knockback(dxSign(a.x - cx), dySign(a.y - cy), 1);
      const slamHits = resolveSlam(ctx, a, kr);
      if (slamHits.length) { slammed = true; hits.push(...slamHits); }
    }
  }
  // Отбрасывание: взрыв уже отбросил в своём блоке — не дублируем
  if (combo.push && !combo.explode) {
    for (const a of zoneActors) {
      const kr = a.knockback(dxSign(a.x - cx), dySign(a.y - cy), 1);
      const slamHits = resolveSlam(ctx, a, kr);
      if (slamHits.length) { slammed = true; hits.push(...slamHits); }
    }
  }
  // Станы от комбо
  if (combo.statuses) {
    for (const t of zone) {
      for (const a of world.actorsAt(t.x, t.y)) {
        if (a.isDead || isOrigin(a)) continue;
        for (const s of combo.statuses) {
          if (s === 'freeze' && Math.random() > (combo.freeze ?? 0.4)) continue;
          applyStatus(a, s, 1, 2);
        }
      }
    }
  }
  // Создание постоянного поля (например, лава/пар/грязь) —
  // с долгими эффектами комбо (obscure, fireBoost, slow, dot)
  if (combo.field) {
    const flags = comboFlags(combo);
    for (const t of zone) world.setField(t, makeField(combo.field, 4, 1, flags));
  }

  // Флаги комбо, которые не описаны в statuses:
  // slow — замедление (грязь, паровой лёд), dot — горение/яд (лава, токсичное облако)
  if (combo.slow) {
    for (const a of zoneActors) {
      if (!a.isDead) { applyStatus(a, 'slow', 1, 3); hits.push({ actor: a, dmg: 0, el: null, status: 'slow' }); }
    }
  }
  if (combo.dot && !(combo.statuses || []).includes(combo.dot)) {
    for (const a of zoneActors) {
      if (!a.isDead) { applyStatus(a, combo.dot, 1, 3); hits.push({ actor: a, dmg: 0, el: null, status: combo.dot }); }
    }
  }

  return { combo, hits, zone, slammed };
}

// Цепная молния — вспомогательная функция.
// Дружественный огонь для цепи выключен: разряд прыгает только по врагам
// кастера (по команде источника из ctx.origin), своих не задевает.
function chainLightning(ctx, x, y, count, power) {
  const world = ctx.world;
  const hits = [];
  const caster = ctx.origin ? world.actorAt(ctx.origin.x, ctx.origin.y) : null;
  const hostileToCaster = (a) => !caster || !a.isFriendlyTo(caster);
  let from = { x, y };
  let remaining = count;
  const used = new Set();
  while (remaining-- > 0) {
    const target = world.nearestActor(from.x, from.y,
      (a) => !a.isDead && !used.has(a.id) && hostileToCaster(a), 8);
    if (!target) break;
    used.add(target.id);
    const dmg = computeDamage(power * 1.8, 'electricity', target, 1);
    target.takeDamage(dmg, { el: 'electricity', source: 'chain', name: 'Цепная молния' });
    hits.push({ actor: target, dmg, el: 'electricity', chain: true });
    from = { x: target.x, y: target.y };
  }
  return hits;
}

function dxSign(v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }
function dySign(v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }

const FACING_DIRS = [
  [0, -1], [1, -1], [1, 0], [1, 1],
  [0, 1], [-1, 1], [-1, 0], [-1, -1],
];

/** Направление толчка от кастера к целевой клетке (не от клетки к актёру на ней). */
function pushDirection(ctx, tile) {
  const ox = ctx.origin?.x ?? tile.x;
  const oy = ctx.origin?.y ?? tile.y;
  let dx = dxSign(tile.x - ox);
  let dy = dySign(tile.y - oy);
  if (dx === 0 && dy === 0 && ctx.originFacing != null) {
    const f = ((ctx.originFacing % 8) + 8) % 8;
    [dx, dy] = FACING_DIRS[f] || [0, 1];
  }
  if (dx === 0 && dy === 0) dy = 1;
  return { dx, dy };
}

// ---- Наложение заклинания на клетку -------------------------
// spell: объект из SPELLS, tile: клетка, field: существующее поле на клетке
// (legacy-аргумент; набор полей tile.fields имеет приоритет — вода+гравитация
// живут вместе, комбо ищет по любому полю набора).
export function applySpellToTile(ctx, spell, tile, field, power, opts = {}) {
  const world = ctx.world;
  const el = spell.element;
  const result = {
    combo: null, damage: [], statuses: [], field: null, pushed: [], slammed: false, slamRemaining: 0,
  };
  const allowCombo = opts.allowCombo !== false;
  const fields = tile?.fields || (field ? [field] : null);
  // Пар уже лежит: следующий огонь бьёт вдвое и не запускает комбо заново.
  const boost = !!((field?.fireBoost && el === 'fire') || fields?.some((f) => f.fireBoost && el === 'fire'));
  let comboField = null;
  if (fields) {
    for (const f of fields) {
      if (f.el && f.el !== el) { comboField = f; break; }
    }
  }

  // 1) Если на клетке уже есть поле другого элемента — ищем комбо
  if (allowCombo && !boost && comboField) {
    const comboRes = resolveCombo(ctx, tile, comboField.el, el, power, 1);
    if (comboRes) {
      result.combo = comboRes.combo;
      result.damage = comboRes.hits;
      result.slammed = result.slammed || comboRes.slammed;
      return result;
    }
  }

  // 2) Обычное наложение: урон по клетке и создание/усиление поля
  const mul = boost ? 2 : 1;
  if (spell.power > 0) {
    const baseDmg = spell.power * power * mul;
    const isOrigin = (a) => ctx.origin && a.x === ctx.origin.x && a.y === ctx.origin.y;
    for (const a of world.actorsAt(tile.x, tile.y)) {
      if (a.isDead || isOrigin(a)) continue;
      const dmg = computeDamage(baseDmg, el, a, 1);
      a.takeDamage(dmg, { el, source: spell.id, name: spell.name });
      result.damage.push({ actor: a, dmg, el });
      if (spell.statuses) {
        for (const s of spell.statuses) {
          if (s === 'freeze' && Math.random() > 0.45) continue;
          applyStatus(a, s, 1, 2);
          result.statuses.push({ actor: a, status: s });
        }
      }
    }
  }

  // 2b) Заклинания разрушают хрупкие предметы (ящики, бочки, мосты)
  if (spell.power > 0 && tile.tile?.destructible) {
    const broken = world.damageTile(tile.x, tile.y, spell.power * power * mul * 0.8);
    if (broken) result.brokenTile = true;
  }

  // 3) Постоянное поле (вода, нефть, огонь, яд...): набор — существующая
  // стихия усиливается, новая ДОБАВЛЯЕТСЯ (вода + гравитация вместе).
  if (spell.leavesField) {
    const turns = spell.fieldTurns ?? 3;
    const same = world.fieldOf?.(tile, spell.leavesField) || (field && field.el === spell.leavesField ? field : null);
    if (same) {
      // Усиление: увеличиваем срок и заряд
      same.turns = Math.max(same.turns, turns);
      same.power += 1;
      result.field = { el: same.el, upgraded: true };
    } else {
      world.setField(tile, makeField(spell.leavesField, turns, 1));
      result.field = { el: spell.leavesField, new: true };
    }
  }

  // 4) Специфические эффекты заклинаний
  if (spell.push) {
    const isOrigin = (a) => ctx.origin && a.x === ctx.origin.x && a.y === ctx.origin.y;
    const { dx, dy } = pushDirection(ctx, tile);
    const steps = spell.pushForce ?? 1;
    for (const a of world.actorsAt(tile.x, tile.y)) {
      if (a.isDead || isOrigin(a)) continue;
      const kr = a.knockback(dx, dy, steps);
      if (kr.moved) result.pushed.push(a);
      const hits = resolveSlam(ctx, a, kr); // слэм: удар об препятствие
      if (hits.length) {
        result.slammed = true;
        const rem = Math.max(1, kr.impact ?? (kr.requested - (kr.steps || 0)));
        result.slamRemaining = Math.max(result.slamRemaining, rem);
        for (const h of hits) if (h.actor) result.damage.push(h);
      }
    }
    if (tile.tile?.solid && tile.tile?.destructible) {
      const moved = world.pushDestructible(tile.x, tile.y, dx, dy, steps);
      if (moved) result.pushedTile = moved;
    }
  }

  return result;
}
