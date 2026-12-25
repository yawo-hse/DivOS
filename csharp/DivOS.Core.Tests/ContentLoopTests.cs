// =============================================================
// Каркас контентного контура (заготовка саги «Кампания», решение юзера
// 2026-12: кампания — в следующей саге, сейчас скелет вертикального среза):
//  - карточки ядра: ITEMS / PERKS / ENCOUNTERS / CAMPAIGNS (Content.*);
//  - HeroProgress: что переносится между боями (уровень, опыт,
//    заклинания, предметы, перки, HP) — правила уровня из Actor;
//  - CampaignRun: машина состояний кампании (встреча → награды → дальше);
//  - IDirector: режиссёр раунда; ScriptedDirector — детерминированный
//    скрипт; LLM подменяет его тем же контрактом (ParsedResponse →
//    DM.ApplyEvent/ApplyActions с валидацией ядра), FallbackDirector —
//    откат на скрипт.
// =============================================================
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using DivOS.Core;
using Xunit;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests;

public class ContentCardsTests
{
    [Fact]
    public void Cards_AllReferencesResolve()
    {
        foreach (var kv in Content.ENCOUNTERS)
        {
            var e = kv.Value;
            Assert.Equal(kv.Key, e.Id);
            Assert.True(e.MapId == null || ResolveMap(e.MapId) != null, $"{e.Id}: карта {e.MapId}");
            foreach (var s in e.Spawns) Assert.True(CREATURES.ContainsKey(s.Template), $"{e.Id}: существо {s.Template}");
            foreach (var t in e.Reinforcements) Assert.True(CREATURES.ContainsKey(t), $"{e.Id}: подкрепление {t}");
            foreach (var i in e.Reward.Items.Keys) Assert.True(Content.ITEMS.ContainsKey(i), $"{e.Id}: предмет {i}");
            foreach (var sp in e.Reward.Spells) Assert.True(SPELLS.ContainsKey(sp), $"{e.Id}: заклинание {sp}");
        }
        foreach (var c in Content.CAMPAIGNS.Values)
        {
            Assert.NotEmpty(c.Encounters);
            foreach (var id in c.Encounters) Assert.True(Content.ENCOUNTERS.ContainsKey(id), $"{c.Id}: встреча {id}");
        }
        foreach (var cls in CLASSES)
            foreach (var i in cls.Value.StartItems.Keys) Assert.True(Content.ITEMS.ContainsKey(i), $"{cls.Key}: стартовый предмет {i}");
        Assert.True(Content.ITEMS.ContainsKey("stickyGloves"), "предмет опции StickyGloves");
        foreach (var kv in Content.PERKS) Assert.Equal(kv.Key, kv.Value.Id);
    }

    [Fact]
    public void StarterEncounter_IsExactlyTheLegacySkirmish()
    {
        // StartGame берёт спавны из карточки starter_skirmish — расстановка
        // та же, что была захардкожена (поведение не меняется).
        var loop = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask);
        loop.StartGame("mage");
        var enemies = loop.World.AllActors().Where(a => a.Team == "enemy").Select(a => (a.Template, a.X, a.Y)).OrderBy(t => t.X).ThenBy(t => t.Y).ToList();
        var want = new[] { ("goblin", 2, 3), ("goblin", 5, 3), ("archer", 16, 3), ("slime", 7, 9), ("brute", 16, 10), ("mage_foe", 14, 6) }
            .OrderBy(t => t.Item2).ThenBy(t => t.Item3).ToList();
        Assert.Equal(want, enemies);
        Assert.Equal(want.Count, Content.ENCOUNTERS[Content.DefaultEncounterId].Spawns.Count);
    }
}

public class HeroProgressTests
{
    [Fact]
    public void NewProgress_MatchesFreshHero()
    {
        var p = HeroProgress.New("mage");
        var hero = ActorFactory.CreateHero("mage", 0, 0);
        Assert.Equal(1, p.Level);
        Assert.Equal(0, p.Xp);
        Assert.Equal(hero.Spells, p.Spells);
        Assert.Equal(hero.Items, p.Items);
        Assert.Empty(p.Perks);
        Assert.Null(p.Hp); // полное HP
    }

