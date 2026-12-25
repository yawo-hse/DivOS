// =============================================================
// Видимость тела и дым (сага «Видимость и укрытия», PR A; Visibility.cs).
// Карта 16×14: рамка STONE, блокеры в ряду y=7. Позиции — центры клеток
// (x.5): сетка видимости как у Los/GroundZ (клетка c = [c, c+1)).
// Стрелок — маг (глаза 1.62) в (3.5, 7.5), цель в (10.5, 7.5).
// =============================================================
using System;
using System.Linq;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class VisibilityTests
{
    static string[] MapWith(params (int X, char C)[] blockers)
    {
        var rows = new System.Collections.Generic.List<string> { "1111111111111111" };
        for (int y = 1; y < 13; y++)
        {
            var row = "1..............1".ToCharArray();
            if (y == 7) foreach (var (x, c) in blockers) row[x] = c;
            rows.Add(new string(row));
        }
        rows.Add("1111111111111111");
        return rows.ToArray();
    }

    static Actor At(World w, double fx, double fy, string tmpl = "mage")
    {
        int x = (int)Math.Floor(fx), y = (int)Math.Floor(fy);
        var a = tmpl == "mage" ? ActorFactory.CreateHero(tmpl, x, y) : ActorFactory.CreateCreature(tmpl, x, y);
        a.World = w;
        w.AddActor(a);
        a.SetPos(fx, fy, w, null);
        return a;
    }

    static (World W, Actor Shooter, Actor Target) Scene(string targetTmpl, params (int X, char C)[] blockers)
    {
        var w = new World(MapWith(blockers));
        var s = At(w, 3.5, 7.5);
        var t = At(w, 10.5, 7.5, targetTmpl);
        return (w, s, t);
    }

    [Fact]
    public void Open_Field_Fully_Visible()
    {
        var (w, s, t) = Scene("goblin");
        var v = Visibility.Body(w, s, t);
        Assert.Equal(15, v.Rays.Count);
        Assert.Equal(1.0, v.V, 12);
        Assert.Equal(1.0, v.Geometric, 12);
        Assert.All(v.Rays, r => Assert.Equal(RayBlock.None, r.Block));
    }

    [Fact]
    public void Stone_Wall_Hides_Whole_Body()
    {
        var (w, s, t) = Scene("goblin", (7, '#'));
        var v = Visibility.Body(w, s, t);
        Assert.Equal(0.0, v.V, 12);
        Assert.False(v.Any);
        Assert.All(v.Rays, r => Assert.Equal(RayBlock.Terrain, r.Block));
    }

    [Fact]
    public void Low_Crate_In_Front_Hides_Lower_Body_Only()
    {
        // Ящик ~0.83 вплотную перед гоблином (1.35): низ закрыт, верх виден —
        // «выше препятствия — попадёшь, но с меньшей вероятностью».
        var (w, s, t) = Scene("goblin", (9, 'c'));
        var v = Visibility.Body(w, s, t);
        Assert.InRange(v.V, 0.1, 0.9);
        var byHeight = v.Rays.Select((r, i) => (r, h: i / 3)).ToList();
        Assert.All(byHeight.Where(p => p.h == 0), p => Assert.Equal(RayBlock.Terrain, p.r.Block)); // 0.1 роста
        Assert.All(byHeight.Where(p => p.h == 4), p => Assert.Equal(RayBlock.None, p.r.Block));    // 0.9 роста
    }

    [Fact]
    public void Target_Lower_Than_Obstacle_Is_Not_Visible()
    {
        // Слизень 0.55 за ящиком 0.83 — «ниже препятствия — не попадёшь».
        var (w, s, t) = Scene("slime", (9, 'c'));
        Assert.Equal(0.0, Visibility.Body(w, s, t).V, 12);
    }

    [Fact]
    public void Standing_On_Crate_Sees_Over_Low_Cover()
    {
        // С крыши ящика (глаза 0.83 + 1.62) поверх ящика у цели — видно больше, чем с пола.
        var rowsFloor = MapWith((9, 'c'));
        var wf = new World(rowsFloor);
        var sf = At(wf, 3.5, 7.5); var tf = At(wf, 10.5, 7.5, "goblin");
        var floor = Visibility.Body(wf, sf, tf).V;
        var wr = new World(MapWith((3, 'c'), (9, 'c')));
        var sr = At(wr, 3.5, 7.5); var tr = At(wr, 10.5, 7.5, "goblin");
        Assert.True(sr.Z > 0.5, $"стрелок на ящике, Z={sr.Z}");
        var roof = Visibility.Body(wr, sr, tr).V;
        Assert.True(roof > floor, $"с крыши {roof} > с пола {floor}");
    }

    [Fact]
    public void Actor_In_Between_Occludes_And_Is_Recorded_As_Blocker()
    {
        var (w, s, t) = Scene("goblin");
        var brute = At(w, 7.5, 7.5, "brute");
        var v = Visibility.Body(w, s, t);
        Assert.Equal(0.0, v.V, 12);
        Assert.All(v.Rays, r => { Assert.Equal(RayBlock.Actor, r.Block); Assert.Same(brute, r.Blocker); });
        brute.Die();
        Assert.Equal(1.0, Visibility.Body(w, s, t).V, 12);
    }

    [Fact]
    public void Actor_Off_The_Line_Partially_Occludes()
    {
        // Сбоку от линии: заслоняет только часть лучей.
        var (w, s, t) = Scene("goblin");
        At(w, 9.5, 7.5 + 0.45, "goblin");
        var v = Visibility.Body(w, s, t);
        Assert.InRange(v.V, 0.05, 0.95);
        Assert.Contains(v.Rays, r => r.Block == RayBlock.Actor);
        Assert.Contains(v.Rays, r => r.Block == RayBlock.None);
    }

    [Fact]
    public void Observer_And_Target_Do_Not_Occlude_Themselves()
    {
        var (w, s, t) = Scene("brute");
        Assert.Equal(1.0, Visibility.Body(w, s, t).V, 12);
        Assert.Equal(1.0, Visibility.Body(w, t, s).V, 12);
    }

    static void Smoke(World w, int x0, int x1, int turns = 3, double density = 0)
    {
        for (int x = x0; x <= x1; x++)
            w.SetField(w.Get(x, 7), new Field { El = "water", Turns = turns, Power = 1, Obscure = true, Density = density });
    }

    [Fact]
    public void Smoke_Attenuates_Exponentially_With_Path()
    {
        // 2 м дыма плотностью 1 → T ≈ e^-2; геометрически всё видно.
        var (w, s, t) = Scene("goblin");
        Smoke(w, 6, 7);
        var v = Visibility.Body(w, s, t);
        Assert.Equal(1.0, v.Geometric, 12);
        Assert.InRange(v.V, Math.Exp(-2) - 0.03, Math.Exp(-2) + 0.03);
        Assert.False(v.V > 0.5);
    }

    [Fact]
    public void Denser_Smoke_Hides_More_Thinning_Smoke_Less()
    {
        var (w1, s1, t1) = Scene("goblin"); Smoke(w1, 6, 7);
        var (w2, s2, t2) = Scene("goblin"); Smoke(w2, 6, 7, density: 2.0);
        var (w3, s3, t3) = Scene("goblin"); Smoke(w3, 6, 7, turns: 1);
        double baseV = Visibility.Body(w1, s1, t1).V, dense = Visibility.Body(w2, s2, t2).V, thin = Visibility.Body(w3, s3, t3).V;
        Assert.True(dense < baseV && baseV < thin, $"dense {dense} < base {baseV} < thin {thin}");
        Assert.InRange(thin, Math.Exp(-2.0 / 3) - 0.03, Math.Exp(-2.0 / 3) + 0.03);
    }

    [Fact]
    public void Ray_Above_Smoke_Column_Is_Not_Attenuated()
    {
        var w = new World(MapWith());
        Smoke(w, 6, 7);
        var high = Visibility.Ray(w, 3.5, 7.5, Visibility.SmokeTopM + 0.5, 10.5, 7.5, Visibility.SmokeTopM + 0.5, null, null);
        Assert.Equal(1.0, high.Transmit, 12);
        var low = Visibility.Ray(w, 3.5, 7.5, 1.0, 10.5, 7.5, 1.0, null, null);
        Assert.True(low.Transmit < 0.2);
    }

    [Fact]
    public void Smoke_Density_Rules()
    {
        Assert.Equal(0, Visibility.SmokeDensity(null));
        Assert.Equal(0, Visibility.SmokeDensity(new Field { El = "fire", Turns = 3 }));
        Assert.Equal(Visibility.DefaultSmokeDensity, Visibility.SmokeDensity(new Field { Obscure = true, Turns = 3 }), 12);
        Assert.Equal(Visibility.DefaultSmokeDensity, Visibility.SmokeDensity(new Field { Obscure = true, Turns = 5 }), 12);
        Assert.Equal(2.0 / 3, Visibility.SmokeDensity(new Field { Obscure = true, Turns = 1, Density = 2 }), 12);
        Assert.Equal(0, Visibility.SmokeDensity(new Field { Obscure = true, Turns = 0 }));
        var f = new Field { Obscure = true, Turns = 2, Density = 1.7 };
        Assert.Equal(1.7, f.Clone().Density);
    }

    [Fact]
    public void Explosion_Point_Behind_Wall_Does_Not_See_Target()
    {
        var (w, _, t) = Scene("goblin", (8, '#'));
        Assert.Equal(0.0, Visibility.BodyFrom(w, 6.5, 7.5, 0.5, t).V, 12);
        Assert.True(Visibility.BodyFrom(w, 9.5, 7.5, 0.5, t).V > 0.9);
    }

    [Fact]
    public void Ground_Point_Behind_Crate_Hidden_Far_Point_Visible()
    {
        var (w, s, _) = Scene("goblin", (9, 'c'));
        Assert.Equal(RayBlock.Terrain, Visibility.Point(w, s, 10.2, 7.5, 0.0).Block); // пол вплотную за ящиком
        Assert.Equal(RayBlock.None, Visibility.Point(w, s, 7.5, 7.5, 0.0).Block);     // пол перед ящиком
    }

    [Fact]
    public void Single_Ray_Geometry_Equals_Los_Clear()
    {
        // Паритет правила с Los v1: та же сетка, тот же верх (Los.TopAt).
        var rows = MapWith((5, '#'), (7, 'c'), (9, 'b'), (11, '*'), (12, 'c'));
        rows[4] = "1...c..#..b....1";
        rows[10] = "1..*....cc.....1";
        var elev = new string[14];
        for (int y = 0; y < 14; y++) elev[y] = new string('.', 16);
        elev[3] = "....3399........";
        var w = new World(rows, elev);
        var rnd = new Random(7);
        int blocked = 0, clear = 0;
        for (int i = 0; i < 4000; i++)
        {
            double ax = 1 + rnd.NextDouble() * 14, ay = 1 + rnd.NextDouble() * 12, az = rnd.NextDouble() * 3;
            double bx = 1 + rnd.NextDouble() * 14, by = 1 + rnd.NextDouble() * 12, bz = rnd.NextDouble() * 3;
            bool los = Los.Clear(w, ax, ay, az, bx, by, bz);
            var r = Visibility.Ray(w, ax, ay, az, bx, by, bz, null, null);
            Assert.True(los == (r.Block == RayBlock.None), $"#{i} ({ax},{ay},{az})→({bx},{by},{bz}) los={los} vis={r.Block}");
            if (los) clear++; else blocked++;
        }
        Assert.True(blocked > 300 && clear > 300, $"покрытие: blocked={blocked} clear={clear}");
    }

    [Fact]
    public void Cylinder_Entry_Math()
    {
        // Отрезок по оси X сквозь цилиндр r=0.3 в x=5, длина 10 → вход u = 0.47.
        Assert.Equal(0.47, Visibility.CylinderEntry(0, 0, 1, 10, 0, 0, 5, 0, 0.3, 0, 2), 9);
        Assert.True(double.IsPositiveInfinity(Visibility.CylinderEntry(0, 0, 2.5, 10, 0, 0, 5, 0, 0.3, 0, 2)), "над макушкой");
        Assert.True(double.IsPositiveInfinity(Visibility.CylinderEntry(0, 0.5, 1, 10, 0, 0, 5, 0, 0.3, 0, 2)), "мимо сбоку");
        Assert.True(double.IsPositiveInfinity(Visibility.CylinderEntry(5, 0, 1, 10, 0, 0, 5, 0, 0.3, 0, 2)), "старт внутри — не заслон");
        Assert.True(double.IsPositiveInfinity(Visibility.CylinderEntry(0, 0, 1, 4, 0, 0, 5, 0, 0.3, 0, 2)), "не дотягивается");
        // Нисходящий луч входит в цилиндр сверху.
        double u = Visibility.CylinderEntry(4.0, 0, 3.0, 2.0, 0, -2.0, 5, 0, 0.3, 0, 2);
        Assert.Equal(0.5, u, 9); // z = 2.0 при u = 0.5 (x = 5.0 — внутри круга)
    }
}
