// =============================================================
// DivOS — игровой цикл: ходы, ввод игрока, ходы врагов, раунд.
// Порт main.js (класс Game) на чистое ядро: без браузера, без Blazor.
// ============================================================
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public class GameLoop
{
    public World World; public Combat Combat; public DM Dm;
    public Actor Hero; public string HeroClass;
    public IUi Ui; public IAudio Audio; public GameOptions Options;
    public Actor ControlledActor;
    public bool Finished; public string Outcome;
    public bool RoundRunning => _roundRunning;
    public bool CanPlayerAct => !_roundRunning && !Combat.Busy && !Combat.Over
        && Hero != null && !Hero.IsDead
        && (Peaceful
            ? (ControlledActor ?? Hero) is { IsDead: false }
            : (ControlledActor ?? Hero) is { IsDead: false, Ap: > 0, MoveBudgetM: > 0 });
    /// <summary>Действий (АП) за ход у героя/управляемого врага — настройка админки (TuneAp), 1–9.</summary>
    public static int PlayerAp { get; private set; } = 3;
    readonly Func<int, Task> _delay;
    bool _roundRunning;
    readonly List<GameSnapshot> _snapshots = new();
    const int MAX_SNAPSHOTS = 10;
    public int SnapshotCount => _snapshots.Count;
    public event Action<string> OutcomeReached;

    /// <summary>Этап 1 «живые пропы»: вердикт ядра по пачке фактов от
    /// JS-физики (полёт пропа). Мир валидирует цель и капает урон; здесь —
    /// float-текст и запись в журнал боя. Возвращает число принятых фактов.</summary>
    /// <summary>Заклинание «Перестановка»: валидация цены, вердикт ядра
    /// (World.RelocateProp), журнал. Гибрид: клетку меняет ядро, позу между
    /// командами держит JS-физика; осадка приходит бесплатно (RelocateSettle).</summary>
    public bool RelocateProp(int oid, double fx, double fy, double fz, double sx, double sy, double sz)
    {
        var a = ControlledActor ?? Hero;
        if (a == null || a.IsDead) return false;
        var spell = Config.SPELLS.GetValueOrDefault("relocate");
        if (spell == null) return false;
        if (a.Mp < spell.Mp) { Ui?.Toast("Не хватает маны"); return false; }
        if (a.Ap < spell.Ap) { Ui?.Toast("Не хватает действий"); return false; }
        bool ok = World.RelocateProp(oid, fx, fy, fz, sx, sy, sz);
        if (!ok) { Ui?.Toast("Здесь предмету не место"); return false; }
        a.Mp -= spell.Mp;
        a.Ap -= spell.Ap;
        Combat?.AddLog($"{a.Name} переставил предмет в ({fx:F1}, {fy:F1}, {fz:F1} м).", "info");
        SyncUi();
        return true;
    }

    public int ApplyPropImpacts(List<CollisionFact> facts)
    {
        if (facts == null || facts.Count == 0) return 0;
        int accepted = 0;
        foreach (var f in facts)
        {
            CollisionFact fact;
            try { fact = World.ApplyPropImpact(f); }
            catch { continue; }
            if (fact == null) continue;
            accepted++;
            if (fact.AppliedDamage > 0)
            {
                var a = World.Actors.FirstOrDefault(x => x.Id == fact.TargetActorId);
                if (a != null) Ui?.FloatDamage(a, fact.AppliedDamage, "physical");
                Combat?.AddLog($"{a?.Name ?? "Актёр"} сбит летящим телом ({fact.Speed:F1} м/с): −{fact.AppliedDamage}", "info");
            }
        }
        return accepted;
    }

    public GameLoop(IUi ui, IAudio audio, Func<int, Task> delay = null, Func<World, IUi, Combat> combatFactory = null)
    {
        Ui = ui; Audio = audio;
        _delay = delay ?? (ms => Task.Delay(ms));
        Combat = combatFactory != null ? combatFactory(null, ui) : new Combat(null, ui);
        Combat.Audio = audio; Combat.OnOutcome = outcome => Finish(outcome);
        Dm = new DM(null, Combat, ui);
        Dm.SetConfig(new Dictionary<string, object> { ["enabled"] = false });
        Dm.Status = "scripted";
    }

    /// <summary>Мирный режим (карта «Холмы»): без врагов, победа не засчитывается.</summary>
    public bool Peaceful { get; private set; }

    /// <summary>Текущая встреча (карточка Content.ENCOUNTERS); null — мирная карта или редактор.</summary>
    public EncounterDef Encounter { get; private set; }

    public void StartGame(string heroClass, GameOptions opts = null, string mapId = null)
    {
        StartCore(heroClass, opts, mapId, Content.ENCOUNTERS[Content.DefaultEncounterId], null);
    }

    /// <summary>
    /// Запуск встречи кампании (заготовка саги «Кампания»): карта и враги из
    /// карточки, герой — с перенесённым прогрессом (уровень, заклинания,
    /// предметы, перки, HP). Раунды пока ведёт прежний мастер (DM.RunRound).
    /// </summary>
    public void StartEncounter(EncounterDef encounter, HeroProgress progress, GameOptions opts = null)
    {
        if (encounter == null) throw new ArgumentNullException(nameof(encounter));
        StartCore(progress?.HeroClass ?? HeroClass ?? "warrior", opts, encounter.MapId, encounter, progress);
    }

    private void StartCore(string heroClass, GameOptions opts, string mapId, EncounterDef encounter, HeroProgress progress)
    {
        Options = opts ?? new GameOptions();
        HeroClass = heroClass;
        var mapDef = Config.ResolveMap(mapId);
        Peaceful = mapDef?.Peaceful == true;
        World = mapDef != null ? new World(mapDef.Rows, mapDef.Elev) : new World(STARTER_MAP);
        World.ExplorePeaceful = Peaceful;
        Combat.World = World; Dm.World = World;
        Combat.Turn = 0; Combat.Over = false; Combat.Outcome = null; Combat.Log.Clear();
        Finished = false; Outcome = null; _roundRunning = false; Combat.Busy = false;
        int sx = mapDef?.SpawnX ?? 10, sy = mapDef?.SpawnY ?? 12;
        if (!World.CanWalk(sx, sy) || World.ActorAt(sx, sy) != null) { sx = 10; sy = 12; }
        Hero = ActorFactory.CreateHero(heroClass, sx, sy);
        progress?.ApplyTo(Hero);
        Hero.Ap = PlayerAp; Hero.World = World;
        if (Options.StickyGloves) Hero.Items["stickyGloves"] = 1;
        World.AddActor(Hero);
        Encounter = Peaceful ? null : encounter;
        Dm.ResetEncounterState();
        if (Peaceful) { Ui.AddDMMessage("Мирный полигон «Холмы»: свободное перемещение по карте, без очереди ходов.", "script"); }
        // Спавны — из карточки встречи (стартовая: Content starter_skirmish,
        // бывший хардкод). HpMul/DmgMul карточки = 1 → арифметика прежняя.
        foreach (var s in Encounter?.Spawns ?? new List<SpawnDef>())
        {
            if (World.CanWalk(s.X, s.Y) && World.ActorAt(s.X, s.Y) == null)
            {
                var c = ActorFactory.CreateCreature(s.Template, s.X, s.Y);
                c.World = World;
                c.MaxHp = (int)Math.Round(c.MaxHp * s.HpMul * Options.EnemyHpMul, MidpointRounding.AwayFromZero);
                c.Hp = c.MaxHp;
                c.Attack = (int)Math.Round(c.Attack * s.DmgMul * Options.EnemyDmgMul, MidpointRounding.AwayFromZero);
                World.AddActor(c);
            }
        }
        if (!Options.DynamicWeather) { World.Weather = "clear"; World.NextWeather = "clear"; }
        Dm.SetConfig(Options.DmConfig()); Dm.Status = Options.LlmEnabled ? "thinking" : "scripted";
        Ui.SetDMStatus(Dm.Status);
        if (!Options.LlmEnabled) Ui.AddDMMessage("Встроенный мастер ведёт игру. Локальный LLM можно подключить в настройках.", "script");
        Ui.AddDMMessage(Encounter?.Intro ?? "Ты стоишь на поле, окружённом лесом и руинами. Перед тобой враги, а вокруг — поле, которое можно использовать: лужи, нефть, ящики. Попробуй комбинировать стихии.", "script");
        Audio.Voice("intro");
        SyncUi();
        CaptureSnapshot();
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
        Encounter = null; Dm.ResetEncounterState();
        World = new World(map.ToMapRows());
        Combat.World = World; Dm.World = World;
        Combat.Turn = 0; Combat.Over = false; Combat.Outcome = null; Combat.Log.Clear();
        Finished = false; Outcome = null; _roundRunning = false; Combat.Busy = false;
        // Герой: спавн из редактора; если он непроходим/занят — первая свободная клетка.
        int hx = map.HeroSpawn?.X ?? 1, hy = map.HeroSpawn?.Y ?? 1;
        if (!World.CanWalk(hx, hy) || World.ActorAt(hx, hy) != null) (hx, hy) = FindFreeCell();
        Hero = ActorFactory.CreateHero(heroClass, hx, hy);
        Hero.Ap = 3; Hero.World = World;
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
        Dm.SetConfig(Options.DmConfig()); Dm.Status = Options.LlmEnabled ? "thinking" : "scripted";
        Ui.SetDMStatus(Dm.Status);
        if (!Options.LlmEnabled) Ui.AddDMMessage("Встроенный мастер ведёт игру. Локальный LLM можно подключить в настройках.", "script");
        Ui.AddDMMessage("Ты играешь на собственной карте из редактора. Враги расставлены там, где ты их поставил.", "script");
        Audio.Voice("intro");
        SyncUi();
        CaptureSnapshot();
    }

    /// <summary>Первая свободная проходимая клетка (спираль от края поля).</summary>
    private (int, int) FindFreeCell()
    {
        for (int y = 1; y < World.H - 1; y++)
            for (int x = 1; x < World.W - 1; x++)
                if (World.CanWalk(x, y) && World.ActorAt(x, y) == null) return (x, y);
        return (1, 1);
    }

    // fx, fy — дробная точка клика (уровень 2 «невидимой сетки»); shift —
    // удар по пропу в упор (Combat.ClickMoveOrAttack).
    public void HandleClick(int x, int y, double fx = double.NaN, double fy = double.NaN, bool shift = false, double fz = double.NaN)
    {
        if (_roundRunning || Combat.Over) return;
        try { Combat.HandleClick(x, y, fx, fy, shift, fz); }
        finally { SyncUi(); }
    }

    // PR3: превью клика заклинанием (то же, что сделает HandleClick).
    public CastPlan PreviewSpellClick(int x, int y, double fx = double.NaN, double fy = double.NaN, double fz = double.NaN)
    {
        if (_roundRunning) return new CastPlan { ImpactX = x, ImpactY = y, Reason = "Ход противника" };
        return Combat.PreviewSpellClick(x, y, fx, fy, fz);
    }

    public void ToggleSpell(string id) { if (_roundRunning || Combat.Over) return; if (Combat.SelectedSpell == id) Combat.CancelSpell(); else Combat.SelectSpell(id); SyncUi(); }
    public void ToggleJump() { if (_roundRunning || Combat.Over) return; if (Combat.JumpMode) Combat.CancelJump(); else Combat.SelectJump(); SyncUi(); }
    public void TogglePush() { if (_roundRunning || Combat.Over) return; if (Combat.PushMode) Combat.CancelPush(); else Combat.SelectPush(); SyncUi(); }
    public void ToggleCrouch()
    {
        if (_roundRunning || Combat.Over || Combat.Busy) return;
        var actor = ControlledActor ?? Hero;
        if (actor == null || actor.IsDead) return;
        Combat.ToggleCrouch(actor);
        SyncUi();
    }
    public void CancelSpell() { if (_roundRunning) return; Combat.CancelSpell(); Combat.CancelJump(); SyncUi(); }

    public void Rest()
    {
        if (Hero == null || Hero.IsDead || Combat.Busy || _roundRunning) return;
        Hero.RestoreMp(Hero.MaxMp); Hero.Heal((int)Math.Round(Hero.MaxHp * 0.3, MidpointRounding.AwayFromZero));
        Combat.SpendAp(Hero, 1); Combat.AddLog($"{Hero.Name} отдыхает", "move"); MaybeEndPlayerTurn();
    }

    public void UsePotion()
    {
        if (Hero == null || Hero.IsDead || Combat.Busy || _roundRunning) return;
        if (!Hero.Items.TryGetValue("potion", out int potions) || potions <= 0) { Ui.Toast("Нет зелий"); return; }
        Hero.Items["potion"] = potions - 1; Hero.Heal((int)Math.Round(Hero.MaxHp * 0.35, MidpointRounding.AwayFromZero));
        Combat.SpendAp(Hero, 1); Combat.AddLog($"{Hero.Name} использует зелье", "heal"); MaybeEndPlayerTurn();
    }

    void MaybeEndPlayerTurn() { SyncUi(); if (Peaceful) return; if (Hero.Ap <= 0) _ = EndPlayerTurnAsync(); }

    public void ToggleGodMode() { if (Hero == null) return; Hero.GodMode = !Hero.GodMode; if (Hero.GodMode) Hero.Hp = Hero.MaxHp; Ui.Toast(Hero.GodMode ? "Бог-режим: включён" : "Бог-режим: выключен"); SyncUi(); }

    // ---- Снимки для отката (god-режим) ----
    public void CaptureSnapshot()
    {
        if (World == null) return;
        var snap = new GameSnapshot { Turn = Combat.Turn, Weather = World.Weather, NextWeather = World.NextWeather, WindDx = World.Wind?.Dx ?? 1, WindDy = World.Wind?.Dy ?? 0, RngSeed = Combat.RngSeed };
        foreach (var a in World.Actors)
        {
            snap.Actors.Add(new GameSnapshot.ActorSnap { Actor = a, X = a.X, Y = a.Y, Mx = a.Mx, My = a.My, Z = a.Z, Hp = a.Hp, MaxHp = a.MaxHp, Mp = a.Mp, MaxMp = a.MaxMp, Ap = a.Ap, Facing = a.Facing, IsDead = a.IsDead, Crouched = a.Crouched, Statuses = new Dictionary<string, StatusInstance>(a.Statuses) });
            if (!a.IsDead) snap.AliveActorIds.Add(a.Id);
        }
        for (int y = 0; y < World.H; y++) for (int x = 0; x < World.W; x++)
        {
            var c = World.Get(x, y); if (c == null) continue;
            snap.Cells.Add(new GameSnapshot.CellSnap { X = x, Y = y, Id = c.Id, Hp = c.Hp, Fields = World.CloneFields(c), Oid = c.Oid, Destroyed = c.Destroyed });
        }
        _snapshots.Add(snap);
        if (_snapshots.Count > MAX_SNAPSHOTS) _snapshots.RemoveAt(0);
    }

    public bool GodRewind(int turns)
    {
        if (turns < 1 || turns > _snapshots.Count) { Ui.Toast("Недостаточно снимков для отката"); return false; }
        var snap = _snapshots[_snapshots.Count - turns];
        foreach (var cs in snap.Cells) { var c = World.Get(cs.X, cs.Y); if (c == null) continue; c.Id = cs.Id; c.Hp = cs.Hp; c.Fields = cs.Fields; c.Oid = cs.Oid; c.Destroyed = cs.Destroyed; }
        var aliveIds = snap.AliveActorIds;
        World.Actors.RemoveAll(a => !aliveIds.Contains(a.Id) && !a.IsPlayer);
        foreach (var asnap in snap.Actors)
        {
            var a = asnap.Actor;
            a.RestoreBoard(asnap.X, asnap.Y, asnap.Mx, asnap.My); a.Z = asnap.Z;
            a.Hp = asnap.Hp; a.MaxHp = asnap.MaxHp; a.Mp = asnap.Mp; a.MaxMp = asnap.MaxMp;
            a.Ap = asnap.Ap; a.Facing = asnap.Facing; a.IsDead = asnap.IsDead; a.Crouched = asnap.Crouched; a.JustDied = false;
            a.Statuses = new Dictionary<string, StatusInstance>(asnap.Statuses);
            if (!asnap.IsDead && !World.Actors.Contains(a)) World.Actors.Add(a);
        }
        World.BumpNavVersion();
        Combat.Turn = snap.Turn; World.Weather = snap.Weather; World.NextWeather = snap.NextWeather;
        if (snap.RngSeed != 0) Combat.SetSeed(snap.RngSeed);
        if (World.Wind != null) { World.Wind.Dx = snap.WindDx; World.Wind.Dy = snap.WindDy; }
        Combat.Over = false; Combat.Busy = false; Combat.SelectedSpell = null; Combat.CancelJump();
        Finished = false; Outcome = null; _roundRunning = false;
        ControlledActor = null; Combat.PlayerActorOverride = null;
        if (Hero != null && !Hero.IsDead) Hero.Ap = PlayerAp;
        _snapshots.RemoveRange(_snapshots.Count - turns, turns);
        Ui.Toast($"Отмотано на {turns} ход(а/ов)"); SyncUi(); return true;
    }

    public bool GodSpawnEnemy(string template, int x, int y)
    {
        if (World == null) return false;
        if (!World.CanWalk(x, y) || World.ActorAt(x, y) != null) { Ui.Toast("Клетка занята или непроходима"); return false; }
        var c = ActorFactory.CreateCreature(template, x, y); c.World = World; World.AddActor(c);
        // На объекте спавним в ЦЕНТРЕ верха (микро-узловой якорь нужен только
        // на полу — по верхам микро-шагов нет), чтобы бог-спавн не лип к углу.
        if (World.Get(x, y)?.Tile?.Solid == true)
            c.SetPos(x, y, World, null); // центр тайла (единая сетка)
        Ui.Toast($"Создан: {c.Name} в ({x},{y})"); SyncUi(); return true;
    }

    /// <summary>Админка: взрыв в клетке (саге «Свободный мир» ч.1 — сноп обломков).
    /// Бочка/другой Explodes-тайл взрывается по полным правилам (DamageTile),
    /// пустая земля — голый факт + правила (_Explode) для демо.</summary>
    public bool GodExplodeAt(int x, int y)
    {
        if (World == null) return false;
        var c = World.Get(x, y);
        if (c == null) { Ui.Toast("Взрыв: вне карты"); return false; }
        if (c.Tile?.Explodes == true) World.DamageTile(x, y, 999);
        else World.ExplodeAt(x, y);
        Ui.Toast($"💥 Взрыв ({x},{y})"); SyncUi(); return true;
    }

    public bool GodRemoveEnemy(int actorId)
    {
        if (World == null) return false;
        var a = World.Actors.Find(x => x.Id == actorId);
        if (a == null || a.IsPlayer) { Ui.Toast("Нельзя убрать: не найден или герой"); return false; }
        var name = a.Name; World.RemoveActor(a); Ui.Toast($"Убран: {name}"); SyncUi(); return true;
    }

    public bool GodControlEnemy(int actorId)
    {
        if (World == null) return false;
        var a = World.Actors.Find(x => x.Id == actorId);
        if (a == null || a.IsPlayer || a.IsDead) { Ui.Toast("Нельзя управлять: не найден, герой или мёртв"); return false; }
        // Сбросить незавершённые режимы героя (прицеливание заклинания/прыжок),
        // чтобы клик под управлением не кастил чужое заклинание.
        Combat.CancelSpell(); Combat.CancelJump();
        ControlledActor = a; Combat.PlayerActorOverride = a; a.Ap = PlayerAp;
        Ui.Toast($"Управление: {a.Name}"); SyncUi(); return true;
    }

    // ---- Константы мира (админка, сессионные) ----
    public void TuneJump(double impulseM) { JumpReach.SetMaxImpulse(impulseM); Ui.Toast($"Импульс прыжка: {JumpReach.MaxImpulseM:0.00} м"); SyncUi(); }
    public void TuneMove(int movePerAp) { if (Hero == null) return; Hero.MoveSpeed = Math.Clamp(movePerAp, 1, 12); Ui.Toast($"Скорость героя: {Hero.MovePerAp} кл/АП"); SyncUi(); }
    public void TuneAp(int ap) { PlayerAp = Math.Clamp(ap, 1, 9); if (Hero != null && !Hero.IsDead && Hero.Ap > PlayerAp) Hero.Ap = PlayerAp; Ui.Toast($"Действий за ход: {PlayerAp}"); SyncUi(); }

    public void EndControl()
    {
        if (ControlledActor != null) { var name = ControlledActor.Name; ControlledActor = null; Combat.PlayerActorOverride = null; Ui.Toast($"Управление отпущено: {name}"); SyncUi(); }
    }

    public async Task AskDM(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return;
        if (_roundRunning) { Ui.Toast("Подождите конца раунда"); return; }
        _roundRunning = true; Ui.SetDMStatus("thinking");
        try { var res = await Dm.RunRound(Hero, text); Ui.AddDMMessage(res.Narration, res.Source); Audio.PlayMaster(res.Voice); SyncUi(); }
        catch (Exception e) { Ui.AddDMMessage("Мастер не ответил: " + e.Message, "script"); }
        _roundRunning = false; Ui.SetDMStatus(Dm.Status);
    }

    public async Task EndPlayerTurnAsync()
    {
        if (_roundRunning || Combat.Over || Hero == null || World == null) return;
        _roundRunning = true; Combat.Busy = true; Combat.Turn += 1; Ui.SetDMStatus("thinking");
        try
        {
            // Каждая фаза под своим catch: одна ошибка не должна ронять весь ход
            // (раньше исключение из EnemyTurn улетало в fire-and-forget Task и
            // молча убивало circuit Blazor — «ядро падает после множества ходов»).
            try
            {
                foreach (var ally in World.AllActors().ToList()) { if (!ally.IsAlly || ally.IsDead) continue; await Combat.AllyTurn(ally); SyncUi(); if (Combat.Over) break; await _delay(150); }
            }
            catch (Exception e) { Console.Error.WriteLine($"DivOS ally phase: {e}"); Combat.AddLog("Фаза союзников прервана ошибкой (см. консоль)", "effect"); }

            if (!Combat.Over)
            {
                try { var res = await Dm.RunRound(Hero); Ui.AddDMMessage(res.Narration, res.Source); Audio.PlayMaster(res.Voice); SyncUi(); }
                catch (Exception e) { Console.Error.WriteLine($"DivOS DM round: {e}"); Ui.AddDMMessage("Мастер не ответил (ошибка): " + e.Message, "script"); }
            }

            if (!Combat.Over)
            {
                foreach (var e in World.AllActors().ToList())
                {
                    if (e.IsPlayer || e.IsAlly || e.IsDead || e == ControlledActor) continue;
                    if (e.DmActed) { e.DmActed = false; e.Ap = 0; continue; }
                    try { await Combat.EnemyTurn(e); }
                    catch (Exception ex) { Console.Error.WriteLine($"DivOS EnemyTurn({e.Name}): {ex}"); Combat.AddLog($"{e.Name} пропускает ход (ошибка ИИ)", "effect"); }
                    SyncUi(); if (Combat.Over) break; await _delay(200);
                }
            }

            if (!Combat.Over)
            {
                try
                {
                    World.TickFields();
                    foreach (var ev in (World.LastEnvEvents ?? new List<EnvEvent>()).Take(3)) Combat.AddLog(ev.Text, "effect");
                    var wRes = World.TickWeather();
                    foreach (var ev in wRes.Events) { if (ev.Kind == "weather" && ev.Text != null) Combat.AddLog(ev.Text, "effect"); if (ev.Kind == "weather_hit" && ev.Actor != null) { Ui.FlashActor(ev.Actor, "electricity"); Ui.FloatDamage(ev.Actor, ev.Dmg, "electricity"); } }
                    Combat.ResolveDeaths(Hero);
                    if (!Combat.Over && !Peaceful && !World.AllActors().Any(a => a.Team == "enemy" && !a.IsDead)) Finish("victory");
                }
                catch (Exception e) { Console.Error.WriteLine($"DivOS fields/weather: {e}"); }
            }

            if (!Combat.Over) { try { Combat.StartTurn(Hero); if (!Combat.Over) Hero.Ap = PlayerAp; if (ControlledActor != null && !ControlledActor.IsDead) ControlledActor.Ap = PlayerAp; CaptureSnapshot(); } catch (Exception e) { Console.Error.WriteLine($"DivOS StartTurn: {e}"); } }
        }
        finally { _roundRunning = false; Combat.Busy = false; if (Combat.Over) Finish(null); SyncUi(); Ui.SetDMStatus(Dm.Status); }
    }

    void Finish(string result)
    {
        if (Finished) return;
        Finished = true; Combat.Over = true; Combat.Busy = false;
        bool win = result != null ? result == "victory" : (Hero == null || !Hero.IsDead);
        Outcome = win ? "victory" : "defeat";
        Audio.Voice(win ? "victory" : "defeat");
        OutcomeReached?.Invoke(Outcome);
    }

    public void SyncUi() { Ui.RenderHero(); Ui.RenderSpells(); Ui.RenderLog(); Ui.HighlightMove(); Ui.Refresh(); }
}
}
