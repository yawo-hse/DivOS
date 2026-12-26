// ============================================================
// DivOS — видимость тела и дым (сага «Видимость и укрытия», PR A).
// ============================================================
// Решения юзера (docs/next-iteration.md, 2026-12-25): «как физичнее».
//  - Видимость тела V ∈ [0,1]: лучи из точки наблюдения (глаза стрелка или
//    центр взрыва) к 15 точкам тела цели — 5 высот (0.1…0.9 роста) × 3
//    смещения поперёк луча (−s, 0, +s внутри диска тела). V = среднее по
//    лучам: заблокированный даёт 0, дошедший — пропускание дыма T.
//    Следствие: актор ниже препятствия — V = 0 (не попасть); выше — V < 1
//    (низ тела закрыт — шанс ниже).
//  - Препятствие геометрии — то же правило, что Los v1: в точке сэмпла верх
//    клетки (World.FootLift) выше луча. Сетка — ВИЗУАЛЬНАЯ (Los.TopAt,
//    World.CellOfBoard: тайл c = [c−½, c+½), как меш). Один сэмпл-луч
//    глаза↔глаза ≡ Los.Clear (тест).
//  - Актёры ЗАСЛОНЯЮТ: тело — вертикальный цилиндр (BodyR, от стоп до
//    макушки). Первый заслон на луче запоминается (Blocker) — по решению
//    юзера промах летит в заслонившего (PR B).
//  - Дым (поле с Obscure) ослабляет луч: T = exp(−Σ плотность × путь) по
//    участкам луча внутри столба дыма (до SmokeTopM над полом клетки).
//    Плотность — Field.Density (м⁻¹; 0 → DefaultSmokeDensity), редеет с
//    оставшимися ходами: × min(1, Turns / SmokeFullTurns).
// Модуль только СЧИТАЕТ — геймплей (гейт, шанс, RNG) подключает PR B.
// ============================================================

namespace DivOS.Core
{
    using System;
    using System.Collections.Generic;

    public enum RayBlock { None, Terrain, Actor }

    /// <summary>Один сэмпл-луч видимости.</summary>
    public sealed class VisRay
    {
        public double Ax, Ay, Az, Bx, By, Bz;
        /// <summary>Что остановило луч (None — дошёл до точки тела).</summary>
        public RayBlock Block;
        /// <summary>Заслонивший актёр (Block == Actor).</summary>
        public Actor Blocker;
        /// <summary>Доля пути до преграды (1 — дошёл).</summary>
        public double BlockU = 1;
        /// <summary>Пропускание дыма на пройденном участке (0..1).</summary>
        public double Transmit = 1;
        /// <summary>Вклад луча в V: дошёл — Transmit, иначе 0.</summary>
        public double Value => Block == RayBlock.None ? Transmit : 0;
    }

    /// <summary>Итог видимости тела.</summary>
    public sealed class VisResult
    {
        /// <summary>Видимость с дымом, [0,1].</summary>
        public double V;
        /// <summary>Доля незаблокированных лучей (без учёта дыма).</summary>
        public double Geometric;
        public List<VisRay> Rays = new List<VisRay>();
        /// <summary>Хоть что-то видно (V выше порога шума).</summary>
        public bool Any => V > Visibility.MinVisible;
    }

    public static class Visibility
    {
        /// <summary>Высоты сэмплов тела — доли роста.</summary>
        public static readonly double[] HeightFractions = { 0.1, 0.3, 0.5, 0.7, 0.9 };
        /// <summary>Смещение боковых сэмплов поперёк луча (м), внутри диска тела.</summary>
        public const double SideOffsetM = 0.22;
        /// <summary>Радиус тела-цилиндра для заслона (м) — диск занятости актёра.</summary>
        public const double BodyR = 0.30;
        /// <summary>Высота столба дыма над полом клетки (м).</summary>
        public const double SmokeTopM = 2.5;
        /// <summary>Плотность дыма по умолчанию (м⁻¹): 1 м дыма → T ≈ 0.37.</summary>
        public const double DefaultSmokeDensity = 1.0;
        /// <summary>С этого числа оставшихся ходов дым считается полным.</summary>
        public const double SmokeFullTurns = 3;
        /// <summary>Порог «ничего не видно».</summary>
        public const double MinVisible = 0.02;

        /// <summary>Плотность дыма поля, м⁻¹ (0 — не дым).</summary>
        public static double SmokeDensity(Field f)
        {
            if (f == null || !f.Obscure || f.Turns <= 0) return 0;
            double d = f.Density > 0 ? f.Density : DefaultSmokeDensity;
            return d * Math.Min(1.0, f.Turns / SmokeFullTurns);
        }

        /// <summary>Видимость тела target из глаз наблюдателя.</summary>
        public static VisResult Body(World w, Actor viewer, Actor target) =>
            BodyFrom(w, viewer.PosFx, viewer.PosFy, Los.EyeZ(viewer), target, viewer);

        /// <summary>Видимость тела target из точки (ax, ay, az): глаза или центр
        /// взрыва. exclude — актёр-наблюдатель (не заслоняет сам себя).</summary>
        public static VisResult BodyFrom(World w, double ax, double ay, double az, Actor target, Actor exclude = null)
        {
            var res = new VisResult();
            double tx = target.PosFx, ty = target.PosFy, tz = target.Z;
            double h = Scale.ActorHeightM(target);
            double hx = tx - ax, hy = ty - ay, hl = Math.Sqrt(hx * hx + hy * hy);
            // перпендикуляр к горизонтальному направлению луча
            double nx = hl > 1e-9 ? -hy / hl : 1, ny = hl > 1e-9 ? hx / hl : 0;
            double sum = 0; int clear = 0;
            foreach (double fr in HeightFractions)
                for (int s = -1; s <= 1; s++)
                {
                    var r = Ray(w, ax, ay, az, tx + nx * SideOffsetM * s, ty + ny * SideOffsetM * s, tz + h * fr, exclude, target);
                    res.Rays.Add(r);
                    sum += r.Value;
                    if (r.Block == RayBlock.None) clear++;
                }
            res.V = sum / res.Rays.Count;
            res.Geometric = (double)clear / res.Rays.Count;
            return res;
        }

