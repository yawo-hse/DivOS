// =============================================================
// Тесты рефакторинга: статический индекс тайлов, общий хвост
// Rest/UsePotion (MaybeEndPlayerTurn), логирование проглоченных
// исключений в Combat. Дополняют CoreLoopTests.
// =============================================================
using System.Text.RegularExpressions;
using DivOS.Core;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests;

public class RefactorTests
{
    // ---- TileIndex.ById: O(1) обратный индекс id→ключ ----

    [Fact]
    public void TileIndex_Resolves_All_Tiles()
    {
        // Каждый тайл из Config.TILES должен находиться в индексе по своему id,
        // и id не должны дублироваться (иначе индекс потерял бы запись).
        var ids = new HashSet<int>();
        foreach (var kv in TILES)
        {
            Assert.True(ids.Add(kv.Value.Id), $"дублирующийся id тайла: {kv.Value.Id} ({kv.Key})");
            Assert.Equal(kv.Key, TileIndex.KeyFor(kv.Value.Id));
        }
    }

    [Fact]
    public void TileIndex_Returns_Null_For_Unknown_Id()
    {
        Assert.Null(TileIndex.KeyFor(999));
    }

    // ---- MaybeEndPlayerTurn: Rest/UsePotion сами отдают ход ----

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

    // Отдых на последнем АП должен передать ход в раунд. Combat.Turn
    // инкрементируется синхронно в начале EndPlayerTurnAsync (до первого
    // await), поэтому проверка детерминирована. Полный прогон раунда
    // (Ap=3, Busy=false) проверяет EndPlayerTurn_Runs_Round_And_Resets_Ap
    // в GameLoopTests — там EndPlayerTurnAsync вызывается через await.
    [Fact]
    public void Rest_Ends_Turn_When_Ap_Reaches_Zero()
    {
        var game = NewGame();
        game.StartGame("warrior");
        game.Hero.Ap = 1;
        game.Rest();
        Assert.True(game.Combat.Turn >= 1, "ход должен уйти в раунд, когда АП кончился");
    }

    // Зелье на последнем АП — то же самое: ход уходит в раунд автоматически.
    [Fact]
    public void UsePotion_Ends_Turn_When_Ap_Reaches_Zero()
    {
        var game = NewGame();
        game.StartGame("warrior");
        game.Hero.Ap = 1;
        int potions0 = game.Hero.Items.TryGetValue("potion", out var p) ? p : 0;
        Assert.True(potions0 > 0, "у воина должны быть стартовые зелья");
        game.UsePotion();
        Assert.True(game.Combat.Turn >= 1, "ход должен уйти в раунд, когда АП кончился");
    }

    // Отдых не последним АП — ход НЕ уходит: MaybeEndPlayerTurn срабатывает
    // только на нуле. Регресс на преждевременную передачу хода.
    [Fact]
    public void Rest_Keeps_Turn_When_Ap_Remains()
    {
        var game = NewGame();
        game.StartGame("mage");
        game.Hero.Ap = 3;
        game.Rest();
        Assert.Equal(0, game.Combat.Turn);
        Assert.Equal(2, game.Hero.Ap);
        Assert.True(game.CanPlayerAct);
    }

    // nav-refactor шаг 3 (docs/task-meters-primary.md): прямые пересчёты
    // микро↔клетка↔метры — ТОЛЬКО через MicroGrid/NavDisc. Гвард запрещает
    // inline-арифметику конверсий вне MicroGrid.cs: (Mx - 1), (My - 1),
    // * 3.0, / 3.0 и голую константу MICRO (только MicroGrid.MICRO).
    [Fact]
    public void NavRefactor_NoInline_MxMinusOne_OutsideMicroGrid()
    {
        var testDir = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));
        var dirs = new[] { Path.Combine(testDir, "DivOS.Core"), Path.Combine(testDir, "DivOS.Web") };
        var pattern = new Regex(
            @"\(\s*\w+\.Mx\s*-\s*1\s*\)|\(\s*\w+\.My\s*-\s*1\s*\)|\(\s*Mx\s*-\s*1\s*\)|\(\s*My\s*-\s*1\s*\)"
            + @"|Mx\s*-\s*1|My\s*-\s*1"
            + @"|\*\s*3\.0|/\s*3\.0"
            + @"|(?<!MicroGrid\.)\bMICRO\b");
        var violations = new List<string>();
        foreach (var dir in dirs)
        {
            if (!Directory.Exists(dir)) continue;
            foreach (var file in Directory.EnumerateFiles(dir, "*.cs", SearchOption.AllDirectories))
            {
                if (file.EndsWith("MicroGrid.cs", StringComparison.Ordinal)) continue;
                var text = File.ReadAllText(file);
                foreach (Match m in pattern.Matches(text))
                    violations.Add($"{Path.GetRelativePath(testDir, file)}:{m.Value}");
            }
        }
        Assert.Empty(violations);
    }
}
