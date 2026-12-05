namespace DivOS.Core
{
    using System;

    /// <summary>Силуэт дырки в контуре зоны хода или площадки прыжка/лазания.</summary>
    public sealed class ZoneHole
    {
        public double X, Y;
        public string Kind = "circle";
        public double R = Navigation.HoleR;
        public double HalfW, HalfH, CornerR;

        public static ZoneHole Circle(double x, double y, double r) =>
            new ZoneHole { X = x, Y = y, Kind = "circle", R = r };

        public static ZoneHole RoundRect(double x, double y, double halfW, double halfH, double cornerR) =>
            new ZoneHole { X = x, Y = y, Kind = "roundRect", HalfW = halfW, HalfH = halfH, CornerR = cornerR };

        /// <summary>Положительное — точка внутри выреза (исключается из зоны).</summary>
        public double InsideField(double px, double py)
        {
            double lx = px - X, ly = py - Y;
            if (Kind == "roundRect") return -SdRoundBox(lx, ly, HalfW, HalfH, CornerR);
            if (Kind == "square") return -SdBox(lx, ly, HalfW, HalfH);
            return R - Math.Sqrt(lx * lx + ly * ly);
        }

        public static ZoneHole ForCell(Cell cell, int bx, int by, bool enemyCell, bool leakCell)
        {
            if (enemyCell) return Circle(bx, by, 0.35);
            if (leakCell) return Circle(bx, by, Navigation.HoleR);
            var tile = cell?.Tile;
            if (tile == Config.TILES["BARREL"]) return Circle(bx, by, 0.38);
            // Основание ящика ~1×1 м на клетке (_makeCrate 0.86 + обод 0.88).
            if (tile == Config.TILES["CRATE"]) return RoundRect(bx, by, 0.43, 0.43, 0.04);
            if (tile == Config.TILES["CRYSTAL"]) return RoundRect(bx, by, 0.34, 0.34, 0.08);
            if (tile == Config.TILES["STONE"]) return RoundRect(bx, by, 0.48, 0.48, 0.03);
            return Circle(bx, by, Navigation.HoleR);
        }

        /// <summary>Площадка прыжка на крыше (паритет js/platformSpecForTile).</summary>
        public static ZoneHole ForPlatform(TileDef tile, int bx, int by)
        {
            if (tile == Config.TILES["BARREL"]) return Circle(bx, by, 0.34);
            if (tile == Config.TILES["CRATE"]) return RoundRect(bx, by, 0.43, 0.43, 0.05);
            if (tile == Config.TILES["CRYSTAL"]) return RoundRect(bx, by, 0.32, 0.32, 0.08);
            if (tile == Config.TILES["STONE"]) return RoundRect(bx, by, 0.44, 0.44, 0.02);
            return RoundRect(bx, by, 0.41, 0.41, 0.05);
        }

        static double SdRoundBox(double px, double py, double hx, double hy, double r)
        {
            double qx = Math.Abs(px) - hx + r;
            double qy = Math.Abs(py) - hy + r;
            return Math.Min(Math.Max(qx, qy), 0.0)
                + Math.Sqrt(Math.Max(qx, 0) * Math.Max(qx, 0) + Math.Max(qy, 0) * Math.Max(qy, 0)) - r;
        }

        static double SdBox(double px, double py, double hx, double hy)
        {
            double qx = Math.Abs(px) - hx;
            double qy = Math.Abs(py) - hy;
            return Math.Max(qx, qy);
        }
    }
}