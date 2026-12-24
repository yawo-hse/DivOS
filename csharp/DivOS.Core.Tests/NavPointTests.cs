// =============================================================
// Этап B «точечный нав-граф» (2026-12-24): поверхность и занятость —
// по ТОЧКЕ и телам, узлы решётки читают мир точками, рёбра — Z-домен.
// Тело пропа (поза из JS-физики) — истина поверхности: пешком сквозь
// ящик нельзя (шаг |Δz| ≤ 0.55), ходьба по крыше плоская, дырка
// контура — силуэт тела по позе, враг — диск 0.35 на своей высоте,
// путь анимации — Z из GroundZ (герой не тонет на крыше).
// Карта БЕЗ стен: конструктор World авторельефит y≤4/x≤2/x≥W−3
// elevation 1 — держим клетки в плоской зоне (x∈[3,16], y≥5).
// =============================================================
using System;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class NavPointTests
{
    // Плоская карта 20×10: ящик (6,6) = 'c'; герой (8,8) — зона elev 0.
    static readonly string[] Map = new[]
    {
        "....................",
        "....................",
        "....................",
        "....................",
        "....................",
        "....................",
        "......c.............",
        "....................",
        "....................",
        "....................",
    };

    static World W() => new(Map);

    static Actor Hero(World w, int x = 8, int y = 8)
    {
        var a = new Actor(new ActorOpts { Name = "Герой", X = x, Y = y, MaxHp = 10, Team = "player" });
        w.AddActor(a);
        return a;
    }

    static World.PropPose Pose(double fx, double fy, double roof = 0.85, double half = 0.4, int oid = 0)
        => new() { Oid = oid, Fx = fx, Fy = fy, Roof = roof, Half = half };

    /// <summary>oid ящика (6,6): EnsurePropId даёт oid КАЖДОЙ клетке —
    /// поза из JS матчится по cell.Oid, не по «1».</summary>
    static int CrateOid(World w) => w.Get(6, 6).Oid;

    // ---- Тело пропа: пешком сквозь ящик нельзя ----

    [Fact]
    public void PropBody_Blocks_Walkthrough_ByPointDomain()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(6.1, 6.5, oid: CrateOid(w)) }); // тело осело на полклетки вбок
        var a = Hero(w);
        var z = w.MoveZoneMicro(8.0, 8.0, 4.0, a, withLoops: false);
        // Ни один достижимый пешком узел не лежит в силуэте тела: точки на
        // теле — крыша 0.85, из пола недостижимы (Z-домен шага 0.55).
        foreach (var kv in z.Cost)
        {
            double bx = z.Disc.BoardOf(kv.Key.Kx), by = z.Disc.BoardOf(kv.Key.Ky);
            Assert.False(Math.Abs(bx - 6.1) <= 0.4 && Math.Abs(by - 6.5) <= 0.4,
                $"узел ({bx:F2},{by:F2}) внутри тела ящика");
        }
        Assert.False(z.CanLand(6.1, 6.5, w, a), "тело ящика — не пешая посадка");
        // Точечный граф: обход тела по полу достижим (клетка под телом не
        // «закрыта целиком» — закрыта только его геометрия).
        Assert.True(z.CanLand(7.5, 6.5, w, a), "восточнее тела — пол, посадка");
    }

    // ---- Крыша: плоская ходьба, сход — не пешком (контракт m153) ----

    [Fact]
    public void Roof_Walking_Flat_NoFreeDescent()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(6.1, 6.1, oid: CrateOid(w)) }); // AABB [5.7,6.5]² накрывает угол клетки
        var a = Hero(w);
        a.SetPos(6.1, 6.1, w, null);
        Assert.Equal(0.85, a.Z, 9); // стоим на крыше ящика
        var z = w.MoveZoneMicro(6.1, 6.1, 4.0, a, withLoops: false);
        // Шаг по крыше — микросдвиг в своей клетке (клик в свою клетку идёт
        // мимо CanLand): Z остаётся 0.85, герой не тонет.
        a.MoveToMicro(MicroGrid.MicroFromBoard(6.3), MicroGrid.MicroFromBoard(6.2), w, null);
        Assert.Equal(6, a.X); Assert.Equal(6, a.Y);
        Assert.Equal(0.85, a.Z, 9);
        Assert.False(z.CanLand(8.5, 8.5, w, a), "пол с крыши пешком — отказ (Z-домен: сход = climb/jump)");
    }

    // ---- Точечная занятость: враг — диск на своей высоте ----

    [Fact]
    public void Enemy_Disc_ByPoint_Kernel_Colocation()
    {
        var w = W();
        var a = Hero(w);
        var foe = ActorFactory.CreateCreature("goblin", 10, 8);
        w.AddActor(foe);
        var z = w.MoveZoneMicro(8.0, 8.0, 4.0, a, withLoops: false);
        Assert.False(z.CanLand(10.0, 8.0, w, a), "точка врага");
        Assert.False(z.CanLand(10.25, 8.1, w, a), "в диске врага");
        Assert.True(z.CanLand(10.6, 8.4, w, a), "угол клетки врага вне диска");
        // Kernel-guard: посадка в точку тела врага — тихий no-op.
        a.MoveToMicro(MicroGrid.MicroFromBoard(10.0), MicroGrid.MicroFromBoard(8.0), w, null);
        Assert.Equal(8, a.X);
        Assert.Equal(8, a.Y);
        // Угол клетки врага — честная посадка (ко-локация).
        a.MoveToMicro(MicroGrid.MicroFromBoard(10.9), MicroGrid.MicroFromBoard(8.9), w, null);
        Assert.Equal(10, a.X);
        Assert.Equal(8, a.Y);
    }

    [Fact]
    public void Ally_Cell_Exclusivity_Kept()
    {
        var w = W();
        var a = Hero(w);
        var buddy = ActorFactory.CreateHero("warrior", 11, 8);
        w.AddActor(buddy);
        var z = w.MoveZoneMicro(8.0, 8.0, 4.0, a, withLoops: false);
        // Союзник держит клетку целиком (kernel-инвариант «своих» для полей/АоЕ):
        // угол его клетки вне дырки-диска, в зоне — и всё равно посадки нет.
        Assert.False(z.CanLand(11.9, 8.9, w, a), "клетка союзника целиком");
    }

    // ---- Z-путь: высота маршрута из GroundZ ----

    [Fact]
    public void MovePath_Z_Follows_GroundZ()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(6.1, 6.1, oid: CrateOid(w)) });
        var a = Hero(w);
        a.SetPos(6.1, 6.1, w, null);
        a.MoveToMicro(MicroGrid.MicroFromBoard(6.3), MicroGrid.MicroFromBoard(6.2), w, null);
        // Прежний путь давал FootLift клетки (SurfaceM ящика 0.83) — герой
        // тонул на 2 см; теперь каждая точка маршрута — GroundZ точки (0.85).
        Assert.Equal(0.85, a.MovePath[0].Z, 9);
        Assert.Equal(0.85, a.MovePath[a.MovePath.Count - 1].Z, 9);
    }

    // ---- Контур: дырка следует за телом (поза), площадка и climb ----

    [Fact]
    public void Hole_Follows_Body_Pose_Climb_Affordance()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(6.1, 6.5, oid: CrateOid(w)) });
        var a = Hero(w);
        var z = w.MoveZoneMicro(8.0, 8.0, 4.0, a, withLoops: false);
        // Силуэт дырки — по позе тела (6.1, 6.5), не по центру клетки.
        Assert.Contains(z.Holes, h => Math.Abs(h.X - 6.1) < 1e-9 && Math.Abs(h.Y - 6.5) < 1e-9);
        // Площадка прыжка и climb-клетка остаются аффордансами.
        Assert.Contains(z.LandingPads, p => p.X == 6 && p.Y == 6);
        Assert.Contains(z.ClimbCells, c => c.X == 6 && c.Y == 6);
    }

    // ---- Fallback: без поз — клеточная правда (headless) ----

    [Fact]
    public void NoPose_Legacy_CellTruth_ZDomain_Still_Honest()
    {
        var w = W(); // поз нет (headless/первые 350 мс)
        var a = Hero(w);
        var z = w.MoveZoneMicro(8.0, 8.0, 4.0, a, withLoops: false);
        // Крыша ящика с пола пешком недостижима и без позы: Z-домен (0.83 > 0.55).
        Assert.False(z.CanLand(6.3, 6.3, w, a), "крыша ящика с пола пешком — нет");
        // Герой «на» ящике без позы (клеточная правда): зона строится — старт
        // открыт всегда; сход на пол — не пешком.
        a.SetPos(6.5, 6.5, w, null);
        var z2 = w.MoveZoneMicro(6.5, 6.5, 4.0, a, withLoops: false);
        Assert.NotEmpty(z2.Cost);
        Assert.False(z2.CanLand(8.5, 8.5, w, a), "сход с ящика пешком — нет (Z-домен)");
    }
}
