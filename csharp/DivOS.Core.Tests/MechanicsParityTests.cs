// Этап 1 рефакторинга: точечный порт ключевых parity-тестов механик,
// ранее покрытых только в удалённых legacy JS-тестах (mechanics/smoke).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Xunit;
using DivOS.Core;
using static DivOS.Core.Config;
using static DivOS.Core.Physics;

namespace DivOS.Core.Tests;

public class MechanicsParityTests
{
    [Fact]
    public void ComputeDamage_Formulas_Armor_Vulnerability_Resistance()
    {
        var noArmor = new Actor(new ActorOpts { Name = "T", MaxHp = 100, Armor = 0 });
        var highArmor = new Actor(new ActorOpts { Name = "T", MaxHp = 100, Armor = 10 });

        // physical/arcane: броня гасит 0.6 за единицу.
        Assert.Equal(10, ComputeDamage(10, "physical", noArmor, 1));
        Assert.Equal(4, ComputeDamage(10, "physical", highArmor, 1));
        // прочие стихии (fire и т.п.): броня гасит 0.25 за единицу.
        Assert.Equal(8, ComputeDamage(10, "fire", highArmor, 1));

        var vuln = new Actor(new ActorOpts { Name = "T", MaxHp = 100, Armor = 0 });
        vuln.Vulnerability["fire"] = 0.5;
        Assert.Equal(15, ComputeDamage(10, "fire", vuln, 1));

        var resist = new Actor(new ActorOpts { Name = "T", MaxHp = 100, Armor = 0 });
        resist.Resistance["fire"] = 0.5;
        Assert.Equal(5, ComputeDamage(10, "fire", resist, 1));

        Assert.Equal(20, ComputeDamage(10, "fire", noArmor, 2));
    }

    [Fact]
    public void Status_Apply_Tick_And_EndTurn_Decay()
    {
        var a = ActorFactory.CreateHero("warrior", 10, 12);
        ApplyStatus(a, "burn", 1, 3);
        Assert.True(a.Statuses.ContainsKey("burn"));

        int before = a.Hp;
        var ticks = TickStatuses(a, 1);
        Assert.NotEmpty(ticks);
        Assert.True(a.Hp < before);

        a.Statuses["burn"].Turns = 1;
        a.EndTurn();
        Assert.False(a.Statuses.ContainsKey("burn"));
    }

    [Fact]
    public void Combo_ChainLightning_DoesNotHitFriendlyAlly()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var hero = ActorFactory.CreateHero("mage", 10, 12);
        hero.World = w; w.AddActor(hero);

        var t = w.Get(6, 4);
        Assert.NotNull(t);
        var ally = ActorFactory.CreateCreature("goblin", 7, 4, new CreatureOpts { Team = "player", IsAlly = true });
        ally.World = w; w.AddActor(ally);
        var foe = ActorFactory.CreateCreature("goblin", 9, 4);
        foe.World = w; w.AddActor(foe);

        int allyHp = ally.Hp;
        var ctx = new SpellCtx { World = w, Combat = c, Origin = new Point(hero.X, hero.Y) };
        var res = ResolveCombo(ctx, t, "water", "electricity", 2);

        Assert.NotNull(res);
        Assert.DoesNotContain(res.Hits, h => h.Actor == ally);
        Assert.Equal(allyHp, ally.Hp);
        Assert.Contains(res.Hits, h => h.Actor == foe && h.Chain);
        Assert.True(foe.Hp < foe.MaxHp);
    }

    [Fact]
    public void GodMode_Blocks_DoT_Status_Ticks()
    {
        var hero = ActorFactory.CreateHero("mage", 10, 12);
        hero.GodMode = true;
        ApplyStatus(hero, "burn", 1, 2);
        ApplyStatus(hero, "poison", 1, 2);

        var ticks = TickStatuses(hero, 1);
        Assert.Empty(ticks);
        Assert.Equal(hero.MaxHp, hero.Hp);
        Assert.False(hero.IsDead);
    }

    [Fact]
    public async Task DM_ApplyActions_Tracks_Executed_And_Skipped()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var hero = ActorFactory.CreateHero("mage", 10, 12);
        hero.World = w; w.AddActor(hero);
        var foe = ActorFactory.CreateCreature("goblin", 5, 4);
        foe.World = w; w.AddActor(foe);

        var dm = new DM(w, c, ui);
        var actions = new List<DMAction>
        {
            new() { Who = foe.Id, Type = "move", X = 6, Y = 4 },
            new() { Who = 999999, Type = "wait" },
        };
        int executed = await dm.ApplyActions(actions, hero);
        Assert.Equal(1, executed);
        Assert.Equal(actions.Count - executed, 1);
    }
}
