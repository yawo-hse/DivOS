// ============================================================
// DivOS — микро-сетка 3×3 внутри клетки («невидимая сетка», уровень 2+2.1).
// Решётка 3×3 даёт узлы Mx = 3*cell + ix (ИИ/спавны — в центрах ix=1);
// с уровня 2.1 позиции актёров НЕПРЕРЫВНЫ: Mx — дробная величина,
// board = (Mx-1)/MICRO, якорная клетка = round(board) (World.CellOfBoard:
// тайл c = [c−½, c+½) — там его меш; «единая сетка» 2026-12-25, до неё был
// floor — полклетки сдвига от визуала). «Метры» = микрошаги
// (1/3 м). Занятость клеток, поля, поиск пути и ИИ остаются клеточными.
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

    /// <summary>Клетка микро-координаты — по ДРОБНОЙ ПОЗИЦИИ на поле:
    /// клетка = round(board), board = (m-1)/MICRO. Узлы 3c, 3c+1, 3c+2
    /// (c−⅓, c, c+⅓) — клетка c; позиция в [c−½, c+½) — якорь c.</summary>
    public static int CellOfMicro(int m)
    {
        return (int)System.Math.Floor((m - 1) / (double)MICRO + 0.5);
    }

    /// <summary>Клетка непрерывной микро-позиции (дробной).</summary>
    public static int CellOfMicro(double m)
    {
        return (int)System.Math.Floor((m - 1) / MICRO + 0.5);
    }

    /// <summary>Индекс внутри клетки (0..2).</summary>
    public static int InCellIndex(int m)
    {
        int i = m % MICRO;
        return i < 0 ? i + MICRO : i;
    }

    /// <summary>Микро-координата → дробная координата поля (в клетках, м): ix=1 — центр.</summary>
    public static double MicroToBoard(int m) { return (m - 1) / (double)MICRO; }

    /// <summary>Непрерывная микро-позиция → дробная координата поля.</summary>
    public static double MicroToBoard(double m) { return (m - 1) / MICRO; }

    /// <summary>Синоним MicroToBoard — единая точка конверсии (шаг 3 nav-refactor-plan).</summary>
    public static double BoardFromMicro(double m) => MicroToBoard(m);

    /// <summary>Точка поля → непрерывная микро-позиция (обратна BoardFromMicro).</summary>
    public static double MicroFromBoard(double board) => board * MICRO + 1.0;

    /// <summary>Ближайший целый микро-узел точки поля (дискретизация графа, не позиция актёра).
    /// Половина — вверх, как JS Math.round на неотрицательных координатах.</summary>
    public static int NodeFromBoard(double board)
    {
        return (int)System.Math.Floor(MicroFromBoard(board) + 0.5);
    }

    /// <summary>Якорная клетка для точки поля (fx, fy) в координатах board.</summary>
    public static (int Cx, int Cy) AnchorCellFromBoard(double fx, double fy)
    {
        return (World.CellOfBoard(fx), World.CellOfBoard(fy));
    }

    /// <summary>Длина ребра микро-графа в метрах (ортогональ / диагональ).</summary>
    public static double EdgeMeters(bool diagonal) => (diagonal ? System.Math.Sqrt(2) : 1) * MICRO_STEP_M;

    /// <summary>
    /// Дробная точка поля → НЕПРЕРЫВНАЯ микро-позиция внутри клетки (2.1):
    /// герой встаёт ровно в точку клика, а не в узел 3×3. Точка внутри
    /// тайла [c−½, c+½) — как есть; за границей — чуть внутрь тайла, чтобы
    /// якорь CellOfBoard(fx) был ровно (cellX/cellY).
    /// </summary>
    public static (double Mx, double My) ClampMicroInCell(int cellX, int cellY, double fx, double fy)
    {
        const double EPS = 1e-3;
        double Cl(double v, int c)
        {
            if (v < c - 0.5) return c - 0.5 + EPS;
            if (v > c + 0.5 - EPS) return c + 0.5 - EPS;
            return v;
        }
        return (Cl(fx, cellX) * MICRO + 1.0, Cl(fy, cellY) * MICRO + 1.0);
    }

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

    /// <summary>Расстояние между НЕПРЕРЫВНЫМИ микро-позициями (2.1) в микрошагах.</summary>
    public static double DistMicro(double ax, double ay, double bx, double by)
    {
        double dx = ax - bx, dy = ay - by;
        return System.Math.Sqrt(dx * dx + dy * dy);
    }

    /// <summary>Расстояние между непрерывными микро-позициями (2.1) в метрах.</summary>
    public static double DistMeters(double ax, double ay, double bx, double by)
    {
        return DistMicro(ax, ay, bx, by) * MICRO_STEP_M;
    }
}

}
