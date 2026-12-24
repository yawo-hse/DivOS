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
    public void RelocateProp_Moves_Cell()
    {
        var w = W();
        int oid = OidAt(w, 3, 2); // ящик
        // Взятие в точке (3.5, 2.5, 0.5), цель в сфере: (6.5, 2.5, 0.5).
        bool ok = w.RelocateProp(oid, 6.5, 2.5, 0.5, 3.5, 2.5, 0.5);
        Assert.True(ok);
        Assert.True(w.Get(6, 2)?.Tile?.Destructible == true, "ящик логически в (6,2)");
        Assert.True(w.Get(3, 2)?.Tile?.Solid != true, "исходная клетка свободна");
        Assert.Equal(oid, OidAt(w, 6, 2)); // oid переехал с предметом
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
