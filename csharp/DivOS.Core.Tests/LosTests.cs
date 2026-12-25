// =============================================================
// LOS v1 (сага этап 2, PR 1): линия видимости глаза↔глаза.
// Блокировка = solid-объект ВЫШЕ луча (FootLift — единая высота);
// низкие объекты (ящик/бочка) не укрытие для глаз 1.62, стены 2.8 и
// кристалл 1.8 — укрытие; стоя на объекте — видишь поверх низких;
// рельеф честный; несолидное/актёры/поля — прозрачны.
// Карта 14×14: рамка STONE, блокеры в ряду y=7 (x=9), луч (6,7)→(12,7).
// =============================================================
using System;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class LosTests
{
    static string[] MapWith(char? blocker)
    {
        var rows = new System.Collections.Generic.List<string> { "11111111111111" };
        for (int y = 1; y < 13; y++)
        {
            var row = "1............1".ToCharArray();
            if (y == 7 && blocker != null) row[9] = blocker.Value;
            rows.Add(new string(row));
        }
        rows.Add("11111111111111");
        return rows.ToArray();
    }

    static Actor At(World w, double fx, double fy, int x, int y, string tmpl = "mage")
    {
        var a = tmpl == "mage"
            ? ActorFactory.CreateHero(tmpl, x, y)
            : ActorFactory.CreateCreature(tmpl, x, y);
        a.World = w;
        w.AddActor(a);
        a.SetPos(fx, fy, w, null);
        return a;
    }

    // Герой (глаза 1.62 на полу) ↔ герой (глаза 1.62), луч по ряду y=7.
    const double EyeFloor = Scale.EYE_HEIGHT_M; // 1.62: Z пола = 0

    [Fact]
    public void Open_Field_Clear()
    {
        var w = new World(MapWith(null));
        var a = At(w, 6.0, 7.0, 6, 7);
        var b = At(w, 12.0, 7.0, 12, 7);
        Assert.True(Los.Clear(w, a, b), "открытое поле — видно");
        Assert.True(Los.Clear(w, 6.0, 7.0, EyeFloor, 12.0, 7.0, EyeFloor));
    }

    [Fact]
    public void Stone_Wall_Blocks_Floor_To_Floor()
    {
        var w = new World(MapWith('#'));
        var a = At(w, 6.0, 7.0, 6, 7);
        var b = At(w, 12.0, 7.0, 12, 7);
        Assert.False(Los.Clear(w, a, b), "стена 2.8 > глаз 1.62 — укрытие");
    }

    [Fact]
    public void Stone_Wall_Blocks_Even_From_Crate_Roof()
    {
        // Стрелок на крыше ящика (глаза 0.83 + 1.62 = 2.45) — всё ещё ниже стены.
        var rows = MapWith('#');
        var line = rows[7].ToCharArray();
        line[7] = 'c'; // ящик ПОД стрелком
        rows[7] = new string(line);
        var w = new World(rows);
        var a = At(w, 7.0, 7.0, 7, 7); // SetPos даёт Z = FootLift(ящика) = 0.83
        Assert.Equal(World.FootLift(w.Get(7, 7)), a.Z, 9);
        var b = At(w, 12.0, 7.0, 12, 7);
        Assert.False(Los.Clear(w, a, b), "глаза 2.45 < стена 2.8 — блок");
    }

    [Fact]
    public void Crate_On_Crate_Seems_Tall_But_Diagonal_Through_Gap_Works()
    {
        // Стрелок на ящике (глаза 2.45) → цель на полу: луч над бочкой (1.1) — видно.
        var rows = MapWith('b'); // бочка-блокер в (9,7)
        var line = rows[7].ToCharArray();
        line[7] = 'c'; // стрелок на ящике (7,7)
        rows[7] = new string(line);
        var w = new World(rows);
        var a = At(w, 7.0, 7.0, 7, 7);
        Assert.Equal(World.FootLift(w.Get(7, 7)), a.Z, 9);
        var b = At(w, 12.0, 7.0, 12, 7);
        Assert.True(Los.Clear(w, a, b), "с крыши ящика поверх бочки — видно (вертикальность)");
    }

    [Fact]
    public void Low_Covers_Do_Not_Block_Standing_Eyes()
    {
        // Ящик (0.83) и бочка (1.1) — ниже глаз стоящего (1.62): не укрытие.
        foreach (var blk in new[] { 'c', 'b' })
        {
            var w = new World(MapWith(blk));
            var a = At(w, 6.0, 7.0, 6, 7);
            var b = At(w, 12.0, 7.0, 12, 7);
            Assert.True(Los.Clear(w, a, b), $"{blk} — низкий объект, глаза выше");
        }
    }

    [Fact]
    public void Crystal_Blocks_Floor_Line()
    {
        // Кристалл: верх 1.8 > глаза 1.62 — укрытие.
        var w = new World(MapWith('^'));
        var a = At(w, 6.0, 7.0, 6, 7);
        var b = At(w, 12.0, 7.0, 12, 7);
        Assert.False(Los.Clear(w, a, b), "кристалл 1.8 выше глаз");
    }

    [Fact]
    public void Bush_Water_Transparent()
    {
        foreach (var blk in new[] { '*', '2' }) // куст (несолид), вода
        {
            var w = new World(MapWith(blk));
            var a = At(w, 6.0, 7.0, 6, 7);
            var b = At(w, 12.0, 7.0, 12, 7);
            Assert.True(Los.Clear(w, a, b), $"{blk} — несолидное прозрачное");
        }
    }

    [Fact]
    public void Actors_Do_Not_Block_V1()
    {
        var w = new World(MapWith(null));
        var a = At(w, 6.0, 7.0, 6, 7);
        var mid = At(w, 9.0, 7.0, 9, 7, "goblin");
        var b = At(w, 12.0, 7.0, 12, 7);
        Assert.True(Los.Clear(w, a, b), "v1: актёры прозрачны (окна реакции — позже)");
    }

    [Fact]
    public void Terrain_High_Ridge_Blocks_Low_Line()
    {
        // Хребет 2.7 м (elev '9' в ряду 7, x=9) выше глаз — честный рельеф-укрытие.
        var w = new World(MapWith(null), new[]
        {
            "00000000000000",
            "00000000000000",
            "00000000000000",
            "00000000000000",
            "00000000000000",
            "00000000000000",
            "00000000000000",
            "00000000090000", // x=9 → 2.7 м
            "00000000000000",
            "00000000000000",
            "00000000000000",
            "00000000000000",
            "00000000000000",
            "00000000000000",
        });
        var a = At(w, 6.0, 7.0, 6, 7);
        var b = At(w, 12.0, 7.0, 12, 7);
        Assert.False(Los.Clear(w, a, b), "хребет 2.7 > луч ~1.62");
    }

    [Fact]
    public void Destroyed_Tile_Transparent()
    {
        // Ящик-стена не выше глаз — не блокирует и так; проверяем разрушенную СТЕНУ:
        // STONE неразрушаем — берём кристалл (Destructible? нет). Бочка разрушаема (низкая).
        // Честный тест «разрушенное прозрачное» — клетка-объект выше луча после разрушения:
        // кристалл разрушаем? Hp 0? Проверим через DamageTile — если не разрушаем, пропускаем семантику
        // через бочку-на-бочке невозможна → тестируем API-уровень: Destroyed → skip.
        var w = new World(MapWith('^'));
        w.Get(9, 7).Destroyed = true; // имитация разрушения (API-контракт)
        var a = At(w, 6.0, 7.0, 6, 7);
        var b = At(w, 12.0, 7.0, 12, 7);
        Assert.True(Los.Clear(w, a, b), "разрушенная клетка прозрачна");
    }
}
