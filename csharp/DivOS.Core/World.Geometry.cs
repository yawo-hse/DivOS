// ============================================================
// DivOS — мир (partial): геометрия, формы, лучи, высоты
// ============================================================
using System;
using System.Linq;
using System.Collections.Generic;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public partial class World
{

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
}

}
