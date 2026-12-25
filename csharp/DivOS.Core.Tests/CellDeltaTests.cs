// =============================================================
// Delta cells (план «большие карты», шаг 2): снимок шлёт только клетки,
// изменившиеся с прошлого пуша этого UiInterop. Полный массив — первый пуш,
// новый World (старт/рестарт уровня), смена размера, RequestFullCells
// (клиент потерял синхронизацию: ошибка применения, неполная тень).
// Обнаружение — сравнение с последним ОТПРАВЛЕННЫМ значением клетки в
// интеропе (а не грязные флаги по местам мутаций в ядре): ни одна точка
// записи (поля, урон, разрушение, разрез, пропы, откат) не может быть
// «забыта» — откат GodRewind возвращает клетки, и они уезжают как изменения.
// =============================================================
using System.Text.Json;
using DivOS.Core;
using DivOS.Web;
using Xunit;

namespace DivOS.Core.Tests;

public class CellDeltaTests
{
    static readonly JsonSerializerOptions Js = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    static GameLoop Game()
    {
        var g = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask);
        g.StartGame("warrior", new GameOptions());
        return g;
    }

    /// <summary>Клиент: держит клетки по (x,y), полный пуш — замена, дельта — слияние.</summary>
    sealed class Client
    {
        public readonly Dictionary<(int, int), string> Cells = new();
        public void Apply(GameStateDto s)
        {
            if (s.CellsFull) Cells.Clear();
            foreach (var c in s.Cells) Cells[(c.X, c.Y)] = JsonSerializer.Serialize(c, Js);
        }
    }

    static Dictionary<(int, int), string> Fresh(GameLoop g)
    {
        var s = new UiInterop(new NoopJsObject(), () => g).BuildState(g);
        Assert.True(s.CellsFull);
        return s.Cells.ToDictionary(c => (c.X, c.Y), c => JsonSerializer.Serialize(c, Js));
    }

    [Fact]
    public void FirstPush_Full_Then_Empty_When_Unchanged()
    {
        var g = Game();
        var ui = new UiInterop(new NoopJsObject(), () => g);
        var s1 = ui.BuildState(g);
        Assert.True(s1.CellsFull);
        Assert.Equal(g.World.W * g.World.H, s1.Cells.Count);
        for (int i = 0; i < 10; i++)
        {
            var s = ui.BuildState(g);
            Assert.False(s.CellsFull);
            Assert.Empty(s.Cells);
        }
    }

    [Fact]
    public void Changed_Cells_Only_With_Current_Values()
    {
        var g = Game();
        var ui = new UiInterop(new NoopJsObject(), () => g);
        ui.BuildState(g);
        var w = g.World;
        w.SetField(w.Get(5, 5), new Field { El = "fire", Turns = 3, Power = 1 });
        w.Get(6, 5).Hp -= 1;
        w.Get(7, 5).ElevM = 0.3;
        var s = ui.BuildState(g);
        Assert.False(s.CellsFull);
        Assert.Equal(new[] { (5, 5), (6, 5), (7, 5) }, s.Cells.Select(c => (c.X, c.Y)).OrderBy(p => p).ToArray());
        var c55 = s.Cells.Single(c => c.X == 5);
        Assert.Equal("fire", c55.Field!.El);
        Assert.Equal(3, c55.Field.Turns);
        Assert.Equal(w.Get(6, 5).Hp, s.Cells.Single(c => c.X == 6).Hp);
        Assert.Equal(0.3, s.Cells.Single(c => c.X == 7).ElevM);
        // Изменение ВНУТРИ объекта поля (тик длительности) — тоже дельта.
        w.Get(5, 5).Field.Turns = 2;
        var s2 = ui.BuildState(g);
        Assert.Equal(2, s2.Cells.Single().Field!.Turns);
        // Снятие поля — клетка уезжает с Field = null.
        w.SetField(w.Get(5, 5), null);
        Assert.Null(ui.BuildState(g).Cells.Single().Field);
    }

    [Fact]
    public void NewWorld_And_RequestFull_Send_Full()
    {
        var g = Game();
        var ui = new UiInterop(new NoopJsObject(), () => g);
        ui.BuildState(g);
        Assert.False(ui.BuildState(g).CellsFull);
        ui.RequestFullCells();
        var f = ui.BuildState(g);
        Assert.True(f.CellsFull);
        Assert.Equal(g.World.W * g.World.H, f.Cells.Count);
        Assert.False(ui.BuildState(g).CellsFull);
        // Новый уровень того же размера (новый World) — полный пуш.
        g.StartGame("warrior", new GameOptions());
        Assert.True(ui.BuildState(g).CellsFull);
        // Другой размер (карта редактора).
        g.StartGameCustom(new EditorMap(12, 9), "warrior", new GameOptions());
        var big = ui.BuildState(g);
        Assert.True(big.CellsFull);
        Assert.Equal(12 * 9, big.Cells.Count);
    }

    [Fact]
    public void Client_Merge_Equals_Fresh_Full_Snapshot()
    {
        var g = Game();
        var ui = new UiInterop(new NoopJsObject(), () => g);
        var client = new Client();
        client.Apply(ui.BuildState(g));
        var w = g.World;
        var rnd = new Random(7);
        string[] els = { "fire", "water", "oil", "poison", "ice" };
        for (int step = 0; step < 40; step++)
        {
            int x = 1 + rnd.Next(w.W - 2), y = 1 + rnd.Next(w.H - 2);
            var cell = w.Get(x, y);
            switch (rnd.Next(5))
            {
                case 0: w.SetField(cell, new Field { El = els[rnd.Next(els.Length)], Turns = 1 + rnd.Next(4), Power = 1 }); break;
                case 1: w.SetField(cell, null); break;
                case 2: cell.Hp = Math.Max(0, cell.Hp - 1); break;
                case 3: w.PropagateFields(); break;
                case 4: cell.Cut = !cell.Cut; break;
            }
            if (rnd.Next(3) == 0) client.Apply(ui.BuildState(g)); // пуши не на каждый шаг
        }
        client.Apply(ui.BuildState(g));
        var fresh = Fresh(g);
        Assert.Equal(fresh.Count, client.Cells.Count);
        foreach (var kv in fresh) Assert.True(client.Cells[kv.Key] == kv.Value, $"клетка {kv.Key}: {client.Cells[kv.Key]} ≠ {kv.Value}");
    }

    [Fact]
    public void Rewind_Restored_Cells_Ride_As_Delta()
    {
        var g = Game();
        var ui = new UiInterop(new NoopJsObject(), () => g);
        var client = new Client();
        client.Apply(ui.BuildState(g));
        g.CaptureSnapshot();
        g.World.SetField(g.World.Get(4, 4), new Field { El = "oil", Turns = 5, Power = 1 });
        client.Apply(ui.BuildState(g));
        g.GodRewind(1);
        client.Apply(ui.BuildState(g));
        var fresh = Fresh(g);
        foreach (var kv in fresh) Assert.True(client.Cells[kv.Key] == kv.Value, $"после отката {kv.Key}");
    }

    [Fact]
    public void Large_Map_Steady_State_Payload_Is_Zero()
    {
        var g = ScaleBaselineTests.Synthetic(48, 32, wall: true, enemies: 10);
        var ui = new UiInterop(new NoopJsObject(), () => g);
        Assert.Equal(48 * 32, ui.BuildState(g).Cells.Count);
        for (int i = 0; i < 10; i++) Assert.Empty(ui.BuildState(g).Cells);
    }

    [Fact]
    public void Dto_Serializes_CellsFull()
    {
        var json = JsonSerializer.Serialize(new GameStateDto { CellsFull = true }, Js);
        Assert.Contains("\"cellsFull\":true", json, StringComparison.Ordinal);
    }
}
