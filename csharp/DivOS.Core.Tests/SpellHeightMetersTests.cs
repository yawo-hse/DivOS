// =============================================================
// Заклинания с ВЫСОТОЙ, длина линии и радиус зон — в МЕТРАХ
// (запрос юзера 2026-12-25).
//
// Высота точки для заклинаний — отрисованный рельеф Surface.HeightAt
// (тот же, что JS renderedSurfaceY по сетке ядра — golden SurfaceTests);
// кастер — рельеф под точкой стояния + подъём над клеткой (ящик/камень).
// Дистанция — евклид в 3D. Дальность, длина линии (центр клетки ≤ Length м
// от кастера) и радиус зоны (центр клетки ≤ Radius м от точки удара) — все
// в этой метрике. Golden дистанций — общий с test/cast_zone.test.mjs.
// =============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using DivOS.Core;
using Xunit;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests
{
    public class SpellHeightMetersTests
    {
        static bool Has(List<Cell> tiles, int x, int y) => tiles.Any(t => t != null && t.X == x && t.Y == y);

        // Холм 2 м: клетки x 11..13, y 4..8 (поле 20×14 SpellShapeTests.Open).
        static (World w, Actor hero, Combat c) HillScene()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            for (int y = 4; y <= 8; y++) for (int x = 11; x <= 13; x++) w.Get(x, y).ElevM = 2.0;
            return (w, hero, c);
        }

        [Fact]
        public void Range_CountsHeight()
        {
            var (_, hero, c) = HillScene();
            // По горизонтали 5.9 м, но точка на 2 м выше: 6.23 м > 6.
            var p = c.PlanCast(hero, SPELLS["fireball"], 12, 6, 11.9, 6.0);
            Assert.False(p.Ok);
            Assert.True(c.PlanCast(hero, SPELLS["fireball"], 10, 6, 10.0, 6.0).Ok);
        }

        [Fact]
        public void ZoneRadius_IsMetersDisk()
        {
            var (_, hero, c, _) = SpellShapeTests.Scene();
            var t = c.ShapeTiles(hero, SPELLS["fireball"], 10, 6, 10.0, 6.0); // Radius 2
            Assert.True(Has(t, 12, 6), "2 м — в зоне");
            Assert.True(Has(t, 11, 7), "1.41 м — в зоне");
            Assert.False(Has(t, 12, 8), "2.83 м (Chebyshev 2) — вне");
            Assert.False(Has(t, 12, 7), "2.24 м — вне");
            Assert.Equal(13, t.Count);
        }

        [Fact]
        public void ZoneRadius_CountsHeight()
        {
            var (w, hero, c) = HillScene();
            // Удар в (9.5, 6) на полу; клетка (11,6) на холме: 1.5 м по полю, но ~2 м выше.
            var t = c.ShapeTiles(hero, SPELLS["fireball"], 9, 6, 9.5, 6.0);
            Assert.True(Has(t, 10, 6));
            Assert.False(Has(t, 11, 6), "клетка на холме выше радиуса");
        }

        [Fact]
        public void LineLength_IsMeters()
        {
            var (_, hero, c, _) = SpellShapeTests.Scene();
            var fw = SPELLS["flameWall"]; // Length 4
            var t = c.ShapeTiles(hero, fw, 11, 6, 11.0, 6.0);
            Assert.True(Has(t, 10, 6), "центр клетки в 4 м — в линии");
            Assert.False(Has(t, 11, 6), "5 м — вне");
            var diag = c.ShapeTiles(hero, fw, 10, 10, 10.0, 10.0);
            Assert.True(Has(diag, 8, 8), "2.83 м");
            Assert.False(Has(diag, 9, 9), "4.24 м — вне");
        }

        // ---- golden: общий с test/cast_zone.test.mjs (плато 0.3 на [1..4]²) ----
        static World Plateau7()
        {
            var rows = Enumerable.Range(0, 7).Select(_ => new string('.', 7)).ToArray();
            var w = new World(rows);
            for (int y = 1; y <= 4; y++) for (int x = 1; x <= 4; x++) w.Get(x, y).ElevM = 0.3;
            return w;
        }

        [Theory]
        [InlineData(4, 4, 3.5, 3.5, 4.958830507286975)]
        [InlineData(2, 1, 2.0, 1.0, 2.24735956179691)]
        [InlineData(1, 0, 0.7, 0.2, 0.7299015344551619)]
        [InlineData(5, 5, 5.3, 4.6, 7.017838431454518)]
        [InlineData(1, 0, 1.0, 0.4, 1.0814371225364885)]
        public void CastDistM_Golden_Plateau7(int tx, int ty, double fx, double fy, double want)
        {
            var w = Plateau7();
            var hero = w.AddActor(ActorFactory.CreateHero("mage", 0, 0)); hero.World = w;
            var c = new Combat(w, new NoopUi());
            Assert.Equal(want, c.CastDistM(hero, tx, ty, fx, fy), 9);
        }
    }
}
