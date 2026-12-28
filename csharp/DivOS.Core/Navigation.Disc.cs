// ============================================================
// DivOS — навигация (partial): дискретизация решётки узлов (NavDisc)
// ============================================================
namespace DivOS.Core
{
    using System;
    using System.Collections.Generic;
    using System.Linq;

    public static partial class Navigation
    {
        /// <summary>
        /// Дискретизация навигации (шаг 3 nav-refactor-plan, уровень 2 ТЗ
        /// docs/task-meters-primary.md): равномерная решётка узлов, N узлов на
        /// метр поля. Ключ узла (Kx, Ky) — целые единицы решётки; доска = K/N;
        /// клетка узла = floor(K/N) — совпадает с якорем точки floor(board).
        /// MICRO333 — историческая микро-сетка 3×3 (Mx = K+1), поведение
        /// бит-в-бит прежнее; DENSE025 — плотная решётка 0.25 м: тот же код
        /// Дейкстры, то же угловое правило, плавнее контур и точнее цена.
        /// Правила (CanLand/FieldAllows/дырки) от решётки не зависят — они
        /// на дисках и клетках. Переключение — World.SetNavDisc (bump NavVersion).
        /// </summary>
        public sealed class NavDisc
        {
            public static readonly NavDisc Micro333 = new NavDisc("micro333", 3);
            public static readonly NavDisc Dense025 = new NavDisc("dense025", 4);
            public static readonly List<NavDisc> All = new List<NavDisc> { Micro333, Dense025 };

            public readonly string Id;
            public readonly int N;

            NavDisc(string id, int n) { Id = id; N = n; }

            public static NavDisc ById(string id) =>
                All.FirstOrDefault(d => d.Id == id) ?? Micro333;

            /// <summary>Доска (метры поля) узла решётки K.</summary>
            public double BoardOf(int k) => k / (double)N;

            /// <summary>Клетка узла решётки: round(K/N) = World.CellOfBoard
            /// (тайл c = [c−½, c+½), единая сетка 2026-12-25; был floor —
            /// узлы у стен сдвигались на полклетки от меша). Для MICRO333 это
            /// MicroGrid.CellOfMicro(K+1) бит-в-бит; узел на границе тайла
            /// (бывает только при чётном N) принадлежит верхней клетке —
            /// как CellOfBoard (половина вверх).</summary>
            public int CellOf(int k) => (int)Math.Floor(k / (double)N + 0.5);

            /// <summary>Диапазон узлов по оси размера size: доски [−½, size−½)
            /// — ровно тайлы 0..size−1 (единая сетка).</summary>
            public int KMin => -(N / 2);
            public int KMax(int size) => size * N - 1 - N / 2;

            /// <summary>Ближайший узел решётки к точке поля. Кламп K ∈
            /// [KMin, KMax(size)] — узлы тайлов 0..size−1 (единая сетка).
            /// Округление Math.Round — для MICRO333 поведение бит-в-бит.</summary>
            public (int Kx, int Ky) NearestNode(double bx, double by, int w, int h)
            {
                int kx = Math.Max(KMin, Math.Min(KMax(w), (int)Math.Round(bx * N)));
                int ky = Math.Max(KMin, Math.Min(KMax(h), (int)Math.Round(by * N)));
                return (kx, ky);
            }

            /// <summary>Длина ребра решётки в метрах (ортогональ / диагональ).
            /// Форма УМНОЖЕНИЯ на (CELL_M/N) — как MicroGrid.EdgeMeters:
            /// бит-в-бит паритет с прежним алгоритмом (деление даёт иной
            /// последний бит при N=3, поймал паритет-тест).</summary>
            public double EdgeMeters(bool diagonal) => (diagonal ? Math.Sqrt(2) : 1.0) * (Scale.CELL_M / N);

            /// <summary>Узел проходим (ЭТАП B — точечный граф): поверхность в
            /// ТОЧКЕ существует (тело пропа — истина: осевший проп закрывает
            /// точки вне силуэта; без позы — клеточная правда), клетка-якорь
            /// ходабельна/лазабельна (своя клетка — exempt: герой стоит на
            /// стене), точка не занята телом другого актёра (враг — диск 0.35
            /// на своей высоте, союзник — клетка). Правило то же для любой
            /// решётки.</summary>
            public bool NodeOpen(World world, int kx, int ky, Actor self)
            {
                int cx = CellOf(kx), cy = CellOf(ky);
                var t = world.Get(cx, cy);
                if (t == null) return false;
                double bx = BoardOf(kx), by = BoardOf(ky);
                bool ownCell = cx == self.X && cy == self.Y;
                if (!ownCell && world.PropBodyBlocksPoint(bx, by)) return false;
                if (!ownCell && !world.CanStand(cx, cy, self)) return false;
                if (world.DebrisBlocks(bx, by, world.GroundZ(bx, by))) return false; // сага 1b: крупный обломок
                if (!LandingRules.BodyFree(world, bx, by, self)) return false;
                return true;
            }
        }
    }
}
