// =============================================================
// DivOS — точка входа: настройка мира, очереди, привязка UI
// =============================================================
import { World } from './world.js';
import { Combat } from './combat.js';
import { DM } from './dm.js';
import { UI } from './ui.js';
import { SoundEngine } from './sound.js';
import { createHero, createCreature } from './actors.js';
import { SPELLS, CLASSES, ELEMENTS, STARTER_MAP } from './config.js';
import { HERO_MODELS, getHeroModel } from './heroModel.js';
import { openMapEditor, loadSavedCustomMap } from './editorUI.js';

class Game {
  constructor() {
    this.els = {
      toast: document.getElementById('toast'),
      log: document.getElementById('log'),
      hero: document.getElementById('hero'),
      spells: document.getElementById('spells'),
      dmChat: document.getElementById('dmChat'),
      dmStatus: document.getElementById('dmStatus'),
      canvas: document.getElementById('game'),
    };
    this.heroClass = null;
    this.godMode = false;      // Бог-режим: герой не получает урон
    this.fullscreen = false;   // Полный экран: только поле игры
    this.setupUI();
  }

  // ---- Инициализация ------------------------------------
  setupUI() {
    const canvas = this.els.canvas;
    const self = this;

    const cb = {
      getPlayer: () => self.hero,
      canMove: (actor) => !!(
        actor
        && !self.combat?.busy
        && !self.combat?.over
        && actor.ap > 0
        && actor.movePerAp > 0
      ),
      onClick: (x, y, fx, fy) => self.onClick(x, y, fx, fy),
      onSpell: (id) => self.onSpell(id),
      getLog: () => self.combat.log,
      getClassName: () => CLASSES[self.heroClass]?.name || '',
      getSpell: (id) => SPELLS[id],
      getSelectedSpell: () => self.combat.selectedSpell,
      elementColor: (el) => ELEMENTS[el]?.glow || '#fff',
      previewTiles: (x, y) => {
        const id = self.combat.selectedSpell;
        const spell = id && SPELLS[id];
        if (!spell || !self.hero) return [];
        return self.combat.shapeTiles(self.hero, spell, x, y).filter(Boolean);
      },
    };

    this.ui = new UI(canvas, this.els, cb);
    this.ui.endPlayerTurn = () => this.endPlayerTurn();
    this.combat = new Combat(null, this.ui);
    this.combat.onOutcome = (result) => this.finish(result);
    this.dm = new DM(null, this.combat, this.ui);

    this.audio = new SoundEngine();
    this.combat.audio = this.audio;

    this.ui.bind();
    // Звук требует жест пользователя. Unlock на каждом жесте — если
    // AudioContext за suspendился (смена вкладки, autoplay), он восстанавливается,
    // и звуки заклинаний снова играют.
    const unlock = () => this.audio.unlock();
    document.addEventListener('pointerdown', unlock);
    document.addEventListener('keydown', unlock);
    this.ui.setDMStatus('idle');
    this.bindPanel();
    this.wireStartScreen();
  }

  // ---- Начальный экран ---------------------------------
  wireStartScreen() {
    // Кнопки начального экрана
    document.getElementById('btnNewGame').onclick = () => this.newGame();
    document.getElementById('btnContinue').onclick = () => this.continueGame();
    document.getElementById('btnStartSettings').onclick = () => this.showSettings();
    document.getElementById('btnQuit').onclick = () => location.reload();
    // «Продолжить» недоступно без сохранения
    const cont = document.getElementById('btnContinue');
    if (cont) cont.disabled = !this.hasSave();
  }

  // Новая игра — с выбором класса
  newGame() {
    this.audio.unlock();
    document.getElementById('startScreen').classList.remove('show');
    this.audio.clearVoice();
    this.showClassSelect();
  }

  // Продолжить — загрузить последнее сохранение
  continueGame() {
    this.audio.unlock();
    if (!this.loadGame()) {
      this.ui.toast('Сохранений нет — начните новую игру.');
      return;
    }
    document.getElementById('startScreen').classList.remove('show');
    this.audio.clearVoice();
    this.startGameFromSave();
  }

