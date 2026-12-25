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
            Assert.Equal((9, 6), (cast.X, cast.Y)); // Take(Length=4): (6..9, 6)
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
