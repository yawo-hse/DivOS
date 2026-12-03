// ============================================================
// DivOS — микро-сетка 3×3 внутри клетки («невидимая сетка», уровень 2).
// Позиции актёров получают разрешение в треть клетки:
// Mx = 3*cell + ix, ix ∈ {0,1,2}. «Метры» = микрошаги (1/3 м).
// Занятость клеток, поля, поиск пути и ИИ остаются клеточными.
// ============================================================

namespace DivOS.Core
{

public static class MicroGrid
{
    /// <summary>Микро-узлов на клетку по каждой оси.</summary>
    public const int MICRO = 3;

    /// <summary>Длина микрошага в метрах.</summary>
    public const double MICRO_STEP_M = Scale.CELL_M / MICRO;

    /// <summary>Центральный узел клетки (ix=iy=1).</summary>
    public static (int Mx, int My) ToMicro(int cellX, int cellY)
    {
        return (cellX * MICRO + 1, cellY * MICRO + 1);
    }

    /// <summary>Микро-узел с индексом (ix, iy) внутри клетки; индексы клампятся 0..2.</summary>
    public static (int Mx, int My) MicroAt(int cellX, int cellY, int ix, int iy)
    {
        int cx = System.Math.Max(0, System.Math.Min(MICRO - 1, ix));
        int cy = System.Math.Max(0, System.Math.Min(MICRO - 1, iy));
        return (cellX * MICRO + cx, cellY * MICRO + cy);
    }

    /// <summary>Клетка микро-координаты (floor-деление, как Math.floor в JS).</summary>
    public static int CellOfMicro(int m)
    {
        return m >= 0 ? m / MICRO : -((-m + MICRO - 1) / MICRO);
    }

    /// <summary>Индекс внутри клетки (0..2).</summary>
    public static int InCellIndex(int m)
    {
        int i = m % MICRO;
        return i < 0 ? i + MICRO : i;
    }

    /// <summary>Микро-координата → дробная координата поля (в клетках, м): ix=1 — центр.</summary>
    public static double MicroToBoard(int m) { return (m - 1) / (double)MICRO; }

    /// <summary>Дробная точка поля → микро-узел внутри клетки (cellX, cellY).
    /// Округление как в JS Math.round (половина — вверх), чтобы ядра не расходились.</summary>
    public static (int Mx, int My) QuantizeMicroInCell(int cellX, int cellY, double fx, double fy)
    {
        int ix = ClampIndex((int)System.Math.Floor((fx - cellX) * MICRO + 0.5) + 1);
        int iy = ClampIndex((int)System.Math.Floor((fy - cellY) * MICRO + 0.5) + 1);
        return (cellX * MICRO + ix, cellY * MICRO + iy);
    }

    private static int ClampIndex(int i) { return System.Math.Max(0, System.Math.Min(MICRO - 1, i)); }

    /// <summary>Расстояние между микро-позициями в микрошагах (эвклид).</summary>
    public static double DistMicro(int ax, int ay, int bx, int by)
    {
        int dx = ax - bx, dy = ay - by;
        return System.Math.Sqrt(dx * dx + dy * dy);
    }

    /// <summary>Расстояние между микро-позициями в метрах.</summary>
    public static double DistMeters(int ax, int ay, int bx, int by)
    {
        return DistMicro(ax, ay, bx, by) * MICRO_STEP_M;
    }
}

}
