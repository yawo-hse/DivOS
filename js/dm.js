// =============================================================
// DivOS — Мастер (DnD-master)
// 1) LLM-мастер: локальный Ollama / LM Studio / llama.cpp / vLLM
//    (OpenAI-совместимый эндпоинт). Запрет на вызов через internet.
import { TALK_KEYS } from './sound.js';
// 2) Встроенный сценарный мастер — работает без LLM.
//
// LLM получает состояние мира и должен вернуть JSON:
//   { "narration": "...",
//     "actions": [ { "who": "goblin", "type": "move|attack|cast|wait", ... } ],
//     "event": { "type": "spawn|message|heal|none", ... } }
// Любое действие, которое не валидируется, отбрасывается —
// и за него запускается стандартный ИИ из combat.js.
// =============================================================
import { CREATURES, ELEMENTS, SPELLS, WEATHER } from './config.js';
import { createCreature } from './actors.js';

export class DM {
  constructor(world, combat, ui) {
    this.world = world;
    this.combat = combat;
    this.ui = ui;
    this.config = {
      enabled: false,
      provider: 'ollama',          // 'ollama' | 'openai'
      baseUrl: 'http://localhost:11434',
      model: 'llama3.1:8b',
      temperature: 0.8,
    };
    this.status = 'idle';          // idle | thinking | online | offline
    this.history = [];             // короткая история для контекста
    this.maxHistory = 14;
  }

  // ---- Конфигурация -----------------------------------
  setConfig(patch) {
    Object.assign(this.config, patch);
  }

