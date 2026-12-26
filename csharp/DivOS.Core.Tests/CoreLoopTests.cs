// =============================================================
// Тесты перенесённой игровой логики: живая среда (propagateFields),
// погода (tickWeather), игровой цикл (GameLoop) и прицеливание.
// Дополняют SmokeTests: здесь — то, что переехало из JS для /csharp/.
// =============================================================
using DivOS.Core;
using static DivOS.Core.Config;
using static DivOS.Core.Physics;

namespace DivOS.Core.Tests;

public class WorldEnvTests
{
    World NewWorld() => new World(STARTER_MAP);

    // Огонь растапливает лёд: клетка становится водой, поле — пар (obscure+fireBoost)
    [Fact]
    public void Propagate_Fire_Melts_Ice()
    {
        var w = NewWorld();
        var ice = w.Get(6, 9); // на карте есть лёд у (5..6, 9)
        Assert.Equal(TILES["ICE"], ice.Tile);
        w.SetField(ice, MakeField("fire", 3, 1));
        w.PropagateFields();
        Assert.Equal(TILES["WATER"], ice.Tile);
        var f = ice.Field;
        Assert.NotNull(f);
        Assert.Equal("water", f.El);
        Assert.True(f.Obscure);
        Assert.True(f.FireBoost);
    }

    // Регрессия краша из прод-отчёта (NRE в лямбде b__71_2): у соседа льда НЕТ поля —
    // третье условие «горячо рядом» читало n.Field.Lava без ?., падало
    // NullReferenceException на каждом конце хода (лёд не распадался, т.к.
    // TickFields падал до цикла распада, погода/победа пропускались).
    [Fact]
    public void Propagate_Ice_With_NullFieldNeighbor_DoesNotThrow()
    {
        var w = NewWorld();
        var ice = FloorWithNeighbor(w);
        w.SetField(ice, MakeField("ice", 3, 1));
        foreach (var n in w.OrthogonalNeighbors(ice.X, ice.Y)) n.Field = null;
        var ex = Record.Exception(() => w.PropagateFields());
        Assert.Null(ex);
        Assert.Equal("ice", ice.Field.El); // без огня рядом лёд жив
    }

    // Семантика «горячо рядом» после фикса: лёд от огня соседа превращается в воду
    [Fact]
    public void Propagate_Ice_Melts_When_Neighbor_On_Fire()
    {
        var w = NewWorld();
        var ice = FloorWithNeighbor(w);
        w.SetField(ice, MakeField("ice", 3, 1));
        var nb = w.OrthogonalNeighbors(ice.X, ice.Y).First(n => n != ice && n.Tile == TILES["FLOOR"]);
        w.SetField(nb, MakeField("fire", 3, 1));
        var ex = Record.Exception(() => w.PropagateFields());
        Assert.Null(ex);
        Assert.Equal("water", ice.Field.El);
    }

    static Cell FloorWithNeighbor(World w)
    {
        for (int y = 0; y < w.H; y++) for (int x = 0; x < w.W; x++)
        {
            var t = w.Get(x, y);
            if (t != null && t.Tile == TILES["FLOOR"] && w.OrthogonalNeighbors(x, y).Any(nn => nn.Tile == TILES["FLOOR"])) return t;
        }
        return null;
    }

    // Огонь перекидывается на соседнюю нефть (поле oil) и оставляет горение
    [Fact]
    public void Propagate_Fire_Ignites_Oil_Field()
    {
        var w = NewWorld();
        var fireTile = w.Get(4, 5);
        w.SetField(fireTile, MakeField("fire", 3, 1));
        var oilTile = w.Get(5, 5);
        w.SetField(oilTile, MakeField("oil", 3, 1));
        var events = w.PropagateFields();
        var f = oilTile.Field;
        Assert.NotNull(f);
        Assert.Equal("fire", f.El);
        Assert.Equal("burn", f.Dot);
        Assert.Contains(events, e => e.Kind == "ignite");
    }

