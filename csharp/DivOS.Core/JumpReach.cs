// ============================================================
// DivOS — дальность прыжка: бюджет импульса (горизонт + перепад высоты).
// Кеш целей пересчитывается лениво; сброс локально у сдвинувшихся клеток.
// ============================================================
using System;
using System.Collections.Generic;

namespace DivOS.Core
{

public static class JumpReach
{
    /// <summary>Максимальный «импульс» прыжка (условные метры работы). Настраивается в админке (TuneJump).</summary>
    public static double MaxImpulseM { get; private set; } = 3.05;
    /// <summary>Сменить импульс прыжка (админка); значения вне диапазона 1.5–6 срезаются.</summary>
    public static void SetMaxImpulse(double impulseM) { MaxImpulseM = Math.Clamp(impulseM, 1.5, 6.0); }

    /// <summary>Сколько импульса стоит 1 м по горизонтали.</summary>
    public const double HorizCostPerM = 1.0;

    /// <summary>Доп. импульс на каждый метр подъёма (против гравитации).</summary>
    public const double UpCostPerM = 1.45;

    /// <summary>Скидка импульса за каждый метр спуска.</summary>
    public const double DownCreditPerM = 0.55;

    /// <summary>Радиус пересчёта кеша вокруг сдвинутой клетки (Chebyshev).</summary>
    public const int InvalidateRadiusCells = 3;

    /// <summary>Окно перебора кандидатов: ceil(MaxImpulse) + запас на диагональ.</summary>
    public static int SearchRadiusCells => (int)Math.Ceiling(MaxImpulseM) + 2;

    public static double ImpulseCost(double horizM, double fromZ, double toZ)
    {
        double dz = toZ - fromZ;
        double up = Math.Max(0, dz);
        double down = Math.Max(0, -dz);
        return horizM * HorizCostPerM + up * UpCostPerM - down * DownCreditPerM;
    }

    public static double HorizMeters(double fromFx, double fromFy, int toCellX, int toCellY)
    {
        double tx = toCellX; // центр тайла (единая сетка)
        double ty = toCellY;
        return Math.Sqrt((tx - fromFx) * (tx - fromFx) + (ty - fromFy) * (ty - fromFy));
    }

    public static bool ImpulseAllows(double fromFx, double fromFy, double fromZ, int toX, int toY, double toZ)
    {
        if (toX == World.CellOfBoard(fromFx) && toY == World.CellOfBoard(fromFy)) return false;
        double h = HorizMeters(fromFx, fromFy, toX, toY);
        if (h < 0.35) return false;
        return ImpulseCost(h, fromZ, toZ) <= MaxImpulseM + 1e-6;
    }

    sealed class CacheEntry
    {
        public World World;
        public int MoveStamp;
        public double Fx, Fy, Z;
        public List<Point> Targets = new();
    }

    // Статический кеш делится между всеми мирами и (в тестах) между
    // параллельными xUnit-коллекциями: InvalidateNear перечисляет словарь,
    // Clear/Targets мутируют. Без гейта — InvalidOperationException
    // «Collection was modified» (flaky CI, PropImpactTests.Explosion_*).
    static readonly object _gate = new();

    static readonly Dictionary<int, CacheEntry> _byActorId = new();

    public static void Clear(World world)
    {
        lock (_gate) { _byActorId.Clear(); }
    }

    public static void InvalidateNear(World world, int cellX, int cellY)
    {
        if (world == null || cellX < -9999) { lock (_gate) { _byActorId.Clear(); } return; }
        int r = InvalidateRadiusCells + SearchRadiusCells;
        var drop = new List<int>();
        lock (_gate)
        {
            foreach (var kv in _byActorId)
            {
                var a = world.Actors.Find(x => x.Id == kv.Key);
                if (a == null) { drop.Add(kv.Key); continue; }
                int d = Math.Max(Math.Abs(a.X - cellX), Math.Abs(a.Y - cellY));
                if (d <= r) drop.Add(kv.Key);
            }
            foreach (var id in drop) _byActorId.Remove(id);
        }
    }

    public static double ArcPeakM(double horizM, double fromZ, double toZ)
    {
        double rise = Math.Max(0, toZ - fromZ);
        return Math.Max(0.45, 0.28 * horizM + rise * 0.42 + 0.55);
    }