  // ---- Проверка доступности LLM ----------------------
  async ping() {
    const url = this.config.baseUrl.replace(/\/+$/, '');
    try {
      if (this.config.provider === 'ollama') {
        const r = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(4000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return true;
      }
      // OpenAI-совместимый
      const r = await fetch(`${url}/v1/models`, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return true;
    } catch (e) {
      this.status = 'offline';
      return false;
    }
  }

  // ---- Описание мира для промпта ---------------------
  stateSummary(hero) {
    const all = this.world.allActors();
    const enemies = all.filter((a) => !a.isPlayer && !a.isAlly);
    const allies = all.filter((a) => a.isAlly);
    const fields = [];
    for (const row of this.world.tiles) {
      for (const t of row) {
        if (t.field) fields.push(`(${t.x},${t.y}):${ELEMENTS[t.field.el]?.name || t.field.el}`);
      }
    }
    return {
      turn: this.combat.turn,
      hero: hero ? hero.serialize() : null,
      allies: allies.map((a) => a.serialize()),
      enemies: enemies.map((a) => a.serialize()),
      weather: WEATHER[this.world.weather]?.name || this.world.weather || 'Ясно',
      nextWeather: WEATHER[this.world.nextWeather]?.name || this.world.nextWeather || 'Ясно',
      wind: this.world.wind ? `${this.world.wind.name} ${this.world.wind.arrow}` : 'Восток →',
      fields: fields.slice(0, 40),
      log: this.combat.log.slice(-12).map((l) => l.text),
    };
  }

  buildMessages(hero, playerText) {
    const state = this.stateSummary(hero);
    const sys = `Ты — Мастер в тактической РПГ, напоминающей Divinity: Original Sin 2 и Baldur's Gate 3.
Твои задачи:
1. Говори от лица мира: опиши окружение, погоду, ветер, распространение стихий, действия союзников и врагов.
2. Управляй врагами через "actions" — твои действия заменяют/добавляются к ИИ.
3. Иногда инициируй события ("event"): появление врагов, награды, подсказки.

Состояние мира:
- Погода: ${state.weather} (прогноз: ${state.nextWeather}), ветер: ${state.wind}
- Актор героя: ${JSON.stringify(state.hero)}
- Союзники (элементали): ${JSON.stringify(state.allies)}
- Враги: ${JSON.stringify(state.enemies)}
- Поля стихий на карте: ${state.fields.join(', ') || 'нет'}
- Недавние события: ${state.log.join('; ') || 'ничего'}

Действия (actions) должны быть одного из типов:
- {"who":"имя_врага или его id (число)","type":"move","x":целеваяX,"y":целеваяY}
- {"who":"имя_врага или его id (число)","type":"attack","target":"имя_героя"}
- {"who":"имя_врага или его id (число)","type":"cast","spell":"fireball","x":x,"y":y}
- {"who":"имя_врага или его id (число)","type":"wait"}
"who" должно точно совпадать с именем врага или быть его числовым id. Используй только доступные заклинания из списка врага.
Учти дружественный огонь: зоны заклинаний и комбо бьют всех в зоне, кроме самого кастера — не накрывай своих союзников.
Если на поле несколько врагов с одним именем, лучше использовать числовой id — это однозначно.

События (event):
- {"type":"none"} — ничего
- {"type":"spawn","creature":"goblin","x":x,"y":y,"count":1}
- {"type":"message","text":"..."}
- {"type":"heal","amount":20}

Верни ОДНОЙ строкой строгий JSON без пояснений:
{"narration":"...","actions":[...],"event":{...},"voice":"round1|round2|round3|round4|combo|explosion|victory|defeat|talk1|talk2|talk3|talk4|talk5|talk6|intro"}
Где voice — какую озвучку озвучить реплику (round* для начала раунда, combo — комбинация, explosion — взрыв, victory/defeat — конец, talk* — общая речь, intro — введение).`;
    const user = playerText
      ? `Героя интересует: "${playerText}". Ответь как Мастер и, если уместно, выдай JSON с narration/actions/event.`
      : `Прошедший раунд ${state.turn}. Героем только что были завершены свои действия. Опиши произошедшее и выдай JSON с narration/actions/event.`;
    return [
      { role: 'system', content: sys },
      ...this.history.slice(-this.maxHistory),
      { role: 'user', content: user },
    ];
  }

  // ---- Вызов LLM --------------------------------------
  async callLLM(messages) {
    const url = this.config.baseUrl.replace(/\/+$/, '');
    if (this.config.provider === 'ollama') {
      const r = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.config.model,
          messages,
          stream: false,
          format: 'json',
          options: { temperature: this.config.temperature },
        }),
        signal: AbortSignal.timeout(60000),
      });
      if (!r.ok) throw new Error(`Ollama: HTTP ${r.status}`);
      const data = await r.json();
      return data.message?.content || '';
    }
    const r = await fetch(`${url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.config.model,
        messages,
        temperature: this.config.temperature,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!r.ok) throw new Error(`OpenAI: HTTP ${r.status}`);
    const data = await r.json();
    return data.choices?.[0]?.message?.content || '';
  }

  // ---- Парсинг ответа --------------------------------
  parse(text) {
    let obj = null;
    try {
      obj = JSON.parse(text);
    } catch {
      const m = text.match(/\{[\s\S]*\}/);
      if (m) { try { obj = JSON.parse(m[0]); } catch {} }
    }
    if (!obj) return null;
    return {
      narration: String(obj.narration || ''),
      actions: Array.isArray(obj.actions) ? obj.actions : [],
      event: obj.event || { type: 'none' },
    };
  }

  // ---- Главный метод: раунд ---------------------------
  // Возвращает объект, который UI отрисует в окне мастера
  async runRound(hero, playerText = null) {
    this.status = 'thinking';
    this.ui?.setDMStatus('thinking');

    // Пытаемся достучаться до LLM
    let llmOk = this.config.enabled;
    if (llmOk) llmOk = await this.ping();

    if (llmOk) {
      try {
        const messages = this.buildMessages(hero, playerText);
        const raw = await this.callLLM(messages);
        const parsed = this.parse(raw);
        if (parsed) {
          this.status = 'online';
          this.history.push({ role: 'assistant', content: parsed.narration });
          if (this.history.length > this.maxHistory) this.history.shift();
          await this.applyEvent(parsed.event, hero);
          const executed = await this.applyActions(parsed.actions, hero);
          return {
            narration: parsed.narration,
            source: 'llm',
            executed,
            skipped: parsed.actions.length - executed,
            voice: this._pickVoice(parsed),
          };
        }
      } catch (e) {
        this.status = 'offline';
        this.ui?.toast?.(`LLM недоступен: ${e.message} — использую встроенного мастера`);
      }
    }

    // Встроенный сценарный мастер
    return this.scriptedRound(hero, playerText);
  }

  // ---- Применение действий врагов ----------------------
  async applyActions(actions, hero) {
    // Ключ уникальный: сначала по id (LLM получает id), иначе по имени —
    // при совпадении имён (два гоблина) берём ближайшего к цели
    const all = this.world.allActors().filter((a) => !a.isPlayer && !a.isAlly);
    const byId = new Map(all.map((a) => [a.id, a]));
    let executed = 0;
    for (const act of actions) {
      if (!act || typeof act !== 'object') continue;
      let actor = null;
      if (typeof act.who === 'number' || (act.who != null && /^\d+$/.test(String(act.who)))) {
        actor = byId.get(Number(act.who));
      }
      if (!actor && act.who != null) {
        const same = all.filter((a) => a.name === act.who);
        if (same.length === 1) actor = same[0];
        else if (same.length > 1) {
          const tx = act.x ?? hero?.x ?? 0;
          const ty = act.y ?? hero?.y ?? 0;
          actor = same.slice().sort((a, b) => {
            const da = (a.x - tx) ** 2 + (a.y - ty) ** 2;
            const db = (b.x - tx) ** 2 + (b.y - ty) ** 2;
            return da - db || a.id - b.id;
          })[0];
        }
      }
      if (!actor || actor.isPlayer) continue;
      try {
        let ok = false;
        if (act.type === 'wait') {
          ok = true;
        } else if (act.type === 'move' && act.x !== undefined) {
          const t = this.world.get(Math.floor(act.x), Math.floor(act.y));
          if (t && this.world.canWalk(t.x, t.y) && !this.world.actorAt(t.x, t.y)) {
            actor.moveTo(t.x, t.y, this.world);
            ok = true;
          }
        } else if (act.type === 'attack') {
          this.combat.suppressTurnEnd = true;
          this.combat.doAttack(actor, hero);
          this.combat.suppressTurnEnd = false;
          ok = true;
        } else if (act.type === 'cast' && act.spell) {
          const s = SPELLS[act.spell];
          if (s && actor.knowsSpell(act.spell)) {
            this.combat.suppressTurnEnd = true;
            this.combat.castSpell(actor, s, Math.floor(act.x), Math.floor(act.y));
            this.combat.suppressTurnEnd = false;
            ok = true;
          }
        }
        if (ok) {
          actor.ap = 0;
          actor.dmActed = true;
          executed++;
        }
      } catch { /* невалидное действие — игнорируем */ }
    }
    return executed;
  }

  // ---- Применение событий ------------------------------
  async applyEvent(event, hero) {
    if (!event || event.type === 'none') return;
    if (event.type === 'message') {
      this.combat.addLog(`Мастер: ${event.text}`, 'dm');
      return;
    }
    if (event.type === 'heal' && hero) {
      hero.heal(Math.min(hero.maxHp, event.amount ?? 10));
      this.combat.addLog(`Мастер: героя исцеляет на ${event.amount ?? 10}`, 'heal');
      return;
    }
    if (event.type === 'spawn' && event.creature && CREATURES[event.creature]) {
      const count = Math.min(4, event.count ?? 1);
      const placed = [];
      for (let i = 0; i < count; i++) {
        const pos = this.findSpawn(hero);
        if (!pos) break;
        const c = createCreature(event.creature, pos.x, pos.y);
        c.world = this.world;
        this.world.addActor(c);
        placed.push(c);
      }
      if (placed.length) {
        this.combat.addLog(`Мастер: появляются ${placed.map((p) => p.name).join(', ')}`, 'dm');
        this.ui?.flashCombo?.(placed[0].x, placed[0].y, '#c46bff');
      }
    }
  }

  // Поиск безопасной точки спавна (далеко от героя, на земле)
  findSpawn(hero) {
    const spots = [];
    for (let y = 0; y < this.world.h; y++) {
      for (let x = 0; x < this.world.w; x++) {
        const t = this.world.get(x, y);
        if (!t || !this.world.canWalk(x, y)) continue;
        if (this.world.actorAt(x, y)) continue;
        spots.push(t);
      }
    }
    spots.sort((a, b) => {
      const da = Math.hypot(a.x - hero.x, a.y - hero.y);
      const db = Math.hypot(b.x - hero.x, b.y - hero.y);
      return db - da; // дальше от героя
    });
    return spots[Math.floor(Math.random() * Math.min(spots.length, 8))];
  }

  // ---- Выбор клипа озвучки по явной подсказке ----------
  _pickVoice(parsed) {
    const allowed = ['intro', 'round1', 'round2', 'round3', 'round4', 'combo', 'explosion', 'victory', 'defeat', 'talk1', 'talk2', 'talk3', 'talk4', 'talk5', 'talk6'];
    const v = parsed?.voice;
    return allowed.includes(v) ? v : null;
  }

  // ---- Встроенный сценарный мастер --------------------
  // Даёт осмысленную нарративную оболочку без LLM
  scriptedRound(hero, playerText) {
    const enemies = this.world.allActors().filter((a) => !a.isPlayer && !a.isAlly);
    this.status = 'offline';
    this.ui?.setDMStatus('scripted');

    if (playerText) {
      const reply = SCRIPT_REPLIES(playerText, hero, enemies, this.combat.turn, this.world);
      this.combat.addLog(`Мастер: ${reply}`, 'dm');
      return { narration: reply, source: 'script', executed: 0, skipped: 0, voice: 'talk' + ((this.combat.turn % TALK_KEYS.length) + 1) };
    }

    const wCur = WEATHER[this.world?.weather]?.name || 'Ясно';
    const wNext = WEATHER[this.world?.nextWeather]?.name || 'Ясно';
    const windStr = this.world?.wind ? `${this.world.wind.name} ${this.world.wind.arrow}` : 'Восток →';

    // Случайная нарративная атмосфера с учётом погоды и живой среды
    const pool = [
      `Раунд ${this.combat.turn}. Погода: ${wCur} (ожидается: ${wNext}), ветер: ${windStr}. ${enemies.length} враг${enemies.length ? 'ов' : 'а'} на поле.`,
      `Грани реальности дрожат, а ветер (${windStr}) несёт запахи гари и яда. Враги перегруппировываются.`,
      `Над замком сгущается небо — дальше придёт «${wNext}». Используй стихии и рельеф до смены погоды.`,
      `Живое поле дышит: огонь жжёт кусты, лава плавит лёд. ${enemies.length} противник${enemies.length ? 'а' : ''} готовятся к удару.`,
    ];
    const narration = pool[this.combat.turn % pool.length];
    this.combat.addLog(`Мастер: ${narration}`, 'dm');
    return { narration, source: 'script', executed: 0, skipped: 0, voice: 'round' + ((this.combat.turn % 4) + 1) };
  }
}

// Ответы встроенного мастера на свободные вопросы
function SCRIPT_REPLIES(text, hero, enemies, turn, world) {
  const t = text.toLowerCase();
  if (/(привет|hi|hey)/.test(t)) return 'Привет, путник. Мир вокруг тебя динамичен: используй комбинации стихий — огонь на воде, молнии в лужах, взрывы на нефти. Они решат бой.';
  if (/(погод|ветер|дожд|гроз|туман|снег|жар)/.test(t)) {
    const cur = WEATHER[world?.weather]?.name || 'Ясно';
    const next = WEATHER[world?.nextWeather]?.name || 'Ясно';
    const wind = world?.wind ? `${world.wind.name} ${world.wind.arrow}` : 'Восток →';
    return `Сейчас на арене: ${cur}, ветер дует на ${wind}, а в следующем раунде ожидается «${next}». Заклинания воздуха меняют направление ветра и сдувают ядовитые облака.`;
  }
  if (/(призыв|элемент|союзн)/.test(t)) return 'Призванный элементаль сражается на твоей стороне, при ударе и смерти оставляя на клетке свою стихию — идеально для запуска комбо!';
  if (/(как|что|чем|помощ|подсказ)/.test(t)) return 'Советую: (1) наноси один элемент, потом второй — получишь комбинацию; (2) поджигай кусты и бочки; (3) заливая воду перед грозой или молнией, получишь разряд; (4) призывай элементалей для контроля поля.';
  if (/(код|что ты|кто ты)/.test(t)) return 'Я — Мастер этой игры. Моя роль: описывать мир, вести сюжет и управлять врагами. Запусти локальный LLM, и моя роль станет намного живее.';
  if (/(лерн|level|уровень|xp|опыт)/.test(t)) return `Ты уровень ${hero.level}, опыт ${hero.xp}/${hero.xpToNext()}. Убивая врагов, ты будешь становиться сильнее и изучать новые заклинания.`;
  if (/(враг|объект|цель|куда)/.test(t)) return enemies.length
    ? `Сейчас на поле ${enemies.length} врагов: ${enemies.map((e) => e.name).join(', ')}. Но будь осторожен — я могу позвать подкрепление.`
    : 'Поле временно чисто. Но тишина бывает обманчива — держи заклинания наготове.';
  return 'Каждое твоё действие порождает последствия. Смотри на поле битвы: погода, ветер и стихии работают как оружие, а не просто декор.';
}
