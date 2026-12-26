// =============================================================
// Сага «Свободный мир», этап 1 «живые пропы»: вердикт ядра по фактам
// JS-физики (World.ApplyPropImpact) + взрыв подбрасывает соседние пропы
// целиком (_Explode → PushDestructible). Дебаунс/порог детекции — сторона
// JS (test/prop_bodies.test.mjs); ядро перепроверяет порог независимо.
// =============================================================
using DivOS.Core;
using static DivOS.Core.Config;
using Xunit;

namespace DivOS.Core.Tests;

public class PropImpactTests
{
    // Карта: стены по периметру, бочка (2,2), ящик (3,2).
    static readonly string[] Map = new[]
    {
        "########",
        "#......#",
        "#.bc...#",
        "#......#",
        "########",
    };

    static Actor Spawn(World w, int x, int y, string name = "Цель")
    {
        var a = new Actor(new ActorOpts { Name = name, X = x, Y = y, MaxHp = 10, Team = "player" });
        a.Hp = 10; a.Ap = 2;
        w.Actors.Add(a);
        return a;
    }

    // ---- ApplyPropImpact: валидация цели + кап урона ----

    [Fact]
    public void ApplyPropImpact_Caps_Damage_At_One()
    {
        var w = new World(Map);
        var a = Spawn(w, 4, 2);
        var f = w.ApplyPropImpact(new CollisionFact { BodyId = "p:3", BodyKind = "prop", TargetKind = "actor", TargetActorId = a.Id, Px = 3.5, Py = 2.2, Speed = 3.1, Mass = 60, DamageEstimate = 5 });
        Assert.NotNull(f);
        Assert.Equal(1, f!.AppliedDamage); // кап v1: DamageEstimate=5 → 1
        Assert.Equal(9, a.Hp);
        Assert.Equal(1, f.Seq); // факт поднят эхом с монотонным Seq
        Assert.Single(w.DrainCollisions());
    }

    [Fact]
    public void ApplyPropImpact_Slow_Impact_Zero_Damage()
    {
        var w = new World(Map);
        var a = Spawn(w, 4, 2);
        // Медленный проп: ядро независимо перепроверяет порог 1.5 м/с.
        var f = w.ApplyPropImpact(new CollisionFact { BodyId = "p:3", BodyKind = "prop", TargetKind = "actor", TargetActorId = a.Id, Px = 3.5, Py = 2.2, Speed = 0.9, Mass = 60, DamageEstimate = 4 });
        Assert.NotNull(f);
        Assert.Equal(0, f!.AppliedDamage);
        Assert.Equal(10, a.Hp);
        Assert.Single(w.DrainCollisions());
    }

    [Fact]
    public void ApplyPropImpact_Dead_Actor_Rejected()
    {
        var w = new World(Map);
        var a = Spawn(w, 4, 2);
        a.TakeDamage(99);
        Assert.True(a.IsDead);
        var f = w.ApplyPropImpact(new CollisionFact { BodyId = "p:3", BodyKind = "prop", TargetKind = "actor", TargetActorId = a.Id, Px = 3.5, Py = 2.2, Speed = 3.1, Mass = 60, DamageEstimate = 3 });
        Assert.Null(f);
        Assert.Empty(w.DrainCollisions());
    }

    [Fact]
    public void ApplyPropImpact_Unknown_Target_Rejected()
    {
        var w = new World(Map);
        var f = w.ApplyPropImpact(new CollisionFact { BodyId = "p:3", BodyKind = "prop", TargetKind = "actor", TargetActorId = 999, Px = 3.5, Py = 2.2, Speed = 3.1, Mass = 60, DamageEstimate = 3 });
        Assert.Null(f);
    }

    [Fact]
    public void ApplyPropImpact_NonActor_Target_Rejected()
    {
        var w = new World(Map);
        Spawn(w, 4, 2);
        var f = w.ApplyPropImpact(new CollisionFact { BodyId = "p:3", BodyKind = "prop", TargetKind = "static", Px = 3.5, Py = 2.2, Speed = 3.1, Mass = 60, DamageEstimate = 3 });
        Assert.Null(f);
        Assert.Empty(w.DrainCollisions());
    }

    // ---- GameLoop.ApplyPropImpacts: пачка + float/журнал ----

