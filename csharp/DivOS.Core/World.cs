// ============================================================
// DivOS — мир: карта, клетки, поля, геометрия, поиск пути
// Прямой перенос js/world.js без рефакторинга (с фиксом coneTiles).
// Разрезан на partial-файлы по доменам (World.Fields/Props/Geometry/Navigation).
// ============================================================
using System;
using System.Linq;
using System.Collections.Generic;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public partial class World
{
    public int W;
    public int H;
    /// <summary>Клетки по строкам (публичный API: DM, тесты). Состав
    /// неизменен после конструктора — клетки не заменяются, мутируется только
    /// их содержимое. Get читает плотный _cells (те же объекты).</summary>
    public List<List<Cell>> Tiles = new();
    /// <summary>Плотное хранилище (план «большие карты», остаток): _cells[y*W+x]
    /// — те же объекты Cell, что в Tiles; одна индексация вместо двух списков.</summary>
    Cell[] _cells = new Cell[0];
    /// <summary>Актёры мира (ActorList: мутации двигают эпоху занятости).</summary>
    public ActorList Actors = new();
    public List<object> Effects = new();
    public WindDir Wind;
    public string Weather = "clear";
    public string NextWeather = "rain";
    public int NextPropId = 1;
    public List<EnvEvent> LastEnvEvents = new();
    // Сага «Свободный мир» ч.1: факты взрывов (одноразовые события) —
    // потребители: UiInterop (пуш в JS) → bridge → ui.effects (boom c seq)
    // → view3d (сноп обломков). Правила взрыва остаются клеточными.
    public List<ExplosionFact> Explosions = new();
    private int _explosionSeq;
    /// <summary>Устаревший Chebyshev-радиус; для зоны хода — см. JumpReach.SearchRadiusCells.</summary>
    public const int JUMP_REACH = 2;

    /// <summary>На карте есть рельеф ( ElevM > 0 ) — зоны и клики идут через PlatformZone.</summary>
    public bool HasTerrain { get; private set; }
    /// <summary>Мирный полигон: свободное исследование без раундов и лимита зоны хода.</summary>
    public bool ExplorePeaceful { get; set; }
    public const double BaseGravity = 9.82;
    /// <summary>Множитель g под ногами (1 = норма; зона «gravity» из заклинания).</summary>
    public double GravityScaleAt(double fx, double fy)
    {
        var f = Get((int)Math.Floor(fx + 1e-9), (int)Math.Floor(fy + 1e-9))?.FieldOf("gravity");
        if (f != null && f.Turns > 0 && f.GravityScale != 0) return f.GravityScale;
        return 1.0;
    }

    public World(string[] map, string[] elevRows = null)
    {
        // Размер — из карты (редактор умеет другие размеры); MAP_W/H — дефолт.
        W = (map != null && map.Length > 0 && map[0] != null && map[0].Length > 0) ? map[0].Length : MAP_W;
        H = (map != null && map.Length > 0) ? map.Length : MAP_H;
        Wind = new WindDir { Dx = WIND_DIRS[0].Dx, Dy = WIND_DIRS[0].Dy, Name = WIND_DIRS[0].Name, Arrow = WIND_DIRS[0].Arrow };
        Load(map);
        if (elevRows != null) ApplyElevation(elevRows);
    }

    /// <summary>Слой рельефа: символы '0'-'9' × 0.3 м ('.' = 0). Легаси Elevation
    /// (растекание лавы/воды) синхронизируется; на клетках с рельефом HasTerrain = true.</summary>
    void ApplyElevation(string[] elevRows)
    {
        for (int y = 0; y < H; y++)
        {
            string src = (y < elevRows.Length) ? elevRows[y] : "";
            for (int x = 0; x < W; x++)
            {
                char ch = (x < src.Length) ? src[x] : '.';
                double m = ch switch { '1' => 0.3, '2' => 0.6, '3' => 0.9, '4' => 1.2, '5' => 1.5, '6' => 1.8, '7' => 2.1, '8' => 2.4, '9' => 2.7, _ => 0 };
                if (m <= 0) continue;
                var t = Get(x, y);
                if (t == null) continue;
                t.ElevM = m;
                t.Elevation = (int)Math.Round(m / 0.3, MidpointRounding.AwayFromZero);
                HasTerrain = true;
            }
        }
    }

    public void Load(string[] rows)
    {
        for (int y = 0; y < H; y++)
        {
            var row = new List<Cell>();
            string src = (y < rows.Length) ? rows[y] : new string('1', W);
            for (int x = 0; x < W; x++)
            {
                char ch = (x < src.Length) ? src[x] : '1';
                int id = CharTile(ch);
                string tileKey = FindTileKeyById(id);
                TileDef tile = TILES.GetValueOrDefault(tileKey);
                int elevation = 0;
                if (tile?.Solid == true && tile?.Destructible != true) elevation = 2;
                else if (tile != TILES["WATER"] && tile != TILES["OIL"] && tile != TILES["ICE"] && tile != TILES["BRIDGE"])
                    elevation = (y <= 4 || x <= 2 || x >= W - 3) ? 1 : 0;
                var cell = new Cell(x, y, id, tile, tile?.Hp ?? 0, elevation);
                Props.EnsurePropId(this, cell);
                row.Add(cell);
            }
            Tiles.Add(row);
        }
        _cells = new Cell[W * H];
        for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) _cells[y * W + x] = Tiles[y][x];
    }

    private static string FindTileKeyById(int id) { foreach (var kv in TILES) if (kv.Value.Id == id) return kv.Key; return null; }

    private static int CharTile(char ch)
    {
        return ch switch { '.' or '0' => 0, '#' or '1' => 1, '~' or '2' => 2, 'o' or '3' => 3, 'c' or '4' => 4, 'b' or '5' => 5, '*' or '6' => 6, 'i' or '7' => 7, '=' or '8' => 8, '^' or '9' => 9, 'L' or 'l' => 10, 'H' or 'h' => 11, _ => 0 };
    }

    public Cell Get(int x, int y) { if (x < 0 || y < 0 || x >= W || y >= H) return null; return _cells[y * W + x]; }
    public bool IsSolid(int x, int y) { var t = Get(x, y); if (t == null || t.Destroyed) return true; return t.Tile?.Solid == true; }
    public bool CanWalk(int x, int y) { var t = Get(x, y); if (t == null || t.Destroyed) return false; return t.Tile?.Solid != true; }

  /// <summary>Поверхность для стояния/хода: пол или лазабельный объект (ящик, низкая стена).</summary>
    public bool CanStand(int x, int y, Actor self = null)
    {
        if (CanWalk(x, y)) return true;
        bool gloves = self != null && self.Items.TryGetValue("stickyGloves", out int n) && n > 0;
        return CanClimb(x, y, gloves);
    }

    public bool CanEnter(int x, int y, string mode = "walk")
    {
        if (mode == "walk") return CanWalk(x, y);
        if (mode == "jump") { if (ActorAt(x, y) != null) return false; return IsJumpLandingSurface(x, y); }
        if (mode == "climb") return CanClimb(x, y, hasStickyGloves: false);
        return false;
    }

    /// <summary>Прыжок: поверхность + враг + бюджет импульса (горизонт и ΔZ).</summary>
    public bool CanJumpTo(Actor actor, int x, int y) => JumpReach.CanJumpTo(this, actor, x, y);

    /// <summary>Поверхность для подсветки/CanEnter('jump') без контекста актёра (зона хода).</summary>
    public bool IsJumpLandingSurface(int x, int y)
    {
        var t = Get(x, y);
        if (t == null || t.Destroyed) return false;
        if (CanWalk(x, y)) return true;
        return t.Tile?.Solid == true;
    }

    public IReadOnlyList<Point> JumpTargets(Actor actor) => JumpReach.Targets(this, actor);

    // Лазание: destructible до ~1.8 м (ящики, низкие стены) — без перчаток; камень (2.8 м) — с перчатками.
    public const double CLIMB_MIN_TOP_M = 0.7;
    /// <summary>Выше — для неразрушаемых тайлов нужны липкие перчатки.</summary>
    public const double CLIMB_GLOVES_REQUIRED_TOP_M = 1.5;
    /// <summary>Destructible выше — без перчаток не лазаем (зарезерв под очень высокие объекты).</summary>
    public const double CLIMB_NO_GLOVES_MAX_TOP_M = 1.85;
    /// <summary>Потолок лазания с перчатками (паритет PlatformZone: уступ до 2.85 м).</summary>
    public const double CLIMB_GLOVES_MAX_TOP_M = 2.85;

    public bool CanClimb(int x, int y, bool hasStickyGloves = false)
    {
        var t = Get(x, y); if (t == null || t.Destroyed) return false; if (ActorAt(x, y) != null) return false;
        var tile = t.Tile; if (tile == null) return false; if (tile.Solid != true) return false;
        // Машина состояний (этап 2): культя разрезанного пропа — коленная
        // ступенька, встать можно всегда (в ходьбе, без climb-АП: домен 1.85).
        if (t.Cut) return true;

        double topM = tile.TopM != 0 ? tile.TopM : (tile.StandM ?? 0);
        if (tile.Destructible)
            return topM >= CLIMB_MIN_TOP_M && topM <= CLIMB_NO_GLOVES_MAX_TOP_M;
        if (topM > CLIMB_GLOVES_REQUIRED_TOP_M)
            return hasStickyGloves;
        return true;
    }

    public List<Point> WalkableNeighbors(int x, int y, Actor self = null)
    {
        var result = new List<Point>();
        int[][] ortho = { new[] { 1, 0 }, new[] { -1, 0 }, new[] { 0, 1 }, new[] { 0, -1 } };
        int[][] diag = { new[] { 1, 1 }, new[] { 1, -1 }, new[] { -1, 1 }, new[] { -1, -1 } };
        bool open(int nx, int ny) => CanStand(nx, ny, self) && ActorAt(nx, ny) == null;
        foreach (var d in ortho) { int nx = x + d[0], ny = y + d[1]; if (!open(nx, ny)) continue; result.Add(new Point(nx, ny)); }
        foreach (var d in diag) { int nx = x + d[0], ny = y + d[1]; if (!open(nx, ny)) continue; if (!open(x + d[0], y) || !open(x, y + d[1])) continue; result.Add(new Point(nx, ny)); }
        return result;
    }

    /// <summary>Диагностика масштаба (PR-Measure): число вызовов ActorAt/ActorsAt
    /// с создания мира — каждый вызов сейчас линейный перебор Actors. Поведение
    /// не меняет; baseline для индекса занятости (ScaleBaselineTests).</summary>
    public long DiagActorAtCalls;
    /// <summary>Диагностика: перестроек индекса занятости с создания мира.</summary>
    public long DiagOccupancyRebuilds;

    /// <summary>Первый живой актёр клетки в порядке Actors (ленивый индекс, Occupancy.cs).</summary>
    public Actor ActorAt(int x, int y)
    {
        DiagActorAtCalls++;
        Actor r;
        if (x < 0 || y < 0 || x >= W || y >= H) r = ActorAtScan(x, y); // вне карты — редкость, перебор
        else
        {
            EnsureOccupancy();
            var l = _occ[y * W + x];
            r = l != null && l.Count > 0 ? l[0] : null;
        }
        if (VerifyOccupancyIndex) VerifyOccupancy(x, y, r);
        return r;
    }

    /// <summary>Все живые актёры клетки в порядке Actors (копия списка).</summary>
    public List<Actor> ActorsAt(int x, int y)
    {
        DiagActorAtCalls++;
        List<Actor> result;
        if (x < 0 || y < 0 || x >= W || y >= H) result = ActorsAtScan(x, y);
        else
        {
            EnsureOccupancy();
            var l = _occ[y * W + x];
            result = l != null ? new List<Actor>(l) : new List<Actor>();
        }
        if (VerifyOccupancyIndex)
        {
            var s = ActorsAtScan(x, y);
            bool same = s.Count == result.Count;
            for (int i = 0; same && i < s.Count; i++) same = ReferenceEquals(s[i], result[i]);
            if (!same) OccupancyMismatch($"ActorsAt({x},{y}): индекс {result.Count}, перебор {s.Count}");
        }
        return result;
    }

    /// <summary>Эталон (прежний алгоритм): линейный перебор. Для сверки и тестов.</summary>
    public Actor ActorAtScan(int x, int y) { foreach (var a in Actors) if (!a.IsDead && a.X == x && a.Y == y) return a; return null; }
    public List<Actor> ActorsAtScan(int x, int y) { var result = new List<Actor>(); foreach (var a in Actors) if (!a.IsDead && a.X == x && a.Y == y) result.Add(a); return result; }

    /// <summary>Сверять каждый ответ индекса с перебором (xUnit включает на весь прогон).
    /// Расхождение — исключение (и счётчик: исключение могли проглотить).</summary>
    public static bool VerifyOccupancyIndex;
    static long _occMismatches;
    public static long OccupancyMismatches => System.Threading.Interlocked.Read(ref _occMismatches);

    List<Actor>[] _occ;
    readonly List<int> _occUsed = new List<int>();
    long _occEpoch = -1;
    int _occCount = -1, _occW = -1, _occH = -1;

    void EnsureOccupancy()
    {
        long ep = OccupancyEpoch.Value;
        if (_occ != null && ep == _occEpoch && Actors.Count == _occCount && _occW == W && _occH == H) return;
        if (_occ == null || _occW != W || _occH != H)
        {
            _occ = new List<Actor>[W * H];
            _occUsed.Clear();
            _occW = W; _occH = H;
        }
        else
        {
            foreach (int i in _occUsed) _occ[i].Clear();
            _occUsed.Clear();
        }
        foreach (var a in Actors)
        {
            if (a == null || a.IsDead) continue;
            int x = a.X, y = a.Y;
            if (x < 0 || y < 0 || x >= W || y >= H) continue;
            int i = y * W + x;
            var l = _occ[i];
            if (l == null) _occ[i] = l = new List<Actor>(2);
            if (l.Count == 0) _occUsed.Add(i);
            l.Add(a);
        }
        _occEpoch = ep; _occCount = Actors.Count;
        DiagOccupancyRebuilds++;
    }

    void VerifyOccupancy(int x, int y, Actor r)
    {
        var s = ActorAtScan(x, y);
        if (!ReferenceEquals(s, r)) OccupancyMismatch($"ActorAt({x},{y}): индекс {r?.Name ?? "null"}#{r?.Id}, перебор {s?.Name ?? "null"}#{s?.Id}");
    }

    static void OccupancyMismatch(string msg)
    {
        System.Threading.Interlocked.Increment(ref _occMismatches);
        throw new InvalidOperationException("Индекс занятости разошёлся с перебором: " + msg);
    }
    public List<Actor> AllActors() { var result = new List<Actor>(); foreach (var a in Actors) if (!a.IsDead) result.Add(a); return result; }

    public Actor NearestActor(int x, int y, Func<Actor, bool> filter, int maxR = 12)
    {
        Actor best = null; int bestD = maxR;
        foreach (var a in Actors) { if (a.IsDead || !filter(a)) continue; int d = Math.Abs(a.X - x) + Math.Abs(a.Y - y); if (d < bestD) { bestD = d; best = a; } }
        return best;
    }

    public Actor AddActor(Actor a) { Actors.Add(a); BumpNavVersion(); return a; }
    public void RemoveActor(Actor a) { a.IsDead = true; Actors.Remove(a); BumpNavVersion(); }

    public static double MeshTop(Cell t) { if (t == null || t.Destroyed) return Scale.FLOOR_TOP_M; var tile = t.Tile; if (tile == null) return Scale.FLOOR_TOP_M; if (t.Cut && tile.CutTopM != null) return tile.CutTopM.Value; if (tile.TopM != 0) return tile.TopM; if (tile.Solid) return Scale.STONE_TOP_M; return Scale.FLOOR_TOP_M; }
    /// <summary>Z ног на поверхности клетки. ЕДИНСТВЕННАЯ правда о высоте:
    /// совпадает с визуальной крышей объекта (PlatformSurface.SurfaceM, зеркало
    /// js platformSurfaceM) — прыжок, лазание и подсветка считают один Z,
    /// актёр не тонет и не висит над нарисованной поверхностью.</summary>
    /// <summary>Z ног на поверхности клетки: РЕЛЬЕФ (ElevM) + верх объекта
    /// (PlatformSurface, зеркало js). Единственная правда о высоте.</summary>
    public static double FootLift(Cell t)
    {
        if (t == null || t.Destroyed) return 0;
        double elev = t.ElevM;
        var tile = t.Tile;
        // Машина состояний (этап 2): культя разрезанного пропа — CutTopM карточки
        // (низкое укрытие: LOS видит поверх, встать — в лазательном домене).
        if (t.Cut && tile?.CutTopM != null) return elev + tile.CutTopM.Value;
        if (tile?.Solid == true) return elev + PlatformSurface.SurfaceM(tile);
        return elev;
    }
    public const double STONE_TOP = Scale.STONE_TOP_M;
}

}
