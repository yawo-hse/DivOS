namespace DivOS.Core
{
    using static Config;

    /// <summary>
    /// Высота «крыши» для подсветки прыжка (паритет js/world.js platformSurfaceM).
    /// </summary>
    public static class PlatformSurface
    {
        public static double SurfaceM(TileDef tile)
        {
            if (tile == null) return Scale.FLOOR_TOP_M;
            if (tile.Id == TILES["CRATE"].Id)
                return Scale.FLOOR_TOP_M + (tile.TopM != 0 ? tile.TopM : Scale.TILE_TOPS["CRATE"]) * 0.9 + Scale.CRATE_MESH_BEVEL_M;
            if (tile.Id == TILES["BARREL"].Id)
                return Scale.FLOOR_TOP_M + (tile.TopM != 0 ? tile.TopM : Scale.TILE_TOPS["BARREL"]);
            if (tile.Id == TILES["CRYSTAL"].Id)
                return tile.StandM ?? (tile.TopM != 0 ? tile.TopM : Scale.TILE_TOPS["CRYSTAL"]);
            if (tile.Id == TILES["STONE"].Id)
                return tile.StandM ?? (tile.TopM != 0 ? tile.TopM : Scale.TILE_TOPS["STONE"]);
            if (tile.StandM != null) return tile.StandM.Value;
            if (tile.TopM != 0) return tile.TopM;
            return Scale.FLOOR_TOP_M;
        }
    }
}