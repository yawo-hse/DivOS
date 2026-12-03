// ============================================================
// DivOS.Core.Tests — зеркало test/smoke.mjs на C# (xUnit).
// 27 кейсов покрывают: комбо, бой, поля, пути, сценарного мастера,
// бочку, дружественный огонь, двойные имена, fireBoost и т.д.
// ============================================================
using DivOS.Core;
using static DivOS.Core.Config;
using static DivOS.Core.Physics;

namespace DivOS.Core.Tests;

public class SmokeTests
{
    private static (World w, Combat c, DM dm, Actor hero) Setup()
    {
        var ui = new NoopUi();
        var world = new World(STARTER_MAP);
        var combat = new Combat(world, ui);
        var dm = new DM(world, combat, ui);
        dm.SetConfig(new Dictionary<string, object> { ["enabled"] = false });
        var hero = ActorFactory.CreateHero("mage", 10, 12);
        hero.Ap = 3;
        hero.World = world;
        world.AddActor(hero);
        return (world, combat, dm, hero);
    }

    [Fact]
    public void Map_Size_20x14()
    {
        bool ok = true;
        for (int i = 0; i < STARTER_MAP.Length; i++)
        {
            if (STARTER_MAP[i].Length != 20) ok = false;
        }
        Assert.True(ok);
        Assert.Equal(20, MAP_W);
        Assert.Equal(14, MAP_H);
    }

    [Fact]
    public void Combo_Oil_Plus_Fireball_Explosion()
    {
        var (w, c, dm, hero) = Setup();
        hero.X = 4; hero.Y = 4; hero.Mp = hero.MaxMp;
        var oilTile = w.Get(3, 3);
        w.SetField(oilTile, MakeField("oil", 3, 1));
        c.CastSpell(hero, SPELLS["fireball"], 3, 3);
        var lastTwo = c.Log.TakeLast(2).Select(l => l.Text).ToList();
        string joined = string.Join(" | ", lastTwo);
        Assert.Contains("Взрыв", joined);
    }

    [Fact]
    public void Combo_Water_Plus_Lightning_Chain()
    {
        var (w, c, dm, hero) = Setup();
        hero.X = 9; hero.Y = 10; hero.Mp = hero.MaxMp;
        var waterTile = w.Get(9, 9);
        w.SetField(waterTile, MakeField("water", 3, 1));
        c.CastSpell(hero, SPELLS["lightning"], 9, 9);
        var lastTwo = c.Log.TakeLast(2).Select(l => l.Text).ToList();
        Assert.Contains("Молния", string.Join(" | ", lastTwo));
    }

    [Fact]
    public void Combo_Water_Plus_Fire_Steam()
    {
        var (w, c, dm, hero) = Setup();
        hero.X = 5; hero.Y = 6; hero.Mp = hero.MaxMp;
        c.CastSpell(hero, SPELLS["createWater"], 5, 5);
        hero.Mp = hero.MaxMp;
        c.CastSpell(hero, SPELLS["fireball"], 5, 5);
        var lastTwo = c.Log.TakeLast(2).Select(l => l.Text).ToList();
        Assert.Contains("Пар", string.Join(" | ", lastTwo));
    }

    [Fact]
    public void Attack_Hits_Enemy()
    {
        var (w, c, dm, hero) = Setup();
        var goblin = ActorFactory.CreateCreature("goblin", 10, 10);
        goblin.World = w; w.AddActor(goblin);
        hero.X = goblin.X; hero.Y = goblin.Y + 1 == goblin.Y ? goblin.Y - 1 : goblin.Y + 1;
        int hpBefore = goblin.Hp;
        c.DoAttack(hero, goblin);
        Assert.True(goblin.Hp < hpBefore);
        Assert.Contains(c.Log, l => l.Text.Contains("бьёт"));
    }

    [Fact]
    public async Task EnemyTurn_Runs()
    {
        var (w, c, dm, hero) = Setup();
        var enemy = w.Actors.FirstOrDefault(a => !a.IsPlayer && !a.IsDead);
        if (enemy == null)
        {
            enemy = ActorFactory.CreateCreature("goblin", 5, 5);
            enemy.World = w; w.AddActor(enemy);
        }
        await c.EnemyTurn(enemy);
        Assert.True(enemy.Ap == 0 || enemy.Ap == 3);
    }

