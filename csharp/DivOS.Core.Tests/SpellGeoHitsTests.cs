// =============================================================
// PR9: честная зона эффекта ВНЕ клеток (запрос юзера 2026-12-25:
// «линию до точки каста — отвязать от клеток», «зону взрыва шара — честную,
// в отрыве от клеток»).
//
// Правило = визуал: кого задело, решает геометрия, которую рисует превью:
//   шар (zone) — точка стояния актёра в 3D не дальше Radius м от точки удара;
//   луч (line, не снаряд) — точка стояния в полосе шириной 1 м от кастера
//   до конца луча (Length м в 3D).
// Клетки остаются только носителем полей/предметов.
//
// Актёр стоит в клетке floor(fx), floor(fy) (Actor.CommitBoard); клетки
// заклинаний — с центром в целой точке. Тесты подобраны так, что клеточное
// правило и геометрия расходятся.
// =============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using DivOS.Core;
using Xunit;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests
{
    public class SpellGeoHitsTests
    {
        static Actor Foe(World w, double fx, double fy)
        {
            var a = w.AddActor(ActorFactory.CreateCreature("goblin", (int)Math.Floor(fx), (int)Math.Floor(fy), new CreatureOpts { Team = "enemy" }));
            a.World = w;
            a.SetPos(fx, fy, w);
            Assert.Equal(fx, a.StandingBoard().Fx, 6);
            Assert.Equal(fy, a.StandingBoard().Fy, 6);
            a.Hp = a.MaxHp = 500;
            return a;
        }

        [Fact]
        public void Fireball_HitsByPoint_NotByCell()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            var fb = SPELLS["fireball"]; // Radius 2, удар в (10, 6)
            // Клетка (12,6): центр ровно 2 м — в клетках взрыва, но точка (12, 6.6) — 2.09 м.
            var outside = Foe(w, 12.0, 6.6);
            // Клетка (8,5): центр 2.24 м — вне клеток, но точка (8.9, 5.9) — 1.1 м.
            var inside = Foe(w, 8.9, 5.9);

            var plan = c.PlanCast(hero, fb, 10, 6, 10.0, 6.0);
            Assert.True(plan.Ok, plan.Reason);
            Assert.Contains(inside, plan.Hits);
            Assert.DoesNotContain(outside, plan.Hits);

            c.CastSpell(hero, fb, 10, 6, 10.0, 6.0);
            Assert.True(inside.Hp < 500, "внутри шара — урон");
            Assert.Equal(500, outside.Hp);
        }

        [Fact]
        public void Beam_HitsByStrip_NotByCell()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            var ice = SPELLS["iceSpear"]; // line, Length 4, из (6,6) по диагонали к (9,9)
            // Клетка (7,7) лежит на клеточной линии, но точка (7.9, 7.1) — 0.57 м от оси.
            var offAxis = Foe(w, 7.9, 7.1);
            // Клетка (7,6) — не на клеточной линии, но точка (7.3, 6.9) — 0.28 м от оси.
            var nearAxis = Foe(w, 7.3, 6.9);

            var plan = c.PlanCast(hero, ice, 9, 9, 9.0, 9.0);
            Assert.True(plan.Ok, plan.Reason);
            Assert.Contains(nearAxis, plan.Hits);
            Assert.DoesNotContain(offAxis, plan.Hits);

            c.CastSpell(hero, ice, 9, 9, 9.0, 9.0);
            Assert.True(nearAxis.Hp < 500, "в полосе луча — урон");
            Assert.Equal(500, offAxis.Hp);
        }

        [Fact]
        public void Beam_EndsAtLengthMeters()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            var ice = SPELLS["iceSpear"]; // Length 4
            var near = Foe(w, 9.7, 6.2);  // 3.7 м по оси
            var far = Foe(w, 10.3, 6.2);  // 4.3 м — за концом луча
            var plan = c.PlanCast(hero, ice, 11, 6, 11.0, 6.0);
            Assert.True(plan.Ok, plan.Reason);
            Assert.Contains(near, plan.Hits);
            Assert.DoesNotContain(far, plan.Hits);
        }
    }
}
