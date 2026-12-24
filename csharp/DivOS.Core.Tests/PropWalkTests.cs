// =============================================================
// DivOS — этап A «ходьба по пропам без клеток» (решение юзера 2026-11-29:
// «по всему ящику невозможно ходить, если он не целиком в своей клетке»).
// JS-физика присылает позы осевших пропов (SetPropPoses), ядро считает
// НЕПРЕРЫВНЫЕ крыши: PropRoofAt (точка), PropRoofZ (клетка ≥25% накрытия),
// GroundZ (посадка в точку). PlatformZone.SurfaceZ: накрытая клетка = узел
// на крыше — ходьба по всему ящику плоская (ΔZ=0), сход на пол — climb
// (контракт m153: спуск не дешевле подъёма), возврат — прыжок/лазание.
// Карта БЕЗ стен: конструктор World авторельефит y≤4/x≤2/x≥W−3 elevation 1 —
// держим клетки в плоской зоне (x∈[3,16], y≥5).
// =============================================================
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class PropWalkTests
{
    // Плоская карта 20×10: ящик (6,6) = 'c'; актёр (8,8) — зона elev 0.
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

    static World.PropPose Pose(double fx, double fy, double roof = 0.85, double half = 0.4, int oid = 1)
        => new() { Oid = oid, Fx = fx, Fy = fy, Roof = roof, Half = half };

    // ---- World: непрерывные крыши ----

    [Fact]
    public void PropRoofAt_Point_Sample()
    {
        var w = W(); // ящик (6,6) тайл + поза в (6.1, 6.5) — осел на полклетки вбок
        w.SetPropPoses(new[] { Pose(6.1, 6.5) });
        Assert.Equal(0.85, w.PropRoofAt(6.1, 6.5));        // центр тела
        Assert.Equal(0.85, w.PropRoofAt(5.8, 6.3));        // край AABB
        Assert.Null(w.PropRoofAt(6.55, 6.5));              // за AABB (0.4 полуширина)
        Assert.Null(w.PropRoofAt(12.5, 6.5));              // далеко
    }

    [Fact]
    public void PropRoofZ_Coverage_Quarter_Cell()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(6.1, 6.5) });
        // Якорная клетка (6,6): накрыта почти целиком (AABB x∈[5.7,6.5]).
        Assert.Equal(0.85, w.PropRoofZ(w.Get(6, 6)));
        // Сосед (5,6): dx = 6−5.7 = 0.3, dy = 0.8 → 0.24 < 0.25 — не накрыта.
        Assert.Null(w.PropRoofZ(w.Get(5, 6)));
        // Тело на границе клеток (AABB x∈[5.65,6.45]): накрыты ОБЕ —
        // (5,6): 0.28 площади, (6,6): 0.36 (≥0.25 — порог узла на крыше).
        w.SetPropPoses(new[] { Pose(6.05, 6.5) });
        Assert.Equal(0.85, w.PropRoofZ(w.Get(6, 6)));
        Assert.Equal(0.85, w.PropRoofZ(w.Get(5, 6)));
    }

    [Fact]
    public void SetPropPoses_Replaces_Snapshot_And_Bumps_Nav()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(6.1, 6.5) });
        int v1 = w.NavVersion;
        w.SetPropPoses(new[] { Pose(11.1, 6.5) });
        Assert.True(w.NavVersion > v1, "смена поз инвалидирует кеш зон");
        Assert.Null(w.PropRoofAt(6.1, 6.5)); // старая поза исчезла (замена целиком)
        Assert.Equal(0.85, w.PropRoofAt(11.1, 6.5));
        w.SetPropPoses(System.Array.Empty<World.PropPose>());
        Assert.Null(w.PropRoofAt(11.1, 6.5)); // удалённые пропы исчезают
    }

    [Fact]
    public void GroundZ_Point_Landing_On_Roof()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(6.1, 6.5) });
        Assert.Equal(0.85, w.GroundZ(6.1, 6.5)); // точка на крыше ящика
        // Точка на полу (не на пропе): рельеф/объект клетки (FootLift).
        double floorZ = World.FootLift(w.Get(8, 8));
        Assert.Equal(floorZ, w.GroundZ(8.5, 8.5));
    }

    [Fact]
    public void Actor_MoveToMicro_Lands_On_Roof()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(6.05, 6.5) });
        var a = new Actor(new ActorOpts { Name = "Герой", X = 8, Y = 8, MaxHp = 10, Team = "player" });
        w.AddActor(a);
        a.MoveToMicro(MicroGrid.MicroFromBoard(6.05), MicroGrid.MicroFromBoard(6.5), w, null); // шаг в точку на крыше
        Assert.Equal(0.85, a.Z, 9); // Z из точки посадки: стоим НА ЯЩИКЕ
        Assert.Equal(6, a.X); Assert.Equal(6, a.Y); // клетка якоря
        a.MoveToMicro(MicroGrid.MicroFromBoard(8.5), MicroGrid.MicroFromBoard(8.5), w, null); // сход на пол
        Assert.Equal(World.FootLift(w.Get(8, 8)), a.Z, 9);
    }

    // ---- PlatformZone: ходьба по всему ящику плоская ----

    [Fact]
    public void Zone_Roof_Cells_Flat_Walking()
    {
        var w = W();
        var a = new Actor(new ActorOpts { Name = "Герой", X = 6, Y = 6, MaxHp = 10, Team = "player" });
        w.AddActor(a);
        // Поза накрывает якорную (6,6) и соседа (5,6) (тело на границе клеток).
        w.SetPropPoses(new[] { Pose(6.05, 6.5) });
        var costs = PlatformZone.Costs(w, a, 2);
        // Соседняя накрытая клетка (5,6) — WALK (ΔZ=0, плоский верх ящика).
        var c56 = costs.Find(c => c.X == 5 && c.Y == 6);
        Assert.NotNull(c56);
        Assert.Equal("walk", c56!.Mode);
        // Пол рядом (6,7) — спуск с уступа 0.85 м = climb 1 АП (контракт m153:
        // спуск не дешевле подъёма; walk только |Δz| ≤ StepMaxM 0.55).
        var c67 = costs.Find(c => c.X == 6 && c.Y == 7);
        if (c67 != null) Assert.Equal("climb", c67!.Mode);
    }

    [Fact]
    public void Zone_Ground_To_Roof_Is_Jump_Or_Climb()
    {
        var w = W();
        var a = new Actor(new ActorOpts { Name = "Герой", X = 8, Y = 8, MaxHp = 10, Team = "player" });
        w.AddActor(a);
        w.SetPropPoses(new[] { Pose(6.05, 6.5) });
        var costs = PlatformZone.Costs(w, a, 3);
        // С земли (8,8) на крышу ящика (6,6): НЕ walk (0.85 > StepMaxM 0.55).
        var c66 = costs.Find(c => c.X == 6 && c.Y == 6);
        if (c66 != null) Assert.NotEqual("walk", c66.Mode); // прыжок/лазание
        var c56 = costs.Find(c => c.X == 5 && c.Y == 6);
        if (c56 != null) Assert.NotEqual("walk", c56.Mode);
    }

    [Fact]
    public void Zone_Works_Without_Poses_Backward_Compatible()
    {
        var w = W();
        var a = new Actor(new ActorOpts { Name = "Герой", X = 8, Y = 8, MaxHp = 10, Team = "player" });
        w.AddActor(a);
        var costs = PlatformZone.Costs(w, a, 3); // поз нет — прежняя семантика
        Assert.NotNull(costs);
        // Крыша ящика с земли — climb/jump, не walk (как до этапа A).
        var c66 = costs.Find(c => c.X == 6 && c.Y == 6);
        if (c66 != null) Assert.NotEqual("walk", c66.Mode);
    }
}