    // Огонь поджигает горючую декорацию (куст): после сгорания остаётся огонь
    [Fact]
    public void Propagate_Fire_Burns_Bush()
    {
        var w = NewWorld();
        var fire = w.Get(4, 8);
        w.SetField(fire, MakeField("fire", 3, 1));
        // Куст на карте: (3, 7) — сосед по диагонали не сработает, ищем ортогонального соседа-куст
        var bush = new[] { w.Get(3, 8), w.Get(5, 8), w.Get(4, 7), w.Get(4, 9) }
            .FirstOrDefault(t => t.Tile == TILES["BUSH"]);
        if (bush == null)
        {
            // Гарантируем куст руками, если стартовая карта не даёт соседа
            bush = w.Get(5, 8);
            bush.Tile = TILES["BUSH"];
            bush.Id = TILES["BUSH"].Id;
            bush.Hp = TILES["BUSH"].Hp;
        }
        w.PropagateFields();
        Assert.Equal(TILES["FLOOR"], bush.Tile);
        Assert.NotNull(bush.Field);
        Assert.Equal("fire", bush.Field.El);
    }

    // Вода тушит соседний огонь (не лаву)
    [Fact]
    public void Propagate_Water_Extinguishes_Fire()
    {
        var w = NewWorld();
        var water = w.Get(6, 9);
        w.SetField(water, MakeField("water", 3, 1));
        var fire = w.Get(7, 9);
        w.SetField(fire, MakeField("fire", 3, 1));
        w.PropagateFields();
        Assert.Null(fire.Field);
    }

    // Яд движется по ветру: ветер на восток — облако сдвигается на клетку вправо
    [Fact]
    public void Propagate_Poison_Moves_With_Wind()
    {
        var w = NewWorld();
        w.SetWind(1, 0);
        var src = w.Get(4, 5);
        w.SetField(src, MakeField("poison", 3, 1));
        w.PropagateFields();
        Assert.Null(src.Field);
        var dest = w.Get(5, 5);
        Assert.NotNull(dest.Field);
        Assert.Equal("poison", dest.Field.El);
    }

    // Дождь создаёт лужи на сухих клетках и возвращает событие с текстом
    [Fact]
    public void TickWeather_Rain_Adds_Water_Fields()
    {
        var w = NewWorld();
        var before = w.Tiles.SelectMany(r => r).Count(t => t.Field != null);
        var res = w.TickWeather("rain");
        Assert.Equal("rain", res.Weather);
        Assert.NotEqual("rain", res.NextWeather);
        Assert.Contains(res.Events, e => e.Kind == "weather" && !string.IsNullOrEmpty(e.Text));
        var after = w.Tiles.SelectMany(r => r).Count(t => t.Field != null);
        Assert.True(after > before, "дождь должен добавить воду на сухие клетки");
    }

    // Гроза бьёт молнией по мокрым клеткам с актёрами и оглушает
    [Fact]
    public void TickWeather_Storm_Hits_Actors_On_Water()
    {
        var w = NewWorld();
        var water = w.Get(6, 9);
        w.SetField(water, MakeField("water", 3, 1));
        var hero = ActorFactory.CreateHero("warrior", 6, 9);
        hero.World = w;
        w.AddActor(hero);
        int hp0 = hero.Hp;
        var res = w.TickWeather("storm");
        Assert.True(hero.Hp < hp0, "гроза должна ударить по мокрой клетке с актёром");
        Assert.True(hero.Statuses.ContainsKey("stun") || hero.IsDead);
        Assert.Contains(res.Events, e => e.Kind == "weather_hit");
    }

    // Туман ставит obscure-поля вокруг выбранного центра
    [Fact]
    public void TickWeather_Fog_Covers_Tiles()
    {
        var w = NewWorld();
        var res = w.TickWeather("fog");
        var obscured = w.Tiles.SelectMany(r => r).Count(t => t.Field?.Obscure == true);
        Assert.True(obscured > 0, "туман должен оставить хотя бы одну клетку с obscure");
    }

    // Тик полей запускает распространение: огонь рядом с нефтью поджигает её
    [Fact]
    public void TickFields_Runs_Propagation()
    {
        var w = NewWorld();
        var fire = w.Get(4, 5);
        w.SetField(fire, MakeField("fire", 3, 1));
        var oil = w.Get(5, 5);
        w.SetField(oil, MakeField("oil", 3, 1));
        w.TickFields();
        Assert.NotNull(w.LastEnvEvents);
        Assert.Contains(w.LastEnvEvents, e => e.Kind == "ignite");
    }
}

