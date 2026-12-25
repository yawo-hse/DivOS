// =============================================================
// PR-Measure: baseline масштаба карты ДО оптимизаций (план «большие карты»:
// delta cells → ленивый индекс занятости → куча в Дейкстре).
// Не perf-гейт: время пишется только в отчёт. Гейтятся ФАКТЫ, на которых
// стоит план:
//  • снимок: ВСЕ клетки только в первом (полном) пуше — W×H, растёт с картой;
//    установившийся пуш без изменений — 0 клеток (delta cells, CellDeltaTests);
//  • зона хода от карты НЕ зависит (узлы Дейкстры/диски/дырки окном бюджета);
//  • ActorAt: вызовов на построение зоны — сотни; с #291 — ленивый индекс
//    (occRebuilds — перестройки за построение; эпоха глобальная, параллельные
//    тесты добавляют шум — только отчёт). Время включает сверку индекса с
//    перебором (VerifyOccupancyIndex в xUnit).
// Цифры: ITestOutputHelper, строки ::notice и таблица в $GITHUB_STEP_SUMMARY
// (сводка рана CI). Снимок сериализуется как JSInterop Blazor (camelCase).
// =============================================================
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using DivOS.Core;
using DivOS.Web;
using Xunit;
using Xunit.Abstractions;

namespace DivOS.Core.Tests;

public class ScaleBaselineTests
{
    readonly ITestOutputHelper _out;
    public ScaleBaselineTests(ITestOutputHelper output) { _out = output; }

    static readonly JsonSerializerOptions Js = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    public sealed class Row
    {
        public string Name; public int W, H, Enemies;
        public int Cells, SnapBytes, CellsBytes, ZoneBytes, SteadyCells, SteadySnapBytes;
        public int Nodes, Disks, Holes; public long ActorAtCalls, Rebuilds;
        public double BuildMs, ZoneMs;
        public override string ToString() =>
            $"{Name} {W}x{H} enemies={Enemies}: cells={Cells} snap={SnapBytes}B cellsJson={CellsBytes}B steadyCells={SteadyCells} steadySnap={SteadySnapBytes}B zoneJson={ZoneBytes}B " +
            $"nodes={Nodes} disks={Disks} holes={Holes} actorAt/zone={ActorAtCalls} occRebuilds={Rebuilds} buildState≈{BuildMs:F1}ms zone≈{ZoneMs:F1}ms";
    }

