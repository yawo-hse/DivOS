// =============================================================
// Реестр настроек (csharp/DivOS.Core/Tuning.cs) ↔ JS-зеркало.
// golden-tuning.json — артефакт связи C#↔JS (как golden-meta.json):
// C#-тест сверяет сериализацию Tuning.All с фикстурой; JS-генератор
// tools/gen-tuning.mjs собирает из неё js/tuning.js. Дрейф краснеет.
//
// Первичная генерация фикстуры: DIVOS_WRITE_GOLDEN=1 dotnet test --filter TuningGoldenTests
// =============================================================
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class TuningGoldenTests
{
    static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null && !File.Exists(Path.Combine(dir.FullName, "js", "config.js"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException($"Корень репо не найден от {AppContext.BaseDirectory}");
    }

    static string Serialize() =>
        JsonSerializer.Serialize(Tuning.All, new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            WriteIndented = true,
        }) + "\n";

    [Fact]
    public void Registry_Is_Well_Formed()
    {
        var keys = Tuning.All.Select(p => p.Key).ToList();
        Assert.Equal(keys.Count, keys.Distinct().Count());
        foreach (var p in Tuning.All)
        {
            Assert.False(string.IsNullOrWhiteSpace(p.Key));
            Assert.Contains('.', p.Key);
            Assert.False(string.IsNullOrWhiteSpace(p.Group));
            Assert.False(string.IsNullOrWhiteSpace(p.Hint));
            Assert.True(p.Area is "visual" or "physics", $"{p.Key}: area={p.Area}");
            if (p.Type == "enum")
            {
                Assert.NotNull(p.EnumValues);
                Assert.NotEmpty(p.EnumValues!);
                Assert.Contains(p.EnumDefault!, p.EnumValues!);
                Assert.InRange(p.Default, 0, p.EnumValues!.Count - 1);
            }
            else
            {
                Assert.True(p.Min <= p.Default && p.Default <= p.Max, $"{p.Key}: default вне [min,max]");
                Assert.True(p.Step > 0, $"{p.Key}: step<=0");
            }
        }
    }

    [Fact]
    public void Golden_Fixture_Matches_Core_Tuning()
    {
        var path = Path.Combine(RepoRoot(), "test", "fixtures", "golden-tuning.json");
        var json = Serialize();
        if (Environment.GetEnvironmentVariable("DIVOS_WRITE_GOLDEN") == "1" || !File.Exists(path))
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, json);
        }
        var expected = File.ReadAllText(path).Replace("\r\n", "\n");
        Assert.Equal(expected, json);
    }
}