    [Fact]
    public void GameLoop_Applies_Batch_And_Floats()
    {
        var w = new World(Map);
        var a = Spawn(w, 4, 2);
        var ui = new FloatRecordingUi();
        var game = new GameLoop(ui, new NoopAudio());
        game.World = w;
        game.Combat = new Combat(w, ui);
        var n = game.ApplyPropImpacts(new List<CollisionFact>
        {
            new() { BodyId = "p:1", BodyKind = "prop", TargetKind = "actor", TargetActorId = a.Id, Px = 3.5, Py = 2.2, Speed = 2.4, Mass = 40, DamageEstimate = 2 },
            new() { BodyId = "p:1", BodyKind = "prop", TargetKind = "actor", TargetActorId = 424242, Px = 3.5, Py = 2.2, Speed = 2.4, Mass = 40, DamageEstimate = 2 },
        });
        Assert.Equal(1, n); // второй факт: цель не найдена → не принят
        Assert.Equal(9, a.Hp);
        Assert.Contains(ui.Floats, fl => fl.Text == "1" && fl.X == 4 && fl.Y == 2);
        Assert.Contains(game.Combat.Log, l => l.Text.Contains("сбит летящим телом"));
    }

    // ---- Взрыв подбрасывает соседние пропы целиком ----

    [Fact]
    public void Explosion_Pushes_Neighbor_Crate_Two_Cells()
    {
        var w = new World(Map);
        var barrel = w.Get(2, 2);
        Assert.True(barrel?.Tile?.Explodes == true, "бочка в (2,2)");
        Assert.True(w.Get(3, 2)?.Tile?.Destructible == true, "ящик в (3,2)");
        w.DamageTile(2, 2, 999); // бочка взрывается
        Assert.True(barrel.Id == 0, "бочка уничтожена");
        // Полная отвязка: клетка старта пуста («проп в воздухе»), команда пуша
        // уходит в JS напрямую, клетку цели создаёт осадка.
        Assert.True(w.Get(3, 2)?.Tile?.Solid != true, "исходная клетка ящика свободна");
        var cmds = w.DrainPropCommands();
        Assert.True(cmds.Count == 1, $"commands={cmds.Count}");
        Assert.Equal(5.0, cmds[0].Fx); // толчок на восток на 2 → клетка (5,2), конвенция JS: центр клетки = целое поле
        Assert.True(cmds[0].Impulse, "взрыв подбрасывает с impulse");
        Assert.True(w.RelocateSettle(cmds[0].Oid, 5.2, 2.4), "осадка якорит фактическую клетку");
        Assert.True(w.Get(5, 2)?.Tile?.Destructible == true, "осадка вернула ящик в (5,2)");
    }

    [Fact]
    public void Explosion_Push_Blocked_By_Wall()
    {
        // Ящик (3,2), восток — стена (4,2): толчку некуда ехать → ящик на месте.
        var map = new[]
        {
            "######",
            "#....#",
            "#.bc##", // бочка (2,2), ящик (3,2): восток — стена (4,2) → толчок не сдвинет
            "#....#",
            "######",
        };
        var w = new World(map);
        Assert.True(w.Get(3, 2)?.Tile?.Destructible == true);
        w.DamageTile(2, 2, 999);
        Assert.True(w.Get(3, 2)?.Tile?.Destructible == true, "ящик остался на месте (стена остановила)");
    }

    // ---- Толчок пропа игрой (PushMode, базовое действие) ----
    // Карта Map: "#.bc...#" → ящик 'c' в клетке (3,2), бочка 'b' в (2,2).

    [Fact]
    public void HandleClick_Push_Crate_Moves_It()
    {
        // Герой (3,1) над ящиком (3,2) → толкаем на юг в (3,3) — пусто.
        var w = new World(Map);
        var crate = w.Get(3, 2);
        Assert.True(crate?.Tile?.Destructible == true);
        var hero = Spawn(w, 3, 1, "Герой");
        hero.IsPlayer = true; hero.Ap = 3; hero.Team = "player"; hero.World = w;
        var combat = new Combat(w, new NoopUi());
        combat.TogglePush();
        Assert.True(combat.PushMode);
        combat.HandleClick(3, 2);
        Assert.False(combat.PushMode); // режим сброшен после толчка
        Assert.Equal(2, hero.Ap); // 1 АП потрачен
        Assert.False(w.Get(3, 2)?.Tile?.Destructible == true, "стартовая клетка ящика освобождена");
        // Ядро шлет команду push в JS; осадка якорит клетку тела.
        var cmds = w.DrainPropCommands();
        Assert.Single(cmds);
        Assert.Equal("push", cmds[0].Kind);
        Assert.True(cmds[0].Oid > 0);
        Assert.True(w.RelocateSettle(cmds[0].Oid, 3.2, 3.2), "осадка якорит тело в (3,3)");
        Assert.True(w.Get(3, 3)?.Tile?.Destructible == true, "ящик переместился на юг в (3,3)");
    }

