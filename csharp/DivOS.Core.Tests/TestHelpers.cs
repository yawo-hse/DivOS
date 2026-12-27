// =============================================================
// Общие хелперы тестов DivOS.Core.Tests: быстрый бой (без задержек),
// фабрика игрового цикла, типовые поля 14×14 и записывающие UI-заглушки.
// =============================================================
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using DivOS.Core;

namespace DivOS.Core.Tests;

/// <summary>Combat без реальных задержек Wait (ИИ-ходы в тестах мгновенные).</summary>
public class FastCombat : Combat
{
    public FastCombat(World w, IUi ui) : base(w, ui) { }
    public override Task Wait(int ms) => Task.CompletedTask;
}

/// <summary>Записывает тосты (Toast).</summary>
public class ToastRecordingUi : NoopUi
{
    public List<string> Toasts { get; } = new();
    public override void Toast(string msg) { Toasts.Add(msg); }
}

/// <summary>Записывает всплывающий урон (FloatDamage / FloatDamageAt).</summary>
public class FloatRecordingUi : NoopUi
{
    public List<(int X, int Y, string Text, string El)> Floats { get; } = new();
    public override void FloatDamage(Actor actor, int dmg, string el)
    {
        if (actor != null) Floats.Add((actor.X, actor.Y, dmg.ToString(), el ?? "physical"));
    }
    public override void FloatDamageAt(int x, int y, int dmg, string el)
        => Floats.Add((x, y, dmg.ToString(), el ?? "physical"));
}

/// <summary>Записывает касты (CastEffect).</summary>
public class CastRecordingUi : ToastRecordingUi
{
    public List<(int X, int Y, string Spell)> Casts { get; } = new();
    public override void CastEffect(Actor actor, Spell spell, int tx, int ty, List<Cell> tiles)
        => Casts.Add((tx, ty, spell.Id));
}

/// <summary>Фабрики GameLoop и карт для тестов.</summary>
public static class TestGame
{
    public static GameLoop NewGame()
    {
        return new GameLoop(
            new NoopUi(),
            new NoopAudio(),
            delay: _ => Task.CompletedTask,
            combatFactory: (w, ui) => new FastCombat(w, ui));
    }

    /// <summary>GameLoop с пользовательским UI (без задержек, реальный Combat).</summary>
    public static GameLoop WithUi(IUi ui, bool fastCombat = false)
    {
        return fastCombat
            ? new GameLoop(ui, new NoopAudio(), delay: _ => Task.CompletedTask, combatFactory: (w, u) => new FastCombat(w, u))
            : new GameLoop(ui, new NoopAudio(), delay: _ => Task.CompletedTask);
    }

    /// <summary>Открытое поле 14×14 (рамка — стены).</summary>
    public static string[] Open14()
    {
        var rows = new List<string> { "11111111111111" };
        for (int y = 1; y < 13; y++) rows.Add("1............1");
        rows.Add("11111111111111");
        return rows.ToArray();
    }

    /// <summary>Поле 14×14 со стенами (6,5), (7,5), (9,9).</summary>
    public static string[] Wall14()
    {
        var rows = Open14().Select(r => r.ToCharArray()).ToArray();
        rows[5][6] = '1'; rows[5][7] = '1'; rows[9][9] = '1';
        return rows.Select(r => new string(r)).ToArray();
    }

    /// <summary>Поле 14×14 с ящиком в заданной клетке.</summary>
    public static string[] Crate14(int cx, int cy)
    {
        var rows = Open14().Select(r => r.ToCharArray()).ToArray();
        rows[cy][cx] = 'c';
        return rows.Select(r => new string(r)).ToArray();
    }

    /// <summary>Поле 20×14 без препятствий (рамка — стены); walls — доп. стены.</summary>
    public static string[] Open20(params (int X, int Y)[] walls)
    {
        var rows = new List<char[]> { new string('1', 20).ToCharArray() };
        for (int y = 1; y < 13; y++) rows.Add(("1" + new string('.', 18) + "1").ToCharArray());
        rows.Add(new string('1', 20).ToCharArray());
        foreach (var (x, y) in walls) rows[y][x] = '1';
        return rows.Select(r => new string(r)).ToArray();
    }

    /// <summary>Поле 20×14 с произвольными тайлами (props) внутри.</summary>
    public static string[] Open20Props(params (int X, int Y, char Tile)[] props)
    {
        var rows = new List<char[]> { new string('1', 20).ToCharArray() };
        for (int y = 1; y < 13; y++) rows.Add(("1" + new string('.', 18) + "1").ToCharArray());
        rows.Add(new string('1', 20).ToCharArray());
        foreach (var (x, y, tile) in props) rows[y][x] = tile;
        return rows.Select(r => new string(r)).ToArray();
    }
}
