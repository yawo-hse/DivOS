// Тесты аудиофраз мастера: что SoundEngine запускает правильные клипы
import { SoundEngine, VOICE_FILES, TALK_KEYS } from '../js/sound.js';
import { DM } from '../js/dm.js';

let failed = 0;
function check(name, cond) {
  if (cond) { console.log(`  OK   ${name}`); }
  else { failed++; console.error(`  FAIL ${name}`); }
}

// ---- Заглушка HTMLAudioElement: фиксирует src и play(), моделирует окончание ----
function makeFakeAudio() {
  const calls = [];
  return {
    src: '',
    // Как реальный <audio>: play() → через onended сигнал об окончании.
    // Заглушка запускает onended синхронно — очередь клипов вычитается.
    play() {
      calls.push(this.src);
      if (this.onended) this.onended();
      return Promise.resolve();
    },
    calls,
  };
}

// ---- SoundEngine с готовой "звуковой" частью (без браузера) ----
function makeEngine() {
  const eng = new SoundEngine();
  const fake = makeFakeAudio();
  eng._voice = fake;
  eng.voiceReady = true;
  eng.muted = false;
  // onended → drain очереди (как в unlock(): this._voice.onended = ...)
  fake.onended = () => eng._drainVoice();
  return { eng, fake };
}

// 1) Таблица клипов: все пути существуют и keys не пустые
console.log('1) VOICE_FILES таблица');
check('все ключи — строки', Object.values(VOICE_FILES).every((p) => typeof p === 'string' && p.startsWith('audio/master/')));
check('TALK_KEYS входят в VOICE_FILES', TALK_KEYS.every((k) => VOICE_FILES[k] !== undefined));
check('TALK_KEYS упорядочены talk1..talk6', TALK_KEYS.join(',') === 'talk1,talk2,talk3,talk4,talk5,talk6');
check('TALK_KEYS = 6 клипов', TALK_KEYS.length === 6);

// 2) playMaster с ЯВной подсказкой — plays that exact clip
console.log('2) playMaster по явной подсказке');
const specialKeys = ['intro', 'round1', 'round2', 'round3', 'round4', 'combo', 'explosion', 'victory', 'defeat'];
for (const k of specialKeys) {
  const { eng, fake } = makeEngine();
  eng.playMaster({ voice: k, narration: 'x' });
  check(`voice=${k} → ${VOICE_FILES[k]}`, fake.calls.length === 1 && fake.calls[0] === VOICE_FILES[k]);
}

// 3) playMaster без подсказки — цикл talk1..talk6, потом повтор
console.log('3) playMaster без подсказки — цикл talk');
{
  const { eng, fake } = makeEngine();
  const played = [];
  for (let i = 0; i < 7; i++) { eng.playMaster({ narration: 'x' }); }
  for (let i = 0; i < fake.calls.length; i++) played.push(fake.calls[i].replace('audio/master/', '').replace('.mp3', ''));
  check('7 реплик → 7 клипов', played.length === 7);
  check('первый talk1', played[0] === 'talk1');
  check('цикл talk1..talk6 и повтор', played.join(',') === 'talk1,talk2,talk3,talk4,talk5,talk6,talk1');
}

// 4) Невалидная подсказка → fallback на цикл talk
console.log('4) Невалидная подсказка');
{
  const { eng, fake } = makeEngine();
  eng.playMaster({ voice: 'nope', narration: 'x' });
  const first = fake.calls[0] || '';
  check('unknown voice → talk-клип', first.includes('talk'));
}

// 5) Невалидный voice() напрямую — ничего не играет
console.log('5) voice() с невалидным ключом');
{
  const { eng, fake } = makeEngine();
  eng.voice('bad');
  check('voice(bad) → не играет', fake.calls.length === 0);
}

// 6) Звук выключен / не готов — не играет
console.log('6) Тихий/неготовый звук');
{
  const { eng, fake } = makeEngine();
  eng.setMuted(true);
  eng.playMaster({ voice: 'round1' });
  check('muted → не играет', fake.calls.length === 0);
  const { eng: e2, fake: f2 } = makeEngine();
  e2.voiceReady = false;
  e2.playMaster({ voice: 'round1' });
  check('voiceReady=false → не играет', f2.calls.length === 0);
}

// 7) DM: все voice-hints из scriptedRound валидны и попадают в VOICE_FILES
console.log('7) DM voice-hints');
{
  const allowed = Object.keys(VOICE_FILES);
  const ui = { toast: () => {}, addDMMessage: () => {}, setDMStatus: () => {} };
  const world = {
    get: () => ({}), addActor: () => {}, actors: [], field: (x, y) => ({ x, y }), canWalk: () => true,
    allActors: () => [],
  };
  const combat = { turn: 0, addLog: () => {} };
  const dm = new DM(world, combat, ui);
  dm.setConfig({ enabled: false });
  for (let turn = 0; turn < 20; turn++) {
    combat.turn = turn;
    const r = dm.scriptedRound({ hero: { hp: 1, maxHp: 1 }, world, combat, enemies: [] }, 'привет');
    check(`turn ${turn}: hint '${r.voice}' валидный`, allowed.includes(r.voice));
  }
}