    [Fact]
    public void ScriptedRound_ProducesNarration()
    {
        var (w, c, dm, hero) = Setup();
        var round = dm.ScriptedRound(hero, null);
        Assert.False(string.IsNullOrEmpty(round.Narration));
        Assert.Equal("script", round.Source);
    }

    [Fact]
    public async Task RunRound_NoLlm_FallsBackToScript()
    {
        var (w, c, dm, hero) = Setup();
        var res = await dm.RunRound(hero);
        Assert.Equal("script", res.Source);
    }

    [Fact]
    public void CrateDamage_DestroysCrate()
    {
        var (w, c, dm, hero) = Setup();
        var crate = w.Get(3, 2);
        Assert.Equal("Ящик", crate.Tile.Name);
        w.DamageTile(3, 2, 50);
        Assert.Equal("Земля", w.Get(3, 2).Tile.Name);
    }

    [Fact]
    public void SelfCast_DoesNotHitCaster()
    {
        var (w, c, dm, hero) = Setup();
        hero.X = 5; hero.Y = 5; hero.Mp = hero.MaxMp; hero.Hp = hero.MaxHp;
        int hpBefore = hero.Hp;
        var oilUnderHero = w.Get(5, 5);
        w.SetField(oilUnderHero, MakeField("oil", 3, 1));
        c.CastSpell(hero, SPELLS["fireball"], 5, 5);
        Assert.Equal(hpBefore, hero.Hp);
    }

    [Fact]
    public void Barrel_Explosion_Spills_Oil()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("mage", 10, 12);
        h.Ap = 3; h.World = w; h.Mp = h.MaxMp;
        w.AddActor(h);

        int bx = 5, by = 5;
        var bTile = w.Get(bx, by);
        bTile.Tile = TILES["BARREL"]; bTile.Id = TILES["BARREL"].Id; bTile.Hp = TILES["BARREL"].Hp; bTile.Field = null;
        bool broken = w.DamageTile(bx, by, 999);
        Assert.True(broken);
        Assert.Equal("Земля", w.Get(bx, by).Tile.Name);

