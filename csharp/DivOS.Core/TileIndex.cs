// ============================================================
// DivOS — обратный индекс тайлов: id→ключ. Строится один раз из
// Config.TILES, чтобы карта, редактор и тесты не делали O(n)
// обход словаря на каждую клетку. World.FindTileKeyById остаётся
// портом js/world.js; здесь — публичный быстрый доступ для внешнего кода.
// ============================================================
using System.Collections.Generic;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public static class TileIndex
{
    public static readonly IReadOnlyDictionary<int, string> ById = BuildById();

    static Dictionary<int, string> BuildById()
    {
        var d = new Dictionary<int, string>();
        foreach (var kv in TILES) d[kv.Value.Id] = kv.Key;
        return d;
    }

    public static string KeyFor(int id) => ById.TryGetValue(id, out var k) ? k : null;
}
}