    [Fact]
    public void HandleClick_Push_Blocked_By_Wall_No_Ap()
    {
        // Ящик (5,2), юг — стена (5,3): толчок не сдвигает, АП не тратится.
        var map = new[]
        {
            "########",
            "#......#",
            "#....c.#", // ящик 'c' в (5,2)
            "#...##.#", // стена '#' в (5,3)
            "########",
        };
        var w = new World(map);
        var crate = w.Get(5, 2);
        Assert.True(crate?.Tile?.Destructible == true);
        var hero = Spawn(w, 5, 1, "Герой");
        hero.IsPlayer = true; hero.Ap = 3; hero.Team = "player"; hero.World = w;
        var combat = new Combat(w, new NoopUi());
        combat.TogglePush();
        combat.HandleClick(5, 2);
        Assert.False(combat.PushMode);
        Assert.Equal(3, hero.Ap); // АП не потрачен — стена заблокировала
        Assert.True(w.Get(5, 2)?.Tile?.Destructible == true, "ящик на месте");
        Assert.Empty(w.DrainPropCommands());
    }

    [Fact]
    public void HandleClick_Push_Actor_Knockback()
    {
        // Герой (3,1), цель (3,2), (3,3) пусто — актер отбрасывается на юг.
        var map = new[]
        {
            "########",
            "#......#",
            "#...a .#", // цель (3,2), герой (3,1) над ней
            "#......#",
            "########",
        };
        var w = new World(map);
        var hero = Spawn(w, 3, 1, "Герой");
        hero.IsPlayer = true; hero.Ap = 3; hero.Team = "player"; hero.World = w;
        var victim = Spawn(w, 3, 2, "Цель");
        victim.Hp = 10; victim.World = w;
        var combat = new Combat(w, new NoopUi());
        combat.TogglePush();
        combat.HandleClick(3, 2);
        Assert.Equal(2, hero.Ap); // 1 АП потрачен
        Assert.False(combat.PushMode);
        // Актер отброшен на юг в (3,3)
        Assert.Equal(3, victim.X);
        Assert.Equal(3, victim.Y);
    }

    [Fact]
    public void Explosion_Push_Into_Actor_Cell_Stops_At_Actor()
    {
        // Актёр на (4,2): PushDestructible запрещает клетку с актёром → ящик
        // с (3,2) остаётся дома (сквозь актёра не проезжает).
        var w = new World(Map);
        var a = Spawn(w, 4, 2);
        w.DamageTile(2, 2, 999);
        Assert.False(a.IsDead, "актёр пережил взрыв (урон 8 при Hp 10)");
        Assert.True(w.Get(3, 2)?.Tile?.Destructible == true, "ящик остановлен актёром");
        Assert.True(w.Get(5, 2)?.Tile?.Solid != true, "сквозь актёра ящик не проехал");
    }
}

/// <summary>IUi-заглушка с записью float-текстов урона.</summary>
public class FloatRecordingUi : IUi
{
    public List<(int X, int Y, string Text, string El)> Floats = new();
    public List<object> Effects { get; } = new();
    public object View => null;
    public void Toast(string msg) { }
    public void AddDMMessage(string text, string source) { }
    public void SetDMStatus(string status) { }
    public void FlashActor(Actor actor, string el) { }
    public void FloatDamage(Actor actor, int dmg, string el) { if (actor != null) Floats.Add((actor.X, actor.Y, dmg.ToString(), el ?? "physical")); }
    public void FloatDamageAt(int x, int y, int dmg, string el) { Floats.Add((x, y, dmg.ToString(), el ?? "physical")); }
    public void FlashCombo(int x, int y, string color) { }
    public void FlashStatus(Actor actor, string status) { }
    public void CastEffect(Actor actor, Spell spell, int tx, int ty, List<Cell> tiles) { }
    public void OnActorDeath(Actor actor) { }
    public void SetTargeting(Spell spell) { }
    public void Refresh() { }
    public void RenderLog() { }
    public void RenderHero() { }
    public void RenderSpells() { }
    public void HighlightMove() { }
    public void EndPlayerTurn() { }
}
