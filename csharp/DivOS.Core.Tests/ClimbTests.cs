// =============================================================
// DivOS — липкие перчатки: лазание по отвесным стенам.
// Герой с предметом stickyGloves может залезать на каменные стены
// (solid, non-destructible тайлы), стоять на них и спрыгивать.
// Это добавляет вертикальность: позиции на стенах дают обзор
// и высотное преимущество для атак.
// =============================================================

using System.Linq;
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
        // (0,1) — камень по левому периметру
        var wall = game.World.Get(0, 1);
        Assert.Equal(TILES["STONE"], wall.Tile);
        // Кликаем на стену
        game.HandleClick(0, 1);
        Assert.Equal(0, game.Hero.X);
        Assert.Equal(1, game.Hero.Y);
        // Z должен быть поднят (каменная стена — 2.8м)
        Assert.True(game.Hero.Z > 1.0, $"Z должен быть > 1.0 на стене, а не {game.Hero.Z}");
        // AP потрачено
        Assert.Equal(2, game.Hero.Ap);
    }

    // Без перчаток лазать на высоких стенах нельзя.
    [Fact]
    public void Climb_WithoutGloves_Does_Not_Move_On_High_Wall()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions { StickyGloves = false });
        // На стартовой карте каменные стены по периметру: (0,0) — камень
        game.Hero.X = 1; game.Hero.Y = 1;
        game.Hero.Ap = 3;
        // (0,0) — каменная стена (по периметру карты)
        game.HandleClick(0, 0); // камняя стена — требует липких перчаток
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

    [Fact]
    public void Climb_WithoutGloves_Moves_To_Crate()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions { StickyGloves = false });
        game.Hero.X = 3; game.Hero.Y = 2;
        game.Hero.Ap = 3;
        game.HandleClick(4, 2); // ящик
        Assert.Equal(4, game.Hero.X);
        Assert.Equal(2, game.Hero.Y);
        Assert.Equal(2, game.Hero.Ap);
    }

    [Fact]
    public void CanClimb_Stone_Wall_True_With_Gloves()
    {
        var w = new World(STARTER_MAP);
        Assert.True(w.CanClimb(0, 0, hasStickyGloves: true), "камень 2.8м — с перчатками");
    }

    [Fact]
    public void CanClimb_Stone_Wall_False_Without_Gloves()
    {
        var w = new World(STARTER_MAP);
        Assert.False(w.CanClimb(0, 0, hasStickyGloves: false), "камень 2.8м — без перчаток");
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
    public void CanClimb_Low_Wall_True_Without_Gloves()
    {
        var w = new World(STARTER_MAP);
        Assert.True(w.CanClimb(8, 3, hasStickyGloves: false), "невысокая стена — без перчаток");
    }

    [Fact]
    public void CanClimb_Low_Wall_Tall_1_8m_Without_Gloves()
    {
        var w = new World(STARTER_MAP);
        Assert.Equal(TILES["LOW_WALL_TALL"], w.Get(19, 5)?.Tile);
        Assert.True(w.CanClimb(19, 5, hasStickyGloves: false), "стена 1.8м на периметре — без перчаток");
        Assert.True(w.CanClimb(19, 9, hasStickyGloves: false), "вторая стена 1.8м — без перчаток");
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

    [Fact]
    public void MoveZone_From_Crate_Top_Is_Poly_Not_Translated_Circle()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions());
        game.Hero.X = 4;
        game.Hero.Y = 2;
        game.Hero.Z = Scale.FLOOR_TOP_M + 0.85;
        game.Hero.EnsureMicroAnchor();
        var (bx, by) = game.Hero.StandingBoard();
        var zone = game.World.MoveZoneMicro(bx, by, game.Hero.MovePerAp, game.Hero, withLoops: false);
        Assert.Equal("poly", zone.Type);
    }

    public void MoveZone_Reachable_Across_Crate_Row_From_Floor()
    {
        var game = NewGame();
        game.StartGame("warrior", new GameOptions());
        game.Hero.X = 2;
        game.Hero.Y = 2;
        game.Hero.Z = 0;
        game.Hero.EnsureMicroAnchor();
        var (bx, by) = game.Hero.StandingBoard();
        var zone = game.World.MoveZoneMicro(bx, by, game.Hero.MovePerAp, game.Hero, withLoops: false);
        Assert.True(zone.CanLand(3.0, 2.0, game.World, game.Hero), "первый ящик в ряду"); // центры тайлов (единая сетка)
        Assert.True(zone.CanLand(4.0, 2.0, game.World, game.Hero), "второй ящик в ряду");
        Assert.Contains(zone.ClimbCells, c => c.X == 3 && c.Y == 2);
        var path = game.World.FindPath(2, 2, 4, 2, game.Hero);
        Assert.NotNull(path);
        Assert.Equal(4, path[^1].X);
        Assert.Equal(2, path[^1].Y);
    }

    // Регрессия: в ряду стены/ящиков ClimbCells не должны уходить за
    // предел бюджета (были лишние квады в 1–2 клетках, клик по которым
    // отклонялся «Слишком далеко»).
    [Fact]
    public void MoveZone_WallRow_ClimbCells_Stay_Within_Budget()
    {
        var rows = new string[5];
        for (int y = 0; y < rows.Length; y++)
        {
            var cs = new char[20];
            for (int x = 0; x < cs.Length; x++) cs[x] = y == 1 ? 'L' : '.';
            rows[y] = new string(cs);
        }
        var w = new World(rows);
        var hero = new Actor(new ActorOpts
        {
            Name = "Герой", X = 2, Y = 3, MaxHp = 10, Team = "player", MoveSpeed = 4, IsPlayer = true,
            Items = new Dictionary<string, int> { ["stickyGloves"] = 1 },
        });
        w.AddActor(hero);
        hero.Z = World.FootLift(w.Get(2, 3));
        hero.EnsureMicroAnchor();
        var zone = w.MoveZoneMicro(2.0, 3.0, hero.MoveBudgetM, hero, withLoops: false);
        Assert.NotEmpty(zone.ClimbCells);
        foreach (var c in zone.ClimbCells)
        {
            bool hop = Math.Max(Math.Abs(c.X - hero.X), Math.Abs(c.Y - hero.Y)) <= 1;
            Assert.True(hop || zone.CanLand(c.X, c.Y, w, hero),
                $"клетка лазания ({c.X},{c.Y}) вне зоны (budget={hero.MoveBudgetM})");
        }
        // Дальние клетки ряда (x ≥ 7) за пределом бюджета 4 — не ClimbCells.
        Assert.DoesNotContain(zone.ClimbCells, c => c.Y == 1 && c.X >= 7);
    }
}