  // ---- Выбор класса -----------------------------------
  showClassSelect() {
    const modal = document.getElementById('classModal');
    modal.classList.add('show');
    document.querySelectorAll('.class-card').forEach((c) => {
      c.onclick = () => {
        this.heroClass = c.dataset.class;
        modal.classList.remove('show');
        this.startGame();
      };
    });
  }

  // ---- Запуск игры -------------------------------------
  // customMap — MapData из редактора (или null: стандартная карта).
  startGame(customMap = null) {
    if (customMap) {
      // Мир по строкам карты, герой/враги — по спавнам редактора.
      this.world = new World(customMap.toMapRows());
      this.ui.setWorld(this.world);
      this.combat.world = this.world;
      this.dm.world = this.world;

      const hs = customMap.heroSpawn || { x: 10, y: 12 };
      let hx = hs.x, hy = hs.y;
      if (!this.world.canWalk(hx, hy)) {
        // Спавн оказался непроходимым (валидация пропущена) — первая свободная клетка.
        outer: for (let y = 1; y < this.world.h - 1; y++) {
          for (let x = 1; x < this.world.w - 1; x++) {
            if (this.world.canWalk(x, y) && !this.world.actorAt(x, y)) { hx = x; hy = y; break outer; }
          }
        }
      }
      this.hero = createHero(this.heroClass, hx, hy);
      this.hero.ap = 3;
      this.hero.godMode = this.godMode; // сохранить бог-режим после перезапуска
      this.world.addActor(this.hero);

      for (const s of customMap.enemySpawns || []) {
        if (this.world.canWalk(s.x, s.y) && !this.world.actorAt(s.x, s.y)) {
          const c = createCreature(s.template, s.x, s.y);
          c.world = this.world;
          this.world.addActor(c);
        }
      }
      // Привязать world ко всем актёрам (для отбрасывания)
      for (const a of this.world.actors) a.world = this.world;
    } else {
      this.world = new World(STARTER_MAP);
      this.ui.setWorld(this.world);
      this.combat.world = this.world;
      this.dm.world = this.world;

      // Герой
      this.hero = createHero(this.heroClass, 10, 12);
      this.hero.ap = 3;
      this.hero.godMode = this.godMode; // сохранить бог-режим после перезапуска
      this.world.addActor(this.hero);

      // Враги
      const spawns = [
        ['goblin', 2, 3], ['goblin', 5, 3], ['archer', 16, 3],
        ['slime', 7, 9], ['brute', 16, 10], ['mage_foe', 14, 6],
      ];
      for (const [tpl, x, y] of spawns) {
        if (this.world.canWalk(x, y) && !this.world.actorAt(x, y)) {
          const c = createCreature(tpl, x, y);
          c.world = this.world;
          this.world.addActor(c);
        }
      }
      // Привязать world ко всем актёрам (для отбрасывания)
      for (const a of this.world.actors) a.world = this.world;
    }
    this.combat.turn = 0;
    this.combat.over = false;
    this._beginGame(false);
  }

  /** Открыть редактор карты; «Играть» стартует партию на нарисованной карте. */
  openMapEditor() {
    openMapEditor({
      onStart: (mapData) => {
        try { localStorage.setItem('divos_custom_map_used', '1'); } catch { /* приватный режим */ }
        this.startGame(mapData);
      },
    });
  }

  // Продолжить: мир/героя/врагов уже востановил loadGame().
  startGameFromSave() {
    this.combat.over = false;
    this._beginGame(true);
  }