    public static int JumpDurationMs(double horizM)
    {
        return (int)Math.Min(720, Math.Max(400, 340 + horizM * 150));
    }

    /// <summary>Параболическая дуга в board-метрах (много точек — не «шаг»).</summary>
    public static List<PointF> BuildArcPath(double fx0, double fy0, double z0, double fx1, double fy1, double z1, int steps = 16)
    {
        double horiz = Math.Sqrt((fx1 - fx0) * (fx1 - fx0) + (fy1 - fy0) * (fy1 - fy0));
        double peak = ArcPeakM(horiz, z0, z1);
        var list = new List<PointF>(steps + 1);
        for (int i = 0; i <= steps; i++)
        {
            double t = i / (double)steps;
            double te = t * t * (3 - 2 * t);
            double px = fx0 + (fx1 - fx0) * te;
            double py = fy0 + (fy1 - fy0) * te;
            double pz = z0 + (z1 - z0) * t + peak * 4 * t * (1 - t);
            list.Add(new PointF(px, py, pz));
        }
        return list;
    }

    /// <summary>Нельзя прыгать сквозь solid и чужих актёров по линии клеток.</summary>
    public static bool SegmentClear(World world, Actor actor, int toX, int toY)
    {
        if (world == null || actor == null) return false;
        int x0 = actor.X, y0 = actor.Y;
        if (x0 == toX && y0 == toY) return true;
        foreach (var c in world.LineTiles(x0, y0, toX, toY))
        {
            if (c.X == x0 && c.Y == y0) continue;
            if (c.X == toX && c.Y == toY) continue;
            if (world.IsSolid(c.X, c.Y)) return false;
            var occ = world.ActorAt(c.X, c.Y);
            if (occ != null && !ReferenceEquals(occ, actor)) return false;
        }
        return true;
    }

    public static bool CanJumpTo(World world, Actor actor, int x, int y)
    {
        if (world == null || actor == null) return false;
        var t = world.Get(x, y);
        if (t == null || t.Destroyed) return false;
        if (!world.IsJumpLandingSurface(x, y)) return false;
        var occ = world.ActorAt(x, y);
        if (occ != null && !ReferenceEquals(occ, actor) && !actor.IsFriendlyTo(occ)) return false;
        if (!SegmentClear(world, actor, x, y)) return false;
        double toZ = World.FootLift(t);
        return ImpulseAllows(actor.PosFx, actor.PosFy, actor.Z, x, y, toZ);
    }

    public static IReadOnlyList<Point> Targets(World world, Actor actor)
    {
        if (world == null || actor == null) return Array.Empty<Point>();
        lock (_gate) { if (TryGetCached(actor, out var cached)) return cached; }
        var built = ComputeTargets(world, actor); // тяжёлый перебор — вне гейта
        lock (_gate)
        {
            _byActorId[actor.Id] = new CacheEntry
            {
                World = world,
                MoveStamp = actor.MoveStamp,
                Fx = actor.PosFx,
                Fy = actor.PosFy,
                Z = actor.Z,
                Targets = built,
            };
        }
        return built;
    }

    static bool TryGetCached(Actor actor, out List<Point> targets)
    {
        targets = null;
        if (!_byActorId.TryGetValue(actor.Id, out var e)) return false;
        if (e.World != actor.World) return false; // ключ Id делится между мирами
        if (e.MoveStamp != actor.MoveStamp) return false;
        if (Math.Abs(e.Fx - actor.PosFx) > 1e-6 || Math.Abs(e.Fy - actor.PosFy) > 1e-6) return false;
        if (Math.Abs(e.Z - actor.Z) > 1e-6) return false;
        targets = e.Targets;
        return true;
    }

    static List<Point> ComputeTargets(World world, Actor actor)
    {
        var list = new List<Point>();
        int r = SearchRadiusCells;
        int cx = actor.X;
        int cy = actor.Y;
        for (int dy = -r; dy <= r; dy++)
        {
            for (int dx = -r; dx <= r; dx++)
            {
                int x = cx + dx;
                int y = cy + dy;
                if (CanJumpTo(world, actor, x, y)) list.Add(new Point(x, y));
            }
        }
        return list;
    }
}
}