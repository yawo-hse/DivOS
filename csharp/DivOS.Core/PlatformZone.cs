// netstandard2.1 / C# 9: без file-scoped namespace и PriorityQueue.
using System;
using System.Collections.Generic;
using System.Linq;

namespace DivOS.Core
{
    /// <summary>
    /// Клетка поверхности (верх объекта или пол) с ценой достижения от позиции
    /// актора — «вариант A» честной подсветки: градиент по АП + уровни целых АП.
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
    ///  - walk: 8-соседей; ВВЕРХ только |dz| ≤ StepMaxM, ВНИЗ — любой перепад
    ///    (движок: сходить с объекта на пол — обычное перемещение, DoMove/CanLand);
    ///    диагональ — только если оба орто-соседа совместимы (угловое правило);
    ///    открытие шага = 1 АП, метры шага копятся до MovePerAp (двигатель:
    ///    1 АП = перемещение в пределах зоны хода, MoveZoneMicro(budget));
    ///  - climb: верх выше StepMaxM по порогам CanClimb (перчатки/неразрушаемость), 1 АП;
    ///  - jump: ImpulseAllows от точки узла на IsJumpLandingSurface, 1 АП
    ///    (вниз — «спрыгивание», кредит ImpulseCost; вверх — импульс ≤ MaxImpulseM).
    /// Origin (клетка актора) в результат не входит.
    /// </summary>
    public static class PlatformZone
    {
        /// <summary>Макс. перепад высот, проходимый обычным шагом (0.55: ниже порога лазания 0.7).</summary>
        public const double StepMaxM = 0.55;

        private sealed class Node
        {
            public int X, Y, Ap; public double Z, Used; public string Mode;
        }

        /// <summary>Точка стояния клетки: КРЫША ЖИВОГО ПРОПА (поза из JS-физики,
        /// ≥25% накрытия — непрерывное стояние: ходьба по всему ящику плоская,
        /// сход на пол — шагом вниз, возврат — прыжок), верх solid-тайла
        /// (FootLift) или рельеф. null — стоять нельзя.</summary>
        static double? SurfaceZ(World w, int x, int y, Actor self)
        {
            if (x < 0 || y < 0 || x >= w.W || y >= w.H) return null;
            var t = w.Get(x, y);
            if (t == null || t.Destroyed) return null;
            var occupant = w.ActorAt(x, y);
            if (occupant != null && (self == null || occupant.Id != self.Id)) return null; // чужой актёр занял клетку целиком
            var propRoof = w.PropRoofZ(t); // живой проп накрывает клетку → стой на его крыше
            if (propRoof != null) return propRoof;
            if (t.Tile != null && t.Tile.Solid == true)
            {
                var z = World.FootLift(t);
                return z > 0.01 ? z : (double?)null;
            }
            // Пол с рельефом: поверхность = ElevM (холмы/ямы); плоский пол = 0.
            return w.CanWalk(x, y) ? t.ElevM : (double?)null;
        }

        static bool DiagOk(World w, int x, int y, double z, int dx, int dy, Actor self)
        {
            // Угловое правило диагонали: оба орто-соседа совместимы по высоте шага.
            foreach (var d in new[] { new[] { dx, 0 }, new[] { 0, dy } })
            {
                var sz = SurfaceZ(w, x + d[0], y + d[1], self);
                if (sz == null || Math.Abs(sz.Value - z) > StepMaxM + 1e-6) return false;
            }
            return true;
        }

