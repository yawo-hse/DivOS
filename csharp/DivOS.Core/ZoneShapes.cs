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
            if (enemyCell) return Circle(bx, by, World.PointOccR);
            if (leakCell) return Circle(bx, by, Navigation.HoleR);
            // Карточка сущности (docs/entity-cards.md): силуэт дырки — ДАННЫЕ
            // на TileDef (золотые значения прежних if-ов перенесены в Config).
            var tile = cell?.Tile;
            if (tile?.FootShape == "circle") return Circle(bx, by, tile.FootR);
            if (tile?.FootShape == "roundRect") return RoundRect(bx, by, tile.FootHalfW, tile.FootHalfH, tile.FootCornerR);
            return Circle(bx, by, Navigation.HoleR);
        }

        /// <summary>Силуэт дырки по КАРТОЧКЕ тайла в произвольной точке (этап B:
        /// тело пропа живёт по позе JS-физики — дырка контура следует за телом,
        /// а не за якорной клеткой). Без карточки — круг HoleR.</summary>
        public static ZoneHole ForTileAt(TileDef tile, double fx, double fy)
        {
            if (tile?.FootShape == "circle") return Circle(fx, fy, tile.FootR);
            if (tile?.FootShape == "roundRect") return RoundRect(fx, fy, tile.FootHalfW, tile.FootHalfH, tile.FootCornerR);
            return Circle(fx, fy, Navigation.HoleR);
        }

        /// <summary>Площадка (крыша) по КАРТОЧКЕ тайла в точке тела (этап B:
        /// тело живёт по позе JS-физики — площадка следует за телом).</summary>
        public static ZoneHole ForPlatformAt(TileDef tile, double fx, double fy)
        {
            if (tile?.PlatformShape == "circle") return Circle(fx, fy, tile.PlatformR);
            if (tile?.PlatformShape == "roundRect") return RoundRect(fx, fy, tile.PlatformHalfW, tile.PlatformHalfH, tile.PlatformCornerR);
            return RoundRect(fx, fy, 0.41, 0.41, 0.05);
        }

        /// <summary>Площадка прыжка на крыше (паритет js/platformSpecForTile).</summary>
        public static ZoneHole ForPlatform(TileDef tile, int bx, int by)
        {
            // Карточка сущности: площадка прыжка — данные (docs/entity-cards.md).
            if (tile?.PlatformShape == "circle") return Circle(bx, by, tile.PlatformR);
            if (tile?.PlatformShape == "roundRect") return RoundRect(bx, by, tile.PlatformHalfW, tile.PlatformHalfH, tile.PlatformCornerR);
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