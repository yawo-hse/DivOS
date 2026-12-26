// =============================================================
// DivOS — интерфейс. Картинку рисует view3d.js, здесь ввод,
// подсветка хода и панели. Боевые правила сюда не входят.
// =============================================================
import { ELEMENTS, WEATHER } from './config.js';
import { boardCellAt } from './boardGeom.js?v=dev-green-164';
import { hoverLabelText, wallFoot } from './hoverPick.js?v=dev-green-164';
import { BoardView } from './view3d.js?v=dev-green-164';

export class UI {
  constructor(canvas, els, callbacks) {
    this.canvas = canvas; this.els = els; this.cb = callbacks;
    this.view = new BoardView(canvas);
    this.view.onPoseLog = () => this.renderLog();
    this.zoom = 1; this.rot = 0; this.camMode = 'tactical';
    this.camX = 0; this.camY = 0;
    this.dpr = Math.min((globalThis.window && window.devicePixelRatio) || 1, 2);
    this.w = canvas?.clientWidth || 800; this.h = canvas?.clientHeight || 600;
    this.hover = null; this.targeting = null; this.aimLabel = ''; this.aimOk = null; this.castZone = null;
    this.aimLift = 0; this.aimShade = [];
    this.moveTiles = []; this.spellTiles = []; this.aoeTiles = []; this.aimGeo = null;
    this.moveZone = null; this.moveHoverKeys = []; this.moveJumpKeys = []; this.moveClimbKeys = [];
    this.effects = []; this.floats = []; this.comboFlash = []; this.animSpeed = 1;
    this._floatSeq = 0; this.time = 0;
    this.lastMouse = { x: 0, y: 0 };
    this.running = false; this.dragging = false; this.dragMode = null;
    this._panStart = null; this._keys = new Set();
  }

  resize() { const w = this.canvas?.clientWidth || 1088; const h = this.canvas?.clientHeight || 720; this.w = w; this.h = h; this.view.resize(w, h, this.dpr); }
  setWorld(world) { this.world = world; this.view.setWorld(world); }
  computeOffset() { this.view.syncCamera(); }

  syncCamera() { this.view.mode = this.camMode; this.view.follow = this.cb.getPlayer?.() || this.view.follow; this.view.syncCamera(); }
  setCamMode(mode) { this.camMode = mode === 'first' || mode === 'third' ? mode : 'tactical'; this.view.follow = this.cb.getPlayer?.() || this.view.follow; this.view.setMode(this.camMode); this._syncCamChrome(); }
  cycleCamMode() { const order = ['tactical', 'third', 'first']; const i = order.indexOf(this.camMode); this.setCamMode(order[(i + 1) % order.length]); }

  _syncCamChrome() {
    if (typeof document === 'undefined') return;
    const text = { tactical: 'Тактика: правая кнопка — облёт · Shift+правая и WASD — сдвиг · колесо — зум · Q/E — на 90° · V — вид', third: 'От третьего лица: мышь и WASD — взгляд · колесо — дистанция · Q/E — на 90° · клик — ход · V — вид', first: 'От первого лица: мышь и WASD — взгляд · колесо — угол обзора · клик — ход · V — вид' }[this.camMode];
    const label = { tactical: 'Тактика', third: '3-е лицо', first: '1-е лицо' }[this.camMode];
    const hint = document.getElementById('camHintText'); if (hint) hint.textContent = text;
    const btn = document.getElementById('btnCamMode'); if (btn) btn.textContent = label;
    const cross = document.getElementById('crosshair'); if (cross) cross.hidden = this.camMode === 'tactical';
  }

  panBy(dx, dy) { this.syncCamera(); this.view.panBy(dx, dy); this._pullCamera(); }
  zoomBy(factor, sx, sy) { this.syncCamera(); this.view.zoomBy(factor, sx, sy); this._pullCamera(); }
  orbitBy(dx, dy) { this.view.orbitBy(dx, dy); this._pullCamera(); }
  rotateBy(dir) { this.syncCamera(); this.view.rotateSteps(dir < 0 ? -1 : 1); this._pullCamera(); this.refresh(); }
  resetCamera() { this.view.reset(); this._pullCamera(); this.refresh(); }
  clampCamera() { this.view.zoom = this.zoom; this.view.clampTarget(); this.view.syncCamera(); this._pullCamera(); }
  _pullCamera() { this.zoom = this.view.zoom; this.rot = this.view.rot; }
  baseGridToScreen(x, y, z = 0) { this.syncCamera(); return this.view.project(x, y, z); }
  gridToScreen(x, y, z = 0) { return this.baseGridToScreen(x, y, z); }