    [Fact]
    public void ApplyTo_Level_ReplaysActorLevelRules()
    {
        // Эталон — настоящий герой, прокачанный через Actor.GainXp.
        var leveled = ActorFactory.CreateHero("mage", 0, 0);
        leveled.GainXp(200);
        var p = HeroProgress.Capture(leveled);
        var fresh = ActorFactory.CreateHero("mage", 0, 0);
        p.ApplyTo(fresh);
        Assert.Equal(leveled.Level, fresh.Level);
        Assert.Equal(leveled.Xp, fresh.Xp);
        Assert.Equal(leveled.MaxHp, fresh.MaxHp);
        Assert.Equal(leveled.MaxMp, fresh.MaxMp);
        Assert.Equal(leveled.Str, fresh.Str);
        Assert.Equal(leveled.Spells.OrderBy(s => s), fresh.Spells.OrderBy(s => s));
    }

    [Fact]
    public void ApplyTo_PerksItemsHp()
    {
        var p = HeroProgress.New("warrior");
        string perk = Content.PERKS.Keys.First(k => Content.PERKS[k].MaxHpBonus > 0);
        p.Perks.Add(perk);
        p.Items["potion"] = 5;
        p.Hp = 10;
        var hero = ActorFactory.CreateHero("warrior", 0, 0);
        int baseMax = hero.MaxHp;
        p.ApplyTo(hero);
        Assert.Equal(baseMax + Content.PERKS[perk].MaxHpBonus, hero.MaxHp);
        Assert.Equal(5, hero.Items["potion"]);
        Assert.Equal(10, hero.Hp);
        // Capture после боя снимает HP и не задваивает бонус перка.
        var again = HeroProgress.Capture(hero, p.Perks);
        var h2 = ActorFactory.CreateHero("warrior", 0, 0);
        again.ApplyTo(h2);
        Assert.Equal(hero.MaxHp, h2.MaxHp);
    }

    [Fact]
    public void Json_RoundTrip_And_Validate()
    {
        var p = HeroProgress.New("trickster");
        p.Level = 3; p.Xp = 7; p.Items["stickyGloves"] = 1; p.Perks.Add(Content.PERKS.Keys.First()); p.Hp = 12;
        var back = HeroProgress.FromJson(p.ToJson());
        Assert.Equal(p.ToJson(), back.ToJson());
        Assert.Empty(back.Validate());
        back.Items["нет_такого"] = 1; back.Spells.Add("нет_заклинания"); back.Perks.Add("нет_перка");
        Assert.Equal(3, back.Validate().Count);
    }
}

public class CampaignRunTests
{
    static string Cid => Content.CAMPAIGNS.Keys.First();

    [Fact]
    public void Start_FirstEncounter_InProgress()
    {
        var run = CampaignRun.Start(Cid, "mage");
        Assert.Equal(CampaignStatus.InProgress, run.Status);
        Assert.Equal(0, run.Index);
        Assert.Equal(Content.CAMPAIGNS[Cid].Encounters[0], run.Current.Id);
        Assert.Equal("mage", run.Progress.HeroClass);
    }

    [Fact]
    public void Victory_GrantsRewards_AndAdvances_ToCampaignVictory()
    {
        var run = CampaignRun.Start(Cid, "mage");
        int n = Content.CAMPAIGNS[Cid].Encounters.Count;
        for (int i = 0; i < n; i++)
        {
            var enc = run.Current;
            var before = run.Progress;
            int potions = before.Items.TryGetValue("potion", out var pc) ? pc : 0;
            run.CompleteEncounter("victory", before);
            if (enc.Reward.Items.TryGetValue("potion", out var add))
                Assert.Equal(potions + add, run.Progress.Items["potion"]);
            Assert.True(run.Progress.Level > before.Level || run.Progress.Xp >= before.Xp || enc.Reward.Xp == 0, "опыт начислен");
            if (enc.Reward.PerkChoices > 0)
            {
                Assert.Equal(enc.Reward.PerkChoices, run.PerkOffer.Count);
                Assert.True(run.ChoosePerk(run.PerkOffer[0]));
                Assert.Empty(run.PerkOffer);
            }
        }
        Assert.Equal(CampaignStatus.Victory, run.Status);
        Assert.Null(run.Current);
    }

