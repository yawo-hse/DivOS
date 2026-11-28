// =============================================================
// DivOS — звук: звуковые эффекты (Web Audio API) и озвучка мастера
// Никаких бинарных ассетов для SFX: всё синтезируется в браузере.
// Головные фразы мастера — предпрогенерированные клипы из audio/master/.
// =============================================================

const VOICE_FILES = {
  intro: 'audio/master/intro.mp3',
  round1: 'audio/master/round1.mp3',
  round2: 'audio/master/round2.mp3',
  round3: 'audio/master/round3.mp3',
  round4: 'audio/master/round4.mp3',
  combo: 'audio/master/combo.mp3',
  explosion: 'audio/master/explosion.mp3',
  victory: 'audio/master/victory.mp3',
  defeat: 'audio/master/defeat.mp3',
};

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
    this.muted = false;
    this.voiceReady = false;
    this._voice = null; // HTMLAudioElement для озвучки мастера
  }

  // ---- Инициализация (по первому жесте пользователя) ----
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(this.ctx.destination);
      this.noiseBuf = this._makeNoise(2);
      // Голосовой элемент
      this._voice = new Audio();
      this._voice.preload = 'auto';
      this._voice.volume = 0.9;
      this.voiceReady = true;
    } catch { /* не поддерживает Web Audio */ }
  }

  _makeNoise(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.55;
    if (this._voice) this._voice.volume = m ? 0 : 0.9;
  }

  // ---- Звуковые эффекты -----------------------------------
  sfx(name) {
    if (this.muted || !this.ctx) return;
    const t0 = this.ctx.currentTime;
    const map = {
      fire: () => this._fire(t0),
      water: () => this._water(t0),
      lightning: () => this._lightning(t0),
      earth: () => this._earth(t0),
      air: () => this._air(t0),
      poison: () => this._poison(t0),
      oil: () => this._oil(t0),
      ice: () => this._ice(t0),
      arcane: () => this._arcane(t0),
      telekinesis: () => this._whoosh(t0, 600, 2600, 0.35),
      cast: () => this._blip(t0, 660, 0.08),
      hit: () => this._hit(t0),
      combo: () => this._combo(t0),
      explosion: () => this._explosion(t0),
      turn: () => this._turn(t0),
      levelup: () => this._levelup(t0),
      death: () => this._death(t0),
      select: () => this._blip(t0, 880, 0.05),
    };
    const fn = map[name];
    if (fn) fn();
  }

  // Свойство: звук для заклинания по id/элементу
  spellSfx(spell) {
    const byId = {
      fireball: 'fire', flameWall: 'fire',
      iceSpear: 'ice', frostNova: 'ice',
      lightning: 'lightning', chainLightning: 'lightning',
      createWater: 'water',
      mud: 'earth', stoneSpike: 'earth',
      poisonCloud: 'poison',
      oilSlick: 'oil',
      whirlwind: 'air', smokeScreen: 'air',
      arcaneBolt: 'arcane',
      telekinesis: 'telekinesis',
    };
    let name = byId[spell.id];
    if (!name) {
      const elMap = { fire: 'fire', water: 'water', electricity: 'lightning', earth: 'earth', air: 'air', poison: 'poison', oil: 'oil', ice: 'ice', arcane: 'arcane' };
      name = elMap[spell.element] || 'cast';
    }
    this.sfx(name);
  }

  // ---- Голосовые фразы мастера --------------------------
  voice(key) {
    if (this.muted || !this.voiceReady || !this._voice) return;
    const file = VOICE_FILES[key];
    if (!file) return;
    this._voice.src = file;
    this._voice.play().catch(() => {});
  }

  // Подбор клипа по тексту реплики мастера
  voiceForNarration(text) {
    if (!text) return;
    const t = text.toLowerCase();
    if (/взрыв|разорвалось|вспых/.test(t)) return this.voice('explosion');
    if (/комбинация|стихий/.test(t)) return this.voice('combo');
    if (/победа|одолел|победил|торжеств/.test(t)) return this.voice('victory');
    if (/пал|погиб|поражение|мёртв/.test(t)) return this.voice('defeat');
    if (/раунд/.test(t)) {
      const r = (text.length + Math.floor(Math.random() * 4)) % 4;
      return this.voice('round' + (r + 1));
    }
    return this.voice('intro');
  }

  // ---- Синтезаторы SFX ----------------------------------
  _noiseSource(t0, dur) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.start(t0);
    src.stop(t0 + dur + 0.05);
    return src;
  }

  _fire(t0) {
    // Рвущее пламя: шум через линейный фильтр + низкий «붐»
    const dur = 0.5;
    const src = this._noiseSource(t0, dur);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(1800, t0);
    f.frequency.exponentialRampToValueAtTime(400, t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.6, t0 + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
    // низкий тон
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(120, t0);
    o.frequency.exponentialRampToValueAtTime(45, t0 + dur);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.exponentialRampToValueAtTime(0.35, t0 + 0.02);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(og).connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  _water(t0) {
    // Раздавливающаяся лужа: шум через BandPass с плавным sweep
    const dur = 0.55;
    const src = this._noiseSource(t0, dur);
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.8;
    f.frequency.setValueAtTime(300, t0);
    f.frequency.exponentialRampToValueAtTime(1600, t0 + dur * 0.5);
    f.frequency.exponentialRampToValueAtTime(500, t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.4, t0 + 0.1);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
  }

  _lightning(t0) {
    // Резкий разряд: высокий sawtooth + треск шума
    const dur = 0.3;
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(1800, t0);
    o.frequency.exponentialRampToValueAtTime(300, t0 + dur);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.exponentialRampToValueAtTime(0.3, t0 + 0.01);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(og).connect(this.master);
    o.start(t0); o.stop(t0 + dur);
    // треск
    const src = this._noiseSource(t0, dur);
    const f = this.ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 2000;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.25, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
  }

  _earth(t0) {
    // Толстый глухой удар
    const dur = 0.45;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(160, t0);
    o.frequency.exponentialRampToValueAtTime(60, t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.6, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    o.start(t0); o.stop(t0 + dur);
    const src = this._noiseSource(t0, 0.15);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 800;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.3, t0);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);
    src.connect(f).connect(ng).connect(this.master);
  }

  _air(t0) {
    // Ветер/вихрь
    this._whoosh(t0, 400, 3000, 0.5);
  }

  _whoosh(t0, f0, f1, dur) {
    const src = this._noiseSource(t0, dur);
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(f0, t0);
    f.frequency.exponentialRampToValueAtTime(f1, t0 + dur * 0.6);
    f.frequency.exponentialRampToValueAtTime(f0, t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.4, t0 + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
  }

  _poison(t0) {
    // Булькающий яд
    const dur = 0.6;
    const src = this._noiseSource(t0, dur);
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(200, t0);
    f.frequency.linearRampToValueAtTime(900, t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.3, t0 + 0.1);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
  }

  _oil(t0) {
    // Сquelch нефти
    const dur = 0.3;
    const src = this._noiseSource(t0, dur);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 500;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
  }

  _ice(t0) {
    // Ледяной звон
    const dur = 0.4;
    for (let i = 0; i < 3; i++) {
      const o = this.ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(2200 + i * 700, t0 + i * 0.05);
      o.frequency.exponentialRampToValueAtTime(1200 + i * 400, t0 + i * 0.05 + dur);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0 + i * 0.05);
      g.gain.exponentialRampToValueAtTime(0.22, t0 + i * 0.05 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.05 + dur);
      o.connect(g).connect(this.master);
      o.start(t0 + i * 0.05); o.stop(t0 + i * 0.05 + dur + 0.05);
    }
  }

  _arcane(t0) {
    // Магический звон — синус с гармониками
    const dur = 0.7;
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(523, t0);
    o.frequency.exponentialRampToValueAtTime(880, t0 + dur);
    const o2 = this.ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(1046, t0);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.3, t0 + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    o2.connect(g);
    o.start(t0); o.stop(t0 + dur);
    o2.start(t0); o2.stop(t0 + dur);
  }

  _blip(t0, freq, dur) {
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.18, t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }

  _hit(t0) {
    const dur = 0.12;
    const src = this._noiseSource(t0, dur);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 700;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.5, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
  }

  _combo(t0) {
    // Восходящий плеск + звон
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(440, t0);
    o.frequency.exponentialRampToValueAtTime(1320, t0 + 0.3);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
    o.connect(g).connect(this.master);
    o.start(t0); o.stop(t0 + 0.4);
    const src = this._noiseSource(t0, 0.2);
    const f = this.ctx.createBiquadFilter();
    f.type = 'highpass'; f.frequency.value = 1500;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.2, t0);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
    src.connect(f).connect(ng).connect(this.master);
  }

  _explosion(t0) {
    // Большой взрыв: шум-всплеск + низкий катящийся гул
    const dur = 0.8;
    const src = this._noiseSource(t0, dur);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(2500, t0);
    f.frequency.exponentialRampToValueAtTime(120, t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.7, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(140, t0);
    o.frequency.exponentialRampToValueAtTime(35, t0 + dur);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.0001, t0);
    og.gain.exponentialRampToValueAtTime(0.6, t0 + 0.02);
    og.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(og).connect(this.master);
    o.start(t0); o.stop(t0 + dur);
  }

  _turn(t0) {
    // Мягкий перезвон начале хода
    this._blip(t0, 587, 0.12);
    this._blip(t0 + 0.12, 880, 0.16);
  }

  _levelup(t0) {
    // Возрастающая арпедия
    const notes = [523, 659, 784, 1046];
    notes.forEach((f, i) => this._blip(t0 + i * 0.1, f, 0.18));
  }

  _death(t0) {
    // Спадающий тон
    const dur = 0.6;
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(440, t0);
    o.frequency.exponentialRampToValueAtTime(70, t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    o.start(t0); o.stop(t0 + dur);
  }
}
