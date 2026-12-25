// =============================================================
// DivOS — карточки сущностей (принцип 6 саги, docs/entity-cards.md).
// (1) Золотая эквивалентность: карточные значения воспроизводят прежние
//     if-цепочки ZoneHole БАЙТ-В-БАЙТ (силуэты зон — golden-контракт).
// (2) ГЛАВНЫЙ тест: НОВАЯ сущность = одна карточка на TileDef — все носители
//     (дырка зоны, площадка, подвижность) работают БЕЗ правок кода.
// =============================================================
using DivOS.Core;
using Xunit;

namespace DivOS.Core.Tests;

public class EntityCardTests
{
    static readonly TileDef Crate = Config.TILES["CRATE"];
    static readonly TileDef Barrel = Config.TILES["BARREL"];
    static readonly TileDef Crystal = Config.TILES["CRYSTAL"];
    static readonly TileDef Stone = Config.TILES["STONE"];

    // ---- Золотая эквивалентность: карточка == прежний if ----

    [Theory]
    [InlineData("BARREL", 0.38)]
    [InlineData("CRATE", 0)] // roundRect — проверяется отдельно
    public void FootHole_Golden_Barrel(string name, double r)
    {
        var tile = Config.TILES[name];
        if (tile.FootShape == "circle")
            Assert.Equal(r, tile.FootR);
        else
        {
            Assert.Equal("roundRect", tile.FootShape);
            Assert.Equal(0.43, tile.FootHalfW);
            Assert.Equal(0.43, tile.FootHalfH);
            Assert.Equal(0.04, tile.FootCornerR);
        }
    }

    [Fact]
    public void ZoneHole_ForCell_Matches_Legacy_Ifs()
    {
        // Прежняя if-цепочка (значения из git-истории ZoneShapes):
        Assert.Equal(ZoneHole.Circle(5, 7, 0.38).InsideField(5, 7), ZoneHole.ForCell(new Cell(1, 1, Barrel.Id, Barrel, 0, 0), 5, 7, false, false).InsideField(5, 7));
        Assert.Equal(ZoneHole.RoundRect(5, 7, 0.43, 0.43, 0.04).InsideField(5, 7), ZoneHole.ForCell(new Cell(1, 1, Crate.Id, Crate, 0, 0), 5, 7, false, false).InsideField(5, 7));
        Assert.Equal(ZoneHole.RoundRect(5, 7, 0.34, 0.34, 0.08).InsideField(5, 7), ZoneHole.ForCell(new Cell(1, 1, Crystal.Id, Crystal, 0, 0), 5, 7, false, false).InsideField(5, 7));
        Assert.Equal(ZoneHole.RoundRect(5, 7, 0.48, 0.48, 0.03).InsideField(5, 7), ZoneHole.ForCell(new Cell(1, 1, Stone.Id, Stone, 0, 0), 5, 7, false, false).InsideField(5, 7));
        // Default (тайл без карточки) — Circle(HoleR).
        var floor = Config.TILES["FLOOR"];
        var d = ZoneHole.ForCell(new Cell(1, 1, floor.Id, floor, 0, 0), 5, 7, false, false);
        Assert.Equal(Navigation.HoleR, d.R);
    }

    [Fact]
    public void ZoneHole_ForPlatform_Matches_Legacy_Ifs()
    {
        Assert.Equal(0.34, ZoneHole.ForPlatform(Barrel, 5, 7).R);
        var crateHole = ZoneHole.ForPlatform(Crate, 5, 7);
        Assert.Equal(0.43, crateHole.HalfW);
        Assert.Equal(0.05, crateHole.CornerR);
        var crystalHole = ZoneHole.ForPlatform(Crystal, 5, 7);
        Assert.Equal(0.32, crystalHole.HalfW);
        Assert.Equal(0.08, crystalHole.CornerR);
        var stoneHole = ZoneHole.ForPlatform(Stone, 5, 7);
        Assert.Equal(0.44, stoneHole.HalfW);
        Assert.Equal(0.02, stoneHole.CornerR);
    }

    [Fact]
    public void MovableFlag_Matches_Legacy_Id_List()
    {
        Assert.True(Crate.Movable);
        Assert.True(Barrel.Movable);
        Assert.False(Crystal.Movable);
        Assert.False(Stone.Movable);
        Assert.False(Config.TILES["FLOOR"].Movable);
        var w = new World(new[] { ".....", ".....", "..c..", ".....", "....." });
        Assert.True(Props.IsMovableProp(w.Get(2, 2)));
        Assert.False(Props.IsMovableProp(w.Get(0, 0)));
    }

