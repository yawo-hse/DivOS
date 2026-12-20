namespace DivOS.Core;

/// <summary>
/// Клетка поверхности (верх объекта или пол) с ценой достижения от позиции
/// актора — «вариант A» честной подсветки: градиент по АП + изолинии целых АП.
/// </summary>
public sealed class PlatformCell
{
    public int X; public int Y;
    /// <summary>Цена в АП: ходьба ≤MovePerAp метров = 1 АП (как DoMove), climb = 1 АП, jump = 1 АП.</summary>
    public double Ap;
    /// <summary>walk | climb | jump — каким действием клетка достигнута (gating рендера: jump показывается только в режиме прыжка).</summary>
    public string Mode;
}

/// <summary>
/// Дейсктра от позиции актора по «поверхностям»: узел = клетка с точкой стояния
/// (пол walkable или верх solid-тайла), рёбра:
///  - walk: 8-соседей с |dz| ≤ StepMaxM (диагональ — только если оба орто-соседа
///    совместимы, как угловое правило пола); метры копятся в текущий «шаг»,
///    переполнение MovePerAp открывает новый АП (двигатель: 1 АП = перемещение
///    в пределах зоны хода, Combat.MoveZoneMicro(budget = MovePerAp));
///  - climb: верх выше StepMaxM по порогам CanClimb (перчатки/неразрушаемость), 1 АП;
///  - jump: ImpulseAllows от точки узла на IsJumpLandingSurface, 1 АП
///    (вниз — «спрыгивание», кредит ImpulseCost; вверх — импульс ≤ MaxImpulseM).
/// Origin (клетка актора) в результат не входит.
/// </summary>
public static class PlatformZone
{
    /// <summary>Макс. перепад высот, проходимый обычным шагом (0.55: ниже порога лазания 0.7).</summary>
    public const double StepMaxM = 0.55;

    /// <summary>Точка стояния клетки: верх solid-тайла (FootLift) или 0 для пола. null — стоять нельзя.</summary>
    static double? SurfaceZ(World w, int x, int y, Actor self)
    {
        if (x < 0 || y < 0 || x >= w.W || y >= w.H) return null;
        var t = w.Get(x, y);
        if (t == null || t.Destroyed) return null;
        var occupant = w.ActorAt(x, y);
        if (occupant != null && (self == null || occupant.Id != self.Id)) return null; // чужой актёр занял клетку целиком
        if (t.Tile?.Solid == true)
        {
            var z = World.FootLift(t);
            return z > 0.01 ? z : null;
        }
        return w.CanWalk(x, y) ? 0 : null;
    }

    static bool DiagOk(World w, int x, int y, double z, int dx, int dy, Actor self)
    {
        // Угловое правило диагонали: оба орто-соседа совместимы по высоте шага.
        foreach (var (ox, oy) in new[] { (dx, 0), (0, dy) })
        {
            var sz = SurfaceZ(w, x + ox, y + oy, self);
            if (sz == null || Math.Abs(sz.Value - z) > StepMaxM + 1e-6) return false;
        }
        return true;
    }

