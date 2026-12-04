// =============================================================
// Тесты навигации уровня 3.0: микро-граф 3×3, метры пути,
// зона как полигон из Core (правило = визуал по построению).
// =============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests
{
    public class NavigationTests
    {
        private static string[] Open14()
        {
            var rows = new List<string> { "11111111111111" };
            for (int y = 1; y < 13; y++) rows.Add("1............1");
            rows.Add("11111111111111");
            return rows.ToArray();
        }

        // стены: (6,5), (7,5), (9,9); враги ставятся тестом
        private static string[] Wall14()
        {
            var grid = new List<char[]>();
            grid.Add("11111111111111".ToCharArray());
            for (int y = 1; y < 13; y++)
            {
                var row = ("1............1").ToCharArray();
                if (y == 5) { row[6] = '1'; row[7] = '1'; }
                if (y == 9) { row[9] = '1'; }
                grid.Add(row);
            }
            grid.Add("11111111111111".ToCharArray());
            return grid.Select(r => new string(r)).ToArray();
        }

        private static bool PointInLoops(List<List<(double X, double Y)>> loops, double px, double py)
        {
            int cross = 0;
            foreach (var pts in loops)
            {
                for (int i = 0; i < pts.Count; i++)
                {
                    var (x1, y1) = pts[i];
                    var (x2, y2) = pts[(i + 1) % pts.Count];
                    if ((y1 > py) != (y2 > py) && px < (x2 - x1) * (py - y1) / (y2 - y1) + x1) cross++;
                }
            }
            return cross % 2 == 1;
        }

        [Fact]
        public void OpenField_ZoneIsCircle_AtBudget()
        {
            var world = new World(Open14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var z = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            Assert.Equal("circle", z.Type);
            Assert.True(Near(z.R, 4.72), $"R = {z.R}");
            Assert.True(z.PointInZone(7.0, 10.9), "3.9 м — внутри круга");
            Assert.False(z.PointInZone(7.0, 12.2), "5.2 м — вне круга");
        }

        [Fact]
        public void WallsAndEnemies_ZoneIsPolygon_WithClosedHoles()
        {
            var world = new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe1 = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe1.World = world;
            var foe2 = world.AddActor(ActorFactory.CreateCreature("goblin", 5, 8));
            foe2.World = world;
            var z = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            Assert.Equal("poly", z.Type);
            // внешний контур + дырки: стена (6,5)-(7,5) слитно, стена (9,9), враги (9,6), (5,8)
            Assert.True(z.Loops.Count >= 4, $"контуров = {z.Loops.Count}");
            // герой внутри своей зоны
            Assert.True(z.PointInZone(7.5, 7.5), "герой внутри зоны");
            // все замкнуты (начало ≈ конец)
            foreach (var loop in z.Loops)
            {
                var a = loop[0];
                var b = loop[loop.Count - 1];
                Assert.True(Math.Sqrt(Math.Pow(a.X - b.X, 2) + Math.Pow(a.Y - b.Y, 2)) < 0.3,
                    $"незамкнутый контур: {a} → {b} ({loop.Count} точек)");
            }
            // дырки: центры препятствий вне зоны
            Assert.False(PointInLoops(z.Loops, 6.5, 5.5), "стена (6,5) — дырка");
            Assert.False(PointInLoops(z.Loops, 9.5, 9.5), "стена (9,9) — дырка");
            Assert.False(PointInLoops(z.Loops, 9.5, 6.5), "враг (9,6) — дырка");
            Assert.False(PointInLoops(z.Loops, 5.5, 8.5), "враг (5,8) — дырка");
            // правило = визуал: каждая клетка зоны (центр) внутри поля
            foreach (var kv in z.Cost)
            {
                int cx = MicroGrid.CellOfMicro(kv.Key.Mx), cy = MicroGrid.CellOfMicro(kv.Key.My);
                Assert.True(z.FieldAllows(cx + 0.5, cy + 0.5), $"клетка ({cx},{cy}) зоны вне поля");
            }
        }

        [Fact]
        public void WallLine_BlocksBehindByMeters()
        {
            // сплошная стена-колонна x=9 (ряды 2..12): за ней зоны нет
            var grid = new List<char[]> { "11111111111111".ToCharArray() };
            for (int y = 1; y < 13; y++)
            {
                var row = "1............1".ToCharArray();
                row[9] = '1';
                grid.Add(row);
            }
            grid.Add("11111111111111".ToCharArray());
            var world = new World(grid.Select(r => new string(r)).ToArray());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var z = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            Assert.False(z.PointInZone(11.5, 7.5), "за стеной зоны быть не должно");
            Assert.True(z.PointInZone(8.5, 7.5), "перед стеной — в зоне");
        }

        [Fact]
        public void ClickValidation_FarRejected_NearMoves_ByCombat()
        {
            var world = new World(Open14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var combat = new Combat(world, new NoopUi());
            hero.Ap = 3;
            combat.ClickMoveOrAttack(hero, 12, 7, 12.0, 7.0); // 5 м > R = 4.72
            Assert.Equal(7, hero.X);
            Assert.Equal(7, hero.Y);
            Assert.Equal(3, hero.Ap);
            combat.ClickMoveOrAttack(hero, 10, 7, 10.0, 7.0); // 3 м ≤ бюджет
            Assert.Equal(10, hero.X);
            Assert.Equal(7, hero.Y);
            Assert.Equal(2, hero.Ap);
        }

        private static bool Near(double a, double b, double eps = 1e-6) => Math.Abs(a - b) < eps;
    }
}
