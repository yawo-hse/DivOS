// =============================================================
// PR4: ИИ ходит микро-шагом по той же зоне, что и герой (решение юзера
// 2026-12-25: «скорость как у героя»). Бюджет = MovePerAp (МЕТРЫ за 1 AP),
// точка посадки — узел зоны с CanLand, ближайший к цели; дальнобойные
// (Reach > 1) останавливаются, как только цель в Reach (минимум ходьбы).
// Reach/Dist (клетки, Chebyshev) не меняются.
// =============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests
{
    public class EnemyMicroStepTests
    {
        private sealed class FastCombat : Combat
        {
            public FastCombat(World w, IUi ui) : base(w, ui) { }
            public override Task Wait(int ms) => Task.CompletedTask;
        }

        private static string[] Open14()
        {
            var rows = new List<string> { "11111111111111" };
            for (int y = 1; y < 13; y++) rows.Add("1............1");
            rows.Add("11111111111111");
            return rows.ToArray();
        }

        // стена-перегородка x=7, y=4..10 (проход сверху и снизу)
        private static string[] WallColumn()
        {
            var rows = Open14().Select(r => r.ToCharArray()).ToArray();
            for (int y = 4; y <= 10; y++) rows[y][7] = '1';
            return rows.Select(r => new string(r)).ToArray();
        }

        private static (World w, Combat c, Actor hero) Scene(string[] map, int hx, int hy)
        {
            var w = new World(map);
            var c = new FastCombat(w, new NoopUi());
            var hero = w.AddActor(ActorFactory.CreateHero("mage", hx, hy));
            hero.World = w;
            return (w, c, hero);
        }

        private static Actor Spawn(World w, string tpl, int x, int y, string team = null)
        {
            var a = w.AddActor(ActorFactory.CreateCreature(tpl, x, y, team != null ? new CreatureOpts { Team = team } : null));
            a.World = w;
            return a;
        }

        private static double Eu(Actor a, Actor b) =>
            Math.Sqrt((a.PosFx - b.PosFx) * (a.PosFx - b.PosFx) + (a.PosFy - b.PosFy) * (a.PosFy - b.PosFy));

        private static int Cheb(Actor a, Actor b) => Math.Max(Math.Abs(a.X - b.X), Math.Abs(a.Y - b.Y));

        [Fact]
        public async Task EnemyTurn_Goblin_CoversMovePerApMeters()
        {
            var (w, c, hero) = Scene(Open14(), 12, 7);
            var g = Spawn(w, "goblin", 4, 7);
            double before = Eu(g, hero);
            double sx = g.PosFx, sy = g.PosFy;
            await c.EnemyTurn(g);
            double moved = Math.Sqrt((g.PosFx - sx) * (g.PosFx - sx) + (g.PosFy - sy) * (g.PosFy - sy));
            Assert.True(before - Eu(g, hero) >= g.MovePerAp - 0.5,
                $"гоблин приблизился на {before - Eu(g, hero):F2} м, бюджет {g.MovePerAp} м (раньше — 1 клетка)");
            Assert.True(moved <= g.MovePerAp + 1e-6, $"сдвиг {moved:F2} м > бюджета {g.MovePerAp}");
        }

        [Fact]
        public async Task EnemyTurn_Adjacent_AttacksAndStays()
        {
            var (w, c, hero) = Scene(Open14(), 8, 7);
            var g = Spawn(w, "goblin", 7, 7);
            double fx = g.PosFx, fy = g.PosFy;
            int hp = hero.Hp;
            await c.EnemyTurn(g);
            Assert.True(hero.Hp < hp, "в упор — удар");
            Assert.Equal(fx, g.PosFx);
            Assert.Equal(fy, g.PosFy);
        }

        [Fact]
        public async Task EnemyTurn_Archer_StopsAtReach_NotMelee()
        {
            var (w, c, hero) = Scene(Open14(), 12, 7);
            var a = Spawn(w, "archer", 6, 7); // Reach 4, до цели 6 клеток
            await c.EnemyTurn(a);
            int d = Cheb(a, hero);
            Assert.True(d <= a.Reach, $"стрелок дошёл до дистанции {d} > Reach {a.Reach}");
            Assert.True(d >= a.Reach - 1, $"стрелок полез в ближний бой: дистанция {d}");
        }

        [Fact]
        public async Task EnemyTurn_AroundWall_StaysInsideOwnZone()
        {
            var (w, c, hero) = Scene(WallColumn(), 10, 7);
            var g = Spawn(w, "goblin", 5, 7);
            var z0 = w.MoveZoneMicro(g.PosFx, g.PosFy, g.MovePerAp, g, withLoops: false);
            double sx = g.PosFx, sy = g.PosFy;
            await c.EnemyTurn(g);
            Assert.True(g.PosFx != sx || g.PosFy != sy, "гоблин сдвинулся");
            Assert.False(w.IsSolid(g.X, g.Y), "не в стене");
            Assert.True(z0.Cost.Keys.Any(k =>
            {
                var (bx, by) = z0.NodeBoard(k);
                return Math.Abs(bx - g.PosFx) < 1e-6 && Math.Abs(by - g.PosFy) < 1e-6;
            }), $"точка ({g.PosFx:F2},{g.PosFy:F2}) — узел зоны хода (бюджет пути, не сквозь стену)");
        }

        [Fact]
        public void PickMoveToward_PassesCanLand_NotInActorCell_WithinBudget()
        {
            var (w, c, hero) = Scene(WallColumn(), 10, 7);
            var g = Spawn(w, "goblin", 5, 7);
            Spawn(w, "goblin", 6, 6); // сосед-союзник гоблина: его клетку не занимаем
            var pick = Navigation.PickMoveToward(w, g, hero.PosFx, hero.PosFy);
            Assert.NotNull(pick);
            var (px, py) = pick.Value;
            var z = w.MoveZoneMicro(g.PosFx, g.PosFy, g.MovePerAp, g, withLoops: false);
            Assert.True(z.CanLand(px, py, w, g), "точка проходит CanLand (LandingRules)");
            var occ = w.ActorAt(World.CellOfBoard(px), World.CellOfBoard(py));
            Assert.True(occ == null || occ == g, "не в клетке другого актёра");
            double cost = z.Cost.Where(kv => { var (bx, by) = z.NodeBoard(kv.Key); return Math.Abs(bx - px) < 1e-9 && Math.Abs(by - py) < 1e-9; })
                .Select(kv => kv.Value).DefaultIfEmpty(double.NaN).First();
            Assert.True(cost <= g.MovePerAp + 1e-9, $"стоимость пути {cost} ≤ бюджета {g.MovePerAp}");
        }

        [Fact]
        public void PickMoveToward_NoGain_ReturnsNull()
        {
            // окружён стенами (одна клетка) — двигаться некуда
            var rows = Open14().Select(r => r.ToCharArray()).ToArray();
            for (int y = 5; y <= 9; y++) for (int x = 3; x <= 7; x++) rows[y][x] = (x == 5 && y == 7) ? '.' : '1';
            var (w, c, hero) = Scene(rows.Select(r => new string(r)).ToArray(), 11, 7);
            var g = Spawn(w, "goblin", 5, 7);
            var pick = Navigation.PickMoveToward(w, g, hero.PosFx, hero.PosFy, minGain: 1.0); // сдвиг внутри своей клетки < 1 м
            Assert.Null(pick);
        }

        [Fact]
        public async Task AllyTurn_Ally_CoversMovePerApMeters()
        {
            var (w, c, hero) = Scene(Open14(), 2, 2);
            var ally = Spawn(w, "goblin", 4, 7, team: "player");
            var foe = Spawn(w, "goblin", 12, 7);
            Assert.True(ally.IsAlly);
            double before = Eu(ally, foe);
            await c.AllyTurn(ally);
            Assert.True(before - Eu(ally, foe) >= ally.MovePerAp - 0.5,
                $"союзник приблизился на {before - Eu(ally, foe):F2} м, бюджет {ally.MovePerAp} м");
        }
    }
}