    /// <summary>Синтетическая карта: рамка стен, пол, опционально стена-отрезок
    /// в бюджете героя (x = cx+2, y = cy−3..cy+3), враги сеткой вдали от героя.</summary>
    internal static GameLoop Synthetic(int w, int h, bool wall, int enemies)
    {
        var map = new EditorMap(w, h);
        int cx = w / 2, cy = h / 2;
        if (wall) for (int y = cy - 3; y <= cy + 3; y++) map.SetTile(cx + 2, y, '#');
        map.SetHeroSpawn(cx, cy);
        int placed = 0;
        for (int y = 2; y < h - 2 && placed < enemies; y += 3)
            for (int x = 2; x < w - 2 && placed < enemies; x += 3)
            {
                if (Math.Abs(x - cx) <= 6 && Math.Abs(y - cy) <= 6) continue; // вне бюджета героя
                map.AddEnemySpawn("goblin", x, y); placed++;
            }
        var game = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask);
        game.StartGameCustom(map, "warrior", new GameOptions());
        return game;
    }

    static Row Measure(string name, GameLoop game)
    {
        var world = game.World;
        var hero = game.Hero;
        var interop = new UiInterop(new NoopJsObject(), () => game);
        var first = interop.BuildState(game); // полный пуш: все клетки + сетка высот
        var sw = Stopwatch.StartNew();
        GameStateDto state = null;
        const int reps = 10;
        for (int i = 0; i < reps; i++) state = interop.BuildState(game);
        sw.Stop();
        var zoneDto = new { state.MoveZoneDisks, state.MoveZoneHoles, state.MoveZoneLandingPads, state.PlatformCells, state.MoveTiles };

        world.BumpNavVersion(); // кэш зоны пуст — честное построение
        long before = world.DiagActorAtCalls, rb = world.DiagOccupancyRebuilds;
        var zsw = Stopwatch.StartNew();
        var (hbx, hby) = hero.StandingBoard();
        var zone = world.MoveZoneMicro(hbx, hby, hero.MovePerAp, hero, withLoops: false);
        zsw.Stop();
        return new Row
        {
            Name = name, W = world.W, H = world.H,
            Enemies = world.AllActors().Count(a => a.Team == "enemy"),
            Cells = first.Cells.Count,
            SnapBytes = Encoding.UTF8.GetByteCount(JsonSerializer.Serialize(first, Js)),
            CellsBytes = Encoding.UTF8.GetByteCount(JsonSerializer.Serialize(first.Cells, Js)),
            SteadyCells = state.Cells.Count,
            SteadySnapBytes = Encoding.UTF8.GetByteCount(JsonSerializer.Serialize(state, Js)),
            ZoneBytes = Encoding.UTF8.GetByteCount(JsonSerializer.Serialize(zoneDto, Js)),
            Nodes = zone.Cost.Count, Disks = zone.PrunedDisks().Count, Holes = zone.Holes.Count,
            ActorAtCalls = world.DiagActorAtCalls - before,
            Rebuilds = world.DiagOccupancyRebuilds - rb,
            BuildMs = sw.Elapsed.TotalMilliseconds / reps, ZoneMs = zsw.Elapsed.TotalMilliseconds,
        };
    }

    void Report(IEnumerable<Row> rows)
    {
        var list = rows.ToList();
        foreach (var r in list)
        {
            _out.WriteLine(r.ToString());
            Console.WriteLine($"::notice title=DivOS scale baseline::{r}");
        }
        var summary = Environment.GetEnvironmentVariable("GITHUB_STEP_SUMMARY");
        if (string.IsNullOrEmpty(summary)) return;
        var sb = new StringBuilder();
        sb.AppendLine("### DivOS — baseline масштаба карты (ScaleBaselineTests)");
        sb.AppendLine("| сценарий | карта | врагов | cells (полный) | снимок полный, Б | cells, Б | cells (уст.) | снимок уст., Б | зона, Б | узлы | диски | дырки | ActorAt/зона | BuildState, мс | зона, мс |");
        sb.AppendLine("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
        foreach (var r in list)
            sb.AppendLine($"| {r.Name} | {r.W}×{r.H} | {r.Enemies} | {r.Cells} | {r.SnapBytes} | {r.CellsBytes} | {r.SteadyCells} | {r.SteadySnapBytes} | {r.ZoneBytes} | {r.Nodes} | {r.Disks} | {r.Holes} | {r.ActorAtCalls} | {r.BuildMs:F1} | {r.ZoneMs:F1} |");
        try { File.AppendAllText(summary, sb.ToString()); } catch { /* сводка — не гейт */ }
    }

    [Fact]
    public void Baseline_Snapshot_And_Zone()
    {
        var starter = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask);
        starter.StartGame("warrior", new GameOptions());
        var rows = new List<Row>
        {
            Measure("starter", starter),
            Measure("open", Synthetic(48, 32, wall: false, enemies: 0)),
            Measure("wall", Synthetic(48, 32, wall: true, enemies: 0)),
            Measure("wall+40", Synthetic(48, 32, wall: true, enemies: 40)),
        };
        Report(rows);
        string all = string.Join(" | ", rows);

        // Снимок: полный пуш — все клетки O(W×H); установившийся — 0 (delta cells).
        foreach (var r in rows) Assert.True(r.Cells == r.W * r.H, $"полный пуш: cells ≠ W×H: {all}");
        foreach (var r in rows) Assert.True(r.SteadyCells == 0, $"установившийся пуш шлёт клетки: {all}");
        Assert.True(rows[1].SteadySnapBytes < rows[1].SnapBytes / 5, $"установившийся снимок 48×32 не уменьшился: {all}");
        var open = rows[1];
        Assert.True(open.CellsBytes > rows[0].CellsBytes * 4, $"cells-JSON 48×32 растёт с картой: {all}");
        // Зона: узлы есть; стена в бюджете даёт дырки и рвёт круг.
        foreach (var r in rows) Assert.True(r.Nodes > 0, $"нет узлов зоны: {all}");
        Assert.True(rows[2].Holes > 0, $"стена в бюджете — нет дырок: {all}");
        // ActorAt: зона со стеной зовёт его многократно (линейный перебор).
        Assert.True(rows[2].ActorAtCalls > 0, $"ActorAt не вызван: {all}");
        // Враги вне бюджета не меняют геометрию зоны (только цену ActorAt).
        Assert.Equal(rows[2].Nodes, rows[3].Nodes);
        Assert.Equal(rows[2].Holes, rows[3].Holes);
    }

    [Fact]
    [Trait("Category", "Slow")]
    public void Zone_Does_Not_Grow_With_Map()
    {
        // Открытое поле, герой в центре, тот же бюджет: зона 48×32 ≡ 64×48 —
        // узлы/диски/дырки окном бюджета (план: compact poly-field не нужен).
        var a = Measure("open", Synthetic(48, 32, wall: false, enemies: 0));
        var b = Measure("open", Synthetic(64, 48, wall: false, enemies: 0));
        Report(new[] { a, b });
        Assert.Equal(a.Nodes, b.Nodes);
        Assert.Equal(a.Disks, b.Disks);
        Assert.Equal(a.Holes, b.Holes);
        // Байты зоны — те же с точностью до длины записи абсолютных координат.
        Assert.True(Math.Abs(a.ZoneBytes - b.ZoneBytes) <= a.ZoneBytes / 20 + 16, $"{a} | {b}");
        Assert.True(b.Cells == 64 * 48 && b.CellsBytes > a.CellsBytes, $"{a} | {b}");
    }
}
