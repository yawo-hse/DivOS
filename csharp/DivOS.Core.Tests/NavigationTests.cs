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
            // дырки сидят на центре тайла (целое), там же модель. Угол +0.5 — не центр.
            Assert.False(PointInLoops(z.Loops, 6, 5), "стена (6,5) — дырка");
            Assert.False(PointInLoops(z.Loops, 9, 9), "стена (9,9) — дырка");
            Assert.False(PointInLoops(z.Loops, 9, 6), "враг (9,6) — дырка");
            Assert.False(PointInLoops(z.Loops, 5, 8), "враг (5,8) — дырка");
            Assert.Contains(z.Holes, h => Near(h.X, foe1.X) && Near(h.Y, foe1.Y));
            Assert.Contains(z.Holes, h => Near(h.X, 6) && Near(h.Y, 5));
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
            Assert.False(z.PointInZone(11, 7), "за стеной зоны быть не должно");
            Assert.True(z.PointInZone(8, 7), "перед стеной — в зоне");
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

        // ---- Шаги 0/1 плана nav-refactor-plan.md: занятость и один валидатор ----

        [Fact]
        public void CanLand_EnemyCell_Rejected_EvenAtCorner()
        {
            var world = new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe.World = world;
            var z = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            // центр клетки врага — и дырка, и занятость
            Assert.False(z.CanLand(9.5, 6.5, world, hero), "центр клетки врага");
            // угол клетки врага в кольце утечки дырки (HoleR 0.62 < расстояние
            // до угла 0.68–0.707 < полудиагональ): диски зоны накрывают, поле
            // дисков пропускает — занятость в CanLand отсекает
            Assert.False(z.CanLand(9.98, 6.98, world, hero), "угол клетки врага");
            // свободная соседняя клетка в зоне — посадка разрешена
            Assert.True(z.CanLand(9.9, 7.9, world, hero), "свободная (9,7)");
        }

        [Fact]
        public void CanLand_CellOccupiedByAnyActor_Rejected()
        {
            var world = new World(Open14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var buddy = world.AddActor(ActorFactory.CreateHero("warrior", 8, 7));
            buddy.World = world;
            var z = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            Assert.False(z.CanLand(8.98, 7.98, world, hero), "угол клетки союзника");
            Assert.True(z.CanLand(8.9, 6.9, world, hero), "свободная (8,6)");
        }

        [Fact]
        public void MoveToMicro_IntoOccupiedCell_IsNoOp()
        {
            var world = new World(Open14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 5, 5));
            foe.World = world;
            double mx0 = hero.Mx, my0 = hero.My;
            int x0 = hero.X, y0 = hero.Y;
            // прямой вызов (kernel-guard в MoveToMicro): позиция не меняется
            hero.MoveToMicro(5 * MicroGrid.MICRO + 1.0, 5 * MicroGrid.MICRO + 1.0, world, null);
            Assert.Equal(x0, hero.X);
            Assert.Equal(y0, hero.Y);
            Assert.Equal(mx0, hero.Mx);
            Assert.Equal(my0, hero.My);
        }

        [Fact]
        public void ClickMove_EnemyCellBeyondReach_Rejected_NoApSpent()
        {
            var world = new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe.World = world;
            var combat = new Combat(world, new NoopUi());
            hero.Ap = 3;
            combat.ClickMoveOrAttack(hero, 9, 6, 9.98, 6.98); // угол клетки врага — кольцо утечки дырки
            Assert.Equal(7, hero.X);
            Assert.Equal(7, hero.Y);
            Assert.Equal(3, hero.Ap);
            combat.ClickMoveOrAttack(hero, 9, 6, 9.5, 6.5); // центр клетки врага
            Assert.Equal(7, hero.X);
            Assert.Equal(3, hero.Ap);
        }

        [Fact]
        public void DoMove_IntoOccupiedCell_Rejected()
        {
            var world = new World(Open14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 5, 5));
            foe.World = world;
            var combat = new Combat(world, new NoopUi());
            hero.Ap = 3;
            combat.DoMove(hero, 5, 5, 5.5, 5.5);
            Assert.Equal(7, hero.X);
            Assert.Equal(7, hero.Y);
            Assert.Equal(3, hero.Ap);
        }

        [Fact]
        public void ClickMove_FreeCellInsideZone_Moves_EvenAtEdge()
        {
            // Регресс шага 1: клик у дальнего края клетки внутри зоны (вдоль
            // нарисованной линии) ходит. Проверка длины клеточного пути удалена —
            // единственное правило посадки = CanLand.
            var world = new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe.World = world;
            var combat = new Combat(world, new NoopUi());
            hero.Ap = 3;
            combat.ClickMoveOrAttack(hero, 9, 7, 9.9, 7.9);
            Assert.Equal(9, hero.X);
            Assert.Equal(7, hero.Y);
            Assert.Equal(2, hero.Ap);
        }

        // ---- Шаг 2 плана nav-refactor-plan.md: кеш зоны (фикс зависания) ----

        [Fact]
        public void ZoneCache_SameInstance_WhileWorldUnchanged()
        {
            var world = new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var v0 = world.NavVersion;
            var z1 = world.MoveZoneMicro(7.0, 7.0, 4.0, hero, withLoops: false);
            var z2 = world.MoveZoneMicro(7.0, 7.0, 4.0, hero, withLoops: true);
            // кеш возвращает ТОТ ЖЕ объект: контур достроен лениво, не пересобран
            Assert.Same(z1, z2);
            Assert.True(z1.LoopsBuilt, "полигон достроен лениво");
            Assert.True(z1.Loops.Count > 0, "на карте Wall14 зона — полигон");
            var loopsRef = z1.Loops;
            var z3 = world.MoveZoneMicro(7.0, 7.0, 4.0, hero, withLoops: true);
            Assert.Same(z1, z3);
            Assert.Same(loopsRef, z3.Loops); // растр не пересобирается
            Assert.Equal(v0, world.NavVersion); // чтения зоны мир не мутируют
        }

        [Fact]
        public void ZoneCache_Invalidated_ByHeroMove()
        {
            var world = new World(Open14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var z1 = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            hero.MoveToMicro(8 * MicroGrid.MICRO + 1, 7 * MicroGrid.MICRO + 1, world, null);
            Assert.True(world.NavVersion > 1, "движение бампает версию навигации");
            var (nx, ny) = hero.StandingBoard();
            var z2 = world.MoveZoneMicro(nx, ny, 4.0, hero);
            Assert.NotSame(z1, z2);
            Assert.True(Near(z2.Cx, nx), "новая зона от новой точки стояния");
        }

        [Fact]
        public void ZoneCache_Invalidated_ByEnemyMove()
        {
            var world = new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe.World = world;
            var z1 = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            foe.MoveToMicro(9 * MicroGrid.MICRO + 1, 7 * MicroGrid.MICRO + 1, world, null); // враг шагнул — дырки поехали
            var z2 = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            Assert.NotSame(z1, z2);
            Assert.False(z2.CanLand(9.98, 7.98, world, hero), "новая клетка врага — занята");
        }

        [Fact]
        public void ZoneCache_Invalidated_ByTileDestruction()
        {
            var world = new World(Config.STARTER_MAP);
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 4, 4));
            hero.World = world;
            var z1 = world.MoveZoneMicro(4.0, 4.0, 4.0, hero);
            // ящик (3,2) — в радиусе зоны; разрушение меняет проходимость и дырки
            Assert.True(world.DamageTile(3, 2, 999), "ящик разрушен");
            var z2 = world.MoveZoneMicro(4.0, 4.0, 4.0, hero);
            Assert.NotSame(z1, z2);
        }

        [Fact]
        public void ZoneCache_Invalidated_ByActorRemoval()
        {
            var world = new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe.World = world;
            var z1 = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            Assert.False(z1.CanLand(9.98, 6.98, world, hero), "враг стоит");
            world.RemoveActor(foe);
            var z2 = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            Assert.NotSame(z1, z2);
            Assert.True(z2.CanLand(9.98, 6.98, world, hero), "враг умер — клетка свободна");
        }

        // ---- Шаг 2 (вторая половина): hover/контур из дисков, C#-растр из живого пути уходит ----

        [Fact]
        public void Zone_NoRaster_RuleStillWorks()
        {
            var world = new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe.World = world;
            var z = world.MoveZoneMicro(7.0, 7.0, 4.0, hero, withLoops: false);
            Assert.False(z.LoopsBuilt);
            Assert.Empty(z.Loops);
            // правило (CanLand) полностью работает без растра — на нём висят
            // валидация клика и hover-паритет клиента
            Assert.True(z.CanLand(7.5, 7.5, world, hero), "своя клетка");
            Assert.False(z.CanLand(9.98, 6.98, world, hero), "угол клетки врага");
            Assert.False(z.CanLand(9.5, 6.5, world, hero), "центр клетки врага");
            Assert.True(Near(Navigation.HoleR, 0.62), "holeR уходит в DTO клиенту");
        }

        [Fact]
        public void PrunedDisks_UnionEqualsFull_AtRuleSamplePoints()
        {
            var world = new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe.World = world;
            var z = world.MoveZoneMicro(7.0, 7.0, 4.0, hero, withLoops: false);
            var pruned = z.PrunedDisks();
            Assert.True(pruned.Count > 0 && pruned.Count < z.Disks.Count, $"pruned {pruned.Count} < full {z.Disks.Count}");
            // выборка — все точки, где правило реально спрашивают: центры узлов
            // зоны и их окрестности; объединение дисков должно совпадать бит-в-бит
            var samples = new List<(double X, double Y)>();
            foreach (var kv in z.Cost)
            {
                double bx = MicroGrid.MicroToBoard(kv.Key.Mx), by = MicroGrid.MicroToBoard(kv.Key.My);
                samples.Add((bx, by));
                samples.Add((bx + 0.3, by + 0.3));
                samples.Add((bx - 0.3, by - 0.3));
            }
            foreach (var (px, py) in samples)
            {
                bool full = Combat.ZoneFieldAllows(z.Disks, px, py);
                bool cut = Combat.ZoneFieldAllows(pruned, px, py);
                Assert.True(full == cut, $"({px},{py}): full={full}, pruned={cut}");
            }
        }

        private static string[] CrateAt(int cx, int cy)
        {
            var rows = Open14().Select(r => r).ToArray();
            var line = rows[cy].ToCharArray();
            line[cx] = 'c';
            rows[cy] = new string(line);
            return rows;
        }

        [Fact]
        public void CanLand_CrateJump_CenterOnRoof_Allowed()
        {
            var world = new World(CrateAt(8, 7));
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var z = world.MoveZoneMicro(7.5, 7.5, 4.0, hero, withLoops: false);
            Assert.Contains(z.JumpCells, j => j.X == 8 && j.Y == 7);
            Assert.NotEmpty(z.LandingPads);
            Assert.True(z.CanLand(8, 7, world, hero), "центр крыши ящика — посадка для прыжка/hover");
        }

        [Fact]
        public void PrunedDisks_EqualDuplicates_KeptOnce()
        {
            // взаимное покрытие равных дисков не должно удалить оба
            var z = new Navigation.MicroZone();
            z.Disks.Add((0.0, 0.0, 1.0));
            z.Disks.Add((0.0, 0.0, 1.0));
            z.Disks.Add((0.5, 0.0, 2.0)); // покрывает оба
            var pruned = z.PrunedDisks();
            Assert.Single(pruned);
            Assert.Equal(2.0, pruned[0].R);
        }

        private static bool Near(double a, double b, double eps = 1e-6) => Math.Abs(a - b) < eps;
    }
}
