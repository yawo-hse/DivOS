// =============================================================
// Фаза B «Единый рантайм-источник» (docs/entity-cards.md, PR-A):
// golden-фикстура — ЕДИНСТВЕННЫЙ артефакт связи C#↔JS. C#-тест сериализует
// MetaDto и сверяет с test/fixtures/golden-meta.json; JS parity-тест
// (test/meta_parity.test.mjs) сверяет ту же фикстуру с js/config.js.
// Дрейф с любой стороны краснеет независимо.
//
// Второй тест — принудительная классификация: каждое публичное поле
// карточки ядра обязано быть в белом списке MetaBuilder (поедет в JS)
// или в denylist (останется в ядре, с комментарием). Новое поле без
// классификации = красный CI, а не тишина.
// =============================================================
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using DivOS.Core;
using DivOS.Web;
using Xunit;

namespace DivOS.Core.Tests;

public class MetaGoldenTests
{
    static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null && !File.Exists(Path.Combine(dir.FullName, "js", "config.js"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException($"Корень репо не найден от {AppContext.BaseDirectory}");
    }

    static string Serialize(MetaDto meta) =>
        JsonSerializer.Serialize(meta, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, WriteIndented = true });

    /// <summary>Депth-дифф двух JSON: список путей расхождений (числа — с
    /// допуском 1e-9; null ≡ отсутствует). Пути помещаются в аннотации CI.</summary>
    static List<string> Diff(JsonElement a, JsonElement b, string path)
    {
        var outp = new List<string>();
        if (a.ValueKind == JsonValueKind.Null || b.ValueKind == JsonValueKind.Null)
        {
            bool aNull = a.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined;
            bool bNull = b.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined;
            if (!aNull || !bNull) outp.Add($"{path}: {a.ValueKind} ≠ {b.ValueKind}");
            return outp;
        }
        if (a.ValueKind == JsonValueKind.Object && b.ValueKind == JsonValueKind.Object)
        {
            var ak = a.EnumerateObject().Select(p => p.Name).ToHashSet();
            var bk = b.EnumerateObject().Select(p => p.Name).ToHashSet();
            foreach (var k in ak.Except(bk)) outp.Add($"{path}.{k}: только в фикстуре");
            foreach (var k in bk.Except(ak)) outp.Add($"{path}.{k}: только в мете ядра");
            foreach (var k in ak.Intersect(bk))
            {
                var pa = a.EnumerateObject().First(p => p.Name == k);
                var pb = b.EnumerateObject().First(p => p.Name == k);
                outp.AddRange(Diff(pa.Value, pb.Value, $"{path}.{k}"));
            }
            return outp;
        }
        if (a.ValueKind == JsonValueKind.Number && b.ValueKind == JsonValueKind.Number)
        {
            if (Math.Abs(a.GetDouble() - b.GetDouble()) > 1e-9) outp.Add($"{path}: {a.GetRawText()} ≠ {b.GetRawText()}");
            return outp;
        }
        if (!JsonSerializer.Serialize(a).Equals(JsonSerializer.Serialize(b), StringComparison.Ordinal))
            outp.Add($"{path}: {a.GetRawText()} ≠ {b.GetRawText()}");
        return outp;
    }

    [Fact]
    public void Golden_Fixture_Matches_Core_Meta()
    {
        var actual = Serialize(MetaBuilder.Build("warrior"));
        var path = Path.Combine(RepoRoot(), "test", "fixtures", "golden-meta.json");
        Assert.True(File.Exists(path),
            $"Нет фикстуры {path} — она единственный артефакт связи C#↔JS; закоммить JSON меты ядра.");
        var expected = File.ReadAllText(path);
        var diffs = Diff(JsonDocument.Parse(expected).RootElement, JsonDocument.Parse(actual).RootElement, "$");
        Assert.True(diffs.Count == 0,
            "golden-meta.json ≠ мета ядра. Обнови фикстуру ОСОЗНАННО (это контракт JS-стороны). Различия:\n" +
            string.Join("\n", diffs.Take(20)) + (diffs.Count > 20 ? $"\n… всего {diffs.Count}" : ""));
    }

    [Fact]
    public void Every_Core_Field_Is_Classified()
    {
        AssertClassified(typeof(TileDef), MetaBuilder.TileFields, MetaBuilder.TileDeny);
        AssertClassified(typeof(PropBodyCard), MetaBuilder.TileBodyFields, MetaBuilder.TileBodyDeny);
        AssertClassified(typeof(Spell), MetaBuilder.SpellFields, MetaBuilder.SpellDeny);
        AssertClassified(typeof(Element), MetaBuilder.ElementFields, MetaBuilder.ElementDeny);
        AssertClassified(typeof(Combo), MetaBuilder.ComboFields, MetaBuilder.ComboDeny);
        AssertClassified(typeof(ComboDmg), MetaBuilder.ComboDmgFields, MetaBuilder.ComboDeny);
        AssertClassified(typeof(StatusDef), MetaBuilder.StatusFields, MetaBuilder.StatusDeny);
        // Имена в белых списках обязаны существовать и на DTO (Copy и так
        // бросает, но здесь — быстрее и понятнее).
        AssertDtoHasProps(typeof(TileMetaDto), MetaBuilder.TileFields);
        AssertDtoHasProps(typeof(PropBodyDto), MetaBuilder.TileBodyFields);
        AssertDtoHasProps(typeof(SpellDto), MetaBuilder.SpellFields);
        AssertDtoHasProps(typeof(ElementDto), MetaBuilder.ElementFields);
        AssertDtoHasProps(typeof(ComboDto), MetaBuilder.ComboFields);
        AssertDtoHasProps(typeof(ComboDmgDto), MetaBuilder.ComboDmgFields);
        AssertDtoHasProps(typeof(StatusDto), MetaBuilder.StatusFields);
    }

    static void AssertClassified(Type core, string[] white, string[] deny)
    {
        var known = white.Concat(deny).ToHashSet();
        var missing = core.GetFields(BindingFlags.Public | BindingFlags.Instance)
            .Where(f => !known.Contains(f.Name)).Select(f => f.Name).ToList();
        Assert.True(missing.Count == 0,
            $"{core.Name}: поля не классифицированы ({string.Join(", ", missing)}) — внеси в белый список MetaBuilder (поедут в JS) или в Deny (останутся в ядре).");
        // Имя в белом списке обязано существовать на карточке ядра.
        var coreFields = core.GetFields(BindingFlags.Public | BindingFlags.Instance).Select(f => f.Name).ToHashSet();
        var ghost = white.Where(n => !coreFields.Contains(n)).ToList();
        Assert.True(ghost.Count == 0, $"{core.Name}: белый список содержит несуществующие поля ({string.Join(", ", ghost)}).");
    }

    static void AssertDtoHasProps(Type dto, string[] names)
    {
        var props = dto.GetProperties(BindingFlags.Public | BindingFlags.Instance).Select(p => p.Name).ToHashSet();
        var missing = names.Where(n => !props.Contains(n)).ToList();
        Assert.True(missing.Count == 0, $"{dto.Name}: нет свойств {string.Join(", ", missing)} — whitelist обещает их JS.");
    }
}
