// ============================================================
// Рельеф земли (ElevM): слой высот, FootLift = рельеф + верх
// объекта, зоны/клики через PlatformZone (шаг=walk 1 АП, уступ=
// climb 1 АП, выше — прыжок), мирная карта «Холмы» без врагов.
// ============================================================
using DivOS.Core;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests;

public class TerrainTests
{
    private static Actor Hero(World w, int x, int y)
    {
        var hero = ActorFactory.CreateHero("mage", x, y);
        hero.Ap = 3;
        hero.World = w;
        w.AddActor(hero);
        return hero;
    }

    // 4×4: внутренность 2×2 — пол; рельеф '1'=0.3, '5'=1.5 (обрыв), '9'=2.7.
    static readonly string[] Rows = { "1111", "1..1", "1..1", "1111" };
    static readonly string[] ElevHill = { "....", ".1..", "....", "...." };
    static readonly string[] ElevCliff = { "....", ".5..", "....", "...." };
    static readonly string[] ElevWall = { "....", ".9..", "....", "...." };

    [Fact]
    public void Elev_LoadsFromLayer_FootLiftIncludesRelief()
    {
        var w = new World(Rows, ElevHill);
        Assert.True(w.HasTerrain);
        var hill = w.Get(1, 1);
        Assert.Equal(0.3, hill.ElevM, 6);
        Assert.Equal(1, hill.Elevation);      // синхронизирован с легаси-слоем
        Assert.Equal(0.3, World.FootLift(hill), 6);   // пол с рельефом
        var flat = w.Get(2, 2);
        Assert.Equal(0.0, flat.ElevM, 6);
        Assert.Equal(0.0, World.FootLift(flat), 6);
        // Плоская карта — без рельефа.
        Assert.False(new World(Rows).HasTerrain);
        Assert.False(new World(STARTER_MAP).HasTerrain);
    }

    [Fact]
    public void FootLift_ObjectOnTerrain_SumsReliefAndObject()
    {
        var crateRows = new[] { "1111", "1.41", "1..1", "1111" };  // '4' ящик на холме 0.3
        var crateElev = new[] { "....", "..1.", "....", "...." };
        var w = new World(crateRows, crateElev);
        var c = w.Get(2, 1);
        Assert.Equal(0.3, c.ElevM, 6);
        Assert.Equal(0.3 + PlatformSurface.SurfaceM(c.Tile), World.FootLift(c), 6);
    }

    [Fact]
    public void Zone_StepUpIsWalk_1Ap_Cumulative()
    {
        var w = new World(Rows, ElevHill);
        var hero = Hero(w, 2, 1);            // ровный пол рядом с холмом 0.3
        var costs = PlatformZone.Costs(w, hero, 3);
        var up = costs.Find(c => c.X == 1 && c.Y == 1);
        Assert.NotNull(up);
        Assert.Equal("walk", up.Mode);
        Assert.Equal(1, up.Ap);            // шаг на ступень 0.3 м — 1 АП
        // Спуск с той же ступени — тоже walk (вниз любой перепад).
        Assert.Equal("walk", costs.Find(c => c.X == 2 && c.Y == 2)?.Mode);
    }

    [Fact]
    public void Zone_CliffIsClimb_1Ap_WallNeedsJump()
    {
        var wc = new World(Rows, ElevCliff);
        var hero = Hero(wc, 2, 1);
        var costs = PlatformZone.Costs(wc, hero, 3);
        var edge = costs.Find(c => c.X == 1 && c.Y == 1);
        Assert.NotNull(edge);
        Assert.Equal("climb", edge.Mode);    // 1.5 м — уступ: лазание, 1 АП
        Assert.Equal(1, edge.Ap);

        var ww = new World(Rows, ElevWall);
        var hero2 = Hero(ww, 2, 1);
        var costs2 = PlatformZone.Costs(ww, hero2, 3);
        Assert.Null(costs2.Find(c => c.X == 1 && c.Y == 1)); // 2.7 м — только прыжок
    }

