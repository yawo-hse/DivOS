// ============================================================
// DivOS — LOS-сервис v1 (сага этап 2, PR 1): линия видимости.
// ============================================================
// СЕМАНТИКА ЗАЖАТА ДО КОДА (docs/next-iteration.md, замечание к этапу 2):
//  - луч — от ГЛАЗ стрелка к ГЛАЗУ цели: глаза = Z стоп + Scale.EyeHeightM
//    (та же высота, что у рендера — расхождение «видит/не видит» исключено);
//  - БЛОКИРУЮТ только solid-объекты ВЫШЕ луча: в каждой точке сэмпла
//    верх объекта = World.FootLift (единая правда высот: рельеф + SurfaceM).
//    Следствия (осознанные): низкие объекты (ящик 0.83, бочка 1.1) не
//    укрытие для стоящего человека (глаза 1.62) — укрытие = стены 2.8,
//    кристалл 1.8, высокий рельеф (до 2.7); стоя НА объекте, видишь поверх
//    низких (вертикальность честная);
//  - НЕ блокируют: несолидные тайлы (куст/вода/нефть — листва и лужи
//    прозрачны), разрушенные клетки, пропы в полёте (клетка пуста — истина
//    ядра), ДРУГИЕ АКТЁРЫ (v1: видят сквозь; окна реакции — позже),
//    поля среды (Obscure — оскузия ИИ, отдельное решение);
//  - конечные точки луча не проверяются (глаза стрелка/цели не в стене);
//  - шаг сэмпла 0.25 м (клетка 1 м — угол не проскочить), разрезы (PR 2)
//    добавят свой блокер в этот же цикл.
// C#-first: JS-зеркала нет; клиент получит вердикт через снапшот/факт
// при подключении прицела (не через дублирование правила).
// ============================================================

namespace DivOS.Core
{
    using System;

    public static class Los
    {
        /// <summary>Шаг сэмпла луча (м): 4 сэмпла на клетку — угол не проскочить.</summary>
        public const double StepM = 0.25;

        /// <summary>Z глаз актёра: стопы + EyeHeightM (паритет рендера).</summary>
        public static double EyeZ(Actor a) => a.Z + Scale.EyeHeightM(a);

        /// <summary>Линия видимости между актёрами (глаза ↔ глаза).</summary>
        public static bool Clear(World w, Actor a, Actor b) =>
            Clear(w, a.PosFx, a.PosFy, EyeZ(a), b.PosFx, b.PosFy, EyeZ(b));

        /// <summary>Линия видимости между 3D-точками (метры поля). true — не блокирована.</summary>
        public static bool Clear(World w, double ax, double ay, double az, double bx, double by, double bz)
        {
            double dx = bx - ax, dy = by - ay, dz = bz - az;
            double len = Math.Sqrt(dx * dx + dy * dy);
            if (len < 1e-9) return true;
            int steps = Math.Max(1, (int)Math.Ceiling(len / StepM));
            for (int i = 1; i < steps; i++) // конечные точки не проверяем
            {
                double u = (double)i / steps;
                double px = ax + dx * u, py = ay + dy * u, pz = az + dz * u;
                var t = w.Get((int)Math.Floor(px), (int)Math.Floor(py));
                if (t == null || t.Destroyed) continue;
                if (w.CanWalk(t.X, t.Y)) continue; // несолидное — прозрачное
                double top = World.FootLift(t);
                if (top > pz + 1e-9) return false; // объект выше луча в этой точке
            }
            return true;
        }
    }
}
