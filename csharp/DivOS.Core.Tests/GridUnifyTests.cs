// =============================================================
// Единая сетка (решение юзера 2026-12-25, до PR B саги «Видимость»).
// Рендер/клик/заклинания/дырки зоны: тайл c = [c−½, c+½) — меш в cellPos(c),
// клик шлёт x = round(fx). Ядро (якорь, GroundZ, нав, посадка клика,
// крыши пропов, прыжки) жило на Floor: [c, c+1) — полклетки сдвига.
// Эти тесты фиксируют симптомы и правило «одна сетка = визуальная».
// =============================================================
using System;
using System.Linq;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class GridUnifyTests
{
    static string[] Open16(params (int X, int Y, char C)[] tiles)
    {
        var rows = new System.Collections.Generic.List<string> { "1111111111111111" };
        for (int y = 1; y < 13; y++) rows.Add("1..............1");
        rows.Add("1111111111111111");
        var arr = rows.Select(r => r.ToCharArray()).ToArray();
        foreach (var (x, y, c) in tiles) arr[y][x] = c;
        return arr.Select(r => new string(r)).ToArray();
    }

    static Actor Hero(World w, double fx, double fy)
    {
        var a = ActorFactory.CreateHero("mage", World.CellOfBoard(fx), World.CellOfBoard(fy));
        a.World = w; w.AddActor(a);
        a.SetPos(fx, fy, w, null);
        return a;
    }

    [Fact]
    public void Anchor_Cell_Is_The_Rendered_Tile()
    {
        var w = new World(Open16());
        var a = Hero(w, 5.7, 7.0);
        Assert.Equal(6, a.X);            // визуально — тайл 6 ([5.5, 6.5))
        a.SetPos(6.4, 7.0, w, null); Assert.Equal(6, a.X);
        a.SetPos(6.5, 7.0, w, null); Assert.Equal(7, a.X);
        a.SetPos(6.0, 6.6, w, null); Assert.Equal(7, a.Y);
    }

    [Fact]
    public void MicroGrid_Is_Centered_On_Tile()
    {
        Assert.Equal((6, 6), MicroGrid.AnchorCellFromBoard(5.7, 6.4));
        // Узлы клетки c: 3c (c−⅓), 3c+1 (центр), 3c+2 (c+⅓) — все в клетке c.
        Assert.Equal(6, MicroGrid.CellOfMicro(3 * 6));
        Assert.Equal(6, MicroGrid.CellOfMicro(3 * 6 + 1));
        Assert.Equal(6, MicroGrid.CellOfMicro(3 * 6 + 2));
        Assert.Equal(6, MicroGrid.CellOfMicro(MicroGrid.MicroFromBoard(5.6)));
        // Посадка в клетку не трогает точку внутри тайла, край — внутрь.
        var (mx, _) = MicroGrid.ClampMicroInCell(6, 7, 5.7, 7.0);
        Assert.Equal(5.7, MicroGrid.BoardFromMicro(mx), 9);
        var (mx2, _) = MicroGrid.ClampMicroInCell(6, 7, 5.2, 7.0);
        Assert.InRange(MicroGrid.BoardFromMicro(mx2), 5.5, 5.51);
        var (mx3, _) = MicroGrid.ClampMicroInCell(6, 7, 6.9, 7.0);
        Assert.InRange(MicroGrid.BoardFromMicro(mx3), 6.49, 6.5 - 1e-9);
    }

    [Fact]
    public void Click_In_Left_Half_Of_Tile_Lands_At_Click_Point()
    {
        var g = ScaleBaselineTests.Synthetic(20, 14, wall: false, enemies: 0);
        var hero = g.Hero;
        Assert.Equal(10.0, hero.PosFx, 9);
        // Клик в левую половину тайла 11 (x = round(10.7) = 11).
        g.Combat.DoMove(hero, 11, 7, 10.7, 7.0);
        Assert.Equal(10.7, hero.PosFx, 9);
        Assert.Equal(11, hero.X);
    }

    [Fact]
    public void GroundZ_Follows_Rendered_Tile()
    {
        var w = new World(Open16((6, 7, 'c')));
        double crate = World.FootLift(w.Get(6, 7));
        Assert.True(crate > 0.5);
        Assert.Equal(crate, w.GroundZ(5.6, 7.0), 9); // левая половина ящика
        Assert.Equal(crate, w.GroundZ(6.4, 7.0), 9);
        Assert.Equal(0.0, w.GroundZ(6.6, 7.0), 9);   // уже пол тайла 7
        Assert.Equal(0.0, w.GroundZ(5.4, 7.0), 9);   // пол тайла 5
    }

    [Fact]
    public void Nav_Node_Inside_Rendered_Wall_Is_Closed()
    {
        var w = new World(Open16((6, 7, '#')));
        var hero = Hero(w, 3.0, 3.0);
        var d = Navigation.NavDisc.Micro333;
        Assert.False(d.NodeOpen(w, 17, 21, hero), "узел 5.67 — внутри меша стены 6");
        Assert.False(d.NodeOpen(w, 19, 21, hero), "узел 6.33 — внутри меша стены 6");
        Assert.True(d.NodeOpen(w, 20, 21, hero), "узел 6.67 — пол тайла 7");
        Assert.True(d.NodeOpen(w, 16, 21, hero), "узел 5.33 — пол тайла 5");
    }

    [Fact]
    public void Zone_Nodes_Never_Inside_Rendered_Walls()
    {
        var w = new World(Open16((7, 6, '#'), (7, 7, '#'), (7, 8, '#'), (4, 9, '#'), (5, 5, '1')));
        var hero = Hero(w, 6.0, 7.0);
        foreach (var disc in Navigation.NavDisc.All)
        {
            var zone = Navigation.BuildZone(w, hero, 6.0, 7.0, hero.MovePerAp, withLoops: false, disc: disc);
            Assert.NotEmpty(zone.Cost);
            foreach (var k in zone.Cost.Keys)
            {
                var (bx, by) = zone.NodeBoard(k);
                var t = w.Get(World.CellOfBoard(bx), World.CellOfBoard(by));
                Assert.True(t != null && t.Tile?.Solid != true, $"{disc.Id}: узел ({bx:F2},{by:F2}) в стене");
            }
        }
    }

    [Fact]
    public void Prop_Roof_Cell_Is_Rendered_Tile()
    {
        var w = new World(Open16((6, 7, 'c')));
        var crate = w.Get(6, 7);
        Assert.True(crate.Oid > 0);
        w.SetPropPoses(new[] { new World.PropPose { Oid = crate.Oid, Fx = 6.0, Fy = 7.0, Roof = 0.83, Half = 0.4 } });
        Assert.NotNull(w.PropRoofZ(w.Get(6, 7)));
        Assert.Null(w.PropRoofZ(w.Get(7, 7)));
        Assert.Null(w.PropRoofZ(w.Get(6, 8)));
    }

    [Fact]
    public void Jump_Horizontal_Distance_To_Tile_Center()
    {
        Assert.Equal(2.0, JumpReach.HorizMeters(5.0, 7.0, 7, 7), 9);
        Assert.False(JumpReach.ImpulseAllows(6.4, 7.0, 0, 6, 7, 0), "своя клетка (тайл 6)");
    }
}
