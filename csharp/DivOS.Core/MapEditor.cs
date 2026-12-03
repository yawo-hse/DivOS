// =============================================================
// DivOS Core — редактор игровой карты (порт js/mapEditor.js).
// Чистая логика без UI: сетка символов тайлов (формат STARTER_MAP),
// спавны героя/врагов, валидация, сериализация (совместима с JS-версией).
// =============================================================
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace DivOS.Core
{

    public class EditorSpawn
    {
        public string Template;
        public int X;
        public int Y;

        public EditorSpawn(string template, int x, int y)
        {
            Template = template;
            X = x;
            Y = y;
        }
    }

    public class EditorMap
    {
        /// <summary>Валидные символы тайлов (как TILE_CHARS в js/mapEditor.js).</summary>
        public const string TileChars = ".#~ocb*i=^";

        /// <summary>Шаблоны врагов, доступные в редакторе (без элементалей).</summary>
        public static readonly string[] EnemyTemplates = { "goblin", "archer", "brute", "mage_foe", "slime" };

        public int W;
        public int H;
        public List<string> Rows;
        public Point? HeroSpawn;
        public List<EditorSpawn> EnemySpawns = new();

        public EditorMap(int w, int h)
        {
            W = Math.Max(1, w);
            H = Math.Max(1, h);
            Rows = new List<string>();
            for (int y = 0; y < H; y++)
            {
                var sb = new System.Text.StringBuilder();
                for (int x = 0; x < W; x++)
                    sb.Append(y == 0 || y == H - 1 || x == 0 || x == W - 1 ? '#' : '.');
                Rows.Add(sb.ToString());
            }
        }

        public bool SetTile(int x, int y, char ch)
        {
            if (x < 0 || y < 0 || x >= W || y >= H) return false;
            if (!TileChars.Contains(ch)) return false;
            var row = Rows[y].ToCharArray();
            row[x] = ch;
            Rows[y] = new string(row);
            return true;
        }

        public char GetTile(int x, int y)
        {
            if (x < 0 || y < 0 || x >= W || y >= H) return '#';
            var row = Rows[y];
            if (x >= row.Length) return '#';
            return row[x];
        }

        /// <summary>Изменяет размер: существующие тайлы сохраняются, спавны вне поля чистятся.</summary>
        public void Resize(int newW, int newH)
        {
            var rows = new List<string>();
            for (int y = 0; y < newH; y++)
            {
                var sb = new System.Text.StringBuilder();
                var oldRow = y < H ? Rows[y] : "";
                for (int x = 0; x < newW; x++)
                {
                    if (y == 0 || y == newH - 1 || x == 0 || x == newW - 1) sb.Append('#');
                    else if (x < oldRow.Length) sb.Append(oldRow[x]);
                    else sb.Append('.');
                }
                rows.Add(sb.ToString());
            }
            W = newW;
            H = newH;
            Rows = rows;
            if (HeroSpawn is { } hs)
            {
                if (hs.X <= 0 || hs.Y <= 0 || hs.X >= W - 1 || hs.Y >= H - 1) HeroSpawn = null;
            }
            EnemySpawns.RemoveAll(s => s.X <= 0 || s.Y <= 0 || s.X >= W - 1 || s.Y >= H - 1);
        }

        public bool SetHeroSpawn(int x, int y)
        {
            if (x <= 0 || y <= 0 || x >= W - 1 || y >= H - 1) return false;
            HeroSpawn = new Point(x, y);
            return true;
        }

        public bool AddEnemySpawn(string template, int x, int y)
        {
            if (!EnemyTemplates.Contains(template)) return false;
            if (x <= 0 || y <= 0 || x >= W - 1 || y >= H - 1) return false;
            EnemySpawns.Add(new EditorSpawn(template, x, y));
            return true;
        }

        public bool RemoveEnemySpawn(int index)
        {
            if (index < 0 || index >= EnemySpawns.Count) return false;
            EnemySpawns.RemoveAt(index);
            return true;
        }

        public string[] ToMapRows() => Rows.ToArray();

        /// <summary>Сериализация: формат совпадает с js/mapEditor.js (обмен картами).</summary>
        public string Serialize()
        {
            var opts = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
            return JsonSerializer.Serialize(new
            {
                w = W,
                h = H,
                rows = Rows,
                heroSpawn = HeroSpawn is { } hs ? new { x = hs.X, y = hs.Y } : null,
                enemySpawns = EnemySpawns.Select(s => new { template = s.Template, x = s.X, y = s.Y }).ToList(),
            }, opts);
        }

        public static EditorMap? Deserialize(string json)
        {
            try
            {
                var opts = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
                using var doc = JsonDocument.Parse(json);
                var root = doc.RootElement;
                int w = root.GetProperty("w").GetInt32();
                int h = root.GetProperty("h").GetInt32();
                var map = new EditorMap(w, h);
                map.Rows = root.GetProperty("rows").EnumerateArray()
                    .Select(r => r.GetString() ?? "").ToList();
                if (root.TryGetProperty("heroSpawn", out var hs) && hs.ValueKind == JsonValueKind.Object)
                    map.HeroSpawn = new Point(hs.GetProperty("x").GetInt32(), hs.GetProperty("y").GetInt32());
                if (root.TryGetProperty("enemySpawns", out var es) && es.ValueKind == JsonValueKind.Array)
                {
                    foreach (var el in es.EnumerateArray())
                        map.EnemySpawns.Add(new EditorSpawn(
                            el.GetProperty("template").GetString() ?? "goblin",
                            el.GetProperty("x").GetInt32(),
                            el.GetProperty("y").GetInt32()));
                }
                return map;
            }
            catch
            {
                return null;
            }
        }
    }

    public static class EditorMapValidator
    {
        /// <summary>
        /// Валидация перед стартом: спавны расставлены и на проходимых клетках
        /// (настоящая World.CanWalk), герой один, враги не стакаются.
        /// Возвращает список ошибок; пустой — карта валидна.
        /// </summary>
        public static List<string> Validate(EditorMap map)
        {
            var errors = new List<string>();
            if (map.HeroSpawn == null) errors.Add("Не поставлена точка героя");
            if (map.EnemySpawns.Count == 0) errors.Add("Не поставлен ни один враг");
            for (int y = 0; y < map.H; y++)
            {
                if (map.Rows[y].Length != map.W)
                    errors.Add($"Строка {y}: длина не равна ширине карты");
            }
            World world;
            try
            {
                world = new World(map.ToMapRows());
            }
            catch (Exception e)
            {
                errors.Add("Карта не собирается: " + e.Message);
                return errors;
            }
            if (map.HeroSpawn is { } hs && !world.CanWalk(hs.X, hs.Y))
                errors.Add($"Герой стоит на непроходимой клетке ({hs.X},{hs.Y})");
            var seen = new HashSet<string>();
            foreach (var s in map.EnemySpawns)
            {
                var key = $"{s.X},{s.Y}";
                if (!seen.Add(key))
                    errors.Add($"Два врага в одной клетке ({key})");
                if (map.HeroSpawn is { } h2 && s.X == h2.X && s.Y == h2.Y)
                    errors.Add($"Враг и герой в одной клетке ({key})");
                if (!world.CanWalk(s.X, s.Y))
                    errors.Add($"Враг «{s.Template}» на непроходимой клетке ({s.X},{s.Y})");
            }
            return errors;
        }
    }
}
