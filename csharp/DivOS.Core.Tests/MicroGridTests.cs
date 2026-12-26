// ============================================================
// Тесты микро-сетки 3×3 («невидимая сетка», уровень 2):
// примитивы, конвертации, квантование точки, расстояния в метрах,
// микро-позиции актёров, движение и сериализация.
// ============================================================
using System;
using System.Reflection;
using Xunit;
using static DivOS.Core.Config;
using static DivOS.Core.MicroGrid;

namespace DivOS.Core.Tests
{

public class MicroGridTests
{
    static bool Near(double a, double b) => Math.Abs(a - b) < 1e-9;

    // Обнуляет путь анимации: renderPos сразу возвращает позицию покоя.
    static void AtRest(Actor a)
    {
        typeof(Actor).GetField("_movePath", BindingFlags.NonPublic | BindingFlags.Instance)!.SetValue(a, null);
    }

    [Fact]
    public void MicroConstantIs3()
    {
        Assert.Equal(3, MICRO);
        Assert.True(Near(MICRO_STEP_M, 1.0 / 3.0));
    }

    [Fact]
    public void ToMicro_IsCellTimes3PlusCenter()
    {
        var (mx, my) = ToMicro(2, 3);
        Assert.Equal(7, mx);
        Assert.Equal(10, my);
        var zero = ToMicro(0, 0);
        Assert.Equal(1, zero.Mx);
        Assert.Equal(1, zero.My);
    }

    [Fact]
    public void MicroAt_ClampsIndices()
    {
        var n = MicroAt(5, 5, -4, 9);
        Assert.Equal(15, n.Mx); // ix=0
        Assert.Equal(17, n.My); // iy=2
    }

    [Fact]
    public void CellOfMicro_Boundaries()
    {
        Assert.Equal(2, CellOfMicro(7));
        Assert.Equal(2, CellOfMicro(8));
        // Единая сетка (2026-12-25): клетка = round(board) — тайл [c−½, c+½), там меш.
        // Узлы 3c..3c+2 (c−⅓, c, c+⅓) — клетка c; узел 9 (board 8/3) — клетка 3.
        Assert.Equal(2, CellOfMicro(6));
        Assert.Equal(3, CellOfMicro(9));
        Assert.Equal(2, CellOfMicro(8.4)); // board 2.47 — ещё тайл 2
        Assert.Equal(3, CellOfMicro(8.6)); // board 2.53 — уже тайл 3
        Assert.Equal(-1, CellOfMicro(-1));
    }

    [Fact]
    public void InCellIndex_Is0To2()
    {
        Assert.Equal(0, InCellIndex(9));
        Assert.Equal(1, InCellIndex(10));
        Assert.Equal(2, InCellIndex(11));
        Assert.Equal(2, InCellIndex(-1));
    }

    [Fact]
    public void MicroToBoard_MapsCenterAndEdges()
    {
        Assert.True(Near(MicroToBoard(7), 2));
        Assert.True(Near(MicroToBoard(6), 2 - 1.0 / 3.0));
        Assert.True(Near(MicroToBoard(8), 2 + 1.0 / 3.0));
    }

    [Fact]
    public void Quantize_PointToNodeInsideCell()
    {
        var center = QuantizeMicroInCell(5, 5, 5, 5);
        Assert.Equal((16, 16), center);

        var east = QuantizeMicroInCell(5, 5, 5.4, 5);
        Assert.Equal(17, east.Mx);

        var west = QuantizeMicroInCell(5, 5, 4.8, 5);
        Assert.Equal(15, west.Mx);

        // Точка за границей клетки клампится в край клетки.
        var clamped = QuantizeMicroInCell(5, 5, 6.2, 3.7);
        Assert.Equal(17, clamped.Mx);
        Assert.Equal(15, clamped.My);
    }

    [Fact]
    public void Quantize_RoundTripNodePointNode()
    {
        for (int ix = 0; ix < MICRO; ix++)
            for (int iy = 0; iy < MICRO; iy++)
            {
                var n = MicroAt(4, 4, ix, iy);
                var back = QuantizeMicroInCell(4, 4, MicroToBoard(n.Mx), MicroToBoard(n.My));
                Assert.Equal((n.Mx, n.My), back);
            }
    }

