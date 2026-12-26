// ============================================================
// Посадка актёра: точка клика при прыжке/лазании (как на земле),
// центр клетки как fallback, единый Z поверхностей (FootLift ==
// визуальная крыша), спавн в центре клетки.
// ============================================================
using DivOS.Core;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests;

public class PlatformLandingTests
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
    public void Spawn_AnchorsToMicroNode_FreePlaceOnObjects()
    {
        // Пол: спавн на микро-узле (инвариант knockback/slam).
        var hero = ActorFactory.CreateHero("mage", 5, 2);
        Assert.Equal(16.0, hero.Mx, 6);      // узел 3*5+1
        Assert.Equal(7.0, hero.My, 6);       // узел 3*2+1
        // Объект: бог-спавн ставит в центр верха (не угол).
        var w = new World(STARTER_MAP);
        var crate = w.Get(4, 2);
        Assert.True(crate?.Tile?.Solid == true);
        var spawned = ActorFactory.CreateCreature("goblin", 4, 2);
        spawned.World = w; w.AddActor(spawned);
        spawned.SetPos(4.0, 2.0, w, null);   // как GodSpawnEnemy на объекте: центр тайла (единая сетка)
        Assert.Equal(4.0, spawned.PosFx, 6);
        Assert.Equal(World.FootLift(crate), spawned.Z, 6);
    }

    [Fact]
    public void Jump_LandsAtClickPoint()
    {
        var w = new World(STARTER_MAP);
        var combat = new Combat(w, new NoopUi());
        var hero = Hero(w, 5, 2); // пол, рядом ящики
        // Прыжок в соседнюю клетку пола (6,2) в точку (6.3, 2.2)
        combat.SelectJump();
        Assert.True(combat.JumpMode);
        combat.HandleClick(6, 2, 6.3, 2.2);
        Assert.Equal(6, hero.X);
        Assert.Equal(2, hero.Y);
        // Точка клика сохранена (не угол 6,2 и не обязана быть центром 6.5,2.5)
        Assert.True(hero.BoardFx > 6 && hero.BoardFx < 7, $"BoardFx={hero.BoardFx}");
        Assert.True(hero.BoardFy > 2 && hero.BoardFy < 3, $"BoardFy={hero.BoardFy}");
        Assert.False(Near(hero.BoardFx, 6) && Near(hero.BoardFy, 2), "посадка не в угол клетки");
    }

    [Fact]
    public void Jump_WithoutClickPoint_LandsAtCenter()
    {
        var w = new World(STARTER_MAP);
        var combat = new Combat(w, new NoopUi());
        var hero = Hero(w, 5, 2);
        combat.SelectJump();
        combat.HandleClick(6, 2); // fx/fy = NaN → дефолт
        Assert.Equal(6.0, hero.PosFx); // центр тайла (единая сетка; было 6.5 — угол меша)
        Assert.Equal(2.0, hero.PosFy);
    }

    [Fact]
    public void Climb_LandsAtClickPoint_OnUnifiedZ()
    {
        var w = new World(STARTER_MAP);
        var combat = new Combat(w, new NoopUi());
        var hero = Hero(w, 5, 2); // пол рядом с ящиком (4,2)
        double surfaceZ = World.FootLift(w.Get(4, 2));
        Assert.True(surfaceZ > 0.7, "ящик — поверхность для лазания");
        combat.HandleClick(4, 2, 4.3, 2.3); // лазание в точку клика (тайл 4 = [3.5, 4.5))
        Assert.Equal(4, hero.X);
        Assert.Equal(2, hero.Y);
        // Единый Z: ноги на визуальной крыше (не TopM + FLOOR, как раньше)
        Assert.Equal(surfaceZ, hero.Z, 6);
        Assert.Equal(PlatformSurface.SurfaceM(w.Get(4, 2).Tile), hero.Z, 6);
        // Точка клика сохранена: внутри клетки, не угол
        Assert.True(hero.BoardFx > 3.5 && hero.BoardFx < 4.5, $"BoardFx={hero.BoardFx}");
        Assert.True(Near(hero.BoardFx, 4.3) && Near(hero.BoardFy, 2.3), "посадка в точку клика, не в центр/угол");
    }

    [Fact]
    public void JumpAndClimb_SameSurfaceZ()
    {
        // Прыжок и лазание на один и тот же ящик дают одинаковый Z (раньше
        // прыжок 0.8, лазание 0.85 — актёр «прыгал» и «висел» по-разному).
        var w = new World(STARTER_MAP);
        var combat = new Combat(w, new NoopUi());
        var a = Hero(w, 5, 2);
        var b = Hero(w, 3, 4); // пол рядом с ящиком (3,3)
        double surfaceZ = World.FootLift(w.Get(4, 2));
        combat.SelectJump();
        combat.HandleClick(4, 2, 4.0, 2.0); // центр тайла (единая сетка)
        Assert.Equal(surfaceZ, a.Z, 6);
        combat2Climb(w, b, 3, 3);
        Assert.Equal(World.FootLift(w.Get(3, 3)), b.Z, 6);
        Assert.True(Math.Abs(World.FootLift(w.Get(3, 3)) - World.FootLift(w.Get(4, 2))) < 1e-9,
            "одинаковые ящики — одна высота поверхности");
    }

    private static void combat2Climb(World w, Actor hero, int x, int y)
    {
        var combat = new Combat(w, new NoopUi());
        combat.ClickMoveOrAttack(hero, x, y); // hop == 1 → climb
    }

    private static bool Near(double a, double b) { return Math.Abs(a - b) < 1e-6; }
}