  // Общая часть запуска: UI, LLM-проверка, вводная реплика.
  _beginGame(fromSave) {
    this.ui.resize();
    this.ui.start();
    this.syncUI();

    // LLM выключен по умолчанию: сразу сценарный мастер, без ожидания сети.
    if (!this.dm.config.enabled) {
      this.dm.status = 'scripted';
      this.ui.setDMStatus('scripted');
      this.ui.addDMMessage('Встроенный мастер ведёт игру. Локальный LLM можно включить в окне «LLM».', 'script');
    } else {
      this.dm.ping().then((ok) => {
        this.ui.setDMStatus(ok ? 'online' : 'offline');
        if (ok) this.ui.addDMMessage('LLM-мастер подключён. Я описываю мир и управляю врагами.', 'llm');
        else this.ui.addDMMessage('LLM не найден на настроенном адресе. Использую встроенного мастера — игра полностью играбельна.', 'script');
      });
    }

    if (!fromSave) {
      this.ui.addDMMessage('Ты стоишь на поле, окружённом лесом и руинами. Перед тобой враги, а вокруг — поле, которое можно использовать: лужи, нефть, ящики. Попробуй комбинировать стихии.', 'script');
      this.audio.voice('intro');
    } else {
      this.ui.addDMMessage('Сохранение загружено — ты на поле боя.', 'script');
    }
  }

  // ---- Сохранение/загрузка (локально, в браузере) -----
  saveGame() {
    if (!this.hero || !this.world) return false;
    const actors = this.world.allActors()
      .filter((a) => !a.isPlayer)
      .map((a) => ({
        template: a.template, x: a.x, y: a.y, hp: a.hp, maxHp: a.maxHp,
        mp: a.mp, maxMp: a.maxMp, level: a.level, xp: a.xp, facing: a.facing,
        isAlly: a.isAlly, isSummon: a.isSummon, ownerId: a.ownerId,
        statuses: [...a.statuses.entries()],
      }));
    const fields = [];
    for (const row of this.world.tiles) {
      for (const t of row) {
        if (t.field) fields.push({ x: t.x, y: t.y, el: t.field.el, turns: t.field.turns, power: t.field.power });
      }
    }
    const h = this.hero;
    const data = {
      hero: {
        class: this.heroClass, x: h.x, y: h.y, hp: h.hp, maxHp: h.maxHp,
        mp: h.mp, maxMp: h.maxMp, ap: h.ap, level: h.level, xp: h.xp,
        str: h.str, dex: h.dex, int: h.int, armor: h.armor, attack: h.attack,
        spells: h.spells, items: h.items, facing: h.facing, godMode: h.godMode,
        color: h.color,
      },
      turn: this.combat.turn,
      weather: this.world.weather,
      nextWeather: this.world.nextWeather,
      wind: this.world.wind,
      fields,
      actors,
    };
    try {
      localStorage.setItem('divos_save', JSON.stringify(data));
      return true;
    } catch { return false; }
  }

  hasSave() {
    try { return !!localStorage.getItem('divos_save'); } catch { return false; }
  }

  loadGame() {
    let raw;
    try { raw = localStorage.getItem('divos_save'); } catch { return false; }
    if (!raw) return false;
    let data;
    try { data = JSON.parse(raw); } catch { return false; }
    if (!data || !data.hero) return false;

    try {
      this.world = new World(STARTER_MAP);
      this.ui.setWorld(this.world);
      this.combat.world = this.world;
      this.dm.world = this.world;

      // Поля стихий
      for (const f of data.fields || []) {
        const t = this.world.get(f.x, f.y);
        if (t) this.world.setField(t, { el: f.el, turns: f.turns, power: f.power });
      }

      // Герой
      const h = data.hero;
      this.heroClass = h.class || h.template || 'warrior';
      this.hero = createHero(this.heroClass, h.x, h.y);
      const H = this.hero;
      H.hp = h.hp; H.maxHp = h.maxHp; H.mp = h.mp; H.maxMp = h.maxMp;
      H.ap = h.ap ?? 3; H.level = h.level; H.xp = h.xp;
      H.str = h.str; H.dex = h.dex; H.int = h.int;
      H.armor = h.armor; H.attack = h.attack;
      if (Array.isArray(h.spells)) H.spells = h.spells;
      if (h.items) H.items = { ...h.items };
      H.facing = h.facing ?? 0; H.godMode = !!h.godMode; H.color = h.color;
      this.world.addActor(H);

      // Враги и союзники
      for (const sa of data.actors || []) {
        if (!sa || !sa.template) continue;
        const c = createCreature(sa.template, sa.x, sa.y, {
          isAlly: sa.isAlly, isSummon: sa.isSummon, ownerId: sa.ownerId,
        });
        c.hp = sa.hp; c.maxHp = sa.maxHp; c.mp = sa.mp; c.maxMp = sa.maxMp;
        c.level = sa.level; c.xp = sa.xp; c.facing = sa.facing ?? 0;
        for (const [k, v] of sa.statuses || []) c.statuses.set(k, v);
        this.world.addActor(c);
      }
      for (const a of this.world.actors) a.world = this.world;

      this.combat.turn = data.turn || 0;
      this.world.weather = data.weather || 'clear';
      this.world.nextWeather = data.nextWeather || 'rain';
      this.world.wind = data.wind || { ...this.world.wind };
      return true;
    } catch {
      return false;
    }
  }