    [Fact]
    public void Zone_DownStepIsWalk_BigDropIsClimb()
    {
        // Шаг вниз 0.3 — walk (как и вверх).
        var w = new World(Rows, ElevHill);
        var hero = Hero(w, 1, 1);            // на холме 0.3
        var costs = PlatformZone.Costs(w, hero, 3);
        Assert.Equal("walk", costs.Find(c => c.X == 2 && c.Y == 1)?.Mode);
        // Уступ вниз 1.5 — climb 1 АП (контракт m153: спуск по уступу не
        // дешевле подъёма; иначе спуск с обрыва делал зону «всей картой»).
        var wc = new World(Rows, ElevCliff);
        var hero2 = Hero(wc, 1, 1);
        var costs2 = PlatformZone.Costs(wc, hero2, 3);
        Assert.Equal("climb", costs2.Find(c => c.X == 2 && c.Y == 1)?.Mode);
        // Обрыв 2.7 вниз — не шаг и не лазание (только прыжок).
        var ww = new World(Rows, ElevWall);
        var hero3 = Hero(ww, 1, 1);
        var costs3 = PlatformZone.Costs(ww, hero3, 3);
        var down = costs3.Find(c => c.X == 2 && c.Y == 1);
        Assert.True(down == null || down.Mode == "jump", $"mode={down?.Mode}");
    }

    [Fact]
    public void Click_WalkToHill_LandsAtPoint_OnSurfaceZ()
    {
        var w = new World(Rows, ElevHill);
        var combat = new Combat(w, new NoopUi());
        var hero = Hero(w, 2, 1);
        combat.HandleClick(1, 1, 1.2, 1.4);
        Assert.Equal(1, hero.X);
        Assert.Equal(1, hero.Y);
        Assert.Equal(0.3, hero.Z, 6);        // стоит НА рельефе
        Assert.True(hero.BoardFx > 1 && hero.BoardFx < 2, $"BoardFx={hero.BoardFx}");
        Assert.Equal(2, hero.Ap);            // шаг — 1 АП
    }

    [Fact]
    public void Click_CliffDownOrUp_RoutesClimb_1Ap()
    {
        var w = new World(Rows, ElevCliff);
        var combat = new Combat(w, new NoopUi());
        var hero = Hero(w, 1, 1);            // на вершине 1.5
        combat.HandleClick(2, 1, 2.2, 1.2);  // спрыгнуть-спуститься по обрыву
        Assert.Equal(2, hero.X);
        Assert.Equal(1, hero.Y);
        Assert.Equal(0.0, hero.Z, 6);
        Assert.Equal(2, hero.Ap);            // спуск по уступу — тоже 1 АП
    }

    [Fact]
    public void Click_UnreachableTile_ToastAndStay()
    {
        var w = new World(Rows, ElevWall);
        var combat = new Combat(w, new NoopUi());
        var hero = Hero(w, 2, 1);
        combat.HandleClick(1, 1, 1.2, 1.2);  // стена 2.7 без режима прыжка
        Assert.Equal(2, hero.X);
        Assert.Equal(3, hero.Ap);
    }

    [Fact]
    public void PeacefulMap_NoEnemies_RoundsRun_NoInstantVictory()
    {
        var ui = new NoopUi();
        var game = new GameLoop(ui, new NoopAudio(), _ => Task.CompletedTask);
        game.StartGame("mage", null, "hills");
        Assert.True(game.Peaceful);
        Assert.True(game.World.HasTerrain);
        Assert.Equal(0, game.World.AllActors().Count(a => a.Team == "enemy"));
        Assert.False(game.Combat.Over);
        Assert.False(game.Finished);
        Assert.Equal(10, game.Hero.X);
        Assert.Equal(8, game.Hero.Y);
        // Победа не наступает даже после тика боя.
        game.Combat.Turn = 1;
        Assert.False(game.Finished);
    }

    [Fact]
    public void PeacefulExplore_MoveKeepsAp_EndsNoRound()
    {
        var ui = new NoopUi();
        var game = new GameLoop(ui, new NoopAudio(), _ => Task.CompletedTask);
        game.StartGame("mage", null, "hills");
        var hero = game.Hero;
        var ap0 = hero.Ap;
        var x0 = hero.X;
        var y0 = hero.Y;
        game.Combat.HandleClick(x0 + 1, y0, hero.BoardFx + 1, hero.BoardFy, false, 0.05);
        Assert.NotEqual((x0, y0), (hero.X, hero.Y));
        Assert.Equal(ap0, hero.Ap);
        Assert.Equal(0, game.Combat.Turn);
    }

    [Fact]
    public void GravityZone_SetsFieldScale()
    {
        var (w, hero, c, _) = SpellShapeTests.Scene();
        c.CastSpell(hero, SPELLS["gravityZone"], 7, 7, 7.0, 7.0);
        var f = w.Get(7, 7).Field;
        Assert.NotNull(f);
        Assert.Equal("gravity", f.El);
        Assert.Equal(0.35, f.GravityScale, 3);
        Assert.Equal(0.35, w.GravityScaleAt(7.2, 7.2), 3);
    }
}