public class TargetingTests
{
    // Дальность огненного шара: все клетки зоны в радиусе 6 вокруг героя
    [Fact]
    public void SpellRangeTiles_Fireball_Covers_Range()
    {
        var w = new World(STARTER_MAP);
        var hero = ActorFactory.CreateHero("mage", 5, 5);
        hero.World = w;
        w.AddActor(hero);
        var combat = new Combat(w, new NoopUi());
        var tiles = combat.SpellRangeTiles(hero, SPELLS["fireball"]);
        // (5+6, 5) в дальности, (5+7, 5) — нет
        Assert.Contains(tiles, t => t.X == 11 && t.Y == 5);
        Assert.DoesNotContain(tiles, t => t.X == 12 && t.Y == 5);
    }

    // Линия (PR3, правило = визуал): подсветка = клетки, которые примет
    // CastSpell, — вся дальность Range; линия режется по Length в форме
    // (превью показывает обрезанную). Раньше подсветка резала по Length,
    // а каст принимал клик дальше — расхождение.
    [Fact]
    public void SpellRangeTiles_Line_EqualsCastRule()
    {
        var w = new World(STARTER_MAP);
        var hero = ActorFactory.CreateHero("mage", 5, 5);
        hero.World = w;
        w.AddActor(hero);
        var combat = new Combat(w, new NoopUi());
        var tiles = combat.SpellRangeTiles(hero, SPELLS["flameWall"]); // length 4, range 5
        Assert.Contains(tiles, t => t.X == 9 && t.Y == 5);
        Assert.Contains(tiles, t => t.X == 10 && t.Y == 5);
        Assert.DoesNotContain(tiles, t => t.X == 11 && t.Y == 5);
        var shape = combat.ShapeTiles(hero, SPELLS["flameWall"], 10, 5);
        Assert.Equal(5, shape.Count); // Length 4 м: центры (5..9, 5)
        Assert.DoesNotContain(shape, t => t.X == 10);
    }
}

public class GameLoopTests
{
    static GameLoop NewGame()
    {
        return new GameLoop(
            new NoopUi(),
            new NoopAudio(),
            delay: _ => Task.CompletedTask,
            combatFactory: (w, ui) => new FastCombat(w, ui));
    }

    class FastCombat : Combat
    {
        public FastCombat(World w, IUi ui) : base(w, ui) { }
        public override Task Wait(int ms) => Task.CompletedTask;
    }

    // Стартовая расстановка совпадает с JS-версией: герой + 6 врагов
    [Fact]
    public void StartGame_Spawns_Hero_And_Enemies()
    {
        var game = NewGame();
        game.StartGame("mage");
        Assert.NotNull(game.World);
        Assert.Equal("mage", game.HeroClass);
        Assert.Equal(10, game.Hero.X);
        Assert.Equal(12, game.Hero.Y);
        Assert.Equal(3, game.Hero.Ap);
        var enemies = game.World.AllActors().Where(a => !a.IsPlayer).ToList();
        Assert.Equal(6, enemies.Count);
        Assert.Contains(enemies, a => a.Template == "brute");
    }

    // Полный раунд: враги ходят, поля тикают, герой получает новый тур с 3 АП
    [Fact]
    public async Task EndPlayerTurn_Runs_Round_And_Resets_Ap()
    {
        var game = NewGame();
        game.StartGame("mage");
        int heroHp0 = game.Hero.Hp;
        var enemy = game.World.AllActors().First(a => !a.IsPlayer && !a.IsAlly);
        int enemyX0 = enemy.X;

        await game.EndPlayerTurnAsync();

        Assert.False(game.RoundRunning);
        Assert.False(game.Combat.Busy);
        Assert.Equal(3, game.Hero.Ap);
        Assert.Equal(1, game.Combat.Turn);
        // Поля тикнули: события живой среды посчитаны
        Assert.NotNull(game.World.LastEnvEvents);
        // Погода сменилась и применена: раундный лог не пуст
        Assert.Contains(game.Combat.Log, l => l.Text.Contains("Дождь")
            || l.Text.Contains("Гроза") || l.Text.Contains("Жара")
            || l.Text.Contains("туман") || l.Text.Contains("Снег")
            || l.Text.Contains("Раунд") || l.Text.Contains("Мастер"));
    }

