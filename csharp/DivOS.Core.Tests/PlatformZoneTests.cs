// ============================================================
// PlatformZone — цены достижения поверхностей (вариант A) и
// origin-логика актёра на объекте.
// ============================================================
using DivOS.Core;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests;

public class PlatformZoneTests
{
    private static Actor Hero(World w, int x, int y)
    {
        var hero = ActorFactory.CreateHero("mage", x, y);
        hero.Ap = 3;
        hero.World = w;
        w.AddActor(hero);
        return hero;
    }

    [Fact]
    public void FloorOrigin_CrateReachable_CostOneAp()
    {
        // mode у клетки может быть «съеден» walk-доминированием при равной цене —
        // это ок (видимость квадов гоняется по jumpKeys/climbKeys); важна ЦЕНА.
        var w = new World(STARTER_MAP);
        // (5,2) — пол (STARTER_MAP: "1..44..22..." → (3,2),(4,2) ящики '4'), рядом ящик (4,2).
        var hero = Hero(w, 5, 2);
        var costs = PlatformZone.Costs(w, hero, 3);
        Assert.All(costs, c => Assert.True(c.Ap >= 1, "любое достижение стоит ≥1 АП"));
        var crate = costs.FirstOrDefault(c => c.X == 4 && c.Y == 2);
        Assert.NotNull(crate);
        Assert.True(crate.Ap <= 1.001, $"ящик за 1 действие (climb/jump), фактическая цена {crate.Ap}");
    }

    [Fact]
    public void FloorOrigin_OriginNotInResult_And_NoZeroAp()
    {
        var w = new World(STARTER_MAP);
        var hero = Hero(w, 5, 5);
        var costs = PlatformZone.Costs(w, hero, 3);
        Assert.DoesNotContain(costs, c => c.X == 5 && c.Y == 5);
        Assert.All(costs, c => Assert.True(c.Ap >= 1));
    }

    [Fact]
    public void CrateTop_Walk_NeverGoesUpMoreThanStep()
    {
        // Актёр стоит НА ящике (4,2): walk ВВЕРХ — только ≤StepMaxM; ВНИЗ —
        // разрешён (движок: сходить на пол = обычное перемещение, DoMove);
        // ходьба всегда стоит хотя бы 1 АП.
        var w = new World(STARTER_MAP);
        var crate = w.Get(4, 2);
        Assert.True(crate?.Tile?.Solid == true);
        double topZ = World.FootLift(crate);
        Assert.True(topZ > PlatformZone.StepMaxM, "ящик выше шага — иначе кейс не тестируется");
        var hero = Hero(w, 4, 2);
        hero.Z = topZ;          // стоит на верхней поверхности (центр клетки)
        var costs = PlatformZone.Costs(w, hero, 3);
        foreach (var c in costs.Where(c => c.Mode == "walk"))
        {
            var cell = w.Get(c.X, c.Y);
            var surf = cell?.Tile?.Solid == true ? World.FootLift(cell) : 0;
            Assert.True(surf - topZ <= PlatformZone.StepMaxM + 1e-6,
                $"walk на ({c.X},{c.Y}) surf={surf:F2} при z={topZ:F2} — подъём больше шага запрещён (это climb)");
            Assert.True(c.Ap >= 1, "ходьба всегда стоит хотя бы 1 АП");
        }
        // Спуск на пол соседней клетки достижим за ≤1 АП (walk-спуск или jump)
        Assert.Contains(costs.Where(c =>
        {
            var cell = w.Get(c.X, c.Y);
            return cell?.Tile?.Solid != true && Math.Abs(c.X - 4) + Math.Abs(c.Y - 2) == 1;
        }), c => c.Ap <= 1.001);
    }

    [Fact]
    public void ClimbCells_CostOneAp_AndAboveStep()
    {
        var w = new World(STARTER_MAP);
        // (3,4) — пол (ряд 4 весь '.'); ящик (3,3) рядом ('4' в ряде 3).
        var hero = Hero(w, 3, 4);
        var costs = PlatformZone.Costs(w, hero, 3);
        foreach (var c in costs.Where(c => c.Mode == "climb"))
        {
            Assert.True(c.Ap >= 1, "climb = путь + 1 АП");
            var cell = w.Get(c.X, c.Y);
            Assert.True(cell?.Tile?.Solid == true, "climb только на объект");
            Assert.True(World.FootLift(cell) >= World.CLIMB_MIN_TOP_M);
        }
        Assert.Contains(costs.Where(c => c.Mode == "climb"), c => c.X == 3 && c.Y == 3 && c.Ap == 1); // ящик лазанием за 1 АП
    }

    [Fact]
    public void MaxAp_Bounds_Result()
    {
        var w = new World(STARTER_MAP);
        var hero = Hero(w, 5, 5);
        var c1 = PlatformZone.Costs(w, hero, 1);
        Assert.All(c1, c => Assert.True(c.Ap >= 1 && c.Ap <= 1.001));
    }

    [Fact]
    public void OccupiedCell_IsNotReachable()
    {
        var w = new World(STARTER_MAP);
        var hero = Hero(w, 5, 2); // пол
        var blocker = ActorFactory.CreateCreature("goblin", 4, 2); // ящик под гоблином
        blocker.World = w; w.AddActor(blocker);
        var costs = PlatformZone.Costs(w, hero, 3);
        Assert.DoesNotContain(costs, c => c.X == 4 && c.Y == 2);
    }
}
