using System.Reflection;
using System.Runtime.InteropServices;
using DivOS.Core;
using static DivOS.Core.Config;

namespace DivOS.Web;

public sealed class GridCell
{
    public string Mark { get; init; } = "";
    public string Title { get; init; } = "";
    public string Background { get; init; } = "#5d6b47";
}

/// <summary>
/// Снимок стартовой карты через публичный API ядра.
/// DM.CallLLM и DM.Ping не вызываются: сетевой мастер в ядре — заглушка.
/// </summary>
public sealed class CoreSnapshot
{
    public string WebVersion { get; init; } = "";
    public string CoreVersion { get; init; } = "";
    public string Runtime { get; init; } = "";
    public string MapLine { get; init; } = "";
    public string WeatherLine { get; init; } = "";
    public string HeroLine { get; init; } = "";
    public string EnemyLine { get; init; } = "";
    public string ProofLine { get; init; } = "";
    public bool ProofOk { get; init; }
    public IReadOnlyList<string> Log { get; init; } = Array.Empty<string>();
    public IReadOnlyList<IReadOnlyList<GridCell>> Rows { get; init; } = Array.Empty<IReadOnlyList<GridCell>>();

    public static CoreSnapshot Capture()
    {
        var world = new World(STARTER_MAP);
        var hero = ActorFactory.CreateHero("mage", 10, 12);
        hero.Ap = 3;
        hero.World = world;
        world.AddActor(hero);

        var goblin = ActorFactory.CreateCreature("goblin", 5, 5);
        goblin.World = world;
        world.AddActor(goblin);

        var combat = new Combat(world, new NoopUi());
        var oil = world.Get(10, 11) ?? throw new InvalidOperationException("На стартовой карте нет клетки (10, 11).");
        world.SetField(oil, Physics.MakeField("oil", 3, 1));
        hero.Mp = hero.MaxMp;
        combat.CastSpell(hero, SPELLS["fireball"], 10, 11);

        var log = combat.Log.Select(entry => entry.Text).ToList();
        bool proof = log.Exists(text => text.Contains("Взрыв", StringComparison.Ordinal));
        string weather = WEATHER.GetValueOrDefault(world.Weather)?.Name ?? world.Weather;
        string wind = world.Wind != null ? $"{world.Wind.Name} {world.Wind.Arrow}" : "—";
        var spellNames = (hero.Spells ?? new List<string>())
            .Select(id => SPELLS.TryGetValue(id, out var spell) ? spell.Name : id);

        return new CoreSnapshot
        {
            WebVersion = Informational(typeof(CoreSnapshot).Assembly),
            CoreVersion = typeof(World).Assembly.GetName().Version?.ToString() ?? "—",
            Runtime = $"{RuntimeInformation.FrameworkDescription}; {RuntimeInformation.OSDescription}; браузер={OperatingSystem.IsBrowser()}",
            MapLine = $"{world.W}×{world.H}, актёров {world.AllActors().Count}",
            WeatherLine = $"{weather}, ветер {wind}",
            HeroLine = $"{hero.Name} · HP {hero.Hp}/{hero.MaxHp} · MP {hero.Mp}/{hero.MaxMp} · AP {hero.Ap} · ({hero.X},{hero.Y}) · {string.Join(", ", spellNames)}",
            EnemyLine = $"{goblin.Name} · HP {goblin.Hp}/{goblin.MaxHp} · ({goblin.X},{goblin.Y})",
            ProofLine = proof
                ? "Огненный шар по нефти вызвал комбинацию «Взрыв»."
                : "Комбинация «Взрыв» не найдена в журнале боя.",
            ProofOk = proof,
            Log = log,
            Rows = BuildRows(world),
        };
    }

    static string Informational(Assembly assembly)
    {
        var info = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        if (!string.IsNullOrWhiteSpace(info)) return info;
        return assembly.GetName().Version?.ToString() ?? "—";
    }

    static List<List<GridCell>> BuildRows(World world)
    {
        var rows = new List<List<GridCell>>(world.H);
        for (int y = 0; y < world.H; y++)
        {
            var row = new List<GridCell>(world.W);
            for (int x = 0; x < world.W; x++)
            {
                var cell = world.Get(x, y);
                var actor = world.ActorAt(x, y);
                string tileName = cell?.Tile?.Name ?? "пусто";
                // Набор полей: фон — первое поле, подпись перечисляет все.
                string? fieldId = cell?.Field?.El;
                string? fieldName = fieldId == null
                    ? null
                    : ELEMENTS.GetValueOrDefault(fieldId)?.Name ?? fieldId;
                string mark = actor != null ? ActorMark(actor) : TileMark(tileName);
                string background = fieldId != null
                    ? ELEMENTS.GetValueOrDefault(fieldId)?.Color ?? cell?.Tile?.Color ?? "#5d6b47"
                    : cell?.Tile?.Color ?? "#5d6b47";
                string title = $"{x},{y} · {tileName}";
                if (cell?.Fields != null)
                {
                    var names = cell.Fields.Select(f => ELEMENTS.GetValueOrDefault(f.El)?.Name ?? f.El).ToList();
                    title += $" · поля: {string.Join(", ", names)}";
                }
                else if (fieldName != null) title += $" · поле {fieldName}";
                if (actor != null) title += $" · {actor.Name}";
                row.Add(new GridCell { Mark = mark, Title = title, Background = background });
            }
            rows.Add(row);
        }
        return rows;
    }

    static string ActorMark(Actor actor)
    {
        if (actor.IsPlayer) return "@";
        if (string.IsNullOrEmpty(actor.Name)) return "?";
        return actor.Name[..1];
    }

    static string TileMark(string name) => name switch
    {
        "Камень" => "#",
        "Земля" => "·",
        "Вода" => "~",
        "Нефть" => "o",
        "Ящик" => "c",
        "Бочка" => "b",
        "Куст" => "*",
        "Лед" => "i",
        "Мост" => "=",
        "Кристалл" => "^",
        _ => "?",
    };
}