  // ---- Обновление DOM ---------------------------------
  syncUI() {
    this.ui.renderHero(this.hero);
    this.ui.renderSpells(this.hero);
    this.ui.renderLog();
    this.ui.renderWeather?.(this.world);
    this.ui.refresh();
  }

  // ---- Клик на карте ---------------------------------
  onClick(x, y, fx, fy) {
    this.combat.handleClick(x, y, fx, fy);
    this.syncUI();
    if (this.combat.selectedSpell) {
      // прицеливались — оставляем заклинание активным для повторного каста
    } else {
      this.ui.highlightMove(this.hero);
    }
  }

  onSpell(id) {
    if (this.combat.selectedSpell === id) {
      this.combat.cancelSpell();
    } else {
      this.combat.selectSpell(id);
    }
    this.syncUI();
  }

  // ---- Класс-селекшен уже выбран — запуск ----------

  // ---- Панель управления ------------------------------
  bindPanel() {
    document.getElementById('btnRest').onclick = () => this.rest();
    document.getElementById('btnPotion').onclick = () => this.usePotion();
    document.getElementById('btnSettings').onclick = () => this.showSettings();
    document.getElementById('btnRestart').onclick = () => location.reload();
    document.getElementById('btnHelp').onclick = () => this.showHelp();
    document.getElementById('btnAudio').onclick = () => this.showAudioSettings();
    document.getElementById('btnMap').onclick = () => this.openMapEditor();
    document.getElementById('btnGod').onclick = () => this.toggleGodMode();
    document.getElementById('btnModel').onclick = () => this.showModelSelect();
    document.getElementById('btnFull').onclick = () => this.toggleFullscreen();
    document.getElementById('btnFullExit').onclick = () => this.toggleFullscreen();

    document.getElementById('dmInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const text = e.target.value.trim();
        if (!text || this.combat.busy) return;
        e.target.value = '';
        this.askDM(text);
      }
    });

    // Кнопка отправить вопрос-мастеру
    document.getElementById('btnAsk').onclick = () => {
      const inp = document.getElementById('dmInput');
      const text = inp.value.trim();
      if (text) { inp.value = ''; this.askDM(text); }
    };

    // Кнопка проверить LLM
    document.getElementById('btnTestLLM').onclick = async () => {
      const out = document.getElementById('llmTestOut');
      out.textContent = 'Проверяю…';
      const ok = await this.dm.ping();
      out.textContent = ok ? 'LLM отвечает — всё в порядке.' : 'LLM недоступен на этом адресе.';
      out.className = ok ? 'ok' : 'bad';
    };
    document.getElementById('btnSaveLLM').onclick = () => {
      this.dm.setConfig({
        enabled: document.getElementById('llmEnabled').checked,
        provider: document.getElementById('llmProvider').value,
        baseUrl: document.getElementById('llmBase').value,
        model: document.getElementById('llmModel').value,
      });
      document.getElementById('settingsModal').classList.remove('show');
      this.ui.toast('Настройки сохранены');
    };

    // ---- Настройки звука ------------------------------
    const sfx = document.getElementById('sfxVolume');
    const vol = document.getElementById('voiceVolume');
    const mute = document.getElementById('audioMuted');
    // Текущие значения — в слайдерах.
    sfx.value = Math.round(this.audio.sfxVolume * 100);
    vol.value = Math.round(this.audio.voiceVolume * 100);
    mute.checked = this.audio.muted;
    sfx.addEventListener('input', () => this.audio.setSfxVolume(sfx.value / 100));
    vol.addEventListener('input', () => this.audio.setVoiceVolume(vol.value / 100));
    mute.addEventListener('change', () => this.audio.setMuted(mute.checked));
    document.getElementById('btnAudioClose').onclick = () => {
      document.getElementById('audioModal').classList.remove('show');
    };
    document.getElementById('btnTestSound').onclick = () => {
      this.audio.unlock();
      this.audio.sfx('combo');
      this.audio.voice('talk1');
    };
    document.getElementById('audioModal').addEventListener('click', (e) => {
      if (e.target.id === 'audioModal') document.getElementById('audioModal').classList.remove('show');
    });

    // Клик по фону modal — закрыть (отмена без сохранения)
    document.getElementById('settingsModal').addEventListener('click', (e) => {
      if (e.target.id === 'settingsModal') document.getElementById('settingsModal').classList.remove('show');
    });
    document.getElementById('helpModal').addEventListener('click', (e) => {
      if (e.target.id === 'helpModal') document.getElementById('helpModal').classList.remove('show');
    });
    document.getElementById('modelModal').addEventListener('click', (e) => {
      if (e.target.id === 'modelModal') document.getElementById('modelModal').classList.remove('show');
    });

    window.addEventListener('keydown', (e) => {
      const tag = e.target?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable;
      if (e.key === 'Escape') {
        const openModal = document.querySelector('#settingsModal.show, #helpModal.show, #modelModal.show, #audioModal.show');
        if (openModal) {
          openModal.classList.remove('show');
          return;
        }
        this.combat.cancelSpell();
        return;
      }
      // Пробел и цифры — игровые хоткеи. В поле мастера они должны печататься.
      if (typing) return;
      if (e.key === ' ') { e.preventDefault(); this.rest(); }
      if (e.code === 'KeyG' && !e.repeat) { e.preventDefault(); this.toggleGodMode(); return; }
      if (e.code === 'KeyM' && !e.repeat) { e.preventDefault(); this.showModelSelect(); return; }
      if (e.code === 'KeyF' && !e.repeat) { e.preventDefault(); this.toggleFullscreen(); return; }
      const n = parseInt(e.key, 10);
      if (n >= 1 && n <= 9) {
        const id = this.hero?.spells[n - 1];
        if (id) this.onSpell(id);
      }
    });
  }

  // ---- Действия героя -----------------------------------
  rest() {
    if (!this.hero || this.hero.isDead || this.combat.busy) return;
    this.hero.restoreMp(this.hero.maxMp);
    this.hero.heal(Math.round(this.hero.maxHp * 0.3));
    this.combat.spendAp(this.hero, 1);
    this.combat.addLog(`${this.hero.name} отдыхает`, 'move');
    this.syncUI();
    if (this.hero.ap <= 0) this.endPlayerTurn();
  }

  usePotion() {
    if (!this.hero || this.hero.isDead || this.combat.busy) return;
    if (!this.hero.items.potion) { this.ui.toast('Нет зелий'); return; }
    this.hero.items.potion -= 1;
    this.hero.heal(Math.round(this.hero.maxHp * 0.35));
    this.combat.spendAp(this.hero, 1);
    this.combat.addLog(`${this.hero.name} использует зелье`, 'heal');
    this.syncUI();
    if (this.hero.ap <= 0) this.endPlayerTurn();
  }

  // ---- Звук: модалка настроек --------------------------
  showAudioSettings() {
    this.audio.unlock();
    // Обновить слайдеры под текущими значениями.
    const sfx = document.getElementById('sfxVolume');
    const vol = document.getElementById('voiceVolume');
    const mute = document.getElementById('audioMuted');
    sfx.value = Math.round(this.audio.sfxVolume * 100);
    vol.value = Math.round(this.audio.voiceVolume * 100);
    mute.checked = this.audio.muted;
    document.getElementById('audioModal').classList.add('show');
  }

  // ---- Бог-режим (для спокойного тестирования) ----------
  toggleGodMode() {
    this.godMode = !this.godMode;
    if (this.hero) this.hero.godMode = this.godMode;
    if (this.godMode && this.hero) this.hero.hp = this.hero.maxHp;
    const b = document.getElementById('btnGod');
    if (b) {
      b.classList.toggle('active', this.godMode);
      b.textContent = this.godMode ? 'Бог ⚚' : 'Бог';
    }
    this.ui.toast(this.godMode ? 'Бог-режим: включён' : 'Бог-режим: выключен');
    this.syncUI();
  }

  // ---- Полный экран: только игровое поле ----------------
  toggleFullscreen() {
    this.fullscreen = !this.fullscreen;
    document.getElementById('app').classList.toggle('fullscreen', this.fullscreen);
    const b = document.getElementById('btnFull');
    if (b) b.textContent = this.fullscreen ? '⛶ Полный экран: выход' : '⛶ Полный экран';
    this.ui.resize();
  }

  // ---- Вопрос мастеру ----------------------------------
  async askDM(text) {
    if (this.combat.busy) { this.ui.toast('Подождите конца раунда'); return; }
    this.combat.busy = true;
    this.ui.setDMStatus('thinking');
    try {
      const res = await this.dm.runRound(this.hero, text);
      this.ui.addDMMessage(res.narration, res.source);
      this.audio.playMaster(res);
      this.syncUI();
    } catch (e) {
      this.ui.addDMMessage('Мастер не ответил: ' + e.message, 'script');
    }
    this.combat.busy = false;
    this.ui.setDMStatus(this.dm.status);
  }

  // ---- Окончание хода героя --------------------------
  async endPlayerTurn() {
    if (this._endTurnChain) return this._endTurnChain;
    if (this.combat.busy || this.combat.over) return;
    this.combat.cancelPendingAction();
    this.combat.busy = true;
    this._endTurnChain = this._runEndPlayerTurn().finally(() => { this._endTurnChain = null; });
    return this._endTurnChain;
  }

  async _runEndPlayerTurn() {
    let restored = false;
    try {
      await this._playEnemyPhase();
      restored = true;
    } catch (e) {
      this.ui.addDMMessage('Ход прерван: ' + e.message, 'script');
    } finally {
      if (!restored && !this.combat.over && this.hero && !this.hero.isDead) {
        this.hero.ap = 3;
        this.combat.busy = false;
        this.ui.refresh();
        this.syncUI();
        this.ui.setDMStatus(this.dm.status);
      }
    }
  }

  async _playEnemyPhase() {
    this.combat.turn += 1;
    this.ui.setDMStatus('thinking');

    // 0) Ход призванных союзников (элементалей)
    for (const ally of [...this.world.allActors()]) {
      if (!ally.isAlly || ally.isDead) continue;
      await this.combat.allyTurn(ally);
      this.syncUI();
      if (this.combat.over) break;
      await this.wait(150);
    }
    if (this.combat.over) { this.finish(); return; }

    // 1) Мастер описывает мир и может выдать действия врагов / события
    try {
      const res = await this.dm.runRound(this.hero);
      this.ui.addDMMessage(res.narration, res.source);
      this.audio.playMaster(res);
    } catch (e) {
      this.ui.addDMMessage('Мастер не ответил: ' + e.message, 'script');
    }
    this.syncUI();
    if (this.combat.over) { this.finish(); return; }

    // 2) Враги, за которые мастер не взялся — стандартный ИИ
    for (const e of [...this.world.allActors()]) {
      if (e.isPlayer || e.isAlly || e.isDead) continue;
      if (e.dmActed) { e.dmActed = false; e.ap = 0; continue; }
      await this.combat.enemyTurn(e);
      this.syncUI();
      if (this.combat.over) break;
      await this.wait(200);
    }
    if (this.combat.over) { this.finish(); return; }

    // 3) Живая среда + динамическая погода + спад полей
    this.world.tickFields();
    for (const ev of (this.world.lastEnvEvents || []).slice(0, 3)) {
      this.combat.addLog(ev.text, 'effect');
    }
    const wRes = this.world.tickWeather();
    for (const ev of wRes.events) {
      if (ev.kind === 'weather' && ev.text) this.combat.addLog(ev.text, 'effect');
      if (ev.kind === 'weather_hit' && ev.actor) {
        this.ui.flashActor(ev.actor, 'electricity');
        this.ui.floatDamage(ev.actor, ev.dmg, 'electricity');
      }
    }
    this.combat.resolveDeaths(this.hero);
    if (this.combat.over) { this.finish(); return; }

    // 4) Новое тур героя. Сначала снимаем busy, иначе подсветка
    // считает, что ход ещё чужой, и не возвращается до следующего клика.
    this.combat.startTurn(this.hero);
    if (this.combat.over) { this.finish(); return; }
    this.hero.ap = 3;
    this.combat.busy = false;
    this.ui.refresh();
    this.syncUI();
    this.ui.setDMStatus(this.dm.status);
    this.saveGame(); // авто-сохранение по окончании хода
  }

  finish(result) {
    if (this._finished) return;
    this._finished = true;
    this.combat.over = true;
    this.combat.busy = false;
    const overlay = document.getElementById('overOverlay');
    const hero = this.hero;
    const win = result ? result === 'victory' : !hero.isDead;
    this.audio.voice(win ? 'victory' : 'defeat');
    overlay.querySelector('.over-title').textContent = win ? 'Победа!' : 'Ты погиб.';
    overlay.querySelector('.over-text').textContent = win
      ? `Ты победил на поле боя на ${this.combat.turn}-м раунде.`
      : `Ты пал на ${this.combat.turn}-м раунде. Враги торжествуют.`;
    overlay.classList.add('show');
    document.getElementById('btnRestart').onclick = () => location.reload();
    if (win) this.saveGame(); // сохранён финальный state только при победе
  }

  wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

  // ---- Модуль настроек -------------------------------
  showSettings() {
    document.getElementById('settingsModal').classList.add('show');
  }

  // ---- Выбор модели героя -----------------------------
  showModelSelect() {
    const grid = document.getElementById('modelGrid');
    const current = this.ui.view.getHeroModel();
    grid.innerHTML = '';
    HERO_MODELS.forEach((m) => {
      const card = document.createElement('div');
      card.className = 'class-card' + (m.id === current ? ' selected' : '');
      card.innerHTML =
        `<div class="cc-name">${m.name}</div>` +
        `<div class="cc-desc">${m.desc}</div>` +
        `<div class="cc-tags">${m.id === current ? 'Текущая модель' : 'Выбрать'}</div>`;
      card.onclick = () => this.changeHeroModel(m.id);
      grid.appendChild(card);
    });
    document.getElementById('modelModal').classList.add('show');
  }

  changeHeroModel(modelId) {
    const model = getHeroModel(modelId);
    if (!model) { this.ui.toast('Неизвестная модель'); return; }
    this.ui.view.setHeroModel(modelId);
    document.getElementById('modelModal').classList.remove('show');
    this.ui.toast(`Модель: ${model.name}`);
    this.syncUI();
  }

  showHelp() {
    document.getElementById('helpModal').classList.add('show');
  }
}

// Запуск
window.addEventListener('DOMContentLoaded', () => {
  window.game = new Game();
});