    /// <summary>Цены достижения поверхностей. maxAp — верхняя граница расчёта (слои дальше не нужны рендеру).</summary>
    public static List<PlatformCell> Costs(World world, Actor actor, int maxAp)
    {
        var res = new List<PlatformCell>();
        if (world == null || actor == null || actor.IsDead || maxAp < 1) return res;
        double movePerAp = Math.Max(1, actor.MovePerAp);
        bool gloves = Combat.HasStickyGloves(actor);
        int radius = JumpReach.SearchRadiusCells;

        var best = new Dictionary<(int, int), (int Ap, double Used, string Mode)>();
        var pq = new PriorityQueue<(int X, int Y, double Z, int Ap, double Used), double>();

        var z0 = SurfaceZ(world, actor.X, actor.Y, actor) ?? actor.Z;
        best[(actor.X, actor.Y)] = (0, 0, "walk");
        pq.Enqueue((actor.X, actor.Y, z0, 0, 0), 0);

        while (pq.TryDequeue(out var node, out var prio))
        {
            var (x, y, z, ap, used) = node;
            if (best.TryGetValue((x, y), out var b) && (b.Ap != ap || Math.Abs(b.Used - used) > 1e-9)) continue; // устаревший узел

            // ---- walk: 8 соседей с совместимой высотой ----
            for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++)
            {
                if (dx == 0 && dy == 0) continue;
                int nx = x + dx, ny = y + dy;
                var nz = SurfaceZ(world, nx, ny, actor);
                if (nz == null || Math.Abs(nz.Value - z) > StepMaxM + 1e-6) continue;
                if (dx != 0 && dy != 0 && !DiagOk(world, x, y, z, dx, dy, actor)) continue;
                double m = (dx != 0 && dy != 0) ? Math.Sqrt(2) : 1.0;
                int nap = ap; double nused = used + m;
                if (nused > movePerAp + 1e-6)
                {
                    if (ap + 1 > maxAp) continue;
                    nap = ap + 1; nused = m;
                }
                Relax(best, pq, nx, ny, nz.Value, nap, nused, "walk");
            }

            // ---- climb UP (1 АП): верх выше шага, пороги как у CanClimb ----
            if (ap + 1 <= maxAp)
            {
                for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++)
                {
                    if (dx == 0 && dy == 0) continue;
                    int nx = x + dx, ny = y + dy;
                    var nz = SurfaceZ(world, nx, ny, actor);
                    if (nz == null) continue;
                    double dz = nz.Value - z;
                    if (dz <= StepMaxM + 1e-6) continue; // шаг, не лазание
                    if (!world.CanClimb(nx, ny, gloves)) continue;
                    Relax(best, pq, nx, ny, nz.Value, ap + 1, 0, "climb");
                }

                // ---- jump (1 АП): приземление на поверхность в импульсе ----
                double fx = x + 0.5, fy = y + 0.5;
                for (int ty = y - radius; ty <= y + radius; ty++) for (int tx = x - radius; tx <= x + radius; tx++)
                {
                    if (tx == x && ty == y) continue;
                    if (tx < 0 || ty < 0 || tx >= world.W || ty >= world.H) continue;
                    var nz = SurfaceZ(world, tx, ty, actor);
                    if (nz == null) continue;
                    if (!world.IsJumpLandingSurface(tx, ty)) continue;
                    var t = world.Get(tx, ty);
                    if (!JumpReach.ImpulseAllows(fx, fy, z, tx, ty, World.FootLift(t))) continue;
                    Relax(best, pq, tx, ty, nz.Value, ap + 1, 0, "jump");
                }
            }
        }

        foreach (var (key, val) in best)
        {
            if (key.Item1 == actor.X && key.Item2 == actor.Y) continue; // origin не цель
            res.Add(new PlatformCell { X = key.Item1, Y = key.Item2, Ap = val.Ap, Mode = val.Mode });
        }
        return res;
    }

    static void Relax(Dictionary<(int, int), (int Ap, double Used, string Mode)> best,
        PriorityQueue<(int X, int Y, double Z, int Ap, double Used), double> pq,
        int x, int y, double z, int ap, double used, string mode)
    {
        if (best.TryGetValue((x, y), out var b))
        {
            bool better = ap < b.Ap || (ap == b.Ap && used < b.Used - 1e-9);
            // При равной цене предпочитаем walk > climb > jump (gating рендера).
            bool equalSwap = ap == b.Ap && Math.Abs(used - b.Used) <= 1e-9
                && ModeRank(mode) < ModeRank(b.Mode);
            if (!better && !equalSwap) return;
        }
        best[(x, y)] = (ap, used, mode);
        pq.Enqueue((x, y, z, ap, used), ap * 1000 + used);
    }

    static int ModeRank(string mode) => mode switch { "walk" => 0, "climb" => 1, _ => 2 };
}
