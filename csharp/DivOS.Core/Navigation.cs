// =============================================================
// DivOS — навигация уровня 3.0: микро-граф 3×3 + метры пути.
//
// Единый источник навигации (решение docs/development.md: C#-first).
// Узлы — микро-сетка 3×3 внутри каждой клетки (mx ∈ [1..3W], my ∈ [1..3H],
// позиция на поле board = (m−1)/3). Вес ребра — евклид в метрах
// (1/3 м по ортогонали, √2/3 по диагонали, с угловым правилом — диагональ
// «через угол» запрещена). Старт — дробная точка стояния героя.
//
// Зона хода = результат Дейкстры по МЕТРАМ ПУТИ:
//  - диски (центр — узел микро-сетки, радиус = бюджет − стоимость + Pad)
//    — общий источник ПРАВИЛА (FieldAllows) и ВИЗУАЛА (контур-полигон);
//  - прыжковые клетки — отдельными дисками;
//  - препятствия (стены/враги) — «минус-диски» → дырки контура;
//  - контур строится ЗДЕСЬ (marching squares + открытие + сглаживание
//    Чайкина) и отдаётся в UI готовыми замкнутыми полилиниями (в координатах
//    поля). Рендер только рисует ленту — правило = визуал по построению.
//
// Заклинания (гибрид): точка каста уже дробная (fx/fy → метры); формы
// переводятся на микро-сетку отдельным шагом, не ломая этот API.
// =============================================================

namespace DivOS.Core
{
    using System;
    using System.Collections.Generic;
    using System.Linq;

    /// <summary>Навигация по микро-графу 3×3 с метражом пути.</summary>
    public static class Navigation
    {
        /// <summary>Запас дисков: покрытие углов клеток зоны (диагональ угла 0.471 от центра трети).</summary>
        public const double Pad = 0.85;

        /// <summary>Радиус «минус-дисков» препятствий (дырки контура).</summary>
        public const double HoleR = 0.62;

        /// <summary>Шаг поля для изолинии (метры на поле).</summary>
        public const double Step = 0.06;

        /// <summary>Мягкость минимума (log-sum-exp).</summary>
        public const double Kappa = 0.12;

        /// <summary>Радиус кривизны, считающийся «прямой» в отладочных метриках.</summary>
        public const double StraightRadius = 60;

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

        /// <summary>Зона хода: правило и визуал из одного набора дисков.</summary>
        public sealed class MicroZone
        {
            /// <summary>"circle" (открытая площадка) или "poly" (есть препятствия).</summary>
            public string Type;

            /// <summary>Центр и радиус для circle; Budget — метры за 1 AP.</summary>
            public double Cx, Cy, R, Budget;

            /// <summary>Дискретизация зоны (решётка узлов Cost).</summary>
            public NavDisc Disc;

            /// <summary>Стоимость пути в метрах до узлов решётки дискретизации:
            /// ключ — единицы решётки (K; доска = Disc.BoardOf(K)), узлы ≤ бюджет.</summary>
            public Dictionary<(int Kx, int Ky), double> Cost = new Dictionary<(int Kx, int Ky), double>();

            /// <summary>Доска узла зоны (метры поля) по ключу решётки.</summary>
            public (double X, double Y) NodeBoard((int Kx, int Ky) k) =>
                (Disc.BoardOf(k.Kx), Disc.BoardOf(k.Ky));

            /// <summary>Диски зоны: центр = узел микро-сетки (координаты поля), R = бюджет − стоимость + Pad.</summary>
            public List<(double X, double Y, double R)> Disks = new List<(double X, double Y, double R)>();

            /// <summary>Прыжковые клетки (Chebyshev 1..2, CanEnter('jump')).</summary>
            public List<(int X, int Y)> JumpCells = new List<(int X, int Y)>();

            /// <summary>Достижимые площадки лазания (ящики/низкие стены).</summary>
            public List<(int X, int Y)> ClimbCells = new List<(int X, int Y)>();

            /// <summary>Контур зоны: замкнутые полилинии в координатах поля (внешний контур + дырки).</summary>
            public List<List<(double X, double Y)>> Loops = new List<List<(double X, double Y)>>();

