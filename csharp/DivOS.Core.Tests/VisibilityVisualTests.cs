// =============================================================
// Сага «Видимость и укрытия», PR C — 3D-каст, полёт, превью.
// Падающие тесты пишутся ДО правки ядра.
// =============================================================

using System.Linq;
using DivOS.Core;
using Xunit;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests
{
    public class VisibilityVisualTests
    {
        static Actor Foe(World w, int x, int y)
        {
            var a = w.AddActor(ActorFactory.CreateCreature("goblin", x, y, new CreatureOpts { Team = "enemy" }));
            a.World = w;
            return a;
        }

        [Fact]
        public void Knife_AimedAtGround_HitsGoblin()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            var foe = Foe(w, 8, 6);
            var plan = c.PlanCast(hero, SPELLS["throwingKnife"], 10, 6, 10.0, 6.0);
            Assert.True(plan.Ok, plan.Reason);
            Assert.Equal(foe, plan.Geo.Struck);
        }

        [Fact]
        public void Knife_AimedHigh_FliesOverGoblin()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            var foe = Foe(w, 8, 6);
            // Прицел на 2.5 м в (10,6): траектория над макушкой гоблина 1.35 м.
            var plan = c.PlanCast(hero, SPELLS["throwingKnife"], 10, 6, 10.0, 6.0, 2.5);
            Assert.True(plan.Ok, plan.Reason);
            Assert.Null(plan.Geo.Struck);
            Assert.DoesNotContain(foe, plan.Hits);
        }

        [Fact]
        public void Fireball_AimedHigh_FliesOverCrate()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            var crate = w.Get(8, 6);
            crate.Id = 4; crate.Tile = TILES["CRATE"]; crate.Hp = 30;
            var low = c.PlanCast(hero, SPELLS["fireball"], 10, 6, 10.0, 6.0);
            Assert.True(low.Ok, low.Reason);
            Assert.Equal(8, low.ImpactX); // низкий прицел — взрыв о ящик
            var high = c.PlanCast(hero, SPELLS["fireball"], 10, 6, 10.0, 6.0, 2.4);
            Assert.True(high.Ok, high.Reason);
            Assert.Equal(10, high.ImpactX); // высокий — перелёт через ящик
        }

        [Fact]
        public void Fireball_HitsWall_AtAimHeight()
        {
            var (_, hero, c, _) = SpellShapeTests.Scene((8, 6));
            var plan = c.PlanCast(hero, SPELLS["fireball"], 8, 6, 8.0, 6.0, 2.0);
            Assert.True(plan.Ok, plan.Reason);
            Assert.Equal("disk", plan.Geo.Kind);
            Assert.InRange(plan.Geo.Z0, 1.6, 2.3); // взрыв на высоте прицела, не у пола
        }

        [Fact]
        public void Beam_AimedHigh_PassesOverCrate()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            var crate = w.Get(8, 6);
            crate.Id = 4; crate.Tile = TILES["CRATE"]; crate.Hp = 30;
            var foe = Foe(w, 10, 6);
            var plan = c.PlanCast(hero, SPELLS["iceSpear"], 11, 6, 11.0, 6.0, 1.8);
            Assert.True(plan.Ok, plan.Reason);
            Assert.Contains(foe, plan.Hits);
        }

        [Fact]
        public void CastDist_CountsAimHeight()
        {
            var (_, hero, c, _) = SpellShapeTests.Scene();
            double flat = c.CastDistM(hero, 10, 6, 10.0, 6.0);
            double high = c.CastDistM(hero, 10, 6, 10.0, 6.0, 2.5);
            Assert.True(high > flat + 0.5, $"высокая точка дальше: {high} vs {flat}");
        }

        [Fact]
        public void Preview_ReportsHitChance_OnActor()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            Foe(w, 10, 6);
            c.SelectSpell("throwingKnife");
            var plan = c.PreviewSpellClick(10, 6, 10.0, 6.0);
            Assert.True(plan.Ok, plan.Reason);
            Assert.True(plan.HitChance > 0.9, $"открытое поле — шанс ~100%, было {plan.HitChance}");
        }
    }
}