    [Fact]
    public void Defeat_EndsRun_NoAdvance()
    {
        var run = CampaignRun.Start(Cid, "warrior");
        run.CompleteEncounter("defeat", run.Progress);
        Assert.Equal(CampaignStatus.Defeat, run.Status);
        Assert.Equal(0, run.Index);
        Assert.Throws<InvalidOperationException>(() => run.CompleteEncounter("victory", run.Progress));
    }

    [Fact]
    public void PerkOffer_Deterministic_NoOwned_AndJsonRoundTrip()
    {
        var a = CampaignRun.Start(Cid, "mage", seed: 42);
        var b = CampaignRun.Start(Cid, "mage", seed: 42);
        var offerA = a.MakePerkOffer(2);
        Assert.Equal(offerA, b.MakePerkOffer(2));
        Assert.Equal(offerA.Count, offerA.Distinct().Count());
        a.ChoosePerk(offerA[0]);
        Assert.DoesNotContain(offerA[0], a.MakePerkOffer(Content.PERKS.Count));
        Assert.False(a.ChoosePerk("нет_перка"));
        var back = CampaignRun.FromJson(a.ToJson());
        Assert.Equal(a.ToJson(), back.ToJson());
    }

    [Fact]
    public void GameLoop_StartEncounter_AppliesProgress_AndSpawns()
    {
        var run = CampaignRun.Start(Cid, "mage");
        run.Progress.Level = 3;
        var loop = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask);
        loop.StartEncounter(run.Current, run.Progress);
        Assert.Equal(3, loop.Hero.Level);
        Assert.Equal("mage", loop.HeroClass);
        int want = run.Current.Spawns.Count(s => loop.World.CanWalk(s.X, s.Y));
        Assert.Equal(want, loop.World.AllActors().Count(a => a.Team == "enemy"));
        Assert.Same(run.Current, loop.Encounter);
    }
}

public class DirectorTests
{
    static (World w, Combat c, DM dm, Actor hero) Scene()
    {
        var w = new World(STARTER_MAP);
        var ui = new NoopUi();
        var c = new Combat(w, ui);
        var dm = new DM(w, c, ui);
        var hero = ActorFactory.CreateHero("mage", 10, 12);
        hero.World = w; w.AddActor(hero);
        return (w, c, dm, hero);
    }

    static EncounterDef Enc(int budget = 30, int every = 2, bool mercy = true) => new EncounterDef
    {
        Id = "t", Name = "тест", ReinforceBudget = budget, ReinforceEvery = every, Mercy = mercy,
        Reinforcements = new List<string> { "goblin", "slime", "brute" },
    };

    [Fact]
    public async Task Scripted_Deterministic_SameSeed()
    {
        var ctx = new DirectorContext { Turn = 4, HeroHp = 20, HeroMaxHp = 28, EnemiesAlive = 1, Encounter = Enc() };
        var a = await new ScriptedDirector(7).PlanRoundAsync(ctx);
        var b = await new ScriptedDirector(7).PlanRoundAsync(ctx);
        Assert.Equal(a.Narration, b.Narration);
        Assert.Equal(a.Event?.Type, b.Event?.Type);
        Assert.Equal(a.Event?.Creature, b.Event?.Creature);
    }

    [Fact]
    public async Task Scripted_Reinforces_OnCadence_WithinBudget()
    {
        var d = new ScriptedDirector(1);
        var enc = Enc(budget: 12, every: 2, mercy: false);
        var off = await d.PlanRoundAsync(new DirectorContext { Turn = 3, HeroHp = 20, HeroMaxHp = 20, Encounter = enc });
        Assert.NotEqual("spawn", off.Event?.Type);
        var on = await d.PlanRoundAsync(new DirectorContext { Turn = 4, HeroHp = 20, HeroMaxHp = 20, Encounter = enc });
        Assert.Equal("spawn", on.Event?.Type);
        Assert.True(Content.ThreatOf(on.Event.Creature) <= 12, $"{on.Event.Creature} дороже бюджета");
        var spent = await d.PlanRoundAsync(new DirectorContext { Turn = 6, HeroHp = 20, HeroMaxHp = 20, Encounter = enc, ReinforceSpent = 12 });
        Assert.NotEqual("spawn", spent.Event?.Type);
    }

