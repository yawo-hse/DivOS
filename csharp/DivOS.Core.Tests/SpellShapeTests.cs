// =============================================================
// PR3: честные формы заклинаний от дробной точки клика.
//
// Было: line/cone считались от центров клеток (cone — 8 румбов), точка
// клика внутри клетки игнорировалась; зонный снаряд без препятствия
// взрывался от центра клетки, хотя форма каста — от точки; визуал снаряда
// летел в клик, даже если взрыв случился у стены; луч рисовался до клика,
// хотя линия обрезана по Length; подсветка дальности линии не совпадала с
// правилом CastSpell (тот принимает любую клетку в Range).
// Теперь: правило = визуал, один расчёт для каста и превью (PlanCast).
// =============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using DivOS.Core;
using Xunit;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests
{
    public class SpellShapeTests
    {
        public class CastRecordingUi : NoopUiBase
        {
            public List<(int X, int Y, string Spell)> Casts = new();
            public override void CastEffect(Actor actor, Spell spell, int tx, int ty, List<Cell> tiles) { Casts.Add((tx, ty, spell.Id)); }
        }

        // Поле 20×14 без препятствий (рамка — стены); wall — доп. стены.
        internal static string[] Open(params (int X, int Y)[] walls)
        {
            var rows = new List<char[]> { new string('1', 20).ToCharArray() };
            for (int y = 1; y < 13; y++) rows.Add(("1" + new string('.', 18) + "1").ToCharArray());
            rows.Add(new string('1', 20).ToCharArray());
            foreach (var (x, y) in walls) rows[y][x] = '1';
            return rows.Select(r => new string(r)).ToArray();
        }

        internal static (World w, Actor hero, Combat c, CastRecordingUi ui) Scene(params (int X, int Y)[] walls)
        {
            var w = new World(Open(walls));
            var hero = w.AddActor(ActorFactory.CreateHero("mage", 6, 6));
            hero.World = w;
            hero.Mp = 999; hero.Ap = 9;
            var ui = new CastRecordingUi();
            var c = new Combat(w, ui);
            return (w, hero, c, ui);
        }

        static bool Has(List<Cell> tiles, int x, int y) => tiles.Any(t => t != null && t.X == x && t.Y == y);

        [Fact]
        public void Line_FromPointNearCellEdge_FollowsThePoint()
        {
            var (_, hero, c, _) = Scene();
            var line = new Spell { Id = "t_line", Name = "Тест-линия", Shape = "line" };
            // Клик у верхнего края клетки (9,7): прямая (6,6)→(9,6.6) идёт по ряду 6.
            var frac = c.ShapeTiles(hero, line, 9, 7, 9.0, 6.6);
            Assert.True(Has(frac, 8, 6), "линия к точке у края проходит (8,6)");
            Assert.False(Has(frac, 8, 7), "линия к точке у края не проходит (8,7)");
            Assert.True(Has(frac, 9, 7), "линия кончается в кликнутой клетке");
            // Целочисленный клик — старый Брезенхэм.
            var cell = c.ShapeTiles(hero, line, 9, 7);
            Assert.True(Has(cell, 8, 7));
            Assert.False(Has(cell, 8, 6));
        }

        [Fact]
        public void Cone_FromPoint_UsesContinuousDirection()
        {
            var (_, hero, c, _) = Scene();
            var cone = new Spell { Id = "t_cone", Name = "Тест-конус", Shape = "cone", Angle = 90, Range = 4 };
            // Прицел (6,6)→(10,5): −14°. Сектор ±45° вокруг прицела.
            var frac = c.ShapeTiles(hero, cone, 10, 5, 10.0, 5.0);
            Assert.True(Has(frac, 9, 5), "(9,5) в секторе (−18°)");
            Assert.False(Has(frac, 8, 8), "(8,8) вне сектора (+45° от оси = 59° от прицела)");
            // Целочисленный клик — старые 3 луча румба «восток».
            var cell = c.ShapeTiles(hero, cone, 10, 5);
            Assert.True(Has(cell, 8, 8));
            Assert.False(Has(cell, 9, 5));
        }

        [Fact]
        public void ZoneProjectile_Unblocked_ExplodesAtClickPoint()
        {
            var (w, hero, c, _) = Scene();
            // Огненный шар r=2 в точку (10.4, 6): клетки x ∈ 9..12.
            c.CastSpell(hero, SPELLS["fireball"], 10, 6, 10.4, 6.0);
            Assert.Equal(1.0, w.Get(12, 6).Flash);
            Assert.Equal(1.0, w.Get(9, 6).Flash);
            Assert.Equal(0.0, w.Get(8, 6).Flash); // от центра (10,6) была бы задета
        }

        [Fact]
        public void ZoneProjectile_Blocked_VisualFliesToImpactCell()
        {
            var (_, hero, c, ui) = Scene((8, 6));
            c.CastSpell(hero, SPELLS["fireball"], 10, 6);
            var cast = Assert.Single(ui.Casts);
            Assert.Equal((8, 6), (cast.X, cast.Y)); // стена на пути — взрыв и визуал там
        }

        [Fact]
        public void Beam_VisualEndsAtLineEnd_NotAtClick()
        {
            var (_, hero, c, ui) = Scene();
            var fw = SPELLS["flameWall"];
            Assert.Equal(5, fw.Range); Assert.Equal(4, fw.Length);
            c.CastSpell(hero, fw, 11, 6);
            var cast = Assert.Single(ui.Casts);
            Assert.Equal((10, 6), (cast.X, cast.Y)); // Length 4 м: центры (6..10, 6)
        }

        [Fact]
        public void SpellRangeTiles_Line_EqualsCastRule()
        {
            var (_, hero, c, _) = Scene();
            var tiles = c.SpellRangeTiles(hero, SPELLS["flameWall"]);
            // CastSpell принимает любую клетку в Range 5 (линия режется по Length).
            Assert.True(Has(tiles, 11, 6), "клетка на дальности 5 допустима — подсвечена");
            Assert.False(Has(tiles, 12, 6), "клетка на дальности 6 — нет");
        }
    }

    public class SpellPreviewParityTests
    {
        static bool Has(List<Cell> tiles, int x, int y) => tiles.Any(t => t != null && t.X == x && t.Y == y);

        [Fact]
        public void LineTilesFromBoard_WholeEnds_EqualsBresenham()
        {
            var (w, _, _, _) = SpellShapeTests.Scene();
            for (int tx = 3; tx <= 12; tx++) for (int ty = 2; ty <= 11; ty++)
            {
                var a = w.LineTiles(6, 6, tx, ty).Select(c => (c.X, c.Y)).ToList();
                var b = w.LineTilesFromBoard(6, 6, tx, ty).Select(c => (c.X, c.Y)).ToList();
                Assert.Equal(a, b);
            }
        }

        [Fact]
        public void LineTilesFromBoard_IsEightConnected_FromStartToEndCell()
        {
            var (w, _, _, _) = SpellShapeTests.Scene();
            var rnd = new Random(7);
            for (int i = 0; i < 200; i++)
            {
                double x0 = 4 + rnd.NextDouble() * 10, y0 = 3 + rnd.NextDouble() * 8;
                double x1 = 4 + rnd.NextDouble() * 10, y1 = 3 + rnd.NextDouble() * 8;
                var l = w.LineTilesFromBoard(x0, y0, x1, y1);
                Assert.Equal((World.CellOfBoard(x0), World.CellOfBoard(y0)), (l[0].X, l[0].Y));
                Assert.Equal((World.CellOfBoard(x1), World.CellOfBoard(y1)), (l[l.Count - 1].X, l[l.Count - 1].Y));
                for (int k = 1; k < l.Count; k++)
                    Assert.True(Math.Max(Math.Abs(l[k].X - l[k - 1].X), Math.Abs(l[k].Y - l[k - 1].Y)) == 1, $"разрыв {k}");
            }
        }

        [Fact]
        public void Cone_WallHidesCellsBehind()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene((8, 6));
            var cone = new Spell { Id = "t_cone", Name = "Тест-конус", Shape = "cone", Angle = 60, Range = 4 };
            var t = c.ShapeTiles(hero, cone, 10, 6, 10.0, 6.1);
            Assert.True(Has(t, 8, 6), "стена в конусе");
            Assert.False(Has(t, 9, 6), "за стеной — нет");
            Assert.False(Has(t, 10, 6), "за стеной — нет");
        }

        // Превью клика (PreviewSpellClick) = то, что сделает клик: допустимость,
        // клетки эффекта, клетка попадания — для всех заклинаний героя и точек
        // у краёв клеток.
        [Fact]
        public void PreviewSpellClick_MatchesCast_ForEdgeClicks()
        {
            var spells = new[] { "fireball", "flameWall", "iceSpear", "lightning", "arcaneBolt", "throwingKnife", "frostNova", "chainLightning", "summonFire" };
            var offs = new[] { (-0.45, -0.45), (0.0, 0.0), (0.45, -0.2), (-0.3, 0.45) };
            int checkedCasts = 0;
            foreach (var id in spells)
            {
                if (!SPELLS.ContainsKey(id)) continue;
                foreach (var (tx, ty) in new[] { (9, 7), (11, 6), (6, 6), (13, 6), (8, 9) })
                foreach (var (ox, oy) in offs)
                {
                    var (w, hero, c, ui) = SpellShapeTests.Scene((8, 8));
                    var gob = w.AddActor(ActorFactory.CreateCreature("goblin", 9, 6, new CreatureOpts { Team = "enemy" }));
                    gob.World = w;
                    hero.Spells = new List<string> { id };
                    c.SelectSpell(id);
                    Assert.Equal(id, c.SelectedSpell);
                    double fx = tx + ox, fy = ty + oy;
                    var plan = c.PreviewSpellClick(tx, ty, fx, fy);
                    foreach (var cell in AllCells(w)) cell.Flash = 0;
                    c.HandleClick(tx, ty, fx, fy);
                    Assert.Equal(plan.Ok, ui.Casts.Count == 1); // каст состоялся ⇔ превью «можно»
                    if (!plan.Ok) { Assert.Equal(plan.Reason, ui.Toasts.LastOrDefault()); continue; }
                    checkedCasts++;
                    var cast = Assert.Single(ui.Casts);
                    Assert.Equal((plan.ImpactX, plan.ImpactY), (cast.X, cast.Y));
                    if (SPELLS[id].Summon != null) continue;
                    var flashed = AllCells(w).Where(cell => cell.Flash > 0).Select(cell => (cell.X, cell.Y)).OrderBy(p => p).ToList();
                    var area = plan.Area.Select(cell => (cell.X, cell.Y)).Distinct().OrderBy(p => p).ToList();
                    Assert.True(area.SequenceEqual(flashed), $"{id} ({fx},{fy}): превью [{string.Join(" ", area)}] != каст [{string.Join(" ", flashed)}]");
                }
            }
            Assert.True(checkedCasts > 40, $"кастов проверено: {checkedCasts}");
        }

        [Fact]
        public void PreviewSpellClick_Rejects_WithCastToast()
        {
            var (_, hero, c, _) = SpellShapeTests.Scene();
            c.SelectSpell("fireball");
            var far = c.PreviewSpellClick(16, 6, 16.2, 6.0);
            Assert.False(far.Ok);
            Assert.Equal($"Вне дальности ({SPELLS["fireball"].Range} м)", far.Reason);
            hero.Mp = 0;
            Assert.Equal("Недостаточно маны", c.PreviewSpellClick(9, 6, 9, 6).Reason);
            c.CancelSpell();
            Assert.False(c.PreviewSpellClick(9, 6, 9, 6).Ok);
        }

        [Fact]
        public void PlanCast_Hits_ListsActorsInArea()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            var gob = w.AddActor(ActorFactory.CreateCreature("goblin", 10, 6, new CreatureOpts { Team = "enemy" }));
            gob.World = w;
            var plan = c.PlanCast(hero, SPELLS["fireball"], 10, 6, 10.0, 6.0);
            Assert.True(plan.Ok);
            Assert.Contains(gob, plan.Hits);
            Assert.DoesNotContain(hero, plan.Hits);
        }

        static IEnumerable<Cell> AllCells(World w)
        {
            for (int y = 0; y < w.H; y++) for (int x = 0; x < w.W; x++) { var c = w.Get(x, y); if (c != null) yield return c; }
        }
    }

    // База для тестовых UI с переопределяемыми методами.
    public class NoopUiBase : IUi
    {
        public List<object> Effects { get; } = new();
        public object View => null;
        public List<string> Toasts = new();
        public virtual void Toast(string msg) { Toasts.Add(msg); }
        public void AddDMMessage(string text, string source) { }
        public void SetDMStatus(string status) { }
        public void FlashActor(Actor actor, string el) { }
        public void FloatDamage(Actor actor, int dmg, string el) { }
        public void FloatDamageAt(int x, int y, int dmg, string el) { }
        public void FlashCombo(int x, int y, string color) { }
        public void FlashStatus(Actor actor, string status) { }
        public virtual void CastEffect(Actor actor, Spell spell, int tx, int ty, List<Cell> tiles) { }
        public void OnActorDeath(Actor actor) { }
        public void SetTargeting(Spell spell) { }
        public void Refresh() { }
        public void RenderLog() { }
        public void RenderHero() { }
        public void RenderSpells() { }
        public void HighlightMove() { }
        public void EndPlayerTurn() { }
    }
}