    // ---- Фаза B (PR-B): данные несут РЕЗУЛЬТАТ — крыша и топливо ----

    [Fact]
    public void PlatformM_Is_Card_Data_Surface_Is_Generic()
    {
        // Формулы вычислены при регистрации карточки (Config.cs, комментарий
        // у CRATE/BARREL); носитель PlatformSurface.SurfaceM — только generic.
        Assert.Equal(0.83, PlatformSurface.SurfaceM(Crate), 9);
        Assert.Equal(Scale.FLOOR_TOP_M + Scale.TILE_TOPS["BARREL"], PlatformSurface.SurfaceM(Barrel), 9);
        // Generic: CRYSTAL — StandM; STONE — без StandM → TopM; null-PlatformM не мешает.
        Assert.Equal(Crystal.StandM ?? Crystal.TopM, PlatformSurface.SurfaceM(Crystal), 9);
        Assert.Equal(Stone.StandM ?? Stone.TopM, PlatformSurface.SurfaceM(Stone), 9);
        Assert.Null(Config.TILES["FLOOR"].PlatformM);
        Assert.Equal(Scale.FLOOR_TOP_M, PlatformSurface.SurfaceM(null), 9);
    }

    [Fact]
    public void Fuel_Is_Card_Data_Drought_Uses_It()
    {
        // Топливо горячей засухи — признак карточки (носитель не знает имён).
        Assert.True(Config.TILES["OIL"].Fuel);
        Assert.True(Config.TILES["BUSH"].Fuel);
        Assert.False(Crate.Fuel);
        Assert.False(Stone.Fuel);
    }

    [Fact]
    public void SceneObject_Is_Card_Data()
    {
        // Фаза B (C2): ровное основание + отдельная сетка — признак карточки
        // (props.isSceneObject читает мету, SCENE_OBJECT_IDS удалён).
        Assert.True(Crate.SceneObject);
        Assert.True(Barrel.SceneObject);
        Assert.True(Config.TILES["BUSH"].SceneObject);
        Assert.True(Crystal.SceneObject);
        Assert.False(Stone.SceneObject);
        Assert.False(Config.TILES["LOW_WALL"].SceneObject); // модель есть — декорации нет (осознанная семантика)
    }

    // ---- ГЛАВНОЕ: новая сущность = одна карточка, ноль правок кода ----

    [Fact]
    public void New_Entity_Is_Just_A_Card()
    {
        // Гипотетический новый тип: «Рунный камень» — все поведение в карточке.
        var rune = new TileDef
        {
            Id = 9001, Name = "Рунный камень", Color = "#40c090",
            TopM = 1.2, Solid = true, Jumpable = true,
            Model = "rune",                       // модель-хинт (фабрика в JS)
            Movable = true,                       // можно толкать/переставлять
            FootShape = "circle", FootR = 0.45,   // дырка зоны хода
            PlatformShape = "circle", PlatformR = 0.4, // площадка прыжка
            StaticHalfX = 0.45, StaticHalfY = 0.6, StaticHalfZ = 0.45,
            Body = new PropBodyCard { Shape = "sphere", Half = 0.45, Mass = 80, FlightImpact = "bounce" },
        };
        // Дырка зоны — из данных:
        var hole = ZoneHole.ForCell(new Cell(0, 0, rune.Id, rune, 0, 0), 3, 4, false, false);
        Assert.Equal("circle", hole.Kind);
        Assert.Equal(0.45, hole.R);
        // Площадка прыжка — из данных:
        var plat = ZoneHole.ForPlatform(rune, 3, 4);
        Assert.Equal(0.4, plat.R);
        // Подвижность — из данных:
        Assert.True(Props.IsMovableProp(new Cell(0, 0, rune.Id, rune, 0, 0)));
        // Карточка тела едет в DTO моста (JS-носители читают мету):
        var dto = new DivOS.Web.PropBodyDto { Shape = rune.Body.Shape, Half = rune.Body.Half, Mass = rune.Body.Mass, FlightImpact = rune.Body.FlightImpact };
        Assert.Equal("sphere", dto.Shape);
        Assert.Equal(0.45, dto.Half);
        Assert.Equal(80, dto.Mass);
        Assert.Equal("bounce", dto.FlightImpact);
    }
}