// 8) _pickVoice: валидные проходят, невалидные → null
console.log('8) DM._pickVoice');
{
  const ui = { toast: () => {}, addDMMessage: () => {}, setDMStatus: () => {} };
  const dm = new DM({}, {}, ui);
  check('_pickVoice("combo") → "combo"', dm._pickVoice({ voice: 'combo' }) === 'combo');
  check('_pickVoice(unknown) → null', dm._pickVoice({ voice: 'nope' }) === null);
  check('_pickVoice(нет поля) → null', dm._pickVoice({ narration: 'x' }) === null);
}

// 9) Файлы клипов существуют в repo
console.log('9) Файлы аудио на диске');
import { existsSync } from 'fs';
for (const [k, p] of Object.entries(VOICE_FILES)) {
  check(`файл ${k}: ${p}`, existsSync(p));
}

// 10) SFX заклинаний: Web Audio-синтез и состояние контекста
console.log('10) Звуки заклинаний (SFX)');
{
  const { SoundEngine } = await import('../js/sound.js');
  const { SPELLS } = await import('../js/config.js');

  function mockParam() {
    return { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} };
  }
  const chain = () => ({ connect: chain });
  function makeCtx(state = 'running') {
    return {
      state,
      currentTime: 0.5,
      sampleRate: 44100,
      destination: {},
      resume() { this.state = 'running'; return Promise.resolve(); },
      createGain: () => ({ gain: mockParam(), connect: chain }),
      createOscillator: () => ({ type: '', frequency: mockParam(), connect: chain, start() {}, stop() {} }),
      createBiquadFilter: () => ({ type: '', frequency: mockParam(), Q: { value: 0 }, connect: chain }),
      createBuffer: (ch, len) => ({ getChannelData: () => new Float32Array(len) }),
      createBufferSource: () => ({ buffer: null, loop: false, start() {}, stop() {}, connect: chain }),
    };
  }

  // Каждый заклин должен маппиться в корректное имя SFX и вызывать sfx без ошибки
  const eng = new SoundEngine();
  eng.ctx = makeCtx('running');
  eng.master = eng.ctx.createGain();
  eng.noiseBuf = eng.ctx.createBuffer(1, 100, 44100);
  let lastName = null;
  eng.sfx = (name) => { lastName = name; };
  for (const id of Object.keys(SPELLS)) {
    lastName = null;
    try { eng.spellSfx(SPELLS[id]); }
    catch (e) { check(`spellSfx ${id} не бросает`, false); continue; }
    check(`spellSfx ${id} → имя звука`, typeof lastName === 'string' && lastName.length > 0);
  }

  // unlock запускает suspended-контекст
  const e2 = new SoundEngine();
  const ctx2 = makeCtx('suspended');
  // переопределяем создание, чтобы вернуть suspended-контекст
  e2.ctx = null;
  const origAC = globalThis.AudioContext;
  const origAudio = globalThis.Audio;
  const origWindow = globalThis.window;
  globalThis.window = { AudioContext: function () { return ctx2; } };
  globalThis.Audio = class { constructor() { this.preload = ''; this.volume = 1; } };
  try {
    e2.unlock();
    check('unlock resume suspended-контекст', ctx2.state === 'running');
  } finally {
    globalThis.AudioContext = origAC;
    globalThis.Audio = origAudio;
    globalThis.window = origWindow;
  }

  // sfx сам восстанавливает suspended-контекст
  const e3 = new SoundEngine();
  const ctx3 = makeCtx('suspended');
  e3.ctx = ctx3;
  e3.master = ctx3.createGain();
  e3.noiseBuf = ctx3.createBuffer(1, 100, 44100);
  e3.sfx('fire');
  check('sfx resume suspended-контекст', ctx3.state === 'running');
}

// 11) Очередь озвучки: не прерываем фразу — клипы идут по очереди
console.log('11) Очередь озвучки мастера');
{
  // Заглушка без авто-onended: окончание клипа управляется вручную.
  const eng = new SoundEngine();
  const played = [];
  const fake = {
    src: '',
    play() { played.push(this.src); return Promise.resolve(); },
    onended: null,
  };
  eng._voice = fake;
  eng.voiceReady = true;
  eng.muted = false;
  fake.onended = () => eng._drainVoice();

  eng.voice('round1');
  eng.voice('round2');
  eng.voice('round3');
  const onlyFirst = played.length === 1 && played[0] === VOICE_FILES.round1;
  check('играющий клип не прерывается — играет только первый', onlyFirst);
  check('оставшиеся в очереди (2 ожидают)', eng._voiceQueue.length === 2);

  // Завершаем первый — идёт второй
  fake.onended();
  check('по окончании играет второй', played.length === 2 && played[1] === VOICE_FILES.round2);
  check('в очереди остался третий', eng._voiceQueue.length === 1);

  // Завершаем второй — идёт третий
  fake.onended();
  check('завершение второго → третий', played.length === 3 && played[2] === VOICE_FILES.round3);
  check('очередь пуста', eng._voiceQueue.length === 0);

  // clearVoice сбрасывает очередь
  eng.voice('round1');
  eng.voice('round2');
  eng.clearVoice();
  check('clearVoice очищает очередь и останавливает', eng._voiceQueue.length === 0 && eng._voicePlaying === false);
}

console.log(failed === 0 ? '\nТЕСТЫ АУДИО МАСТЕРА ПРОЙДЕНЫ ✔' : `\nОшибок: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
