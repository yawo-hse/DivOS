// =============================================================
// Дальность заклинаний в МЕТРАХ (запрос юзера 2026-12-25).
//
// Было: Chebyshev клеток от клетки кастера до кликнутой клетки — квадрат
// (по диагонали Range 6 = 8.5 м), точка клика внутри клетки не важна.
// Теперь: евклид (по полю, м) от точки стояния кастера до точки клика
// (клампнутой в клетку) ≤ Range — круг; его же рисует «зона каста».
// =============================================================

using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using DivOS.Core;
using Xunit;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests
{
    public class SpellRangeMetersTests
    {
        static bool Has(List<Cell> tiles, int x, int y) => tiles.Any(t => t != null && t.X == x && t.Y == y);

        [Fact]
        public void Diagonal_BeyondRangeMeters_Rejected()
        {
            var (_, hero, c, _) = SpellShapeTests.Scene();
            var fb = SPELLS["fireball"];
            Assert.Equal(6, fb.Range);
            Assert.True(c.PlanCast(hero, fb, 10, 10, 10.0, 10.0).Ok);   // 5.66 м
            var far = c.PlanCast(hero, fb, 11, 11, 11.0, 11.0);          // 7.07 м (Chebyshev 5)
            Assert.False(far.Ok);
            Assert.Equal("Вне дальности (6 м)", far.Reason);
        }

        [Fact]
        public void PointInsideBoundaryCell_Decides()
        {
            var (_, hero, c, _) = SpellShapeTests.Scene();
            var fb = SPELLS["fireball"];
            Assert.True(c.PlanCast(hero, fb, 12, 6, 11.8, 6.0).Ok);     // 5.8 м
            Assert.False(c.PlanCast(hero, fb, 12, 6, 12.3, 6.0).Ok);    // 6.3 м
        }

        [Fact]
        public void Origin_IsStandingPoint()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            hero.SetBoardPos(6.3, 6.0, w);
            Assert.Equal(6, hero.X);
            Assert.True(c.PlanCast(hero, SPELLS["fireball"], 12, 6, 12.25, 6.0).Ok); // 5.95 м от точки стояния
        }

        [Fact]
        public void SpellRangeTiles_IsDiskNotSquare()
        {
            var (_, hero, c, _) = SpellShapeTests.Scene();
            var tiles = c.SpellRangeTiles(hero, SPELLS["fireball"]);
            Assert.True(Has(tiles, 12, 6), "6 м по оси");
            Assert.True(Has(tiles, 10, 10), "5.66 м по диагонали");
            Assert.False(Has(tiles, 11, 10), "6.4 м — вне");
            Assert.False(Has(tiles, 11, 11), "7.07 м — вне (Chebyshev 5)");
        }

        [Fact]
        public void CastZone_IsDiskAtStandingPoint()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            hero.SetBoardPos(6.3, 6.4, w);
            var z = c.CastZone(hero, SPELLS["fireball"]);
            Assert.NotNull(z);
            Assert.Equal(6.3, z.Value.Cx, 6);
            Assert.Equal(6.4, z.Value.Cy, 6);
            Assert.Equal(6.0, z.Value.R, 6);
            Assert.Null(c.CastZone(hero, SPELLS["relocate"])); // своя сфера 9 м от предмета
        }

        private sealed class FastCombat : Combat
        {
            public FastCombat(World w, IUi ui) : base(w, ui) { }
            public override Task Wait(int ms) => Task.CompletedTask;
        }

        [Fact]
        public async Task EnemyCaster_DiagonalBeyondMeters_DoesNotCast()
        {
            var w = new World(SpellShapeTests.Open());
            var hero = w.AddActor(ActorFactory.CreateHero("mage", 11, 11)); hero.World = w;
            var foe = w.AddActor(ActorFactory.CreateCreature("mage_foe", 6, 6, new CreatureOpts { Team = "enemy" })); foe.World = w;
            foe.Mp = 99; foe.Ap = 3;
            var c = new FastCombat(w, new NoopUi());
            await c.AiAct(foe, hero); // Chebyshev 5 ≤ Range 6, но 7.07 м > 6 м
            Assert.Equal(99, foe.Mp);
        }
    }
}
