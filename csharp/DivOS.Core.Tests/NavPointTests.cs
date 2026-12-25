// =============================================================
// Этап B «точечный нав-граф» (2026-12-24) + РЕСТАВРАЦИЯ удобства
// (юзер-сессии: «раньше можно было сразу подойти к стене и забраться»).
// Поверхность и занятость — по ТОЧКЕ и телам; верха ЛАЗАЕМЫХ объектов —
// узлы ходьбы с честным Z точки (переходы пол↔крыша в лазательном
// домене CanClimb 1.85/2.85 — ClimbDomainMax): «подойти и перелезть»
// одним ходом, сход — часть ходьбы, сквозь НЕлазаемое пешком нельзя,
// точки тела пропа = крыша (проход «на уровне пола под телом»
// структурно невозможен). Враг — диск 0.35 на своей высоте, союзник —
// клетка целиком. Карта БЕЗ стен: конструктор World авторельефит
// y≤4/x≤2/x≥W−3 — держим клетки в плоской зоне (x∈[3,16], y≥5).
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

    // Единая сетка (2026-12-25): тайл c = [c−½, c+½), центр ящика (6,6) — (6.0, 6.0);
    // координаты сцен сдвинуты на −½ от прежней floor-сетки (центр был 6.5).
    static World.PropPose Pose(double fx, double fy, double roof = 0.85, double half = 0.4, int oid = 0)
        => new() { Oid = oid, Fx = fx, Fy = fy, Roof = roof, Half = half };

    /// <summary>oid ящика (6,6): EnsurePropId даёт oid КАЖДОЙ клетке —
    /// поза из JS матчится по cell.Oid, не по «1».</summary>
    static int CrateOid(World w) => w.Get(6, 6).Oid;

    // ---- «Подойти и забраться» одним ходом (реставрация) ----

    [Fact]
    public void PropBody_Roof_OnFoot_Point_Truth()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(5.6, 6.0, oid: CrateOid(w)) }); // тело осело на полклетки вбок
        var a = Hero(w, 7, 7);
        var z = w.MoveZoneMicro(7.0, 7.0, 4.0, a, withLoops: false);
        // Точка тела = КРЫША (Z честный по точке): посадка пешком в
        // лазательном домене — как до этапа B, но без прохода «сквозь».
        Assert.True(z.CanLand(5.6, 6.0, w, a), "крыша тела — пешая посадка (реставрация)");
        Assert.True(z.CanLand(7.0, 6.0, w, a), "пол рядом — тоже в зоне");
    }

    [Fact]
    public void Roof_Walking_Flat_Descent_In_Walk_Zone()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(5.6, 5.6, oid: CrateOid(w)) }); // AABB [5.2,6.0]²
        var a = Hero(w);
        a.SetPos(5.6, 5.6, w, null);
        Assert.Equal(0.85, a.Z, 9); // стоим на крыше
        var z = w.MoveZoneMicro(5.6, 5.6, 4.0, a, withLoops: false);
        // Шаг по крыше — микросдвиг: Z не тонет (крыша 0.85, не клеточная 0.83).
        a.MoveToMicro(MicroGrid.MicroFromBoard(5.8), MicroGrid.MicroFromBoard(5.7), w, null);
        Assert.Equal(6, a.X); Assert.Equal(6, a.Y);
        Assert.Equal(0.85, a.Z, 9);
        // Сход на пол — ЧАСТЬ ходьбы (реставрация; в #254 был climb 1 АП).
        Assert.True(z.CanLand(7.0, 7.0, w, a), "сход на пол пешком — в зоне");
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
        Assert.True(z.CanLand(10.4, 8.4, w, a), "угол клетки врага вне диска"); // тайл 10 = [9.5, 10.5)
        // Kernel-guard: посадка в точку тела врага — тихий no-op.
        a.MoveToMicro(MicroGrid.MicroFromBoard(10.0), MicroGrid.MicroFromBoard(8.0), w, null);
        Assert.Equal(8, a.X);
        Assert.Equal(8, a.Y);
        // Угол клетки врага — честная посадка (ко-локация).
        a.MoveToMicro(MicroGrid.MicroFromBoard(10.4), MicroGrid.MicroFromBoard(8.4), w, null);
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
        Assert.False(z.CanLand(11.45, 8.45, w, a), "клетка союзника целиком"); // угол тайла [10.5, 11.5) — единая сетка
    }

    // ---- Z-путь: высота маршрута из GroundZ ----

    [Fact]
    public void MovePath_Z_Follows_GroundZ()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(5.6, 5.6, oid: CrateOid(w)) });
        var a = Hero(w);
        a.SetPos(5.6, 5.6, w, null);
        a.MoveToMicro(MicroGrid.MicroFromBoard(5.8), MicroGrid.MicroFromBoard(5.7), w, null);
        // Прежний путь давал FootLift клетки (SurfaceM ящика 0.83) — герой
        // тонул на 2 см; теперь каждая точка маршрута — GroundZ точки (0.85).
        Assert.Equal(0.85, a.MovePath[0].Z, 9);
        Assert.Equal(0.85, a.MovePath[a.MovePath.Count - 1].Z, 9);
    }

    // ---- Контур: дырка и площадка следуют за телом (поза) ----

    [Fact]
    public void Hole_And_Pad_Follow_Body_Pose()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(5.6, 6.0, oid: CrateOid(w)) });
        var a = Hero(w);
        var z = w.MoveZoneMicro(8.0, 8.0, 4.0, a, withLoops: false);
        // Силуэт дырки и площадка — по позе тела (5.6, 6.0), не по центру клетки.
        Assert.Contains(z.Holes, h => Math.Abs(h.X - 5.6) < 1e-9 && Math.Abs(h.Y - 6.0) < 1e-9);
        Assert.Contains(z.LandingPads, p => Math.Abs(p.X - 5.6) < 1e-9 && Math.Abs(p.Y - 6.0) < 1e-9);
        Assert.Contains(z.ClimbCells, c => c.X == 6 && c.Y == 6);
    }

    // ---- Интеграция клика: один ход «подойти и забраться» ----

    [Fact]
    public void Click_Object_TwoCellsAway_Walks_OnRoof_OneAp()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(5.6, 6.0, oid: CrateOid(w)) });
        var a = Hero(w);
        var combat = new Combat(w, new NoopUi());
        a.Ap = 3;
        combat.ClickMoveOrAttack(a, 6, 6, 5.6, 6.0);
        Assert.Equal(6, a.X); Assert.Equal(6, a.Y);
        Assert.Equal(0.85, a.Z, 9);  // на крыше
        Assert.Equal(2, a.Ap);       // один ход — «подойти и забраться»
    }

    [Fact]
    public void Descent_From_Roof_Walks_OneAp()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(5.6, 5.6, oid: CrateOid(w)) });
        var a = Hero(w);
        a.SetPos(5.6, 5.6, w, null);
        var combat = new Combat(w, new NoopUi());
        a.Ap = 3;
        combat.ClickMoveOrAttack(a, 7, 7, 7.0, 7.0);
        Assert.Equal(7, a.X); Assert.Equal(7, a.Y);
        Assert.Equal(World.FootLift(w.Get(7, 7)), a.Z, 9); // на полу
        Assert.Equal(2, a.Ap);       // один ход — сход в составе ходьбы
    }

    // ---- Fallback: без поз — клеточная правда (headless) ----

    [Fact]
    public void NoPose_Legacy_CellTruth_ClimbCell_InZone()
    {
        var w = W(); // поз нет (headless/первые 350 мс)
        var a = Hero(w);
        var z = w.MoveZoneMicro(8.0, 8.0, 4.0, a, withLoops: false);
        // Клеточная правда без поз: клетка ящика — узел по CanClimb (как до
        // этапа B), крыша 0.83 в лазательном домене.
        Assert.True(z.CanLand(6.3, 6.3, w, a), "крыша ящика с пола одним ходом (fallback)");
        a.SetPos(6.0, 6.0, w, null);
        var z2 = w.MoveZoneMicro(6.0, 6.0, 4.0, a, withLoops: false);
        Assert.NotEmpty(z2.Cost);
        Assert.True(z2.CanLand(8.0, 8.0, w, a), "сход на пол пешком (fallback)");
    }
}
