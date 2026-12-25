using System.Linq;
using DivOS.Core;
using static DivOS.Core.Config;
using Xunit;

namespace DivOS.Core.Tests;

// Статический кеш JumpReach общий для всех миров: параллельный BumpNavVersion
// в другом тесте сбрасывал его посреди проверки Assert.Same (flaky CI).
[Collection("GlobalStateSerial")]
public class JumpReachTests
{
    [Fact]
    public void Impulse_Flat_Two_Meters_Allowed()
    {
        Assert.True(JumpReach.ImpulseAllows(5.5, 5.5, 0, 7, 5, 0));
        Assert.True(JumpReach.ImpulseCost(2, 0, 0) <= JumpReach.MaxImpulseM);
    }

    [Fact]
    public void Impulse_High_Stone_Wall_From_Ground_Denied()
    {
        double wallZ = World.FootLift(new World(STARTER_MAP).Get(0, 1));
        Assert.False(JumpReach.ImpulseAllows(1.5, 1.5, 0, 0, 1, wallZ));
    }

    [Fact]
    public void Impulse_Down_Extends_Horizontal_Reach()
    {
        double crateZ = World.FootLift(new World(STARTER_MAP).Get(4, 2));
        Assert.True(JumpReach.ImpulseAllows(4.5, 2.5, crateZ, 2, 2, 0));
    }

    [Fact]
    public void SegmentClear_Blocks_Crate_Between()
    {
        var game = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask);
        game.StartGame("warrior", new GameOptions());
        game.Hero.X = 2;
        game.Hero.Y = 2;
        game.Hero.Z = 0;
        var w = game.World;
        var hero = game.Hero;
        Assert.False(JumpReach.SegmentClear(w, hero, 5, 2), "ящики в (3,2) и (4,2) на линии");
        Assert.True(JumpReach.SegmentClear(w, hero, 2, 1));
    }

    [Fact]
    public void BuildArcPath_Has_Clear_Peak_Above_Endpoints()
    {
        var arc = JumpReach.BuildArcPath(3.5, 2.5, 0, 5, 2, 0);
        double peak = arc.Max(p => p.Z);
        Assert.True(peak > 0.6);
        Assert.True(arc.Count >= 12);
    }

    [Fact]
    public void JumpTargets_Cached_Until_Nearby_Move()
    {
        var game = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask,
            combatFactory: (w, ui) => new JumpCommandTests.FastCombat(w, ui));
        game.StartGame("warrior", new GameOptions());
        game.Hero.X = 5;
        game.Hero.Y = 5;
        var w = game.World;
        var first = w.JumpTargets(game.Hero);
        var second = w.JumpTargets(game.Hero);
        Assert.Same(first, second);
        w.BumpNavVersion(5, 5);
        var third = w.JumpTargets(game.Hero);
        Assert.NotSame(first, third);
    }
}