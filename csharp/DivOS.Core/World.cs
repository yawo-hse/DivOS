// ============================================================
// DivOS — мир: карта, клетки, поля, геометрия, поиск пути
// Прямой перенос js/world.js без рефакторинга (с фиксом coneTiles).
// ============================================================
using System;
using System.Linq;
using System.Collections.Generic;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public class World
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

    /// <summary>Снять ВСЕ поля с клетки.</summary>
    public void ClearFields(Cell tile) { tile.Fields = null; }

    /// <summary>Поле клетки по стихии (первое совпадение) — единый вход для
    /// читателей после перехода на набор полей.</summary>
    public static Field FieldOf(Cell tile, string el) { return tile?.FieldOf(el); }

    /// <summary>Скопировать набор полей клетки (снимки/перенос пропа).</summary>
    public static List<Field> CloneFields(Cell tile)
    {
        if (tile?.Fields == null) return null;
        var list = new List<Field>(tile.Fields.Count);
        foreach (var f in tile.Fields) list.Add(f.Clone());
        return list;
    }

    /// <summary>Наложить поле: существующая стихия усиливается (срок/мощь,
    /// флаги обновляются по новому — пар = вода c Obscure), новая —
    /// ДОБАВЛЯЕТСЯ к набору (вода + гравитация живут вместе). null — очистить всё.</summary>
    public void SetField(Cell tile, Field field)
    {
        if (field == null) { tile.Fields = null; return; }
        if (tile.Fields == null) { tile.Fields = new List<Field> { field }; return; }
        var ex = tile.FieldOf(field.El);
        if (ex != null)
        {
            ex.Turns = Math.Max(ex.Turns, field.Turns);
            ex.Power += 1;
            // Флаги карточки комбо/заклинания обязательны к переносу: без
            // этого «вода→пар» усиливал воду, не становясь завесой.
            if (field.Obscure) ex.Obscure = true;
            if (field.FireBoost) ex.FireBoost = true;
            if (field.Slow) ex.Slow = true;
            if (field.Dot != null) ex.Dot = field.Dot;
            if (field.Lava) ex.Lava = true;
            if (field.Spread != 0) ex.Spread = field.Spread;
            if (field.Density > 0) ex.Density = field.Density;
            if (field.GravityScale != 0) ex.GravityScale = field.GravityScale;
            return;
        }
        tile.Fields.Add(field);
    }

    /// <summary>ЗАМЕНИТЬ поле стихии (старое гаснет): конверсии реакций —
    /// лёд→вода, вода→пар. Не найдено — добавить как новое.</summary>
    public void ReplaceField(Cell tile, string el, Field field)
    {
        if (tile.Fields == null) { tile.Fields = new List<Field> { field }; return; }
        var idx = _IndexOfEl(tile, el);
        if (idx < 0) { tile.Fields.Add(field); return; }
        tile.Fields[idx] = field;
    }

    /// <summary>Снять поле стихии (тушение огня дождём/водой, испарение яда
    /// в пламя). Нет такого — ничего.</summary>
    public void RemoveField(Cell tile, string el)
    {
        if (tile.Fields == null) return;
        var idx = _IndexOfEl(tile, el);
        if (idx >= 0) tile.Fields.RemoveAt(idx);
    }

    private static int _IndexOfEl(Cell tile, string el)
    {
        if (tile.Fields == null) return -1;
        for (int i = 0; i < tile.Fields.Count; i++) if (tile.Fields[i].El == el) return i;
        return -1;
    }

    public object PushDestructible(int x, int y, int dx, int dy, int steps = 1, bool impulse = false)
    {
        var src = Get(x, y); if (src == null || src.Tile?.Solid != true || src.Tile?.Destructible != true) return null; if (dx == 0 && dy == 0) return null;
        if (src.Cut) return null; // культя статична — не пушится (этап 2)
        // Куда бы проп уехал (БЕЗ коммита): стены/актёры/другие пропы останавливают.
        int cx = x, cy = y, moved = 0;
        for (int i = 0; i < steps; i++) { int nx = cx + dx, ny = cy + dy; if (!CanWalk(nx, ny) || ActorAt(nx, ny) != null) break; cx = nx; cy = ny; moved += 1; }
        if (moved <= 0) return null;
        int oid = src.Oid != 0 ? src.Oid : Props.EnsurePropId(this, src);
        // Полная отвязка пропов от клеток (решение юзера 2026-11-29): клетка
        // ПУСТА, пока проп летит (герой/враги могут занять старт), поза — у
        // тела физики. Клетка вернётся осадкой (RelocateSettle → якорь).
        _DetachProp(src, oid);
        // ВНИМАНИЕ, конвенции: JS-сцена рисует центр клетки x в поле x (целое),
        // тайл x = [x−½, x+½) (единая сетка, CellOfBoard). Команда пуша — в КОНВЕНЦИИ JS:
        // fx = cx (целое), иначе тело садится на границу клеток и осадка
        // округляет в СОСЕДНЮЮ клетку (систематический +полклетки сдвиг).
        PropCommands.Add(new PropCommand { Kind = "push", Oid = oid, Fx = cx, Fy = cy, Impulse = impulse });
        return new { from = new Point(x, y), to = new Point(cx, cy), steps = moved, oid };
    }

    // ---- Позы живых пропов (этап A «ходьба по пропам без клеток») ----
    // JS-физика — истина позы: осевшие пропы периодически присылают снимок
    // (SetPropPoses), ядро считает непрерывные крыши (PropRoofAt/PropRoofZ):
    // клик/шаг/прыжок на ЛЮБУЮ точку крыши ящика стоят честного Z. Поза —
    // только ОСЕВШИЙ проп (held/полёт — не стоять). Клетка по-прежнему
    // якорится осадкой (RelocateSettle) для полей/логики.

    public sealed class PropPose { public int Oid; public double Fx; public double Fy; public double Roof; public double Half; }
    private readonly Dictionary<int, PropPose> _propPoses = new();

    /// <summary>Снимок поз осевших пропов из JS (полный список, замена целиком —
    /// удалённые пропы исчезают автоматически). Инвалидирует кеш зон.</summary>
    public void SetPropPoses(IEnumerable<PropPose> poses)
    {
        _propPoses.Clear();
        int changed = 0;
        foreach (var p in poses ?? Enumerable.Empty<PropPose>())
        {
            if (p == null || p.Oid <= 0 || p.Half <= 0) continue;
            _propPoses[p.Oid] = p; changed++;
        }
        if (_propPoses.Count > 0 || changed > 0) BumpNavVersion();
    }

    /// <summary>Непрерывная крыша пропа в точке (fx, fy): верхний из AABB,
    /// накрывших точку. null — точка не на пропе.</summary>
    public double? PropRoofAt(double fx, double fy)
    {
        double? best = null;
        foreach (var p in _propPoses.Values)
        {
            if (Math.Abs(fx - p.Fx) > p.Half || Math.Abs(fy - p.Fy) > p.Half) continue;
            if (best == null || p.Roof > best) best = p.Roof;
        }
        return best;
    }

    /// <summary>Крыша пропа над КЛЕТКОЙ (для графа зон): AABB накрывает
    /// ≥25% площади клетки. Верхний из накрывших. null — не накрыта.</summary>
    public double? PropRoofZ(Cell t)
    {
        if (t == null) return null;
        double? best = null;
        foreach (var p in _propPoses.Values)
        {
            double dx = Math.Min(p.Fx + p.Half, t.X + 0.5) - Math.Max(p.Fx - p.Half, t.X - 0.5); // тайл [c−½, c+½)
            if (dx <= 0) continue;
            double dy = Math.Min(p.Fy + p.Half, t.Y + 0.5) - Math.Max(p.Fy - p.Half, t.Y - 0.5);
            if (dy <= 0) continue;
            if (dx * dy < 0.25) continue;
            if (best == null || p.Roof > best) best = p.Roof;
        }
        return best;
    }

    /// <summary>ЕДИНАЯ правда о высоте пола в ТОЧКЕ (fx, fy): крыша пропа
    /// (если точка на пропе) иначе рельеф/объект клетки. Для посадки актёров
    /// (шаг/прыжок) — непрерывное стояние на пропах.</summary>
    public double GroundZ(double fx, double fy)
    {
        var roof = PropRoofAt(fx, fy);
        if (roof != null) return roof.Value;
        var t = Get(World.CellOfBoard(fx), World.CellOfBoard(fy));
        return FootLift(t);
    }

    // ---- Этап B «точечный нав-граф»: поверхность и занятость по ТОЧКЕ ----
    // Граф ходьбы читает мир точками (узлы решётки), а не клетками: тело
    // пропа — истина поверхности (пешком сквозь ящик нельзя — Z-домен шага
    // 0.55 м не пускает с пола на его крышу и обратно), занятость — диск
    // вокруг ТОЧКИ врага на его высоте (враг на полу не блокирует крышу
    // ящика над собой). Эксклюзивность клетки остаётся для «своих»
    // (союзники) и для клеточных механик (ИИ, поля, ближний бой).

    /// <summary>Радиус точечной занятости (враг — диск вокруг точки тела;
    /// тот же радиус рисует дырка контура).</summary>
    public const double PointOccR = 0.35;

    /// <summary>Высотный домен диска занятости = макс. шаг ходьбы (PlatformZone.StepMaxM).</summary>
    public const double PointOccZ = PlatformZone.StepMaxM;

    /// <summary>Тело другого актёра в точке (fx, fy, z): враг — диск PointOccR
    /// на своей высоте (|Δz| ≤ PointOccZ), союзник — клетка целиком
    /// (kernel-инвариант эксклюзивности клетки для «своих»). self — exempt;
    /// null — точка свободна.</summary>
    public Actor PointOccupiedAt(double fx, double fy, double z, Actor self)
    {
        int cx = World.CellOfBoard(fx), cy = World.CellOfBoard(fy);
        foreach (var a in Actors)
        {
            if (a == null || a.IsDead || ReferenceEquals(a, self)) continue;
            if (self == null || a.IsFriendlyTo(self))
            {
                if (a.X == cx && a.Y == cy) return a;
                continue;
            }
            double dx = fx - a.PosFx, dy = fy - a.PosFy;
            if (dx * dx + dy * dy < PointOccR * PointOccR && Math.Abs(a.Z - z) <= PointOccZ + 1e-6) return a;
        }
        return null;
    }

    public bool PointOccupied(double fx, double fy, double z, Actor self) => PointOccupiedAt(fx, fy, z, self) != null;

    /// <summary>Тело пропа — истина поверхности (этап B): осевший проп (поза
    /// из JS-физики) закрывает точки ВНЕ своего силуэта — стоять на воздухе
    /// нельзя. Без позы (headless-тесты, первые 350 мс) — клеточная правда
    /// (fallback: CanStand клетки, как до этапа B).</summary>
    public bool PropBodyBlocksPoint(double fx, double fy)
    {
        var t = Get(World.CellOfBoard(fx), World.CellOfBoard(fy));
        if (t == null || !Props.IsMovableProp(t) || t.Oid <= 0) return false;
        if (!_propPoses.ContainsKey(t.Oid)) return false;
        return PropRoofAt(fx, fy) == null; // тело ушло с точки — поверхности нет
    }

    /// <summary>Поза осевшего пропа по oid (для силуэта дырки контура).</summary>
    public PropPose PropPoseOf(int oid) => oid > 0 && _propPoses.TryGetValue(oid, out var p) ? p : null;

    // ---- Сага этап 1b: диски занятости ОБЛОМКОВ ----
    // Обломки (свободные тела JS-физики, docs/free-world.md ч.2) получают
    // проекцию в правила: осевший крупный обломок — точечный диск на своей
    // высоте (посадка в его точку невозможна, пройти мимо/перелезть можно),
    // полёт отбрасывания останавливается о крупный (>= 0.25 м). Мелочь
    // (half < 0.15 м) — мусор под ногами, правила не грузит. Обломок — НЕ
    // поверхность (GroundZ не меняется): стоять на щепке нельзя.

    /// <summary>Порог «мусора»: обломки с полуразмером меньше не блокируют (диск/полёт).</summary>
    public const double DebrisOccMinHalf = 0.15;

    /// <summary>Порог остановки полёта: только крупный обломок останавливает отброс.</summary>
    public const double DebrisFlightStopHalf = 0.25;

    /// <summary>Поза осевшего обломка: oid щепки, точка (fx, fy), roof = верх
    /// тела (центр+полувысота), Half — горизонтальный полуразмер (охватывающий круг).</summary>
    public sealed class DebrisPose { public int Oid; public double Fx; public double Fy; public double Roof; public double Half; }

    private readonly Dictionary<int, DebrisPose> _debrisPoses = new();

    /// <summary>Снимок поз осевших обломков из JS (полный список; удаляется
    /// всё, что не в списке). BumpNavVersion только при реальном изменении —
    /// JS шлёт полные снимки раз в 250 мс, идентичный снимок кеш зон не
    /// трогает.</summary>
    public void SetDebrisPoses(IEnumerable<DebrisPose> poses)
    {
        var next = new Dictionary<int, DebrisPose>();
        foreach (var p in poses ?? Enumerable.Empty<DebrisPose>())
        {
            if (p == null || p.Oid <= 0 || p.Half <= 0) continue;
            next[p.Oid] = p;
        }
        bool changed = next.Count != _debrisPoses.Count;
        if (!changed)
        {
            foreach (var kv in next)
            {
                if (!_debrisPoses.TryGetValue(kv.Key, out var cur)
                    || cur.Fx != kv.Value.Fx || cur.Fy != kv.Value.Fy
                    || cur.Roof != kv.Value.Roof || cur.Half != kv.Value.Half) { changed = true; break; }
            }
        }
        if (!changed) return;
        _debrisPoses.Clear();
        foreach (var kv in next) _debrisPoses[kv.Key] = kv.Value;
        BumpNavVersion();
    }

    /// <summary>Активные позы обломков (для дырок контура зоны).</summary>
    public IReadOnlyCollection<DebrisPose> DebrisPoses => _debrisPoses.Values;

    /// <summary>Крупный осевший обломок в точке (fx, fy) на высоте z (диск
    /// радиуса Half, центр = Roof − Half в шаговом домене 0.55). Верхний из
    /// пересечённых. null — точки не касаются обломка (или он мелкий).</summary>
    public DebrisPose DebrisBodyAt(double fx, double fy, double z)
    {
        DebrisPose best = null;
        foreach (var p in _debrisPoses.Values)
        {
            if (p.Half < DebrisOccMinHalf) continue;
            double dx = fx - p.Fx, dy = fy - p.Fy;
            if (dx * dx + dy * dy >= p.Half * p.Half) continue;
            if (Math.Abs((p.Roof - p.Half) - z) > PointOccZ + 1e-6) continue;
            if (best == null || p.Roof > best.Roof) best = p;
        }
        return best;
    }

    public bool DebrisBlocks(double fx, double fy, double z) => DebrisBodyAt(fx, fy, z) != null;

    /// <summary>Крупный обломок на пути ПОЛЁТА (порог 0.25): точка в его диске,
    /// тело пересекает вертикальный домен [z, z+1.8] (ноги..голова актёра).</summary>
    public bool DebrisFlightStopAt(double fx, double fy, double z, out DebrisPose body)
    {
        body = null;
        foreach (var p in _debrisPoses.Values)
        {
            if (p.Half < DebrisFlightStopHalf) continue;
            double dx = fx - p.Fx, dy = fy - p.Fy;
            if (dx * dx + dy * dy >= p.Half * p.Half) continue;
            if (p.Roof <= z - 0.1 || p.Roof - p.Half >= z + 1.8) continue;
            if (body == null || p.Roof > body.Roof) body = p;
        }
        return body != null;
    }

    // ---- Перестановка/пуши (живые пропы): ПОЛНАЯ отвязка от клеток ----
    // Клетка — ТОЛЬКО от физики: пуши/заклинание освобождают клетку («проп в
    // воздухе»), истину позы держит тело JS-физики, осадка возвращает клетку
    // (_AnchorAirborne). Команды пуша ядро шлёт в JS напрямую (PropCommands →
    // state.propCmds), дифф-канал моста больше не существует.

    private sealed class AirborneProp { public int Id; public TileDef Tile; public int Hp; public List<Field> Fields; }
    private readonly Dictionary<int, AirborneProp> _airborne = new();

    /// <summary>Команды ядра → JS-физика (дренируются в state.propCmds).</summary>
    public List<PropCommand> PropCommands = new();
    public List<PropCommand> DrainPropCommands() { var list = new List<PropCommand>(PropCommands); PropCommands.Clear(); return list; }

    private void _DetachProp(Cell from, int oid)
    {
        _airborne[oid] = new AirborneProp { Id = from.Id, Tile = from.Tile, Hp = from.Hp, Fields = CloneFields(from) };
        from.Id = TILES["FLOOR"].Id; from.Tile = TILES["FLOOR"]; from.Hp = 0; from.Fields = null; from.Oid = 0;
    }

    private bool _AnchorAirborne(int oid, int tx, int ty)
    {
        if (!_airborne.TryGetValue(oid, out var ap)) return false;
        var to = Get(tx, ty);
        if (to == null || to.Destroyed || to.Tile?.Solid == true) return false;
        if (Props.IsMovableProp(to) && to.Oid != oid) return false; // занято другим пропом
        if (ActorAt(tx, ty) != null) return false;                  // под актёром клетку не занимаем
        to.Id = ap.Id; to.Tile = ap.Tile; to.Hp = ap.Hp; to.Fields = ap.Fields; to.Oid = oid;
        _airborne.Remove(oid);
        return true;
    }

    private Cell _CellByOid(int oid)
    {
        if (oid <= 0) return null;
        for (int y = 0; y < H; y++) for (int x = 0; x < W; x++)
        {
            var t = Tiles[y][x];
            if (t != null && t.Oid == oid && Props.IsMovableProp(t)) return t;
        }
        return null;
    }

    /// <summary>Перестановка пропа в точку (fx, fy, fz) из точки взятия
    /// (sx, sy, sz): сфера достижимости 9 м; клетка цели принимает предмет
    /// (несолидная, либо солидная «на верх» — точка выше крыши). false —
    /// отказ (проп не найден, вне сферы, клетка не принимает).</summary>
    public bool RelocateProp(int oid, double fx, double fy, double fz, double sx, double sy, double sz)
    {
        var from = _CellByOid(oid);
        if (from == null) return false;
        if (from.Cut) return false; // культя — статичное низкое укрытие (этап 2)
        int tx = World.CellOfBoard(fx), ty = World.CellOfBoard(fy);
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
        var to = Get(tx, ty);
        if (to == null) return false;
        double dist = Math.Sqrt((fx - sx) * (fx - sx) + (fy - sy) * (fy - sy) + (fz - sz) * (fz - sz));
        if (dist > RELOCATE_REACH_M + 0.05) return false;
        // v1: solid-клетки не принимаем вообще (стек клеток — v2).
        if (to.Tile?.Solid == true) return false;
        if (ActorAt(tx, ty) != null) return false;
        // Полная отвязка: предмет УЖЕ отпущен JS-физикой (release до вердикта),
        // клетка источника освобождается («проп в воздухе»), посадку якорит
        // осадка — фактическую клетку знает только физика.
        _DetachProp(from, from.Oid);
        return true;
    }

    /// <summary>Осадка пропа (тело физики тихо лежит в клетке): ядро следует
    /// за правдой физики — клетка едет бесплатно. Отказ, если клетка занята
    /// другим пропом или вне карты.</summary>
    public bool RelocateSettle(int oid, double fx, double fy)
    {
        int tx = World.CellOfBoard(fx), ty = World.CellOfBoard(fy);
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
        // Проп в воздухе: осадка ЯКОРИТ клетку (единственный источник клетки).
        if (_airborne.ContainsKey(oid)) return _AnchorAirborne(oid, tx, ty);
        // Осевший проп тихо дрейфовал (посадка на краю клетки): клетка следует
        // за телом бесплатно.
        var from = _CellByOid(oid);
        if (from == null) return false;
        if (tx == from.X && ty == from.Y) return true;
        var to = Get(tx, ty);
        if (to == null || (Props.IsMovableProp(to) && to.Oid != oid)) return false;
        return _RelocateDestructible(from.X, from.Y, tx, ty);
    }

    /// <summary>Радиус сферы достижимости «Перестановки», м (= Range спелла).</summary>
    public const double RELOCATE_REACH_M = 9.0;

    private bool _RelocateDestructible(int fx, int fy, int tx, int ty)
    {
        var from = Get(fx, fy); var to = Get(tx, ty); if (from == null || to == null || from.Tile?.Destructible != true) return false; if (!CanWalk(tx, ty) || ActorAt(tx, ty) != null) return false;
        int snapId = from.Id; var snapTile = from.Tile; int snapHp = from.Hp; var snapFields = CloneFields(from);
        from.Id = TILES["FLOOR"].Id; from.Tile = TILES["FLOOR"]; from.Hp = 0; from.Fields = null;
        to.Id = snapId; to.Tile = snapTile; to.Hp = snapHp; to.Fields = snapFields;
        if (Props.IsMovableProp(to)) Props.TransferPropId(from, to); return true;
    }

    // ---- Машина состояний пропов (этап 2, решение юзера: «добой уроном =
    // разрез») ---- ЦЕЛЫЙ (Hp>0) → РАЗРЕЗАН (культя CutTopM карточки: низкое
    // укрытие — LOS видит поверх, встать в домене ходьбы; тело пропа исчезло —
    // верхняя половина улетает обломками через канал CutFact → JS) →
    // РАЗРУШЕН (культю добили — клетка очищается). Бочки НЕ режутся —
    // взрываются как раньше; куст/мост несолидные — исчезают как раньше.

    public sealed class CutFact { public int X; public int Y; public int Seq; public double TopM; }
    public List<CutFact> Cuts = new();
    private int _cutSeq;

    /// <summary>Одноразовая выдача фактов разрезов (потребитель — UiInterop → JS).</summary>
    public List<CutFact> DrainCuts() { var list = new List<CutFact>(Cuts); Cuts.Clear(); return list; }

    public bool DamageTile(int x, int y, int amount)
    {
        var t = Get(x, y); if (t == null || t.Tile?.Destructible != true || t.Hp <= 0) return false;
        t.Hp -= amount;
        if (t.Hp <= 0)
        {
            if (t.Tile?.Explodes == true) _Explode(x, y);
            // Разрез: у тайла есть CutTopM и он ещё целый — культя остаётся.
            if (!t.Cut && t.Tile?.CutTopM != null)
            {
                t.Cut = true;
                t.Hp = Math.Max(1, t.Tile.CutHp ?? Math.Max(1, t.Tile.Hp / 2));
                Cuts.Add(new CutFact { X = x, Y = y, Seq = ++_cutSeq, TopM = t.Tile.CutTopM.Value });
                BumpNavVersion(x, y);
                return true;
            }
            // Разрушение (или культю добили): клетка очищается.
            t.Cut = false;
            t.Id = 0; t.Tile = TILES["FLOOR"]; t.Hp = 0; t.Fields = null; BumpNavVersion(x, y); return true;
        }
        return true;
    }

    private void _Explode(int x, int y)
    {
        Explosions.Add(new ExplosionFact { X = x, Y = y, Seq = ++_explosionSeq });
        var blast = TilesInRadius(x, y, 1);
        foreach (var t in blast)
        {
            foreach (var a in ActorsAt(t.X, t.Y)) { if (a.IsDead) continue; int dmg = Math.Max(1, (int)Math.Round(8 * (a.Armor != 0 ? 0.5 : 1), MidpointRounding.AwayFromZero)); a.TakeDamage(dmg, new DamageMeta { El = "fire", Source = "barrel", Name = "Взрыв бочки" }); }
        }
        // Этап 1 «живые пропы»: взрыв подбрасывает СОСЕДНИЕ пропы ЦЕЛИКОМ —
        // ядро сдвигает логику (PushDestructible, до 2 клеток от эпицентра,
        // занятые/стены честно останавливают), JS показывает 3D-полёт
        // (мост: oid-переезд + свежий взрыв рядом → импульсный визуал).
        // ТОЛЧОК ДО нефти: освободившаяся клетка пропа тоже получает лужу
        // (регресс SmokeTests.Barrel_Explosion_Spills_Oil: walkable == oil).
        foreach (var t in blast)
        {
            if (t.X == x && t.Y == y) continue;
            if (!Props.IsMovableProp(t)) continue;
            int dx = Math.Sign(t.X - x), dy = Math.Sign(t.Y - y);
            if (dx == 0 && dy == 0) continue;
            PushDestructible(t.X, t.Y, dx, dy, 2, impulse: true);
        }
        foreach (var t in blast)
        {
            if (t.X == x && t.Y == y) continue; if (CanWalk(t.X, t.Y)) SetField(t, Physics.MakeField("oil", 4, 1));
        }
    }

    /// <summary>Свободный взрыв в клетке (админка/демо обломков): факт + правила
    /// (_Explode) без требования бочки. Бочка взрывается честно — через DamageTile.</summary>
    public void ExplodeAt(int x, int y) { if (Get(x, y) == null) return; _Explode(x, y); }

    /// <summary>Одноразовая выдача фактов взрывов (один потребитель — UiInterop).</summary>
    public List<ExplosionFact> DrainExplosions() { var list = new List<ExplosionFact>(Explosions); Explosions.Clear(); return list; }

    // ---- Факты столкновений (этап 1): JS-физика репортит, ядро судит ----
    public List<CollisionFact> Collisions = new();
    private int _collisionSeq;

    /// <summary>Репорт столкновения от JS-физики. Детекция — сторона
    /// представления; вердикт (остановить/урон/удалить) — ядро в точке
    /// применения фактов. Дебаунс на паре (тело, цель) делает JS.</summary>
    public CollisionFact RaiseCollision(CollisionFact fact)
    {
        fact.Seq = ++_collisionSeq;
        Collisions.Add(fact);
        return fact;
    }

    /// <summary>Одноразовая выдача фактов столкновений (порядок по Seq).</summary>
    public List<CollisionFact> DrainCollisions() { var list = new List<CollisionFact>(Collisions); Collisions.Clear(); return list; }

    /// <summary>Вердикт ядра по факту от JS-физики (этап 1 «живые пропы»).
    /// Детекция (порог скорости, дебаунс на паре тело-цель) — сторона JS; ядро
    /// валидирует цель (живой актор), проверяет порог скорости и капает урон
    /// (v1: 0 или 1 — баланс позже). Факт поднимается ЭХОМ (Seq, AppliedDamage)
    /// — журнал/мост видят то, что ядро реально применило. null — цель не
    /// найдена/мертва (факт не поднимается вовсе).</summary>
    public CollisionFact ApplyPropImpact(CollisionFact fact)
    {
        if (fact == null || fact.TargetKind != "actor" || fact.TargetActorId <= 0) return null;
        var a = Actors.FirstOrDefault(x => x.Id == fact.TargetActorId);
        if (a == null || a.IsDead) return null;
        fact.AppliedDamage = fact.Speed >= 1.5 && fact.DamageEstimate > 0 ? 1 : 0;
        if (fact.AppliedDamage > 0) a.TakeDamage(fact.AppliedDamage, new DamageMeta { El = "physical", Source = "prop", Name = "Импульс" });
        return RaiseCollision(fact);
    }

    public List<Cell> TilesInRadius(int x, int y, int r)
    {
        var result = new List<Cell>();
        for (int dy = -r; dy <= r; dy++) for (int dx = -r; dx <= r; dx++) { if (Math.Max(Math.Abs(dx), Math.Abs(dy)) > r) continue; var t = Get(x + dx, y + dy); if (t != null) result.Add(t); }
        return result;
    }

    // Клетки в радиусе r от дробной точки поля (уровень 2 «невидимой сетки»):
    // зоны таргетируются в точку внутри клетки, а не только в центр.
    // Chebyshev от точки: клик в центр клетки даёт ровно старый ромб.
    public List<Cell> TilesInRadiusAt(double px, double py, int r)
    {
        var result = new List<Cell>();
        int x0 = (int)Math.Floor(px - r), x1 = (int)Math.Ceiling(px + r);
        int y0 = (int)Math.Floor(py - r), y1 = (int)Math.Ceiling(py + r);
        for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) { if (Math.Max(Math.Abs(x - px), Math.Abs(y - py)) > r) continue; var t = Get(x, y); if (t != null) result.Add(t); }
        return result;
    }

    public List<Cell> LineTiles(int x0, int y0, int x1, int y1)
    {
        var result = new List<Cell>(); int dx = Math.Abs(x1 - x0), dy = Math.Abs(y1 - y0); int sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
        int err = dx - dy, x = x0, y = y0, guard = 0;
        while (guard++ < 200) { var t = Get(x, y); if (t != null) result.Add(t); if (x == x1 && y == y1) break; int e2 = 2 * err; if (e2 > -dy) { err -= dy; x += sx; } if (e2 < dx) { err += dx; y += sy; } }
        return result;
    }

    public List<Cell> ConeTiles(int x, int y, int dir, int angleDeg, int range)
    {
        var result = new List<Cell>();
        int[][] dirs = { new[] { 0, -1 }, new[] { 1, -1 }, new[] { 1, 0 }, new[] { 1, 1 }, new[] { 0, 1 }, new[] { -1, 1 }, new[] { -1, 0 }, new[] { -1, -1 } };
        int dirIdx = (((((dir % 8) + 8) % 8) * 45 + 270) % 360); int half = angleDeg / 2;
        foreach (var d in dirs)
        {
            int dx = d[0], dy = d[1]; double len = Math.Sqrt(dx * dx + dy * dy); if (len == 0) len = 1;
            double deg = (Math.Atan2(dy, dx) * 180 / Math.PI + 360) % 360; double diff = Math.Abs(deg - dirIdx); if (diff > 180) diff = 360 - diff; if (diff > half) continue;
            for (int r = 1; r <= range; r++) { int nx = x + dx * r, ny = y + dy * r; var t = Get(nx, ny); if (t == null) break; result.Add(t); if (IsSolid(nx, ny) && t.Tile?.Destructible != true) break; }
        }
        return result;
    }

    // ---- Высота и метры для заклинаний (2026-12-25) ----
    // Высота точки поля для заклинаний — ОТРИСОВАННЫЙ рельеф (Surface.HeightAt,
    // зеркало JS renderedSurfaceY по сетке ядра; golden SurfaceTests): правило
    // дальности рисуется контуром по тому же рельефу (js/castZone.js).
    public double SpellZ(double px, double py) { return Surface.HeightAt(this, px, py) ?? Surface.FloorTopM; }

    // Высота кастера: рельеф под точкой стояния + подъём над клеткой (крыша
    // ящика/камня: Z − ElevM клетки; на полу 0).
    public double SpellZOf(Actor a)
    {
        var (fx, fy) = a.StandingBoard();
        var c = Get(a.X, a.Y);
        double lift = Math.Max(0, a.Z - (c?.ElevM ?? 0));
        return SpellZ(fx, fy) + lift;
    }

    // Дистанция заклинания, м: из точки (ax, ay) на высоте az до точки
    // (bx, by) на рельефе — евклид в 3D.
    public double SpellDist(double ax, double ay, double az, double bx, double by)
    {
        double dz = SpellZ(bx, by) - az;
        return Math.Sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay) + dz * dz) * Scale.CELL_M;
    }

    // Клетки зоны заклинания: центр клетки не дальше r метров (3D, по рельефу)
    // от точки удара (px, py) на рельефе — диск, а не квадрат Chebyshev.
    public List<Cell> TilesInSpellRadius(double px, double py, double r)
    {
        var result = new List<Cell>();
        double pz = SpellZ(px, py);
        int x0 = (int)Math.Floor(px - r), x1 = (int)Math.Ceiling(px + r);
        int y0 = (int)Math.Floor(py - r), y1 = (int)Math.Ceiling(py + r);
        for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++)
        {
            var t = Get(x, y); if (t == null) continue;
            if (SpellDist(px, py, pz, x, y) > r + 1e-9) continue;
            result.Add(t);
        }
        return result;
    }

    /// <summary>
    /// PR9: параметр t ∈ [0, 1] входа отрезка (x0,y0)→(x1,y1) в квадрат
    /// клетки (cx, cy) = [c − 0.5, c + 0.5]²; null — отрезок клетку не задевает.
    /// shrink > 0 сжимает квадрат (PR10: касание угла/ребра снаряд не
    /// останавливает — диагональ проходит между клетками, как Брезенхэм).
    /// </summary>
    public static double? SegmentCellEntry(double x0, double y0, double x1, double y1, int cx, int cy, double shrink = 0)
    {
        double hw = 0.5 - shrink;
        double t0 = 0, t1 = 1;
        bool Slab(double p, double d, double lo, double hi)
        {
            if (Math.Abs(d) < 1e-12) return p >= lo && p <= hi;
            double a = (lo - p) / d, b = (hi - p) / d;
            if (a > b) { var tmp = a; a = b; b = tmp; }
            t0 = Math.Max(t0, a); t1 = Math.Min(t1, b);
            return t0 <= t1;
        }
        if (!Slab(x0, x1 - x0, cx - hw, cx + hw)) return null;
        if (!Slab(y0, y1 - y0, cy - hw, cy + hw)) return null;
        return t0;
    }

    /// <summary>
    /// PR9: конец луча длиной len м (3D по рельефу) из (ax, ay, az) в сторону
    /// (px, py): сама точка, если она ближе len, иначе первая точка отрезка,
    /// где дистанция достигает len (шаг 0.05 м + бисекция).
    /// </summary>
    public (double X, double Y) SpellRayEnd(double ax, double ay, double az, double px, double py, double len)
    {
        double dx = px - ax, dy = py - ay, l2 = Math.Sqrt(dx * dx + dy * dy);
        if (l2 < 1e-12) return (px, py);
        int n = Math.Max(1, (int)Math.Ceiling(l2 / 0.05));
        double prev = 0;
        for (int i = 1; i <= n; i++)
        {
            double t = (double)i / n;
            if (SpellDist(ax, ay, az, ax + dx * t, ay + dy * t) <= len + 1e-9) { prev = t; continue; }
            double lo = prev, hi = t;
            for (int k = 0; k < 40; k++)
            {
                double mid = (lo + hi) / 2;
                if (SpellDist(ax, ay, az, ax + dx * mid, ay + dy * mid) <= len + 1e-9) lo = mid; else hi = mid;
            }
            return (ax + dx * lo, ay + dy * lo);
        }
        return (px, py);
    }

    // ---- PR3: честные формы от дробных точек поля ----
    // Клетка точки поля: центры клеток — целые координаты, клетка c
    // покрывает [c−½, c+½) (как boardCellAt в JS: Math.round).
    public static int CellOfBoard(double p) { return (int)Math.Floor(p + 0.5); }

    static bool IsWhole(double v) { return Math.Abs(v - Math.Round(v)) < 1e-9; }

    // Клетки отрезка от точки (x0,y0) до точки (x1,y1): DDA — по одной
    // клетке на единицу главной оси, 8-связно, первая клетка — клетка
    // начала, последняя — клетка конца. Целые концы (центры клеток) —
    // ровно старый Брезенхэм LineTiles (целочисленный клик не меняется).
    public List<Cell> LineTilesFromBoard(double x0, double y0, double x1, double y1)
    {
        if (IsWhole(x0) && IsWhole(y0) && IsWhole(x1) && IsWhole(y1))
            return LineTiles((int)Math.Round(x0), (int)Math.Round(y0), (int)Math.Round(x1), (int)Math.Round(y1));
        var result = new List<Cell>();
        double dx = x1 - x0, dy = y1 - y0;
        int n = (int)Math.Ceiling(Math.Max(Math.Abs(dx), Math.Abs(dy)) - 1e-9);
        if (n < 1) n = 1;
        if (n > 400) n = 400;
        int px = int.MinValue, py = int.MinValue;
        for (int i = 0; i <= n; i++)
        {
            double t = (double)i / n;
            int cx = CellOfBoard(x0 + dx * t), cy = CellOfBoard(y0 + dy * t);
            if (cx == px && cy == py) continue;
            px = cx; py = cy;
            var c = Get(cx, cy); if (c != null) result.Add(c);
        }
        return result;
    }

    // Честный конус от точки (ox,oy) в сторону точки (ax,ay): все клетки
    // в range метрах (3D, по рельефу) от точки начала (кроме своей), чей центр лежит в секторе
    // angleDeg вокруг направления прицела; прямая видимость — как у лучей
    // ConeTiles: непробиваемая стена закрывает клетки за собой (сама
    // стена в конус входит). Направление — непрерывное (не 8 румбов).
    // Нулевой прицел (точка в точке начала) — старый ConeTiles по fallbackDir.
    public List<Cell> ConeTilesFromBoard(double ox, double oy, double ax, double ay, int angleDeg, int range, int fallbackDir, double oz = double.NaN)
    {
        if (double.IsNaN(oz)) oz = SpellZ(ox, oy);
        double vx = ax - ox, vy = ay - oy;
        int ocx = CellOfBoard(ox), ocy = CellOfBoard(oy);
        if (vx * vx + vy * vy < 1e-12) return ConeTiles(ocx, ocy, fallbackDir, angleDeg, range);
        double aim = Math.Atan2(vy, vx);
        double half = angleDeg / 2.0;
        var result = new List<Cell>();
        for (int y = ocy - range - 1; y <= ocy + range + 1; y++)
            for (int x = ocx - range - 1; x <= ocx + range + 1; x++)
            {
                // Дальность конуса — в метрах (как дальность каста): центр
                // клетки не дальше range от точки начала; своя клетка — нет.
                if (x == ocx && y == ocy) continue;
                if (SpellDist(ox, oy, oz, x, y) > range + 1e-9) continue;
                var t = Get(x, y); if (t == null) continue;
                double ang = Math.Atan2(y - oy, x - ox) - aim;
                while (ang > Math.PI) ang -= 2 * Math.PI;
                while (ang < -Math.PI) ang += 2 * Math.PI;
                if (Math.Abs(ang) * 180 / Math.PI > half + 1e-9) continue;
                if (!ConeSees(ox, oy, x, y)) continue;
                result.Add(t);
            }
        return result;
    }

    // Видимость клетки из точки: ни одна промежуточная клетка отрезка
    // (кроме клетки начала и самой цели) — не непробиваемая стена.
    bool ConeSees(double ox, double oy, int x, int y)
    {
        var line = LineTilesFromBoard(ox, oy, x, y);
        int ocx = CellOfBoard(ox), ocy = CellOfBoard(oy);
        foreach (var c in line)
        {
            if ((c.X == ocx && c.Y == ocy) || (c.X == x && c.Y == y)) continue;
            if (IsSolid(c.X, c.Y) && c.Tile?.Destructible != true) return false;
        }
        return true;
    }

    public double Dist(int ax, int ay, int bx, int by) { return Math.Sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by)); }

    // Зона хода в метрах пути (2.2): Дейкстра, вес ребра = евклид между
    // центрами клеток; враги/стены обходятся (WalkableNeighbors не пускает).
    public Dictionary<(int X, int Y), double> ReachableMeters(int sx, int sy, double maxMeters, Actor self = null)
    {
        var dist = new Dictionary<(int X, int Y), double>();
        if (Get(sx, sy) == null || maxMeters <= 0) return dist;
        dist[(sx, sy)] = 0;
        var pq = new StableMinHeap<(int X, int Y)>(); // порядок как у линейной очереди (StableMinHeap.cs)
        pq.Push(0, (sx, sy));
        while (pq.Count > 0)
        {
            var (cX, cY) = pq.Pop(out double cD);
            var cur = (X: cX, Y: cY, D: cD);
            if (cur.D > dist[(cur.X, cur.Y)] + 1e-9) continue;
            foreach (var n in WalkableNeighbors(cur.X, cur.Y, self))
            {
                double nd = cur.D + Math.Sqrt(Math.Pow(n.X - cur.X, 2) + Math.Pow(n.Y - cur.Y, 2));
                if (nd > maxMeters + 1e-9) continue;
                if (!dist.TryGetValue((n.X, n.Y), out var old) || nd < old - 1e-9) { dist[(n.X, n.Y)] = nd; pq.Push(nd, (n.X, n.Y)); }
            }
        }
        return dist;
    }

    // Зона хода уровня 3.0: микро-граф 3×3, метры пути от ТОЧКИ СТОЯНИЯ.
    // Единый источник правила и визуала (Navigation.BuildZone): диски +
    // контур-полигон. Клеточная MoveZone ниже — заморожена (совместимость).
    //
    // КЕШ (шаг 2 плана docs/nav-refactor-plan.md — фикс зависания): построение
    // контура — растр ~40k ячеек × ~750 дисков (десятки миллионов exp) — раньше
    // пересчитывался на КАЖДЫЙ Refresh (UiInterop.BuildState) и на каждый клик,
    // блокируя основной поток браузера (Blazor WASM живёт на нём же): кадровый
    // цикл голодал — анимации схлопывались («телепорт»), страница «зависала».
    // Теперь зона живёт в кеш-словаре до первой мутации мира (движение любого
    // актёра, спавн/смерть, разрушение тайла) и строится один раз на позицию.
    // Контур — ЛЕНИВЫЙ: клики (CanLand) обходятся дисками, растр собирается
    // только когда снапшот реально рисует зону, и то один раз на позицию.

    /// <summary>Счётчик мутаций, влияющих на навигацию. Растёт при смене
    /// позиций/состава актёров и проходимости тайлов.</summary>
    public int NavVersion { get; private set; } = 1;

    public void BumpNavVersion() { NavVersion++; _zoneCache.Clear(); JumpReach.Clear(this); }

    /// <summary>Мутация навигации у клетки: зона + локальный сброс кеша прыжков.</summary>
    public void BumpNavVersion(int nearCellX, int nearCellY)
    {
        NavVersion++;
        _zoneCache.Clear();
        JumpReach.InvalidateNear(this, nearCellX, nearCellY);
    }

    public void BumpNavVersionMove(int fromCellX, int fromCellY, int toCellX, int toCellY)
    {
        NavVersion++;
        _zoneCache.Clear();
        JumpReach.InvalidateNear(this, fromCellX, fromCellY);
        if (fromCellX != toCellX || fromCellY != toCellY)
            JumpReach.InvalidateNear(this, toCellX, toCellY);
    }

    /// <summary>Дискретизация навигации (шаг 3, уровень 2 ТЗ
    /// docs/task-meters-primary.md): решётка узлов зоны/пути. По умолчанию
    /// микро-сетка 3×3; переключение — SetNavDisc (инвалидация кеша зон).</summary>
    public Navigation.NavDisc NavDisc { get; private set; } = Navigation.NavDisc.Micro333;

    /// <summary>Смена дискретизации навигации: зона хода и кеш перестраиваются
    /// (BumpNavVersion), правила и клеточная семантика не меняются.</summary>
    public void SetNavDisc(Navigation.NavDisc disc)
    {
        if (disc == null || ReferenceEquals(disc, NavDisc)) return;
        NavDisc = disc;
        BumpNavVersion();
    }

    readonly Dictionary<(int actorId, double sfx, double sfy, double budget, string discId, int stand, int zCm), Navigation.MicroZone> _zoneCache
        = new Dictionary<(int, double, double, double, string, int, int), Navigation.MicroZone>();

    public Navigation.MicroZone MoveZoneMicro(double sfx, double sfy, double budget, Actor self, bool withLoops = true)
    {
        int stand = (self != null && CanWalk(self.X, self.Y)) ? 0 : 1;
        var key = (self?.Id ?? 0, sfx, sfy, budget, NavDisc.Id, stand, (int)Math.Round(self?.Z * 100 ?? 0));
        if (_zoneCache.TryGetValue(key, out var cached))
        {
            if (withLoops && !cached.LoopsBuilt && cached.Type == "poly")
            {
                cached.Loops = Navigation.BuildOutline(cached.Disks, cached.Holes, sfx, sfy);
                cached.LoopsBuilt = true;
            }
            return cached;
        }
        var z = Navigation.BuildZone(this, self, sfx, sfy, budget, withLoops: false, disc: NavDisc);
        if (withLoops && z.Type == "poly")
        {
            z.Loops = Navigation.BuildOutline(z.Disks, z.Holes, sfx, sfy);
            z.LoopsBuilt = true;
        }
        // Дефенс-кеп: ключи включают дробную позицию актора — между мутациями
        // навигации их может накопиться много (WASM-память конечна, ~2 ГБ).
        if (_zoneCache.Count > 96) _zoneCache.Clear();
        _zoneCache[key] = z;
        return z;
    }

    // Круг (препятствий нет; правило = евклид от точки стояния) или клетки
    // (правило = поле дисков). ДИСКИ — общий источник правила и визуала
    // (bridge.js рисует их контур): правило = визуал бит-в-бит.
    public (string Type, double Cx, double Cy, double R, Dictionary<(int X, int Y), double> Dist, List<(double X, double Y, double R)> Disks) MoveZone(int sx, int sy, double budget, double sfx, double sfy)
    {
        var dist = ReachableMeters(sx, sy, budget);
        bool circle = true;
        int rad = (int)Math.Ceiling(budget + 1);
        for (int dy = -rad; dy <= rad && circle; dy++)
            for (int dx = -rad; dx <= rad; dx++)
            {
                if (Math.Sqrt(dx * (double)dx + dy * (double)dy) > budget + 1e-9) continue;
                if (dx == 0 && dy == 0) continue;
                int x = sx + dx, y = sy + dy;
                var t = Get(x, y);
                if (t == null || !CanStand(x, y) || ActorsAt(x, y).Count > 0 || !dist.ContainsKey((x, y))) { circle = false; break; }
            }
        const double PAD = 0.85;
        var disks = new List<(double X, double Y, double R)>();
        // БАЗИС ПРАВИЛА: клетка точки = CellOfBoard(bx) — тайл [x−½, x+½) → центры (x).
        foreach (var kv in dist) disks.Add((kv.Key.X, kv.Key.Y, budget - kv.Value + PAD));
        for (int y = 0; y < H; y++)
            for (int x = 0; x < W; x++)
            {
                int d = Math.Max(Math.Abs(x - sx), Math.Abs(y - sy));
                if (d < 1 || d > JUMP_REACH) continue;
                if (!CanEnter(x, y, "jump")) continue;
                disks.Add((x, y, PAD));
            }
        return (circle ? "circle" : "cells", sfx, sfy, circle ? budget + 0.72 : 0, dist, disks);
    }

    public List<Point> Reachable(int x, int y, int maxSteps)
    {
        var result = new List<Point>(); if (maxSteps <= 0) return result;
        var seen = new HashSet<string> { $"{x},{y}" }; var queue = new Queue<(int x, int y, int d)>(); queue.Enqueue((x, y, 0));
        while (queue.Count > 0) { var cur = queue.Dequeue(); if (cur.d > 0) result.Add(new Point(cur.x, cur.y)); if (cur.d >= maxSteps) continue; foreach (var n in WalkableNeighbors(cur.x, cur.y)) { string k = $"{n.X},{n.Y}"; if (seen.Contains(k)) continue; seen.Add(k); queue.Enqueue((n.X, n.Y, cur.d + 1)); } }
        return result;
    }

    public List<Point> FindPath(int sx, int sy, int tx, int ty, Actor mover = null)
    {
        if (!CanStand(tx, ty, mover)) return null;
        int key(int x, int y) => x * 100 + y;
        var open = new Dictionary<int, (int x, int y)>(); var came = new Dictionary<int, (int x, int y)>(); var g = new Dictionary<int, int>();
        open[key(sx, sy)] = (sx, sy); g[key(sx, sy)] = 0; var heap = new List<(int x, int y, int f)> { (sx, sy, 0) };
        while (heap.Count > 0)
        {
            heap.Sort((a, b) => a.f.CompareTo(b.f)); var cur = heap[0]; heap.RemoveAt(0);
            if (cur.x == tx && cur.y == ty) { var path = new List<Point> { new Point(tx, ty) }; int k = key(cur.x, cur.y); while (came.ContainsKey(k)) { var prev = came[k]; path.Insert(0, new Point(prev.x, prev.y)); k = key(prev.x, prev.y); } return path; }
            var neighbors = WalkableNeighbors(cur.x, cur.y, mover); int adx = Math.Abs(cur.x - tx); int ady = Math.Abs(cur.y - ty); bool beside = Math.Max(adx, ady) == 1;
            bool cornerOpen = adx != 1 || ady != 1 || (CanStand(cur.x + (tx - cur.x), cur.y, mover) && ActorAt(cur.x + (tx - cur.x), cur.y) == null && CanStand(cur.x, cur.y + (ty - cur.y), mover) && ActorAt(cur.x, cur.y + (ty - cur.y)) == null);
            if (CanStand(tx, ty, mover) && beside && cornerOpen) neighbors.Add(new Point(tx, ty));
            foreach (var n in neighbors) { int nk = key(n.X, n.Y); int tent = (g.GetValueOrDefault(key(cur.x, cur.y), 999)) + 1; if (tent < g.GetValueOrDefault(nk, 99999)) { g[nk] = tent; came[nk] = (cur.x, cur.y); int h = Math.Max(Math.Abs(n.X - tx), Math.Abs(n.Y - ty)); heap.Add((n.X, n.Y, tent + h)); } }
            if (heap.Count > 4000) break;
        }
        return null;
    }

    public WindDir SetWind(int dx, int dy)
    {
        int sx = dx > 0 ? 1 : dx < 0 ? -1 : 0; int sy = dy > 0 ? 1 : dy < 0 ? -1 : 0; if (sx == 0 && sy == 0) return Wind;
        WindDir match = null; foreach (var w in WIND_DIRS) if (w.Dx == sx && w.Dy == sy) { match = w; break; }
        if (match != null) Wind = new WindDir { Dx = match.Dx, Dy = match.Dy, Name = match.Name, Arrow = match.Arrow };
        else { string arrow = sx > 0 ? (sy > 0 ? "↘" : "↗") : (sy > 0 ? "↙" : "↖"); Wind = new WindDir { Dx = sx, Dy = sy, Name = "Порыв", Arrow = arrow }; }
        return Wind;
    }

    public WindDir SetWindFromCast(int ax, int ay, int tx, int ty) { int dx = tx - ax, dy = ty - ay; if (dx == 0 && dy == 0) return Wind; if (Math.Abs(dx) >= Math.Abs(dy)) return SetWind(dx > 0 ? 1 : -1, 0); return SetWind(0, dy > 0 ? 1 : -1); }
    /// <summary>Таяние по карточке: тайл с MeltTo становится TILES[MeltTo]
    /// (лёд → вода). Правило данными, без имён сущностей.</summary>
    public bool TryMelt(Cell t)
    {
        var to = t?.Tile?.MeltTo;
        if (to == null || !TILES.TryGetValue(to, out var def)) return false;
        SetTileType(t, def);
        return true;
    }

    public void SetTileType(Cell t, TileDef tileDef) { if (t == null || tileDef == null) return; t.Id = tileDef.Id; t.Tile = tileDef; t.Hp = tileDef.Hp; BumpNavVersion(t.X, t.Y); }

    public List<Cell> OrthogonalNeighbors(int x, int y)
    {
        var result = new List<Cell>(); int[][] ds = { new[] { 1, 0 }, new[] { -1, 0 }, new[] { 0, 1 }, new[] { 0, -1 } };
        foreach (var d in ds) { var t = Get(x + d[0], y + d[1]); if (t != null) result.Add(t); }
        return result;
    }

    public List<EnvEvent> PropagateFields()
    {
        var events = new List<EnvEvent>(); var snapshot = new List<(Cell t, Field f)>();
        // Снапшот ВСЕХ полей всех клеток (набор сущностей): реакция конкретной
        // стихии не должна видеть чужие тики; Clone — реакция меняет набор.
        for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { var t = Tiles[y][x]; if (t.Fields == null) continue; foreach (var fl in t.Fields) snapshot.Add((t, fl.Clone())); }
        var spawned = new HashSet<string>(); var poisonMoves = new List<(Cell from, Cell to, Field field)>();
        foreach (var pair in snapshot)
        {
            var t = pair.t; var f = pair.f;
            if (t.FieldOf(f.El) == null) continue; // поле снято реакцией этого же тика
            bool isLava = f.El == "lava" || f.Lava;
            if (f.El == "fire" && !isLava)
            {
                if (TryMelt(t)) { ReplaceField(t, f.El, Physics.MakeField("water", 2, 1, new FieldFlags { Obscure = true, FireBoost = true })); events.Add(new EnvEvent { Kind = "melt", Text = $"Огонь растопил лёд на ({t.X},{t.Y}) в пар", X = t.X, Y = t.Y }); continue; }
                if (t.Tile == TILES["WATER"]) { ReplaceField(t, f.El, Physics.MakeField("water", 2, 1, new FieldFlags { Obscure = true, FireBoost = true })); continue; }
                foreach (var n in OrthogonalNeighbors(t.X, t.Y))
                {
                    if (spawned.Contains($"{n.X},{n.Y}")) continue;
                    if (n.Tile == TILES["OIL"] || n.FieldOf("oil") != null) { ReplaceField(n, "oil", Physics.MakeField("fire", 3, 1, new FieldFlags { Dot = "burn" })); spawned.Add($"{n.X},{n.Y}"); events.Add(new EnvEvent { Kind = "ignite", Text = $"Пламя перекинулось на нефть ({n.X},{n.Y})", X = n.X, Y = n.Y }); }
                    else if (n.Tile?.Flammable == true) { string was = n.Tile.Name; DamageTile(n.X, n.Y, 12); if (n.Tile == TILES["FLOOR"]) { SetField(n, Physics.MakeField("fire", 3, 1, new FieldFlags { Dot = "burn" })); spawned.Add($"{n.X},{n.Y}"); events.Add(new EnvEvent { Kind = "burn_obj", Text = $"{was} сгорел, оставив огонь", X = n.X, Y = n.Y }); } }
                }
                continue;
            }
            if (isLava)
            {
                TryMelt(t);
                bool spreadDone = false;
                foreach (var n in OrthogonalNeighbors(t.X, t.Y))
                {
                    if (n.Tile?.MeltTo != null || n.FieldOf("ice") != null) { TryMelt(n); SetField(n, Physics.MakeField("water", 2, 1)); spawned.Add($"{n.X},{n.Y}"); events.Add(new EnvEvent { Kind = "melt", Text = $"Лава расплавила лёд ({n.X},{n.Y})", X = n.X, Y = n.Y }); }
                    else if (n.Tile == TILES["WATER"] || (n.FieldOf("water")?.Obscure != true && n.FieldOf("water") != null)) { SetField(n, Physics.MakeField("water", 3, 1, new FieldFlags { Obscure = true, FireBoost = true })); spawned.Add($"{n.X},{n.Y}"); events.Add(new EnvEvent { Kind = "steam", Text = $"Лава выпарила воду в пар ({n.X},{n.Y})", X = n.X, Y = n.Y }); }
                    else if (!spreadDone && !spawned.Contains($"{n.X},{n.Y}") && n.Fields == null && CanWalk(n.X, n.Y) && n.Tile == TILES["FLOOR"] && f.Turns > 1) { SetField(n, Physics.MakeField("fire", Math.Max(1, f.Turns - 1), 1, new FieldFlags { Dot = "burn", Lava = true })); spawned.Add($"{n.X},{n.Y}"); spreadDone = true; }
                }
                continue;
            }
            if (f.El == "water" && f.Obscure != true)
            {
                foreach (var n in OrthogonalNeighbors(t.X, t.Y))
                {
                    var nf = n.FieldOf("fire");
                    if (nf != null && nf.Lava != true) { RemoveField(n, "fire"); spawned.Add($"{n.X},{n.Y}"); }
                    else
                    {
                        var ni = n.FieldOf("ice");
                        if (ni != null && ni.Turns <= 1) { ReplaceField(n, "ice", Physics.MakeField("water", 2, 1)); spawned.Add($"{n.X},{n.Y}"); }
                    }
                }
                var downhill = OrthogonalNeighbors(t.X, t.Y).Where(n => !spawned.Contains($"{n.X},{n.Y}") && n.Fields == null && CanWalk(n.X, n.Y) && n.Elevation < t.Elevation).ToList();
                if (downhill.Count > 0) { var dest = downhill[0]; SetField(dest, Physics.MakeField("water", Math.Max(2, f.Turns), 1)); spawned.Add($"{dest.X},{dest.Y}"); }
                else if (f.Spread > 0) { var flat = OrthogonalNeighbors(t.X, t.Y).Where(n => !spawned.Contains($"{n.X},{n.Y}") && n.Fields == null && CanWalk(n.X, n.Y) && n.Elevation <= t.Elevation).ToList(); if (flat.Count > 0) { var dest = flat[0]; SetField(dest, Physics.MakeField("water", Math.Max(2, f.Turns), 1)); spawned.Add($"{dest.X},{dest.Y}"); } }
                continue;
            }
            if (f.El == "ice") { bool hotNear = OrthogonalNeighbors(t.X, t.Y).Any(n => n.FieldOf("fire") != null || n.FieldOf("lava") != null || n.FieldOf("ice")?.Lava == true); if (hotNear) { ReplaceField(t, "ice", Physics.MakeField("water", 2, 1)); spawned.Add($"{t.X},{t.Y}"); } continue; }
            if (f.El == "poison") { int nx = t.X + Wind.Dx, ny = t.Y + Wind.Dy; var dest = Get(nx, ny); if (dest != null && CanWalk(nx, ny)) poisonMoves.Add((t, dest, f)); }
        }
        foreach (var m in poisonMoves) { RemoveField(m.from, "poison"); }
        foreach (var m in poisonMoves)
        {
            if (m.to.FieldOf("fire") != null) { RemoveField(m.to, "fire"); SetField(m.to, Physics.MakeField("poison", Math.Max(2, m.field.Turns), 1, new FieldFlags { Dot = "poison" })); events.Add(new EnvEvent { Kind = "poison_wind", Text = $"Ветер сдул ядовитое облако в пламя ({m.to.X},{m.to.Y})", X = m.to.X, Y = m.to.Y }); }
            else SetField(m.to, Physics.MakeField("poison", m.field.Turns, m.field.Power, new FieldFlags { Dot = m.field.Dot ?? "poison" }));
        }
        return events;
    }

    public WeatherTickResult TickWeather(string forcedWeather = null)
    {
        string current = forcedWeather ?? NextWeather ?? "clear"; Weather = current;
        var others = WEATHER.Keys.Where(k => k != current).ToList(); NextWeather = others.Count > 0 ? others[Random.Shared.Next(others.Count)] : "clear";
        var walkable = new List<Cell>(); for (int y = 1; y < H - 1; y++) for (int x = 1; x < W - 1; x++) { var t = Get(x, y); if (t != null && CanWalk(x, y)) walkable.Add(t); }
        List<Cell> PickRandom(List<Cell> arr, int count) { var pool = arr.ToList(); var res = new List<Cell>(); while (pool.Count > 0 && res.Count < count) { int idx = Random.Shared.Next(pool.Count); res.Add(pool[idx]); pool.RemoveAt(idx); } return res; }
        var events = new List<EnvEvent>();
        if (current == "rain") { var dry = walkable.Where(t => t.Fields == null && t.Tile == TILES["FLOOR"]).ToList(); foreach (var t in PickRandom(dry, 3)) { SetField(t, Physics.MakeField("water", 3, 1)); events.Add(new EnvEvent { Kind = "weather_water", X = t.X, Y = t.Y }); } var fires = walkable.Where(t => t.FieldOf("fire")?.Lava != true && t.FieldOf("fire") != null).ToList(); foreach (var t in PickRandom(fires, 2)) RemoveField(t, "fire"); events.Add(new EnvEvent { Kind = "weather", Text = "Дождь поливает поле и образует лужи воды." }); }
        else if (current == "storm") { var wet = walkable.Where(t => t.Tile == TILES["WATER"] || (t.FieldOf("water")?.Obscure != true && t.FieldOf("water") != null)).ToList(); var occupied = wet.Where(t => ActorsAt(t.X, t.Y).Count > 0).ToList(); var targets = occupied.Count > 0 ? PickRandom(occupied, 2) : PickRandom(wet, 2); foreach (var t in targets) { t.Flash = 1; foreach (var a in ActorsAt(t.X, t.Y)) { if (a.IsDead) continue; int dmg = Math.Max(1, (int)Math.Round(4 * (a.Armor != 0 ? 0.6 : 1), MidpointRounding.AwayFromZero)); a.TakeDamage(dmg, new DamageMeta { El = "electricity", Source = "weather", Name = "Грозовая молния" }); if (!a.IsDead) Physics.ApplyStatus(a, "stun", 1, 1); events.Add(new EnvEvent { Kind = "weather_hit", Actor = a, Dmg = dmg, X = t.X, Y = t.Y }); } } events.Add(new EnvEvent { Kind = "weather", Text = wet.Count > 0 ? "Гроза бьёт молниями по водным лужам!" : "Грозовые тучи гремят над полем боя." }); }
        else if (current == "drought") { var fuels = walkable.Where(t => t.FieldOf("oil") != null || t.Tile?.Fuel == true).ToList(); var ignited = PickRandom(fuels, 1); foreach (var t in ignited) { if (t.Tile?.Destructible == true) DamageTile(t.X, t.Y, 99); SetField(t, Physics.MakeField("fire", 3, 1, new FieldFlags { Dot = "burn" })); events.Add(new EnvEvent { Kind = "weather_fire", X = t.X, Y = t.Y }); } foreach (var t in walkable) { var ff = t.FieldOf("fire"); if (ff != null) ff.Turns = Math.Min(5, ff.Turns + 1); } events.Add(new EnvEvent { Kind = "weather", Text = ignited.Count > 0 ? "Палящая жара воспламенила сухие участки поля!" : "Жара усиливает и продлевает огонь на поле." }); }
        else if (current == "fog") { var candidates = walkable.Where(t => t.Fields == null).ToList(); var picked = PickRandom(candidates, 1); if (picked.Count > 0) { var center = picked[0]; foreach (var t in TilesInRadius(center.X, center.Y, 1)) { if (CanWalk(t.X, t.Y) && t.Fields == null) SetField(t, Physics.MakeField("water", 3, 1, new FieldFlags { Obscure = true })); } events.Add(new EnvEvent { Kind = "weather_fog", X = center.X, Y = center.Y }); } events.Add(new EnvEvent { Kind = "weather", Text = "Густой туман опустился на часть поля, скрывая обзор." }); }
        else if (current == "snow") { var wet = walkable.Where(t => t.Tile == TILES["WATER"] || (t.FieldOf("water")?.Obscure != true && t.FieldOf("water") != null)).ToList(); var pool = wet.Count > 0 ? wet : walkable.Where(t => t.Fields == null).ToList(); var frozen = PickRandom(pool, 2); foreach (var t in frozen) { SetField(t, Physics.MakeField("ice", 3, 1)); foreach (var a in ActorsAt(t.X, t.Y)) { if (!a.IsDead) Physics.ApplyStatus(a, "slow", 1, 2); } events.Add(new EnvEvent { Kind = "weather_ice", X = t.X, Y = t.Y }); } events.Add(new EnvEvent { Kind = "weather", Text = "Снег и мороз сковывают клетки ледяной коркой." }); }
        return new WeatherTickResult { Weather = Weather, NextWeather = NextWeather, Wind = Wind, Events = events };
    }

    public List<Cell> TickFields()
    {
        var decayed = new List<Cell>();
        // Урон актёру — от КАЖДОГО поля клетки (огонь + яд + …).
        foreach (var a in Actors)
        {
            if (a.IsDead) continue;
            var t = Get(a.X, a.Y);
            if (t?.Fields == null) continue;
            foreach (var f in t.Fields)
            {
                if (f.El == "fire" || f.El == "lava" || f.Lava) { int dmg = Math.Max(1, (int)Math.Round(2 * (a.Armor != 0 ? 0.5 : 1), MidpointRounding.AwayFromZero)); a.TakeDamage(dmg, new DamageMeta { El = "fire", Source = "field", Name = f.Lava ? "Лава" : "Горящее поле" }); if (!a.IsDead) Physics.ApplyStatus(a, "burn", 1, 1); }
                else if (f.El == "poison") Physics.ApplyStatus(a, "poison", 1, 1);
                if (a.IsDead) break;
            }
        }
        LastEnvEvents = PropagateFields();
        // Тик ВСЕХ полей; истёкшие уходят из набора по одному.
        foreach (var row in Tiles) foreach (var t in row)
        {
            if (t.Fields != null)
            {
                for (int i = t.Fields.Count - 1; i >= 0; i--)
                {
                    t.Fields[i].Turns -= 1;
                    if (t.Fields[i].Turns <= 0) { t.Fields.RemoveAt(i); decayed.Add(t); }
                }
                if (t.Fields.Count == 0) t.Fields = null;
            }
            if (t.Flash > 0) t.Flash -= 0.05;
        }
        return decayed;
    }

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

public class WeatherTickResult { public string Weather; public string NextWeather; public WindDir Wind; public List<EnvEvent> Events = new(); }
public class FieldFlags { public bool Obscure; public bool FireBoost; public bool Slow; public string Dot; public bool Lava; public int Spread; }
}
