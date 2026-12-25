// Режим «Прыжок» отдельно от ходьбы (§5А).
using DivOS.Core;
using static DivOS.Core.Config;
using Xunit;

namespace DivOS.Core.Tests;

public class JumpCommandTests
{
    static GameLoop NewGame()
    {
        return new GameLoop(
            new NoopUi(),
            new NoopAudio(),
            delay: _ => Task.CompletedTask,
            combatFactory: (w, ui) => new FastCombat(w, ui));
    }

    internal class FastCombat : Combat
    {
        public FastCombat(World w, IUi ui) : base(w, ui) { }
        public override Task Wait(int ms) => Task.CompletedTask;
    }

    [Fact]
    public void Jump_Not_Active_Click_On_Crate_Does_Not_Jump()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions());
        game.Hero.X = 2;
        game.Hero.Y = 2;
        int ap0 = game.Hero.Ap;
        game.HandleClick(4, 2); // без режима прыжка — обычный ход: «подойти и
        // забраться» на крышу ящика (лазаемый верх в walk-домене, реставрация)
        Assert.Equal(4, game.Hero.X);
        Assert.Equal(2, game.Hero.Y);
        Assert.Equal(ap0 - 1, game.Hero.Ap);
        Assert.True(game.Hero.Z > 0.5, "герой на крыше ящика");
        Assert.False(game.Combat.JumpMode);
    }

    [Fact]
    public void Jump_Mode_Click_On_Crate_Moves()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions());
        game.Hero.X = 3;
        game.Hero.Y = 2;
        game.ToggleJump();
        game.HandleClick(4, 2);
        Assert.Equal(4, game.Hero.X);
        Assert.Equal(2, game.Hero.Y);
        Assert.Equal(2, game.Hero.Ap);
        Assert.False(game.Combat.JumpMode);
    }

    [Fact]
    public void CanJumpTo_Allows_Step_Down_From_Elevated_Crate()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions());
        game.Hero.X = 4;
        game.Hero.Y = 2;
        game.Hero.Z = World.FootLift(game.World.Get(4, 2));
        Assert.True(game.World.CanJumpTo(game.Hero, 3, 2), "спрыгивание на соседний пол");
    }

    [Fact]
    public void CanJumpTo_Allows_Near_Low_Wall_Not_High_Stone()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions());
        game.Hero.SetPos(7.0, 3.0, game.World, null); // центр тайла 7 (единая сетка)
        Assert.Equal(TILES["LOW_WALL"], game.World.Get(8, 3)?.Tile);
        Assert.True(game.World.CanJumpTo(game.Hero, 8, 3), "стена 1.3м на соседней клетке");
        game.Hero.X = 18;
        game.Hero.Y = 5;
        Assert.False(game.World.CanJumpTo(game.Hero, 19, 5), "стена 1.8м с пола — на пределе/выше импульса");
        game.Hero.X = 1;
        game.Hero.Y = 1;
        Assert.False(game.World.CanJumpTo(game.Hero, 0, 1), "камень 2.8м с пола — импульса не хватает");
    }

    [Fact]
    public void Jump_Lands_On_Roof_From_Facade_Border_Click()
    {
        // Решение юзера 2026-11-29: клик в ФАСАД стены — точка попадания
        // ровно на границе клеток 7|8 (единая сетка: x = 7.5); floor() раньше отдавал клетку ПЕРЕД
        // стеной → landZ = пол → «прыжок на землю под стеной». Z посадки
        // считается от ФИНАЛЬНОЙ (зажатой в клетку) точки → крыша стены.
        var game = NewGame();
        game.StartGame("warrior", new GameOptions());
        game.Hero.SetPos(7.0, 3.0, game.World, null); // центр тайла 7 (единая сетка)
        Assert.Equal(TILES["LOW_WALL"], game.World.Get(8, 3)?.Tile);
        game.ToggleJump();
        game.HandleClick(8, 3, 7.5, 3.0);
        Assert.Equal(8, game.Hero.X);
        Assert.Equal(3, game.Hero.Y);
        Assert.True(game.Hero.Z > 1.2, $"посадка на крышу стены (1.3), Z={game.Hero.Z:0.00}");
    }

    [Fact]
    public void CanJumpTo_Blocks_Enemy_Occupied_Cell()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions());
        game.Hero.X = 5;
        game.Hero.Y = 5;
        var enemy = ActorFactory.CreateCreature("goblin", 6, 5);
        enemy.World = game.World;
        game.World.AddActor(enemy);
        Assert.False(game.World.CanJumpTo(game.Hero, 6, 5), "клетка с гоблином");
        Assert.True(game.World.CanJumpTo(game.Hero, 6, 6), "свободный пол рядом");
    }
}