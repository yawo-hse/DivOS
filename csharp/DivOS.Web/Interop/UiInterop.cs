// =============================================================
// DivOS.Web — мост IUi → JS. Игровое состояние пушится в bridge.js,
// который рисует через существующие js/ui.js + js/view3d.js.
// Логика рендера на C# не переписывается: C# только передаёт данные.
// =============================================================

using DivOS.Core;
using Microsoft.JSInterop;
using static DivOS.Core.Config;

namespace DivOS.Web
{

public sealed class UiInterop : IUi
{
    readonly IJSObjectReference _bridge;
    readonly Func<GameLoop> _game;
    public List<object> Effects { get; } = new();

    public UiInterop(IJSObjectReference bridge, Func<GameLoop> game)
    {
        _bridge = bridge;
        _game = game;
    }

    // ---- Одноразовые события: мгновенный пуш ----

    public void Toast(string msg) => Fire("toast", msg);

    public void AddDMMessage(string text, string source) => Fire("dmMessage", text, source);

    public void SetDMStatus(string status) => Fire("dmStatus", status);

    public void FlashActor(Actor actor, string el)
    {
        if (actor == null) return;
        Fire("fx", new FxDto { Kind = "flash", ActorId = actor.Id, El = el ?? "physical", X = actor.X, Y = actor.Y });
    }

    public void FlashStatus(Actor actor, string status)
    {
        if (actor == null) return;
        Fire("fx", new FxDto { Kind = "status", ActorId = actor.Id, El = status, X = actor.X, Y = actor.Y });
    }

    public void FloatDamage(Actor actor, int dmg, string el)
    {
        if (actor == null) return;
        Fire("float", new FloatDto { X = actor.X, Y = actor.Y, Text = dmg.ToString(), El = el ?? "physical" });
    }

    public void FlashCombo(int x, int y, string color) => Fire("combo", x, y, color ?? "#fff");

    public void CastEffect(Actor actor, Spell spell, int tx, int ty, List<Cell> tiles)
    {
        if (actor == null || spell == null) return;
        string color = ElementColor(spell.Element);
        if (spell.Delivery == "projectile")
        {
            Fire("shot", new ShotDto { FromX = actor.X, FromY = actor.Y, ToX = tx, ToY = ty, Color = color });
            return;
        }
        var fx = new FxDto
        {
            Kind = spell.Shape == "line" ? "beam" : "burst",
            X = actor.X,
            Y = actor.Y,
            Tx = tx,
            Ty = ty,
            Color = color,
            Radius = spell.Shape == "zone" ? Math.Max(1, spell.Radius) : 1,
            El = spell.Element,
        };
        Fire("fx", fx);
    }

    public void OnActorDeath(Actor actor)
    {
        if (actor == null) return;
        Fire("fx", new FxDto { Kind = "death", X = actor.X, Y = actor.Y, Color = actor.Color ?? "#fff" });
    }

    // Прицеливание коалесцируется: Refresh пушит SelectedSpell + зону
    // дальности + превью формы (см. BuildState).
    public void SetTargeting(Spell spell) { }

    // Конец хода героя: Combat.AfterAction в ядре вызывает это при АП=0 —
    // возвращаем управление в Blazor-компонент, чтобы запустить раунд.
    public void EndPlayerTurn() => Fire("endPlayerTurn");

    public object View => null;

    // ---- Пакетная синхронизация: всё состояние игры ----

    public void RenderHero() { /* коалесцировано в Refresh */ }
    public void RenderSpells() { /* коалесцировано в Refresh */ }
    public void RenderLog() { /* коалесцировано в Refresh */ }
    public void HighlightMove() { /* коалесцировано в Refresh */ }

    public void Refresh()
    {
        var game = _game();
        if (game?.World == null) return;
        Fire("state", BuildState(game));
        ClearAnimImpulses(game);
    }

    // ---- Сборка снимка состояния ----

