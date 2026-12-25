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
        // Фаза B (PR-B): носитель generic — спец-формулы у карточек
        // (PlatformM). Plain-тайл с чужим Id, но без карточки-PlatformM:
        // honest TopM носителя (старая id-ветка бочки FLOOR+TopM больше не
        // существует — она ушла в данные карточки).
        var custom = new TileDef { Id = TILES["BARREL"].Id, TopM = 1.2 };
        Assert.Equal(1.2, PlatformSurface.SurfaceM(custom), 6);
    }
}