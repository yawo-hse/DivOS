// =============================================================
// DivOS.Web — DTO для моста C# → JS. Только данные для рендера:
// клетки, актёры, события, панели. Логики тут нет.
// =============================================================

namespace DivOS.Web
{

public class TileMetaDto
{
    public int Id { get; set; } public string Name { get; set; } public string Color { get; set; }
    public bool Solid { get; set; } public double TopM { get; set; } public double? StandM { get; set; }
    public bool Jumpable { get; set; } public bool Destructible { get; set; }
    public bool Flammable { get; set; } public bool Explodes { get; set; } public bool Meltable { get; set; }
    public string Element { get; set; }

    // ==== Карточка сущности (docs/entity-cards.md): пер-типное поведение —
    // данные, JS-носители (footprint/статик/модель/тело) читают мету ядра. ====
    public string Model { get; set; } = "";
    public bool Movable { get; set; }
    public string FootShape { get; set; }
    public double FootR { get; set; } public double FootHalfW { get; set; } public double FootHalfH { get; set; } public double FootCornerR { get; set; }
    public string PlatformShape { get; set; }
    public double PlatformR { get; set; } public double PlatformHalfW { get; set; } public double PlatformHalfH { get; set; } public double PlatformCornerR { get; set; }
    public double? StaticHalfX { get; set; } public double? StaticHalfY { get; set; } public double? StaticHalfZ { get; set; }
    /// <summary>Максимальный HP тайла (полоска HP пропа: ratio = hp / hp).</summary>
    public int Hp { get; set; }