    [Fact]
    public async Task Scripted_Mercy_HealsLowHero_Once()
    {
        var d = new ScriptedDirector(1);
        var enc = Enc(budget: 0);
        var low = await d.PlanRoundAsync(new DirectorContext { Turn = 1, HeroHp = 3, HeroMaxHp = 28, Encounter = enc });
        Assert.Equal("heal", low.Event?.Type);
        var again = await d.PlanRoundAsync(new DirectorContext { Turn = 2, HeroHp = 3, HeroMaxHp = 28, Encounter = enc, MercyUsed = true });
        Assert.NotEqual("heal", again.Event?.Type);
    }

    sealed class Throwing : IDirector { public string Source => "llm"; public Task<ParsedResponse> PlanRoundAsync(DirectorContext ctx) => throw new Exception("нет сети"); }
    sealed class Silent : IDirector { public string Source => "llm"; public Task<ParsedResponse> PlanRoundAsync(DirectorContext ctx) => Task.FromResult<ParsedResponse>(null); }
    sealed class Fixed : IDirector
    {
        public ParsedResponse R; public string Source => "llm";
        public Task<ParsedResponse> PlanRoundAsync(DirectorContext ctx) => Task.FromResult(R);
    }

    [Fact]
    public async Task Fallback_UsesScript_WhenPrimaryFailsOrSilent()
    {
        var ctx = new DirectorContext { Turn = 1, HeroHp = 20, HeroMaxHp = 20, Encounter = Enc(budget: 0) };
        var f1 = new FallbackDirector(new Throwing(), new ScriptedDirector(1));
        Assert.NotNull(await f1.PlanRoundAsync(ctx));
        Assert.Equal("script", f1.LastSource);
        var f2 = new FallbackDirector(new Silent(), new ScriptedDirector(1));
        await f2.PlanRoundAsync(ctx);
        Assert.Equal("script", f2.LastSource);
        var f3 = new FallbackDirector(new Fixed { R = new ParsedResponse { Narration = "LLM" } }, new ScriptedDirector(1));
        Assert.Equal("LLM", (await f3.PlanRoundAsync(ctx)).Narration);
        Assert.Equal("llm", f3.LastSource);
    }

    [Fact]
    public async Task DM_RunDirectorRound_AppliesThroughCore_AndTracksBudget()
    {
        var (w, _, dm, hero) = Scene();
        int before = w.AllActors().Count(a => a.Team == "enemy");
        var fake = new Fixed { R = new ParsedResponse { Narration = "Подкрепление!", Event = new DMEvent { Type = "spawn", Creature = "goblin", Count = 2 } } };
        var res = await dm.RunDirectorRound(fake, hero, Enc());
        Assert.Equal("llm", res.Source);
        Assert.Equal(before + 2, w.AllActors().Count(a => a.Team == "enemy"));
        Assert.Equal(2 * Content.ThreatOf("goblin"), dm.ReinforceSpent);
        // Ядро валидирует: несуществующее существо не появляется, бюджет не тратится.
        fake.R = new ParsedResponse { Event = new DMEvent { Type = "spawn", Creature = "dragon", Count = 1 } };
        await dm.RunDirectorRound(fake, hero, Enc());
        Assert.Equal(before + 2, w.AllActors().Count(a => a.Team == "enemy"));
        Assert.Equal(2 * Content.ThreatOf("goblin"), dm.ReinforceSpent);
    }

    [Fact]
    public async Task LlmDirector_WithFallback_FallsBackToScript_Offline()
    {
        var (_, _, dm, hero) = Scene();
        var d = new FallbackDirector(new LlmDirector(dm, hero), new ScriptedDirector(3));
        var res = await dm.RunDirectorRound(d, hero, Enc(budget: 0));
        Assert.Equal("script", res.Source);
        Assert.False(string.IsNullOrEmpty(res.Narration));
    }
}
