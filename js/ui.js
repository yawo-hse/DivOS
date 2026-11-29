// =============================================================
// DivOS — рендерер и UI (изометрия, подсветка, эффекты)
// =============================================================
import { ISO_TILE_W, ISO_TILE_H, ELEMENTS, TILES } from './config.js';

const TW = ISO_TILE_W;
const TH = ISO_TILE_H;

export class UI {
  constructor(canvas, els, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.els = els;
    this.cb = callbacks;

    this.ox = 0;
    this.oy = 0;
    // ---- Камера: положение (screen-px) и масштаб ----------
    this.camX = 0;
    this.camY = 0;
    this.zoom = 1;
    this.rot = 0; // 0..3, шаг 90° по часовой
    this.panning = false;
    this._panStart = null;
    this._keys = new Set();
    this.dpr = Math.min((globalThis.window && window.devicePixelRatio) || 1, 2);
    this.hover = null;
    this.targeting = null;   // заклинание для прицеливания
    this.moveTiles = [];
    this.spellTiles = [];
    this.aoeTiles = [];
    this.effects = [];       // анимационные эффекты
    this.floats = [];        // цифры урона
    this.comboFlash = [];
    this.time = 0;
    this.lastMouse = { x: 0, y: 0 };
    this.running = false;
  }

  // ---- Настройка размера  canvas -------------------------
  resize() {
    const w = this.canvas.clientWidth || 1088;
    const h = this.canvas.clientHeight || 720;
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.w = w; this.h = h;
    this.computeOffset();
  }

  computeOffset() {
    // Размер поля в пикселях не зависит от поворота (W+H то же),
    // но сдвиг ox/oy берёт ширину и высоту уже повёрнутой сетки.
    const { w, h } = this.viewSize();
    const mapWpx = (w + h) * (TW / 2);
    const mapHpx = (w + h) * (TH / 2);
    this.ox = (this.w - mapWpx) / 2 + (w - 1) * (TW / 2);
    this.oy = (this.h - mapHpx) / 2 + h * (TH / 2);
  }

  viewSize() {
    const W = this.world.w, H = this.world.h;
    return (this.rot & 1) ? { w: H, h: W } : { w: W, h: H };
  }

  // Клетка карты → клетка на экране при текущем повороте. 90° по часовой.
  toView(x, y) {
    if (!this.world || !this.rot) return { x, y };
    const W = this.world.w, H = this.world.h;
    switch (this.rot & 3) {
      case 1: return { x: y, y: W - 1 - x };
      case 2: return { x: W - 1 - x, y: H - 1 - y };
      default: return { x: H - 1 - y, y: x };
    }
  }

  fromView(vx, vy) {
    if (!this.world || !this.rot) return { x: vx, y: vy };
    const W = this.world.w, H = this.world.h;
    switch (this.rot & 3) {
      case 1: return { x: W - 1 - vy, y: vx };
      case 2: return { x: W - 1 - vx, y: H - 1 - vy };
      default: return { x: vy, y: H - 1 - vx };
    }
  }

  viewDepth(x, y) {
    const v = this.toView(x, y);
    return v.x + v.y;
  }

  setWorld(world) {
    this.world = world;
    this.computeOffset();
  }

  // ---- Управление камерой -------------------------------
  panBy(dx, dy) {
    this.camX += dx;
    this.camY += dy;
    this.clampCamera();
    this.refresh();
  }

  // Зум с закреплением точки под курсором: клетка под ним не уходит.
  zoomBy(factor, sx, sy) {
    const z0 = this.zoom;
    const z1 = Math.max(0.4, Math.min(3, z0 * factor));
    if (z1 === z0) return;
    // Сохраняем положение точки под курсором, чтобы оно не сдвинулось.
    const ux = (sx - this.camX - this.w / 2) / z0 + this.w / 2; // базовые координаты у
    const uy = (sy - this.camY - this.h / 2) / z0 + this.h / 2;
    this.zoom = z1;
    this.camX = sx - this.w / 2 - (ux - this.w / 2) * z1;
    this.camY = sy - this.h / 2 - (uy - this.h / 2) * z1;
    this.clampCamera();
    this.refresh();
  }

  resetCamera() {
    this.camX = 0;
    this.camY = 0;
    this.zoom = 1;
    this.rot = 0;
    if (this.world) this.computeOffset();
    this.refresh();
  }

