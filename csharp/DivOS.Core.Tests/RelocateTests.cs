// =============================================================
// Сага «Свободный мир», живые пропы ч.2: заклинание «Перестановка».
// Гибридная авторитетность: клетка — ядро (RelocateProp — с ценой и сферой
// 9 м; RelocateSettle — бесплатное следование клетки за телом физики),
// непрерывная поза — JS-физика (test/prop_bodies.test.mjs).
// =============================================================
using DivOS.Core;
using static DivOS.Core.Config;
using Xunit;

namespace DivOS.Core.Tests;

public class RelocateTests
{
    // Карта: стены по периметру, бочка (2,2) = 'b', ящик (3,2) = 'c'.
    static readonly string[] Map = new[]
    {
        "########",
        "#......#",
        "#.bc...#",
        "#......#",
        "########",
    };

    static World W() => new(Map);

    static int OidAt(World w, int x, int y) => w.Get(x, y)?.Oid ?? 0;

    // ---- World.RelocateProp: сфера и приём клетки ----

    [Fact]
    public void RelocateProp_Detaches_Cell_Then_Settle_Anchors()
    {
        var w = W();
        int oid = OidAt(w, 3, 2); // ящик
        // Взятие в точке (3.5, 2.5, 0.5), цель в сфере: (6.5, 2.5, 0.5).
        bool ok = w.RelocateProp(oid, 6.5, 2.5, 0.5, 3.5, 2.5, 0.5);
        Assert.True(ok);
        // Полная отвязка: клетка старта ПУСТА («проп в воздухе»), клетку
        // создаёт ТОЛЬКО осадка — никакой «невидимой бочки» под героем.
        // (Внимание: oid есть у КАЖДОЙ клетки — EnsurePropId при строительстве
        // мира, поэтому пустоту проверяем ТАЙЛОМ, не oid.)
        Assert.True(w.Get(3, 2)?.Tile?.Destructible != true, "клетка старта освобождена");
        Assert.True(w.Get(6, 2)?.Tile?.Destructible != true, "клетку цели создаёт осадка");
        // Осадка якорит фактическую клетку тела.
        Assert.True(w.RelocateSettle(oid, 6.2, 2.4));
        Assert.True(w.Get(6, 2)?.Tile?.Destructible == true, "осадка вернула клетку");
        Assert.Equal(oid, OidAt(w, 6, 2));
    }

    [Fact]
    public void RelocateProp_Rejects_Out_Of_Sphere()
    {
        var w = W();
        int oid = OidAt(w, 3, 2);
        // Взятие (3.5, 2.5), цель в (13.5, 2.5): дистанция 10 > 9.
        bool ok = w.RelocateProp(oid, 13.5, 2.5, 0.5, 3.5, 2.5, 0.5);
        Assert.False(ok);
        Assert.True(w.Get(3, 2)?.Tile?.Destructible == true, "ящик не тронут");
    }

    [Fact]
    public void RelocateProp_Rejects_Solid_Cell_Even_On_Top()
    {
        var w = W();
        int oid = OidAt(w, 3, 2);
        // Стена (0,2): у земли — отказ.
        Assert.False(w.RelocateProp(oid, 0.5, 2.5, 0.5, 3.5, 2.5, 0.5));
        // v1: и «на крыше» (fz выше TopM 2.8) отказ — логическая клетка не
        // может держать стену+проп (подменялся бы тайл, стена стиралась бы).
        Assert.False(w.RelocateProp(oid, 0.5, 2.5, 3.1, 3.5, 2.5, 0.5), "solid-клетка отвергается на любой высоте");
        Assert.True(w.Get(3, 2)?.Tile?.Destructible == true, "ящик не тронут");
        Assert.NotEqual(oid, OidAt(w, 0, 2));
    }

    [Fact]
    public void RelocateProp_Rejects_Actor_Cell_And_Unknown_Oid()
    {
        var w = W();
        var a = new Actor(new ActorOpts { Name = "Цель", X = 5, Y = 2, MaxHp = 10, Team = "player" });
        w.Actors.Add(a);
        int oid = OidAt(w, 3, 2);
        Assert.False(w.RelocateProp(oid, 5.5, 2.5, 0.5, 3.5, 2.5, 0.5), "в клетку актёра нельзя");
        Assert.False(w.RelocateProp(424242, 5.5, 2.5, 0.5, 3.5, 2.5, 0.5), "чужой oid");
        // Отказ НЕ отцепляет проп: клетка цела.
        Assert.True(w.Get(3, 2)?.Tile?.Destructible == true, "отказ не трогает клетку");
    }

    // ---- Телекинез/взрыв (PushDestructible): клетка пуста, пока летит ----

    [Fact]
    public void PushDestructible_Cell_Empty_While_Flying_Command_Emitted()
    {
        var w = W();
        int oid = OidAt(w, 3, 2);
        var moved = w.PushDestructible(3, 2, 1, 0, 2);
        Assert.NotNull(moved);
        // Стартовая клетка освобождена В МОМЕНТ толчка (враг/герой могут шагнуть).
        Assert.True(w.Get(3, 2)?.Tile?.Destructible != true, "стартовая клетка освобождена");
        Assert.True(w.Get(5, 2)?.Tile?.Destructible != true, "клетку цели создаёт осадка");
        var cmds = w.DrainPropCommands();
        Assert.Single(cmds);
        Assert.Equal("push", cmds[0].Kind);
        Assert.Equal(oid, cmds[0].Oid);
        Assert.Equal(5.0, cmds[0].Fx); // (3,2)+2 → клетка (5,2); конвенция JS: центр = целое поле
        Assert.Empty(w.DrainPropCommands()); // дренируется ровно один раз
        // Осадка якорит фактическую клетку тела (не обязательно цель).
        Assert.True(w.RelocateSettle(oid, 4.2, 2.4));
        Assert.Equal(oid, OidAt(w, 4, 2));
        Assert.True(w.Get(4, 2)?.Tile?.Destructible == true);
    }

