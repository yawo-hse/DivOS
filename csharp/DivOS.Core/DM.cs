// ============================================================
// DivOS — Мастер (DnD-master)
// Прямой перенос js/dm.js без рефакторинга.
// LLM-вызовы (fetch к Ollama/OpenAI) в headless-сборке заглушены —
// всегда возвращается "offline", и работает встроенный сценарный мастер.
// Когда появится Blazor-хост, LLM-часть можно подключить через HttpClient.
// ============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public class DM
{
    public World World;
    public Combat Combat;
    public IUi Ui;
    public DMConfig Config_ = new()
    {
        Enabled = false,
        Provider = "ollama",
        BaseUrl = "http://localhost:11434",
        Model = "llama3.1:8b",
        Temperature = 0.8,
    };
    public string Status = "idle";
    public List<HistoryEntry> History = new();
    public int MaxHistory = 14;

    public DM(World world, Combat combat, IUi ui)
    {
        World = world;
        Combat = combat;
        Ui = ui;
    }

    public void SetConfig(Dictionary<string, object> patch)
    {
        if (patch.TryGetValue("enabled", out var enabled)) Config_.Enabled = Convert.ToBoolean(enabled);
        if (patch.TryGetValue("provider", out var provider)) Config_.Provider = (string)provider;
        if (patch.TryGetValue("baseUrl", out var url)) Config_.BaseUrl = (string)url;
        if (patch.TryGetValue("model", out var model)) Config_.Model = (string)model;
        if (patch.TryGetValue("temperature", out var temp)) Config_.Temperature = Convert.ToDouble(temp);
    }

    public Task<bool> Ping()
    {
        Status = "offline";
        return Task.FromResult(false);
    }

    public Dictionary<string, object> StateSummary(Actor hero)
    {
        var all = World.AllActors();
        var enemies = all.Where(a => !a.IsPlayer && !a.IsAlly).ToList();
        var allies = all.Where(a => a.IsAlly).ToList();
        var fields = new List<string>();
        foreach (var row in World.Tiles)
        {
            foreach (var t in row)
            {
                if (t.Fields == null) continue;
                foreach (var f in t.Fields)
                {
                    string elName = ELEMENTS.GetValueOrDefault(f.El)?.Name ?? f.El;
                    fields.Add($"({t.X},{t.Y}):{elName}");
                }
            }
        }
        return new Dictionary<string, object>
        {
            ["turn"] = Combat.Turn,
            ["hero"] = hero?.Serialize(),
            ["allies"] = allies.Select(a => a.Serialize()).ToList(),
            ["enemies"] = enemies.Select(a => a.Serialize()).ToList(),
            ["weather"] = WEATHER.GetValueOrDefault(World.Weather)?.Name ?? World.Weather ?? "Ясно",
            ["nextWeather"] = WEATHER.GetValueOrDefault(World.NextWeather)?.Name ?? World.NextWeather ?? "Ясно",
            ["wind"] = World.Wind != null ? $"{World.Wind.Name} {World.Wind.Arrow}" : "Восток →",
            ["fields"] = fields.Take(40).ToList(),
            ["log"] = Combat.Log.TakeLast(12).Select(l => l.Text).ToList(),
        };
    }

    public List<HistoryEntry> BuildMessages(Actor hero, string playerText)
    {
        var state = StateSummary(hero);
        string sys = $@"Ты — Мастер в тактической РПГ, напоминающей Divinity: Original Sin 2 и Baldur's Gate 3.
Твои задачи:
1. Говори от лица мира: опиши окружение, погоду, ветер, распространение стихий, действия союзников и врагов.
2. Управляй врагами через ""actions"" — твои действия заменяют/добавляются к ИИ.
3. Иногда инициируй события (""event""): появление врагов, награды, подсказки.

Состояние мира:
- Погода: {state["weather"]} (прогноз: {state["nextWeather"]}), ветер: {state["wind"]}
- Актор героя: {JsonSerializer.Serialize(state["hero"])}
- Союзники (элементали): {JsonSerializer.Serialize(state["allies"])}
- Враги: {JsonSerializer.Serialize(state["enemies"])}
- Поля стихий на карте: {string.Join(", ", (List<string>)state["fields"])}
- Недавние события: {string.Join("; ", (List<string>)state["log"])}

Действия (actions) должны быть одного из типов:
- {{""who"":""имя_врага или его id (число)"",""type"":""move"",""x"":целеваяX,""y"":целеваяY}}
- {{""who"":""имя_врага или его id (число)"",""type"":""attack"",""target"":""имя_героя""}}
- {{""who"":""имя_врага или его id (число)"",""type"":""cast"",""spell"":""fireball"",""x"":x,""y"":y}}
- {{""who"":""имя_врага или его id (число)"",""type"":""wait""}}
""who"" должно точно совпадать с именем врага или быть его числовым id.
Учти дружественный огонь: зоны заклинаний и комбо бьют всех в зоне, кроме самого кастера.

События (event):
- {{""type"":""none""}} — ничего
- {{""type"":""spawn"",""creature"":""goblin"",""x"":x,""y"":y,""count"":1}}
- {{""type"":""message"",""text"":""...""}}
- {{""type"":""heal"",""amount"":20}}

Верни ОДНОЙ строкой строгий JSON без пояснений:
{{""narration"":""..."",""actions"":[...],""event"":{{...}},""voice"":""round1|round2|round3|round4|combo|explosion|victory|defeat|talk1|talk2|talk3|talk4|talk5|talk6|intro""}}
Где voice — какую озвучку озвучить реплику.";

        string user = playerText != null
            ? $"Героя интересует: \"{playerText}\". Ответь как Мастер и, если уместно, выдай JSON с narration/actions/event."
            : $"Прошедший раунд {state["turn"]}. Героем только что были завершены свои действия. Опиши произошедшее и выдай JSON с narration/actions/event.";

        var messages = new List<HistoryEntry>
        {
            new() { Role = "system", Content = sys },
        };
        messages.AddRange(History.TakeLast(MaxHistory));
        messages.Add(new() { Role = "user", Content = user });
        return messages;
    }

    public Task<string> CallLLM(List<HistoryEntry> messages)
    {
        throw new NotImplementedException("LLM-вызовы не реализованы в головной сборке. Используйте ScriptedRound.");
    }

    public ParsedResponse Parse(string text)
    {
        try
        {
            var obj = JsonSerializer.Deserialize<JsonElement>(text);
            return new ParsedResponse
            {
                Narration = obj.TryGetProperty("narration", out var n) ? n.GetString() ?? "" : "",
                Actions = obj.TryGetProperty("actions", out var a) && a.ValueKind == JsonValueKind.Array
                    ? a.EnumerateArray().Select(x => JsonSerializer.Deserialize<DMAction>(x.GetRawText())).ToList()
                    : new(),
                Event = obj.TryGetProperty("event", out var e)
                    ? JsonSerializer.Deserialize<DMEvent>(e.GetRawText())
                    : new DMEvent { Type = "none" },
            };
        }
        catch
        {
            return null;
        }
    }

    public async Task<RoundResult> RunRound(Actor hero, string playerText = null)
    {
        Status = "thinking";
        Ui?.SetDMStatus("thinking");

        bool llmOk = Config_.Enabled;
        if (llmOk) llmOk = await Ping();

        if (llmOk)
        {
            try
            {
                var messages = BuildMessages(hero, playerText);
                var raw = await CallLLM(messages);
                var parsed = Parse(raw);
                if (parsed != null)
                {
                    Status = "online";
                    History.Add(new HistoryEntry { Role = "assistant", Content = parsed.Narration });
                    if (History.Count > MaxHistory) History.RemoveAt(0);
                    await ApplyEvent(parsed.Event, hero);
                    int executed = await ApplyActions(parsed.Actions, hero);
                    return new RoundResult
                    {
                        Narration = parsed.Narration,
                        Source = "llm",
                        Executed = executed,
                        Skipped = parsed.Actions.Count - executed,
                        Voice = null,
                    };
                }
            }
            catch (Exception e)
            {
                Status = "offline";
                Ui?.Toast($"LLM недоступен: {e.Message} — использую встроенного мастера");
            }
        }

        return ScriptedRound(hero, playerText);
    }

    // ---- Режиссёр встречи (контентный контур, Director.cs) ----
    /// <summary>Потрачено бюджета подкреплений в текущем бою (Content.ThreatOf).</summary>
    public int ReinforceSpent;
    /// <summary>Пощада встречи уже использована.</summary>
    public bool MercyUsed;

    public void ResetEncounterState() { ReinforceSpent = 0; MercyUsed = false; }

    public DirectorContext BuildDirectorContext(Actor hero, EncounterDef enc, string playerText = null)
    {
        return new DirectorContext
        {
            Turn = Combat?.Turn ?? 0,
            HeroHp = hero?.Hp ?? 0, HeroMaxHp = hero?.MaxHp ?? 0, HeroLevel = hero?.Level ?? 1,
            EnemiesAlive = World?.AllActors().Count(a => !a.IsPlayer && !a.IsAlly) ?? 0,
            Weather = World?.Weather, PlayerText = playerText, Encounter = enc,
            ReinforceSpent = ReinforceSpent, MercyUsed = MercyUsed,
        };
    }

    /// <summary>
    /// Раунд через режиссёра: предложение (скрипт/LLM) применяет ядро.
    /// Подкрепления режутся остатком бюджета встречи и учитываются по факту
    /// появления; несуществующее существо не появляется и бюджет не тратит.
    /// Пощада засчитывается только если встреча её разрешает.
    /// </summary>
    public async Task<RoundResult> RunDirectorRound(IDirector director, Actor hero, EncounterDef enc, string playerText = null)
    {
        var ctx = BuildDirectorContext(hero, enc, playerText);
        var plan = await director.PlanRoundAsync(ctx) ?? new ParsedResponse { Event = new DMEvent { Type = "none" } };
        string source = director is FallbackDirector f ? f.LastSource : director.Source;
        Status = source == "llm" ? "online" : "offline";
        Ui?.SetDMStatus(source == "llm" ? "online" : "scripted");
        if (!string.IsNullOrEmpty(plan.Narration)) Combat.AddLog($"Мастер: {plan.Narration}", "dm");

        var ev = plan.Event;
        if (ev?.Type == "spawn")
        {
            int threat = Content.ThreatOf(ev.Creature);
            if (threat > 0)
            {
                int left = enc != null ? Math.Max(0, enc.ReinforceBudget - ReinforceSpent) : int.MaxValue;
                int count = Math.Min(ev.Count ?? 1, left / threat);
                if (count > 0)
                {
                    int before = World.AllActors().Count;
                    await ApplyEvent(new DMEvent { Type = "spawn", Creature = ev.Creature, Count = count }, hero);
                    ReinforceSpent += Math.Max(0, World.AllActors().Count - before) * threat;
                }
            }
        }
        else if (ev?.Type == "heal")
        {
            if (enc == null || (enc.Mercy && !MercyUsed)) { await ApplyEvent(ev, hero); MercyUsed = true; }
        }
        else await ApplyEvent(ev, hero);

        int executed = await ApplyActions(plan.Actions, hero);
        return new RoundResult
        {
            Narration = plan.Narration, Source = source, Executed = executed,
            Skipped = (plan.Actions?.Count ?? 0) - executed, Voice = PickVoice(plan),
        };
    }

    public async Task<int> ApplyActions(List<DMAction> actions, Actor hero)
    {
        var all = World.AllActors().Where(a => !a.IsPlayer && !a.IsAlly).ToList();
        var byId = new Dictionary<int, Actor>();
        foreach (var a in all) byId[a.Id] = a;
        int executed = 0;
        foreach (var act in actions ?? new())
        {
            if (act == null) continue;
            Actor actor = null;
            int whoId = -1;
            if (int.TryParse(act.Who?.ToString() ?? "", out var idNum)) whoId = idNum;
            if (whoId > 0 && byId.TryGetValue(whoId, out var byIdActor)) actor = byIdActor;
            if (actor == null && act.Who != null)
            {
                string whoName = act.Who.ToString();
                var same = all.Where(a => a.Name == whoName).ToList();
                if (same.Count == 1) actor = same[0];
                else if (same.Count > 1)
                {
                    int tx = (int)(act.X ?? (hero != null ? hero.X : 0));
                    int ty = (int)(act.Y ?? (hero != null ? hero.Y : 0));
                    actor = same.OrderBy(a => (a.X - tx) * (a.X - tx) + (a.Y - ty) * (a.Y - ty)).ThenBy(a => a.Id).FirstOrDefault();
                }
            }
            if (actor == null || actor.IsPlayer) continue;
            try
            {
                bool ok = false;
                if (act.Type == "wait")
                {
                    ok = true;
                }
                else if (act.Type == "move" && act.X.HasValue)
                {
                    var t = World.Get(World.CellOfBoard(act.X.Value), World.CellOfBoard(act.Y.Value));
                    if (t != null && World.CanWalk(t.X, t.Y) && World.ActorAt(t.X, t.Y) == null)
                    {
                        actor.MoveTo(t.X, t.Y, World, null);
                        ok = true;
                    }
                }
                else if (act.Type == "attack")
                {
                    Combat.SuppressTurnEnd = true;
                    Combat.DoAttack(actor, hero);
                    Combat.SuppressTurnEnd = false;
                    ok = true;
                }
                else if (act.Type == "cast" && act.Spell != null)
                {
                    var s = SPELLS.GetValueOrDefault(act.Spell);
                    if (s != null && actor.KnowsSpell(act.Spell))
                    {
                        Combat.SuppressTurnEnd = true;
                        // PR10: каст от дробной точки DM (клетка — с центром в целой точке,
                        // как у клика героя), а не от угла floor-клетки.
                        double px = act.X ?? actor.X, py = act.Y ?? actor.Y;
                        Combat.CastSpell(actor, s, (int)Math.Floor(px + 0.5), (int)Math.Floor(py + 0.5), px, py);
                        Combat.SuppressTurnEnd = false;
                        ok = true;
                    }
                }
                if (ok)
                {
                    actor.Ap = 0;
                    actor.DmActed = true;
                    executed++;
                }
            }
            catch { }
        }
        return executed;
    }

    public async Task ApplyEvent(DMEvent ev, Actor hero)
    {
        if (ev == null || ev.Type == "none") return;
        if (ev.Type == "message")
        {
            Combat.AddLog($"Мастер: {ev.Text}", "dm");
            return;
        }
        if (ev.Type == "heal" && hero != null)
        {
            int amount = ev.Amount ?? 10;
            hero.Heal(Math.Min(hero.MaxHp, amount));
            Combat.AddLog($"Мастер: героя исцеляет на {amount}", "heal");
            return;
        }
        if (ev.Type == "spawn" && ev.Creature != null && CREATURES.ContainsKey(ev.Creature))
        {
            int count = Math.Min(4, ev.Count ?? 1);
            var placed = new List<Actor>();
            for (int i = 0; i < count; i++)
            {
                var pos = FindSpawn(hero);
                if (pos == null) break;
                var c = ActorFactory.CreateCreature(ev.Creature, pos.X, pos.Y);
                c.World = World;
                World.AddActor(c);
                placed.Add(c);
            }
            if (placed.Count > 0)
            {
                Combat.AddLog($"Мастер: появляются {string.Join(", ", placed.Select(p => p.Name))}", "dm");
                Ui?.FlashCombo(placed[0].X, placed[0].Y, "#c46bff");
            }
        }
    }

    public Cell FindSpawn(Actor hero)
    {
        var spots = new List<Cell>();
        for (int y = 0; y < World.H; y++)
        {
            for (int x = 0; x < World.W; x++)
            {
                var t = World.Get(x, y);
                if (t == null || !World.CanWalk(x, y)) continue;
                if (World.ActorAt(x, y) != null) continue;
                spots.Add(t);
            }
        }
        spots.Sort((a, b) =>
        {
            double da = Math.Sqrt((a.X - hero.X) * (a.X - hero.X) + (a.Y - hero.Y) * (a.Y - hero.Y));
            double db = Math.Sqrt((b.X - hero.X) * (b.X - hero.X) + (b.Y - hero.Y) * (b.Y - hero.Y));
            return db.CompareTo(da);
        });
        int take = Math.Min(spots.Count, 8);
        if (take == 0) return null;
        return spots[Random.Shared.Next(take)];
    }

    public string PickVoice(ParsedResponse parsed)
    {
        var allowed = new[] { "intro", "round1", "round2", "round3", "round4", "combo", "explosion", "victory", "defeat", "talk1", "talk2", "talk3", "talk4", "talk5", "talk6" };
        return allowed.Contains(parsed?.Voice) ? parsed.Voice : null;
    }

    public RoundResult ScriptedRound(Actor hero, string playerText)
    {
        var enemies = World.AllActors().Where(a => !a.IsPlayer && !a.IsAlly).ToList();
        Status = "offline";
        Ui?.SetDMStatus("scripted");

        if (playerText != null)
        {
            string reply = ScriptReplies(playerText, hero, enemies, Combat.Turn, World);
            Combat.AddLog($"Мастер: {reply}", "dm");
            return new RoundResult
            {
                Narration = reply,
                Source = "script",
                Executed = 0,
                Skipped = 0,
                Voice = "talk" + ((Combat.Turn % 6) + 1),
            };
        }

        string wCur = WEATHER.GetValueOrDefault(World?.Weather)?.Name ?? "Ясно";
        string wNext = WEATHER.GetValueOrDefault(World?.NextWeather)?.Name ?? "Ясно";
        string windStr = World?.Wind != null ? $"{World.Wind.Name} {World.Wind.Arrow}" : "Восток →";

        var pool = new[]
        {
            $"Раунд {Combat.Turn}. Погода: {wCur} (ожидается: {wNext}), ветер: {windStr}. {enemies.Count} враг{(enemies.Count != 0 ? "ов" : "а")} на поле.",
            $"Грани реальности дрожат, а ветер ({windStr}) несёт запахи гари и яда. Враги перегруппировываются.",
            $"Над замком сгущается небо — дальше придёт «{wNext}». Используй стихии и рельеф до смены погоды.",
            $"Живое поле дышит: огонь жжёт кусты, лава плавит лёд. {enemies.Count} противник{(enemies.Count != 0 ? "а" : "")} готовятся к удару.",
        };
        string narration = pool[Combat.Turn % pool.Length];
        Combat.AddLog($"Мастер: {narration}", "dm");
        return new RoundResult
        {
            Narration = narration,
            Source = "script",
            Executed = 0,
            Skipped = 0,
            Voice = "round" + ((Combat.Turn % 4) + 1),
        };
    }

    private static string ScriptReplies(string text, Actor hero, List<Actor> enemies, int turn, World world)
    {
        string t = text.ToLower();
        if (t.Contains("привет") || t.Contains("hi") || t.Contains("hey"))
            return "Привет, путник. Мир вокруг тебя динамичен: используй комбинации стихий — огонь на воде, молнии в лужах, взрывы на нефти. Они решат бой.";
        if (t.Contains("погод") || t.Contains("ветер") || t.Contains("дожд") || t.Contains("гроз") || t.Contains("туман") || t.Contains("снег") || t.Contains("жар"))
        {
            string cur = WEATHER.GetValueOrDefault(world?.Weather)?.Name ?? "Ясно";
            string next = WEATHER.GetValueOrDefault(world?.NextWeather)?.Name ?? "Ясно";
            string wind = world?.Wind != null ? $"{world.Wind.Name} {world.Wind.Arrow}" : "Восток →";
            return $"Сейчас на арене: {cur}, ветер дует на {wind}, а в следующем раунде ожидается «{next}». Заклинания воздуха меняют направление ветра и сдувают ядовитые облака.";
        }
        if (t.Contains("призыв") || t.Contains("элемент") || t.Contains("союзн"))
            return "Призванный элементаль сражается на твоей стороне, при ударе и смерти оставляя на клетке свою стихию — идеально для запуска комбо!";
        if (t.Contains("как") || t.Contains("что") || t.Contains("чем") || t.Contains("помощ") || t.Contains("подсказ"))
            return "Советую: (1) наноси один элемент, потом второй — получишь комбинацию; (2) поджигай кусты и бочки; (3) заливая воду перед грозой или молнией, получишь разряд; (4) призывай элементалей для контроля поля.";
        if (t.Contains("код") || t.Contains("что ты") || t.Contains("кто ты"))
            return "Я — Мастер этой игры. Моя роль: описывать мир, вести сюжет и управлять врагами. Запусти локальный LLM, и моя роль станет намного живее.";
        if (t.Contains("лерн") || t.Contains("level") || t.Contains("уровень") || t.Contains("xp") || t.Contains("опыт"))
            return $"Ты уровень {hero.Level}, опыт {hero.Xp}/{hero.XpToNext()}. Убивая врагов, ты будешь становиться сильнее и изучать новые заклинания.";
        if (t.Contains("враг") || t.Contains("объект") || t.Contains("цель") || t.Contains("куда"))
            return enemies.Count != 0
                ? $"Сейчас на поле {enemies.Count} врагов: {string.Join(", ", enemies.Select(e => e.Name))}. Но будь осторожен — я могу позвать подкрепление."
                : "Поле временно чисто. Но тишина бывает обманчива — держи заклинания наготове.";
        return "Каждое твоё действие порождает последствия. Смотри на поле битвы: погода, ветер и стихии работают как оружие, а не просто декор.";
    }
}

public class DMConfig
{
    public bool Enabled;
    public string Provider;
    public string BaseUrl;
    public string Model;
    public double Temperature;
}

public class HistoryEntry
{
    public string Role;
    public string Content;
}

public class DMAction
{
    public object Who;
    public string Type;
    public double? X;
    public double? Y;
    public string Target;
    public string Spell;
}

public class DMEvent
{
    public string Type;
    public string Text;
    public int? Amount;
    public string Creature;
    public int? Count;
}

public class ParsedResponse
{
    public string Narration;
    public List<DMAction> Actions = new();
    public DMEvent Event;
    public string Voice;
}

public class RoundResult
{
    public string Narration;
    public string Source;
    public int Executed;
    public int Skipped;
    public string Voice;
}
}