  // Поворот на 90°. Клетка в центре экрана остаётся на месте.
  rotateBy(dir) {
    if (!this.world) return;
    const anchor = this.screenToGrid(this.w / 2, this.h / 2);
    this.rot = ((this.rot || 0) + (dir < 0 ? -1 : 1) + 4) % 4;
    this.computeOffset();
    const base = this.baseGridToScreen(anchor.x, anchor.y, 0);
    this.camX = -((base.x - this.w / 2) * this.zoom);
    this.camY = -((base.y - this.h / 2) * this.zoom);
    this.clampCamera();
    this.refresh();
  }

  // Не даём увести карту так, чтобы она исчезла полностью.
  clampCamera() {
    if (!this.world) return;
    // Углы уже с зумом, но без сдвига камеры: при увеличении карта больше экрана.
    const z = this.zoom || 1;
    const project = (x, y) => {
      const base = this.baseGridToScreen(x, y, 0);
      return {
        x: this.w / 2 + (base.x - this.w / 2) * z,
        y: this.h / 2 + (base.y - this.h / 2) * z,
      };
    };
    const corners = [
      project(0, 0),
      project(this.world.w - 1, 0),
      project(0, this.world.h - 1),
      project(this.world.w - 1, this.world.h - 1),
    ];
    const xs = corners.map((c) => c.x);
    const ys = corners.map((c) => c.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const margin = 60;
    // Сцена на экране: [sceneMin + cam, sceneMax + cam] должна перекрывать экран.
    const clampAxis = (sceneMin, sceneMax, axisSize, cam) => {
      const span = sceneMax - sceneMin;
      if (span <= axisSize) {
        // Карта уже не больше экрана — держим центрированной, свободный поворот не нужен.
        return (axisSize - (sceneMin + sceneMax)) / 2;
      }
      // Карта больше экрана — не даём увести её за пределы экрана.
      // Правая граница карты не уходит за левый край экрана: cam >= -sceneMax + margin
      // Левая граница карты не уходит за правый край: cam <= axisSize - sceneMin - margin
      const lo = -sceneMax + margin;
      const hi = axisSize - sceneMin - margin;
      return Math.max(lo, Math.min(hi, cam));
    };
    this.camX = clampAxis(minX, maxX, this.w, this.camX);
    this.camY = clampAxis(minY, maxY, this.h, this.camY);
  }

  // ---- Преобразования координат ------------------------
  // Базовое положение клетки без камеры/зума (как раньше).
  baseGridToScreen(x, y, z = 0) {
    const v = this.toView(x, y);
    return {
      x: this.ox + (v.x - v.y) * (TW / 2),
      y: this.oy + (v.x + v.y) * (TH / 2) - z,
    };
  }

  // Все координаты масштабируются вокруг центра экрана, камера сдвигает сцену
  // в пикселях. При zoom=1 и camX=camY=0 поведение совпадает со старым.
  // Во время render() холст уже масштабирован, поэтому рисуем в базовых координатах —
  // иначе центры уедут дважды, а размер ромба останется прежним.
  gridToScreen(x, y, z = 0) {
    const base = this.baseGridToScreen(x, y, z);
    if (this._inWorld) return base;
    return {
      x: this.w / 2 + (base.x - this.w / 2) * this.zoom + this.camX,
      y: this.h / 2 + (base.y - this.h / 2) * this.zoom + this.camY,
    };
  }

  beginWorld() {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(this.w / 2 + this.camX, this.h / 2 + this.camY);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.w / 2, -this.h / 2);
    this._inWorld = true;
  }

  endWorld() {
    this._inWorld = false;
    this.ctx.restore();
  }

