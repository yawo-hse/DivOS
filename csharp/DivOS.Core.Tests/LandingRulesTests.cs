// =============================================================
// LandingRules — единая точка пешей посадки (рефактор без изменения
// геймплея): вердикт = прежний CanLand, причина отказа — для тоста.
// =============================================================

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

        private static (World world, Actor hero, Actor foe, Combat combat, ToastRecordingUi ui) Scene()
        {
            var world = new World(Open14());
            var hero = world.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = world;
            var foe = world.AddActor(ActorFactory.CreateCreature("goblin", 9, 6));
            foe.World = world;
            // Единая сетка: тайл 9 = [8.5, 9.5). Тело у края тайла — диск 0.35
            // выходит в соседнюю клетку (BodyPointInNeighborCell); в центре тайла
            // диск целиком внутри своей клетки.
            foe.SetPos(9.3, 6.0, world);
            var ui = new ToastRecordingUi();
            var combat = new Combat(world, ui);
            hero.Ap = 3;
            return (world, hero, foe, combat, ui);
        }

        private static Navigation.MicroZone ZoneOf(World world, Actor hero)
        {
            hero.EnsureMicroAnchor();
            var (sbx, sby) = hero.StandingBoard();
            return world.MoveZoneMicro(sbx, sby, hero.MovePerAp, hero, withLoops: false);
        }

        /// <summary>Точка внутри диска тела врага, но в СОСЕДНЕЙ клетке.</summary>
        private static (double X, double Y) BodyPointInNeighborCell(World world, Actor foe, Actor self)
        {
            for (int k = 0; k < 16; k++)
            {
                double a = k * Math.PI / 8;
                double px = foe.PosFx + 0.2 * Math.Cos(a), py = foe.PosFy + 0.2 * Math.Sin(a);
                int cx = World.CellOfBoard(px), cy = World.CellOfBoard(py);
                if ((cx != foe.X || cy != foe.Y) && world.ActorAt(cx, cy) == null && !LandingRules.BodyFree(world, px, py, self))
                    return (px, py);
            }
            throw new InvalidOperationException($"нет точки тела врага в соседней клетке: тело ({foe.PosFx},{foe.PosFy}), клетка ({foe.X},{foe.Y})");
        }

        [Fact]
        public void Toast_EveryReject_HasText_OkIsNull()
        {
            Assert.Null(LandingRules.Toast(LandReject.Ok));
            foreach (LandReject r in Enum.GetValues(typeof(LandReject)))
            {
                if (r == LandReject.Ok) continue;
                Assert.False(string.IsNullOrWhiteSpace(LandingRules.Toast(r)), $"нет текста для {r}");
            }
            // Прежние тексты сохранены (UI и логи на них опираются).
            Assert.Equal("Слишком далеко", LandingRules.Toast(LandReject.OutOfZone));
            Assert.Equal("Клетка занята", LandingRules.Toast(LandReject.Occupied));
            Assert.Equal("Нет пути", LandingRules.Toast(LandReject.NoPath));
            Assert.Equal("Уже на этом месте", LandingRules.Toast(LandReject.SamePoint));
        }

        [Fact]
        public void Check_Verdict_EqualsCanLand_OnDenseSamples()
        {
            var (world, hero, _, _, _) = Scene();
            var z = ZoneOf(world, hero);
            int ok = 0, rejected = 0;
            for (double py = 1.05; py < 13; py += 0.2)
            {
                for (double px = 1.05; px < 13; px += 0.2)
                {
                    var r = LandingRules.Check(z, px, py, world, hero);
                    Assert.Equal(z.CanLand(px, py, world, hero), r == LandReject.Ok);
                    if (r == LandReject.Ok) ok++; else rejected++;
                }
            }
            Assert.True(ok > 50 && rejected > 50, $"выборка содержательна: ok={ok}, отказов={rejected}");
        }

        [Fact]
        public void Check_Reasons_OutOfZone_NoCell_Occupied()
        {
            var (world, hero, foe, _, _) = Scene();
            var z = ZoneOf(world, hero);
            Assert.Equal(LandReject.OutOfZone, LandingRules.Check(z, 12.0, 12.0, world, hero));
            Assert.Equal(LandReject.NoCell, LandingRules.Check(z, -3.5, 7.5, world, hero));
            Assert.Equal(LandReject.Occupied, LandingRules.Check(z, foe.PosFx, foe.PosFy, world, hero));
            var (bx, by) = BodyPointInNeighborCell(world, foe, hero);
            Assert.Equal(LandReject.Occupied, LandingRules.Check(z, bx, by, world, hero));
            // Без мира — только поле зоны (контракт прежнего CanLand).
            Assert.Equal(LandReject.OutOfZone, LandingRules.Check(z, 12.0, 12.0, null, hero));
        }

        [Fact]
        public void TryLand_TryLandToast_MatchCheck()
        {
            var (world, hero, foe, _, _) = Scene();
            var z = ZoneOf(world, hero);
            Assert.False(LandingRules.TryLand(world, hero, foe.PosFx, foe.PosFy, z, out var r));
            Assert.Equal(LandReject.Occupied, r);
            Assert.True(LandingRules.TryLand(world, hero, 8.4, 8.4, z, out r));
            Assert.Equal(LandReject.Ok, r);
            var ui = new ToastRecordingUi();
            Assert.False(LandingRules.TryLandToast(world, hero, 12.0, 12.0, z, ui));
            Assert.Equal(new[] { "Слишком далеко" }, ui.Toasts);
            Assert.True(LandingRules.TryLandToast(world, hero, 8.4, 8.4, z, ui));
            Assert.Single(ui.Toasts);
            Assert.False(LandingRules.TryLandToast(world, hero, 12.0, 12.0, z, null)); // ui == null — без падения
        }

        [Fact]
        public void ClickMove_EnemyBodyInNeighborCell_ToastsOccupied_NoApSpent()
        {
            // До рефактора: клик в тело врага в соседней клетке давал «Слишком
            // далеко» (тост смотрел ActorAt клетки, а дырка зоны шире диска).
            var (world, hero, foe, combat, ui) = Scene();
            var (px, py) = BodyPointInNeighborCell(world, foe, hero);
            int cx = World.CellOfBoard(px), cy = World.CellOfBoard(py);
            combat.ClickMoveOrAttack(hero, cx, cy, px, py);
            Assert.Equal(7, hero.X);
            Assert.Equal(7, hero.Y);
            Assert.Equal(3, hero.Ap);
            Assert.Equal("Клетка занята", ui.Toasts.LastOrDefault());
        }

        [Fact]
        public void ClickMove_FarPoint_ToastsTooFar_NoApSpent()
        {
            var (_, hero, _, combat, ui) = Scene();
            combat.ClickMoveOrAttack(hero, 12, 12, 12.0, 12.0);
            Assert.Equal(7, hero.X);
            Assert.Equal(3, hero.Ap);
            Assert.Equal("Слишком далеко", ui.Toasts.LastOrDefault());
        }

        [Fact]
        public void ClickMove_FreePointInZone_StillMoves()
        {
            // Регресс: рефактор не меняет допустимые посадки.
            var (_, hero, _, combat, ui) = Scene();
            combat.ClickMoveOrAttack(hero, 8, 8, 8.4, 8.4);
            Assert.Equal(8, hero.X);
            Assert.Equal(8, hero.Y);
            Assert.Equal(2, hero.Ap);
            Assert.DoesNotContain("Слишком далеко", ui.Toasts);
        }

        [Fact]
        public void DoMove_SamePoint_ToastsSamePoint()
        {
            var (_, hero, _, combat, ui) = Scene();
            combat.DoMove(hero, 7, 7, hero.PosFx, hero.PosFy);
            Assert.Equal(3, hero.Ap);
            Assert.Equal("Уже на этом месте", ui.Toasts.LastOrDefault());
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