    [Fact]
    public void DistMeters_CellCentersAndEdges()
    {
        Assert.True(Near(DistMeters(7, 7, 10, 7), 1));                 // соседние клетки = 1 м
        Assert.True(Near(DistMeters(7, 7, 10, 10), Math.Sqrt(2)));      // диагональ = √2 м
        Assert.True(Near(DistMeters(8, 8, 9, 8), 1.0 / 3.0));           // крайние узлы = 1/3 м
        Assert.True(Near(DistMicro(7, 7, 10, 7), 3));                    // микрошаги
    }

    [Fact]
    public void DistMeters_MaxInsideCell()
    {
        // Противоположные углы одной клетки: 2·√2/3 м
        Assert.True(Near(DistMeters(9, 9, 11, 11), 2 * Math.Sqrt(2) / 3.0));
    }

    // ---- Микро-позиции актёров ----

    static (World world, Actor hero) MakeGame()
    {
        var world = new World(STARTER_MAP);
        var hero = world.AddActor(ActorFactory.CreateHero("mage", 10, 12));
        hero.World = world;
        return (world, hero);
    }

    [Fact]
    public void Actor_SpawnsAtCenterNode()
    {
        var (_, hero) = MakeGame();
        Assert.Equal(10 * MICRO + 1, hero.Mx);
        Assert.Equal(12 * MICRO + 1, hero.My);
        Assert.Equal(10, MicroGrid.CellOfMicro(hero.Mx));
        Assert.Equal(12, MicroGrid.CellOfMicro(hero.My));
    }

    [Fact]
    public void Actor_MoveToMicroInsideCell_KeepsAnchor()
    {
        var (world, hero) = MakeGame();
        hero.MoveToMicro(10 * MICRO + 2, 12 * MICRO + 1, world, null); // узел к востоку от центра
        Assert.Equal(10, hero.X);
        Assert.Equal(12, hero.Y);
        Assert.Equal(10 * MICRO + 2, hero.Mx);
        Assert.Equal(12 * MICRO + 1, hero.My);
        // renderPos в покое — дробная позиция узла
        AtRest(hero);
        var p = hero.RenderPos();
        Assert.True(Near(p.X, 10 + 1.0 / 3.0));
        Assert.True(Near(p.Y, 12));
    }

    [Fact]
    public void Actor_MoveTo_LandsAtCenterNode()
    {
        var (world, hero) = MakeGame();
        hero.MoveTo(11, 12, world, null);
        Assert.Equal(11, hero.X);
        Assert.Equal(12, hero.Y);
        Assert.Equal(11 * MICRO + 1, hero.Mx);
        Assert.Equal(12 * MICRO + 1, hero.My);
        AtRest(hero);
        var p = hero.RenderPos();
        Assert.True(Near(p.X, 11));
        Assert.True(Near(p.Y, 12));
    }

    [Fact]
    public void Actor_Serialize_HasMicroPosition()
    {
        var (world, hero) = MakeGame();
        hero.MoveToMicro(11 * MICRO, 12 * MICRO + 2, world, null); // угол клетки
        var s = hero.Serialize();
        // Mx/My теперь double (2.1): сравнение через Near (Equal(33, 33.0)
        // по типам object/int/double расходится).
        Assert.True(Near((double)s["mx"], 11 * MICRO), $"mx = {s["mx"]}");
        Assert.True(Near((double)s["my"], 12 * MICRO + 2), $"my = {s["my"]}");
    }