  screenToGrid(sx, sy) {
    // Обратный ход: от экрана к базовым координатам через камеру и зум.
    const u = ((sx - this.camX - this.w / 2) / this.zoom) + this.w / 2; // = ox + (x-y)*(TW/2)
    const v = ((sy - this.camY - this.h / 2) / this.zoom) + this.h / 2; // = oy + (x+y)*(TH/2)
    const diff = (u - this.ox) / (TW / 2); // viewX - viewY
    const sum = (v - this.oy) / (TH / 2); // viewX + viewY
    const grid = this.fromView(Math.round((diff + sum) / 2), Math.round((sum - diff) / 2));
    let x = grid.x;
    let y = grid.y;
    // Поправка: иногда точнее ближайшая из соседних клеток
    if (this.world) {
      let best = { x, y, d: Infinity };
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          const t = this.world.get(nx, ny);
          if (!t) continue;
          const p = this.gridToScreen(nx, ny, 0);
          const d = (p.x - sx) ** 2 + (p.y - sy) ** 2;
          if (d < best.d) best = { x: nx, y: ny, d };
        }
      }
      return best;
    }
    return { x, y };
  }

  // ---- Цели: подсветка хода -----------------------------
  highlightMove(actor) {
    this.moveTiles = [];
    this.spellTiles = [];
    this.aoeTiles = [];
    if (!actor || !this.world) return;
    this.moveTiles = this.world.reachable(actor.x, actor.y, actor.movePerAp)
      .map((c) => this.world.get(c.x, c.y))
      .filter(Boolean);
  }

  // ---- Цели: подсветка заклинания ---------------------
  setTargeting(spell) {
    this.targeting = spell;
    this.moveTiles = [];
    this.spellTiles = [];
    this.aoeTiles = [];
    const actor = this.cb.getPlayer();
    if (!spell || !actor) { this.refresh(); return; }
    const range = spell.range ?? 4;
    for (let y = 0; y < this.world.h; y++) {
      for (let x = 0; x < this.world.w; x++) {
        const t = this.world.get(x, y);
        if (!t) continue;
        const d = Math.max(Math.abs(x - actor.x), Math.abs(y - actor.y));
        if (d === 0 && spell.shape !== 'self') continue;
        if (d > range) continue;
        // Форма: линия — любая клетка в пределах прямой; конус; зона — любая; self — только себя
        if (spell.shape === 'self') { if (d === 0) this.spellTiles.push(t); continue; }
        if (spell.shape === 'point' || spell.shape === 'zone') { this.spellTiles.push(t); continue; }
        if (spell.shape === 'line') {
          if (this.inLine(actor, t, spell.length ?? 99)) this.spellTiles.push(t);
        } else if (spell.shape === 'cone') {
          const ang = this.angleBetween(actor, t);
          if (Math.abs(ang) <= (spell.angle ?? 90) / 2) this.spellTiles.push(t);
        }
      }
    }
    this.refresh();
  }

  inLine(a, t, maxLen) {
    const tiles = this.world.lineTiles(a.x, a.y, t.x, t.y);
    return tiles.length <= maxLen + 1 && tiles.some((x) => x.x === t.x && x.y === t.y);
  }

  angleBetween(a, t) {
    const dx = t.x - a.x, dy = t.y - a.y;
    // направление в системе 8-условий (0 = север = вверх по карте)
    let deg = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360; // 0=север
    if (deg > 180) deg -= 360;
    return deg;
  }

  refresh() {
    const actor = this.cb.getPlayer();
    if (!this.targeting && actor) this.highlightMove(actor);
    if (actor) this.renderSpells(actor);
  }

  clearTargeting() {
    this.targeting = null;
    this.spellTiles = [];
    this.refresh();
  }

  // ---- Эффекты ------------------------------------------
  floatDamage(actor, dmg, el) {
    const p = this.gridToScreen(actor.x, actor.y, 44);
    this.floats.push({ x: p.x, y: p.y, text: String(dmg), el: el || 'physical', life: 1 });
  }

  flashActor(actor, el) {
    this.effects.push({ kind: 'flash', x: actor.x, y: actor.y, el: el || 'physical', life: 1 });
  }

  flashStatus(actor, status) {
    this.effects.push({ kind: 'status', x: actor.x, y: actor.y, el: ELEMENTS[status]?.color || '#fff', life: 1 });
  }

  flashCombo(x, y, color) {
    this.comboFlash.push({ x, y, color, life: 1 });
    this.effects.push({ kind: 'boom', x, y, color, life: 1 });
  }

  castEffect(actor, spell, tx, ty, tiles) {
    const el = spell.element;
    const color = ELEMENTS[el]?.color || '#fff';
    if (spell.shape === 'line') {
      this.effects.push({ kind: 'beam', x: actor.x, y: actor.y, tx, ty, color, life: 1, el });
    } else if (spell.shape === 'zone') {
      this.effects.push({ kind: 'burst', x: tx, y: ty, color, life: 1, radius: spell.radius ?? 2, el });
    } else {
      this.effects.push({ kind: 'burst', x: tx, y: ty, color, life: 1, radius: 1, el });
    }
  }

  onActorDeath(a) {
    this.effects.push({ kind: 'death', x: a.x, y: a.y, color: a.color, life: 1 });
  }

  // ---- Отрисовка ----------------------------------------
  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.update(1 / 60);
      this.render();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  update(dt) {
    this.time += dt;
    // Сдвиг камеры удерживаемыми клавишами (стрелки / WASD).
    if (this._keys.size && this.world) {
      let dx = 0, dy = 0;
      for (const k of this._keys) {
        const [kx, ky] = {
          ArrowUp: [0, -1], w: [0, -1], W: [0, -1],
          ArrowDown: [0, 1], s: [0, 1], S: [0, 1],
          ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0],
          ArrowRight: [1, 0], d: [1, 0], D: [1, 0],
        }[k] || [0, 0];
        dx += kx; dy += ky;
      }
      this.camX += dx * this._panSpeed * dt;
      this.camY += dy * this._panSpeed * dt;
      this.clampCamera();
    }
    for (const e of this.effects) e.life -= dt * 2.2;
    for (const f of this.floats) { f.life -= dt * 1.1; f.y -= dt * 40; }
    for (const c of this.comboFlash) c.life -= dt * 1.8;
    this.effects = this.effects.filter((e) => e.life > 0);
    this.floats = this.floats.filter((f) => f.life > 0);
    this.comboFlash = this.comboFlash.filter((c) => c.life > 0);
  }

  render() {
    const ctx = this.ctx;
    if (!this.world) return;
    ctx.clearRect(0, 0, this.w, this.h);

    // Фон
    const bg = ctx.createLinearGradient(0, 0, 0, this.h);
    bg.addColorStop(0, '#0e1220');
    bg.addColorStop(1, '#161c2e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.w, this.h);

    // Масштаб холста увеличивает и ромбы, и фигурки, не только расстояние между центрами.
    this.beginWorld();
    try {
      // 1) Все основные ромбы (полупрозрачные, для теней)
      for (let y = 0; y < this.world.h; y++) {
        for (let x = 0; x < this.world.w; x++) {
          const t = this.world.get(x, y);
          this.drawGround(t);
        }
      }

      // 2) Поля стихий под подсветкой, иначе вода и нефть закрашивают зелёный ход
      this.drawFields();

      // 3) Куда можно шагнуть — поверх поля, чтобы лужа читалась как зелёная клетка
      for (const t of this.moveTiles) {
        this.drawHighlight(t, '#5dff9a', 0.62);
        this.drawHighlight(t, '#e9fff2', 0.95, true);
      }
      for (const t of this.spellTiles) this.drawHighlight(t, this.targetingColor(), 0.35, true);
      this.updateAim();
      const aim = this.targetingColor();
      for (const t of this.aoeTiles) {
        this.drawHighlight(t, aim, 0.5);
        this.drawHighlight(t, aim, 1, true);
      }

      // 4) Высоты (ящики, камни, кристаллы) и актёры — по порядку глубины
      const items = [];
      for (let y = 0; y < this.world.h; y++) {
        for (let x = 0; x < this.world.w; x++) {
          const t = this.world.get(x, y);
          if ((t.tile?.height || 0) > 0 && !t.destroyed) items.push({ d: this.viewDepth(x, y), kind: 'tile', t });
        }
      }
      for (const a of this.world.allActors()) {
        const pos = a.renderPos?.() || { x: a.x, y: a.y };
        items.push({ d: this.viewDepth(pos.x, pos.y) + 0.5, kind: 'actor', a });
      }
      items.sort((a, b) => a.d - b.d);
      for (const it of items) {
        if (it.kind === 'tile') this.drawTile3D(it.t);
        else this.drawActor(it.a);
      }

      // 5) Эффекты
      for (const e of this.effects) this.drawEffect(e);
      for (const c of this.comboFlash) this.drawComboFlash(c);

      // 6) Ховёр
      if (this.hover) this.drawHover(this.hover);
    } finally {
      this.endWorld();
    }

    // Цифры урона живут в экранных пикселях: их ставят в момент удара.
    for (const f of this.floats) this.drawFloat(f);
  }

  targetingColor() {
    const el = this.targeting?.element;
    return ELEMENTS[el]?.glow || '#ffffff';
  }

  drawGround(t) {
    if (!t || t.destroyed) return;
    const ctx = this.ctx;
    const p = this.gridToScreen(t.x, t.y, 0);
    const tile = t.tile;
    ctx.beginPath();
    this.diamondPath(p.x, p.y);
    ctx.fillStyle = tile.color;
    ctx.fill();
    // Приглушённые соседние тени
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y + TH / 2);
    ctx.lineTo(p.x + TW / 2, p.y + TH / 2);
    ctx.lineTo(p.x + TW / 2, p.y + TH);
    ctx.lineTo(p.x, p.y + TH);
    ctx.closePath();
    ctx.fill();
  }

  diamondPath(x, y) {
    const ctx = this.ctx;
    // Свой beginPath: иначе заливка поля дописывается к предыдущим ромбам
    // и последняя стихия перекрашивает все лужи одним цветом.
    ctx.beginPath();
    ctx.moveTo(x, y - TH / 2);
    ctx.lineTo(x + TW / 2, y);
    ctx.lineTo(x, y + TH / 2);
    ctx.lineTo(x - TW / 2, y);
    ctx.closePath();
  }

  updateAim() {
    this.aoeTiles = [];
    const spell = this.targeting;
    const actor = this.cb.getPlayer?.();
    if (!spell || !actor || !this.hover || !this.world) return;
    const d = Math.max(Math.abs(this.hover.x - actor.x), Math.abs(this.hover.y - actor.y));
    if (d > (spell.range ?? 99)) return;
    if (d === 0 && spell.shape !== 'self') return;
    this.aoeTiles = this.cb.previewTiles?.(this.hover.x, this.hover.y) || [];
  }

  drawHighlight(t, color, alpha, ring = false) {
    const ctx = this.ctx;
    if (!t) return;
    const p = this.gridToScreen(t.x, t.y, 0);
    ctx.beginPath();
    ctx.globalAlpha = alpha;
    if (ring) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      this.diamondPath(p.x, p.y);
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      this.diamondPath(p.x, p.y);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawFields() {
    const ctx = this.ctx;
    for (let y = 0; y < this.world.h; y++) {
      for (let x = 0; x < this.world.w; x++) {
        const t = this.world.get(x, y);
        if (!t?.field) continue;
        const spec = ELEMENTS[t.field.el];
        if (!spec) continue;
        const p = this.gridToScreen(t.x, t.y, 0);
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 3 + x + y);
        ctx.save();
        ctx.globalAlpha = t.field.el === 'fire' ? (0.55 + pulse * 0.25) : 0.78;
        ctx.fillStyle = spec.color;
        this.diamondPath(p.x, p.y);
        ctx.fill();
        this.drawFieldMark(t.field.el, p, spec);
        if (t.field.el === 'fire' && Math.random() < 0.3) {
          ctx.globalAlpha = 0.75;
          ctx.fillStyle = spec.glow;
          ctx.fillRect(p.x + (Math.random() - 0.5) * 16, p.y - 14 - Math.random() * 8, 2, 2);
        }
        ctx.restore();
      }
    }
  }

  // Маленький знак стихии, чтобы соседние лужи читались и по форме, не только по заливке.
  drawFieldMark(el, p, spec) {
    const ctx = this.ctx;
    ctx.globalAlpha = 0.95;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = spec.glow;
    ctx.fillStyle = spec.glow;
    ctx.beginPath();
    if (el === 'water') {
      ctx.moveTo(p.x - 12, p.y - 1);
      ctx.quadraticCurveTo(p.x, p.y - 6, p.x + 12, p.y - 1);
      ctx.moveTo(p.x - 9, p.y + 4);
      ctx.quadraticCurveTo(p.x, p.y, p.x + 9, p.y + 4);
      ctx.stroke();
    } else if (el === 'oil') {
      ctx.strokeStyle = '#e2b340';
      ctx.moveTo(p.x - 9, p.y + 3);
      ctx.quadraticCurveTo(p.x, p.y - 5, p.x + 9, p.y + 1);
      ctx.stroke();
    } else if (el === 'fire') {
      ctx.moveTo(p.x, p.y - 9);
      ctx.lineTo(p.x + 5, p.y + 1);
      ctx.lineTo(p.x, p.y + 7);
      ctx.lineTo(p.x - 5, p.y + 1);
      ctx.closePath();
      ctx.fill();
    } else if (el === 'poison') {
      ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (el === 'ice') {
      ctx.moveTo(p.x - 7, p.y);
      ctx.lineTo(p.x + 7, p.y);
      ctx.moveTo(p.x, p.y - 5);
      ctx.lineTo(p.x, p.y + 5);
      ctx.stroke();
    } else {
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  drawTile3D(t) {
    const ctx = this.ctx;
    const tile = t.tile;
    const h = tile.height || 0;
    const p = this.gridToScreen(t.x, t.y, h);
    const base = this.gridToScreen(t.x, t.y, 0);
    // боковая грань
    ctx.fillStyle = this.shade(tile.color, -0.35);
    ctx.beginPath();
    ctx.moveTo(base.x, base.y + TH / 2);
    ctx.lineTo(base.x + TW / 2, base.y);
    ctx.lineTo(p.x + TW / 2, p.y);
    ctx.lineTo(p.x, p.y + TH / 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = this.shade(tile.color, -0.2);
    ctx.beginPath();
    ctx.moveTo(base.x, base.y + TH / 2);
    ctx.lineTo(base.x - TW / 2, base.y);
    ctx.lineTo(p.x - TW / 2, p.y);
    ctx.lineTo(p.x, p.y + TH / 2);
    ctx.closePath();
    ctx.fill();
    // верхняя грань
    ctx.fillStyle = tile.color;
    ctx.beginPath();
    this.diamondPath(p.x, p.y);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // хрупкое: показываем трещины/урон
    if (tile.destructible && t.hp !== undefined && t.hp < (tile.hp || 1)) {
      ctx.strokeStyle = 'rgba(255,80,40,0.7)';
      ctx.beginPath();
      ctx.moveTo(p.x - 10, p.y - 6);
      ctx.lineTo(p.x + 4, p.y + 2);
      ctx.lineTo(p.x - 6, p.y + 10);
      ctx.stroke();
    }
  }

  drawActor(a) {
    const ctx = this.ctx;
    const pos = a.renderPos?.() || { x: a.x, y: a.y };
    const p = this.gridToScreen(pos.x, pos.y, 0);
    const bob = Math.sin(this.time * 2 + a.anim.bob) * 1.5;
    const hurt = a.anim.hurt;
    if (hurt > 0) a.anim.hurt = Math.max(0, hurt - 0.05);

    // тень
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + TH / 4, 16 * a.size, 7 * a.size, 0, 0, Math.PI * 2);
    ctx.fill();

    const bx = p.x;
    const by = p.y - 20 - bob;
    const s = 14 * a.size;

    // тело (закруглённый прямоугольник)
    ctx.fillStyle = hurt > 0 ? '#ff6b6b' : a.color;
    this.roundRect(bx - s * 0.8, by - s, s * 1.6, s * 2.2, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // голова
    ctx.fillStyle = this.shade(a.color, 0.25);
    ctx.beginPath();
    ctx.arc(bx, by - s - 4, s * 0.6, 0, Math.PI * 2);
    ctx.fill();

    // игрок — подсветка ореолом
    if (a.isPlayer) {
      ctx.strokeStyle = 'rgba(255,255,180,0.8)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(bx, by - s - 4, s * 0.85, 0, Math.PI * 2);
      ctx.stroke();
    }

    // полоса HP
    const barW = 30, barX = bx - barW / 2, barY = by - s * 2.6;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(barX - 1, barY - 1, barW + 2, 5);
    ctx.fillStyle = '#3a0d0d';
    ctx.fillRect(barX, barY, barW, 3);
    ctx.fillStyle = a.hp / a.maxHp > 0.4 ? '#5fd35f' : '#e05a3a';
    ctx.fillRect(barX, barY, barW * (a.hp / a.maxHp), 3);

    // уровни/станы
    if (a.statuses.size) {
      let ix = barX;
      for (const k of a.statuses.keys()) {
        const col = ELEMENTS[k]?.color || '#fff';
        ctx.fillStyle = col;
        ctx.fillRect(ix, barY - 6, 5, 4);
        ix += 6;
      }
    }

    // имя и уровень (только для игрока / при наведении)
    if (a.isPlayer || this.hover?.x === a.x && this.hover?.y === a.y) {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = '10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${a.name} Lv${a.level}`, bx, barY - 10);
    }

    // очки действий
    if (a.isPlayer && a.ap !== undefined) {
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(bx - 16 + i * 10, by + 2, 3, 0, Math.PI * 2);
        ctx.fillStyle = i < a.ap ? '#ffd24a' : 'rgba(255,255,255,0.15)';
        ctx.fill();
      }
    }
  }

  roundRect(x, y, w, h, r) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  shade(hex, amt) {
    const c = hex.replace('#', '');
    const num = parseInt(c.length === 3 ? c.split('').map((x) => x + x).join('') : c, 16);
    let r = (num >> 16) & 255, g = (num >> 8) & 255, b = num & 255;
    if (amt > 0) { r += (255 - r) * amt; g += (255 - g) * amt; b += (255 - b) * amt; }
    else { r *= (1 + amt); g *= (1 + amt); b *= (1 + amt); }
    return `rgb(${r | 0},${g | 0},${b | 0})`;
  }

  drawEffect(e) {
    const p = this.gridToScreen(e.x, e.y, 0);
    const ctx = this.ctx;
    ctx.globalAlpha = Math.max(0, e.life);
    if (e.kind === 'flash') {
      ctx.fillStyle = ELEMENTS[e.el]?.glow || '#ff6b6b';
      ctx.beginPath();
      ctx.arc(p.x, p.y - 14, 22 * (1.2 - e.life * 0.5), 0, Math.PI * 2);
      ctx.fill();
    } else if (e.kind === 'status') {
      ctx.strokeStyle = e.el;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y - 18, 16, 0, Math.PI * 2);
      ctx.stroke();
    } else if (e.kind === 'burst') {
      const r = (e.radius || 1) * (TW / 2) * (1.2 - e.life);
      ctx.fillStyle = e.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y - 10, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.beginPath();
      ctx.arc(p.x, p.y - 10, r * 0.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (e.kind === 'beam') {
      const a = this.gridToScreen(e.x, e.y, 0);
      const b = this.gridToScreen(e.tx, e.ty, 0);
      ctx.strokeStyle = e.color;
      ctx.lineWidth = 6 * e.life;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y - 14);
      // зазубренная линия молнии/огня
      let cx = a.x, cy = a.y - 14;
      ctx.lineTo(cx, cy);
      const steps = 8;
      for (let i = 1; i <= steps; i++) {
        cx = a.x + (b.x - a.x) * (i / steps) + (Math.random() - 0.5) * 18;
        cy = a.y + (b.y - a.y) * (i / steps) - 14 + (Math.random() - 0.5) * 10;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    } else if (e.kind === 'death') {
      ctx.fillStyle = e.color;
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const rr = (1 - e.life) * 26;
        ctx.beginPath();
        ctx.arc(p.x + Math.cos(ang) * rr, p.y - 14 + Math.sin(ang) * rr * 0.4, 3 * e.life, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  drawComboFlash(c) {
    const p = this.gridToScreen(c.x, c.y, 0);
    const ctx = this.ctx;
    ctx.globalAlpha = Math.max(0, c.life) * 0.9;
    ctx.strokeStyle = c.color;
    ctx.lineWidth = 4 * c.life;
    this.diamondPath(p.x, p.y);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  drawFloat(f) {
    const ctx = this.ctx;
    ctx.globalAlpha = Math.max(0, Math.min(1, f.life * 1.5));
    ctx.fillStyle = ELEMENTS[f.el]?.color || '#fff';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    ctx.lineWidth = 3;
    ctx.strokeText(f.text, f.x, f.y);
    ctx.fillText(f.text, f.x, f.y);
    ctx.globalAlpha = 1;
  }

  drawHover(t) {
    if (!t) return;
    const p = this.gridToScreen(t.x, t.y, 0);
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 2;
    this.diamondPath(p.x, p.y);
    ctx.stroke();
    // инфо о клетке
    const label = this.cellLabel(t);
    if (label) {
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      const w = ctx.measureText(label).width;
      this.roundRect(p.x - 40, p.y - TH / 2 - 26, 80, 18, 4);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, p.x, p.y - TH / 2 - 13);
    }
  }

  cellLabel(t) {
    const parts = [];
    if (t.tile?.name) parts.push(t.tile.name);
    if (t.field) parts.push(ELEMENTS[t.field.el]?.name || t.field.el);
    return parts.join(' · ');
  }

  // ---- Ввод --------------------------------------------
  bind() {
    const rectOf = (e) => {
      const r = this.canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    this.canvas.addEventListener('mousemove', (e) => {
      const { x: sx, y: sy } = rectOf(e);
      this.lastMouse = { x: sx, y: sy };
      if (this.panning && this._panStart) {
        // Перетаскивание правой кнопкой — сдвигаем камеру на delta.
        this.panBy(sx - this._panStart.x, sy - this._panStart.y);
        this._panStart = { x: sx, y: sy };
        return;
      }
      this.hover = this.screenToGrid(sx, sy);
    });
    this.canvas.addEventListener('mouseleave', () => { this.hover = null; });
    // Перетаскивание: правая кнопка (лево — выбор/ход, средняя — не используется).
    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 2) return;
      const { x: sx, y: sy } = rectOf(e);
      this.panning = true;
      this._panStart = { x: sx, y: sy };
      this.canvas.style.cursor = 'grabbing';
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button !== 2) return;
      this.panning = false;
      this._panStart = null;
      this.canvas.style.cursor = '';
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('click', (e) => {
      if (e.button !== 0) return;
      const { x, y } = rectOf(e);
      const g = this.screenToGrid(x, y);
      if (g) this.cb.onClick(g.x, g.y);
    });
    // Колесо: зум с закреплением под курсором.
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const { x: sx, y: sy } = rectOf(e);
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      this.zoomBy(factor, sx, sy);
    }, { passive: false });
    // Клавиши: стрелки + WASD — сдвиг, Q/E — поворот на 90° (кроме ввода в чат).
    const isText = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    const PAN_KEYS = {
      ArrowUp: [0, -1], w: [0, -1], W: [0, -1],
      ArrowDown: [0, 1], s: [0, 1], S: [0, 1],
      ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0],
      ArrowRight: [1, 0], d: [1, 0], D: [1, 0],
    };
    const panSpeed = 160; // px/сек
    window.addEventListener('keydown', (e) => {
      if (isText(document.activeElement)) return;
      if (PAN_KEYS[e.key]) {
        e.preventDefault();
        this._keys.add(e.key);
      } else if (!e.repeat && (e.code === 'KeyQ' || e.code === 'KeyE')) {
        e.preventDefault();
        this.rotateBy(e.code === 'KeyE' ? 1 : -1);
      } else if (e.key === 'r' || e.key === 'R' || e.code === 'KeyR') {
        this.resetCamera();
      }
    });
    document.getElementById('btnRotL')?.addEventListener('click', () => this.rotateBy(-1));
    document.getElementById('btnRotR')?.addEventListener('click', () => this.rotateBy(1));
    window.addEventListener('keyup', (e) => {
      this._keys.delete(e.key);
    });
    // Запоминаем стояние клавиш в update().
    this._panSpeed = panSpeed;
    window.addEventListener('resize', () => { this.resize(); });
  }

  // ---- DOM-панели ---------------------------------------
  toast(msg) {
    const el = this.els.toast;
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  renderLog() {
    const el = this.els.log;
    if (!el) return;
    const items = this.cb.getLog().slice(-40).reverse();
    el.innerHTML = items.map((l) => `<div class="log-line log-${l.kind}">${this.esc(l.text)}</div>`).join('');
  }

  renderHero(hero) {
    const el = this.els.hero;
    if (!el || !hero) return;
    const cls = this.cb.getClassName();
    el.innerHTML = `
      <div class="hero-name">${this.esc(hero.name)} <span class="lv">Lv ${hero.level}</span></div>
      <div class="bar"><div class="bar-fill hp" style="width:${(hero.hp / hero.maxHp) * 100}%">${hero.hp}/${hero.maxHp}</div></div>
      <div class="bar"><div class="bar-fill mp" style="width:${hero.maxMp ? (hero.mp / hero.maxMp) * 100 : 0}%">${hero.mp}/${hero.maxMp}</div></div>
      <div class="bar"><div class="bar-fill xp" style="width:${(hero.xp / hero.xpToNext()) * 100}%">Опыт ${hero.xp}/${hero.xpToNext()}</div></div>
      <div class="stats">
        <span>Сила ${hero.str}</span><span>Ловк ${hero.dex}</span><span>Инт ${hero.int}</span>
        <span>Броня ${hero.armor}</span>
      </div>
      <div class="ap">Действия: ${hero.ap}/3</div>
      <div class="class-tag">${this.esc(cls)}</div>
    `;
  }

  renderSpells(hero) {
    const el = this.els.spells;
    if (!el || !hero) return;
    const items = hero.spells.map((id) => {
      const s = this.cb.getSpell(id);
      const active = this.cb.getSelectedSpell() === id;
      const dis = hero.mp < s.mp;
      return `<button class="spell ${active ? 'active' : ''} ${dis ? 'dis' : ''}" data-spell="${id}" title="${this.esc(s.desc)}">
        <span class="spell-dot" style="background:${this.cb.elementColor(s.element)}"></span>
        <span class="spell-name">${this.esc(s.name)}</span>
        <span class="spell-cost">${s.ap}АП/${s.mp}М</span>
      </button>`;
    }).join('');
    el.innerHTML = items || '<div class="empty">Нет заклинаний</div>';
    el.querySelectorAll('button[data-spell]').forEach((b) => {
      b.addEventListener('click', () => this.cb.onSpell(b.dataset.spell));
    });
  }

  setDMStatus(status) {
    const el = this.els.dmStatus;
    if (!el) return;
    const map = {
      idle: 'ожидание', thinking: 'думает…', online: 'LLM', offline: 'сценарный', scripted: 'сценарный',
    };
    el.textContent = `Мастер: ${map[status] || status}`;
    el.className = `dm-status ${status}`;
  }

  addDMMessage(text, source) {
    const el = this.els.dmChat;
    if (!el) return;
    const div = document.createElement('div');
    div.className = `dm-msg dm-${source}`;
    div.textContent = text;
    el.appendChild(div);
    el.scrollTop = el.scrollHeight;
  }

  esc(s) {
    return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  }
}
