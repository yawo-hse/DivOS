// ============================================================
// DivOS.Core — Surface: сглаженная поверхность рельефа (ч.4 саги
// «Свободный мир»: terrainSmooth переезжает из визуального слоя JS
// в общий модуль; ядро получает ту же поверхность для БУДУЩИХ правил
// — п.3 анизотропия стоимости ходьбы по уклону и др.).
//
// Зеркало js/terrainSmooth.js:
//   CornerHeights = cornerHeights (угол = среднее «базы» 4 смежных клеток);
//   HeightAt      = renderedSurfaceY (пол рендерится диагональю D(0,1)–B(1,0)).
// Логика остаётся ступенчатой (ElevM на центре клетки); HeightAt —
// высота ОТРИСОВАННОГО пола в дробной точке. Контракт с JS закреплён
// golden-значениями: SurfaceTests.cs ↔ test/terrain_smooth.test.mjs —
// одна фикстура (7×7, плато 0.3 на [1..4]²), одни ожидания.
// ============================================================
using System;

namespace DivOS.Core
{
    public static class Surface
    {
        /// <summary>Верх плиты пола, м (js/scale.js FLOOR_TOP_M).</summary>
        public const double FloorTopM = 0.05;

        /// <summary>Рельеф есть хоть в одной клетке?</summary>
        public static bool HasTerrain(World world)
        {
            if (world == null) return false;
            for (int y = 0; y < world.H; y++)
                for (int x = 0; x < world.W; x++)
                    if ((world.Get(x, y)?.ElevM ?? 0) > 0) return true;
            return false;
        }

        /// <summary>Высота угла сетки (cx, cy): среднее FLOOR_TOP+ElevM по
        /// 4 смежным клеткам; за краем — плоская земля (ElevM 0), иначе кромка
        /// карты вздыбливается на урезанном усреднении.</summary>
        public static double CornerHeight(World world, int cx, int cy)
        {
            double sum = 0;
            for (int oy = -1; oy <= 0; oy++)
                for (int ox = -1; ox <= 0; ox++)
                {
                    int gx = cx + ox, gy = cy + oy;
                    double elev = (gx < 0 || gy < 0 || gx >= world.W || gy >= world.H)
                        ? 0 : (world.Get(gx, gy)?.ElevM ?? 0);
                    sum += FloorTopM + elev;
                }
            return sum / 4;
        }

        /// <summary>Высота отрисованного пола в дробной точке (fx, fy) —
        /// та же формула, что renderedSurfaceY в JS. null — вне сетки
        /// (за полклетки от кромки).</summary>
        public static double? HeightAt(World world, double fx, double fy)
        {
            if (world == null) return null;
            int w = world.W, h = world.H;
            if (fx < -0.5 || fy < -0.5 || fx > w + 0.5 || fy > h + 0.5) return null;
            int cx = Math.Max(0, Math.Min(w, (int)Math.Floor(fx + 0.5)));
            int cy = Math.Max(0, Math.Min(h, (int)Math.Floor(fy + 0.5)));
            double xi = Math.Min(1, Math.Max(0, fx - (cx - 0.5)));
            double yi = Math.Min(1, Math.Max(0, fy - (cy - 0.5)));
            double hA = CornerHeight(world, cx, cy);
            double hB = CornerHeight(world, cx + 1, cy);
            double hC = CornerHeight(world, cx + 1, cy + 1);
            double hD = CornerHeight(world, cx, cy + 1);
            // Треугольник A,B,D (ξ+η ≤ 1) и D,C,B — диагональ D(0,1)–B(1,0).
            if (xi + yi <= 1) return hA + (hB - hA) * xi + (hD - hA) * yi;
            return hC + (hD - hC) * (1 - xi) + (hB - hC) * (1 - yi);
        }
    }
}
