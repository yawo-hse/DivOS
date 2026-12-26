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
            var a = w.AddActor(ActorFactory.CreateCreature("goblin", World.CellOfBoard(fx), World.CellOfBoard(fy), new CreatureOpts { Team = "enemy" }));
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
            // Единая сетка: тайл c = [c−½, c+½).
            // Клетка (12,6): центр ровно 2 м — в клетках взрыва, но точка (12, 6.45) — 2.05 м.
            var outside = Foe(w, 12.0, 6.45);
            // Клетка (8,5): центр 2.24 м — вне клеток, но точка (8.45, 5.45) — 1.64 м.
            var inside = Foe(w, 8.45, 5.45);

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
            // Единая сетка: тайл c = [c−½, c+½).
            // Клетка (7,7) лежит на клеточной линии, но точка (7.45, 6.6) — 0.6 м от оси.
            var offAxis = Foe(w, 7.45, 6.6);
            // Клетка (8,7) — не на клеточной линии, но точка (7.6, 7.4) — 0.14 м от оси.
            var nearAxis = Foe(w, 7.6, 7.4);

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
            // Единая сетка: тайлы [c−½, c+½) — near (тайл 9) и far (тайл 11) в разных клетках.
            var near = Foe(w, 9.45, 6.2);  // 3.45 м по оси
            var far = Foe(w, 10.6, 6.2);   // 4.6 м — за концом луча
            var plan = c.PlanCast(hero, ice, 11, 6, 11.0, 6.0);
            Assert.True(plan.Ok, plan.Reason);
            Assert.Contains(near, plan.Hits);
            Assert.DoesNotContain(far, plan.Hits);
        }

        // ---- геометрия плана (её рисует превью: js/castZone.js spellGeoLoops) ----

        [Fact]
        public void Geo_DiskAtClickPoint()
        {
            var (_, hero, c, _) = SpellShapeTests.Scene();
            var plan = c.PlanCast(hero, SPELLS["fireball"], 10, 6, 10.2, 5.9);
            Assert.True(plan.HitsByGeo);
            Assert.Equal("disk", plan.Geo.Kind);
            Assert.Equal(10.2, plan.Geo.X0, 9);
            Assert.Equal(5.9, plan.Geo.Y0, 9);
            Assert.Equal(2.0, plan.Geo.R, 9);
            Assert.Equal(Surface.FloorTopM, plan.Geo.Z0, 9);
        }

        [Fact]
        public void Fireball_BlockedByWall_ExplodesAtEntryPoint()
        {
            var (_, hero, c, _) = SpellShapeTests.Scene((8, 6));
            var plan = c.PlanCast(hero, SPELLS["fireball"], 10, 6, 10.0, 6.0);
            Assert.True(plan.Ok, plan.Reason);
            Assert.Equal(8, plan.ImpactX);
            Assert.Equal("disk", plan.Geo.Kind);
            Assert.Equal(7.5, plan.Geo.X0, 6); // вход траектории в клетку стены
            Assert.Equal(6.0, plan.Geo.Y0, 6);
        }

        [Fact]
        public void Beam_GeoStrip_ToLength()
        {
            var (_, hero, c, _) = SpellShapeTests.Scene();
            var plan = c.PlanCast(hero, SPELLS["iceSpear"], 11, 6, 11.0, 6.0);
            Assert.Equal("strip", plan.Geo.Kind);
            Assert.Equal(6.0, plan.Geo.X0, 6);
            Assert.Equal(10.0, plan.Geo.X1, 3); // Length 4 м по ровному полу
            Assert.Equal(6.0, plan.Geo.Y1, 6);
            Assert.Equal(Combat.LineHalfWidthM, plan.Geo.R, 9);
        }

        [Fact]
        public void Knife_GeoRay_EndsAtTargetBodyEdge()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            var foe = Foe(w, 9.0, 6.0);
            var plan = c.PlanCast(hero, SPELLS["throwingKnife"], 11, 6, 11.0, 6.0);
            Assert.True(plan.HitsByGeo); // PR10: нож бьёт тело, остановившее полёт
            Assert.Equal("ray", plan.Geo.Kind);
            Assert.Equal(9.0 - World.PointOccR, plan.Geo.X1, 6); // край диска тела, не клетки
            Assert.Same(foe, plan.Geo.Struck);
            Assert.Contains(foe, plan.Hits);
        }

        [Fact]
        public void SegmentCellEntry_Basics()
        {
            Assert.Equal(0.375, World.SegmentCellEntry(6, 6, 10, 6, 8, 6).Value, 9);
            Assert.Equal(0.0, World.SegmentCellEntry(6, 6, 10, 6, 6, 6).Value, 9);
            Assert.Null(World.SegmentCellEntry(6, 6, 10, 6, 8, 8));
        }
    }
}
