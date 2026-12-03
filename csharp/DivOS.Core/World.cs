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
    public List<List<Cell>> Tiles = new();
    public List<Actor> Actors = new();
    public List<object> Effects = new();
    public WindDir Wind;
    public string Weather = "clear";
    public string NextWeather = "rain";
    public int NextPropId = 1;
    public List<EnvEvent> LastEnvEvents = new();

    public const int JUMP_REACH = 2;

    public World(string[] map)
    {
        // Размер — из карты (редактор умеет другие размеры); MAP_W/H — дефолт.
        W = (map != null && map.Length > 0 && map[0] != null && map[0].Length > 0) ? map[0].Length : MAP_W;
        H = (map != null && map.Length > 0) ? map.Length : MAP_H;
        Wind = new WindDir { Dx = WIND_DIRS[0].Dx, Dy = WIND_DIRS[0].Dy, Name = WIND_DIRS[0].Name, Arrow = WIND_DIRS[0].Arrow };
        Load(map);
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
                {
                    elevation = (y <= 4 || x <= 2 || x >= W - 3) ? 1 : 0;
                }

                var cell = new Cell(x, y, id, tile, tile?.Hp ?? 0, elevation);
                Props.EnsurePropId(this, cell);
                row.Add(cell);
            }
            Tiles.Add(row);
        }
    }

    private static string FindTileKeyById(int id)
    {
        foreach (var kv in TILES) if (kv.Value.Id == id) return kv.Key;
        return null;
    }

    private static int CharTile(char ch)
    {
        return ch switch
        {
            '.' or '0' => 0,
            '#' or '1' => 1,
            '~' or '2' => 2,
            'o' or '3' => 3,
            'c' or '4' => 4,
            'b' or '5' => 5,
            '*' or '6' => 6,
            'i' or '7' => 7,
            '=' or '8' => 8,
            '^' or '9' => 9,
            _ => 0,
        };
    }

    public Cell Get(int x, int y)
    {
        if (x < 0 || y < 0 || x >= W || y >= H) return null;
        return Tiles[y][x];
    }

    public bool IsSolid(int x, int y)
    {
        var t = Get(x, y);
        if (t == null || t.Destroyed) return true;
        return t.Tile?.Solid == true;
    }

    public bool CanWalk(int x, int y)
    {
        var t = Get(x, y);
        if (t == null || t.Destroyed) return false;
        return t.Tile?.Solid != true;
    }

    public bool CanEnter(int x, int y, string mode = "walk")
    {
        if (mode == "walk") return CanWalk(x, y);
        if (mode == "jump")
        {
            var t = Get(x, y);
            if (t == null || t.Destroyed || ActorAt(x, y) != null) return false;
            if (t.Tile == TILES["STONE"]) return false;
            return t.Tile?.Jumpable == true;
        }
        if (mode == "climb")
        {
            return CanClimb(x, y);
        }
        return false;
    }

    /// <summary>Можно ли залезть на эту клетку (липкие перчатки).
    /// Только неразрушимые твёрдые тайлы (камень, кристалл).
    /// Разрушаемые (ящик, бочка) — нельзя: для них есть прыжок.</summary>
    public bool CanClimb(int x, int y)
    {
        var t = Get(x, y);
        if (t == null || t.Destroyed) return false;
        if (ActorAt(x, y) != null) return false;
        var tile = t.Tile;
        if (tile == null) return false;
        if (tile.Solid != true) return false;
        if (tile.Destructible) return false;
        return true;
    }

    public List<Point> WalkableNeighbors(int x, int y)
    {
        var result = new List<Point>();
        int[][] ortho = { new[] { 1, 0 }, new[] { -1, 0 }, new[] { 0, 1 }, new[] { 0, -1 } };
        int[][] diag = { new[] { 1, 1 }, new[] { 1, -1 }, new[] { -1, 1 }, new[] { -1, -1 } };

        bool open(int nx, int ny) => CanEnter(nx, ny, "walk") && ActorAt(nx, ny) == null;

        foreach (var d in ortho)
        {
            int nx = x + d[0], ny = y + d[1];
            if (!open(nx, ny)) continue;
            result.Add(new Point(nx, ny));
        }
        foreach (var d in diag)
        {
            int nx = x + d[0], ny = y + d[1];
            if (!open(nx, ny)) continue;
            if (!open(x + d[0], y) || !open(x, y + d[1])) continue;
            result.Add(new Point(nx, ny));
        }
        return result;
    }

    public Actor ActorAt(int x, int y)
    {
        foreach (var a in Actors) if (!a.IsDead && a.X == x && a.Y == y) return a;
        return null;
    }

    public List<Actor> ActorsAt(int x, int y)
    {
        var result = new List<Actor>();
        foreach (var a in Actors) if (!a.IsDead && a.X == x && a.Y == y) result.Add(a);
        return result;
    }

    public List<Actor> AllActors()
    {
        var result = new List<Actor>();
        foreach (var a in Actors) if (!a.IsDead) result.Add(a);
        return result;
    }

    public Actor NearestActor(int x, int y, Func<Actor, bool> filter, int maxR = 12)
    {
        Actor best = null;
        int bestD = maxR;
        foreach (var a in Actors)
        {
            if (a.IsDead || !filter(a)) continue;
            int d = Math.Abs(a.X - x) + Math.Abs(a.Y - y);
            if (d < bestD) { bestD = d; best = a; }
        }
        return best;
    }

    public Actor AddActor(Actor a) { Actors.Add(a); return a; }
    public void RemoveActor(Actor a) { a.IsDead = true; Actors.Remove(a); }

    public void SetField(Cell tile, Field field) { tile.Field = field; }

    public object PushDestructible(int x, int y, int dx, int dy, int steps = 1)
    {
        var src = Get(x, y);
        if (src == null || src.Tile?.Solid != true || src.Tile?.Destructible != true) return null;
        if (dx == 0 && dy == 0) return null;
        int cx = x, cy = y, moved = 0;
        var path = new List<Point> { new Point(x, y) };
        for (int i = 0; i < steps; i++)
        {
            int nx = cx + dx, ny = cy + dy;
            if (!CanWalk(nx, ny) || ActorAt(nx, ny) != null) break;
            if (!_RelocateDestructible(cx, cy, nx, ny)) break;
            cx = nx; cy = ny;
            path.Add(new Point(cx, cy));
            moved += 1;
        }
        if (moved <= 0) return null;
        var dest = Get(cx, cy);
        int? oid = Props.IsMovableProp(dest) ? Props.EnsurePropId(this, dest) : null;
        return new { from = new Point(x, y), to = new Point(cx, cy), steps = moved, path, oid };
    }

    private bool _RelocateDestructible(int fx, int fy, int tx, int ty)
    {
        var from = Get(fx, fy);
        var to = Get(tx, ty);
        if (from == null || to == null || from.Tile?.Destructible != true) return false;
        if (!CanWalk(tx, ty) || ActorAt(tx, ty) != null) return false;
        int snapId = from.Id;
        var snapTile = from.Tile;
        int snapHp = from.Hp;
        Field snapField = from.Field;
        from.Id = TILES["FLOOR"].Id;
        from.Tile = TILES["FLOOR"];
        from.Hp = 0;
        from.Field = null;
        to.Id = snapId;
        to.Tile = snapTile;
        to.Hp = snapHp;
        to.Field = snapField;
        if (Props.IsMovableProp(to)) Props.TransferPropId(from, to);
        return true;
    }

    public bool DamageTile(int x, int y, int amount)
    {
        var t = Get(x, y);
        if (t == null || t.Tile?.Destructible != true || t.Hp <= 0) return false;
        t.Hp -= amount;
        if (t.Hp <= 0)
        {
            if (t.Tile?.Explodes == true) _Explode(x, y);
            t.Id = 0;
            t.Tile = TILES["FLOOR"];
            t.Hp = 0;
            t.Field = null;
            return true;
        }
        return true;
    }

    private void _Explode(int x, int y)
    {
        var blast = TilesInRadius(x, y, 1);
        foreach (var t in blast)
        {
            foreach (var a in ActorsAt(t.X, t.Y))
            {
                if (a.IsDead) continue;
                int dmg = Math.Max(1, (int)Math.Round(8 * (a.Armor != 0 ? 0.5 : 1), MidpointRounding.AwayFromZero));
                a.TakeDamage(dmg, new DamageMeta { El = "fire", Source = "barrel", Name = "Взрыв бочки" });
            }
            if (t.X == x && t.Y == y) continue;
            if (CanWalk(t.X, t.Y)) SetField(t, Physics.MakeField("oil", 4, 1));
        }
    }

    public List<Cell> TilesInRadius(int x, int y, int r)
    {
        var result = new List<Cell>();
        for (int dy = -r; dy <= r; dy++)
        {
            for (int dx = -r; dx <= r; dx++)
            {
                if (Math.Max(Math.Abs(dx), Math.Abs(dy)) > r) continue;
                var t = Get(x + dx, y + dy);
                if (t != null) result.Add(t);
            }
        }
        return result;
    }

    public List<Cell> LineTiles(int x0, int y0, int x1, int y1)
    {
        var result = new List<Cell>();
        int dx = Math.Abs(x1 - x0), dy = Math.Abs(y1 - y0);
        int sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
        int err = dx - dy, x = x0, y = y0, guard = 0;
        while (guard++ < 200)
        {
            var t = Get(x, y);
            if (t != null) result.Add(t);
            if (x == x1 && y == y1) break;
            int e2 = 2 * err;
            if (e2 > -dy) { err -= dy; x += sx; }
            if (e2 < dx) { err += dx; y += sy; }
        }
        return result;
    }

    // BUGFIX: оригинальная формула Math.round(dx / len * r * 1.41) для кардинальных
    // направлений (len=1) давала Math.round(r * 1.41), что при r=2 пропускало клетку (2,0).
    // Теперь используем dx*r / dy*r — кардиналы и диагонали обе достигают r клеток
    // в Chebyshev-метрике, без пропусков.
    public List<Cell> ConeTiles(int x, int y, int dir, int angleDeg, int range)
    {
        var result = new List<Cell>();
        int[][] dirs = { new[] { 0, -1 }, new[] { 1, -1 }, new[] { 1, 0 }, new[] { 1, 1 }, new[] { 0, 1 }, new[] { -1, 1 }, new[] { -1, 0 }, new[] { -1, -1 } };
        int dirIdx = (((((dir % 8) + 8) % 8) * 45 + 270) % 360);
        int half = angleDeg / 2;
        foreach (var d in dirs)
        {
            int dx = d[0], dy = d[1];
            double len = Math.Sqrt(dx * dx + dy * dy);
            if (len == 0) len = 1;
            double deg = (Math.Atan2(dy, dx) * 180 / Math.PI + 360) % 360;
            double diff = Math.Abs(deg - dirIdx);
            if (diff > 180) diff = 360 - diff;
            if (diff > half) continue;
            for (int r = 1; r <= range; r++)
            {
                int nx = x + dx * r;
                int ny = y + dy * r;
                var t = Get(nx, ny);
                if (t == null) break;
                result.Add(t);
                if (IsSolid(nx, ny) && t.Tile?.Destructible != true) break;
            }
        }
        return result;
    }

    public double Dist(int ax, int ay, int bx, int by) { return Math.Sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by)); }

    public List<Point> Reachable(int x, int y, int maxSteps)
    {
        var result = new List<Point>();
        if (maxSteps <= 0) return result;
        var seen = new HashSet<string> { $"{x},{y}" };
        var queue = new Queue<(int x, int y, int d)>();
        queue.Enqueue((x, y, 0));
        while (queue.Count > 0)
        {
            var cur = queue.Dequeue();
            if (cur.d > 0) result.Add(new Point(cur.x, cur.y));
            if (cur.d >= maxSteps) continue;
            foreach (var n in WalkableNeighbors(cur.x, cur.y))
            {
                string k = $"{n.X},{n.Y}";
                if (seen.Contains(k)) continue;
                seen.Add(k);
                queue.Enqueue((n.X, n.Y, cur.d + 1));
            }
        }
        return result;
    }

    public List<Point> FindPath(int sx, int sy, int tx, int ty)
    {
        if (IsSolid(tx, ty)) return null;
        int key(int x, int y) => x * 100 + y;
        var open = new Dictionary<int, (int x, int y)>();
        var came = new Dictionary<int, (int x, int y)>();
        var g = new Dictionary<int, int>();
        open[key(sx, sy)] = (sx, sy);
        g[key(sx, sy)] = 0;
        var heap = new List<(int x, int y, int f)> { (sx, sy, 0) };
        while (heap.Count > 0)
        {
            heap.Sort((a, b) => a.f.CompareTo(b.f));
            var cur = heap[0];
            heap.RemoveAt(0);
            if (cur.x == tx && cur.y == ty)
            {
                var path = new List<Point> { new Point(tx, ty) };
                int k = key(cur.x, cur.y);
                while (came.ContainsKey(k))
                {
                    var prev = came[k];
                    path.Insert(0, new Point(prev.x, prev.y));
                    k = key(prev.x, prev.y);
                }
                return path;
            }
            var neighbors = WalkableNeighbors(cur.x, cur.y);
            int adx = Math.Abs(cur.x - tx);
            int ady = Math.Abs(cur.y - ty);
            bool beside = Math.Max(adx, ady) == 1;
            bool cornerOpen = adx != 1 || ady != 1
                || (CanEnter(cur.x + (tx - cur.x), cur.y, "walk") && ActorAt(cur.x + (tx - cur.x), cur.y) == null
                    && CanEnter(cur.x, cur.y + (ty - cur.y), "walk") && ActorAt(cur.x, cur.y + (ty - cur.y)) == null);
            if (!IsSolid(tx, ty) && beside && cornerOpen)
            {
                neighbors.Add(new Point(tx, ty));
            }
            foreach (var n in neighbors)
            {
                int nk = key(n.X, n.Y);
                int tent = (g.GetValueOrDefault(key(cur.x, cur.y), 999)) + 1;
                if (tent < g.GetValueOrDefault(nk, 99999))
                {
                    g[nk] = tent;
                    came[nk] = (cur.x, cur.y);
                    int h = Math.Max(Math.Abs(n.X - tx), Math.Abs(n.Y - ty));
                    heap.Add((n.X, n.Y, tent + h));
                }
            }
            if (heap.Count > 4000) break;
        }
        return null;
    }

    public WindDir SetWind(int dx, int dy)
    {
        int sx = dx > 0 ? 1 : dx < 0 ? -1 : 0;
        int sy = dy > 0 ? 1 : dy < 0 ? -1 : 0;
        if (sx == 0 && sy == 0) return Wind;
        WindDir match = null;
        foreach (var w in WIND_DIRS) if (w.Dx == sx && w.Dy == sy) { match = w; break; }
        if (match != null)
        {
            Wind = new WindDir { Dx = match.Dx, Dy = match.Dy, Name = match.Name, Arrow = match.Arrow };
        }
        else
        {
            string arrow = sx > 0 ? (sy > 0 ? "↘" : "↗") : (sy > 0 ? "↙" : "↖");
            Wind = new WindDir { Dx = sx, Dy = sy, Name = "Порыв", Arrow = arrow };
        }
        return Wind;
    }

    public WindDir SetWindFromCast(int ax, int ay, int tx, int ty)
    {
        int dx = tx - ax, dy = ty - ay;
        if (dx == 0 && dy == 0) return Wind;
        if (Math.Abs(dx) >= Math.Abs(dy)) return SetWind(dx > 0 ? 1 : -1, 0);
        return SetWind(0, dy > 0 ? 1 : -1);
    }

    public void SetTileType(Cell t, TileDef tileDef)
    {
        if (t == null || tileDef == null) return;
        t.Id = tileDef.Id;
        t.Tile = tileDef;
        t.Hp = tileDef.Hp;
    }

    public List<Cell> OrthogonalNeighbors(int x, int y)
    {
        var result = new List<Cell>();
        int[][] ds = { new[] { 1, 0 }, new[] { -1, 0 }, new[] { 0, 1 }, new[] { 0, -1 } };
        foreach (var d in ds)
        {
            var t = Get(x + d[0], y + d[1]);
            if (t != null) result.Add(t);
        }
        return result;
    }


    // ---- Живая среда: распространение огня, лавы, воды, льда и яд по ветру.
    // Прямой перенос js/world.js propagateFields.
    public List<EnvEvent> PropagateFields()
    {
        var events = new List<EnvEvent>();
        var snapshot = new List<(Cell t, Field f)>();
        for (int y = 0; y < H; y++)
        {
            for (int x = 0; x < W; x++)
            {
                var t = Tiles[y][x];
                if (t.Field != null) snapshot.Add((t, t.Field.Clone()));
            }
        }

        var spawned = new HashSet<string>();
        var poisonMoves = new List<(Cell from, Cell to, Field field)>();

        foreach (var pair in snapshot)
        {
            var t = pair.t;
            var f = pair.f;
            if (t.Field != null && t.Field.El != f.El) continue; // уже изменено другим правилом
            bool isLava = f.El == "lava" || f.Lava;

            // 1) Огонь (обычный)
            if (f.El == "fire" && !isLava)
            {
                if (t.Tile == TILES["ICE"])
                {
                    SetTileType(t, TILES["WATER"]);
                    SetField(t, Physics.MakeField("water", 2, 1, new FieldFlags { Obscure = true, FireBoost = true }));
                    events.Add(new EnvEvent { Kind = "melt", Text = $"Огонь растопил лёд на ({t.X},{t.Y}) в пар", X = t.X, Y = t.Y });
                    continue;
                }
                if (t.Tile == TILES["WATER"])
                {
                    SetField(t, Physics.MakeField("water", 2, 1, new FieldFlags { Obscure = true, FireBoost = true }));
                    continue;
                }
                foreach (var n in OrthogonalNeighbors(t.X, t.Y))
                {
                    if (spawned.Contains($"{n.X},{n.Y}")) continue;
                    if (n.Tile == TILES["OIL"] || n.Field?.El == "oil")
                    {
                        SetField(n, Physics.MakeField("fire", 3, 1, new FieldFlags { Dot = "burn" }));
                        spawned.Add($"{n.X},{n.Y}");
                        events.Add(new EnvEvent { Kind = "ignite", Text = $"Пламя перекинулось на нефть ({n.X},{n.Y})", X = n.X, Y = n.Y });
                    }
                    else if (n.Tile?.Flammable == true)
                    {
                        string wasFlammable = n.Tile.Name;
                        DamageTile(n.X, n.Y, 12);
                        if (n.Tile == TILES["FLOOR"])
                        {
                            SetField(n, Physics.MakeField("fire", 3, 1, new FieldFlags { Dot = "burn" }));
                            spawned.Add($"{n.X},{n.Y}");
                            events.Add(new EnvEvent { Kind = "burn_obj", Text = $"{wasFlammable} сгорел, оставив огонь", X = n.X, Y = n.Y });
                        }
                    }
                }
                continue;
            }

            // 2) Лава (расползается, плавит лёд, выпаривает воду)
            if (isLava)
            {
                if (t.Tile == TILES["ICE"]) SetTileType(t, TILES["WATER"]);
                bool spreadDone = false;
                foreach (var n in OrthogonalNeighbors(t.X, t.Y))
                {
                    if (n.Tile == TILES["ICE"] || n.Field?.El == "ice")
                    {
                        if (n.Tile == TILES["ICE"]) SetTileType(n, TILES["WATER"]);
                        SetField(n, Physics.MakeField("water", 2, 1));
                        spawned.Add($"{n.X},{n.Y}");
                        events.Add(new EnvEvent { Kind = "melt", Text = $"Лава расплавила лёд ({n.X},{n.Y})", X = n.X, Y = n.Y });
                    }
                    else if (n.Tile == TILES["WATER"] || (n.Field?.El == "water" && n.Field.Obscure != true))
                    {
                        SetField(n, Physics.MakeField("water", 3, 1, new FieldFlags { Obscure = true, FireBoost = true }));
                        spawned.Add($"{n.X},{n.Y}");
                        events.Add(new EnvEvent { Kind = "steam", Text = $"Лава выпарила воду в пар ({n.X},{n.Y})", X = n.X, Y = n.Y });
                    }
                    else if (!spreadDone && !spawned.Contains($"{n.X},{n.Y}") && n.Field == null && CanWalk(n.X, n.Y) && n.Tile == TILES["FLOOR"] && f.Turns > 1)
                    {
                        SetField(n, Physics.MakeField("fire", Math.Max(1, f.Turns - 1), 1, new FieldFlags { Dot = "burn", Lava = true }));
                        spawned.Add($"{n.X},{n.Y}");
                        spreadDone = true;
                    }
                }
                continue;
            }

            // 3) Вода (не пар/туман): тушит слабый огонь, подмывает лёд, стекает по рельефу
            if (f.El == "water" && f.Obscure != true)
            {
                foreach (var n in OrthogonalNeighbors(t.X, t.Y))
                {
                    if (n.Field?.El == "fire" && n.Field.Lava != true)
                    {
                        n.Field = null;
                        spawned.Add($"{n.X},{n.Y}");
                    }
                    else if (n.Field?.El == "ice" && n.Field.Turns <= 1)
                    {
                        SetField(n, Physics.MakeField("water", 2, 1));
                        spawned.Add($"{n.X},{n.Y}");
                    }
                }
                // Стекание вниз по рельефу (или разовый разлив при spread > 0)
                var downhill = OrthogonalNeighbors(t.X, t.Y).Where(
                    n => !spawned.Contains($"{n.X},{n.Y}") && n.Field == null && CanWalk(n.X, n.Y) && n.Elevation < t.Elevation
                ).ToList();
                if (downhill.Count > 0)
                {
                    var dest = downhill[0];
                    SetField(dest, Physics.MakeField("water", Math.Max(2, f.Turns), 1));
                    spawned.Add($"{dest.X},{dest.Y}");
                }
                else if (f.Spread > 0)
                {
                    var flat = OrthogonalNeighbors(t.X, t.Y).Where(
                        n => !spawned.Contains($"{n.X},{n.Y}") && n.Field == null && CanWalk(n.X, n.Y) && n.Elevation <= t.Elevation
                    ).ToList();
                    if (flat.Count > 0)
                    {
                        var dest = flat[0];
                        SetField(dest, Physics.MakeField("water", Math.Max(2, f.Turns), 1));
                        spawned.Add($"{dest.X},{dest.Y}");
                    }
                }
                continue;
            }

            // 4) Лёд: тает от соседнего огня/лавы
            if (f.El == "ice")
            {
                bool hotNear = OrthogonalNeighbors(t.X, t.Y).Any(
                    n => n.Field?.El == "fire" || n.Field?.El == "lava" || n.Field?.Lava == true);
                if (hotNear)
                {
                    SetField(t, Physics.MakeField("water", 2, 1));
                    spawned.Add($"{t.X},{t.Y}");
                }
                continue;
            }

            // 5) Ядовитое облако движется по ветру
            if (f.El == "poison")
            {
                int nx = t.X + Wind.Dx;
                int ny = t.Y + Wind.Dy;
                var dest = Get(nx, ny);
                if (dest != null && CanWalk(nx, ny))
                {
                    poisonMoves.Add((t, dest, f));
                }
            }
        }

        // Применяем сдвиг ядовитых облаков по ветру одним шагом
        foreach (var m in poisonMoves)
        {
            if (m.from.Field?.El == "poison") m.from.Field = null;
        }
        foreach (var m in poisonMoves)
        {
            if (m.to.Field?.El == "fire")
            {
                // Яд надуло на огонь — вспыхивает токсичное облако
                SetField(m.to, Physics.MakeField("poison", Math.Max(2, m.field.Turns), 1, new FieldFlags { Dot = "poison" }));
                events.Add(new EnvEvent { Kind = "poison_wind", Text = $"Ветер сдул ядовитое облако в пламя ({m.to.X},{m.to.Y})", X = m.to.X, Y = m.to.Y });
            }
            else
            {
                SetField(m.to, Physics.MakeField("poison", m.field.Turns, m.field.Power, new FieldFlags { Dot = m.field.Dot ?? "poison" }));
            }
        }

        return events;
    }

    // ---- Динамическая погода: смена погоды и событие.
    // Прямой перенос js/world.js tickWeather.
    public WeatherTickResult TickWeather(string forcedWeather = null)
    {
        string current = forcedWeather ?? NextWeather ?? "clear";
        Weather = current;
        var others = WEATHER.Keys.Where(k => k != current).ToList();
        NextWeather = others.Count > 0 ? others[Random.Shared.Next(others.Count)] : "clear";

        var walkable = new List<Cell>();
        for (int y = 1; y < H - 1; y++)
        {
            for (int x = 1; x < W - 1; x++)
            {
                var t = Get(x, y);
                if (t != null && CanWalk(x, y)) walkable.Add(t);
            }
        }
        List<Cell> PickRandom(List<Cell> arr, int count)
        {
            var pool = arr.ToList();
            var res = new List<Cell>();
            while (pool.Count > 0 && res.Count < count)
            {
                int idx = Random.Shared.Next(pool.Count);
                res.Add(pool[idx]);
                pool.RemoveAt(idx);
            }
            return res;
        }

        var events = new List<EnvEvent>();
        if (current == "rain")
        {
            var dry = walkable.Where(t => t.Field == null && t.Tile == TILES["FLOOR"]).ToList();
            foreach (var t in PickRandom(dry, 3))
            {
                SetField(t, Physics.MakeField("water", 3, 1));
                events.Add(new EnvEvent { Kind = "weather_water", X = t.X, Y = t.Y });
            }
            var fires = walkable.Where(t => t.Field?.El == "fire" && t.Field.Lava != true).ToList();
            foreach (var t in PickRandom(fires, 2)) t.Field = null;
            events.Add(new EnvEvent { Kind = "weather", Text = "Дождь поливает поле и образует лужи воды." });
        }
        else if (current == "storm")
        {
            var wet = walkable.Where(t => t.Tile == TILES["WATER"] || (t.Field?.El == "water" && t.Field.Obscure != true)).ToList();
            var occupied = wet.Where(t => ActorsAt(t.X, t.Y).Count > 0).ToList();
            var targets = occupied.Count > 0 ? PickRandom(occupied, 2) : PickRandom(wet, 2);
            foreach (var t in targets)
            {
                t.Flash = 1;
                foreach (var a in ActorsAt(t.X, t.Y))
                {
                    if (a.IsDead) continue;
                    int dmg = Math.Max(1, (int)Math.Round(4 * (a.Armor != 0 ? 0.6 : 1), MidpointRounding.AwayFromZero));
                    a.TakeDamage(dmg, new DamageMeta { El = "electricity", Source = "weather", Name = "Грозовая молния" });
                    if (!a.IsDead) Physics.ApplyStatus(a, "stun", 1, 1);
                    events.Add(new EnvEvent { Kind = "weather_hit", Actor = a, Dmg = dmg, X = t.X, Y = t.Y });
                }
            }
            events.Add(new EnvEvent { Kind = "weather", Text = wet.Count > 0 ? "Гроза бьёт молниями по водным лужам!" : "Грозовые тучи гремят над полем боя." });
        }
        else if (current == "drought")
        {
            var fuels = walkable.Where(t => t.Field?.El == "oil" || t.Tile == TILES["OIL"] || t.Tile == TILES["BUSH"]).ToList();
            var ignited = PickRandom(fuels, 1);
            foreach (var t in ignited)
            {
                if (t.Tile == TILES["BUSH"]) DamageTile(t.X, t.Y, 99);
                SetField(t, Physics.MakeField("fire", 3, 1, new FieldFlags { Dot = "burn" }));
                events.Add(new EnvEvent { Kind = "weather_fire", X = t.X, Y = t.Y });
            }
            foreach (var t in walkable)
            {
                if (t.Field?.El == "fire") t.Field.Turns = Math.Min(5, t.Field.Turns + 1);
            }
            events.Add(new EnvEvent { Kind = "weather", Text = ignited.Count > 0 ? "Палящая жара воспламенила сухие участки поля!" : "Жара усиливает и продлевает огонь на поле." });
        }
        else if (current == "fog")
        {
            var candidates = walkable.Where(t => t.Field == null).ToList();
            var picked = PickRandom(candidates, 1);
            if (picked.Count > 0)
            {
                var center = picked[0];
                foreach (var t in TilesInRadius(center.X, center.Y, 1))
                {
                    if (CanWalk(t.X, t.Y) && t.Field == null)
                    {
                        SetField(t, Physics.MakeField("water", 3, 1, new FieldFlags { Obscure = true }));
                    }
                }
                events.Add(new EnvEvent { Kind = "weather_fog", X = center.X, Y = center.Y });
            }
            events.Add(new EnvEvent { Kind = "weather", Text = "Густой туман опустился на часть поля, скрывая обзор." });
        }
        else if (current == "snow")
        {
            var wet = walkable.Where(t => t.Tile == TILES["WATER"] || (t.Field?.El == "water" && t.Field.Obscure != true)).ToList();
            var pool = wet.Count > 0 ? wet : walkable.Where(t => t.Field == null).ToList();
            var frozen = PickRandom(pool, 2);
            foreach (var t in frozen)
            {
                SetField(t, Physics.MakeField("ice", 3, 1));
                foreach (var a in ActorsAt(t.X, t.Y))
                {
                    if (!a.IsDead) Physics.ApplyStatus(a, "slow", 1, 2);
                }
                events.Add(new EnvEvent { Kind = "weather_ice", X = t.X, Y = t.Y });
            }
            events.Add(new EnvEvent { Kind = "weather", Text = "Снег и мороз сковывают клетки ледяной коркой." });
        }

        return new WeatherTickResult { Weather = Weather, NextWeather = NextWeather, Wind = Wind, Events = events };
    }

    public List<Cell> TickFields()
    {
        var decayed = new List<Cell>();
        foreach (var a in Actors)
        {
            if (a.IsDead) continue;
            var t = Get(a.X, a.Y);
            var f = t?.Field;
            if (f == null) continue;
            if (f.El == "fire" || f.El == "lava" || f.Lava)
            {
                int dmg = Math.Max(1, (int)Math.Round(2 * (a.Armor != 0 ? 0.5 : 1), MidpointRounding.AwayFromZero));
                a.TakeDamage(dmg, new DamageMeta { El = "fire", Source = "field", Name = f.Lava ? "Лава" : "Горящее поле" });
                if (!a.IsDead) Physics.ApplyStatus(a, "burn", 1, 1);
            }
            else if (f.El == "poison")
            {
                Physics.ApplyStatus(a, "poison", 1, 1);
            }
        }
        // 2) Живая среда: распространение стихий перед затуханием
        LastEnvEvents = PropagateFields();
        // 3) Спад полей и разрушаемых клеток
        foreach (var row in Tiles)
        {
            foreach (var t in row)
            {
                if (t.Field != null)
                {
                    t.Field.Turns -= 1;
                    if (t.Field.Turns <= 0) { t.Field = null; decayed.Add(t); }
                }
                if (t.Flash > 0) t.Flash -= 0.05;
            }
        }
        return decayed;
    }

    public static double MeshTop(Cell t)
    {
        if (t == null || t.Destroyed) return Scale.FLOOR_TOP_M;
        var tile = t.Tile;
        if (tile == null) return Scale.FLOOR_TOP_M;
        if (tile.TopM != 0) return tile.TopM;
        if (tile.Solid) return Scale.STONE_TOP_M;
        return Scale.FLOOR_TOP_M;
    }

    public static double FootLift(Cell t)
    {
        if (t == null || t.Destroyed) return 0;
        var tile = t.Tile;
        if (tile?.Solid != true) return 0;
        if (tile.StandM != null) return tile.StandM.Value;
        return MeshTop(t);
    }

    public const double STONE_TOP = Scale.STONE_TOP_M;
}

public class WeatherTickResult
{
    public string Weather;
    public string NextWeather;
    public WindDir Wind;
    public List<EnvEvent> Events = new();
}

public class FieldFlags
{
    public bool Obscure;
    public bool FireBoost;
    public bool Slow;
    public string Dot;
    public bool Lava;
    public int Spread;
}
}