        /// <summary>Цены достижения поверхностей. maxAp — верхняя граница расчёта (слои дальше не нужны рендеру).</summary>
        public static List<PlatformCell> Costs(World world, Actor actor, int maxAp)
        {
            var res = new List<PlatformCell>();
            if (world == null || actor == null || actor.IsDead || maxAp < 1) return res;
            double movePerAp = Math.Max(actor.Crouched ? 0.5 : 1, actor.MoveBudgetM);
            bool gloves = Combat.HasStickyGloves(actor);
            int radius = JumpReach.SearchRadiusCells;

            var best = new Dictionary<long, Node>(); // ключ (x << 16) | y
            var open = new List<Node>();             // списочная Дейсктра: граф мал (клетки × слои)

            double z0 = SurfaceZ(world, actor.X, actor.Y, actor) ?? actor.Z;
            var origin = new Node { X = actor.X, Y = actor.Y, Z = z0, Ap = 0, Used = 0, Mode = "walk" };
            best[Key(actor.X, actor.Y)] = origin;
            open.Add(origin);

            // Страховка: списочная Дейкстра обязана завершиться; лимит —
            // защита от «иногда падает» при будущих правках Relax-логики.
            int guard = world.W * world.H * 8 + 4096;
            while (open.Count > 0 && guard-- > 0)
            {
                // Минимум по (АП, метры текущего шага).
                int mi = 0;
                for (int i = 1; i < open.Count; i++)
                {
                    var a = open[i]; var b = open[mi];
                    if (a.Ap < b.Ap || (a.Ap == b.Ap && a.Used < b.Used)) mi = i;
                }
                var node = open[mi];
                open[mi] = open[open.Count - 1]; open.RemoveAt(open.Count - 1);

                int x = node.X, y = node.Y; double z = node.Z; int ap = node.Ap; double used = node.Used;
                if (ap > maxAp) continue;

                // ---- walk: 8 соседей. Шаг = |Δz| ≤ StepMaxM (вверх И вниз):
                // уступ глубже шага — это climb 1 АП (контракт m153: спуск по
                // уступу не дешевле подъёма), иначе спуск с обрыва делал зону
                // «всей картой» и контур доступности уходил к стенам.
                // Шаг всегда стоит АП: used==0 — неоплаченный первый шаг,
                // переполнение — новый АП.
                for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++)
                {
                    if (dx == 0 && dy == 0) continue;
                    int nx = x + dx, ny = y + dy;
                    var nzS = SurfaceZ(world, nx, ny, actor);
                    if (nzS == null) continue;
                    double nz = nzS.Value;
                    if (Math.Abs(nz - z) > StepMaxM + 1e-6) continue; // шаг больше перепада — climb/jump
                    if (dx != 0 && dy != 0 && !DiagOk(world, x, y, z, dx, dy, actor)) continue;
                    double m = (dx != 0 && dy != 0) ? Math.Sqrt(2) : 1.0;
                    int nap; double nused;
                    if (used <= 1e-9) { nap = ap + 1; nused = m; }          // открытие шага = 1 АП
                    else if (used + m <= movePerAp + 1e-6) { nap = ap; nused = used + m; }
                    else { nap = ap + 1; nused = m; }                        // новый шаг движения
                    if (nap > maxAp) continue;
                    Relax(best, open, nx, ny, nz, nap, nused, "walk");
                }

                // ---- climb UP (1 АП): верх выше шага, пороги как у CanClimb ----
                if (ap + 1 <= maxAp)
                {
                    for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++)
                    {
                        if (dx == 0 && dy == 0) continue;
                        int nx = x + dx, ny = y + dy;
                        var nzS = SurfaceZ(world, nx, ny, actor);
                        if (nzS == null) continue;
                        double dz = nzS.Value - z;
                        if (Math.Abs(dz) <= StepMaxM + 1e-6) continue; // шаг (walk), не лазание
                        var tgt = world.Get(nx, ny);
                        if (dz > 0 && tgt.Tile != null && tgt.Tile.Solid == true)
                        {
                            if (!world.CanClimb(nx, ny, gloves)) continue;
                        }
                        else
                        {
                            // Уступ (обрыв/крутой холм) ВВЕРХ или ВНИЗ: до 1.85 м
                            // без перчаток, до 2.85 — с перчатками (как CanClimb).
                            double adz = Math.Abs(dz);
                            if (!(adz <= World.CLIMB_NO_GLOVES_MAX_TOP_M + 1e-6 || (gloves && adz <= 2.85 + 1e-6))) continue;
                        }
                        Relax(best, open, nx, ny, nzS.Value, ap + 1, 0, "climb");
                    }

                    // ---- jump (1 АП): приземление на поверхность в импульсе ----
                    double fx = x, fy = y; // центр тайла (единая сетка)
                    for (int ty = y - radius; ty <= y + radius; ty++) for (int tx = x - radius; tx <= x + radius; tx++)
                    {
                        if (tx == x && ty == y) continue;
                        if (tx < 0 || ty < 0 || tx >= world.W || ty >= world.H) continue;
                        var nzS = SurfaceZ(world, tx, ty, actor);
                        if (nzS == null) continue;
                        if (!world.IsJumpLandingSurface(tx, ty)) continue;
                        var t = world.Get(tx, ty);
                        if (!JumpReach.ImpulseAllows(fx, fy, z, tx, ty, World.FootLift(t))) continue;
                        Relax(best, open, tx, ty, nzS.Value, ap + 1, 0, "jump");
                    }
                }
            }

            foreach (var kv in best)
            {
                var n = kv.Value;
                if (n.X == actor.X && n.Y == actor.Y) continue; // origin не цель
                res.Add(new PlatformCell { X = n.X, Y = n.Y, Ap = n.Ap, Mode = n.Mode });
            }
            return res;
        }

        static long Key(int x, int y) { return ((long)x << 20) | (uint)y; }

        static void Relax(Dictionary<long, Node> best, List<Node> open, int x, int y, double z, int ap, double used, string mode)
        {
            if (best.TryGetValue(Key(x, y), out var b))
            {
                // Доминирование при равном АП: «оплаченный» шаг (used>0) сильнее
                // неоплаченного (used==0) — из оплаченного можно продолжить шаг
                // без нового АП; при одинаковом статусе — меньше метров лучше.
                bool aPaid = used > 1e-9, bPaid = b.Used > 1e-9;
                bool better = ap < b.Ap
                    || (ap == b.Ap && aPaid && !bPaid)
                    || (ap == b.Ap && aPaid == bPaid && used < b.Used - 1e-9);
                // При равной цене предпочитаем walk > climb > jump (gating рендера).
                bool equalSwap = ap == b.Ap && Math.Abs(used - b.Used) <= 1e-9
                    && ModeRank(mode) < ModeRank(b.Mode);
                if (!better && !equalSwap) return;
                open.Remove(b);
            }
            var n = new Node { X = x, Y = y, Z = z, Ap = ap, Used = used, Mode = mode };
            best[Key(x, y)] = n;
            open.Add(n);
        }

        static int ModeRank(string mode) { return mode == "walk" ? 0 : (mode == "climb" ? 1 : 2); }
    }
}