            /// <summary>Контур построен (для circle — всегда true, строить нечего;
            /// для poly — после BuildOutline). Мир достраивает лениво при withLoops.</summary>
            public bool LoopsBuilt;

            /// <summary>Дырки поля (силуэты): стены, объекты, враги, недостижимые клетки.</summary>
            public List<ZoneHole> Holes = new List<ZoneHole>();

            /// <summary>Площадки прыжка (крыша ящика/бочки) — посадка поверх foot-hole.</summary>
            public List<ZoneHole> LandingPads = new List<ZoneHole>();

            /// <summary>Правило = визуал: внутри поля дисков И вне поля дырок
            /// (те же дырки, по которым построен контур).</summary>
            public bool FieldAllows(double px, double py)
            {
                double m = double.NegativeInfinity;
                foreach (var d in Disks)
                {
                    double v = d.R - Math.Sqrt((px - d.X) * (px - d.X) + (py - d.Y) * (py - d.Y));
                    if (v > m) m = v;
                }
                if (m <= 0) return false;
                foreach (var pad in LandingPads)
                {
                    if (pad.InsideField(px, py) <= 0) continue; // точка не на площадке
                    // Посадка на площадку — любым диском, накрывшим точку: узел
                    // решётки под центром площадки может быть закрыт телом пропа
                    // (истина позы), диски крыши сидят на покрытых узлах рядом.
                    foreach (var d in Disks)
                    {
                        if (d.R - Math.Sqrt((px - d.X) * (px - d.X) + (py - d.Y) * (py - d.Y)) > 0)
                            return true;
                    }
                }
                foreach (var b in Holes)
                {
                    if (b.InsideField(px, py) > 0) return false;
                }
                return true;
            }

            /// <summary>Точка в зоне (для circle — евклид; для poly — поле дисков).</summary>
            public bool PointInZone(double px, double py)
            {
                if (Type == "circle") return Math.Sqrt((px - Cx) * (px - Cx) + (py - Cy) * (py - Cy)) <= R + 1e-6;
                return FieldAllows(px, py);
            }

            /// <summary>
            /// Единственное правило ПОСАДКИ ПЕШКОМ (шаг 1 плана + этап B):
            /// точка внутри поля зоны (того же, что нарисован), поверхность в
            /// точке существует (тело пропа — истина: силуэт осевшего пропа
            /// закрывает «воздух»), точка не занята телом другого актёра
            /// (враг — диск 0.35 на своей высоте — угол его клетки честно
            /// доступен; союзник — клетка) И точка в Z-домене ходьбы
            /// (|Δz| ≤ StepMaxM от точки стояния: крыша ящика/пол за доменом —
            /// climb/jump, отдельные действия). Площадки прыжка в контуре —
            /// аффорданс прыжка (режим J), не обещание пешей посадки.
            /// </summary>
            public bool CanLand(double px, double py, World world, Actor self)
            {
                // Условия и причина отказа — LandingRules.Check (единая точка).
                return LandingRules.Check(this, px, py, world, self) == LandReject.Ok;
            }

