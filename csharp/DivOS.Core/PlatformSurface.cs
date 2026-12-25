namespace DivOS.Core
{
    using static Config;

    /// <summary>
    /// Высота «крыши» для подсветки прыжка (паритет js/world.js platformSurfaceM).
    /// </summary>
    public static class PlatformSurface
    {
        /// <summary>Данные несут РЕЗУЛЬТАТ (фаза B, PR-B): носитель имён
        /// сущностей не знает — спец-формулы вычислены при регистрации
        /// карточки (TileDef.PlatformM: CRATE/BARREL, см. Config.cs), здесь
        /// только generic-цепочка.</summary>
        public static double SurfaceM(TileDef tile)
        {
            if (tile == null) return Scale.FLOOR_TOP_M;
            if (tile.PlatformM != null) return tile.PlatformM.Value;
            if (tile.StandM != null) return tile.StandM.Value;
            if (tile.TopM != 0) return tile.TopM;
            return Scale.FLOOR_TOP_M;
        }
    }
}