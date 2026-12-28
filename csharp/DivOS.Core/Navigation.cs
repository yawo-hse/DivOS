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
//  - Core отдаёт в DTO диски и дырки; контур рисует клиент
//    (js/zoneOutline.js) как визуальный слой. Правило посадки — здесь
//    (FieldAllows/CanLand), вердикт клика — LandingRules.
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
    public static partial class Navigation
    {
        /// <summary>Запас дисков: покрытие углов клеток зоны (диагональ угла 0.471 от центра трети).</summary>
        public const double Pad = 0.85;

        /// <summary>Радиус «минус-дисков» препятствий (дырки контура).</summary>
        public const double HoleR = 0.62;

        /// <summary>Радиус кривизны, считающийся «прямой» в отладочных метриках.</summary>
        public const double StraightRadius = 60;

        static double DiskValue((double X, double Y, double R) d, double px, double py)
            => d.R - Math.Sqrt((px - d.X) * (px - d.X) + (py - d.Y) * (py - d.Y));

        static double MaxDiskValue(List<(double X, double Y, double R)> disks, double px, double py)
        {
            double m = double.NegativeInfinity;
            foreach (var d in disks)
            {
                double v = DiskValue(d, px, py);
                if (v > m) m = v;
            }
            return m;
        }

        static double PointDist(double ax, double ay, double bx, double by)
            => Math.Sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

        /// <summary>Домен переходов пол↔крыша в ходьбе (реставрация удобства
        /// 2026-12-24: «раньше можно было сразу подойти к стене и забраться»):
        /// лазательный порог CanClimb — 1.85 м без перчаток, 2.85 с перчатками.
        /// Верха лазаемых объектов — узлы ходьбы с честным Z точки («подойти и
        /// перелезть» одним ходом); глубже — climb/jump, отдельные действия.</summary>
        public static double ClimbDomainMax(Actor self) =>
            Combat.HasStickyGloves(self) ? World.CLIMB_GLOVES_MAX_TOP_M : World.CLIMB_NO_GLOVES_MAX_TOP_M;
    }
}