            /// <summary>
            /// Диски без полностью покрытых другими (объединение РАВНО полному
            /// набору). Вложенность di ⊆ dj ⇔ |ci − cj| + Ri ≤ Rj — только такой
            /// диск лишний. (До 2026-12 условие было «dj больше» — терялись
            /// меньшие диски ВНЕ большего: прыжковые диски при малом бюджете,
            /// статус «slow» — правило их разрешало, контур клиента — нет.)
            /// Для DTO и клиентского контура (js/zoneOutline.js): внутренние
            /// диски зоны — большинство, payload и растр клиента меньше в разы.
            /// FieldAllows считает по полному набору; объединение то же.
            /// Порядок: по убыванию R (равные — по индексу); диск сверяется
            /// только с уже оставленными — вложенность транзитивна, а равные
            /// диски сохраняются один раз (первый по индексу). Результат — в
            /// исходном порядке индексов.
            /// </summary>
            List<(double X, double Y, double R)> _pruned;
            public List<(double X, double Y, double R)> PrunedDisks()
            {
                if (_pruned != null) return _pruned;
                var order = new List<int>(Disks.Count);
                for (int i = 0; i < Disks.Count; i++) order.Add(i);
                order.Sort((a, b) => { int c = Disks[b].R.CompareTo(Disks[a].R); return c != 0 ? c : a.CompareTo(b); });
                var kept = new List<int>();
                foreach (int i in order)
                {
                    var di = Disks[i];
                    bool covered = false;
                    foreach (int j in kept)
                    {
                        var dj = Disks[j];
                        double dist = Math.Sqrt((di.X - dj.X) * (di.X - dj.X) + (di.Y - dj.Y) * (di.Y - dj.Y));
                        if (dist + di.R <= dj.R + 1e-9) { covered = true; break; }
                    }
                    if (!covered) kept.Add(i);
                }
                kept.Sort();
                var result = new List<(double X, double Y, double R)>(kept.Count);
                foreach (int i in kept) result.Add(Disks[i]);
                _pruned = result;
                return result;
            }
        }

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

