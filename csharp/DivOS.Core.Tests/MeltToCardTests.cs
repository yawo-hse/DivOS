// =============================================================
// MeltTo — переход «тает в …» данными карточки (docs/entity-cards.md,
// принцип 6 саги), а не именем тайла: World.PropagateFields сравнивал
// t.Tile == TILES["ICE"] → TILES["WATER"]. Теперь любой тайл с MeltTo
// тает огнём/лавой в TILES[MeltTo]; ICE.MeltTo = "WATER" (поведение то же).
// =============================================================
using System.Linq;
using DivOS.Core;
using Xunit;
using static DivOS.Core.Config;
using static DivOS.Core.Physics;

namespace DivOS.Core.Tests;

public class MeltToCardTests
{
    static World NewWorld() => new World(STARTER_MAP);

    // Тайл-«снег» ВНЕ словаря TILES: тает только если правило читает карточку.
    static TileDef Snow() => new TileDef { Id = 7, Name = "Снег", Color = "#ffffff", Meltable = true, MeltTo = "WATER", Element = "ice" };

    static Cell FloorCell(World w) =>
        Enumerable.Range(0, w.H).SelectMany(y => Enumerable.Range(0, w.W).Select(x => w.Get(x, y)))
            .First(c => c.Tile == TILES["FLOOR"] && w.OrthogonalNeighbors(c.X, c.Y).Count(n => n.Tile == TILES["FLOOR"]) == 4 && c.X > 2 && c.Y > 2);

    [Fact]
    public void Card_Ice_MeltsToWater_AndMeltableMatchesMeltTo()
    {
        Assert.Equal("WATER", TILES["ICE"].MeltTo);
        foreach (var kv in TILES)
        {
            Assert.True(kv.Value.Meltable == (kv.Value.MeltTo != null), $"{kv.Key}: Meltable={kv.Value.Meltable}, MeltTo={kv.Value.MeltTo ?? "null"}");
            if (kv.Value.MeltTo != null) Assert.True(TILES.ContainsKey(kv.Value.MeltTo), $"{kv.Key}.MeltTo={kv.Value.MeltTo} нет в TILES");
        }
    }

    [Fact]
    public void Fire_MeltsAnyTileWithMeltTo()
    {
        var w = NewWorld();
        var c = FloorCell(w);
        c.Tile = Snow(); c.Id = c.Tile.Id;
        w.SetField(c, MakeField("fire", 3, 1));
        var ev = w.PropagateFields();
        Assert.Equal(TILES["WATER"], c.Tile);
        Assert.Equal("water", c.Field?.El);
        Assert.True(c.Field?.Obscure == true, "пар");
        Assert.Contains(ev, e => e.Kind == "melt" && e.X == c.X && e.Y == c.Y);
    }

    [Fact]
    public void Lava_MeltsTileWithMeltTo_OnItself_AndNeighbor()
    {
        var w = NewWorld();
        var c = FloorCell(w);
        c.Tile = Snow(); c.Id = c.Tile.Id;
        var nb = w.OrthogonalNeighbors(c.X, c.Y).First();
        nb.Tile = Snow(); nb.Id = nb.Tile.Id;
        w.SetField(c, MakeField("fire", 3, 1, new FieldFlags { Lava = true, Dot = "burn" }));
        var ev = w.PropagateFields();
        Assert.Equal(TILES["WATER"], c.Tile);
        Assert.Equal(TILES["WATER"], nb.Tile);
        Assert.Contains(ev, e => e.Kind == "melt" && e.X == nb.X && e.Y == nb.Y);
    }

    [Fact]
    public void Fire_DoesNotMelt_TileWithoutMeltTo()
    {
        var w = NewWorld();
        var c = FloorCell(w);
        w.SetField(c, MakeField("fire", 3, 1));
        w.PropagateFields();
        Assert.Equal(TILES["FLOOR"], c.Tile);
    }
}