  // Клетка под курсором + ДРОБНАЯ точка поля (fx, fy, в клетках, м).
  // Уровень 2: клик и подсветка прицела работают с точкой, а не только клеткой.
  _screenToGridGround(sx, sy) {
    const guess = this.view.pick(sx, sy) || { x: 0, y: 0 };
    const pt = this.view.pickPoint?.(sx, sy);
    if (!this.world) return { x: guess.x, y: guess.y, fx: pt?.fx ?? guess.x, fy: pt?.fy ?? guess.y };
    let best = { x: guess.x, y: guess.y, d: Infinity };
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = guess.x + dx, ny = guess.y + dy;
        if (!this.world.get(nx, ny)) continue;
        const p = this.gridToScreen(nx, ny, 0);
        const d = (p.x - sx) ** 2 + (p.y - sy) ** 2;
        if (d < best.d) best = { x: nx, y: ny, d };
      }
    }
    let fx = pt?.fx ?? best.x;
    let fy = pt?.fy ?? best.y;
    fx = Math.max(best.x - 1, Math.min(best.x + 1, fx));
    fy = Math.max(best.y - 1, Math.min(best.y + 1, fy));
    if (pt) {
      const snap = (v) => { const r = Math.round(v); return Math.abs(v - r) < 0.05 ? r : v; };
      fx = snap(fx); fy = snap(fy);
      const cell = boardCellAt(fx, fy);
      if (this.world?.get(cell.x, cell.y)) {
        best = { x: cell.x, y: cell.y, d: 0 };
      }
    }
    return { x: best.x, y: best.y, fx, fy, fz: pt?.fz };
  }

  aimFz() {
    const base = Number.isFinite(this.hover?.fz) ? this.hover.fz : 0.05;
    return base + (this.aimLift || 0);
  }

  screenToGrid(sx, sy) {
    this.syncCamera();
    const lifted = this.view.pickHover?.(sx, sy);
    if (lifted?.pickDirect && (lifted.kind === 'actor' || lifted.kind === 'prop')
        && this.world?.get(lifted.x, lifted.y)) {
      return { ...lifted };
    }
    const ground = this._screenToGridGround(sx, sy);
    if (lifted?.pickDirect && (lifted.kind === 'wall' || lifted.kind === 'slab')
        && this.world?.get(lifted.x, lifted.y)) {
      const key = `${lifted.x},${lifted.y}`;
      const aimPlatform = this.moveJumpKeys?.includes(key) || this.moveClimbKeys?.includes(key);
      // Площадка (прыжок/лазание) и прицел заклинанием — в саму клетку стены.
      if (aimPlatform || this.targeting) return { ...lifted };
      // Фасад стены (отзыв юзера: «дойти можно до всех точек земли под
      // стеной»): клик = «идти к стене» — клетка и точка у ПОДНОЖИЯ со
      // стороны фасада; микро-сетка сажает героя вплотную. Цвет ховера
      // считается по той же клетке (faceCells.front) — белый означает
      // ровно это действие.
      const foot = wallFoot({
        fx: lifted.fx, fy: lifted.fy, nx: lifted.nx, nz: lifted.nz,
        cellAt: boardCellAt,
      });
      if (foot && this.world.get(foot.x, foot.y)) {
        return { ...foot, pickDirect: true, kind: 'wall' };
      }
      if (lifted.x === ground.x && lifted.y === ground.y) {
        return { ...ground, pickDirect: true, kind: lifted.kind, fz: lifted.fz ?? ground.fz };
      }
    }
    if (Number.isFinite(lifted?.fz)) ground.fz = lifted.fz;
    return ground;
  }

  setJumpMode(on) {
    this._jumpMode = !!on;
    this.targeting = null;
    this.spellTiles = [];
    this.refresh();
  }

  highlightMove(actor) {
    // Зона хода — ТОЛЬКО из Core: bridge кладёт DTO (диски/дырки/прыжковые
    // клетки) и строит контур js/zoneOutline.js, выставляя _externalZone.
    // UI сам зону и прыжковые клетки не считает (PR5 «JS tail»: никакого
    // теневого moveZone/jumpTargets по JS-миру) — без DTO подсветки нет.
    if (this._externalZone) return;
    this.moveTiles = []; this.spellTiles = []; this.aoeTiles = []; this.aimGeo = null;
    this.moveZone = null; this.moveHoverKeys = []; this.moveJumpKeys = []; this.moveClimbKeys = [];
  }

  // Якорная клетка актёра (уровень 2): JS-ядро держит x/y — клетки,
  // Blazor-тени — дробные координаты покоя + целые cellX/cellY.
  anchorOf(actor) { if (!actor) return { x: 0, y: 0 }; return { x: actor.cellX ?? actor.x, y: actor.cellY ?? actor.y }; }

  // PR3: JS-расчёт подсветки/форм заклинаний (setTargeting, inLine,
  // angleBetween) удалён — дальность (castZone) и форма под курсором
  // приходят только из ядра (снимок + PreviewCast). Своих правил UI не держит.

  refresh() {
    const actor = this.cb.getPlayer?.();
    if (!this.targeting && actor) this.highlightMove(actor);
    if (actor) this.renderSpells(actor);
  }
  clearTargeting() { this.targeting = null; this.spellTiles = []; this.aimGeo = null; this.refresh(); }

  floatDamage(actor, dmg, el) { this.floats.push({ id: ++this._floatSeq, x: actor.x, y: actor.y, rise: 0.15, text: String(dmg), el: el || 'physical', life: 1 }); }
  flashActor(actor, el) { this.effects.push({ kind: 'flash', actor, x: actor.x, y: actor.y, el: el || 'physical', life: 1 }); }
  flashStatus(actor, status) { this.effects.push({ kind: 'status', actor, x: actor.x, y: actor.y, el: status, life: 1 }); }
  flashCombo(x, y, color) { this.comboFlash.push({ x, y, color, life: 1 }); this.effects.push({ kind: 'boom', x, y, color, life: 1 }); }
  shot(x, y, color, z = 0.55) { this.effects.push({ kind: 'shot', x, y, z, color, life: 1 }); }

  castEffect(actor, spell, tx, ty) {
    if (spell.delivery === 'projectile') return;
    const el = spell.element;
    // Мета-first (фаза B, PR-C); ELEMENTS — ЯВНЫЙ fallback для headless
    // (тесты без моста) и кадров до первой меты. Parity гарантирует равенство.
    const color = this.cb.elementSpec?.(el)?.color || ELEMENTS[el]?.color || '#fff';
    if (spell.shape === 'line') { this.effects.push({ kind: 'beam', x: actor.x, y: actor.y, tx, ty, color, life: 1, el }); }
    else { this.effects.push({ kind: 'burst', x: tx, y: ty, color, life: 1, radius: spell.shape === 'zone' ? (spell.radius ?? 2) : 1, el }); }
  }

  onActorDeath(a) { this.effects.push({ kind: 'death', x: a.x, y: a.y, color: a.color, life: 1 }); }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      try { this.update(1 / 60); this.render(); } catch (err) { console.error(err); }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** Конец сессии: цикл стоп, глобальные слушатели сняты, вид освобождён. Идемпотентно. */
  dispose() {
    this.running = false;
    try { this._ac?.abort(); } catch { /* */ }
    this._ac = null;
    try { this.view?.dispose?.(); } catch (err) { console.error(err); }
  }

  update(dt) {
    // Свободный мир ч.1: факты взрывов мира → boom-эффекты с seq.
    // view3d по seq спавнит обломки (без seq — обычный бум, без обломков).
    const pendingExplosions = this.world?.explosions;
    if (Array.isArray(pendingExplosions) && pendingExplosions.length) {
      for (const ex of pendingExplosions.splice(0)) {
        this.effects.push({ kind: 'boom', x: ex.x, y: ex.y, color: '#ffb347', life: 1, seq: ex.seq });
      }
    }
    // Машина состояний (этап 2): факты разрезов → эффекты с seq (сноп обломков).
    const pendingCuts = this.world?.cuts;
    if (Array.isArray(pendingCuts) && pendingCuts.length) {
      for (const c of pendingCuts.splice(0)) {
        this.effects.push({ kind: 'cut', x: c.x, y: c.y, topM: c.topM, color: '#d8c9a0', life: 1, seq: c.seq });
      }
    }
    // Скорость анимаций (админка): масштабирует таймеры анимаций и эффектов,
    // но не облёт камеры и не clock сцены.
    const as = this.animSpeed || 1;
    const adt = dt * as;
    this._frameDt = adt; this.time += dt;
    if (this._keys.size && this.world) {
      let dx = 0, dy = 0;
      const KEY_DIR = { KeyW: [0, -1], KeyS: [0, 1], KeyA: [-1, 0], KeyD: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
      for (const k of this._keys) { const [kx, ky] = KEY_DIR[k] || [0, 0]; dx += kx; dy += ky; }
      if (dx || dy) this.panBy(dx * this._panSpeed * dt, dy * this._panSpeed * dt);
    }
    for (const a of this.world?.allActors?.() || []) {
      if (!a.anim) continue;
      if (a.anim.act > 0) a.anim.act = Math.max(0, a.anim.act - adt * 3.5);
      if (a.anim.hurt > 0) a.anim.hurt = Math.max(0, a.anim.hurt - adt * 4);
      if (a.anim.slam > 0) a.anim.slam = Math.max(0, a.anim.slam - adt * 2.2);
    }
    for (const e of this.effects) if (!e.hold) e.life -= adt * 2.2;
    for (const f of this.floats) { f.life -= adt * 1.1; f.rise += adt * 0.55; }
    for (const c of this.comboFlash) c.life -= dt * 1.8;
    this.effects = this.effects.filter((e) => e.life > 0);
    this.floats = this.floats.filter((f) => f.life > 0);
    this.comboFlash = this.comboFlash.filter((c) => c.life > 0);
  }

  render() {
    if (!this.world || !this.view) return;
    if (this.view.world !== this.world) this.view.setWorld(this.world);
    this.syncCamera();
    const hoverTile = this.hover && this.world.get(this.hover.x, this.hover.y);
    this.view.sync({
      time: this.time, dt: this._frameDt || 0.016, weather: this.world.weather || 'clear',
      moveTiles: this.moveTiles, spellTiles: this.spellTiles, aoeTiles: this.aoeTiles,
      moveZone: this.moveZone, moveHoverKeys: this.moveHoverKeys, moveJumpKeys: this.moveJumpKeys,
      moveClimbKeys: this.moveClimbKeys, externalZone: !!this._externalZone,
      aimColor: this.targeting ? this.targetingColor() : '#ffffff', hover: this.hover,
      // Недопустимый каст под курсором — красная клетка (вердикт ядра).
      aoeColor: this.targeting && this.aimOk === false ? '#ff4d4d' : null,
      // Зона каста (круг дальности в метрах) — из снимка ядра.
      castZone: this.targeting ? (this.castZone || null) : null,
      // Честная зона эффекта под курсором (шар/полоса/траектория) — из PreviewCast.
      aimGeo: this.targeting ? (this.aimGeo || null) : null,
      aimShade: this.targeting ? (this.aimShade || []) : [],
      actors: this.world.allActors?.() || [], effects: this.effects, floats: this.floats,
      comboFlash: this.comboFlash, flashes: this.effects.filter((e) => e.kind === 'flash' || e.kind === 'status'),
      label: this.hover
        ? [hoverLabelText({ world: this.world, hover: this.hover, cellLabel: (c) => this.cellLabel(c) }),
          this.targeting ? this.aimLabel : ''].filter(Boolean).join(' · ')
        : '',
    });
  }

  drawFields() {
    if (!this.world) return;
    if (this.view.world !== this.world) this.view.setWorld(this.world);
    this.view._rebuildSlabs();
    for (let y = 0; y < this.world.h; y++) for (let x = 0; x < this.world.w; x++) this.view._ensureTile(x, y, false);
  }

  targetingColor() { const el = this.targeting?.element; return this.cb.elementSpec?.(el)?.glow || ELEMENTS[el]?.glow || '#ffffff'; }

  cellLabel(t) {
    const parts = [];
    if (t.tile?.name) parts.push(t.tile.name);
    // Набор полей: подпись перечисляет ВСЕ поля клетки.
    const fields = t.fields || (t.field ? [t.field] : null);
    if (fields) {
      for (const f of fields) {
        if (f.lava || f.el === 'lava') parts.push('Лава');
        else if (f.obscure && f.fireBoost) parts.push('Пар');
        else if (f.obscure && f.el === 'water') parts.push('Туман');
        else if (f.slow && f.el === 'earth') parts.push('Грязь');
        else parts.push(this.cb.elementSpec?.(f.el)?.name || ELEMENTS[f.el]?.name || f.el);
      }
    }
    return parts.join(' · ');
  }

  renderWeather(world) {
    if (typeof document === 'undefined' || !world) return;
    const el = document.getElementById('weatherBadge'); if (!el) return;
    const cur = WEATHER[world.weather] || WEATHER.clear;
    const next = WEATHER[world.nextWeather] || WEATHER.clear;
    const wind = world.wind ? `${world.wind.arrow}` : '→';
    el.textContent = `${cur.icon} ${cur.name} · ветер ${wind} · след: ${next.icon}`;
    el.title = `${cur.desc} Ветер: ${world.wind?.name || 'Восток'}. Далее: ${next.name}.`;
  }

  // PR3: превью каста под курсором — вердикт ЯДРА (cb.previewCast →
  // PreviewCast → Combat.PlanCast, тот же расчёт, что исполнит клик с теми
  // же x, y, fx, fy). Допустимо — клетки эффекта (или траектория, если
  // никого не заденет) цветом стихии + «✔ имя → цели»; нет — красная
  // клетка + «✖ причина» (тост, который дал бы клик).
  updateAim() {
    this.aoeTiles = []; this.aimGeo = null; this.aimLabel = ''; this.aimOk = null; this.aimShade = [];
    const spell = this.targeting;
    if (!spell || !this.hover || !this.world) return;
    const p = this.cb.previewCast?.(this.hover.x, this.hover.y, this.hover.fx, this.hover.fy, this.aimFz());
    if (this.view) this.view._lastAimPreview = p;
    if (!p) return;
    this.aimOk = !!p.ok;
    this.aimShade = (p.shade || []).map((t) => ({ x: t.x, y: t.y }));
    if (p.ok) {
      // PR9: шар взрыва / полоса луча / траектория снаряда — честная
      // геометрия ядра (p.geo: по ней же решено, кого задело), не клетки.
      const g = p.geo;
      if (g && (g.kind === 'disk' || g.kind === 'strip' || g.kind === 'ray')) {
        this.aimGeo = { kind: g.kind, x0: g.x0, y0: g.y0, z0: g.z0, x1: g.x1, y1: g.y1, z1: g.z1, r: g.r };
      } else {
        const area = (p.tiles && p.tiles.length) ? p.tiles : (p.path || []);
        this.aoeTiles = area.map((t) => ({ x: t.x, y: t.y }));
      }
      const hits = (p.hitNames || []).slice(0, 3).join(', ');
      const chance = Number.isFinite(p.hitChance) && p.hitChance >= 0 ? ` ${Math.round(p.hitChance * 100)}%` : '';
      const hint = p.aimHint ? ` · ${p.aimHint}` : '';
      this.aimLabel = `✔ ${spell.name || ''}${hits ? ` → ${hits}` : ''}${chance}${hint}`.trim();
    } else {
      this.aoeTiles = [{ x: this.hover.x, y: this.hover.y }];
      this.aimLabel = `✖ ${p.reason || 'Нельзя'}`;
    }
  }

  bind() {
    // Глобальные слушатели — на сигнале сессии: dispose() снимает их все
    // (повторный init моста не копит хоткеи/колесо/resize прошлого UI).
    this._ac ??= new AbortController();
    const sig = this._ac.signal;
    const rectOf = (e) => { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    this.canvas.addEventListener('mousemove', (e) => {
      const { x: sx, y: sy } = rectOf(e);
      this.lastMouse = { x: sx, y: sy };
      if (this.view) this.view._pointerOnCanvas = true;
      if (this.dragging && this._panStart) {
        const dx = sx - this._panStart.x; const dy = sy - this._panStart.y;
        if (this.dragMode === 'pan') this.panBy(dx, dy); else this.orbitBy(dx, dy);
        this._panStart = { x: sx, y: sy }; return;
      }
      // Переноска: мышь управляет горизонталью приземления (плоскость высоты).
      if (this.view?._relocate) { this.view.relocateAim(sx, sy); this.hover = null; return; }
      const g = this.screenToGrid(sx, sy);
      this.hover = this.world?.get(g.x, g.y) ? g : null;
      this.updateAim();
    });
    this.canvas.addEventListener('mouseleave', () => { this.hover = null; if (this.view) { this.view._pointerOnCanvas = false; this.view._relocateAimLeave?.(); } });
    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 2 && e.button !== 1) return;
      const { x: sx, y: sy } = rectOf(e);
      this.dragging = true;
      this.dragMode = (e.button === 1 || e.shiftKey) ? 'pan' : 'orbit';
      this._panStart = { x: sx, y: sy };
      this.canvas.style.cursor = 'grabbing';
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button !== 2 && e.button !== 1) return;
      this.dragging = false; this._panStart = null; this.dragMode = null;
      if (this.canvas) this.canvas.style.cursor = '';
    }, { signal: sig });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('click', (e) => {
      if (e.button !== 0) return;
      const { x, y } = rectOf(e);
      // Перестановка (живые пропы ч.2): режим переноски — второй клик
      // подтверждает точку (мышь — горизонталь, Q/E — высота).
      if (this.view?._relocate) {
        const cmd = this.view.relocateConfirm();
        if (cmd) this.cb.relocateProp?.(cmd);
        return;
      }
      const g = this.screenToGrid(x, y);
      // Выбор заклинания «Перестановка» + клик по пропу → начать переноску.
      if (this.targeting?.shape === 'relocate' && g?.kind === 'prop' && g.oid != null
          && this.view?.relocateStart?.(g)) {
        this.targeting = null;
        this.cb.cancelSpell?.();
        return;
      }
      // Уровень 2: клик несёт и точку внутри клетки (fx, fy); shift —
      // удар по пропу в упор (решение юзера 2026-11-29).
      if (g) this.cb.onClick(g.x, g.y, g.fx, g.fy, e.shiftKey, this.targeting ? this.aimFz() : g.fz);
    });
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const { x: sx, y: sy } = rectOf(e);
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      this.zoomBy(factor, sx, sy);
    }, { passive: false });
    const isText = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    const PAN_KEYS = { KeyW: [0, -1], KeyS: [0, 1], KeyA: [-1, 0], KeyD: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    this._panSpeed = 220;
    window.addEventListener('keydown', (e) => {
      if (isText(document.activeElement)) return;
      if (PAN_KEYS[e.code]) { e.preventDefault(); this._keys.add(e.code); }
      // Переноска (перестановка): Q — ниже, E — выше (решение юзера: полное
      // 3D-управление); камера поворачивается как обычно вне переноски.
      else if (!e.repeat && (e.code === 'KeyQ' || e.code === 'KeyE') && this.view?._relocate) {
        e.preventDefault();
        this.view.relocateHeightDelta(e.code === 'KeyE' ? 0.5 : -0.5);
      }
      else if (!e.repeat && (e.code === 'KeyQ' || e.code === 'KeyE') && this.targeting) {
        e.preventDefault();
        this.aimLift = Math.max(-1.5, Math.min(3.5, (this.aimLift || 0) + (e.code === 'KeyE' ? 0.25 : -0.25)));
        this.updateAim();
        this.refresh();
      }
      else if (!e.repeat && (e.code === 'KeyQ' || e.code === 'KeyE')) { e.preventDefault(); this.rotateBy(e.code === 'KeyE' ? 1 : -1); }
      else if (!e.repeat && e.code === 'KeyV') { e.preventDefault(); this.cycleCamMode(); }
      else if (e.code === 'KeyR') { this.resetCamera(); }
      // Хоткей H: полоски HP актёров и пропов вкл/выкл (решение юзера).
      else if (!e.repeat && e.code === 'KeyH') { e.preventDefault(); this.toggleHpBars(); }
    }, { signal: sig });
    document.getElementById('btnRotL')?.addEventListener('click', () => this.rotateBy(-1));
    document.getElementById('btnRotR')?.addEventListener('click', () => this.rotateBy(1));
    document.getElementById('btnCamMode')?.addEventListener('click', () => this.cycleCamMode());
    window.addEventListener('keyup', (e) => { this._keys.delete(e.code); }, { signal: sig });
    // Залипшие клавиши: Cmd+Tab/переключение окна на macOS теряет keyup —
    // нажатая W оставалась в _keys навсегда (W/S взаимно гасились → «W/S
    // не работает», A/D шли по диагонали с постоянной вертикалью).
    window.addEventListener('blur', () => this._keys.clear(), { signal: sig });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this._keys.clear();
    }, { signal: sig });
    window.addEventListener('resize', () => { this.resize(); }, { signal: sig });
  }

  toast(msg) { const el = this.els.toast; if (!el) return; el.textContent = msg; el.classList.add('show'); clearTimeout(this._toastTimer); this._toastTimer = setTimeout(() => el.classList.remove('show'), 1800); }
  toggleHpBars() {
    const on = this.view?.toggleHpBars?.();
    this.toast(on ? 'Полоски HP: вкл (H)' : 'Полоски HP: выкл');
  }
  renderLog() {
    const el = this.els.log; if (!el) return;
    const pose = this.view?.poseLog || [];
    const items = [...this.cb.getLog(), ...pose].slice(-40).reverse();
    el.innerHTML = items.map((l) => `<div class="log-line log-${l.kind}">${this.esc(l.text)}</div>`).join('');
  }

  renderHero(hero) {
    const el = this.els.hero; if (!el || !hero) return;
    const cls = this.cb.getClassName();
    const explore = this.cb.getMirror?.()?.peaceful;
    const apLine = explore
      ? '<div class="ap">Исследование: ход без лимита АП</div>'
      : `<div class="ap">Действия: ${hero.ap}/3</div>`;
    el.innerHTML = `<div class="hero-name">${this.esc(hero.name)} <span class="lv">Lv ${hero.level}</span>${hero.godMode ? ' <span class="god-badge">∞ Бог</span>' : ''}${hero.crouched ? ' <span class="god-badge">присед</span>' : ''}${explore ? ' <span class="god-badge">мирная</span>' : ''}</div><div class="bar"><div class="bar-fill hp" style="width:${(hero.hp / hero.maxHp) * 100}%">${hero.hp}/${hero.maxHp}</div></div><div class="bar"><div class="bar-fill mp" style="width:${hero.maxMp ? (hero.mp / hero.maxMp) * 100 : 0}%">${hero.mp}/${hero.maxMp}</div></div><div class="bar"><div class="bar-fill xp" style="width:${(hero.xp / hero.xpToNext()) * 100}%">Опыт ${hero.xp}/${hero.xpToNext()}</div></div><div class="stats"><span>Сила ${hero.str}</span><span>Ловк ${hero.dex}</span><span>Инт ${hero.int}</span><span>Броня ${hero.armor}</span></div>${apLine}<div class="class-tag">${this.esc(cls)}</div>`;
  }

  renderSpells(hero) {
    const el = this.els.spells; if (!el || !hero) return;
    const items = hero.spells.map((id) => {
      const s = this.cb.getSpell(id);
      const active = this.cb.getSelectedSpell() === id;
      const dis = hero.mp < s.mp;
      return `<button class="spell ${active ? 'active' : ''} ${dis ? 'dis' : ''}" data-spell="${id}" title="${this.esc(s.desc)}"><span class="spell-dot" style="background:${this.cb.elementColor(s.element)}"></span><span class="spell-name">${this.esc(s.name)}</span><span class="spell-cost">${s.ap}АП/${s.mp}М</span></button>`;
    }).join('');
    el.innerHTML = items || '<div class="empty">Нет заклинаний</div>';
    el.querySelectorAll('button[data-spell]').forEach((b) => { b.addEventListener('click', () => this.cb.onSpell(b.dataset.spell)); });
  }

  setDMStatus(status) { const el = this.els.dmStatus; if (!el) return; const map = { idle: 'ожидание', thinking: 'думает…', online: 'LLM', offline: 'сценарный', scripted: 'сценарный' }; el.textContent = `Мастер: ${map[status] || status}`; el.className = `dm-status ${status}`; }
  addDMMessage(text, source) { const el = this.els.dmChat; if (!el) return; const div = document.createElement('div'); div.className = `dm-msg dm-${source}`; div.textContent = text; el.appendChild(div); el.scrollTop = el.scrollHeight; }
  esc(s) { return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
}
