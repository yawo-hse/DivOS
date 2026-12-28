// @ts-check
// =============================================================
// DivOS — одноразовые события и звук моста: C#-ядро шлёт DTO
// (FxDto/CDto/ShotDto/…), здесь они становятся записями ui.effects /
// ui.floats и вызовами SoundEngine. Правил и состояния мира нет.
// =============================================================
// Контекст сессии задаёт мост: getUi/getAudio/getActor("id").
let _ctx = {
  /** @returns {any} */ getUi: () => null,
  /** @returns {any} */ getAudio: () => null,
  /** @param {number|string} _id @returns {any} */ getActor: (_id) => null,
};

/** @param {any} ctx */
export function attachFxContext(ctx) {
  _ctx = { ..._ctx, ...ctx };
}

// ---- Одноразовые события (state() пуш) -----------------------

export function fx(/** @type {any} */ f) {
  const ui = _ctx.getUi();
  if (!ui) return;
  const life = f.life ?? 1;
  const kind = f.kind;
  if (kind === 'flash' || kind === 'status') {
    const actor = _ctx.getActor(f.actorId);
    if (actor) ui.effects.push({ kind, actor, x: actor.x, y: actor.y, el: f.el || 'physical', life });
    return;
  }
  switch (kind) {
    case 'beam':
      // PR10: дробные точки геометрии каста + высоты (z/tz; null — по умолчанию вида).
      ui.effects.push({ kind, x: f.x, y: f.y, z: f.z ?? undefined, tx: f.tx, ty: f.ty, tz: f.tz ?? undefined, color: f.color || '#fff', life });
      break;
    case 'burst':
      ui.effects.push({ kind, x: f.x, y: f.y, z: f.z ?? undefined, color: f.color || '#fff', radius: f.radius || 1, life });
      break;
    case 'death':
      ui.effects.push({ kind, x: f.x, y: f.y, color: f.color || '#fff', life });
      break;
  }
}

export function combo(/** @type {number} */ x, /** @type {number} */ y, /** @type {string} */ color) {
  const ui = _ctx.getUi();
  if (!ui) return;
  ui.comboFlash.push({ x, y, color: color || '#fff', life: 1 });
  ui.effects.push({ kind: 'boom', x, y, color: color || '#fff', life: 1 });
}

export function float(/** @type {any} */ f) {
  const ui = _ctx.getUi();
  if (!ui) return;
  ui.floats.push({
    id: ++ui._floatSeq,
    x: f.x, y: f.y, rise: f.rise ?? 0.15,
    text: f.text, el: f.el || 'physical', life: 1,
  });
}

// Снаряд (метательный нож): летит по отрезку, потом гаснет.
// Урон уже применён в C# — это чистая анимация.
export function shot(/** @type {any} */ s) {
  const ui = _ctx.getUi();
  if (!ui) return;
  // PR10: от точки стояния кастера (fromZ — его высота + грудь) к точке
  // удара геометрии (toZ — рельеф в точке); без высот — прежние 0.55.
  const z0 = Number.isFinite(s.fromZ) ? s.fromZ : 0.55;
  const z1 = Number.isFinite(s.toZ) ? s.toZ : z0;
  const fxObj = {
    kind: 'shot', x: s.fromX, y: s.fromY, z: z0,
    color: s.color || '#e8e8e8', el: s.el || 'physical', life: 1, hold: true,
    tx: s.toX, ty: s.toY, tz: z1,
  };
  ui.effects.push(fxObj);
  const dist = Math.max(Math.abs(s.toX - s.fromX), Math.abs(s.toY - s.fromY), 1);
  const steps = Math.max(6, Math.min(18, Math.round(dist * 2)));
  let i = 0;
  const timer = setInterval(() => {
    i += 1;
    fxObj.x = s.fromX + (s.toX - s.fromX) * (i / steps);
    fxObj.y = s.fromY + (s.toY - s.fromY) * (i / steps);
    const t = i / steps;
    fxObj.z = z0 + (z1 - z0) * t + 4 * 0.35 * t * (1 - t);
    if (i >= steps) {
      fxObj.hold = false;
      clearInterval(timer);
      // Взрыв по прибытии (радиус от ядра): расширяющаяся сфера + звук.
      if (s.radius >= 1) {
        ui.effects.push({ kind: 'burst', x: s.toX, y: s.toY, z: Number.isFinite(s.toZ) ? s.toZ : undefined, color: s.color || '#ffb347', radius: s.radius, life: 1 });
        _ctx.getAudio()?.sfx?.('explosion');
      }
    }
  }, 60);
}

// ---- Звук ----------------------------------------------------

export function sfx(/** @type {string} */ name) { _ctx.getAudio()?.sfx?.(name); }

export function spellSfx(/** @type {string} */ id, /** @type {string} */ element) {
  _ctx.getAudio()?.spellSfx?.({ id, element });
}

export function voice(/** @type {string} */ name) { _ctx.getAudio()?.voice?.(name); }

export function playMaster(/** @type {string} */ voiceKey) {
  _ctx.getAudio()?.playMaster?.({ voice: voiceKey });
}