    // Клик по врагу в упор — атака, у врага падает HP
    [Fact]
    public async Task HandleClick_Attacks_Enemy_In_Reach()
    {
        var game = NewGame();
        game.StartGame("warrior");
        var enemy = game.World.AllActors().First(a => !a.IsPlayer && !a.IsAlly);
        // Ставим врага рядом с героем (без RemoveActor — он помечает IsDead)
        enemy.X = game.Hero.X;
        enemy.Y = game.Hero.Y + 1;
        int hp0 = enemy.Hp;
        game.Hero.Facing = game.Hero.FacingTo(enemy.X, enemy.Y);
        game.HandleClick(enemy.X, enemy.Y);
        Assert.True(enemy.Hp < hp0, "клик по врагу в упор должен бить");
        Assert.Equal(2, game.Hero.Ap);
    }

    // Отдых восстанавливает ману и тратит 1 АП
    [Fact]
    public void Rest_Restores_Mp_And_Spends_Ap()
    {
        var game = NewGame();
        game.StartGame("mage");
        game.Hero.Mp = 0;
        game.Hero.Hp = game.Hero.MaxHp / 2;
        game.Rest();
        Assert.Equal(game.Hero.MaxMp, game.Hero.Mp);
        Assert.True(game.Hero.Hp > game.Hero.MaxHp / 2);
        Assert.Equal(2, game.Hero.Ap);
    }

    // Зелье тратится из инвентаря
    [Fact]
    public void UsePotion_Consumes_Item()
    {
        var game = NewGame();
        game.StartGame("warrior");
        int potions0 = game.Hero.Items.TryGetValue("potion", out var p) ? p : 0;
        int hp0 = game.Hero.Hp;
        game.Hero.Hp = game.Hero.MaxHp / 3;
        game.UsePotion();
        game.Hero.Items.TryGetValue("potion", out var potions1);
        Assert.Equal(potions0 - 1, potions1);
        Assert.True(game.Hero.Hp > game.Hero.MaxHp / 3);
    }

    // Победа: когда враги кончились, раунд завершается исходом victory
    [Fact]
    public async Task Round_Ends_With_Victory_When_Enemies_Dead()
    {
        var game = NewGame();
        string outcome = null;
        game.OutcomeReached += o => outcome = o;
        game.StartGame("mage");
        foreach (var e in game.World.AllActors().Where(a => !a.IsPlayer && !a.IsAlly).ToList())
        {
            game.World.RemoveActor(e);
        }
        await game.EndPlayerTurnAsync();
        Assert.True(game.Combat.Over);
        Assert.Equal("victory", game.Outcome);
        Assert.Equal("victory", outcome);
    }

    // Смерть героя — поражение
    [Fact]
    public async Task Hero_Death_Ends_With_Defeat()
    {
        var game = NewGame();
        string outcome = null;
        game.OutcomeReached += o => outcome = o;
        game.StartGame("mage");
        game.Hero.TakeDamage(9999, new DamageMeta { El = "physical", Source = "test" });
        game.Combat.ResolveDeaths(null);
        await game.EndPlayerTurnAsync();
        Assert.Equal("defeat", game.Outcome);
        Assert.Equal("defeat", outcome);
    }