    [Fact]
    public void PushDestructible_Blocked_By_Actor_No_Detach()
    {
        var w = W();
        var a = new Actor(new ActorOpts { Name = "Блок", X = 4, Y = 2, MaxHp = 10, Team = "player" });
        w.Actors.Add(a);
        int oid = OidAt(w, 3, 2);
        Assert.Null(w.PushDestructible(3, 2, 1, 0, 2));
        Assert.True(w.Get(3, 2)?.Tile?.Destructible == true, "проп не отцеплён");
        Assert.Empty(w.DrainPropCommands());
    }

    [Fact]
    public void Settle_Airborne_Rejects_Actor_Cell_Then_Anchors_Free()
    {
        var w = W();
        var a = new Actor(new ActorOpts { Name = "Цель", X = 5, Y = 2, MaxHp = 10, Team = "player" });
        w.Actors.Add(a);
        int oid = OidAt(w, 3, 2);
        Assert.NotNull(w.PushDestructible(3, 2, 1, 0, 1)); // detach → в воздухе
        Assert.False(w.RelocateSettle(oid, 5.5, 2.5), "под актёром клетку не занимаем");
        Assert.True(w.Get(3, 2)?.Tile?.Destructible != true, "проп всё ещё в воздухе");
        Assert.True(w.RelocateSettle(oid, 4.5, 2.5), "свободная клетка принимается");
        Assert.Equal(oid, OidAt(w, 4, 2));
    }

    // ---- World.RelocateSettle: клетка следует за телом (бесплатно) ----

    [Fact]
    public void RelocateSettle_Follows_Body()
    {
        var w = W();
        int oid = OidAt(w, 3, 2);
        Assert.True(w.RelocateSettle(oid, 6.2, 2.4), "тело улеглось в (6,2)");
        Assert.True(w.Get(6, 2)?.Tile?.Destructible == true);
        Assert.Equal(oid, OidAt(w, 6, 2));
    }

    [Fact]
    public void RelocateSettle_Rejects_Occupied_And_Out_Of_Map()
    {
        var w = W();
        int oidBarrel = OidAt(w, 2, 2);
        int oidCrate = OidAt(w, 3, 2);
        // Бочка пытается осесть в клетке ящика — отказ (клетка занята другим пропом).
        Assert.False(w.RelocateSettle(oidBarrel, 3.5, 2.5));
        Assert.True(w.Get(2, 2)?.Tile?.Explodes == true, "бочка не тронута");
        // Вне карты — отказ.
        Assert.False(w.RelocateSettle(oidCrate, 99.5, 2.5));
        // Осадка в своей клетке — норм (no-op).
        Assert.True(w.RelocateSettle(oidCrate, 3.5, 2.5));
    }

    // ---- GameLoop.RelocateProp: цена (MP/АП) и журнал ----

    [Fact]
    public void GameLoop_RelocateProp_Charges_Cost()
    {
        var w = W();
        var ui = new FloatRecordingUi();
        var game = new GameLoop(ui, new NoopAudio());
        game.World = w;
        game.Combat = new Combat(w, ui);
        var hero = ActorFactory.CreateHero("warrior", 5, 5);
        hero.World = w;
        hero.Mp = 20;
        hero.Ap = 3; // StartGame ставит PlayerAp — тут мир ручной, ставим явно
        game.Hero = hero;
        w.Actors.Add(hero);
        int oid = OidAt(w, 3, 2);
        int mpBefore = hero.Mp, apBefore = hero.Ap;
        bool ok = game.RelocateProp(oid, 6.5, 2.5, 0.5, 3.5, 2.5, 0.5);
        Assert.True(ok);
        var spell = Config.SPELLS["relocate"];
        Assert.Equal(mpBefore - spell.Mp, hero.Mp);
        Assert.Equal(apBefore - spell.Ap, hero.Ap);
        Assert.Contains(game.Combat.Log, l => l.Text.Contains("переставил предмет"));
    }

    [Fact]
    public void GameLoop_RelocateProp_Rejects_Without_Mp()
    {
        var w = W();
        var ui = new FloatRecordingUi();
        var game = new GameLoop(ui, new NoopAudio());
        game.World = w;
        game.Combat = new Combat(w, ui);
        var hero = ActorFactory.CreateHero("warrior", 5, 5);
        hero.World = w;
        hero.Ap = 3;
        game.Hero = hero;
        w.Actors.Add(hero);
        hero.Mp = 1; // меньше цены спелла (6); АП хватает — отклонит именно мана
        int oid = OidAt(w, 3, 2);
        bool ok = game.RelocateProp(oid, 6.5, 2.5, 0.5, 3.5, 2.5, 0.5);
        Assert.False(ok);
        Assert.Equal(1, hero.Mp); // мана не списана
        Assert.True(w.Get(3, 2)?.Tile?.Destructible == true); // предмет на месте
    }

    // ---- Спелл известен всем классам ----

    [Fact]
    public void Relocate_Spell_Known_To_All_Classes()
    {
        foreach (var kv in Config.CLASSES)
            Assert.Contains("relocate", kv.Value.Spells);
        Assert.Equal(9.0, Config.SPELLS["relocate"].Range);
        Assert.Equal("relocate", Config.SPELLS["relocate"].Shape);
    }
}
