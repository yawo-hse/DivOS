// Паритет js/world.js platformSurfaceM (подсветка прыжка, hover на крыше).
using DivOS.Core;
using static DivOS.Core.Config;

namespace DivOS.Core.Tests;

public class PlatformSurfaceTests
{
    [Fact]
    public void Barrel_MatchesMeshTop()
    {
        var t = TILES["BARREL"];
        double y = PlatformSurface.SurfaceM(t);
        Assert.Equal(Scale.FLOOR_TOP_M + Scale.TILE_TOPS["BARREL"], y, 6);
    }

    [Fact]
    public void Crate_MatchesMeshTop_Scaled09()
    {
        var t = TILES["CRATE"];
        double y = PlatformSurface.SurfaceM(t);
        Assert.Equal(Scale.FLOOR_TOP_M + Scale.TILE_TOPS["CRATE"] * 0.9 + Scale.CRATE_MESH_BEVEL_M, y, 6);
    }

    [Fact]
    public void PlainTopM_OverridesDefaults()
    {
        var custom = new TileDef { Id = TILES["BARREL"].Id, TopM = 1.2 };
        Assert.Equal(Scale.FLOOR_TOP_M + 1.2, PlatformSurface.SurfaceM(custom), 6);
    }
}