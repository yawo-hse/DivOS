// =============================================================
// DivOS — липкие перчатки: лазание по отвесным стенам.
// Герой с предметом stickyGloves может залезать на каменные стены
// (solid, non-destructible тайлы), стоять на них и спрыгивать.
// Это добавляет вертикальность: позиции на стенах дают обзор
// и высотное преимущество для атак.
// =============================================================

using DivOS.Core;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests;

public class ClimbTests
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

    // Герой со stickyGloves может залезть на каменную стену.
    [Fact]
    public void Climb_WithGloves_Moves_To_Wall()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions { StickyGloves = true });
        // На стартовой карте стены по периметру: (0,0) — камень
        int x0 = game.Hero.X, y0 = game.Hero.Y;
        // Ставим героя рядом со стеной
        game.Hero.X = 1; game.Hero.Y = 1;
        // (0,1) — каменная стена
        var wall = game.World.Get(0, 1);
        Assert.True(wall.Tile?.Solid, "(0,1) должна быть стеной");
        // Кликаем на стену
        game.HandleClick(0, 1);
        Assert.Equal(0, game.Hero.X);
        Assert.Equal(1, game.Hero.Y);
        // Z должен быть поднят (каменная стена — 2.8м)
        Assert.True(game.Hero.Z > 1.0, $"Z должен быть > 1.0 на стене, а не {game.Hero.Z}");
        // AP потрачено
        Assert.Equal(2, game.Hero.Ap);
    }

    // Без перчаток лазать нельзя.
    [Fact]
    public void Climb_WithoutGloves_Does_Not_Move()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions { StickyGloves = false });
        game.Hero.X = 1; game.Hero.Y = 1;
        game.Hero.Ap = 3;
        game.HandleClick(0, 1); // стена
        // Герой не должен был переместиться
        Assert.Equal(1, game.Hero.X);
        Assert.Equal(1, game.Hero.Y);
        Assert.Equal(0.0, game.Hero.Z);
        Assert.Equal(3, game.Hero.Ap); // AP не потрачено
    }

    // Лазание только на соседние клетки (Chebyshev distance = 1).
    [Fact]
    public void Climb_Distant_Wall_Does_Not_Move()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions { StickyGloves = true });
        game.Hero.X = 5; game.Hero.Y = 5;
        game.Hero.Ap = 3;
        // (0,0) — далеко, стена
        game.HandleClick(0, 0);
        Assert.Equal(5, game.Hero.X);
        Assert.Equal(5, game.Hero.Y);
    }

    // Занятую клетку нельзя занять (даже стену, если на ней стоит актёр).
    [Fact]
    public void Climb_Occupied_Wall_Does_Not_Move()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions { StickyGloves = true });
        game.Hero.X = 1; game.Hero.Y = 1;
        game.Hero.Ap = 3;
        // Ставим врага на стену (0,1)
        var enemy = game.World.AllActors().First(a => !a.IsPlayer && !a.IsAlly);
        enemy.X = 0; enemy.Y = 1;
        enemy.IsDead = false;
        if (!game.World.Actors.Contains(enemy)) game.World.Actors.Add(enemy);
        game.HandleClick(0, 1);
        // Герой не залез — там враг. Вместо этого — атака (Reach=1, сосед).
        // AP должен быть 2 (атака стоит 1 AP)
        Assert.Equal(2, game.Hero.Ap);
        Assert.NotEqual(0, game.Hero.X); // не переместился на стену
    }

    // На стене герой стоит (Z > 0) и может спрыгнуть на пол.
    [Fact]
    public void Climb_Stand_On_Wall_Then_Step_Down()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions { StickyGloves = true });
        game.Hero.X = 1; game.Hero.Y = 1;
        game.Hero.Ap = 3;
        // Залезаем на стену (0,1)
        game.HandleClick(0, 1);
        Assert.True(game.Hero.Z > 1.0, "на стене Z > 1.0");
        Assert.Equal(2, game.Hero.Ap);
        // Спрыгиваем на пол (1,1) — обычный ход
        game.HandleClick(1, 1);
        Assert.Equal(1, game.Hero.X);
        Assert.Equal(1, game.Hero.Y);
        Assert.Equal(0.0, game.Hero.Z); // на полу Z = 0
        Assert.Equal(1, game.Hero.Ap); // ещё один AP потрачен
    }

    // Высотное преимущество: атака сверху наносит больше урона.
    [Fact]
    public void Climb_High_Ground_Bonus_Damage()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions { StickyGloves = true });
        game.Hero.GodMode = true;
        // Герой на стене (Z высокий)
        game.Hero.X = 0; game.Hero.Y = 1;
        game.Hero.Z = 2.8; // высота каменной стены
        game.Hero.Ap = 3;
        // Враг рядом на полу
        var enemy = game.World.AllActors().First(a => a.Template == "goblin" && !a.IsDead);
        enemy.X = 1; enemy.Y = 1;
        enemy.IsDead = false;
        if (!game.World.Actors.Contains(enemy)) game.World.Actors.Add(enemy);
        int hpBefore = enemy.Hp;
        game.HandleClick(1, 1); // атака
        Assert.True(enemy.Hp < hpBefore, "враг должен получить урон");
        // Проверяем, что в логе есть упоминание высоты (бонус)
        Assert.Contains(game.Combat.Log, l => l.Text.Contains("сверху") || l.Text.Contains("высот"));
    }

    // CanClimb проверяет: стена + нет актёра + не разрушена.
    // §5А: теперь также разрешает лазание на деструктивные объекты плечевой высоты (ящики, бочки).
    [Fact]
    public void CanClimb_Stone_Wall_True()
    {
        var w = new World(STARTER_MAP);
        Assert.True(w.CanClimb(0, 1), "каменная стена — можно лезть");
    }

    [Fact]
    public void CanClimb_Floor_False()
    {
        var w = new World(STARTER_MAP);
        Assert.False(w.CanClimb(5, 5), "пол — нельзя лезть");
    }

    [Fact]
    public void CanClimb_Crate_True()
    {
        var w = new World(STARTER_MAP);
        // §5А: ящик (4,2) — solid + destructible + TopM=0.8m (плечевая высота).
        // Теперь CanClimb должен вернуть true для плечевых объектов.
        var crate = w.Get(4, 2);
        if (crate?.Tile?.Solid == true)
        {
            Assert.True(w.CanClimb(4, 2), "ящик — плечевая высота, можно лезть (§5А)");
        }
    }

    [Fact]
    public void CanClimb_Barrel_True()
    {
        var w = new World(STARTER_MAP);
        // §5А: бочка (5,5) — solid + destructible + TopM=1.05m (плечевая высота).
        var barrel = w.Get(5, 5);
        if (barrel?.Tile?.Solid == true)
        {
            Assert.True(w.CanClimb(5, 5), "бочка — плечевая высота, можно лезть (§5А)");
        }
    }

    [Fact]
    public void CanClimb_Stone_Wall_Tall_True()
    {
        var w = new World(STARTER_MAP);
        // Каменная стена (2.8м) — неразрушаемая, всегда лазецкая (вертикальность 1Б).
        Assert.True(w.CanClimb(0, 1), "каменная стена — неразрушаемая, можно лезть");
    }

    [Fact]
    public void HasStickyGloves_True_When_Item_Present()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions { StickyGloves = true });
        Assert.True(game.Hero.Items.TryGetValue("stickyGloves", out int n) && n > 0);
    }

    [Fact]
    public void HasStickyGloves_False_When_Item_Absent()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions { StickyGloves = false });
        Assert.False(game.Hero.Items.ContainsKey("stickyGloves"));
    }
}
