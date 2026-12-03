// =============================================================
// Тесты редактора карты (порт js/mapEditor.js в DivOS.Core):
// EditorMap (тайлы, спавны, resize, сериализация), EditorMapValidator,
// GameLoop.StartGameCustom — сборка мира из карты редактора.
// =============================================================
using DivOS.Core;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests;

public class MapEditorTests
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

    [Fact]
    public void EditorMap_DefaultsAreFloorWithStoneBorder()
    {
        var m = new EditorMap(10, 8);
        Assert.Equal(10, m.W);
        Assert.Equal(8, m.H);
        Assert.Equal('#', m.GetTile(0, 0));
        Assert.Equal('.', m.GetTile(5, 4));
        Assert.Equal('#', m.GetTile(9, 0));
        Assert.Empty(m.EnemySpawns);
        Assert.Null(m.HeroSpawn);
    }

    [Fact]
    public void EditorMap_SetTile_RejectsInvalid()
    {
        var m = new EditorMap(10, 8);
        Assert.True(m.SetTile(2, 2, 'c'));
        Assert.Equal('c', m.GetTile(2, 2));
        Assert.False(m.SetTile(2, 2, 'z'));           // неизвестный символ
        Assert.False(m.SetTile(99, 99, '.'));          // вне поля
        Assert.Equal('c', m.GetTile(2, 2));
    }

    [Fact]
    public void EditorMap_Resize_KeepsTilesAndPrunesSpawns()
    {
        var m = new EditorMap(10, 8);
        m.SetTile(8, 5, 'c');
        m.SetHeroSpawn(2, 2);
        m.AddEnemySpawn("goblin", 7, 5);
        m.Resize(6, 6); // (8,5) и (7,5) вышли за новый размер
        Assert.Equal(6, m.W);
        Assert.Equal(6, m.H);
        Assert.NotNull(m.HeroSpawn); // (2,2) внутри нового размера — остался
        Assert.Equal(2, m.HeroSpawn!.X);
        Assert.Empty(m.EnemySpawns);
        Assert.Equal('#', m.GetTile(5, 5)); // рамка
    }

    [Fact]
    public void EditorMap_Serialize_RoundTripMatchesJsFormat()
    {
        var m = new EditorMap(12, 10);
        m.SetHeroSpawn(2, 2);
        m.AddEnemySpawn("goblin", 5, 5);
        var json = m.Serialize();
        // Формат совместим с js/mapEditor.js: ключи w/h/rows/heroSpawn/enemySpawns
        Assert.Contains("\"w\":12", json);
        Assert.Contains("\"heroSpawn\":", json);
        Assert.Contains("\"template\":\"goblin\"", json);
        var m2 = EditorMap.Deserialize(json);
        Assert.NotNull(m2);
        Assert.Equal(m.W, m2!.W);
        Assert.Equal(m.H, m2.H);
        Assert.Equal(m.HeroSpawn!.X, m2.HeroSpawn!.X);
        Assert.Single(m2.EnemySpawns);
        Assert.Equal("goblin", m2.EnemySpawns[0].Template);
        Assert.Equal(m.GetTile(5, 4), m2.GetTile(5, 4));
        // Битый JSON -> null, а не исключение
        Assert.Null(EditorMap.Deserialize("{{{ nonsense"));
    }

    [Fact]
    public void Validate_EmptyMap_HasHeroAndEnemyErrors()
    {
        var m = new EditorMap(12, 10);
        var errors = EditorMapValidator.Validate(m);
        Assert.NotEmpty(errors);
        Assert.Contains(errors, e => e.Contains("героя"));
        Assert.Contains(errors, e => e.Contains("враг"));
    }

    [Fact]
    public void Validate_ValidMap_NoErrors()
    {
        var m = new EditorMap(12, 10);
        m.SetHeroSpawn(2, 2);
        m.AddEnemySpawn("goblin", 5, 5);
        var errors = EditorMapValidator.Validate(m);
        Assert.Empty(errors);
    }

    [Fact]
    public void Validate_SpawnOnWall_IsAnError()
    {
        var m = new EditorMap(12, 10);
        m.SetTile(3, 3, '#');
        m.SetHeroSpawn(3, 3);
        m.AddEnemySpawn("goblin", 5, 5);
        var errors = EditorMapValidator.Validate(m);
        Assert.Contains(errors, e => e.Contains("Герой"));
    }

    [Fact]
    public void StartGameCustom_BuildsWorldFromMap()
    {
        var m = new EditorMap(14, 12);
        m.SetHeroSpawn(2, 2);
        m.AddEnemySpawn("goblin", 5, 5);
        m.AddEnemySpawn("brute", 8, 6);
        var g = NewGame();
        g.StartGameCustom(m, "mage", new GameOptions());

        Assert.NotNull(g.World);
        Assert.Equal(14, g.World.W);
        Assert.Equal(12, g.World.H);
        Assert.NotNull(g.Hero);
        Assert.Equal(2, g.Hero.X);
        Assert.Equal(2, g.Hero.Y);
        Assert.True(g.Hero.IsPlayer);
        var goblin = g.World.ActorAt(5, 5);
        Assert.NotNull(goblin);
        Assert.Equal("goblin", goblin.Template);
        var brute = g.World.ActorAt(8, 6);
        Assert.NotNull(brute);
        Assert.Equal("brute", brute.Template);
        foreach (var a in g.World.Actors)
        {
            Assert.Same(g.World, a.World);
        }
    }

    [Fact]
    public void StartGameCustom_SpawnOnWall_IsSkipped()
    {
        var m = new EditorMap(14, 12);
        m.SetTile(5, 5, '#');
        m.SetHeroSpawn(2, 2);
        m.AddEnemySpawn("goblin", 5, 5);
        var g = NewGame();
        g.StartGameCustom(m, "warrior", new GameOptions());
        Assert.Null(g.World.ActorAt(5, 5)); // непроходимый спавн пропущен
        Assert.NotNull(g.Hero);
        Assert.True(g.World.CanWalk(g.Hero.X, g.Hero.Y));
    }
}
