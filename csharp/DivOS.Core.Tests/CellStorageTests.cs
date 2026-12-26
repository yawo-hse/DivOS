// Плотное хранилище клеток (план «большие карты», остаток): World.Get читает
// Cell[] _cells. Инвариант — те же объекты, что в публичном Tiles.
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class CellStorageTests
{
    static void AssertDenseEqualsTiles(World w)
    {
        Assert.Equal(w.H, w.Tiles.Count);
        for (int y = 0; y < w.H; y++)
        {
            Assert.Equal(w.W, w.Tiles[y].Count);
            for (int x = 0; x < w.W; x++)
            {
                var c = w.Get(x, y);
                Assert.Same(w.Tiles[y][x], c);
                Assert.Equal(x, c.X); Assert.Equal(y, c.Y);
            }
        }
        foreach (var (x, y) in new[] { (-1, 0), (0, -1), (w.W, 0), (0, w.H), (w.W, w.H), (-5, -5) })
            Assert.Null(w.Get(x, y));
    }

    [Fact]
    public void Get_Returns_Same_Cells_As_Tiles_Starter()
    {
        var g = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask);
        g.StartGame("warrior", new GameOptions());
        AssertDenseEqualsTiles(g.World);
    }

    [Fact]
    public void Get_Returns_Same_Cells_As_Tiles_NonSquare_Maps()
    {
        AssertDenseEqualsTiles(ScaleBaselineTests.Synthetic(48, 32, wall: true, enemies: 0).World);
        AssertDenseEqualsTiles(new World(new[] { "1111111", "1.....1", "1~~o..1", "1111111" }));
    }

    [Fact]
    public void Cell_Mutation_Visible_Through_Both_Paths()
    {
        var w = new World(new[] { "11111", "1...1", "11111" });
        w.Get(2, 1).Destroyed = true;
        Assert.True(w.Tiles[1][2].Destroyed);
        Assert.True(w.IsSolid(2, 1));
    }
}