    internal GameStateDto BuildState(GameLoop game)
    {
        var world = game.World;
        var state = new GameStateDto
        {
            W = world.W,
            H = world.H,
            Turn = game.Combat.Turn,
            CanMove = game.CanPlayerAct,
            Over = game.Combat.Over,
            Outcome = game.Finished ? game.Outcome : null,
            Weather = world.Weather,
            NextWeather = world.NextWeather,
            Wind = world.Wind != null ? new[] { world.Wind.Dx, world.Wind.Dy } : new[] { 1, 0 },
            HeroClass = game.HeroClass,
            HeroId = game.Hero?.Id ?? 0,
            SelectedSpell = game.Combat.SelectedSpell,
            DmStatus = game.Dm?.Status ?? "scripted",
        };

        for (int y = 0; y < world.H; y++)
        {
            for (int x = 0; x < world.W; x++)
            {
                var cell = world.Get(x, y);
                if (cell == null) continue;
                state.Cells.Add(new CellDto
                {
                    X = cell.X,
                    Y = cell.Y,
                    Id = cell.Id,
                    Hp = cell.Hp,
                    Destroyed = cell.Destroyed,
                    Oid = cell.Oid,
                    Field = cell.Field == null ? null : new FieldDto
                    {
                        El = cell.Field.El,
                        Turns = cell.Field.Turns,
                        Power = cell.Field.Power,
                        Obscure = cell.Field.Obscure,
                        FireBoost = cell.Field.FireBoost,
                        Slow = cell.Field.Slow,
                        Dot = cell.Field.Dot,
                        Lava = cell.Field.Lava,
                    },
                });
            }
        }

        foreach (var a in world.AllActors())
        {
            state.Actors.Add(BuildActor(a));
        }

        foreach (var l in game.Combat.Log.TakeLast(40))
        {
            state.Log.Add(new LogDto { Text = l.Text, Kind = l.Kind ?? "" });
        }

        // Подсветка хода: зелёная зона шага + прыжки (порт ui.highlightMove)
        if (game.CanPlayerAct && game.Hero != null)
        {
            var seen = new HashSet<Point>();
            foreach (var p in world.Reachable(game.Hero.X, game.Hero.Y, game.Hero.MovePerAp))
            {
                if (seen.Add(p)) state.MoveTiles.Add(new TileRefDto { X = p.X, Y = p.Y });
            }
            for (int y = 0; y < world.H; y++)
            {
                for (int x = 0; x < world.W; x++)
                {
                    int d = Math.Max(Math.Abs(x - game.Hero.X), Math.Abs(y - game.Hero.Y));
                    if (d < 1 || d > World.JUMP_REACH) continue;
                    if (!world.CanEnter(x, y, "jump")) continue;
                    if (seen.Add(new Point(x, y))) state.MoveTiles.Add(new TileRefDto { X = x, Y = y });
                }
            }
        }

        // Прицеливание: зона дальности + превью формы по каждой клетке
        var spell = game.Combat.SelectedSpell != null && SPELLS.TryGetValue(game.Combat.SelectedSpell, out var s) ? s : null;
        if (spell != null && game.Hero != null)
        {
            var rangeTiles = game.Combat.SpellRangeTiles(game.Hero, spell);
            foreach (var t in rangeTiles)
            {
                state.SpellTiles.Add(new TileRefDto { X = t.X, Y = t.Y });
            }
            foreach (var t in rangeTiles)
            {
                var shape = game.Combat.ShapeTiles(game.Hero, spell, t.X, t.Y)
                    .Where(c => c != null)
                    .Select(c => new TileRefDto { X = c.X, Y = c.Y })
                    .ToList();
                state.ShapePreview[$"{t.X},{t.Y}"] = shape;
            }
        }

        return state;
    }

    internal ActorDto BuildActor(Actor a)
    {
        var dto = new ActorDto
        {
            Id = a.Id,
            Name = a.Name,
            X = a.X,
            Y = a.Y,
            Z = a.Z,
            Facing = a.Facing,
            IsPlayer = a.IsPlayer,
            IsAlly = a.IsAlly,
            IsSummon = a.IsSummon,
            Team = a.Team,
            Template = a.Template ?? "",
            Color = a.Color,
            Hp = a.Hp,
            MaxHp = a.MaxHp,
            Mp = a.Mp,
            MaxMp = a.MaxMp,
            Level = a.Level,
            Xp = a.Xp,
            Str = a.Str,
            Dex = a.Dex,
            Int = a.Int,
            Armor = a.Armor,
            Ap = a.Ap,
            MovePerAp = a.MovePerAp,
            GodMode = a.GodMode,
            HeightM = a.HeightM ?? 1.75,
            Spells = a.Spells?.ToList() ?? new List<string>(),
            Statuses = a.Statuses?.Keys.ToList() ?? new List<string>(),
            MoveMs = a.MoveMs,
            MoveStamp = a.MoveStamp,
            Anim = new AnimDto
            {
                Act = AsDouble(a.Anim, "act"),
                Hurt = AsDouble(a.Anim, "hurt"),
                Slam = AsDouble(a.Anim, "slam"),
            },
        };
        if (a.MovePath != null && a.MovePath.Count >= 2)
        {
            foreach (var p in a.MovePath)
            {
                dto.MovePath.Add(new[] { (double)p.X, (double)p.Y, p.Z });
            }
        }
        if (a.Anim.TryGetValue("ragdoll", out var rag) && rag is RagdollPayload rp)
        {
            dto.Anim.Ragdoll = new RagdollDto
            {
                DirX = rp.DirX,
                DirY = rp.DirY,
                Remaining = rp.Remaining,
                FromX = rp.FromX,
                FromY = rp.FromY,
                ToX = rp.ToX,
                ToY = rp.ToY,
                ObstacleX = rp.ObstacleX,
                ObstacleY = rp.ObstacleY,
                Flight = rp.Flight,
            };
        }
        return dto;
    }

    static double AsDouble(Dictionary<string, object> anim, string key)
    {
        if (anim != null && anim.TryGetValue(key, out var v) && v is double d) return d;
        return 0;
    }

    // Импульсы анимации — one-shot: после пуша ядро их сбрасывает,
    // затухание происходит на JS-стороне (ui.update).
    static void ClearAnimImpulses(GameLoop game)
    {
        foreach (var a in game.World.AllActors())
        {
            a.Anim["act"] = 0.0;
            a.Anim["hurt"] = 0.0;
            a.Anim["slam"] = 0.0;
            a.Anim.Remove("ragdoll");
        }
    }

    internal static string ElementColor(string el)
    {
        // Телекинез и другие приёмы без стихии передают null.
        // Dictionary.GetValueOrDefault(null) бросает ArgumentNullException
        // уже после толчка и до SpendAp — кадр не уходит в браузер, Busy
        // остаётся true, счётчик действий замирает.
        if (string.IsNullOrEmpty(el)) return "#ffffff";
        return ELEMENTS.GetValueOrDefault(el)?.Color ?? "#ffffff";
    }

    async void Fire(string method, params object[] args)
    {
        try
        {
            await _bridge.InvokeVoidAsync(method, args);
        }
        catch (Exception ex)
        {
            // Ошибка доставки в JS не должна ронять игровой цикл, но её
            // нужно видеть в консоли при отладке моста.
            Console.Error.WriteLine($"DivOS UI bridge: {method}: {ex.Message}");
        }
    }
}
}
