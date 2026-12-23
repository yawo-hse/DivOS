// Контракт JS↔C# сглаженной поверхности (ч.4 «Свободного мира»):
// одна фикстура с test/terrain_smooth.test.mjs (7×7, плато 0.3 на [1..4]²),
// одни golden-значения. Менять формулу — только синхронно с JS.
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class SurfaceTests
{
    private static World Plateau7()
    {
        var rows = new List<string>();
        for (int y = 0; y < 7; y++)
        {
            var row = new char[7];
            for (int x = 0; x < 7; x++) row[x] = '.';
            rows.Add(new string(row));
        }
        var w = new World(rows.ToArray());
        for (int y = 1; y <= 4; y++)
            for (int x = 1; x <= 4; x++)
                w.Get(x, y)!.ElevM = 0.3;
        return w;
    }

    [Fact]
    public void Corner_Interior_Is_Exact_Plateau()
    {
        var w = Plateau7();
        Assert.Equal(Surface.FloorTopM + 0.3, Surface.CornerHeight(w, 3, 3), 12);
    }

    [Fact]
    public void Corner_Outside_Terrain_Is_Floor()
    {
        var w = Plateau7();
        Assert.Equal(Surface.FloorTopM, Surface.CornerHeight(w, 0, 0), 12);
    }

    [Fact]
    public void Corner_On_Edge_Is_Half_Slope()
    {
        // Кромка x=4: угол (5,2) касается 2 клеток плато + 2 пустых.
        var w = Plateau7();
        Assert.Equal(Surface.FloorTopM + 0.15, Surface.CornerHeight(w, 5, 2), 12);
        // Кромка-угол (5,5): одна клетка плато (4,4) → четверть ступени.
        Assert.Equal(Surface.FloorTopM + 0.075, Surface.CornerHeight(w, 5, 5), 12);
    }

    [Fact]
    public void HeightAt_Interior_And_Far_Angle()
    {
        var w = Plateau7();
        Assert.Equal(Surface.FloorTopM + 0.3, Surface.HeightAt(w, 3.5, 3.5)!.Value, 12);
        Assert.Equal(Surface.FloorTopM, Surface.HeightAt(w, 6.5, 6.5)!.Value, 12);
    }

    [Fact]
    public void HeightAt_Slope_Is_Between_Floor_And_Plateau()
    {
        var w = Plateau7();
        double edge = Surface.HeightAt(w, 4.75, 3.5)!.Value;
        Assert.True(edge > Surface.FloorTopM + 0.01 && edge < Surface.FloorTopM + 0.299,
            $"edge={edge}");
        // Полуграница на склоне: fx=0.5 → угол (1,3) = F+0.15, xi=0 → точен.
        Assert.Equal(Surface.FloorTopM + 0.15, Surface.HeightAt(w, 0.5, 2.5)!.Value, 12);
    }

    [Fact]
    public void HeightAt_OutOfGrid_Is_Null()
    {
        var w = Plateau7();
        Assert.Null(Surface.HeightAt(w, -1, 2));
        Assert.Null(Surface.HeightAt(w, 99, 2));
        Assert.Null(Surface.HeightAt(null!, 1, 1));
    }

    [Fact]
    public void HasTerrain_And_Flat_World()
    {
        Assert.True(Surface.HasTerrain(Plateau7()));
        var flat = new World(new[] { ".....", ".....", ".....", ".....", "....." });
        Assert.False(Surface.HasTerrain(flat));
        Assert.Equal(Surface.FloorTopM, Surface.HeightAt(flat, 2.5, 2.5)!.Value, 12);
    }
}