        /// <summary>Видимость точки (каст в точку на земле / в воздухе) из глаз.</summary>
        public static VisRay Point(World w, Actor viewer, double px, double py, double pz) =>
            Ray(w, viewer.PosFx, viewer.PosFy, Los.EyeZ(viewer), px, py, pz, viewer, null);

        /// <summary>Один луч A→B: геометрия (как Los.Clear), заслон актёрами,
        /// пропускание дыма. Концы луча не проверяются на геометрию.
        /// exclude/target — не заслоняют (наблюдатель и цель).</summary>
        public static VisRay Ray(World w, double ax, double ay, double az, double bx, double by, double bz, Actor exclude, Actor target)
        {
            var r = new VisRay { Ax = ax, Ay = ay, Az = az, Bx = bx, By = by, Bz = bz };
            double dx = bx - ax, dy = by - ay, dz = bz - az;
            double hlen = Math.Sqrt(dx * dx + dy * dy);
            double len3 = Math.Sqrt(hlen * hlen + dz * dz);

            // 1) Геометрия — сэмплы как у Los.Clear (шаг StepM, концы не проверяются).
            double uTerrain = double.PositiveInfinity;
            int steps = Math.Max(1, (int)Math.Ceiling(hlen / Los.StepM));
            if (hlen >= 1e-9)
                for (int i = 1; i < steps; i++)
                {
                    double u = (double)i / steps;
                    if (Los.TopAt(w, ax + dx * u, ay + dy * u) > az + dz * u + 1e-9) { uTerrain = u; break; }
                }

            // 2) Заслон актёрами — вход отрезка в цилиндр тела.
            double uActor = double.PositiveInfinity; Actor blocker = null;
            foreach (var a in w.Actors)
            {
                if (a == null || a.IsDead || a == exclude || a == target) continue;
                double u = CylinderEntry(ax, ay, az, dx, dy, dz, a.PosFx, a.PosFy, BodyR, a.Z, a.Z + Scale.ActorHeightM(a));
                if (u < uActor) { uActor = u; blocker = a; }
            }

            if (uTerrain <= uActor && !double.IsPositiveInfinity(uTerrain)) { r.Block = RayBlock.Terrain; r.BlockU = uTerrain; }
            else if (!double.IsPositiveInfinity(uActor)) { r.Block = RayBlock.Actor; r.Blocker = blocker; r.BlockU = uActor; }

            // 3) Дым на пройденном участке [0, BlockU] — середины шагов.
            if (len3 >= 1e-9)
            {
                double optical = 0, seg = len3 / steps;
                for (int i = 0; i < steps; i++)
                {
                    double u = (i + 0.5) / steps;
                    if (u > r.BlockU) break;
                    double px = ax + dx * u, py = ay + dy * u, pz = az + dz * u;
                    var c = w.Get(World.CellOfBoard(px), World.CellOfBoard(py));
                    if (c == null || c.Destroyed) continue;
                    double dens = 0;
                    if (c.Fields != null) foreach (var fl in c.Fields) dens = Math.Max(dens, SmokeDensity(fl));
                    if (dens <= 0) continue;
                    if (pz > c.ElevM + SmokeTopM) continue; // поверх столба дыма
                    optical += dens * seg;
                }
                r.Transmit = Math.Exp(-optical);
            }
            return r;
        }

        /// <summary>Параметр u ∈ (0,1) входа отрезка P(u) = A + u·D в вертикальный
        /// цилиндр (центр (cx, cy), радиус rad, высоты [zb, zt]); +∞ — не входит.
        /// Старт внутри цилиндра (u = 0) не считается заслоном.</summary>
        public static double CylinderEntry(double ax, double ay, double az, double dx, double dy, double dz,
            double cx, double cy, double rad, double zb, double zt)
        {
            double lo = 0, hi = 1;
            double fx = ax - cx, fy = ay - cy;
            double qa = dx * dx + dy * dy, qb = 2 * (fx * dx + fy * dy), qc = fx * fx + fy * fy - rad * rad;
            if (qa < 1e-12) { if (qc > 0) return double.PositiveInfinity; }
            else
            {
                double disc = qb * qb - 4 * qa * qc;
                if (disc < 0) return double.PositiveInfinity;
                double sq = Math.Sqrt(disc);
                lo = Math.Max(lo, (-qb - sq) / (2 * qa));
                hi = Math.Min(hi, (-qb + sq) / (2 * qa));
            }
            if (Math.Abs(dz) < 1e-12) { if (az < zb || az > zt) return double.PositiveInfinity; }
            else
            {
                double u0 = (zb - az) / dz, u1 = (zt - az) / dz;
                if (u0 > u1) { var t = u0; u0 = u1; u1 = t; }
                lo = Math.Max(lo, u0); hi = Math.Min(hi, u1);
            }
            if (lo > hi) return double.PositiveInfinity;
            if (lo <= 1e-6 || lo >= 1 - 1e-6) return double.PositiveInfinity;
            return lo;
        }
    }
}
