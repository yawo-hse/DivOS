// =============================================================
// Тесты расширенного бог-режима: откат хода, спавн/удаление врагов,
// управление врагом.
// =============================================================
using DivOS.Core;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests;

public class GodEnhTests
{
    static GameLoop NewGame()
    {
        return new GameLoop(
            new NoopUi(),
            new NoopAudio(),
            delay: _ => Task.CompletedTask,
            combatFactory: (w, ui) => new FastCombat(w, ui));
    }

    class FastCombat : Combat
    {
        public FastCombat(World w, IUi ui) : base(w, ui) { }
        public override Task Wait(int ms) => Task.CompletedTask;
    }

    // StartGame делает первый снимок — SnapshotCount == 1.
    [Fact]
    public void StartGame_Captures_Initial_Snapshot()
    {
        var game = NewGame();
        game.StartGame("warrior");
        Assert.Equal(1, game.SnapshotCount);
    }

    // Откат восстанавливает HP врага после урона.
    [Fact]
    public void Rewind_Restores_Enemy_Hp_After_Damage()
    {
        var game = NewGame();
        game.StartGame("warrior");
        var enemy = game.World.AllActors().First(a => !a.IsPlayer && !a.IsAlly);
        int hp0 = enemy.Hp;
        enemy.TakeDamage(10, new DamageMeta { El = "physical", Source = "test" });
        Assert.True(enemy.Hp < hp0);
        game.GodRewind(1);
        Assert.Equal(hp0, enemy.Hp);
    }

    // Откат восстанавливает позицию героя после хода.
    [Fact]
    public void Rewind_Restores_Hero_Position()
    {
        var game = NewGame();
        game.StartGame("warrior");
        int x0 = game.Hero.X, y0 = game.Hero.Y;
        game.Hero.GodMode = true; // не умереть от врагов при EndPlayerTurn
        game.Rest(); // тратит АП, возможно запускает раунд
        // После отдыха (и возможного раунда) позиция могла измениться
        game.GodRewind(1);
        Assert.Equal(x0, game.Hero.X);
        Assert.Equal(y0, game.Hero.Y);
    }

    // GodSpawnEnemy создаёт врага в свободной клетке.
    [Fact]
    public void SpawnEnemy_Adds_Actor()
    {
        var game = NewGame();
        game.StartGame("warrior");
        int before = game.World.AllActors().Count(a => !a.IsPlayer);
        game.GodSpawnEnemy("goblin", 8, 8);
        int after = game.World.AllActors().Count(a => !a.IsPlayer);
        Assert.Equal(before + 1, after);
    }

    // GodSpawnEnemy не создаёт врага в занятой клетке.
    [Fact]
    public void SpawnEnemy_Rejects_Occupied_Cell()
    {
        var game = NewGame();
        game.StartGame("warrior");
        // Герой стоит в (10,12)
        Assert.False(game.GodSpawnEnemy("goblin", 10, 12));
    }

    // GodRemoveEnemy убирает врага.
    [Fact]
    public void RemoveEnemy_Removes_Actor()
    {
        var game = NewGame();
        game.StartGame("warrior");
        var enemy = game.World.AllActors().First(a => !a.IsPlayer && !a.IsAlly);
        int id = enemy.Id;
        game.GodRemoveEnemy(id);
        Assert.False(game.World.Actors.Any(a => a.Id == id));
    }

    // GodRemoveEnemy не убирает героя.
    [Fact]
    public void RemoveEnemy_Rejects_Hero()
    {
        var game = NewGame();
        game.StartGame("warrior");
        Assert.False(game.GodRemoveEnemy(game.Hero.Id));
    }

    // GodControlEnemy берёт врага под управление.
    [Fact]
    public void ControlEnemy_Sets_Override()
    {
        var game = NewGame();
        game.StartGame("warrior");
        var enemy = game.World.AllActors().First(a => !a.IsPlayer && !a.IsAlly);
        game.GodControlEnemy(enemy.Id);
        Assert.NotNull(game.ControlledActor);
        Assert.Same(enemy, game.ControlledActor);
        Assert.Same(enemy, game.Combat.PlayerActorOverride);
        Assert.Equal(3, enemy.Ap);
    }

    // EndControl отпускает управление.
    [Fact]
    public void EndControl_Clears_Override()
    {
        var game = NewGame();
        game.StartGame("warrior");
        var enemy = game.World.AllActors().First(a => !a.IsPlayer && !a.IsAlly);
        game.GodControlEnemy(enemy.Id);
        Assert.NotNull(game.ControlledActor);
        game.EndControl();
        Assert.Null(game.ControlledActor);
        Assert.Null(game.Combat.PlayerActorOverride);
    }

    // Откат снимает управление врагом.
    [Fact]
    public void Rewind_Clears_Control()
    {
        var game = NewGame();
        game.StartGame("warrior");
        var enemy = game.World.AllActors().First(a => !a.IsPlayer && !a.IsAlly);
        game.GodControlEnemy(enemy.Id);
        Assert.NotNull(game.ControlledActor);
        game.GodRewind(1);
        Assert.Null(game.ControlledActor);
        Assert.Null(game.Combat.PlayerActorOverride);
    }
}
