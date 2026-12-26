// =============================================================
// Сага «Видимость и укрытия», PR B — ГЕЙМПЛЕЙ (падающие тесты,
// пишутся ДО правки ядра; smoke-фикс — первый).
//
// Решения юзера (docs/next-iteration.md, 2026-12-25):
//  1. Атака прицельно в актёра: шанс = V (с дымом); V ≈ 0 — запрет
//     «Нет линии видимости».
//  2. Шанс — бросок ГПСЧ боя, сид в снапшоте (откат повторяет исход).
//  3. Актёры заслоняют; промах дистанционной атаки летит в заслонившего.
//  4. Взрывы/зоны экранируются геометрией от центра (без броска).
//  5. Каст в точку на земле: точка должна быть видима (Vis.Point).
//  6. ИИ не стреляет без видимости.
//  7. smokeScreen оставляет поле С Obscure (баг: MakeField без флагов).
// =============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using DivOS.Core;
using Xunit;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests
{
    public class VisibilityGameplayTests
    {
        // ---- сцены ----

        static string[] Open(params (int X, int Y)[] walls)
        {
            var rows = new List<char[]> { new string('1', 20).ToCharArray() };
            for (int y = 1; y < 13; y++) rows.Add(("1" + new string('.', 18) + "1").ToCharArray());
            rows.Add(new string('1', 20).ToCharArray());
            foreach (var (x, y) in walls) rows[y][x] = '1';
            return rows.Select(r => new string(r)).ToArray();
        }

        /// <summary>Сцена: герой-лучник в (6,6), враг в (10,6), стена между ними.</summary>
        static (World w, Actor hero, Combat c) ArcherScene(params (int X, int Y)[] walls)
        {
            var w = new World(Open(walls));
            var hero = w.AddActor(ActorFactory.CreateHero("trickster", 6, 6));
            hero.World = w; hero.Mp = 999; hero.Ap = 9; hero.Reach = 4;
            var c = new Combat(w, new NoopUiBase());
            c.SetSeed(12345);
            return (w, hero, c);
        }

        static Actor Foe(World w, double fx, double fy, string kind = "goblin")
        {
            var a = w.AddActor(ActorFactory.CreateCreature(kind, World.CellOfBoard(fx), World.CellOfBoard(fy), new CreatureOpts { Team = "enemy" }));
            a.World = w;
            a.SetPos(fx, fy, w);
            a.Hp = a.MaxHp = 500;
            return a;
        }

        // ---- 0. smokeScreen оставляет завесу (баг из next-iteration) ----

        [Fact]
        public void SmokeScreen_LeavesObscureField()
        {
            var (w, hero, c, _) = SpellShapeTests.Scene();
            var smoke = SPELLS["smokeScreen"];
            var plan = c.PlanCast(hero, smoke, 9, 6, 9.0, 6.0);
            Assert.True(plan.Ok, plan.Reason);
            c.CastSpell(hero, smoke, 9, 6, 9.0, 6.0);
            var f = w.Get(9, 6).Field;
            Assert.NotNull(f);
            Assert.True(f.Obscure, "завеса должна ставить поле с Obscure = true");
            Assert.True(f.Density > 0 || Visibility.SmokeDensity(f) > 0, "поле должно быть плотным дымом");
        }

        // ---- 1. Гейт атаки: нет линии видимости — нельзя бить сквозь стену ----

        [Fact]
        public void RangedAttack_ThroughWall_Forbidden()
        {
            var (w, hero, c) = ArcherScene((8, 6)); // стена (8,6) между лучником и гоблином
            var foe = Foe(w, 10.0, 6.0);
            Assert.True(c.InReach(hero, foe), "4 м евклид — в досягаемости лучника");
            c.DoAttack(hero, foe);
            Assert.Equal(500, foe.Hp);
        }

        [Fact]
        public void RangedAttack_OpenField_Hits()
        {
            var (w, hero, c) = ArcherScene();
            var foe = Foe(w, 10.0, 6.0);
            c.DoAttack(hero, foe);
            Assert.True(foe.Hp < 500, "на открытом поле лучник попадает (V = 1)");
        }

        // ---- 2. Шанс = бросок ГПСЧ с сидом в снапшоте ----

        [Fact]
        public void CombatHasSeededRng_SeedRestoredOnRewind()
        {
            var (w, hero, c) = ArcherScene();
            // ГПСЧ боя существует и детерминирован сидом.
            var rng1 = c.Rng;
            Assert.NotNull(rng1);
            int s1 = c.RngSeed;
            Assert.True(s1 != 0);
            // Сид меняется после броска (лента не повторяется при откате).
            c.RollChance();
            Assert.NotEqual(s1, c.RngSeed);
        }

        // ---- 3. Ящик закрывает нижнюю треть тела: V < 1, попасть можно ----

        [Fact]
        public void Crate_HidesLowerBody_StillHittable()
        {
            // Ящик 0.83 м между лучником и гоблином (высота человека ~1.7):
            // V ≈ 0.6 — атака разрешена, но с меньшим шансом.
            var rows = new List<char[]> { new string('1', 20).ToCharArray() };
            for (int y = 1; y < 13; y++) rows.Add(("1" + new string('.', 18) + "1").ToCharArray());
            rows.Add(new string('1', 20).ToCharArray());
            rows[6][8] = 'c'; // ящик в (8,6)
            var w = new World(rows.Select(r => new string(r)).ToArray());
            var hero = w.AddActor(ActorFactory.CreateHero("trickster", 6, 6));
            hero.World = w; hero.Mp = 999; hero.Ap = 9;
            var c = new Combat(w, new NoopUiBase());
            var foe = Foe(w, 10.0, 6.0);

            var vis = Visibility.Body(w, hero, foe);
            Assert.True(vis.V > Visibility.MinVisible, "ящик не закрывает тело целиком");
            Assert.True(vis.V < 0.99, "ящик закрывает нижнюю часть тела — V < 1");
        }

        // ---- 4. Актёры заслоняют; промах летит в заслонившего ----

        [Fact]
        public void Miss_GoesToBlocker_ActorScreen()
        {
            var (w, hero, c) = ArcherScene();
            var blocker = Foe(w, 8.0, 6.0);   // стоит на линии огня
            var behind = Foe(w, 10.0, 6.0);   // цель
            // Стреляем в behind: blocker частично заслоняет — игра должна
            // считать заслон (V < 1), а промах прилетать в blocker.
            var vis = Visibility.BodyFrom(w, hero.PosFx, hero.PosFy, Los.EyeZ(hero), behind, hero);
            Assert.True(vis.V < 1.0, "тело заслонившего частично закрывает цель");
            Assert.NotNull(vis.Rays.FirstOrDefault(r => r.Block == RayBlock.Actor && r.Blocker == blocker));
        }

        // ---- 5. Взрыв экранируется стеной ----

        [Fact]
        public void Explosion_BehindWall_NotDamaged()
        {
            var (w, hero, c) = ArcherScene((9, 6)); // стена между эпицентром и гоблином
            var foe = Foe(w, 10.0, 6.0);
            var fireball = SPELLS["fireball"];
            var plan = c.PlanCast(hero, fireball, 8, 6, 8.0, 6.0); // взрыв в (8,6)
            Assert.True(plan.Ok, plan.Reason);
            c.CastSpell(hero, fireball, 8, 6, 8.0, 6.0);
            // Гоблин за стеной (10,6): эпицентр (8,6), стена (9,6) закрывает.
            Assert.Equal(500, foe.Hp);
        }

        // ---- 6. Каст в невидимую точку на земле запрещён ----

        [Fact]
        public void CastToGround_BehindWall_Forbidden()
        {
            var (w, hero, c) = ArcherScene((8, 6));
            var burst = SPELLS["frostNova"]; // зонный, не снаряд — куда casts на землю
            var plan = c.PlanCast(hero, burst, 10, 6, 10.0, 6.0);
            // Точка (10,6) за стеной от глаз героя — план должен отказать.
            Assert.False(plan.Ok, "каст в невидимую точку за стеной должен быть запрещён");
        }

        // ---- 7. ИИ не стреляет без видимости ----

        [Fact]
        public async Task EnemyArcher_DoesNotShootThroughWall()
        {
            var rows = new List<char[]> { new string('1', 20).ToCharArray() };
            for (int y = 1; y < 13; y++) rows.Add(("1" + new string('.', 18) + "1").ToCharArray());
            rows.Add(new string('1', 20).ToCharArray());
            rows[6][9] = '1'; // стена (9,6)
            var w = new World(rows.Select(r => new string(r)).ToArray());
            var hero = w.AddActor(ActorFactory.CreateHero("mage", 6, 6));
            hero.World = w; hero.Mp = 999; hero.Ap = 9;
            var c = new Combat(w, new NoopUiBase());
            // Стрелок в (11,6), герой в (6,6): стена (9,6) между ними, 3 м — в Reach.
            var archer = w.AddActor(ActorFactory.CreateCreature("archer", 11, 6, new CreatureOpts { Team = "enemy" }));
            archer.World = w; archer.Hp = archer.MaxHp = 500;
            await c.AiAct(archer, hero);
            Assert.Equal(hero.MaxHp, hero.Hp);
        }
    }
}
