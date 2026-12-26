// =============================================================
// PR10: снаряды и касты честно (бэклог после PR9).
//  • Снаряд (огненный шар, нож) останавливает ТЕЛО актёра — диск
//    World.PointOccR (0.35 м, тот же, что у занятости в навигации) вокруг
//    точки стояния, — а не клетка, в которой актёр числится. Стены/завеса —
//    по честному входу траектории в клетку.
//  • DM кастует от дробной точки (клетка — центр в целой точке).
//  • Дальнобойный ИИ: Reach — метры (евклид), а не Chebyshev-клетки —
//    чернокнижник (Reach 5) больше не встаёт по диагонали в 7 м, за
//    дальностью огненного шара (6 м).
// =============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using DivOS.Core;
using Xunit;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests
{
    public class ProjectileBodyTests
    {
        static Actor Foe(World w, double fx, double fy, string kind = "goblin")
        {
            var a = w.AddActor(ActorFactory.CreateCreature(kind, World.CellOfBoard(fx), World.CellOfBoard(fy), new CreatureOpts { Team = "enemy" }));
            a.World = w;
            a.SetPos(fx, fy, w);
            Assert.Equal(fx, a.StandingBoard().Fx, 6);
            Assert.Equal(fy, a.StandingBoard().Fy, 6);
            a.Hp = a.MaxHp = 500;
            return a;
        }

        [Fact]
        public void Knife_FliesPastBodyOffTrajectory_HitsNext()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            // Клетка (9,6) на пути, но тело в (9.0, 6.45) — 0.45 м от траектории y = 6
            // (единая сетка: тайл 6 по y = [5.5, 6.5)).
            var aside = Foe(w, 9.0, 6.45);
            var behind = Foe(w, 10.0, 6.0);
            var knife = SPELLS["throwingKnife"];
            var plan = c.PlanCast(hero, knife, 11, 6, 11.0, 6.0);
            Assert.True(plan.Ok, plan.Reason);
            Assert.Equal(new[] { behind }, plan.Hits.ToArray());
            c.CastSpell(hero, knife, 11, 6, 11.0, 6.0);
            Assert.Equal(500, aside.Hp);
            Assert.True(behind.Hp < 500);
        }

        [Fact]
        public void Fireball_FliesPastBodyOffTrajectory()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            Foe(w, 8.0, 6.45); // клетка (8,6) на пути, тело в стороне
            var plan = c.PlanCast(hero, SPELLS["fireball"], 11, 6, 11.0, 6.0);
            Assert.True(plan.Ok, plan.Reason);
            Assert.Equal(11, plan.ImpactX);
            Assert.Equal(11.0, plan.Geo.X0, 6);
        }

        [Fact]
        public void Fireball_ExplodesAtBodyEdge()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            var foe = Foe(w, 9.0, 6.1);
            var plan = c.PlanCast(hero, SPELLS["fireball"], 11, 6, 11.0, 6.0);
            Assert.True(plan.Ok, plan.Reason);
            // Траектория y = 6 входит в диск 0.35 вокруг (9, 6.1) при x = 9 − √(0.35² − 0.1²).
            Assert.Equal(9 - Math.Sqrt(0.35 * 0.35 - 0.01), plan.Geo.X0, 6);
            Assert.Equal(6.0, plan.Geo.Y0, 6);
            Assert.Contains(foe, plan.Hits);
        }

        [Fact]
        public void Projectile_GrazingWallCorner_DoesNotStop()
        {
            // Диагональ (6,6) → (8,4) лишь касается угла стен (7,6) и (6,5) — пролетает (как Брезенхэм).
            var (_, hero, c, _) = SpellShapeTests.Scene((7, 6), (6, 5));
            var plan = c.PlanCast(hero, SPELLS["fireball"], 8, 4);
            Assert.True(plan.Ok, plan.Reason);
            Assert.Equal(8.0, plan.Geo.X0, 6);
            Assert.Equal(4.0, plan.Geo.Y0, 6);
        }

        [Fact]
        public async Task DM_Cast_FromFractionalPoint()
        {
            var (w, hero, c, ui) = SpellShapeTests.Scene();
            var warlock = Foe(w, 12.0, 6.0, "mage_foe");
            warlock.Mp = 99;
            // (9.0, 7.2): 1.84 м от точки (7.6, 6) — в шаре; 2.33 м от центра клетки (7, 6) — вне.
            var victim = Foe(w, 9.0, 7.2);
            var dm = new DM(w, c, ui);
            await dm.ApplyActions(new List<DMAction> { new DMAction { Who = warlock.Id, Type = "cast", Spell = "fireball", X = 7.6, Y = 6.0 } }, hero);
            Assert.True(victim.Hp < 500, "шар взорвался в точке DM (7.6, 6), а не в центре клетки (7, 6)");
        }

        [Fact]
        public void RangedAi_ReachIsMeters_WarlockStaysInFireballRange()
        {
            var (w, hero, _, _) = SpellShapeTests.Scene();
            var warlock = Foe(w, 11.0, 11.0, "mage_foe"); // Reach 5; до героя 7.07 м по диагонали (Chebyshev 5)
            var pick = Navigation.PickMoveToward(w, warlock, hero.PosFx, hero.PosFy, warlock.Reach);
            Assert.NotNull(pick);
            double d = Math.Sqrt(Math.Pow(pick.Value.Fx - hero.PosFx, 2) + Math.Pow(pick.Value.Fy - hero.PosFy, 2));
            Assert.True(d <= warlock.Reach + 1e-6, $"встал в {d:F2} м > Reach {warlock.Reach} м");
            Assert.True(d <= SPELLS["fireball"].Range, "огненный шар достаёт");
        }
    }
}
