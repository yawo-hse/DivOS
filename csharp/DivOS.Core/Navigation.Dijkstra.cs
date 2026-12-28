// ============================================================
// DivOS — навигация (partial): Дейкстра по решётке дискретизации
// ============================================================
namespace DivOS.Core
{
    using System;
    using System.Collections.Generic;

    public static partial class Navigation
    {
        /// <summary>Узел решётки проходим — см. NavDisc.NodeOpen (правило
        /// одинаково для всех решёток).</summary>

        /// <summary>Дейкстра по решётке дискретизации от точки стояния.
        /// Возвращает стоимости (метры) узлов ≤ бюджет; ключи — единицы решётки.</summary>
        public static Dictionary<(int Kx, int Ky), double> Dijkstra(World world, Actor self, double sfx, double sfy, double budget, NavDisc disc)
        {
            var cost = new Dictionary<(int Kx, int Ky), double>();
            var zOf = new Dictionary<(int Kx, int Ky), double>(); // высота поверхности узла (Z-домен ходьбы)
            int w = world.W, h = world.H;
            var (skx, sky) = disc.NearestNode(sfx, sfy, w, h);
            // Старт открыт ВСЕГДА: герой стоит в этой точке (посадка тела —
            // истина поверхности; ближайший узел решётки может попасть на
            // край тела пропа — это не делает позицию непроходимой).
            cost[(skx, sky)] = 0;
            zOf[(skx, sky)] = world.GroundZ(disc.BoardOf(skx), disc.BoardOf(sky));
            // Устойчивая куча (D, порядок вставки): порядок извлечения бит-в-бит
            // как у прежней очереди с линейным поиском минимума (StableMinHeap.cs),
            // но O(log фронта) вместо O(фронта) на извлечение.
            var queue = new StableMinHeap<(int Kx, int Ky)>();
            queue.Push(0, (skx, sky));
            while (queue.Count > 0)
            {
                var (cKx, cKy) = queue.Pop(out double cD);
                var cur = (D: cD, Kx: cKx, Ky: cKy);
                if (cur.D > cost[(cur.Kx, cur.Ky)] + 1e-9) continue;
                for (int dky = -1; dky <= 1; dky++)
                {
                    for (int dkx = -1; dkx <= 1; dkx++)
                    {
                        if (dkx == 0 && dky == 0) continue;
                        int nkx = cur.Kx + dkx, nky = cur.Ky + dky;
                        if (nkx < disc.KMin || nky < disc.KMin || nkx > disc.KMax(w) || nky > disc.KMax(h)) continue;
                        if (!disc.NodeOpen(world, nkx, nky, self)) continue;
                        // угловое правило: диагональ «через угол» запрещена —
                        // оба ортогональных партнёра должны быть открыты
                        if (dkx != 0 && dky != 0)
                        {
                            if (!disc.NodeOpen(world, cur.Kx + dkx, cur.Ky, self) || !disc.NodeOpen(world, cur.Kx, cur.Ky + dky, self)) continue;
                        }
                        // Этап B + реставрация (2026-12-24): верха ЛАЗАЕМЫХ
                        // объектов — узлы ходьбы (как до этапа B) с ЧЕСТНЫМ Z узла
                        // (GroundZ): «подойти и перелезть» одним ходом; проход «на
                        // уровне пола под телом» структурно невозможен (точки тела
                        // = крыша). Домен переходов = лазательный (ClimbDomainMax);
                        // глубже — climb/jump. Стены (не лазаемые) узлами не
                        // становятся — NodeOpen/CanStand.
                        double nz = world.GroundZ(disc.BoardOf(nkx), disc.BoardOf(nky));
                        if (Math.Abs(nz - zOf[(cur.Kx, cur.Ky)]) > ClimbDomainMax(self) + 1e-6) continue;
                        double nd = cur.D + disc.EdgeMeters(dkx != 0 && dky != 0);
                        if (nd > budget + 1e-9) continue;
                        if (!cost.TryGetValue((nkx, nky), out var old) || nd < old - 1e-9)
                        {
                            cost[(nkx, nky)] = nd;
                            zOf[(nkx, nky)] = nz;
                            queue.Push(nd, (nkx, nky));
                        }
                    }
                }
            }
            return cost;
        }
    }
}