    [Fact]
    public void Occupancy_ByAnchorCell_StillWorks()
    {
        var (world, hero) = MakeGame();
        var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 13, 12));
        foe.World = world;
        hero.MoveToMicro(10 * MICRO + 2, 12 * MICRO + 1, world, null); // сдвиг внутри клетки
        Assert.Same(foe, world.ActorAt(13, 12));
        Assert.Same(hero, world.ActorAt(10, 12)); // герой в своей клетке — по якорю
        // герой сдвинут к востоку, враг в центре: 9−⅓ = 8⅔ м
        Assert.True(Near(MicroGrid.DistMeters(hero.Mx, hero.My, foe.Mx, foe.My), 3 - 1.0 / 3.0));
    }

    // ---- Движение в точку: клик → микро-узел ----

    static (World world, Actor hero, Combat combat) MakeCombat()
    {
        var world = new World(STARTER_MAP);
        var hero = world.AddActor(ActorFactory.CreateHero("mage", 10, 12));
        hero.World = world;
        var combat = new Combat(world, new NoopUi());
        return (world, hero, combat);
    }

    [Fact]
    public void DoMove_WithPoint_LandsAtExactClick()
    {
        var (_, hero, combat) = MakeCombat();
        hero.Ap = 3;
        combat.DoMove(hero, 9, 12, 9.3, 12.4); // клик в СЗ-четверть клетки (9,12)
        Assert.Equal(9, hero.X);
        Assert.Equal(12, hero.Y);
        // Непрерывная посадка (2.1): точка клика, не узел (квантование дало бы 29).
        Assert.True(Near(hero.Mx, 9.3 * MICRO + 1), $"Mx = {hero.Mx}");
        Assert.True(Near(hero.My, 12.4 * MICRO + 1), $"My = {hero.My}");
        Assert.Equal(2, hero.Ap); // 1 AP за ход
    }

    [Fact]
    public void DoMove_WithoutPoint_LandsAtCenter()
    {
        var (_, hero, combat) = MakeCombat();
        hero.Ap = 3;
        combat.DoMove(hero, 10, 12); // ИИ/внутренний вызов без точки
        Assert.Equal(10, hero.X);
        Assert.Equal(12, hero.Y);
        Assert.True(Near(hero.Mx, 10 * MICRO + 1), $"Mx = {hero.Mx}");
        Assert.True(Near(hero.My, 12 * MICRO + 1), $"My = {hero.My}");
    }

    [Fact]
    public void DoMove_MicroShiftInsideCell_Costs1Ap_NoOpOnSameNode()
    {
        var (_, hero, combat) = MakeCombat();
        hero.Ap = 2;
        combat.DoMove(hero, 10, 12, 10.3, 12); // клик в свою же клетку, восточнее центра
        Assert.Equal(10, hero.X); // якорь не меняется
        Assert.Equal(12, hero.Y);
        Assert.True(Near(hero.Mx, 10.3 * MICRO + 1), $"Mx = {hero.Mx}"); // непрерывно (узел был бы 32)
        Assert.True(Near(hero.My, 12 * MICRO + 1), $"My = {hero.My}");
        Assert.Equal(1, hero.Ap); // 1 AP за микро-сдвиг
        // Тот же узел — нет хода и без траты AP.
        combat.DoMove(hero, 10, 12, 10.3, 12);
        Assert.Equal(1, hero.Ap);
    }

    // ---- Зоны заклинаний в точку ----

    [Fact]
    public void TilesInRadiusAt_ParityAtCenter_AndTrimOffCenter()
    {
        var (world, _, _) = MakeCombat();
        var @old = world.TilesInRadius(10, 12, 1).Select(t => (t.X, t.Y)).OrderBy(p => p).ToList();
        var atCenter = world.TilesInRadiusAt(10, 12, 1).Select(t => (t.X, t.Y)).OrderBy(p => p).ToList();
        Assert.Equal(@old, atCenter); // клик в центр клетки = старый ромб

        var east = world.TilesInRadiusAt(10.4, 12, 1);
        Assert.Equal(6, east.Count); // западный край срезан
        Assert.DoesNotContain(east, t => t.X == 9);
        Assert.Contains(east, t => t.X == 10 && t.Y == 12);
        Assert.Contains(east, t => t.X == 11 && t.Y == 13);
    }

    [Fact]
    public void ShapeTiles_ZoneFromPoint()
    {
        var (_, hero, combat) = MakeCombat();
        var spell = new Spell { Id = "test_zone", Name = "Тест-зона", Shape = "zone", Radius = 1 };
        // Радиус — метры (2026-12-25): центр клетки ≤ 1 м от точки удара.
        // Из (10.4, 12): (10,12) 0.4 м и (11,12) 0.6 м; (9,12) 1.4, (10,11) 1.08 — вне.
        Assert.Equal(2, combat.ShapeTiles(hero, spell, 10, 12, 10.4, 12).Count);
        Assert.Equal(5, combat.ShapeTiles(hero, spell, 10, 12).Count); // центр: крест, диагонали 1.41 — вне
    }

    // ---- Отбрасывание: непрерывный полёт микрошагами ----

    static (World world, Actor gob) MakeKbWorld(int x, int y, (int x, int y)[] walls = null)
    {
        var world = new World(STARTER_MAP);
        if (walls != null)
        {
            foreach (var (wx, wy) in walls)
            {
                var t = world.Get(wx, wy);
                t.Tile = TILES["STONE"]; t.Id = TILES["STONE"].Id; t.Destroyed = false; t.Hp = 0;
            }
        }
        var gob = world.AddActor(ActorFactory.CreateCreature("goblin", x, y));
        gob.World = world;
        return (world, gob);
    }

    [Fact]
    public void Knockback_FreeFlight_IsContinuousInMicroSteps()
    {
        var (_, gob) = MakeKbWorld(2, 1);
        var r = gob.KnockbackResult(1, 0, 2);
        Assert.True(r.Moved);
        Assert.Null(r.BlockedBy);
        Assert.Equal(2, r.Steps);          // 6 микрошагов = 2 клетки
        Assert.Equal(6, r.StepsMicro);
        Assert.Equal(0, r.Impact);          // весь импульс — в полёт
        Assert.True(Near(r.From.X, 2));     // центры клеток в метрах
        Assert.True(Near(r.To.X, 4));
    }

    [Fact]
    public void Knockback_Wall_PressesAgainstBoundary_ImpulsePreserved()
    {
        var (world, gob) = MakeKbWorld(6, 3, new[] { (7, 3) });
        var r = gob.KnockbackResult(1, 0, 2);
        Assert.Equal("wall", r.BlockedBy);
        Assert.Equal(6, gob.X);                        // якорная клетка не сменилась
        // Единая сетка: меш стены 7 = [6.5, 7.5) — последний микро-узел тайла 6
        // перед ней 6⅓ (до floor-сетки было 6⅔ — центр тела внутри меша стены).
        Assert.True(Near(r.To.X, 6 + 1.0 / 3.0));
        Assert.True(Near(r.Steps, 1.0 / 3.0));
        Assert.Equal(2, r.Impact);                      // импульс не сожжён — тюнинг прежний
    }

    [Fact]
    public void Knockback_PartialFlight_ImpactOne()
    {
        var (_, gob) = MakeKbWorld(3, 5, new[] { (6, 5) });
        var r = gob.KnockbackResult(1, 0, 3);
        Assert.True(Near(r.To.X, 5 + 1.0 / 3.0));       // прижат к стене (меш [5.5, 6.5)) на 5⅓ м — единая сетка
        Assert.True(Near(r.Steps, 7.0 / 3.0));
        Assert.Equal(1, r.Impact);                      // как старое remaining
    }

    [Fact]
    public void Knockback_ActorObstacle_BlocksAtBoundary()
    {
        var (world, gob) = MakeKbWorld(8, 5);
        var blocker = world.AddActor(ActorFactory.CreateCreature("goblin", 10, 5));
        blocker.World = world;
        var r = gob.KnockbackResult(1, 0, 3);
        Assert.Equal("actor", r.BlockedBy);
        Assert.Same(blocker, r.Obstacle.Actor);
        // Единая сетка: тайл 10 = [9.5, 10.5) — блок на узле 9⅔ (4 микрошага; было 5 под floor).
        Assert.True(Near(r.Steps, 4.0 / 3.0));
        Assert.Equal(2, r.Impact);
    }

    [Fact]
    public void Knockback_ResyncsStaleXYToMicro()
    {
        var (_, gob) = MakeKbWorld(2, 11);
        gob.X = 4; gob.Y = 11; // прямой сдвиг клетки без микро-позиции
        var r = gob.KnockbackResult(1, 0, 1);
        Assert.True(Near(r.From.X, 4)); // полёт от центра фактической клетки
        Assert.True(Near(r.To.X, 5));
    }

    [Fact]
    public void ResolveSlam_PayloadContinuous_ImpulseTuningPreserved()
    {
        var (world, gob) = MakeKbWorld(3, 9, new[] { (6, 9) });
        var r = gob.KnockbackResult(1, 0, 3);
        var ctx = new SpellCtx { World = world };
        Physics.ResolveSlam(ctx, gob, r);
        var payload = (RagdollPayload)gob.Anim["ragdoll"];
        Assert.True(Near(payload.FromX, 3));            // непрерывный полёт в метрах
        Assert.True(Near(payload.ToX, 5 + 1.0 / 3.0)); // стена 6 = [5.5, 6.5) — единая сетка
        Assert.Equal(1, payload.Remaining);              // тюнинг прежний
        Assert.Equal(1, payload.DirX);
    }

    [Fact]
    public void ResolveSlam_HardWallImpact_StunPreserved()
    {
        var (world, gob) = MakeKbWorld(5, 12, new[] { (6, 12) });
        var ctx = new SpellCtx { World = world };
        Physics.ResolveSlam(ctx, gob, gob.KnockbackResult(1, 0, 2));
        Assert.True(gob.Statuses.ContainsKey("stun")); // impact=2 ≥ STUN_MIN_REMAINING
    }

    // ---- Снимки бог-режима: микро-позиции —

    class FastCombat : Combat
    {
        public FastCombat(World w, IUi ui) : base(w, ui) { }
        public override Task Wait(int ms) => Task.CompletedTask;
    }

    [Fact]
    public void GodRewind_RestoresMicroPosition()
    {
        var game = new GameLoop(
            new NoopUi(),
            new NoopAudio(),
            delay: _ => Task.CompletedTask,
            combatFactory: (w, ui) => new FastCombat(w, ui));
        game.StartGame("warrior");
        var hero = game.Hero;
        // Сдвиг героя на микро-узел внутри своей клетки (уровень 2).
        hero.MoveToMicro(hero.X * MICRO + 2, hero.Y * MICRO, game.World, null);
        double mx0 = hero.Mx, my0 = hero.My;
        Assert.NotEqual(hero.X * MICRO + 1, hero.Mx); // узел точно не центр
        game.CaptureSnapshot();
        // Обычный ход затирает микро-позицию центром целевой клетки.
        hero.MoveTo(hero.X + 1, hero.Y, game.World, null);
        Assert.Equal(hero.X * MICRO + 1, hero.Mx); // посадка в центр — узел потерян
        game.GodRewind(1);
        Assert.Equal(mx0, hero.Mx); // микро-позиция восстановлена
        Assert.Equal(my0, hero.My);
        Assert.Equal(MicroGrid.CellOfMicro(mx0), hero.X); // якорь синхронен
    }

    [Fact]
    public void AllMicroNodes_BoardRoundTrip_OnOpenMap()
    {
        const int w = 14, h = 14;
        for (int cy = 0; cy < h; cy++)
        for (int cx = 0; cx < w; cx++)
        for (int ix = 0; ix < MICRO; ix++)
        for (int iy = 0; iy < MICRO; iy++)
        {
            var n = MicroAt(cx, cy, ix, iy);
            var back = QuantizeMicroInCell(cx, cy, BoardFromMicro(n.Mx), BoardFromMicro(n.My));
            Assert.Equal((n.Mx, n.My), back);
            Assert.Equal(n.Mx, NodeFromBoard(BoardFromMicro(n.Mx)));
            Assert.Equal(n.My, NodeFromBoard(BoardFromMicro(n.My)));
        }
    }

    [Fact]
    public void SetBoardPos_LandsAtClickPoint()
    {
        var world = new World(new string[] { "....", "....", "....", "...." });
        var hero = world.AddActor(ActorFactory.CreateHero("warrior", 1, 1));
        hero.World = world;
        hero.SetBoardPos(1.35, 1.42, world); // тайл 1 = [0.5, 1.5) — единая сетка
        Assert.Equal(1, hero.X);
        Assert.Equal(1, hero.Y);
        Assert.True(Near(hero.BoardFx, 1.35) && Near(hero.BoardFy, 1.42));
        hero.EnsureMicroAnchor();
        Assert.True(Near(hero.Mx, 1.35 * MICRO + 1));
        Assert.Equal(hero.PosFx, hero.BoardFx);
    }

    [Fact]
    public void SetPos_StoresMeters_CellAndMicroFollow()
    {
        var world = new World(new string[] { "....", "....", "....", "...." });
        var hero = world.AddActor(ActorFactory.CreateHero("warrior", 1, 1));
        hero.World = world;
        hero.SetPos(1.35, 1.42, world); // тайл 1 = [0.5, 1.5) — единая сетка
        Assert.Equal(1.35, hero.PosFx);
        Assert.Equal(1.42, hero.PosFy);
        Assert.Equal(1, hero.X);
        Assert.Equal(1, hero.Y);
        Assert.True(Near(hero.Mx, MicroGrid.MicroFromBoard(1.35)));
        hero.X = 3;
        Assert.Equal(3, hero.PosFx);
        Assert.Equal(1.42, hero.PosFy);
        Assert.True(Near(hero.Mx, 3 * MICRO + 1));
    }

    // ---- Уровень 2.1: непрерывная посадка ----

    [Fact]
    public void ClampMicroInCell_ContinuousLanding()
    {
        // Единая сетка: тайл 5 = [4.5, 5.5).
        var c = ClampMicroInCell(5, 5, 5.3, 4.7);
        Assert.True(Near(c.Mx, 5.3 * 3 + 1) && Near(c.My, 4.7 * 3 + 1)); // точка как есть
        var center = ClampMicroInCell(5, 5, 5, 5);
        Assert.True(Near(center.Mx, 16) && Near(center.My, 16));         // центр точный
        var w = ClampMicroInCell(5, 5, 4.2, 4.3); // за западной/северной границей
        Assert.True(w.Mx > 14.5 && w.Mx < 14.51 && CellOfMicro(w.Mx) == 5 && CellOfMicro(w.My) == 5);
        var e = ClampMicroInCell(5, 5, 6.5, 6.5); // глубоко за СВ границей
        Assert.True(e.Mx > 17.49 && e.Mx < 17.5 && CellOfMicro(e.Mx) == 5 && CellOfMicro(e.My) == 5);
    }

    [Fact]
    public void DoMove_LandsAtExactClickPoint_NotAtNode()
    {
        var world = new World(STARTER_MAP);
        var hero = world.AddActor(ActorFactory.CreateHero("mage", 10, 12));
        var combat = new Combat(world, new NoopUi());
        combat.DoMove(hero, 9, 12, 9.3, 12.4);
        Assert.Equal(9, hero.X);
        Assert.True(Near(hero.Mx, 9.3 * 3 + 1), "посадка в точку клика, не в узел (был бы 29)");
        Assert.True(Near(hero.My, 12.4 * 3 + 1));
        Assert.Equal(9, hero.X); Assert.Equal(12, hero.Y); // якорь — клетка клика
    }

    [Fact]
    public void Knockback_FreeFlight_FromFractionalStart_LandsExact()
    {
        var (_, gob) = MakeKbWorld(4, 7);
        gob.MoveToMicro(14.2, 7 * 3 + 1, gob.World, null); // дробный старт (board 4.4)
        var r = gob.KnockbackResult(1, 0, 1);
        Assert.Null(r.BlockedBy);
        Assert.True(Near(r.To.X, (14.2 + 3 - 1) / 3.0), "свободный полёт — ровно на дистанцию");
        Assert.Equal(5, gob.X); // якорь следующей клетки
        Assert.True(Near(gob.Mx, 14.2 + 3));
    }
    [Fact]
    public void ReachableMeters_MetricsEnemyDetour_AndZoneShape()
    {
        var open = new[] { "11111111111111", "1............1", "1............1", "1............1", "1............1", "1............1", "1............1", "1............1", "1............1", "1............1", "1............1", "1............1", "1............1", "11111111111111" };
        var world = new World(open);
        var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
        hero.World = world;
        var d = world.ReachableMeters(7, 7, 4);
        Assert.True(Near(d[(11, 7)], 4), $"прямо 4 м: {d[(11, 7)]}");
        Assert.True(Near(d[(10, 9)], 2 * Math.Sqrt(2) + 1), $"диаг+орт: {d[(10, 9)]}");
        Assert.False(d.ContainsKey((11, 8)), "√17 ≈ 4.12 > 4");
        var z1 = world.MoveZone(7, 7, 4, 7, 7);
        Assert.Equal("circle", z1.Type);
        Assert.True(Near(z1.R, 4.72), $"R = {z1.R}");
        var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 8, 7));
        foe.World = world;
        var d2 = world.ReachableMeters(7, 7, 4);
        Assert.True(Near(d2[(9, 7)], 4), $"обход: {d2[(9, 7)]}"); // диагонали через угол врага режутся
        Assert.False(d2.ContainsKey((10, 7)), "обход 5 > 4");
        Assert.Equal("cells", world.MoveZone(7, 7, 4, 7, 7).Type);
        // Валидация клика = визуал (круг): вне — отказ, внутри — ход
        var world2 = new World(open);
        var hero2 = world2.AddActor(ActorFactory.CreateHero("mage", 7, 7));
        hero2.World = world2;
        // Спавн в центре клетки — пин к углу (7,7) под дистанции этого теста.
        hero2.SetPos(7, 7, world2, null);
        var combat2 = new Combat(world2, new NoopUi());
        hero2.Ap = 3;
        combat2.ClickMoveOrAttack(hero2, 12, 7, 12, 7); // 5 м > R=4.72
        Assert.Equal(7, hero2.X); Assert.Equal(7, hero2.Y); Assert.Equal(3, hero2.Ap);
        combat2.ClickMoveOrAttack(hero2, 10, 7, 10, 7); // 3 м ≤ 4.5
        Assert.Equal(10, hero2.X); Assert.Equal(7, hero2.Y); Assert.Equal(2, hero2.Ap);
    }
}

}
