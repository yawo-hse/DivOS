// =============================================================
// Тесты GameOptions: множители сложности, применение к врагам,
// перчатки, погода, конфиг мастера.
// =============================================================
using DivOS.Core;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests;

public class GameOptionsTests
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

    // Множители сложности: easy понижает HP врагов, hard повышает.
    [Fact]
    public void Difficulty_Multipliers_Are_Correct()
    {
        var easy = new GameOptions { Difficulty = "easy" };
        var hard = new GameOptions { Difficulty = "hard" };
        Assert.True(easy.EnemyHpMul < 1.0, "easy должен понижать HP");
        Assert.True(hard.EnemyHpMul > 1.0, "hard должен повышать HP");
        Assert.Equal(1.0, new GameOptions().EnemyHpMul);
    }

    // Hard-сложность даёт врагам больше HP, чем normal.
    [Fact]
    public void StartGame_Hard_Difficulty_Boosts_Enemy_Hp()
    {
        var gameNormal = NewGame();
        gameNormal.StartGame("warrior", new GameOptions { Difficulty = "normal" });
        var goblinNormal = gameNormal.World.AllActors().First(a => a.Template == "goblin");
        int hpNormal = goblinNormal.MaxHp;

        var gameHard = NewGame();
        gameHard.StartGame("warrior", new GameOptions { Difficulty = "hard" });
        var goblinHard = gameHard.World.AllActors().First(a => a.Template == "goblin");
        Assert.True(goblinHard.MaxHp > hpNormal, "hard должен дать гоблину больше HP");
    }

    // Липкие перчатки: если включены — у героя в инвентаре stickyGloves=1.
    [Fact]
    public void StickyGloves_Added_To_Hero_Items()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions { StickyGloves = true });
        Assert.True(game.Hero.Items.TryGetValue("stickyGloves", out int n) && n >= 1);
    }

    // Липкие перчатки выключены — в инвентаре нет.
    [Fact]
    public void StickyGloves_Off_Not_In_Items()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions { StickyGloves = false });
        Assert.False(game.Hero.Items.ContainsKey("stickyGloves"));
    }

    // Статическая погода: DynamicWeather=false фиксирует ясную погоду.
    [Fact]
    public void StaticWeather_Freezes_Clear()
    {
        var game = NewGame();
        game.StartGame("mage", new GameOptions { DynamicWeather = false });
        Assert.Equal("clear", game.World.Weather);
        Assert.Equal("clear", game.World.NextWeather);
    }

    // Динамическая погода по умолчанию: NextWeather не "clear" (должна меняться).
    [Fact]
    public void DynamicWeather_Default_NextWeather_Not_Clear()
    {
        var game = NewGame();
        game.StartGame("mage");
        // По умолчанию DynamicWeather=true, NextWeather задаётся в World.ctor.
        Assert.NotEqual("clear", game.World.NextWeather);
    }

    // Конфиг мастера собирается из полей LLM.
    [Fact]
    public void DmConfig_Reflects_Llm_Fields()
    {
        var opts = new GameOptions { LlmEnabled = true, LlmProvider = "openai", LlmBaseUrl = "http://x", LlmModel = "m1" };
        var cfg = opts.DmConfig();
        Assert.True((bool)cfg["enabled"]);
        Assert.Equal("openai", cfg["provider"]);
        Assert.Equal("http://x", cfg["baseUrl"]);
        Assert.Equal("m1", cfg["model"]);
    }

    // Опции по умолчанию: normal, sticky gloves on, dynamic weather on, LLM off.
    [Fact]
    public void Defaults_Are_Sensible()
    {
        var opts = new GameOptions();
        Assert.Equal("normal", opts.Difficulty);
        Assert.True(opts.StickyGloves);
        Assert.True(opts.DynamicWeather);
        Assert.False(opts.LlmEnabled);
    }
}
