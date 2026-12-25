// =============================================================
// PR11 / UI-001: дырка врага в контуре зоны хода — в ТОЧКЕ его тела
// (диск World.PointOccR вокруг точки стояния — тот же, что не пускает
// посадку: World.PointOccupiedAt), а не в центре клетки, где он числится.
// Правило = визуал: кольцо контура вокруг врага совпадает с запретом.
// =============================================================

using System;
using System.Linq;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests
{
    public class ZoneActorHoleTests
    {
        [Fact]
        public void EnemyHole_AtStandingPoint_NotCellCenter()
        {
            var (w, hero, _, _) = SpellShapeTests.Scene();
            var foe = w.AddActor(ActorFactory.CreateCreature("goblin", 8, 6, new CreatureOpts { Team = "enemy" }));
            foe.World = w;
            foe.SetPos(8.3, 6.2, w);
            Assert.Equal(8.3, foe.PosFx, 6);

            var z = w.MoveZoneMicro(hero.PosFx, hero.PosFy, 4.0, hero);
            Assert.Contains(z.Holes, h => h.Kind == "circle" && Math.Abs(h.X - 8.3) < 1e-9 && Math.Abs(h.Y - 6.2) < 1e-9 && Math.Abs(h.R - World.PointOccR) < 1e-9);
            Assert.DoesNotContain(z.Holes, h => Math.Abs(h.X - 8.0) < 1e-9 && Math.Abs(h.Y - 6.0) < 1e-9);
            // Правило: точка у края диска — запрет, чуть дальше — можно.
            Assert.False(z.CanLand(8.3 + 0.3, 6.2, w, hero));
        }
    }
}
