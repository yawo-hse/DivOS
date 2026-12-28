// ============================================================
// DivOS — мир (partial): поля, ветер, погода, тики
// ============================================================
using System;
using System.Linq;
using System.Collections.Generic;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public partial class World
{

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
}


public class WeatherTickResult { public string Weather; public string NextWeather; public WindDir Wind; public List<EnvEvent> Events = new(); }
public class FieldFlags { public bool Obscure; public bool FireBoost; public bool Slow; public string Dot; public bool Lava; public int Spread; }
}
