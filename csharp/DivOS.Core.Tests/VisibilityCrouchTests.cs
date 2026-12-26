// =============================================================
// Сага «Видимость и укрытия», PR D — приседание.
// Решения: 0 ОД, ходьба ×0.5 бюджета, глаза ~1.0 м, рост ~1.1 м,
// ИИ тоже приседает. Откат снапшота возвращает позу.
// =============================================================

using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests
{
    public class VisibilityCrouchTests
    {
        static string[] Open(params (int X, int Y, char Tile)[] props)
        {
            var rows = new List<char[]> { new string('1', 20).ToCharArray() };
            for (int y = 1; y < 13; y++) rows.Add(("1" + new string('.', 18) + "1").ToCharArray());
            rows.Add(new string('1', 20).ToCharArray());
            foreach (var (x, y, tile) in props) rows[y][x] = tile;
            return rows.Select(r => new string(r)).ToArray();
        }

        static (World w, Actor hero, Combat c) HeroScene(params (int X, int Y, char Tile)[] props)
        {
            var w = new World(Open(props));
            var hero = w.AddActor(ActorFactory.CreateHero("mage", 6, 6));
            hero.World = w; hero.Mp = 999; hero.Ap = 3;
            var c = new Combat(w, new NoopUi());
            c.SetSeed(7);
            return (w, hero, c);
        }

        static Actor Foe(World w, int x, int y, string kind = "archer")
        {
            var a = w.AddActor(ActorFactory.CreateCreature(kind, x, y, new CreatureOpts { Team = "enemy" }));
            a.World = w; a.Hp = a.MaxHp = 500;
            return a;
        }

        [Fact]
        public void ToggleCrouch_CostsZeroAp()
        {
            var (_, hero, c) = HeroScene();
            int ap = hero.Ap;
            c.ToggleCrouch(hero);
            Assert.True(hero.Crouched);
            Assert.Equal(ap, hero.Ap);
            c.ToggleCrouch(hero);
            Assert.False(hero.Crouched);
            Assert.Equal(ap, hero.Ap);
        }

        [Fact]
        public void Crouch_HeroHeightAndEyes_MatchSpec()
        {
            var (_, hero, c) = HeroScene();
            c.ToggleCrouch(hero);
            Assert.Equal(1.1, Scale.ActorHeightM(hero), 2);
            Assert.InRange(Los.EyeZ(hero), 0.98, 1.05);
        }

        [Fact]
        public void Crouch_HalvesMoveBudget()
        {
            var (_, hero, c) = HeroScene();
            Assert.Equal(4, hero.MoveBudgetM, 6);
            c.ToggleCrouch(hero);
            Assert.Equal(2, hero.MoveBudgetM, 6);
            var goblin = ActorFactory.CreateCreature("goblin", 0, 0);
            goblin.Crouched = true;
            Assert.Equal(1.5, goblin.MoveBudgetM, 6);
        }

        [Fact]
        public void Crouch_HidesBehindBarrel()
        {
            // Бочка ~1.05 м: стоя глаза выше, в приседе тело ниже крышки.
            var (w, hero, _) = HeroScene((8, 6, 'b'));
            var foe = Foe(w, 10, 6);
            var stand = Visibility.Body(w, foe, hero);
            Assert.True(stand.Any, "стоя бочка не должна полностью закрывать героя");
            hero.Crouched = true;
            var crouch = Visibility.Body(w, foe, hero);
            Assert.True(crouch.V < stand.V - 0.2, $"присед за бочкой должен резать V: stand={stand.V:F2} crouch={crouch.V:F2}");
        }

        [Fact]
        public void Snapshot_RestoresCrouch()
        {
            var game = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask);
            game.StartGame("mage");
            game.ToggleCrouch();
            Assert.True(game.Hero.Crouched);
            game.CaptureSnapshot();
            game.ToggleCrouch();
            Assert.False(game.Hero.Crouched);
            Assert.True(game.GodRewind(1));
            Assert.True(game.Hero.Crouched);
        }

        [Fact]
        public async Task Ai_CrouchesBehindCrate()
        {
            // Ящик вплотную к стрелку: стоя луч ещё высокий, в приседе тело ниже крышки,
            // глаза ~1.0 всё ещё видят поверх 0.83.
            var w = new World(Open((9, 6, 'c')));
            var hero = w.AddActor(ActorFactory.CreateHero("mage", 6, 6));
            hero.World = w; hero.Ap = 3;
            var archer = Foe(w, 10, 6);
            archer.Reach = 4;
            var c = new FastNoWaitCombat(w, new NoopUi());
            c.SetSeed(3);
            await c.AiAct(archer, hero);
            Assert.True(archer.Crouched, "стрелок за ящиком должен присесть");
        }
    }

    class FastNoWaitCombat : Combat
    {
        public FastNoWaitCombat(World w, IUi ui) : base(w, ui) { }
        public override Task Wait(int ms) => Task.CompletedTask;
    }
}
