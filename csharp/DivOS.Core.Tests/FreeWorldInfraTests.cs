// =============================================================
// Сага «Свободный мир», инфраструктура: канал фактов столкновений
// (этап 1) + сетка высот рельефа в снапшоте (убийство зеркала-двойника).
// Контракт формы факта — с ОБЕИХ сторон (здесь xUnit, JS —
// test/free_world_infra.test.mjs). Менять поля — синхронно.
// =============================================================
using System.Text.Json;
using DivOS.Core;
using DivOS.Web;
using Microsoft.JSInterop;
using static DivOS.Core.Config;
using Xunit;

namespace DivOS.Core.Tests;

/// <summary>Заглушка моста: BuildState в JS не ходит (Fire — отдельный путь).</summary>
public class NoopJsObject : IJSObjectReference
{
    public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args, CancellationToken cancellationToken = default)
        => throw new InvalidOperationException("bridge not used in BuildState");
    public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, params object?[]? args)
        => throw new InvalidOperationException("bridge not used in BuildState");
    public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args)
        => throw new InvalidOperationException("bridge not used in BuildState");
    public ValueTask<TValue> InvokeAsync<TValue>(string identifier)
        => throw new InvalidOperationException("bridge not used in BuildState");
    public ValueTask DisposeAsync() => ValueTask.CompletedTask;
}

public class FreeWorldInfraTests
{
    static readonly JsonSerializerOptions CamelJson = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    // ---- CollisionFact: канал ядро-стороны (raise/drain/seq) ----

    [Fact]
    public void Collision_Raise_Drain_Seq_Monotonic()
    {
        var w = new World(STARTER_MAP);
        var f1 = w.RaiseCollision(new CollisionFact { BodyId = "prop:1", BodyKind = "prop", TargetKind = "actor", TargetActorId = 7, Px = 4.5, Py = 2.5, Speed = 3.2, Mass = 12, DamageEstimate = 4, AppliedDamage = 1 });
        var f2 = w.RaiseCollision(new CollisionFact { BodyId = "prop:1", BodyKind = "prop", TargetKind = "static", Px = 4.9, Py = 2.5, Speed = 2.0, Mass = 12, DamageEstimate = 2, AppliedDamage = 0 });
        Assert.Equal(1, f1.Seq);
        Assert.Equal(2, f2.Seq);
        var drained = w.DrainCollisions();
        Assert.Equal(2, drained.Count);
        Assert.Equal(1, drained[0].Seq);
        Assert.Equal(2, drained[1].Seq);
        // Дрейн ровно один раз: после выдачи список пуст.
        Assert.Empty(w.DrainCollisions());
    }

    // ---- CollisionDto: форма через мост (camelCase, все поля) ----

    [Fact]
    public void CollisionDto_Serializes_All_Fields_CamelCase()
    {
        var dto = new CollisionDto { Seq = 5, BodyId = "prop:3", BodyKind = "debris", TargetKind = "actor", TargetActorId = 9, Px = 4.5, Py = 2.5, Speed = 3.2, Mass = 12, DamageEstimate = 4, AppliedDamage = 1 };
        var json = JsonSerializer.Serialize(dto, CamelJson);
        foreach (var name in new[] { "seq", "bodyId", "bodyKind", "targetKind", "targetActorId", "px", "py", "speed", "mass", "damageEstimate", "appliedDamage" })
            Assert.Contains($"\"{name}\"", json, StringComparison.Ordinal);
        var back = JsonSerializer.Deserialize<CollisionDto>(json, CamelJson);
        Assert.NotNull(back);
        Assert.Equal("prop:3", back!.BodyId);
        Assert.Equal(9, back.TargetActorId);
        Assert.Equal(1, back.AppliedDamage);
    }

    // ---- Сетка высот: сериализация + сборка снапшота ----

    [Fact]
    public void HeightGrid_Serializes_CamelCase()
    {
        var dto = new GameStateDto { TerrainVer = 3, HeightGridW = 8, HeightGridH = 6, HeightGrid = new List<double> { 0.05, 0.06, 0.07 } };
        var json = JsonSerializer.Serialize(dto, CamelJson);
        Assert.Contains("\"terrainVer\"", json, StringComparison.Ordinal);
        Assert.Contains("\"heightGridW\"", json, StringComparison.Ordinal);
        Assert.Contains("\"heightGridH\"", json, StringComparison.Ordinal);
        Assert.Contains("\"heightGrid\"", json, StringComparison.Ordinal);
    }

    [Fact]
    public void BuildState_HeightGrid_Size_And_Corners_Match_Surface()
    {
        var game = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask);
        game.StartGame("warrior", new GameOptions());
        var interop = new UiInterop(new NoopJsObject(), () => game);
        var state = interop.BuildState(game);
        var world = game.World;
        int gw = world.W + 1;
        int gh = world.H + 1;
        Assert.Equal(gw * gh, state.HeightGrid!.Count);
        Assert.Equal(gw, state.HeightGridW);
        Assert.Equal(gh, state.HeightGridH);
        for (int cy = 0; cy < gh; cy++)
            for (int cx = 0; cx < gw; cx++)
                Assert.Equal(Surface.CornerHeight(world, cx, cy), state.HeightGrid[cy * gw + cx], 9);
        Assert.Equal(1, state.TerrainVer);
    }

    [Fact]
    public void BuildState_Grid_Rides_Only_On_Terrain_Change()
    {
        var game = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask);
        game.StartGame("warrior", new GameOptions());
        var interop = new UiInterop(new NoopJsObject(), () => game);
        var s1 = interop.BuildState(game);
        Assert.Equal(1, s1.TerrainVer);
        Assert.NotNull(s1.HeightGrid);
        // Без правки рельефа: грид НЕ едет (только версия).
        var s2 = interop.BuildState(game);
        Assert.Null(s2.HeightGrid);
        Assert.Equal(1, s2.TerrainVer);
        // Правка ElevM (редактор/применение факта) — грид едет заново, версия растёт.
        game.World.Get(5, 5).ElevM = 0.4;
        var s3 = interop.BuildState(game);
        Assert.NotNull(s3.HeightGrid);
        Assert.Equal(2, s3.TerrainVer);
        Assert.Equal(Surface.CornerHeight(game.World, 5, 5), s3.HeightGrid[5 * (game.World.W + 1) + 5], 9);
    }
}
