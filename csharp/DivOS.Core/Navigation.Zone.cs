// ============================================================
// DivOS — навигация (partial): зона хода, диски, дырки, посадка (MicroZone)
// ============================================================
namespace DivOS.Core
{
    using System;
    using System.Collections.Generic;

    public static partial class Navigation
    {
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

            /// <summary>Дырки поля (силуэты): стены, объекты, враги, недостижимые клетки.</summary>
            public List<ZoneHole> Holes = new List<ZoneHole>();

            /// <summary>Площадки прыжка (крыша ящика/бочки) — посадка поверх foot-hole.</summary>
            public List<ZoneHole> LandingPads = new List<ZoneHole>();

            /// <summary>Правило: внутри поля дисков И вне поля дырок
            /// (те же диски и дырки уходят в DTO для клиентского контура).</summary>
            public bool FieldAllows(double px, double py)
            {
                if (MaxDiskValue(Disks, px, py) <= 0) return false;
                // Посадка на площадку — любым диском, накрывшим точку: узел
                // решётки под центром площадки может быть закрыт телом пропа
                // (истина позы), диски крыши сидят на покрытых узлах рядом.
                foreach (var pad in LandingPads)
                    if (pad.InsideField(px, py) > 0) return true;
                foreach (var b in Holes)
                    if (b.InsideField(px, py) > 0) return false;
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
                        if (PointDist(di.X, di.Y, dj.X, dj.Y) + di.R <= dj.R + 1e-9) { covered = true; break; }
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
    }
}