    // Машина состояний (этап 2): культя после разреза (добой уроном).
    public double? CutTopM { get; set; } public int? CutHp { get; set; }
    // Фаза B (PR-B): данные несут РЕЗУЛЬТАТ — крыша подсветки и топливо.
    public double? PlatformM { get; set; }
    public bool Fuel { get; set; }
    /// <summary>Фаза B (C2): ровное основание + отдельная сетка объекта.</summary>
    public bool SceneObject { get; set; }
    public PropBodyDto Body { get; set; }
}

public class PropBodyDto { public string Shape { get; set; } public double Half { get; set; } public double Mass { get; set; } public string FlightImpact { get; set; } }

public class FieldDto { public string El { get; set; } public int Turns { get; set; } public double Power { get; set; } public bool Obscure { get; set; } public bool FireBoost { get; set; } public bool Slow { get; set; } public string Dot { get; set; } public bool Lava { get; set; } public double GravityScale { get; set; } }

public class CellDto { public int X { get; set; } public int Y { get; set; } public int Id { get; set; } public int Hp { get; set; } public bool Destroyed { get; set; } public int Oid { get; set; } public double ElevM { get; set; } public bool Cut { get; set; } public FieldDto Field { get; set; } public List<FieldDto> Fields { get; set; } }

public class RagdollDto { public int DirX { get; set; } public int DirY { get; set; } public int Remaining { get; set; } public double FromX { get; set; } public double FromY { get; set; } public double ToX { get; set; } public double ToY { get; set; } public int? ObstacleX { get; set; } public int? ObstacleY { get; set; } public bool Flight { get; set; } }

public class AnimDto { public double Act { get; set; } public double Hurt { get; set; } public double Slam { get; set; } public RagdollDto Ragdoll { get; set; } }

public class ActorDto
{
    public int Id { get; set; }
    public string Name { get; set; }
    public int X { get; set; }
    public int Y { get; set; }
    public double Mx { get; set; } // непрерывная микро-позиция (2.1)
    public double My { get; set; }
    public double Z { get; set; }
    public int Facing { get; set; }
    public bool IsPlayer { get; set; }
    public bool IsAlly { get; set; }
    public bool IsSummon { get; set; }
    public string Team { get; set; }
    public string Template { get; set; }
    public string Color { get; set; }
    public int Hp { get; set; }
    public int MaxHp { get; set; }
    public int Mp { get; set; }
    public int MaxMp { get; set; }
    public int Level { get; set; }
    public int Xp { get; set; }
    public int Str { get; set; }
    public int Dex { get; set; }
    public int Int { get; set; }
    public int Armor { get; set; }
    public int Ap { get; set; }
    public int MovePerAp { get; set; }
    public double MoveBudgetM { get; set; }
    public bool GodMode { get; set; }
    public bool Crouched { get; set; }
    public double HeightM { get; set; }
    public List<string> Spells { get; set; } = new();
    public List<string> Statuses { get; set; } = new();
    public List<double[]> MovePath { get; set; } = new();
    public int MoveMs { get; set; }
    public int MoveStamp { get; set; }
    public AnimDto Anim { get; set; } = new();
}

public class SpellDto { public string Id { get; set; } public string Name { get; set; } public string Desc { get; set; } public string Element { get; set; } public string Shape { get; set; } public string Delivery { get; set; } public int Ap { get; set; } public int Mp { get; set; } public int Range { get; set; } public int Radius { get; set; } public int Length { get; set; } public int Angle { get; set; } }
public class ElementDto { public string Color { get; set; } public string Glow { get; set; } public string Name { get; set; } }
public class LogDto { public string Text { get; set; } public string Kind { get; set; } }
/// <summary>Факт взрыва (свободный мир ч.1): view3d по seq спавнит сноп обломков.</summary>
public class ExplosionDto { public int X { get; set; } public int Y { get; set; } public int Seq { get; set; } }

/// <summary>Факт разреза пропа (этап 2): верхняя половина улетает обломками.</summary>
public class CutDto { public int X { get; set; } public int Y { get; set; } public int Seq { get; set; } public double TopM { get; set; } }

/// <summary>Факт столкновения (этап 1): зеркало Core CollisionFact. JS-тест
/// контракта сверяет имена полей (camelCase) — менять синхронно.</summary>
public class PropCmdDto
{
    public string Kind { get; set; }
    public int Oid { get; set; }
    public double Fx { get; set; }
    public double Fy { get; set; }
    public bool Impulse { get; set; }
}

public class CollisionDto
{
    public int Seq { get; set; }
    public string BodyId { get; set; }
    public string BodyKind { get; set; }
    public string TargetKind { get; set; }
    public int TargetActorId { get; set; }
    public double Px { get; set; }
    public double Py { get; set; }
    public double Speed { get; set; }
    public double Mass { get; set; }
    public int DamageEstimate { get; set; }
    public int AppliedDamage { get; set; }
}
public class TileRefDto { public int X { get; set; } public int Y { get; set; } }
public class CastZoneDto { public double Cx { get; set; } public double Cy { get; set; } public double R { get; set; } public double Z { get; set; } }

/// <summary>PR3: превью клика заклинанием из ядра (Combat.PlanCast — тот же
/// расчёт, что исполнит клик). Tiles — клетки эффекта, Path — форма
/// (траектория/линия), Impact — клетка попадания, HitNames — кого заденет.</summary>
public class CastPreviewDto
{
    public bool Ok { get; set; }
    public string Reason { get; set; }
    public List<TileRefDto> Tiles { get; set; } = new();
    public List<TileRefDto> Path { get; set; } = new();
    public TileRefDto Impact { get; set; }
    public List<string> HitNames { get; set; } = new();
    /// <summary>PR9: честная геометрия эффекта (шар/полоса/траектория); null — клеточная форма.</summary>
    public SpellGeoDto Geo { get; set; }
    public double HitChance { get; set; } = -1;
    public string AimHint { get; set; }
    public double AimZ { get; set; }
    public List<TileRefDto> Shade { get; set; } = new();
}

/// <summary>PR9: Combat SpellGeo — kind disk|strip|ray, точки в координатах поля, высоты, R м.</summary>
public class SpellGeoDto
{
    public string Kind { get; set; }
    public double X0 { get; set; }
    public double Y0 { get; set; }
    public double Z0 { get; set; }
    public double X1 { get; set; }
    public double Y1 { get; set; }
    public double Z1 { get; set; }
    public double R { get; set; }
}

public class GameStateDto
{
    public int W { get; set; } public int H { get; set; } public int Turn { get; set; } public bool CanMove { get; set; } public bool Over { get; set; } public string Outcome { get; set; }
    /// <summary>Мирная карта: без раундов и подсветки зоны хода.</summary>
    public bool Peaceful { get; set; }
    public string Weather { get; set; } public string NextWeather { get; set; } public int[] Wind { get; set; } public string HeroClass { get; set; } public int HeroId { get; set; } public string SelectedSpell { get; set; } public bool JumpMode { get; set; } public bool PushMode { get; set; } public string DmStatus { get; set; }
    /// <summary>Id врага под управлением игрока (GodControlEnemy), 0 — нет.</summary>
    public int ControlledId { get; set; }
    /// <summary>Актёр стоит на объекте (Z над полом): зона считается от поверхности, земляная зона подавлена.</summary>
    public bool ZoneOnObject { get; set; }
    /// <summary>На карте есть рельеф (зона рисуется квадами по всем reachable-поверхностям).</summary>
    public bool Terrain { get; set; }
    /// <summary>Номер сборки РАБОТАЮЩЕГО ядра (InformationalVersion): бейдж
    /// сверяет с build.json страницы — расхождение = устаревший .NET-кэш.</summary>
    public string CoreBuild { get; set; }
    /// <summary>Цены достижения поверхностей (градиент подсветки, вариант A).</summary>
    public List<PlatformCellDto> PlatformCells { get; set; } = new();
    /// <summary>Delta cells: true — Cells содержит ВСЕ клетки (первый пуш уровня,
    /// новый мир, смена размера, запрос клиента RequestFullState); false — только
    /// изменившиеся с прошлого пуша (тень клиента держит остальные).</summary>
    public bool CellsFull { get; set; }
    public List<CellDto> Cells { get; set; } = new();
    public List<ActorDto> Actors { get; set; } = new();
    public List<LogDto> Log { get; set; } = new();
    /// <summary>Факты взрывов с последнего пуша (DrainExplosions — ровно один раз).</summary>
    public List<ExplosionDto> Explosions { get; set; } = new();
    public List<CutDto> Cuts { get; set; } = new();
    /// <summary>Факты столкновений с последнего пуша (DrainCollisions — ровно один раз).</summary>
    public List<CollisionDto> Collisions { get; set; } = new();

