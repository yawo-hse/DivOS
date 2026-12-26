// =============================================================
// Ленивый индекс занятости (план «большие карты», шаг 3; Occupancy.cs).
// 1) OccupancyVerifyInit включает World.VerifyOccupancyIndex на ВЕСЬ
//    xUnit-прогон: каждый ActorAt/ActorsAt во всех тестах (бой, ИИ, прыжки,
//    откат, редактор, зона хода) сверяется с прежним перебором.
// 2) Явный сценарий: индекс ≡ перебор по всем клеткам после каждого шага.
// 3) Ленивость: на стабильном мире построение зоны — ≤ 1 перестройка
//    (непараллельная коллекция: эпоха глобальная).
// =============================================================
using System.Runtime.CompilerServices;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

internal static class OccupancyVerifyInit
{
    [ModuleInitializer]
    internal static void Init() { World.VerifyOccupancyIndex = true; }
}

public class OccupancyIndexTests
{
    static GameLoop Game()
    {
        var g = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask);
        g.StartGame("warrior", new GameOptions());
        return g;
    }

    static void AssertIndexEqualsScan(World w, string step)
    {
        for (int y = -1; y <= w.H; y++)
            for (int x = -1; x <= w.W; x++)
            {
                Assert.True(ReferenceEquals(w.ActorAtScan(x, y), w.ActorAt(x, y)), $"{step}: ActorAt({x},{y})");
                var a = w.ActorsAt(x, y); var b = w.ActorsAtScan(x, y);
                Assert.True(a.Count == b.Count && a.Zip(b).All(p => ReferenceEquals(p.First, p.Second)), $"{step}: ActorsAt({x},{y})");
            }
    }

    [Fact]
    public void Verify_Is_On_For_Whole_Test_Run()
    {
        Assert.True(World.VerifyOccupancyIndex);
    }

    [Fact]
    public void Index_Equals_Scan_Through_Game_Mutations()
    {
        var g = Game();
        var w = g.World;
        var hero = g.Hero;
        AssertIndexEqualsScan(w, "старт");

        hero.X = hero.X + 1; AssertIndexEqualsScan(w, "X сеттер");
        hero.MoveTo(hero.X, hero.Y + 1, w, null); AssertIndexEqualsScan(w, "MoveTo");
        g.CaptureSnapshot();

        var enemy = w.AllActors().First(a => a.Team == "enemy");
        enemy.Die(); AssertIndexEqualsScan(w, "Die");
        w.RemoveActor(enemy); AssertIndexEqualsScan(w, "RemoveActor");

        var other = w.AllActors().First(a => a.Team == "enemy");
        other.X = hero.X; other.Y = hero.Y; // два актёра в одной клетке: порядок Actors
        AssertIndexEqualsScan(w, "общая клетка");
        Assert.Same(w.ActorAtScan(hero.X, hero.Y), w.ActorAt(hero.X, hero.Y));

        var spawned = ActorFactory.CreateCreature("goblin", 3, 5);
        spawned.World = w; w.Actors.Add(spawned); // прямой Add в список
        AssertIndexEqualsScan(w, "Actors.Add");
        w.Actors.Insert(0, w.Actors[w.Actors.Count - 1]); w.Actors.RemoveAt(w.Actors.Count - 1);
        AssertIndexEqualsScan(w, "перестановка порядка");

        g.GodRewind(1); AssertIndexEqualsScan(w, "GodRewind");
        other.IsDead = true; AssertIndexEqualsScan(w, "IsDead = true");
        other.IsDead = false; AssertIndexEqualsScan(w, "IsDead = false");
        w.Actors.RemoveAll(a => a.Team == "enemy"); AssertIndexEqualsScan(w, "RemoveAll");
    }

    [Fact]
    public void Mutation_Through_Base_List_Reference_Is_Caught_By_Count()
    {
        var g = Game();
        var w = g.World;
        w.ActorAt(3, 5); // индекс построен
        List<Actor> raw = w.Actors; // ссылка базового типа обходит перекрытые мутаторы
        var gob = ActorFactory.CreateCreature("goblin", 3, 5);
        raw.Add(gob);
        Assert.Same(gob, w.ActorAt(3, 5));
    }

    [Fact]
    public void Index_Equals_Scan_On_Large_Map_With_Many_Actors()
    {
        var g = ScaleBaselineTests.Synthetic(48, 32, wall: true, enemies: 100);
        AssertIndexEqualsScan(g.World, "48×32, 100 врагов");
        foreach (var a in g.World.AllActors().Where(a => a.Team == "enemy").Take(30)) a.X = Math.Min(g.World.W - 2, a.X + 1);
        AssertIndexEqualsScan(g.World, "48×32 после сдвигов");
    }
}

/// <summary>Тесты глобального состояния (статические кеши/эпохи: OccupancyEpoch,
/// JumpReach._byActorId) — без параллели: чужой BumpNavVersion/мутация в
/// соседнем потоке делает такие проверки flaky.</summary>
[CollectionDefinition("GlobalStateSerial", DisableParallelization = true)]
public class GlobalStateSerialCollection { }

[Collection("GlobalStateSerial")]
public class OccupancyLazinessTests
{
    [Fact]
    public void Zone_Build_On_Stable_World_Rebuilds_At_Most_Once()
    {
        var g = ScaleBaselineTests.Synthetic(48, 32, wall: true, enemies: 40);
        var w = g.World;
        w.BumpNavVersion();
        long rb0 = w.DiagOccupancyRebuilds, calls0 = w.DiagActorAtCalls;
        var (hx, hy) = g.Hero.StandingBoard();
        w.MoveZoneMicro(hx, hy, g.Hero.MovePerAp, g.Hero, withLoops: false);
        long calls = w.DiagActorAtCalls - calls0, rebuilds = w.DiagOccupancyRebuilds - rb0;
        Assert.True(calls > 100, $"вызовов ActorAt {calls}");
        Assert.True(rebuilds <= 1, $"перестроек индекса {rebuilds} на {calls} вызовов");
    }
}
