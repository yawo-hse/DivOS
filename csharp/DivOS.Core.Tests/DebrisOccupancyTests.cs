// =============================================================
// Сага этап 1b «диски занятости» (2026-12-24, решение юзера: крупные —
// диски, щепки — мусор; полёт останавливается о крупный + факт урона).
// Осевший крупный обломок (позы из JS-физики, SetDebrisPoses) — точечный
// диск на своей высоте: посадка в его точку невозможна (NodeOpen/CanLand),
// дырка контура в точке тела; мелочь (half < 0.15) — мусор; обломок — НЕ
// поверхность (GroundZ не меняется); полёт отбрасывания останавливается
// о крупный (>= 0.25) с фактом CollisionFact (урон кап v1 = 1 HP).
// Карта БЕЗ стен: авторельеф y≤4/x≤2/x≥W−3 — зона x∈[3,16], y≥5.
// =============================================================
using System;
using System.Linq;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class DebrisOccupancyTests
{
    static readonly string[] Map = new[]
    {
        "....................",
        "....................",
        "....................",
        "....................",
        "....................",
        "....................",
        "....................",
        "....................",
        "....................",
        "....................",
    };

    static World W() => new(Map);

    static Actor Hero(World w, int x = 8, int y = 8)
    {
        var a = new Actor(new ActorOpts { Name = "Герой", X = x, Y = y, MaxHp = 10, Team = "player" });
        a.World = w; // полёт (KnockbackResult) читает this.World
        w.AddActor(a);
        return a;
    }

    static World.DebrisPose D(int oid, double fx, double fy, double roof, double half)
        => new() { Oid = oid, Fx = fx, Fy = fy, Roof = roof, Half = half };

    // ---- Канал: снимок замена, bump при изменении, НЕТ bump при идентичном ----

    [Fact]
    public void SetDebrisPoses_Snapshot_Bump_OnlyOnChange()
    {
        var w = W();
        w.SetDebrisPoses(new[] { D(1, 10.5, 8.0, 0.25, 0.3) });
        int v1 = w.NavVersion;
        w.SetDebrisPoses(new[] { D(1, 10.5, 8.0, 0.25, 0.3) }); // идентичный снимок (JS шлёт полные)
        Assert.Equal(v1, w.NavVersion);
        w.SetDebrisPoses(new[] { D(1, 11.2, 8.0, 0.25, 0.3) }); // тело укатилось
        Assert.True(w.NavVersion > v1);
        w.SetDebrisPoses(System.Array.Empty<World.DebrisPose>());
        Assert.Null(w.DebrisBodyAt(11.2, 8.0, 0.0)); // удалённые исчезают
    }

    [Fact]
    public void Debris_Is_Not_Surface_GroundZ_Untouched()
    {
        var w = W();
        w.SetDebrisPoses(new[] { D(1, 10.5, 8.0, 0.4, 0.35) });
        Assert.Equal(World.FootLift(w.Get(10, 8)), w.GroundZ(10.5, 8.0));
        Assert.Equal(World.FootLift(w.Get(10, 8)), w.GroundZ(10.5, 8.0));
    }

    // ---- Посадка: крупный — диск, мелочь — мусор ----

    [Fact]
    public void Zone_Large_Debris_Blocks_Point_Small_Does_Not()
    {
        var w = W();
        w.SetDebrisPoses(new[] { D(1, 10.5, 8.0, 0.25, 0.3) });
        var a = Hero(w);
        var z = w.MoveZoneMicro(8.0, 8.0, 4.0, a, withLoops: false);
        // Ни один достижимый узел не внутри диска крупного обломка.
        foreach (var kv in z.Cost)
        {
            double bx = z.Disc.BoardOf(kv.Key.Kx), by = z.Disc.BoardOf(kv.Key.Ky);
            double dx = bx - 10.5, dy = by - 8.0;
            Assert.False(dx * dx + dy * dy < 0.09, $"узел ({bx:F2},{by:F2}) в диске обломка");
        }
        Assert.False(z.CanLand(10.5, 8.0, w, a), "точка крупного обломка");
        Assert.True(z.CanLand(11.3, 8.4, w, a), "рядом с обломком — посадка");
        // Контур: дырка в точке тела (правило = визуал).
        Assert.Contains(z.Holes, h => Math.Abs(h.X - 10.5) < 1e-9 && Math.Abs(h.Y - 8.0) < 1e-9 && h.R >= 0.3);

        // Мелочь (0.12 < порога 0.15) — мусор: блокирует только ядро-снапшот... нет: ничего.
        var w2 = W();
        w2.SetDebrisPoses(new[] { D(2, 10.5, 8.0, 0.12, 0.12) });
        var a2 = Hero(w2);
        var z2 = w2.MoveZoneMicro(8.0, 8.0, 4.0, a2, withLoops: false);
        Assert.True(z2.CanLand(10.5, 8.0, w2, a2), "мелкий обломок не блокирует посадку");
        Assert.DoesNotContain(z2.Holes, h => Math.Abs(h.X - 10.5) < 1e-9);
    }

    [Fact]
    public void Debris_OnRoof_DoesNot_Pierce_Contour_AtFloorStart()
    {
        var w = W();
        w.SetDebrisPoses(new[] { D(1, 9.0, 6.0, 1.45, 0.35) }); // center 1.1 — вне шагового домена от пола
        var a = Hero(w); // герой на полу (8,8)
        var z = w.MoveZoneMicro(8.0, 8.0, 4.0, a, withLoops: false);
        // center 1.1 vs старт 0: > PointOccZ 0.55 — обломок НЕ блокирует уровень
        // старта → дырки нет (2D-дырка на полу не вырезает точки над обломком).
        Assert.DoesNotContain(z.Holes, h => Math.Abs(h.X - 9.0) < 1e-9 && Math.Abs(h.Y - 6.0) < 1e-9);
    }

    // ---- Полёт: крупный останавливает + факт урона ----

    [Fact]
    public void Knockback_Stops_On_Large_Debris_With_Damage_Fact()
    {
        var w = W();
        w.SetDebrisPoses(new[] { D(1, 9.9, 8.0, 0.3, 0.35) });
        var a = Hero(w);
        a.Z = World.FootLift(w.Get(8, 8));
        int hp0 = a.Hp;
        var kb = a.KnockbackResult(1, 0, 2);
        Assert.Equal("debris", kb.BlockedBy);
        Assert.True(kb.Moved && kb.Steps < 2, $"полёт остановлен раньше цели: {kb.Steps}");
        // Канал CollisionFact: вердикт ядра (порог скорости как у пропов), урон кап 1.
        var fact = w.DrainCollisions().LastOrDefault(f => f.TargetActorId == a.Id && f.BodyKind == "debris");
        Assert.NotNull(fact);
        Assert.Equal(1, fact!.DamageEstimate);
        Assert.Equal(1, fact.AppliedDamage);
        Assert.Equal(hp0 - 1, a.Hp);
    }

    [Fact]
    public void Knockback_Ignores_Small_Debris()
    {
        var w = W();
        w.SetDebrisPoses(new[] { D(1, 9.9, 8.0, 0.12, 0.12) });
        var a = Hero(w);
        a.Z = World.FootLift(w.Get(8, 8));
        int hp0 = a.Hp;
        var kb = a.KnockbackResult(1, 0, 2);
        Assert.NotEqual("debris", kb.BlockedBy);
        Assert.Equal(2.0, kb.Steps, 9); // полный полёт
        Assert.Empty(w.DrainCollisions().Where(f => f.TargetActorId == a.Id));
        Assert.Equal(hp0, a.Hp);
    }
}
