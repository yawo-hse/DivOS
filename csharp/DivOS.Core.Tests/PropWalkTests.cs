// =============================================================
// DivOS — этап A «ходьба по пропам без клеток» (решение юзера 2026-11-29:
// «по всему ящику невозможно ходить, если он не целиком в своей клетке»).
// JS-физика присылает позы осевших пропов (SetPropPoses), ядро считает
// НЕПРЕРЫВНЫЕ крыши: PropRoofAt (точка), PropRoofZ (клетка ≥25% накрытия),
// GroundZ (посадка в точку). PlatformZone.SurfaceZ: накрытая клетка = узел
// на крыше — ходьба по всему ящику плоская (ΔZ=0), сход на пол — шаг вниз,
// возврат — прыжок (честная физика крыш, как на стенах).
// =============================================================
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class PropWalkTests
{
    // Карта: стены по периметру, ящик (3,2) = 'c' (якорная клетка solid crate).
    static readonly string[] Map = new[]
    {
        "########",
        "#......#",
        "#.c....#",
        "#......#",
        "########",
    };

    static World W() => new(Map);

    static World.PropPose Pose(double fx, double fy, double roof = 0.85, double half = 0.4, int oid = 1)
        => new() { Oid = oid, Fx = fx, Fy = fy, Roof = roof, Half = half };

    // ---- World: непрерывные крыши ----

    [Fact]
    public void PropRoofAt_Point_Sample()
    {
        var w = W(); // ящик (3,2) тайл + поза в (3.6, 2.5) — осел на полклетки вбок
        w.SetPropPoses(new[] { Pose(3.6, 2.5) });
        Assert.Equal(0.85, w.PropRoofAt(3.6, 2.5));        // центр тела
        Assert.Equal(0.85, w.PropRoofAt(3.3, 2.3));        // край AABB
        Assert.Null(w.PropRoofAt(4.05, 2.5));              // за AABB (0.4 полуширина)
        Assert.Null(w.PropRoofAt(1.5, 2.5));               // далеко
    }

    [Fact]
    public void PropRoofZ_Coverage_Quarter_Cell()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(3.6, 2.5) });
        // Якорная клетка (3,2): накрыта почти целиком (AABB x∈[3.2,4.0]).
        Assert.Equal(0.85, w.PropRoofZ(w.Get(3, 2)));
        // (4,2): AABB касается границы x=4 ровно — накрытия нет.
        Assert.Null(w.PropRoofZ(w.Get(4, 2)));
        // Сосед (2,2) — не накрыт.
        Assert.Null(w.PropRoofZ(w.Get(2, 2)));
        // Тело на границе клеток (AABB x∈[2.65,3.45]): накрыты ОБЕ —
        // (2,2): 0.28 площади, (3,2): 0.36 (≥0.25 — порог узла на крыше).
        w.SetPropPoses(new[] { Pose(3.05, 2.5) });
        Assert.Equal(0.85, w.PropRoofZ(w.Get(3, 2)));
        Assert.Equal(0.85, w.PropRoofZ(w.Get(2, 2)));
    }

    [Fact]
    public void SetPropPoses_Replaces_Snapshot_And_Bumps_Nav()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(3.6, 2.5) });
        int v1 = w.NavVersion;
        w.SetPropPoses(new[] { Pose(6.6, 2.5) });
        Assert.True(w.NavVersion > v1, "смена поз инвалидирует кеш зон");
        Assert.Null(w.PropRoofAt(3.6, 2.5)); // старая поза исчезла (замена целиком)
        Assert.Equal(0.85, w.PropRoofAt(6.6, 2.5));
        w.SetPropPoses(System.Array.Empty<World.PropPose>());
        Assert.Null(w.PropRoofAt(6.6, 2.5)); // удалённые пропы исчезают
    }

    [Fact]
    public void GroundZ_Point_Landing_On_Roof()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(3.6, 2.5) });
        Assert.Equal(0.85, w.GroundZ(3.6, 2.5)); // точка на крыше ящика
        // Точка на полу (не на пропе): рельеф/объект клетки (FootLift).
        double floorZ = World.FootLift(w.Get(5, 3));
        Assert.Equal(floorZ, w.GroundZ(5.5, 3.5));
    }

    [Fact]
    public void Actor_MoveToMicro_Lands_On_Roof()
    {
        var w = W();
        w.SetPropPoses(new[] { Pose(3.6, 2.5) });
        var a = new Actor(new ActorOpts { Name = "Герой", X = 5, Y = 5, MaxHp = 10, Team = "player" });
        w.AddActor(a);
        a.MoveToMicro(MicroGrid.MicroFromBoard(3.6), MicroGrid.MicroFromBoard(2.5), w, null); // шаг в точку на крыше
        Assert.Equal(0.85, a.Z, 9); // Z из точки посадки: стоим НА ЯЩИКЕ
        Assert.Equal(3, a.X); Assert.Equal(2, a.Y); // клетка якоря
        a.MoveToMicro(MicroGrid.MicroFromBoard(5.5), MicroGrid.MicroFromBoard(5.5), w, null); // сход на пол
        Assert.Equal(World.FootLift(w.Get(5, 5)), a.Z, 9);
    }

    // ---- PlatformZone: ходьба по всему ящику плоская ----

    [Fact]
    public void Zone_Roof_Cells_Flat_Walking()
    {
        var w = W();
        var a = new Actor(new ActorOpts { Name = "Герой", X = 3, Y = 2, MaxHp = 10, Team = "player" });
        w.AddActor(a);
        a.Z = 0.85; // герой стоит на ящике в якорной клетке
        // Поза накрывает якорную (3,2) и соседа (2,2) (тело на границе клеток).
        w.SetPropPoses(new[] { Pose(3.05, 2.5) }); // AABB x∈[2.65,3.45]: (2,2) 0.28, (3,2) 0.36
        var costs = PlatformZone.Costs(w, a, 2);
        // Соседняя накрытая клетка (2,2) — WALK (ΔZ=0, плоский верх ящика).
        var c22 = costs.Find(c => c.X == 2 && c.Y == 2);
        Assert.NotNull(c22);
        Assert.Equal("walk", c22!.Mode);
        // Пол рядом (3,3) — спуск с уступа 0.85 м = climb 1 АП (контракт m153:
        // спуск не дешевле подъёма; walk только |Δz| ≤ StepMaxM 0.55).
        var c33 = costs.Find(c => c.X == 3 && c.Y == 3);
        Assert.NotNull(c33);
        Assert.Equal("climb", c33!.Mode);
    }

    [Fact]
    public void Zone_Ground_To_Roof_Is_Jump_Or_Climb()
    {
        var w = W();
        var a = new Actor(new ActorOpts { Name = "Герой", X = 5, Y = 5, MaxHp = 10, Team = "player" });
        w.AddActor(a);
        w.SetPropPoses(new[] { Pose(3.05, 2.5) });
        var costs = PlatformZone.Costs(w, a, 3);
        // С земли (5,5) на крышу ящика (3,2): НЕ walk (0.85 > StepMaxM 0.55).
        var c32 = costs.Find(c => c.X == 3 && c.Y == 2);
        if (c32 != null) Assert.NotEqual("walk", c32.Mode); // прыжок/лазание
        // Накрытая соседняя (2,2) — тоже не walk с земли.
        var c22 = costs.Find(c => c.X == 2 && c.Y == 2);
        if (c22 != null) Assert.NotEqual("walk", c22.Mode);
    }

    [Fact]
    public void Zone_Works_Without_Poses_Backward_Compatible()
    {
        var w = W();
        var a = new Actor(new ActorOpts { Name = "Герой", X = 5, Y = 5, MaxHp = 10, Team = "player" });
        w.AddActor(a);
        var costs = PlatformZone.Costs(w, a, 2); // поз нет — прежняя семантика
        Assert.NotNull(costs);
        // Крыша ящика с земли — climb/jump, не walk (как до этапа A).
        var c32 = costs.Find(c => c.X == 3 && c.Y == 2);
        if (c32 != null) Assert.NotEqual("walk", c32.Mode);
    }
}
