// ============================================================
// DivOS — навигация (partial): ход ИИ к цели (PickMoveToward)
// ============================================================
namespace DivOS.Core
{
    using System;

    public static partial class Navigation
    {
        /// <summary>
        /// PR4: точка одного хода ИИ к цели (tfx, tfy) — по ТОЙ ЖЕ зоне, что у
        /// героя: бюджет MovePerAp метров, узлы Дейкстры, посадка — CanLand
        /// (LandingRules). Клетку другого актёра не занимаем (клеточная
        /// эксклюзивность ИИ, как у прежнего StepTowards).
        /// stopM > 0 (Reach дальнобойного, МЕТРЫ — PR10): если есть узлы, откуда
        /// до точки цели не дальше stopM (евклид), — из них самый дешёвый по пути (не
        /// лезть в упор); иначе — ближайший к цели (евклид), при равенстве —
        /// дешевле. Ход только если приближает хотя бы на minGain метров.
        /// null — хода нет (тупик, уже вплотную, всё занято).
        /// </summary>
        public static (double Fx, double Fy)? PickMoveToward(World world, Actor self, double tfx, double tfy, double stopM = 0, double minGain = 0.05)
        {
            var (sx, sy) = self.StandingBoard();
            var zone = world.MoveZoneMicro(sx, sy, self.MoveBudgetM, self);
            double cur = PointDist(sx, sy, tfx, tfy);
            (double Fx, double Fy)? bestReach = null, bestNear = null;
            double reachCost = double.MaxValue, nearD = cur - minGain, nearCost = double.MaxValue;
            foreach (var kv in zone.Cost)
            {
                var (px, py) = zone.NodeBoard(kv.Key);
                double d = PointDist(px, py, tfx, tfy);
                if (d > cur - minGain + 1e-9) continue; // не приближает
                int cx = World.CellOfBoard(px), cy = World.CellOfBoard(py);
                bool inReach = stopM > 0 && d <= stopM + 1e-9;
                bool better = inReach
                    ? kv.Value < reachCost - 1e-9
                    : d < nearD - 1e-9 || (Math.Abs(d - nearD) <= 1e-9 && kv.Value < nearCost);
                if (!better) continue;
                var occ = world.ActorAt(cx, cy);
                if (occ != null && !ReferenceEquals(occ, self)) continue;
                if (!zone.CanLand(px, py, world, self)) continue;
                if (inReach) { reachCost = kv.Value; bestReach = (px, py); }
                else { nearD = d; nearCost = kv.Value; bestNear = (px, py); }
            }
            return bestReach ?? bestNear;
        }
    }
}
