// Тесты фактов взрывов (сага «Свободный мир» ч.1): World._Explode пушит
// факт {X, Y, Seq}; DamageTile бочки — тот же путь; ExplodeAt — голый взрыв
// без бочки; DrainExplosions — одноразовая выдача (UiInterop → JS).
using DivOS.Core;
using static DivOS.Core.Config;
using Xunit;

namespace DivOS.Core.Tests;

public class ExplosionFactTests
{
    private static World FloorWorld()
    {
        // 5×5 чистый пол (символ '.' = земля).
        var rows = new[] { ".....", ".....", ".....", ".....", "....." };
        return new World(rows);
    }

    [Fact]
    public void Barrel_DamageTile_Pushes_Fact()
    {
        var w = FloorWorld();
        var t = w.Get(2, 2);
        t.Tile = TILES["BARREL"]; t.Id = TILES["BARREL"].Id; t.Hp = 1;
        Assert.True(w.DamageTile(2, 2, 999));
        Assert.Single(w.Explosions);
        Assert.Equal(2, w.Explosions[0].X);
        Assert.Equal(2, w.Explosions[0].Y);
        Assert.Equal(1, w.Explosions[0].Seq);
    }

    [Fact]
    public void ExplodeAt_Bare_Floor_Pushes_Fact_Without_Barrel()
    {
        var w = FloorWorld();
        w.ExplodeAt(1, 3);
        Assert.Single(w.Explosions);
        Assert.Equal(1, w.Explosions[0].Seq);
        Assert.Equal("Земля", w.Get(1, 3).Tile.Name);
        // Правила взрыва работают: нефть на проходимых соседях.
        int oil = new[] { w.Get(0, 3), w.Get(2, 3), w.Get(1, 2), w.Get(1, 4) }
            .Count(c => c.Field?.El == "oil");
        Assert.True(oil > 0, "голый взрыв льёт нефть соседям");
    }

    [Fact]
    public void ExplodeAt_OutOfBounds_Noop()
    {
        var w = FloorWorld();
        w.ExplodeAt(-1, 0);
        w.ExplodeAt(0, 99);
        Assert.Empty(w.Explosions);
    }

    [Fact]
    public void Seq_Is_Monotonic_And_Drain_Clears_Once()
    {
        var w = FloorWorld();
        w.ExplodeAt(0, 0);
        w.ExplodeAt(4, 4);
        Assert.Equal(2, w.Explosions.Count);
        Assert.Equal(1, w.Explosions[0].Seq);
        Assert.Equal(2, w.Explosions[1].Seq);
        var first = w.DrainExplosions();
        Assert.Equal(2, first.Count);
        Assert.Empty(w.Explosions);
        w.ExplodeAt(2, 2);
        var second = w.DrainExplosions();
        Assert.Single(second);
        Assert.Equal(3, second[0].Seq); // seq растёт и после сброса списка
    }
}