        var neighbors = new[] { w.Get(4, 5), w.Get(6, 5), w.Get(5, 4), w.Get(5, 6) };
        int oilNeighbors = neighbors.Count(t => t.Field?.El == "oil");
        int walkableNeighbors = neighbors.Count(t => w.CanWalk(t.X, t.Y));
        Assert.Equal(walkableNeighbors, oilNeighbors);
    }

    [Fact]
    public void Combo_Slow_Dot_Statuses()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("mage", 10, 12);
        h.Ap = 3; h.World = w; h.Mp = h.MaxMp;
        w.AddActor(h);
        var ctx = new SpellCtx { World = w, Combat = c, Origin = new Point(h.X, h.Y) };

        var t1 = w.Get(5, 5);
        var e1 = ActorFactory.CreateCreature("goblin", 5, 5); e1.World = w; w.AddActor(e1);
        w.SetField(t1, MakeField("water", 3, 1));
        ResolveCombo(ctx, t1, "water", "earth", 1);
        Assert.True(e1.Statuses.ContainsKey("slow"));

        var t2 = w.Get(9, 9);
        var e2 = ActorFactory.CreateCreature("goblin", 9, 9); e2.World = w; w.AddActor(e2);
        w.SetField(t2, MakeField("poison", 3, 1));
        ResolveCombo(ctx, t2, "poison", "fire", 1);
        Assert.True(e2.Statuses.ContainsKey("poison"));

        var t3 = w.Get(13, 9);
        var e3 = ActorFactory.CreateCreature("goblin", 13, 9); e3.World = w; w.AddActor(e3);
        w.SetField(t3, MakeField("ice", 3, 1));
        ResolveCombo(ctx, t3, "ice", "fire", 1);
        Assert.True(e3.Statuses.ContainsKey("slow"));
    }

    [Fact]
    public void Combo_Power_Affects_Damage()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("mage", 10, 12);
        h.Ap = 3; h.World = w; h.Mp = 200;
        w.AddActor(h);

        var eA = ActorFactory.CreateCreature("goblin", 5, 5); eA.Hp = 9999; eA.MaxHp = 9999; eA.World = w; w.AddActor(eA);
        var eB = ActorFactory.CreateCreature("goblin", 9, 9); eB.Hp = 9999; eB.MaxHp = 9999; eB.World = w; w.AddActor(eB);

        h.X = 5; h.Y = 6;
        w.SetField(w.Get(5, 5), MakeField("oil", 3, 1));
        c.CastSpell(h, SPELLS["flameWall"], 5, 5);

        h.X = 9; h.Y = 10;
        c.CastSpell(h, SPELLS["fireball"], 9, 9);

        int dmgA = 9999 - eA.Hp;
        int dmgB = 9999 - eB.Hp;
        Assert.True(dmgB > dmgA, $"Ожидалось dmgB ({dmgB}) > dmgA ({dmgA})");
    }

    [Fact]
    public void Combo_OnShape_RunsOnce()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("mage", 10, 12);
        h.Ap = 3; h.World = w; h.Mp = 200;
        w.AddActor(h);

        h.X = 5; h.Y = 11;
        for (int y = 5; y <= 7; y++) w.SetField(w.Get(5, y), MakeField("water", 3, 1));
        c.CastSpell(h, SPELLS["lightning"], 5, 5);

        int comboCount = c.Log.Count(l => l.Text.Contains("Комбинация"));
        Assert.Equal(1, comboCount);
    }

    [Fact]
    public void Field_Acts_On_Entry()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("warrior", 10, 12);
        h.Ap = 3; h.World = w; h.Mp = 0;
        w.AddActor(h);

        w.SetField(w.Get(5, 5), MakeField("fire", 3, 1));
        int hp0 = h.Hp;
        h.X = 5; h.Y = 4;
        c.DoMove(h, 5, 5);
        Assert.True(h.Hp < hp0);
        Assert.True(h.Statuses.ContainsKey("burn"));

        h.Hp = h.MaxHp; h.Statuses.Clear();
        w.SetField(w.Get(7, 7), MakeField("poison", 3, 1));
        h.X = 7; h.Y = 6;
        c.DoMove(h, 7, 7);
        Assert.True(h.Statuses.ContainsKey("poison"));

        h.Statuses.Clear();
        w.SetField(w.Get(9, 9), MakeField("earth", 3, 1));
        h.X = 9; h.Y = 8;
        c.DoMove(h, 9, 9);
        Assert.True(h.Statuses.ContainsKey("slow"));
    }

    [Fact]
    public void Mana_Restored_Per_Round()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("mage", 10, 12); h.World = w; w.AddActor(h);
        var e = ActorFactory.CreateCreature("mage_foe", 4, 4); e.World = w; w.AddActor(e);

        h.Mp = 0; e.Mp = 0;
        c.StartTurn(h);
        bool heroOk = h.Mp == h.MaxMp;
        c.StartTurn(e);
        bool enemyNo = e.Mp == 0;
        h.Mp = 0;
        c.StartTurn(h);
        bool heroOk2 = h.Mp == h.MaxMp;

        Assert.True(heroOk && enemyNo && heroOk2);
    }

    [Fact]
    public void FindPath_IncludesGoal()
    {
        var w = new World(STARTER_MAP);
        var path = w.FindPath(5, 5, 8, 5);
        Assert.NotNull(path);
        Assert.Equal(8, path[path.Count - 1].X);
        Assert.Equal(5, path[path.Count - 1].Y);
    }

    [Fact]
    public void FindPath_ToActorCell_Works()
    {
        var w = new World(STARTER_MAP);
        var hero = ActorFactory.CreateHero("warrior", 10, 12); hero.World = w; w.AddActor(hero);
        hero.X = 8; hero.Y = 8;
        var path = w.FindPath(5, 5, 8, 8);
        Assert.NotNull(path);
    }

    [Fact]
    public void Click_Respects_Path()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("warrior", 10, 12);
        h.Ap = 3; h.World = w; w.AddActor(h);

        h.X = 5; h.Y = 5;
        var boxTile = w.Get(5, 6);
        boxTile.Tile = new TileDef { Id = 4, Name = "Ящик", Solid = true, Destructible = true, Hp = 20, Element = null };
        boxTile.Id = 4; boxTile.Hp = 20;
        foreach (var (wx, wy) in new[] { (4, 7), (6, 7), (5, 8) })
        {
            var wt = w.Get(wx, wy);
            wt.Tile = new TileDef { Id = 1, Name = "Стена", Solid = true, Destructible = false, Hp = 0, Element = null };
            wt.Id = 1;
        }
        c.HandleClick(5, 7);
        Assert.Equal(5, h.X);
        Assert.Equal(5, h.Y);

        h.X = 5; h.Y = 8;
        c.HandleClick(5, 9);
        Assert.Equal(5, h.X);
        Assert.Equal(9, h.Y);
    }

    [Fact]
    public void Bridge_Walkable_Ice_And_Bridge_On_Map()
    {
        Assert.False(TILES["BRIDGE"].Solid);
        string mapText = string.Join("", STARTER_MAP);
        Assert.Contains("7", mapText);
        Assert.Contains("8", mapText);

        var w = new World(STARTER_MAP);
        bool walkOk = false;
        for (int y = 0; y < STARTER_MAP.Length && !walkOk; y++)
        {
            for (int x = 0; x < STARTER_MAP[y].Length; x++)
            {
                if (STARTER_MAP[y][x] == '8' && w.CanWalk(x, y)) { walkOk = true; break; }
            }
        }
        Assert.True(walkOk);
    }

    [Fact]
    public void FireBoost_Doubles_Fire_Damage_In_Steam()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("mage", 10, 12); h.World = w; w.AddActor(h);
        var ctx = new SpellCtx { World = w, Combat = c, Origin = new Point(h.X, h.Y) };

        var t1 = w.Get(5, 5);
        var e1 = ActorFactory.CreateCreature("goblin", 5, 5); e1.World = w; w.AddActor(e1);
        w.SetField(t1, MakeField("water", 3, 1));
        var r1 = ResolveCombo(ctx, t1, "water", "fire", 2);
        Assert.True(r1.Hits[0].Dmg >= 2);

        var t2 = w.Get(9, 9);
        var e2 = ActorFactory.CreateCreature("goblin", 9, 9); e2.World = w; w.AddActor(e2);
        w.SetField(t2, MakeField("poison", 3, 1));
        var r2 = ResolveCombo(ctx, t2, "poison", "fire", 2);
        Assert.True(r2.Hits[0].Dmg < r1.Hits[0].Dmg);
    }

    [Fact]
    public void Combo_Long_Effects_Persist_On_Field()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("mage", 10, 12);
        h.Ap = 3; h.World = w; h.Mp = 200;
        w.AddActor(h);

        h.X = 5; h.Y = 5;
        w.SetField(w.Get(5, 5), MakeField("water", 3, 1));
        c.CastSpell(h, SPELLS["fireball"], 5, 5);
        var fieldAfter = w.Get(5, 5).Field;
        Assert.Equal("water", fieldAfter.El);
        Assert.True(fieldAfter.Obscure);
    }

    [Fact]
    public void Field_Tick_Damages_Actor_On_Fire()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("warrior", 10, 12); h.World = w; w.AddActor(h);
        w.SetField(w.Get(5, 5), MakeField("fire", 3, 1));
        h.X = 5; h.Y = 5;
        int hp0 = h.Hp;
        w.TickFields();
        Assert.True(h.Hp < hp0);
    }

    [Fact]
    public void Explosion_Knockback_Not_Doubled()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("mage", 10, 12);
        h.Ap = 3; h.World = w; h.Mp = h.MaxMp;
        w.AddActor(h);
        var kbEnemy = ActorFactory.CreateCreature("goblin", 6, 5);
        kbEnemy.Hp = 9999; kbEnemy.MaxHp = 9999; kbEnemy.World = w; w.AddActor(kbEnemy);

        h.X = 5; h.Y = 6;
        w.SetField(w.Get(5, 5), MakeField("oil", 3, 1));
        c.CastSpell(h, SPELLS["fireball"], 5, 5);
        Assert.Equal(7, kbEnemy.X);
        Assert.Equal(5, kbEnemy.Y);
    }

    [Fact]
    public void Enemy_Steps_Towards_Player()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("mage", 10, 12); h.World = w; w.AddActor(h);
        var g = ActorFactory.CreateCreature("goblin", 5, 5); g.World = w; w.AddActor(g);
        var step = c.StepTowards(g, h);
        Assert.NotNull(step);
        Assert.True(step.X != 5 || step.Y != 5);
        int distBefore = Math.Abs(5 - h.X) + Math.Abs(5 - h.Y);
        int distAfter = Math.Abs(step.X - h.X) + Math.Abs(step.Y - h.Y);
        Assert.True(distAfter < distBefore);
    }

    [Fact]
    public void Click_Outside_Highlight_Blocked()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("mage", 5, 5);
        h.Ap = 3; h.World = w; w.AddActor(h);
        var reach = w.Reachable(h.X, h.Y, h.MovePerAp);
        var green = reach.Select(t => $"{t.X},{t.Y}").ToHashSet();
        c.HandleClick(10, 10);
        Assert.Equal(5, h.X);
        Assert.Equal(5, h.Y);
        Assert.DoesNotContain("10,10", green);
        c.HandleClick(6, 6);
        Assert.Equal(6, h.X);
        Assert.Equal(6, h.Y);
    }

    [Fact]
    public void Fire_On_Steam_Hits_Harder_No_ReTrigger()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var h = ActorFactory.CreateHero("mage", 6, 6);
        h.Ap = 3; h.Mp = 99; h.World = w; w.AddActor(h);
        var plain = ActorFactory.CreateCreature("goblin", 4, 4); plain.World = w; w.AddActor(plain);
        var steamed = ActorFactory.CreateCreature("goblin", 8, 4); steamed.World = w; w.AddActor(steamed);
        w.SetField(w.Get(8, 4), MakeField("water", 4, 1, new FieldFlags { FireBoost = true, Obscure = true }));
        int hpPlain = plain.Hp;
        int hpSteam = steamed.Hp;
        c.CastSpell(h, SPELLS["fireball"], 4, 4);
        h.Mp = 99;
        c.CastSpell(h, SPELLS["fireball"], 8, 4);
        int comboAgain = c.Log.Count(l => l.Text.Contains("Комбинация"));
        Assert.Equal(0, comboAgain);
        Assert.True((hpSteam - steamed.Hp) > (hpPlain - plain.Hp));
    }

    [Fact]
    public async Task Two_Goblins_Action_By_Name_Nearest()
    {
        var ui = new NoopUi();
        var w = new World(STARTER_MAP);
        var c = new Combat(w, ui);
        var dm = new DM(w, c, ui);
        var h = ActorFactory.CreateHero("mage", 10, 12); h.World = w; w.AddActor(h);
        var near = ActorFactory.CreateCreature("goblin", 6, 3); near.Name = "Гоблин"; near.World = w; w.AddActor(near);
        var far = ActorFactory.CreateCreature("goblin", 2, 3); far.Name = "Гоблин"; far.World = w; w.AddActor(far);
        await dm.ApplyActions(new List<DMAction>
        {
            new() { Who = "Гоблин", Type = "move", X = 7, Y = 3 }
        }, h);
        Assert.Equal(7, near.X);
        Assert.Equal(3, near.Y);
        Assert.Equal(2, far.X);
    }

    [Fact]
    public void ConeTiles_Cardinal_No_Skip()
    {
        var w = new World(STARTER_MAP);
        var tiles = w.ConeTiles(5, 5, 2, 90, 4);
        Assert.Contains(tiles, t => t.X == 6 && t.Y == 5);
        Assert.Contains(tiles, t => t.X == 7 && t.Y == 5);
        Assert.Contains(tiles, t => t.X == 8 && t.Y == 5);
    }
}