        /// <summary>Домен переходов пол↔крыша в ходьбе (реставрация удобства
        /// 2026-12-24: «раньше можно было сразу подойти к стене и забраться»):
        /// лазательный порог CanClimb — 1.85 м без перчаток, 2.85 с перчатками.
        /// Верха лазаемых объектов — узлы ходьбы с честным Z точки («подойти и
        /// перелезть» одним ходом); глубже — climb/jump, отдельные действия.</summary>
        public static double ClimbDomainMax(Actor self) =>
            Combat.HasStickyGloves(self) ? World.CLIMB_GLOVES_MAX_TOP_M : World.CLIMB_NO_GLOVES_MAX_TOP_M;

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
            var zone = world.MoveZoneMicro(sx, sy, self.MoveBudgetM, self, withLoops: false);
            double cur = Math.Sqrt((sx - tfx) * (sx - tfx) + (sy - tfy) * (sy - tfy));
            (double Fx, double Fy)? bestReach = null, bestNear = null;
            double reachCost = double.MaxValue, nearD = cur - minGain, nearCost = double.MaxValue;
            foreach (var kv in zone.Cost)
            {
                var (px, py) = zone.NodeBoard(kv.Key);
                double d = Math.Sqrt((px - tfx) * (px - tfx) + (py - tfy) * (py - tfy));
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

        /// <summary>Зона хода по метрам пути от точки стояния.
        /// withLoops=false — без полигона (быстрая валидация клика).
        /// disc=null — дискретизация мира (World.NavDisc).</summary>
        public static MicroZone BuildZone(World world, Actor self, double sfx, double sfy, double budget, bool withLoops = true, NavDisc disc = null)
        {
            disc ??= world.NavDisc;
            var z = new MicroZone { Budget = budget, Cx = sfx, Cy = sfy, Disc = disc };
            int w = world.W, h = world.H;
            // Дейкстра с запасом Pad: нужно знать достижимость клеток в кольце
            // (budget, budget+Pad] — диски огибающей достают именно туда, и без
            // slack эти клетки казались бы «недостижимыми» дырками в открытом
            // поле. Cost — только узлы в пределах бюджета.
            var slack = Dijkstra(world, self, sfx, sfy, budget + Pad + 0.3, disc); // +0.3: узел решётки может быть на ~0.24 дальше клетки
            z.Cost = slack.Where(kv => kv.Value <= budget)
                .ToDictionary(kv => kv.Key, kv => kv.Value);
            z.R = budget + 0.72;

            // прыжковые клетки (Chebyshev 1..2, CanEnter('jump')) — как раньше
            for (int y = 0; y < h; y++)
            {
                for (int x = 0; x < w; x++)
                {
                    int d = Math.Max(Math.Abs(x - World.CellOfBoard(sfx)), Math.Abs(y - World.CellOfBoard(sfy)));
                    if (d < 1 || d > World.JUMP_REACH) continue;
                    if (!world.CanEnter(x, y, "jump")) continue;
                    z.JumpCells.Add((x, y));
                }
            }

            // Якорные клетки достижимых узлов + прыжковые — НЕ дырки.
            var anchors = new HashSet<(int X, int Y)>();
            foreach (var kv in slack) anchors.Add((disc.CellOf(kv.Key.Kx), disc.CellOf(kv.Key.Ky)));
            var jumpSet = new HashSet<(int X, int Y)>(z.JumpCells);
            // Квад/площадка лазания — только на клетках, куда клик реально
            // пускает: центр клетки накрыт диском зоны (budget − cost + Pad,
            // то же правило, что PointInZone/LandingRules) или клетка соседняя
            // герою (прямой клик DoClimb, hop == 1). Якоря slack (budget + Pad
            // + 0.3) давали 1–2 лишних квада за границей бюджета: клик по ним
            // отклонялся «Слишком далеко».
            bool gloves = Combat.HasStickyGloves(self);
            bool NearReachable(int x, int y)
            {
                if (Math.Max(Math.Abs(x - self.X), Math.Abs(y - self.Y)) <= 1) return true;
                foreach (var kv in z.Cost)
                {
                    double dx = x - disc.BoardOf(kv.Key.Kx);
                    double dy = y - disc.BoardOf(kv.Key.Ky);
                    double r = budget - kv.Value + Pad;
                    if (dx * dx + dy * dy < r * r) return true;
                }
                return false;
            }

            // Препятствия: стены/пустота/враги (герой — не дырка: он ходит внутри зоны)
            var holes = new List<ZoneHole>();
            int minX = Math.Max(0, (int)Math.Floor(sfx - budget - 1)), maxX = Math.Min(w - 1, (int)Math.Ceiling(sfx + budget + 1));
            int minY = Math.Max(0, (int)Math.Floor(sfy - budget - 1)), maxY = Math.Min(h - 1, (int)Math.Ceiling(sfy + budget + 1));
            bool circle = true;
            for (int by = minY; by <= maxY; by++) // полный скан: дырки нужны ВСЕ, выход по circle=false рано обрывал сбор
            {
                for (int bx = minX; bx <= maxX; bx++)
                {
                    var t = world.Get(bx, by);
                    var occ = world.ActorAt(bx, by);
                    bool blocked = t == null || !world.CanStand(bx, by, self) || (occ != null && !ReferenceEquals(occ, self));
                    // Центр тайла на поле — целое (bx, by): туда же cellPos ставит
                    // меш и центральный микро-узел. (bx+0.5, by+0.5) — угол тайла,
                    // из-за него вырез уезжал от модели на полклетки.
                    bool enemy = occ != null && !ReferenceEquals(occ, self);
                    double eu = Math.Sqrt((bx - sfx) * (bx - sfx) + (by - sfy) * (by - sfy));
                    if (!blocked)
                    {
                        // Достижимая площадка лазания (этап B): дырка у основания
                        // (силуэт по ПОЗЕ тела — дырка следует за пропом), площадка
                        // наверху — как у прыжка (CanLand).
                        if (t.Tile != null && t.Tile.Solid == true && world.CanClimb(bx, by, gloves) && NearReachable(bx, by))
                        {
                            var pose = world.PropPoseOf(t.Oid);
                            holes.Add(pose != null ? ZoneHole.ForTileAt(t.Tile, pose.Fx, pose.Fy) : ZoneHole.ForCell(t, bx, by, false, false));
                            // Площадка — тоже по позе: дырка и площадка следуют за телом.
                            z.LandingPads.Add(pose != null ? ZoneHole.ForPlatformAt(t.Tile, pose.Fx, pose.Fy) : ZoneHole.ForPlatform(t.Tile, bx, by));
                            z.ClimbCells.Add((bx, by));
                            if (eu <= budget + 1.2) circle = false;
                            continue;
                        }
                        // Недостижимая (за стеной/за врагом) клетка ПОБЛИЗОСТИ —
                        // тоже дырка: иначе диски зоны «протекают» сквозь стены
                        // (клетки за стеной: евклид мал, пути нет). Клетки просто
                        // ЗА БЮДЖЕТОМ в открытом направлении дыркой не станут —
                        // дуга бюджета остаётся гладкой.
                        bool reachable = anchors.Contains((bx, by)) || jumpSet.Contains((bx, by));
                        // Порог = budget+Pad: диски огибающей достают максимум до
                        // budget+Pad (путь ≥ евклида), дальше клетка в любом
                        // случае вне зоны — дырка не нужна (иначе в открытом
                        // поле дальние клетки ложно ломали круг).
                        if (!reachable && eu <= budget + Pad)
                        {
                            holes.Add(ZoneHole.ForCell(t, bx, by, false, true));
                            circle = false;
                        }
                        continue;
                    }
                    // UI-001: враг — дырка-диск в ТОЧКЕ тела (World.PointOccupiedAt
                    // запрещает посадку именно там), а не в центре его клетки.
                    bool hostile = enemy && (self == null || !occ.IsFriendlyTo(self));
                    holes.Add(hostile ? ZoneHole.Circle(occ.PosFx, occ.PosFy, World.PointOccR) : ZoneHole.ForCell(t, bx, by, enemy, false));
                    if (eu <= budget + 1.2) circle = false;
                }
            }

            // Сага этап 1b: дырки крупных осевших обломков (правило = визуал).
            // Обломок НЕ в клетках — дырка в ТОЧКЕ тела: в высотном домене
            // старта (иначе крыша над обломком ложно вырезалась бы дыркой на
            // полу) и в радиусе зоны. Радиус = тело (не меньше 0.3 — мельче
            // шумовая петля, отсечётся фильтром контура). ДО circle-раннего
            // return: круг-зона с обломком обязана стать poly с дыркой.
            double startZ = world.GroundZ(sfx, sfy);
            foreach (var d in world.DebrisPoses)
            {
                if (d.Half < World.DebrisOccMinHalf) continue;
                // Порог = тот же, что в DebrisBlocks (шаговый домен): дырка
                // только если обломок блокирует УРОВЕНЬ СТАРТА — обломок на
                // крыше не вырезает пол под собой (правило = визуал бит-в-бит).
                if (Math.Abs((d.Roof - d.Half) - startZ) > World.PointOccZ + 1e-6) continue;
                double dist = Math.Sqrt((d.Fx - sfx) * (d.Fx - sfx) + (d.Fy - sfy) * (d.Fy - sfy));
                if (dist > budget + Pad + d.Half + 0.5) continue;
                holes.Add(ZoneHole.Circle(d.Fx, d.Fy, Math.Max(d.Half, 0.3)));
                circle = false;
            }

            // Режим circle в клиенте — кольцо с translate в (Cx,Cy), не контур карты.
            // С ящика/стены или при дробной микро-позиции вся подсветка «плывёт».
            var heroTile = world.Get(self.X, self.Y);
            if (heroTile?.Tile?.Solid == true) circle = false;
            else if (!world.CanWalk(self.X, self.Y)) circle = false;
            else if (self.Z > Scale.FLOOR_TOP_M + 0.12) circle = false;
            else if (Math.Abs(sfx - self.X) > 0.05 || Math.Abs(sfy - self.Y) > 0.05) circle = false;
            else if (z.ClimbCells.Count > 0) circle = false;

            if (circle)
            {
                // Открытая площадка: чистая окружность (правило = евклид от точки стояния)
                z.Type = "circle";
                z.Cx = self.X;
                z.Cy = self.Y;
                z.Disks.Add((sfx, sfy, budget + Pad));
                z.LoopsBuilt = true; // строить нечего
                return z;
            }

            z.Type = "poly";
            foreach (var kv in z.Cost)
            {
                double bx = disc.BoardOf(kv.Key.Kx), by = disc.BoardOf(kv.Key.Ky);
                z.Disks.Add((bx, by, budget - kv.Value + Pad));
            }
            // Прыжковые клетки дают только площадки (LandingPads) — НЕ круги
            // поля ходьбы (решение юзера 2026-12-25): круг r=Pad на каждой
            // прыжковой клетке пола при малом бюджете (slow) торчал за круги
            // пути — пешком дальше бюджета. Прыжок — режим J.
            foreach (var j in z.JumpCells)
            {
                var jt = world.Get(j.X, j.Y);
                if (jt?.Tile != null && jt.Tile.Jumpable)
                    z.LandingPads.Add(ZoneHole.ForPlatform(jt.Tile, j.X, j.Y));
            }
            z.Holes = holes;
            if (withLoops) { z.Loops = BuildOutline(z.Disks, holes, sfx, sfy); z.LoopsBuilt = true; }
            return z;
        }

        /// <summary>
        /// Контур поля дисков с дырками: F = softmin(огибающая дисков, −поле дырок);
        /// изолиния 0.5 бинаризованного+сглаженного поля (marching squares),
        /// сборка в замкнутые полилинии, фильтр выбросов, Chaikin ×2.
        /// Возвращает замкнутые полилинии в координатах поля.
        /// </summary>
        public static List<List<(double X, double Y)>> BuildOutline(List<(double X, double Y, double R)> disks, List<ZoneHole> holes, double sfx, double sfy)
        {
            var result = new List<List<(double X, double Y)>>();
            if (disks.Count == 0) return result;

            double minX = double.PositiveInfinity, minY = double.PositiveInfinity, maxX = double.NegativeInfinity, maxY = double.NegativeInfinity;
            foreach (var d in disks)
            {
                if (d.X - d.R - 1 < minX) minX = d.X - d.R - 1;
                if (d.Y - d.R - 1 < minY) minY = d.Y - d.R - 1;
                if (d.X + d.R + 1 > maxX) maxX = d.X + d.R + 1;
                if (d.Y + d.R + 1 > maxY) maxY = d.Y + d.R + 1;
            }
            int nx = (int)Math.Ceiling((maxX - minX) / Step) + 1;
            int ny = (int)Math.Ceiling((maxY - minY) / Step) + 1;

            // поле: огибающая дисков через мягкий минимум с полем дырок
            var F = new double[nx * ny];
            for (int iy = 0; iy < ny; iy++)
            {
                double py = minY + iy * Step;
                for (int ix = 0; ix < nx; ix++)
                {
                    double px = minX + ix * Step;
                    double m = double.NegativeInfinity;
                    foreach (var d in disks)
                    {
                        double v = d.R - Math.Sqrt((px - d.X) * (px - d.X) + (py - d.Y) * (py - d.Y));
                        if (v > m) m = v;
                    }
                    double hh = double.NegativeInfinity;
                    foreach (var b in holes)
                    {
                        double v = b.InsideField(px, py);
                        if (v > hh) hh = v;
                    }
                    // мягкий минимум: жёсткий min давал ровные долины → прямые хорды
                    double f = -Kappa * Math.Log(Math.Exp(-m / Kappa) + Math.Exp(hh / Kappa));
                    // микро-возмущение: ломает точную планарность (плоские хорды)
                    double wobble = 0.02 * Math.Sin(px * 7.31 + 1.7) * Math.Sin(py * 6.13 + 0.9);
                    F[iy * nx + ix] = f + wobble;
                }
            }

            // морфология: бинаризация → открытие (эрозия×2 + дилатация×2) → blur 3×3
            var IN = new byte[nx * ny];
            for (int i = 0; i < IN.Length; i++) IN[i] = F[i] > 0 ? (byte)1 : (byte)0;
            var er = new byte[nx * ny];
            var tmp = new byte[nx * ny];
            er = (byte[])IN.Clone();
            for (int pass = 0; pass < 2; pass++)
            {
                for (int iy = 0; iy < ny; iy++)
                {
                    for (int ix = 0; ix < nx; ix++)
                    {
                        int i = iy * nx + ix;
                        tmp[i] = (er[i] != 0
                            && (ix > 0 ? er[i - 1] : (byte)0) != 0 && (ix < nx - 1 ? er[i + 1] : (byte)0) != 0
                            && (iy > 0 ? er[i - nx] : (byte)0) != 0 && (iy < ny - 1 ? er[i + nx] : (byte)0) != 0) ? (byte)1 : (byte)0;
                    }
                }
                Array.Copy(tmp, er, tmp.Length);
            }
            for (int pass = 0; pass < 2; pass++)
            {
                for (int iy = 0; iy < ny; iy++)
                {
                    for (int ix = 0; ix < nx; ix++)
                    {
                        int i = iy * nx + ix;
                        tmp[i] = (er[i] != 0
                            || ((ix > 0 && er[i - 1] != 0) || (ix < nx - 1 && er[i + 1] != 0))
                            || ((iy > 0 && er[i - nx] != 0) || (iy < ny - 1 && er[i + nx] != 0))) ? (byte)1 : (byte)0;
                    }
                }
                Array.Copy(tmp, er, tmp.Length);
            }
            var F2 = new double[nx * ny];
            for (int iy = 0; iy < ny; iy++)
            {
                for (int ix = 0; ix < nx; ix++)
                {
                    double s = 0; int n = 0;
                    for (int oy = -1; oy <= 1; oy++)
                    {
                        int yy = iy + oy;
                        if (yy < 0 || yy >= ny) continue;
                        for (int ox = -1; ox <= 1; ox++)
                        {
                            int xx = ix + ox;
                            if (xx < 0 || xx >= nx) continue;
                            s += er[yy * nx + xx]; n++;
                        }
                    }
                    F2[iy * nx + ix] = s / n;
                }
            }

            // marching squares: сегменты изолинии 0.5 (седла — по знаку центра)
            var segs = new List<((double X, double Y) A, (double X, double Y) B)>();
            for (int iy = 0; iy < ny - 1; iy++)
            {
                for (int ix = 0; ix < nx - 1; ix++)
                {
                    double a = F2[iy * nx + ix], b = F2[iy * nx + ix + 1];
                    double c = F2[(iy + 1) * nx + ix + 1], d = F2[(iy + 1) * nx + ix];
                    int idx = (a > 0.5 ? 1 : 0) | (b > 0.5 ? 2 : 0) | (c > 0.5 ? 4 : 0) | (d > 0.5 ? 8 : 0);
                    if (idx == 0 || idx == 15) continue;
                    double x0 = minX + ix * Step, y0 = minY + iy * Step;
                    var top = (x0 + Step * ((a - 0.5) / (a - b)), y0);
                    var right = (x0 + Step, y0 + Step * ((b - 0.5) / (b - c)));
                    var bottom = (x0 + Step * ((d - 0.5) / (d - c)), y0 + Step);
                    var left = (x0, y0 + Step * ((a - 0.5) / (a - d)));
                    void Add((double X, double Y) p, (double X, double Y) q) => segs.Add((p, q));
                    bool centerIn = (a + b + c + d) / 4 > 0.5;
                    switch (idx)
                    {
                        case 1: case 14: Add(left, top); break;
                        case 2: case 13: Add(top, right); break;
                        case 3: case 12: Add(left, right); break;
                        case 4: case 11: Add(right, bottom); break;
                        case 6: case 9: Add(top, bottom); break;
                        case 7: case 8: Add(left, bottom); break;
                        case 5: if (centerIn) { Add(top, right); Add(left, bottom); } else { Add(left, top); Add(right, bottom); } break;
                        case 10: if (centerIn) { Add(left, top); Add(right, bottom); } else { Add(top, right); Add(left, bottom); } break;
                    }
                }
            }

            // сборка в замкнутые полилинии (сегменты произвольно ориентированы)
            string Key((double X, double Y) p) => $"{p.X.ToString("0.####", System.Globalization.CultureInfo.InvariantCulture)},{p.Y.ToString("0.####", System.Globalization.CultureInfo.InvariantCulture)}";
            var starts = new Dictionary<string, List<int>>();
            var ends = new Dictionary<string, List<int>>();
            for (int si = 0; si < segs.Count; si++)
            {
                string kp = Key(segs[si].A), kq = Key(segs[si].B);
                if (!starts.TryGetValue(kp, out var la)) { la = new List<int>(); starts[kp] = la; }
                la.Add(si);
                if (!ends.TryGetValue(kq, out var lb)) { lb = new List<int>(); ends[kq] = lb; }
                lb.Add(si);
            }
            var used = new HashSet<int>();
            var loops = new List<List<(double X, double Y)>>();
            for (int si = 0; si < segs.Count; si++)
            {
                if (used.Contains(si)) continue;
                used.Add(si);
                string startKey = Key(segs[si].A);
                var poly = new List<(double X, double Y)> { segs[si].A, segs[si].B };
                bool closed = false;
                for (int g = 0; g < 30000; g++)
                {
                    string endKey = Key(poly[poly.Count - 1]);
                    if (poly.Count > 2 && endKey == startKey) { poly.RemoveAt(poly.Count - 1); closed = true; break; }
                    int nsi = -1;
                    (double X, double Y) pt = default;
                    if (starts.TryGetValue(endKey, out var lst))
                    {
                        foreach (var cand in lst) if (!used.Contains(cand)) { nsi = cand; pt = segs[cand].B; break; }
                    }
                    if (nsi < 0 && ends.TryGetValue(endKey, out var lst2))
                    {
                        foreach (var cand in lst2) if (!used.Contains(cand)) { nsi = cand; pt = segs[cand].A; break; }
                    }
                    if (nsi < 0) break;
                    used.Add(nsi);
                    poly.Add(pt);
                }
                if (closed && poly.Count >= 10)
                {
                    // шумовые петли (обрывки) — отбросить по bbox
                    double bx0 = double.PositiveInfinity, by0 = double.PositiveInfinity, bx1 = double.NegativeInfinity, by1 = double.NegativeInfinity;
                    foreach (var p in poly)
                    {
                        if (p.X < bx0) bx0 = p.X;
                        if (p.Y < by0) by0 = p.Y;
                        if (p.X > bx1) bx1 = p.X;
                        if (p.Y > by1) by1 = p.Y;
                    }
                    if (bx1 - bx0 > 0.25 || by1 - by0 > 0.25) loops.Add(poly);
                }
            }

            // фильтр выбросов: точки контура сидят на изолинии (F2 ≈ 0.5);
            // точки «спайков» сборки — глубоко внутри/снаружи
            double SampleF2(double px, double py)
            {
                double gx = (px - minX) / Step, gy = (py - minY) / Step;
                int ix = Math.Max(0, Math.Min(nx - 2, (int)gx));
                int iy = Math.Max(0, Math.Min(ny - 2, (int)gy));
                double fx = Math.Max(0, Math.Min(1, gx - ix)), fy = Math.Max(0, Math.Min(1, gy - iy));
                double a = F2[iy * nx + ix], b = F2[iy * nx + ix + 1];
                double c = F2[(iy + 1) * nx + ix + 1], d = F2[(iy + 1) * nx + ix];
                return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + d * (1 - fx) * fy + c * fx * fy;
            }
            var cleaned = new List<List<(double X, double Y)>>();
            foreach (var pts in loops)
            {
                var kept = new List<(double X, double Y)>();
                foreach (var p in pts)
                {
                    double v = SampleF2(p.X, p.Y);
                    if (v > 0.42 && v < 0.58) kept.Add(p);
                }
                cleaned.Add(kept.Count >= 10 ? kept : pts);
            }

            // Chaikin ×2 — скругления всех углов
            foreach (var pts in cleaned)
            {
                var cur = pts;
                for (int it = 0; it < 2; it++)
                {
                    var outPts = new List<(double X, double Y)>(cur.Count * 2);
                    for (int i = 0; i < cur.Count; i++)
                    {
                        var a = cur[i];
                        var b = cur[(i + 1) % cur.Count];
                        outPts.Add((a.X * 0.75 + b.X * 0.25, a.Y * 0.75 + b.Y * 0.25));
                        outPts.Add((a.X * 0.25 + b.X * 0.75, a.Y * 0.25 + b.Y * 0.75));
                    }
                    cur = outPts;
                }
                result.Add(cur);
            }
            return result;
        }
    }
}