    // Ragdoll-пайлоад ставится при слэме и сериализуется для моста
    [Fact]
    public void Slam_Sets_Ragdoll_Payload()
    {
        var w = new World(STARTER_MAP);
        var combat = new Combat(w, new NoopUi());
        var hero = ActorFactory.CreateHero("warrior", 10, 12);
        hero.World = w;
        w.AddActor(hero);
        var victim = ActorFactory.CreateCreature("goblin", 3, 2);
        victim.World = w;
        w.AddActor(victim);
        // Герой вплотную к гоблину, за гоблином — ящик (x=4): толчок в упор
        // упирается в хрупкое препятствие, остаток импульса даёт слэм.
        hero.X = 2;
        hero.Y = 2;
        combat.CastSpell(hero, SPELLS["telekinesis"], 3, 2);
        var payload = victim.Anim.GetValueOrDefault("ragdoll") as RagdollPayload;
        Assert.NotNull(payload);
        Assert.True(payload.Remaining >= 1);
        // Направление толчка: на восток (KbResult берёт Math.Sign(dx) при
        // нулевом смещении — жертва даже не сдвинулась с места).
        Assert.Equal(1, payload.DirX);
        Assert.Equal(0, payload.DirY);
    }

    // Регрессия: CastEffect бросает (телекинез без стихии → ElementColor(null)
    // в веб-мосте). Раньше исключение вылетало после толчка, до SpendAp и
    // SyncUi: картинка молчала до следующего клика, объект телепортировался,
    // счётчик действий замирал, ход оставался заперт (Busy).
    [Fact]
    public void Telekinesis_Throwing_CastEffect_Does_Not_Lock_Turn()
    {
        var ui = new NoopUi { ThrowOnCastEffect = true };
        var game = new GameLoop(ui, new NoopAudio(), _ => Task.CompletedTask);
        game.StartGame("warrior");
        var foe = ActorFactory.CreateCreature("goblin", 12, 12);
        foe.World = game.World;
        game.World.AddActor(foe);
        game.Hero.Mp = game.Hero.MaxMp;

        game.ToggleSpell("telekinesis");
        int paints = ui.RefreshCount;
        int ap = game.Hero.Ap;
        game.HandleClick(12, 12);

        Assert.Equal(14, foe.X);
        Assert.Equal(12, foe.Y);
        Assert.Equal(ap - 1, game.Hero.Ap);
        Assert.False(game.Combat.Busy);
        Assert.Null(game.Combat.SelectedSpell);
        Assert.True(game.CanPlayerAct);
        Assert.True(ui.RefreshCount > paints);

        int x = game.Hero.X;
        game.HandleClick(x - 1, game.Hero.Y);
        Assert.Equal(x - 1, game.Hero.X);
        Assert.Equal(ap - 2, game.Hero.Ap);
        Assert.False(game.Combat.Busy);
        Assert.True(game.CanPlayerAct);
    }

    [Fact]
    public void Telekinesis_Crate_Throwing_CastEffect_Does_Not_Lock_Turn()
    {
        var ui = new NoopUi { ThrowOnCastEffect = true };
        var w = new World(STARTER_MAP);
        var combat = new Combat(w, ui);
        var hero = ActorFactory.CreateHero("warrior", 6, 1);
        hero.Ap = 3;
        hero.Mp = hero.MaxMp;
        hero.World = w;
        w.AddActor(hero);
        var proto = w.Get(3, 2);
        var cell = w.Get(8, 1);
        cell.Id = proto.Id;
        cell.Tile = proto.Tile;
        cell.Hp = proto.Hp;

        combat.SelectSpell("telekinesis");
        int paints = ui.RefreshCount;
        combat.HandleClick(8, 1);

        // Полная отвязка: старт освобождён В МОМЕНТ каста («проп в воздухе»),
        // клетку цели создаёт осадка; команда пуша — ядровой канал propCmds.
        Assert.NotEqual(proto.Id, w.Get(8, 1).Id);
        Assert.NotEqual(proto.Id, w.Get(10, 1).Id);
        var cmds = w.DrainPropCommands();
        Assert.Single(cmds);
        Assert.Equal(10.0, cmds[0].Fx); // клетка (10,1), конвенция JS: центр клетки = целое поле
        Assert.Equal(2, hero.Ap);
        Assert.False(combat.Busy);
        Assert.Null(combat.SelectedSpell);
        Assert.True(ui.RefreshCount > paints);

        combat.HandleClick(5, 1);
        Assert.Equal(5, hero.X);
        Assert.Equal(1, hero.Ap);
        Assert.False(combat.Busy);
    }
}
