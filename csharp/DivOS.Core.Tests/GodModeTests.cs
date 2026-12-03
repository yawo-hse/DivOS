// =============================================================
// Тесты кнопок из шапки: ToggleGodMode (бог-режим).
// =============================================================
using DivOS.Core;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests;

public class GodModeTests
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

    // ToggleGodMode включает GodMode и лечит до полного HP.
    [Fact]
    public void ToggleGodMode_On_Heals_To_Full()
    {
        var game = NewGame();
        game.StartGame("warrior");
        game.Hero.Hp = game.Hero.MaxHp / 3;
        game.ToggleGodMode();
        Assert.True(game.Hero.GodMode);
        Assert.Equal(game.Hero.MaxHp, game.Hero.Hp);
    }

    // Повторный toggle выключает GodMode.
    [Fact]
    public void ToggleGodMode_Off_Disables()
    {
        var game = NewGame();
        game.StartGame("warrior");
        game.ToggleGodMode();
        Assert.True(game.Hero.GodMode);
        game.ToggleGodMode();
        Assert.False(game.Hero.GodMode);
    }

    // В GodMode урон не проходит (Actor.TakeDamage проверяет GodMode).
    [Fact]
    public void GodMode_Prevents_Damage()
    {
        var game = NewGame();
        game.StartGame("warrior");
        game.ToggleGodMode();
        int hp0 = game.Hero.Hp;
        game.Hero.TakeDamage(50, new DamageMeta { El = "physical", Source = "test" });
        Assert.Equal(hp0, game.Hero.Hp);
        Assert.Equal(game.Hero.MaxHp, game.Hero.Hp);
    }
}
