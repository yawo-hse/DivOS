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
            Assert.True(z.PointInZone(7.4, 7.4), "герой внутри зоны");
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
                int cx = z.Disc.CellOf(kv.Key.Kx), cy = z.Disc.CellOf(kv.Key.Ky);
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
            // Спавн теперь в центре клетки: пин к углу (7,7) — дистанции теста
            // посчитаны от угла (клик (12,7) = ровно 5 м > R = 4.72).
            hero.SetPos(7, 7, world, null);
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
        public void CanLand_EnemyBody_PointDisc_Rejected_CornerAllowed()
        {
            var world = new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe.World = world;
            var z = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            // Этап B (точечная занятость): тело врага — диск 0.35 вокруг ТОЧКИ
            // (9,6) на его высоте — и дырка контура, и занятость.
            Assert.False(z.CanLand(9.0, 6.0, world, hero), "точка врага");
            Assert.False(z.CanLand(9.25, 6.1, world, hero), "в диске врага");
            // угол клетки врага вне диска — честно доступен (ко-локация)
            Assert.True(z.CanLand(9.45, 6.45, world, hero), "угол клетки врага");
            // свободная соседняя клетка в зоне — посадка разрешена
            Assert.True(z.CanLand(9.4, 7.4, world, hero), "свободная (9,7)");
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
            Assert.False(z.CanLand(8.45, 7.45, world, hero), "угол клетки союзника"); // тайл [7.5, 8.5) — единая сетка
            Assert.True(z.CanLand(8.4, 6.4, world, hero), "свободная (8,6)");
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
        public void ClickMove_EnemyBody_Rejected_NoApSpent_CornerMoves()
        {
            var world = new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe.World = world;
            var combat = new Combat(world, new NoopUi());
            hero.Ap = 3;
            combat.ClickMoveOrAttack(hero, 9, 6, 9.0, 6.0); // тело врага — дырка/занятость
            Assert.Equal(7, hero.X);
            Assert.Equal(7, hero.Y);
            Assert.Equal(3, hero.Ap);
            combat.ClickMoveOrAttack(hero, 9, 6, 9.25, 6.1); // внутри диска врага
            Assert.Equal(7, hero.X);
            Assert.Equal(3, hero.Ap);
            combat.ClickMoveOrAttack(hero, 9, 6, 9.45, 6.45); // угол клетки врага — этап B
            Assert.Equal(9, hero.X);
            Assert.Equal(6, hero.Y);
            Assert.Equal(2, hero.Ap);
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
            combat.DoMove(hero, 5, 5, 5.0, 5.0); // точка тела врага (9.5 — угол клетки — теперь доступен)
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
            combat.ClickMoveOrAttack(hero, 9, 7, 9.4, 7.4); // дальний угол тайла 9 = [8.5, 9.5)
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
            Assert.False(z2.CanLand(9.0, 7.0, world, hero), "новая точка врага — занята (тело — диск)");
            Assert.True(z2.CanLand(9.45, 7.45, world, hero), "угол новой клетки врага — точечный диск (этап B)");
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
            Assert.False(z1.CanLand(9.0, 6.0, world, hero), "враг стоит (точка тела — диск)");
            world.RemoveActor(foe);
            var z2 = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            Assert.NotSame(z1, z2);
            Assert.True(z2.CanLand(9.0, 6.0, world, hero), "враг умер — точка тела свободна");
            Assert.True(z2.CanLand(9.45, 6.45, world, hero), "враг умер — угол клетки свободен");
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
            Assert.True(z.CanLand(7.4, 7.4, world, hero), "своя клетка");
            Assert.False(z.CanLand(9.0, 6.0, world, hero), "точка врага (тело — диск)");
            Assert.False(z.CanLand(9.25, 6.1, world, hero), "в диске врага");
            Assert.True(z.CanLand(9.45, 6.45, world, hero), "угол клетки врага — точечный диск (этап B)");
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
                var (bx, by) = z.NodeBoard(kv.Key);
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
        public void CanLand_CrateRoof_OnFoot_PadsAfford()
        {
            var world = new World(CrateAt(8, 7));
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var z = world.MoveZoneMicro(7.0, 7.0, 4.0, hero, withLoops: false);
            Assert.Contains(z.JumpCells, j => j.X == 8 && j.Y == 7);
            Assert.NotEmpty(z.LandingPads);
            // Реставрация (2026-12-24): «подойти и забраться» одним ходом —
            // крыша лазаемого ящика в walk-домене, посадка по площадке.
            Assert.True(z.CanLand(8, 7, world, hero), "центр крыши ящика — пешая посадка");
            Assert.True(z.CanLand(7.0, 8.0, world, hero), "пол рядом — пешая посадка");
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

        // ---- Шаг 3 (уровень 2 ТЗ): переключаемая дискретизация --------------
        //
        // ЭТАЛОН ДО РЕФАКТОРИНГА: дословная копия прежнего микро-алгоритма
        // (Дейкстра по узлам Mx=K+1, 3 узла/метр) до генерализации NavDisc.
        // Паритет «до/после» из ТЗ: новый код в режиме micro333 обязан давать
        // идентичные зоны (Cost, диски, дырки, площадки, прыжки) бит-в-бит.

        private sealed class RefZone
        {
            public string Type;
            public double Cx, Cy, R, Budget;
            public Dictionary<(int Mx, int My), double> Cost = new Dictionary<(int Mx, int My), double>();
            public List<(double X, double Y, double R)> Disks = new List<(double X, double Y, double R)>();
            public List<(int X, int Y)> JumpCells = new List<(int X, int Y)>();
            public List<ZoneHole> Holes = new List<ZoneHole>();
            public List<ZoneHole> LandingPads = new List<ZoneHole>();
        }

        private static (int Mx, int My) RefNearestNode(double bx, double by, int w, int h)
        {
            // Эталон обновлён осознанно (2026-12-25, «единая сетка»): узлы тайлов
            // 0..size−1 = доски [−½, size−½) → Mx ∈ [0, 3·size−1] (был [1, 3·size]).
            int mx = Math.Max(0, Math.Min(w * 3 - 1, (int)Math.Round(bx * 3) + 1));
            int my = Math.Max(0, Math.Min(h * 3 - 1, (int)Math.Round(by * 3) + 1));
            return (mx, my);
        }

        private static bool RefNodeOpen(World world, int mx, int my, Actor self)
        {
            int cx = MicroGrid.CellOfMicro(mx), cy = MicroGrid.CellOfMicro(my);
            var t = world.Get(cx, cy);
            if (t == null) return false;
            bool ownCell = cx == self.X && cy == self.Y;
            if (!ownCell && !world.CanStand(cx, cy, self)) return false;
            var occ = world.ActorAt(cx, cy);
            if (occ != null && !ReferenceEquals(occ, self)) return false;
            return true;
        }

        private static Dictionary<(int Mx, int My), double> RefDijkstra(World world, Actor self, double sfx, double sfy, double budget)
        {
            var cost = new Dictionary<(int Mx, int My), double>();
            int w = world.W, h = world.H;
            var (smx, smy) = RefNearestNode(sfx, sfy, w, h);
            if (!RefNodeOpen(world, smx, smy, self)) return cost;
            cost[(smx, smy)] = 0;
            var queue = new List<(double D, int Mx, int My)> { (0, smx, smy) };
            while (queue.Count > 0)
            {
                int bi = 0;
                for (int i = 1; i < queue.Count; i++) if (queue[i].D < queue[bi].D) bi = i;
                var cur = queue[bi];
                queue.RemoveAt(bi);
                if (cur.D > cost[(cur.Mx, cur.My)] + 1e-9) continue;
                for (int dmy = -1; dmy <= 1; dmy++)
                {
                    for (int dmx = -1; dmx <= 1; dmx++)
                    {
                        if (dmx == 0 && dmy == 0) continue;
                        int nmx = cur.Mx + dmx, nmy = cur.My + dmy;
                        if (nmx < 0 || nmy < 0 || nmx > w * 3 - 1 || nmy > h * 3 - 1) continue; // единая сетка
                        if (!RefNodeOpen(world, nmx, nmy, self)) continue;
                        if (dmx != 0 && dmy != 0)
                        {
                            if (!RefNodeOpen(world, cur.Mx + dmx, cur.My, self) || !RefNodeOpen(world, cur.Mx, cur.My + dmy, self)) continue;
                        }
                        double nd = cur.D + MicroGrid.EdgeMeters(dmx != 0 && dmy != 0);
                        if (nd > budget + 1e-9) continue;
                        if (!cost.TryGetValue((nmx, nmy), out var old) || nd < old - 1e-9)
                        {
                            cost[(nmx, nmy)] = nd;
                            queue.Add((nd, nmx, nmy));
                        }
                    }
                }
            }
            return cost;
        }

        private static RefZone RefBuildZone(World world, Actor self, double sfx, double sfy, double budget)
        {
            var z = new RefZone { Budget = budget, Cx = sfx, Cy = sfy };
            int w = world.W, h = world.H;
            var slack = RefDijkstra(world, self, sfx, sfy, budget + Navigation.Pad + 0.3);
            z.Cost = slack.Where(kv => kv.Value <= budget)
                .ToDictionary(kv => kv.Key, kv => kv.Value);
            z.R = budget + 0.72;
            for (int y = 0; y < h; y++)
            {
                for (int x = 0; x < w; x++)
                {
                    int d = Math.Max(Math.Abs(x - World.CellOfBoard(sfx)), Math.Abs(y - World.CellOfBoard(sfy)));
                    if (d < 1 || d > World.JUMP_REACH) continue;
                    if (!world.CanEnter(x, y, "jump")) continue;
                    z.JumpCells.Add((x, y));
                }
            }
            var anchors = new HashSet<(int X, int Y)>();
            foreach (var kv in slack) anchors.Add((MicroGrid.CellOfMicro(kv.Key.Mx), MicroGrid.CellOfMicro(kv.Key.My)));
            var jumpSet = new HashSet<(int X, int Y)>(z.JumpCells);
            var climbSet = new HashSet<(int X, int Y)>();
            foreach (var a in anchors)
            {
                if (world.CanWalk(a.X, a.Y)) continue;
                if (world.CanClimb(a.X, a.Y, Combat.HasStickyGloves(self))) climbSet.Add(a);
            }
            var holes = new List<ZoneHole>();
            int minX = Math.Max(0, (int)Math.Floor(sfx - budget - 1)), maxX = Math.Min(w - 1, (int)Math.Ceiling(sfx + budget + 1));
            int minY = Math.Max(0, (int)Math.Floor(sfy - budget - 1)), maxY = Math.Min(h - 1, (int)Math.Ceiling(sfy + budget + 1));
            bool circle = true;
            for (int by = minY; by <= maxY; by++)
            {
                for (int bx = minX; bx <= maxX; bx++)
                {
                    var t = world.Get(bx, by);
                    var occ = world.ActorAt(bx, by);
                    bool blocked = t == null || !world.CanStand(bx, by, self) || (occ != null && !ReferenceEquals(occ, self));
                    bool enemy = occ != null && !ReferenceEquals(occ, self);
                    double eu = Math.Sqrt((bx - sfx) * (bx - sfx) + (by - sfy) * (by - sfy));
                    if (!blocked)
                    {
                        if (climbSet.Contains((bx, by)) && t.Tile != null)
                        {
                            holes.Add(ZoneHole.ForCell(t, bx, by, false, false));
                            z.LandingPads.Add(ZoneHole.ForPlatform(t.Tile, bx, by));
                            if (eu <= budget + 1.2) circle = false;
                            continue;
                        }
                        bool reachable = anchors.Contains((bx, by)) || jumpSet.Contains((bx, by));
                        if (!reachable && eu <= budget + Navigation.Pad)
                        {
                            holes.Add(ZoneHole.ForCell(t, bx, by, false, true));
                            circle = false;
                        }
                        continue;
                    }
                    holes.Add(ZoneHole.ForCell(t, bx, by, enemy, false));
                    if (eu <= budget + 1.2) circle = false;
                }
            }
            var heroTile = world.Get(self.X, self.Y);
            if (heroTile?.Tile?.Solid == true) circle = false;
            else if (!world.CanWalk(self.X, self.Y)) circle = false;
            else if (self.Z > Scale.FLOOR_TOP_M + 0.12) circle = false;
            else if (Math.Abs(sfx - self.X) > 0.05 || Math.Abs(sfy - self.Y) > 0.05) circle = false;
            else if (climbSet.Count > 0) circle = false;

            if (circle)
            {
                z.Type = "circle";
                z.Cx = self.X;
                z.Cy = self.Y;
                z.Disks.Add((sfx, sfy, budget + Navigation.Pad));
                return z;
            }
            z.Type = "poly";
            foreach (var kv in z.Cost)
            {
                double bx = MicroGrid.BoardFromMicro(kv.Key.Mx), by = MicroGrid.BoardFromMicro(kv.Key.My);
                z.Disks.Add((bx, by, budget - kv.Value + Navigation.Pad));
            }
            // Эталон обновлён осознанно (2026-12-25, решение юзера): прыжковые
            // клетки больше не дают кругов поля ходьбы — только площадки.
            foreach (var j in z.JumpCells)
            {
                var jt = world.Get(j.X, j.Y);
                if (jt?.Tile != null && jt.Tile.Jumpable)
                    z.LandingPads.Add(ZoneHole.ForPlatform(jt.Tile, j.X, j.Y));
            }
            z.Holes = holes;
            return z;
        }

        private static void AssertSameZone(RefZone want, Navigation.MicroZone got, string tag)
        {
            Assert.True(want.Type == got.Type, $"{tag}: Type {want.Type} != {got.Type}");
            Assert.True(Near(want.Cx, got.Cx) && Near(want.Cy, got.Cy) && Near(want.R, got.R), $"{tag}: круг центра/радиуса");
            // Cost: ключи эталона Mx=K+1 → K; значения бит-в-бит
            Assert.Equal(want.Cost.Count, got.Cost.Count);
            foreach (var kv in want.Cost)
            {
                Assert.True(got.Cost.TryGetValue((kv.Key.Mx - 1, kv.Key.My - 1), out var v),
                    $"{tag}: узел {kv.Key} отсутствует в новой зоне");
                Assert.True(kv.Value == v, $"{tag}: cost {kv.Key}: {kv.Value} != {v}");
            }
            // диски: та же последовательность (порядок итерации Cost сохранён)
            Assert.Equal(want.Disks.Count, got.Disks.Count);
            for (int i = 0; i < want.Disks.Count; i++)
            {
                var a = want.Disks[i]; var b = got.Disks[i];
                Assert.True(a.X == b.X && a.Y == b.Y && a.R == b.R,
                    $"{tag}: диск {i}: ({a.X},{a.Y},{a.R}) != ({b.X},{b.Y},{b.R})");
            }
            Assert.Equal(want.JumpCells.Count, got.JumpCells.Count);
            for (int i = 0; i < want.JumpCells.Count; i++)
                Assert.True(want.JumpCells[i] == got.JumpCells[i], $"{tag}: jump {i}");
            Assert.Equal(want.Holes.Count, got.Holes.Count);
            for (int i = 0; i < want.Holes.Count; i++)
            {
                var a = want.Holes[i]; var b = got.Holes[i];
                Assert.True(a.X == b.X && a.Y == b.Y && a.R == b.R
                    && a.Kind == b.Kind && a.HalfW == b.HalfW && a.HalfH == b.HalfH && a.CornerR == b.CornerR,
                    $"{tag}: дырка {i} ({a.X},{a.Y},{a.Kind}) != ({b.X},{b.Y},{b.Kind})");
            }
            Assert.Equal(want.LandingPads.Count, got.LandingPads.Count);
        }

        public static IEnumerable<object[]> ZoneParityCases()
        {
            // Этап B (точечный нав-граф) изменил ПРАВИЛА: Z-домен рёбер (верха
            // объектов больше не walk-узлы), диски врагов по точке, тела пропов —
            // истина поверхности. Замороженный доэтапный эталон (RefBuildZone)
            // валиден только там, где правила не менялись: открытое поле без
            // врагов/пропов. Новые семантики стен/ящиков/врагов покрыты
            // NavPointTests и Dense025-тестами (решётки 3×3 и 0.25 живут в одних
            // правилах — см. NodeOpen/Dijkstra).
            yield return new object[] { "open", 7.0, 7.0, 4.0 };
        }

        [Theory]
        [MemberData(nameof(ZoneParityCases))]
        public void NavDisc_Micro333_ParityWithPreRefactorZone(string map, double sfx, double sfy, double budget)
        {
            var world = map == "open" ? new World(Open14())
                : map == "crate" ? new World(CrateAt(9, 4))
                : new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", World.CellOfBoard(sfx), World.CellOfBoard(sfy)));
            hero.World = world;
            if (map != "open")
            {
                var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
                foe.World = world;
            }
            var want = RefBuildZone(world, hero, sfx, sfy, budget);
            var got = world.MoveZoneMicro(sfx, sfy, budget, hero, withLoops: false);
            Assert.Equal(Navigation.NavDisc.Micro333.Id, got.Disc.Id);
            AssertSameZone(want, got, $"{map}@({sfx},{sfy}) b={budget}");
        }

        [Fact]
        public void NavDisc_SwitchBumpsVersion_AndRebuildsZone()
        {
            var world = new World(Wall14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var z1 = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            int v1 = world.NavVersion;
            world.SetNavDisc(Navigation.NavDisc.Dense025);
            Assert.True(world.NavVersion > v1, "смена дискретизации бампает NavVersion");
            var z2 = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            Assert.NotSame(z1, z2);
            Assert.Equal(Navigation.NavDisc.Dense025.Id, z2.Disc.Id);
            // повторное чтение — из кеша, тот же экземпляр
            Assert.Same(z2, world.MoveZoneMicro(7.0, 7.0, 4.0, hero));
        }

        [Fact]
        public void Dense025_OpenField_ZoneIsCircle()
        {
            var world = new World(Open14());
            world.SetNavDisc(Navigation.NavDisc.Dense025);
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var z = world.MoveZoneMicro(7.0, 7.0, 4.0, hero);
            Assert.Equal("circle", z.Type);
            Assert.True(z.CanLand(8.6, 7.4, world, hero), "точка в круге открытом поле");
            Assert.False(z.CanLand(11.9, 7.0, world, hero), "за кругом");
        }

        [Fact]
        public void Dense025_WallZone_LatticeDisks_RuleHolds()
        {
            var world = new World(Wall14());
            world.SetNavDisc(Navigation.NavDisc.Dense025);
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe.World = world;
            var z = world.MoveZoneMicro(7.0, 7.0, 4.0, hero, withLoops: false);
            Assert.Equal("poly", z.Type);
            // все узловые диски сидят на решётке 0.25 м
            foreach (var d in z.Disks)
            {
                double rx = d.X * 4, ry = d.Y * 4;
                Assert.True(Math.Abs(rx - Math.Round(rx)) < 1e-9 && Math.Abs(ry - Math.Round(ry)) < 1e-9,
                    $"диск ({d.X},{d.Y}) вне решётки 0.25");
            }
            // стоимости в пределах бюджета; старт — cost 0 в ближайшем узле
            Assert.All(z.Cost.Values, c => Assert.True(c <= 4.0 + 1e-9));
            Assert.Equal(0.0, z.Cost[(28, 28)]); // 7.0*4 = 28
            // правило: герой садится рядом со стеной (открытая клетка, вне
            // силуэтов дырок соседних стен), в клетку врага — нет (углы тоже);
            // точка внутри силуэта дырки стены (6,5) — посадки нет
            Assert.True(z.CanLand(7.0, 4.2, world, hero), "у стены посадка (клетка (7,4); тайл y [3.5, 4.5) — единая сетка)");
            Assert.False(z.CanLand(9.0, 6.0, world, hero), "точка врага");
            Assert.False(z.CanLand(9.25, 6.1, world, hero), "в диске врага");
            Assert.True(z.CanLand(9.45, 6.45, world, hero), "угол клетки врага — точечный диск (этап B)"); // тайл 9 = [8.5, 9.5) — единая сетка
            Assert.False(z.CanLand(6.2, 5.2, world, hero), "в силуэте дырки стены (6,5)");
            // прореженные дискиdense-зоны: объединение = полному (тот же инвариант)
            var pruned = z.PrunedDisks();
            Assert.True(pruned.Count > 0 && pruned.Count < z.Disks.Count, "внутренние диски прорежены");
            var samples = new List<(double X, double Y)>();
            foreach (var kv in z.Cost)
            {
                var (bx, by) = z.NodeBoard(kv.Key);
                samples.Add((bx, by));
                samples.Add((bx + 0.24, by + 0.24));
                samples.Add((bx - 0.24, by - 0.24));
            }
            foreach (var (px, py) in samples)
                Assert.True(Combat.ZoneFieldAllows(z.Disks, px, py) == Combat.ZoneFieldAllows(pruned, px, py),
                    $"({px},{py}): объединение прореженных != полному");
        }

        private static bool Near(double a, double b, double eps = 1e-6) => Math.Abs(a - b) < eps;
    }
}
