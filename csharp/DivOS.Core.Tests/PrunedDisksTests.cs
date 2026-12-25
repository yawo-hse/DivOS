// =============================================================
// MicroZone.PrunedDisks — инвариант «объединение прореженных = полному».
//
// Баг (найден в разборе пакета PR, 2026-12): условие избыточности было
// `dist + dj.R >= di.R && dj.R > di.R` — оно истинно для ЛЮБОГО меньшего
// диска, даже далёкого. Вложенность di ⊆ dj — это `dist + di.R <= dj.R`.
// При бюджете героя 4 м этого не видно: все узловые диски Дейкстры лежат в
// стартовом (стоимость ≥ евклида), прыжковые диски (R = Pad) на Chebyshev ≤ 2
// тоже. При малом бюджете (статус «slow»: 4·0.6 → 2 м) прыжковые диски
// выходят за стартовый — C# (FieldAllows по полному набору) их разрешает,
// а DTO/контур клиента (прореженный набор) их терял: правило ≠ визуал.
// =============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests
{
    public class PrunedDisksTests
    {
        private static string[] Open14()
        {
            var rows = new List<string> { "11111111111111" };
            for (int y = 1; y < 13; y++) rows.Add("1............1");
            rows.Add("11111111111111");
            return rows.ToArray();
        }

        // стены: (6,5), (7,5), (9,9) — как Wall14 в NavigationTests
        private static string[] Wall14()
        {
            var rows = Open14().Select(r => r.ToCharArray()).ToArray();
            rows[5][6] = '1'; rows[5][7] = '1'; rows[9][9] = '1';
            return rows.Select(r => new string(r)).ToArray();
        }

        private static string[] CrateAt(int cx, int cy)
        {
            var rows = Open14().Select(r => r.ToCharArray()).ToArray();
            rows[cy][cx] = 'c';
            return rows.Select(r => new string(r)).ToArray();
        }

        private static Navigation.MicroZone Zone(string[] map, double budget, bool foe = false)
        {
            var world = new World(map);
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            if (foe) { var f = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6)); f.World = world; }
            return world.MoveZoneMicro(7.0, 7.0, budget, hero, withLoops: false);
        }

        /// <summary>Эталон: честная вложенность, O(n²), равные — первый по индексу.</summary>
        private static List<(double X, double Y, double R)> RefPrune(List<(double X, double Y, double R)> d)
        {
            var res = new List<(double X, double Y, double R)>();
            for (int i = 0; i < d.Count; i++)
            {
                bool red = false;
                for (int j = 0; j < d.Count && !red; j++)
                {
                    if (j == i) continue;
                    double dist = Math.Sqrt((d[i].X - d[j].X) * (d[i].X - d[j].X) + (d[i].Y - d[j].Y) * (d[i].Y - d[j].Y));
                    bool iInJ = dist + d[i].R <= d[j].R + 1e-9;
                    bool jInI = dist + d[j].R <= d[i].R + 1e-9;
                    if (iInJ && (!jInI || j < i)) red = true;
                }
                if (!red) res.Add(d[i]);
            }
            return res;
        }

        /// <summary>Прежний (ошибочный) алгоритм — только для замера «до».</summary>
        private static List<(double X, double Y, double R)> OldPrune(List<(double X, double Y, double R)> d)
        {
            var res = new List<(double X, double Y, double R)>();
            for (int i = 0; i < d.Count; i++)
            {
                bool red = false;
                for (int j = 0; j < d.Count && !red; j++)
                {
                    if (j == i) continue;
                    double dist = Math.Sqrt((d[i].X - d[j].X) * (d[i].X - d[j].X) + (d[i].Y - d[j].Y) * (d[i].Y - d[j].Y));
                    if (dist + d[j].R >= d[i].R - 1e-9 && (d[j].R > d[i].R + 1e-9 || j < i)) red = true;
                }
                if (!red) res.Add(d[i]);
            }
            return res;
        }

        private static IEnumerable<(double X, double Y)> Samples(Navigation.MicroZone z)
        {
            // центры ВСЕХ дисков (внутри полного объединения с запасом R > 0)
            // + сетка 0.1 по ограничивающему квадрату
            foreach (var d in z.Disks) yield return (d.X, d.Y);
            double minX = z.Disks.Min(d => d.X - d.R), maxX = z.Disks.Max(d => d.X + d.R);
            double minY = z.Disks.Min(d => d.Y - d.R), maxY = z.Disks.Max(d => d.Y + d.R);
            for (double y = minY; y <= maxY; y += 0.1)
                for (double x = minX; x <= maxX; x += 0.1)
                    yield return (x, y);
        }

        private static void AssertUnionEqual(Navigation.MicroZone z, string label)
        {
            var pruned = z.PrunedDisks();
            foreach (var (px, py) in Samples(z))
            {
                bool full = Combat.ZoneFieldAllows(z.Disks, px, py);
                bool cut = Combat.ZoneFieldAllows(pruned, px, py);
                Assert.True(full == cut, $"{label}: ({px:F2},{py:F2}) full={full} pruned={cut}; дисков {z.Disks.Count}→{pruned.Count}");
            }
        }

        [Fact]
        public void PrunedDisks_KeepsSmallerDiskNotInsideLarger()
        {
            var z = new Navigation.MicroZone();
            z.Disks.Add((0.0, 0.0, 3.0));
            z.Disks.Add((5.0, 0.0, 1.0)); // меньше, но НЕ внутри первого
            z.Disks.Add((1.0, 0.0, 1.0)); // внутри первого (1 + 1 ≤ 3)
            var pruned = z.PrunedDisks();
            Assert.Equal(2, pruned.Count);
            Assert.Contains(pruned, d => d.X == 5.0 && d.R == 1.0);
            Assert.True(Combat.ZoneFieldAllows(pruned, 5.0, 0.0));
        }

        [Fact]
        public void PrunedDisks_TouchingInsideBoundary_Removed_PartialOverlap_Kept()
        {
            var z = new Navigation.MicroZone();
            z.Disks.Add((0.0, 0.0, 2.0));
            z.Disks.Add((1.5, 0.0, 0.5)); // касается изнутри: 1.5 + 0.5 = 2
            z.Disks.Add((1.8, 0.0, 0.5)); // вылезает на 0.3
            var pruned = z.PrunedDisks();
            Assert.Equal(2, pruned.Count);
            Assert.DoesNotContain(pruned, d => d.X == 1.5);
            Assert.Contains(pruned, d => d.X == 1.8);
        }

        [Theory]
        [InlineData("open", 1.0)]
        [InlineData("open", 2.0)]   // slow: MovePerAp 4·0.6 → 2
        [InlineData("open", 4.0)]
        [InlineData("wall", 2.0)]
        [InlineData("wall", 4.0)]
        [InlineData("crate", 1.0)]
        [InlineData("crate", 2.0)]
        [InlineData("crate", 4.0)]
        public void PrunedDisks_UnionEqualsFull_AllBudgets(string map, double budget)
        {
            var z = map == "open" ? Zone(Open14(), budget)
                  : map == "wall" ? Zone(Wall14(), budget, foe: true)
                  : Zone(CrateAt(8, 7), budget);
            AssertUnionEqual(z, $"{map} b={budget}");
            Assert.Equal(RefPrune(z.Disks).Count, z.PrunedDisks().Count);
        }

        [Fact]
        public void PrunedDisks_PayloadReport()
        {
            // Замер payload DTO (MoveZoneDisks, camelCase как JSInterop):
            // полный набор / прореженный. Числа уходят в описание PR.
            var web = new JsonSerializerOptions(JsonSerializerDefaults.Web);
            int Bytes(List<(double X, double Y, double R)> d) =>
                JsonSerializer.Serialize(d.Select(x => new { x = x.X, y = x.Y, r = x.R }), web).Length;
            var rows = new List<string>();
            foreach (var (name, map, foe) in new[] { ("open", Open14(), false), ("wall", Wall14(), true), ("crate", CrateAt(8, 7), false) })
                foreach (var b in new[] { 1.0, 2.0, 4.0 })
                {
                    var z = Zone(map, b, foe);
                    var p = z.PrunedDisks();
                    var o = OldPrune(z.Disks);
                    rows.Add($"{name} b={b}: full {z.Disks.Count}/{Bytes(z.Disks)}B old {o.Count}/{Bytes(o)}B new {p.Count}/{Bytes(p)}B");
                }
            Assert.Fail("PAYLOAD R = " + string.Join(" | ", rows));
        }
    }
}
