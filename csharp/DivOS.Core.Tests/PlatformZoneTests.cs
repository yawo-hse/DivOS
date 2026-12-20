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
    public void FloorOrigin_JumpCells_CostOneAp()
    {
        var w = new World(STARTER_MAP);
        var hero = Hero(w, 3, 2); // рядом с ящиком (4,2)
        var costs = PlatformZone.Costs(w, hero, 3);
        var jump = costs.Where(c => c.Mode == "jump").ToList();
        Assert.NotEmpty(jump);
        Assert.All(jump, c => Assert.Equal(1, c.Ap)); // jump = 1 АП от origin
        Assert.Contains(jump, c => w.IsJumpLandingSurface(c.X, c.Y));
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
    public void CrateTop_Walk_DoesNotReachFloor()
    {
        // Актёр стоит НА ящике (4,2): ходьба (walk) не должна вести на пол —
        // спуск только прыжком/спрыгиванием (jump).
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
            Assert.True(Math.Abs(surf - topZ) <= PlatformZone.StepMaxM + 1e-6,
                $"walk на ({c.X},{c.Y}) surf={surf:F2} при z={topZ:F2} — спуск должен быть jump");
        }
        // Спрыгивание на пол доступно (jump)
        Assert.Contains(costs.Where(c => c.Mode == "jump"), c =>
        {
            var cell = w.Get(c.X, c.Y);
            return cell?.Tile?.Solid != true;
        });
    }

    [Fact]
    public void ClimbCells_CostOneAp_AndAboveStep()
    {
        var w = new World(STARTER_MAP);
        var hero = Hero(w, 3, 2);
        var costs = PlatformZone.Costs(w, hero, 3);
        foreach (var c in costs.Where(c => c.Mode == "climb"))
        {
            Assert.Equal(1, c.Ap);
            var cell = w.Get(c.X, c.Y);
            Assert.True(cell?.Tile?.Solid == true, "climb только на объект");
            Assert.True(World.FootLift(cell) >= World.CLIMB_MIN_TOP_M);
        }
        Assert.Contains(costs, c => c.Mode == "climb"); // ящик рядом достижим лазанием
    }

    [Fact]
    public void MaxAp_Bounds_Result()
    {
        var w = new World(STARTER_MAP);
        var hero = Hero(w, 5, 5);
        var c1 = PlatformZone.Costs(w, hero, 1);
        Assert.All(c1, c => Assert.True(c.Ap <= 1.001));
    }

    [Fact]
    public void OccupiedCell_IsNotReachable()
    {
        var w = new World(STARTER_MAP);
        var hero = Hero(w, 3, 2);
        var blocker = ActorFactory.CreateCreature("goblin", 4, 3);
        blocker.World = w; w.AddActor(blocker);
        var costs = PlatformZone.Costs(w, hero, 3);
        Assert.DoesNotContain(costs, c => c.X == 4 && c.Y == 3);
    }
}
