// =============================================================
// Прыжковые круги НЕ входят в зону ходьбы (решение юзера 2026-12-25).
//
// Было: BuildZone добавлял в Disks круг r=Pad на КАЖДОЙ прыжковой клетке
// (Chebyshev 1..2, включая обычный пол). При бюджете 4 м они целиком внутри
// стартового круга и ни на что не влияли; при малом бюджете (slow: 2 м)
// торчали за него — пешком за 1 AP можно было уйти на ~3.4 м. Теперь поле
// ходьбы — только круги пути (бюджет − стоимость + Pad); площадки прыжка
// (LandingPads) остаются, прыжки дальше — режим J.
// =============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests
{
    public class WalkZoneJumpDiskTests
    {
        // стены: (6,5), (7,5), (9,9) — как Wall14 в NavigationTests (poly-зона)
        private static string[] Wall14()
        {
            var rows = new List<char[]> { "11111111111111".ToCharArray() };
            for (int y = 1; y < 13; y++) rows.Add("1............1".ToCharArray());
            rows.Add("11111111111111".ToCharArray());
            rows[5][6] = '1'; rows[5][7] = '1'; rows[9][9] = '1';
            return rows.Select(r => new string(r)).ToArray();
        }

        private static (World w, Actor hero) Scene()
        {
            var w = new World(Wall14());
            var hero = w.AddActor(ActorFactory.CreateHero("mage", 7, 7));
            hero.World = w;
            return (w, hero);
        }

        [Fact]
        public void SmallBudget_PointOnlyInJumpDisk_IsOutOfZone()
        {
            var (w, hero) = Scene();
            var z = w.MoveZoneMicro(7.0, 7.0, 2.0, hero, withLoops: false);
            Assert.Equal("poly", z.Type);
            Assert.Contains(z.JumpCells, j => j.X == 5 && j.Y == 9);
            // (4.6, 9.4): 0.57 м от прыжковой клетки (5,9), 3.39 м от старта —
            // дальше бюджета + Pad (2.85): пешком сюда нельзя.
            Assert.Equal(LandReject.OutOfZone, LandingRules.Check(z, 4.6, 9.4, w, hero));
            Assert.False(z.CanLand(4.6, 9.4, w, hero));
        }

        [Fact]
        public void SmallBudget_ClickOnlyInJumpDisk_TooFar_NoApSpent()
        {
            var (w, hero) = Scene();
            hero.Statuses["slow"] = new StatusInstance { Turns = 2, Power = 1 }; // MovePerAp 4·0.6 → 2
            Assert.Equal(2, hero.MovePerAp);
            var ui = new ToastRecordingUi();
            var c = new Combat(w, ui);
            hero.Ap = 3;
            c.ClickMoveOrAttack(hero, 4, 9, 4.4, 9.4); // тайл 4 = [3.5, 4.5) — единая сетка
            Assert.Equal(3, hero.Ap);
            Assert.Equal(7, hero.X);
            Assert.Equal("Слишком далеко", ui.Toasts.LastOrDefault());
        }

        [Fact]
        public void NormalBudget_JumpCellsWithinReach_StillWalkable()
        {
            // При бюджете 4 м прыжковые клетки пола в 1–2 шагах по-прежнему
            // доступны пешком — их покрывают круги пути.
            var (w, hero) = Scene();
            var z = w.MoveZoneMicro(7.0, 7.0, 4.0, hero, withLoops: false);
            int n = 0;
            foreach (var j in z.JumpCells)
            {
                if (!w.CanWalk(j.X, j.Y) || w.ActorAt(j.X, j.Y) != null) continue;
                n++;
                Assert.True(z.CanLand(j.X, j.Y, w, hero), $"прыжковая клетка пола ({j.X},{j.Y}) при бюджете 4 — пешком");
            }
            Assert.True(n >= 10, $"проверено клеток: {n}");
        }

        [Fact]
        public void Disks_AreOnlyPathDisks()
        {
            var (w, hero) = Scene();
            var z = w.MoveZoneMicro(7.0, 7.0, 2.0, hero, withLoops: false);
            Assert.Equal(z.Cost.Count, z.Disks.Count);
        }
    }
}