    /// <summary>Команды пуша пропов с последнего пуша (DrainPropCommands).</summary>
    public List<PropCmdDto> PropCmds { get; set; } = new();
    /// <summary>Версия сетки высот (растёт при каждом изменении рельефа).
    /// JS кэширует сглаженную поверхность по вер — дрейф зеркала исчезает.</summary>
    public int TerrainVer { get; set; }
    /// <summary>Сглаженные УГЛЫ рельефа (W+1)×(H+1), построчно (index = cy*(W+1)+cx),
    /// метры — Surface.CornerHeight. Едет ТОЛЬКО при смене рельефа; null — без изменений.
    /// Это убивает «зеркало-двойник»: JS-физика строит heightfield из данных ядра.</summary>
    public List<double> HeightGrid { get; set; }
    public int HeightGridW { get; set; }
    public int HeightGridH { get; set; }
    public List<TileRefDto> MoveTiles { get; set; } = new();
    /// <summary>Зона каста выбранного заклинания (Combat.CastZone): круг Range м
    /// вокруг точки стояния — правило дальности PlanCast; null — своя схема.</summary>
    public CastZoneDto CastZone { get; set; }

    // Зона хода уровня 3.0: в снапшот едут ДИСКИ и ДЫРКИ (тот же источник,
    // что у правила CanLand в Core); контур клиент строит сам
    // (js/zoneOutline.js, ~10 мс) — C#-растр из живого пути уходит.
    public string MoveZoneType { get; set; }
    public double MoveZoneCx { get; set; }
    public double MoveZoneCy { get; set; }
    public double MoveZoneR { get; set; }
    public double MoveZoneBudget { get; set; }
    public int MoveZoneVersion { get; set; }
    public double MoveZoneHoleR { get; set; } = 0.62;
    public List<ZoneDiskDto> MoveZoneDisks { get; set; } = new();
    public List<ZoneHoleDto> MoveZoneHoles { get; set; } = new();
    public List<ZoneHoleDto> MoveZoneLandingPads { get; set; } = new();
    public List<TileRefDto> MoveJumpCells { get; set; } = new();
    public List<TileRefDto> MoveClimbCells { get; set; } = new();
    /// <summary>Строки для окна отладки (зона хода / смещение контура).</summary>
    public List<string> MoveZoneDebug { get; set; } = new();
}

public class ZoneHoleDto
{
    public double X { get; set; }
    public double Y { get; set; }
    public string Kind { get; set; } = "circle";
    public double R { get; set; } = 0.62;
    public double HalfW { get; set; }
    public double HalfH { get; set; }
    public double CornerR { get; set; }
}

public class ZonePointDto { public double X { get; set; } public double Y { get; set; } }
public class ZoneDiskDto { public double X { get; set; } public double Y { get; set; } public double R { get; set; } }

public class MetaDto { public string ClassName { get; set; } public Dictionary<string, SpellDto> Spells { get; set; } = new(); public Dictionary<string, ElementDto> Elements { get; set; } = new(); public Dictionary<int, TileMetaDto> Tiles { get; set; } = new(); public Dictionary<string, ComboDto> Combos { get; set; } = new(); public Dictionary<string, StatusDto> Statuses { get; set; } = new(); }

// Фаза B (PR-D): комбо-цепочки стихий и статусы — ПРАВИЛА ядра, но их
// параметры едут в мету (parity-канал golden-meta.json ↔ config.js): JS-ядро
// (headless) исполняет те же числа из фикстуры.
public class ComboDmgDto { public string El { get; set; } public double Mul { get; set; } }
public class ComboDto
{
    public string Name { get; set; } public string Color { get; set; }
    public string Field { get; set; }
    public ComboDmgDto Dmg { get; set; }
    public int Aoe { get; set; } public int Chain { get; set; }
    public List<string> Statuses { get; set; }
    public bool Obscure { get; set; } public bool FireBoost { get; set; } public bool Slow { get; set; }
    public double Freeze { get; set; } public string Dot { get; set; }
    public bool Explode { get; set; } public bool Push { get; set; } public bool Lava { get; set; }
    public string Desc { get; set; }
}
public class StatusDto
{
    public string Name { get; set; } public string Color { get; set; }
    public bool Tick { get; set; } public double Dmg { get; set; } public string El { get; set; }
    public bool Skip { get; set; } public string Mod { get; set; }
}

// ---- Одноразовые события (мгновенный пуш в JS) ----

// PR10: координаты — дробные точки поля (геометрия каста), Z/Tz — высота, м (null — клиент решает сам).
public class FxDto { public string Kind { get; set; } public int ActorId { get; set; } public double X { get; set; } public double Y { get; set; } public double? Z { get; set; } public double Tx { get; set; } public double Ty { get; set; } public double? Tz { get; set; } public double Radius { get; set; } public string Color { get; set; } public string El { get; set; } public double Life { get; set; } = 1; }
public class FloatDto { public int X { get; set; } public int Y { get; set; } public string Text { get; set; } public string El { get; set; } public double Rise { get; set; } = 0.15; }
public class ShotDto { public double FromX { get; set; } public double FromY { get; set; } public double? FromZ { get; set; } public double ToX { get; set; } public double ToY { get; set; } public double? ToZ { get; set; } public string Color { get; set; } public string El { get; set; } public double Radius { get; set; } }
public class PlatformCellDto { public int X { get; set; } public int Y { get; set; } public double Ap { get; set; } public string Mode { get; set; } }
}
