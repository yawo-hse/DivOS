// Сначала падающий тест (до LandingRules): клик в тело врага в соседней
// клетке должен давать «Клетка занята», а не «Слишком далеко».
using System;
using System.Collections.Generic;
using System.Linq;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests
{
    public class LandingRulesTests
    {
        private static string[] Open14()
        {
            var rows = new List<string> { "11111111111111" };
            for (int y = 1; y < 13; y++) rows.Add("1............1");
            rows.Add("11111111111111");
            return rows.ToArray();
        }

        [Fact]
        public void ClickMove_EnemyBodyInNeighborCell_ToastsOccupied_NoApSpent()
        {
            var world = new World(Open14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe.World = world;
            var ui = new ToastRecordingUi();
            var combat = new Combat(world, ui);
            hero.Ap = 3;
            double px = foe.PosFx - 0.2, py = foe.PosFy;
            int cx = (int)Math.Floor(px), cy = (int)Math.Floor(py);
            Assert.True(cx != foe.X || cy != foe.Y, "точка в соседней клетке");
            Assert.True(world.PointOccupied(px, py, world.GroundZ(px, py), hero), "точка в теле врага");
            combat.ClickMoveOrAttack(hero, cx, cy, px, py);
            Assert.Equal(7, hero.X);
            Assert.Equal(3, hero.Ap);
            Assert.Equal("Клетка занята", ui.Toasts.LastOrDefault());
        }
    }
    /// <summary>IUi-заглушка с записью тостов.</summary>
    public class ToastRecordingUi : IUi
    {
        public List<string> Toasts = new();
        public List<object> Effects { get; } = new();
        public object View => null;
        public void Toast(string msg) { Toasts.Add(msg); }
        public void AddDMMessage(string text, string source) { }
        public void SetDMStatus(string status) { }
        public void FlashActor(Actor actor, string el) { }
        public void FloatDamage(Actor actor, int dmg, string el) { }
        public void FloatDamageAt(int x, int y, int dmg, string el) { }
        public void FlashCombo(int x, int y, string color) { }
        public void FlashStatus(Actor actor, string status) { }
        public void CastEffect(Actor actor, Spell spell, int tx, int ty, List<Cell> tiles) { }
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
