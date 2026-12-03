// =============================================================
// DivOS — игровой цикл: ходы, ввод игрока, ходы врагов, раунд.
// Порт main.js (класс Game) на чистое ядро: без браузера, без Blazor.
// Отрисовка и звук идут через IUi/IAudio; паузы между шагами ИИ —
// через injectable delay, чтобы тесты шли мгновенно.
// =============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public class GameLoop
{
    public World World;
    public Combat Combat;
    public DM Dm;
    public Actor Hero;
    public string HeroClass;
    public IUi Ui;
    public IAudio Audio;
    public GameOptions Options;
    public Actor ControlledActor;

    public bool Finished;
    public string Outcome; // "victory" | "defeat"

    public bool RoundRunning => _roundRunning;
    public bool CanPlayerAct => !_roundRunning && !Combat.Busy && !Combat.Over
        && Hero != null && !Hero.IsDead && Hero.Ap > 0 && Hero.MovePerAp > 0;

    readonly Func<int, Task> _delay;
    bool _roundRunning;

    // Снимки для отката хода (god-режим). Кольцевой буфер на MAX_SNAPSHOTS.
    readonly List<GameSnapshot> _snapshots = new();
    const int MAX_SNAPSHOTS = 10;
    public int SnapshotCount => _snapshots.Count;

    // Итог боя: "victory" | "defeat". Веб показывает оверлей.
    public event Action<string> OutcomeReached;

    public GameLoop(IUi ui, IAudio audio, Func<int, Task> delay = null, Func<World, IUi, Combat> combatFactory = null)
    {
        Ui = ui;
        Audio = audio;
        _delay = delay ?? (ms => Task.Delay(ms));
        Combat = combatFactory != null ? combatFactory(null, ui) : new Combat(null, ui);
        Combat.Audio = audio;
        Combat.OnOutcome = outcome => Finish(outcome);
        Dm = new DM(null, Combat, ui);
        Dm.SetConfig(new Dictionary<string, object> { ["enabled"] = false });
        Dm.Status = "scripted";
    }

    // ---- Запуск игры: мир, герой, враги (порт Game.startGame) ----
    // opts задаёт сложность, погоду, перчатки, LLM и звук. null = значения
    // по умолчанию (normal, dynamic weather, sticky gloves, scripted DM).
    public void StartGame(string heroClass, GameOptions opts = null)
    {
        Options = opts ?? new GameOptions();
        HeroClass = heroClass;
        World = new World(STARTER_MAP);
        Combat.World = World;
        Dm.World = World;
        Combat.Turn = 0;
        Combat.Over = false;
        Combat.Outcome = null;
        Combat.Log.Clear();
        Finished = false;
        Outcome = null;
        _roundRunning = false;
        Combat.Busy = false;

        Hero = ActorFactory.CreateHero(heroClass, 10, 12);
        Hero.Ap = 3;
        Hero.World = World;
        // Липкие перчатки — стартовый предмет героя (см. фичу вертикальности).
        if (Options.StickyGloves) Hero.Items["stickyGloves"] = 1;
        World.AddActor(Hero);

        var spawns = new (string Tpl, int X, int Y)[]
        {
            ("goblin", 2, 3), ("goblin", 5, 3), ("archer", 16, 3),
            ("slime", 7, 9), ("brute", 16, 10), ("mage_foe", 14, 6),
        };
        foreach (var s in spawns)
        {
            if (World.CanWalk(s.X, s.Y) && World.ActorAt(s.X, s.Y) == null)
            {
                var c = ActorFactory.CreateCreature(s.Tpl, s.X, s.Y);
                c.World = World;
                // Сложность: множители HP и урона врагов.
                c.MaxHp = (int)Math.Round(c.MaxHp * Options.EnemyHpMul, MidpointRounding.AwayFromZero);
                c.Hp = c.MaxHp;
                c.Attack = (int)Math.Round(c.Attack * Options.EnemyDmgMul, MidpointRounding.AwayFromZero);
                World.AddActor(c);
            }
        }

        // Динамическая погода: если выключена — всегда ясно.
        if (!Options.DynamicWeather) { World.Weather = "clear"; World.NextWeather = "clear"; }

        // Конфиг мастера из настроек (LLM или сценарный).
        Dm.SetConfig(Options.DmConfig());
        Dm.Status = Options.LlmEnabled ? "thinking" : "scripted";
        Ui.SetDMStatus(Dm.Status);
        if (!Options.LlmEnabled)
        {
            Ui.AddDMMessage("Встроенный мастер ведёт игру. Локальный LLM можно подключить в настройках.", "script");
        }
        Ui.AddDMMessage("Ты стоишь на поле, окружённом лесом и руинами. Перед тобой враги, а вокруг — поле, которое можно использовать: лужи, нефть, ящики. Попробуй комбинировать стихии.", "script");
        Audio.Voice("intro");
        SyncUi();
        CaptureSnapshot(); // начальное состояние для отката
    }

    /// <summary>
    /// Запуск партии на карте из редактора (порт Game.startGame(customMap)).
    /// Карта предполагается провалидированной (EditorMapValidator.Validate);
    /// невозможные спавны пропускаются, герой при занятой клетке — на первую свободную.
    /// </summary>
    public void StartGameCustom(EditorMap map, string heroClass, GameOptions opts = null)
    {
        Options = opts ?? new GameOptions();
        HeroClass = heroClass;
        World = new World(map.ToMapRows());
        Combat.World = World;
        Dm.World = World;
        Combat.Turn = 0;
        Combat.Over = false;
        Combat.Outcome = null;
        Combat.Log.Clear();
        Finished = false;
        Outcome = null;
        _roundRunning = false;
        Combat.Busy = false;

        // Герой: спавн из редактора; если он непроходим/занят — первая свободная клетка.
        int hx = map.HeroSpawn?.X ?? 1, hy = map.HeroSpawn?.Y ?? 1;
        if (!World.CanWalk(hx, hy) || World.ActorAt(hx, hy) != null)
        {
            (hx, hy) = FindFreeCell();
        }
        Hero = ActorFactory.CreateHero(heroClass, hx, hy);
        Hero.Ap = 3;
        Hero.World = World;
        if (Options.StickyGloves) Hero.Items["stickyGloves"] = 1;
        World.AddActor(Hero);

        foreach (var s in map.EnemySpawns)
        {
            if (World.CanWalk(s.X, s.Y) && World.ActorAt(s.X, s.Y) == null)
            {
                var c = ActorFactory.CreateCreature(s.Template, s.X, s.Y);
                c.World = World;
                c.MaxHp = (int)Math.Round(c.MaxHp * Options.EnemyHpMul, MidpointRounding.AwayFromZero);
                c.Hp = c.MaxHp;
                c.Attack = (int)Math.Round(c.Attack * Options.EnemyDmgMul, MidpointRounding.AwayFromZero);
                World.AddActor(c);
            }
        }

        if (!Options.DynamicWeather) { World.Weather = "clear"; World.NextWeather = "clear"; }
        Dm.SetConfig(Options.DmConfig());
        Dm.Status = Options.LlmEnabled ? "thinking" : "scripted";
        Ui.SetDMStatus(Dm.Status);
        if (!Options.LlmEnabled)
        {
            Ui.AddDMMessage("Встроенный мастер ведёт игру. Локальный LLM можно подключить в настройках.", "script");
        }
        Ui.AddDMMessage("Ты играешь на собственной карте из редактора. Враги расставлены там, где ты их поставил.", "script");
        Audio.Voice("intro");
        SyncUi();
        CaptureSnapshot();
    }

    /// <summary>Первая свободная проходимая клетка (спираль от края поля).</summary>
    private (int, int) FindFreeCell()
    {
        for (int y = 1; y < World.H - 1; y++)
        {
            for (int x = 1; x < World.W - 1; x++)
            {
                if (World.CanWalk(x, y) && World.ActorAt(x, y) == null) return (x, y);
            }
        }
        return (1, 1);
    }

    // ---- Ввод игрока (порт Game.onClick / Game.onSpell) ----
    public void HandleClick(int x, int y)
    {
        if (_roundRunning || Combat.Over) return;
        try { Combat.HandleClick(x, y); }
        finally { SyncUi(); }
    }

    public void ToggleSpell(string id)
    {
        if (_roundRunning || Combat.Over) return;
        if (Combat.SelectedSpell == id) Combat.CancelSpell();
        else Combat.SelectSpell(id);
        SyncUi();
    }

    public void CancelSpell()
    {
        if (_roundRunning) return;
        Combat.CancelSpell();
        SyncUi();
    }

    // ---- Действия героя (порт Game.rest / Game.usePotion) ----
    public void Rest()
    {
        if (Hero == null || Hero.IsDead || Combat.Busy || _roundRunning) return;
        Hero.RestoreMp(Hero.MaxMp);
        Hero.Heal((int)Math.Round(Hero.MaxHp * 0.3, MidpointRounding.AwayFromZero));
        Combat.SpendAp(Hero, 1);
        Combat.AddLog($"{Hero.Name} отдыхает", "move");
        MaybeEndPlayerTurn();
    }

    public void UsePotion()
    {
        if (Hero == null || Hero.IsDead || Combat.Busy || _roundRunning) return;
        if (!Hero.Items.TryGetValue("potion", out int potions) || potions <= 0)
        {
            Ui.Toast("Нет зелий");
            return;
        }
        Hero.Items["potion"] = potions - 1;
        Hero.Heal((int)Math.Round(Hero.MaxHp * 0.35, MidpointRounding.AwayFromZero));
        Combat.SpendAp(Hero, 1);
        Combat.AddLog($"{Hero.Name} использует зелье", "heal");
        MaybeEndPlayerTurn();
    }

    // Общий хвост Rest/UsePotion/ввода: перерисовать панели и, если АП
    // кончились, отдать ход раунду. Запускается fire-and-forget — как в JS.
    void MaybeEndPlayerTurn()
    {
        SyncUi();
        if (Hero.Ap <= 0) _ = EndPlayerTurnAsync();
    }

    // ---- Бог-режим (порт Game.toggleGodMode) ----
    // Герой не получает урон; при включении лечится до полного HP.
    public void ToggleGodMode()
    {
        if (Hero == null) return;
        Hero.GodMode = !Hero.GodMode;
        if (Hero.GodMode) Hero.Hp = Hero.MaxHp;
        Ui.Toast(Hero.GodMode ? "Бог-режим: включён" : "Бог-режим: выключен");
        SyncUi();
    }

    // ---- Расширенный бог-режим: откат, спавн, управление ----

    /// <summary>Сохраняет снимок состояния для отката. Вызывается в начале хода героя.</summary>
    public void CaptureSnapshot()
    {
        if (World == null) return;
        var snap = new GameSnapshot
        {
            Turn = Combat.Turn,
            Weather = World.Weather,
            NextWeather = World.NextWeather,
            WindDx = World.Wind?.Dx ?? 1,
            WindDy = World.Wind?.Dy ?? 0,
        };
        foreach (var a in World.Actors)
        {
            snap.Actors.Add(new GameSnapshot.ActorSnap
            {
                Actor = a,
                X = a.X, Y = a.Y, Z = a.Z,
                Hp = a.Hp, MaxHp = a.MaxHp,
                Mp = a.Mp, MaxMp = a.MaxMp,
                Ap = a.Ap, Facing = a.Facing,
                IsDead = a.IsDead,
                Statuses = new Dictionary<string, StatusInstance>(a.Statuses),
            });
            if (!a.IsDead) snap.AliveActorIds.Add(a.Id);
        }
        for (int y = 0; y < World.H; y++)
            for (int x = 0; x < World.W; x++)
            {
                var c = World.Get(x, y);
                if (c == null) continue;
                snap.Cells.Add(new GameSnapshot.CellSnap
                {
                    X = x, Y = y, Id = c.Id, Hp = c.Hp,
                    Field = c.Field?.Clone(), Oid = c.Oid, Destroyed = c.Destroyed,
                });
            }
        _snapshots.Add(snap);
        if (_snapshots.Count > MAX_SNAPSHOTS) _snapshots.RemoveAt(0);
    }

    /// <summary>Отматывает состояние на turns ходов назад. Возвращает false если недостаточно снимков.</summary>
    public bool GodRewind(int turns)
    {
        if (turns < 1 || turns > _snapshots.Count) { Ui.Toast("Недостаточно снимков для отката"); return false; }
        var snap = _snapshots[_snapshots.Count - turns];

        // Клетки
        foreach (var cs in snap.Cells)
        {
            var c = World.Get(cs.X, cs.Y);
            if (c == null) continue;
            c.Id = cs.Id; c.Hp = cs.Hp;
            c.Field = cs.Field; c.Oid = cs.Oid; c.Destroyed = cs.Destroyed;
        }
        // Убираем актёров, которых не было в снимке (призванные после)
        var aliveIds = snap.AliveActorIds;
        World.Actors.RemoveAll(a => !aliveIds.Contains(a.Id) && !a.IsPlayer);
        // Восстанавливаем актёров
        foreach (var asnap in snap.Actors)
        {
            var a = asnap.Actor;
            a.X = asnap.X; a.Y = asnap.Y; a.Z = asnap.Z;
            a.Hp = asnap.Hp; a.MaxHp = asnap.MaxHp;
            a.Mp = asnap.Mp; a.MaxMp = asnap.MaxMp;
            a.Ap = asnap.Ap; a.Facing = asnap.Facing;
            a.IsDead = asnap.IsDead; a.JustDied = false;
            a.Statuses = new Dictionary<string, StatusInstance>(asnap.Statuses);
            if (!asnap.IsDead && !World.Actors.Contains(a)) World.Actors.Add(a);
        }
        // Состояние игры
        Combat.Turn = snap.Turn;
        World.Weather = snap.Weather;
        World.NextWeather = snap.NextWeather;
        if (World.Wind != null) { World.Wind.Dx = snap.WindDx; World.Wind.Dy = snap.WindDy; }
        Combat.Over = false; Combat.Busy = false;
        Combat.SelectedSpell = null;
        Finished = false; Outcome = null;
        _roundRunning = false;
        ControlledActor = null;
        Combat.PlayerActorOverride = null;
        if (Hero != null && !Hero.IsDead) Hero.Ap = 3;
        _snapshots.RemoveRange(_snapshots.Count - turns, turns);
        Ui.Toast($"Отмотано на {turns} ход(а/ов)");
        SyncUi();
        return true;
    }

    /// <summary>Создаёт врага шаблона template в клетке (x,y).</summary>
    public bool GodSpawnEnemy(string template, int x, int y)
    {
        if (World == null) return false;
        if (!World.CanWalk(x, y) || World.ActorAt(x, y) != null)
        { Ui.Toast("Клетка занята или непроходима"); return false; }
        var c = ActorFactory.CreateCreature(template, x, y);
        c.World = World;
        World.AddActor(c);
        Ui.Toast($"Создан: {c.Name} в ({x},{y})");
        SyncUi();
        return true;
    }

    /// <summary>Убирает актёра по id (не героя).</summary>
    public bool GodRemoveEnemy(int actorId)
    {
        if (World == null) return false;
        var a = World.Actors.Find(x => x.Id == actorId);
        if (a == null || a.IsPlayer) { Ui.Toast("Нельзя убрать: не найден или герой"); return false; }
        var name = a.Name;
        World.RemoveActor(a);
        Ui.Toast($"Убран: {name}");
        SyncUi();
        return true;
    }

    /// <summary>Берёт под управление врага: клики двигают его вместо героя.</summary>
    public bool GodControlEnemy(int actorId)
    {
        if (World == null) return false;
        var a = World.Actors.Find(x => x.Id == actorId);
        if (a == null || a.IsPlayer || a.IsDead) { Ui.Toast("Нельзя управлять: не найден, герой или мёртв"); return false; }
        ControlledActor = a;
        Combat.PlayerActorOverride = a;
        a.Ap = 3;
        Ui.Toast($"Управление: {a.Name}");
        SyncUi();
        return true;
    }

    /// <summary>Отпускает управление врагом — возврат к герою.</summary>
    public void EndControl()
    {
        if (ControlledActor != null)
        {
            var name = ControlledActor.Name;
            ControlledActor = null;
            Combat.PlayerActorOverride = null;
            Ui.Toast($"Управление отпущено: {name}");
            SyncUi();
        }
    }

    // ---- Вопрос мастеру (порт Game.askDM) ----
    public async Task AskDM(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return;
        if (_roundRunning) { Ui.Toast("Подождите конца раунда"); return; }
        _roundRunning = true;
        Ui.SetDMStatus("thinking");
        try
        {
            var res = await Dm.RunRound(Hero, text);
            Ui.AddDMMessage(res.Narration, res.Source);
            Audio.PlayMaster(res.Voice);
            SyncUi();
        }
        catch (Exception e)
        {
            Ui.AddDMMessage("Мастер не ответил: " + e.Message, "script");
        }
        _roundRunning = false;
        Ui.SetDMStatus(Dm.Status);
    }

    // ---- Окончание хода героя (порт Game.endPlayerTurn) ----
    public async Task EndPlayerTurnAsync()
    {
        if (_roundRunning || Combat.Over || Hero == null || World == null) return;
        _roundRunning = true;
        Combat.Busy = true;
        Combat.Turn += 1;
        Ui.SetDMStatus("thinking");

        try
        {
            // 0) Ход призванных союзников (элементалей)
            foreach (var ally in World.AllActors().ToList())
            {
                if (!ally.IsAlly || ally.IsDead) continue;
                await Combat.AllyTurn(ally);
                SyncUi();
                if (Combat.Over) break;
                await _delay(150);
            }

            // 1) Мастер описывает мир и может выдать действия врагов / события
            if (!Combat.Over)
            {
                var res = await Dm.RunRound(Hero);
                Ui.AddDMMessage(res.Narration, res.Source);
                Audio.PlayMaster(res.Voice);
                SyncUi();
            }

            // 2) Враги, за которые мастер не взялся — стандартный ИИ
            if (!Combat.Over)
            {
                foreach (var e in World.AllActors().ToList())
                {
                    if (e.IsPlayer || e.IsAlly || e.IsDead) continue;
                    if (e.DmActed) { e.DmActed = false; e.Ap = 0; continue; }
                    await Combat.EnemyTurn(e);
                    SyncUi();
                    if (Combat.Over) break;
                    await _delay(200);
                }
            }

            // 3) Живая среда + динамическая погода + спад полей
            if (!Combat.Over)
            {
                World.TickFields();
                foreach (var ev in (World.LastEnvEvents ?? new List<EnvEvent>()).Take(3))
                {
                    Combat.AddLog(ev.Text, "effect");
                }
                var wRes = World.TickWeather();
                foreach (var ev in wRes.Events)
                {
                    if (ev.Kind == "weather" && ev.Text != null) Combat.AddLog(ev.Text, "effect");
                    if (ev.Kind == "weather_hit" && ev.Actor != null)
                    {
                        Ui.FlashActor(ev.Actor, "electricity");
                        Ui.FloatDamage(ev.Actor, ev.Dmg, "electricity");
                    }
                }
                Combat.ResolveDeaths(Hero);
                // Поле могло опустеть ещё до раунда (например, враги сняты
                // сценарием) — фиксируем победу, чтобы раунд не зависал.
                if (!Combat.Over && !World.AllActors().Any(a => a.Team == "enemy" && !a.IsDead))
                {
                    Finish("victory");
                }
            }

            // 4) Новый тур героя
            if (!Combat.Over)
            {
                Combat.StartTurn(Hero);
                if (!Combat.Over) Hero.Ap = 3;
                CaptureSnapshot(); // снимок для отката этого хода
            }
        }
        finally
        {
            _roundRunning = false;
            Combat.Busy = false;
            if (Combat.Over) Finish(null);
            SyncUi();
            Ui.SetDMStatus(Dm.Status);
        }
    }

    void Finish(string result)
    {
        if (Finished) return;
        Finished = true;
        Combat.Over = true;
        Combat.Busy = false;
        bool win = result != null ? result == "victory" : (Hero == null || !Hero.IsDead);
        Outcome = win ? "victory" : "defeat";
        Audio.Voice(win ? "victory" : "defeat");
        OutcomeReached?.Invoke(Outcome);
    }

    // Обновление панелей (порт Game.syncUI). Конкретную доставку делает IUi.
    public void SyncUi()
    {
        Ui.RenderHero();
        Ui.RenderSpells();
        Ui.RenderLog();
        Ui.HighlightMove();
        Ui.Refresh();
    }
}
}
