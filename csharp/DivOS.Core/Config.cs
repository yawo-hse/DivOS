// ============================================================
// DivOS — конфигурация игровой системы
// Прямой перенос js/config.js без рефакторинга.
// Элементы, комбинации стихий, заклинания, типы ходов, существа.
// ============================================================

using System;
using System.Collections.Generic;

namespace DivOS.Core
{

public static class Config
{
    public const int MAP_W = 20;
    public const int MAP_H = 14;
    public const int ISO_TILE_W = 64;
    public const int ISO_TILE_H = 32;

    // ---- Слэм (удар об препятствие при отбрасывании) ----
    public static readonly SlamConfig SLAM = new()
    {
        DMG_PER_CELL = 4,
        TILE_DMG_PER_CELL = 7,
        STUN_MIN_REMAINING = 2,
        TIP_RAD = Math.PI * 0.45,
    };

    // ---- Стихии ----
    public static readonly Dictionary<string, Element> ELEMENTS = new()
    {
        ["fire"]        = new() { Id = "fire",        Name = "Огонь",  Color = "#ff6a2b", Glow = "#ffb347" },
        ["water"]       = new() { Id = "water",       Name = "Вода",   Color = "#2f8fff", Glow = "#8fd0ff" },
        ["electricity"] = new() { Id = "electricity", Name = "Эл.",    Color = "#ffe45e", Glow = "#fff7b0" },
        ["earth"]       = new() { Id = "earth",       Name = "Земля",  Color = "#c08a4a", Glow = "#e0bd86" },
        ["air"]         = new() { Id = "air",         Name = "Воздух", Color = "#9fe8ff", Glow = "#d9f7ff" },
        ["poison"]      = new() { Id = "poison",      Name = "Яд",     Color = "#7ee063", Glow = "#c2ff9c" },
        ["oil"]         = new() { Id = "oil",         Name = "Нефть",  Color = "#4a4a55", Glow = "#7a7a88" },
        ["ice"]         = new() { Id = "ice",         Name = "Лед",    Color = "#a9e4ff", Glow = "#e6f8ff" },
        ["arcane"]      = new() { Id = "arcane",      Name = "Магия",  Color = "#c46bff", Glow = "#e8b3ff" },
        ["lava"]        = new() { Id = "lava",        Name = "Лава",   Color = "#ff4518", Glow = "#ff944d" },
        ["gravity"]     = new() { Id = "gravity",     Name = "Гравитация", Color = "#9b7cff", Glow = "#d4c4ff" },
    };

    // ---- Погода и ветер ----
    public static readonly Dictionary<string, WeatherDef> WEATHER = new()
    {
        ["clear"]   = new() { Id = "clear",   Name = "Ясно",   Icon = "☀️", Desc = "Спокойный воздух — стихии действуют стандартно." },
        ["rain"]    = new() { Id = "rain",    Name = "Дождь",  Icon = "🌧", Desc = "Наполняет клетки водой и тушит слабый огонь." },
        ["storm"]   = new() { Id = "storm",   Name = "Гроза",  Icon = "⛈", Desc = "Бьёт молнией по мокрым клеткам и лужам." },
        ["drought"] = new() { Id = "drought", Name = "Жара",   Icon = "🔥", Desc = "Поджигает сухие кусты и нефть, усиливает пламя." },
        ["fog"]     = new() { Id = "fog",     Name = "Туман",  Icon = "🌫", Desc = "Окутывает часть поля туманом, перекрывая обзор." },
        ["snow"]    = new() { Id = "snow",    Name = "Снег",   Icon = "❄️", Desc = "Превращает лужи в лёд и охлаждает поле." },
    };

    public static readonly List<WindDir> WIND_DIRS = new()
    {
        new() { Dx = 1,  Dy = 0,  Name = "Восток", Arrow = "→" },
        new() { Dx = 0,  Dy = 1,  Name = "Юг",     Arrow = "↓" },
        new() { Dx = -1, Dy = 0,  Name = "Запад",  Arrow = "←" },
        new() { Dx = 0,  Dy = -1, Name = "Север",  Arrow = "↑" },
    };

    // ---- Комбинации стихий (нормализованный ключ a+b, a<=b) ----
    public static readonly Dictionary<string, Combo> COMBOS = new()
    {
        ["fire+water"] = new()
        {
            Name = "Пар", Color = "#cfe9ff",
            Field = "water", Obscure = true, FireBoost = true, Aoe = 1,
            Dmg = new() { El = "fire", Mul = 0.3 },
            Desc = "Горящая вода испаряется: в облаке пары огонь бьёт в два раза сильнее, но видимость падает.",
        },
        ["fire+oil"] = new()
        {
            Name = "Взрыв", Color = "#ffb347",
            Field = "fire", Aoe = 2, Explode = true, Push = true,
            Dmg = new() { El = "fire", Mul = 1.4 },
            Desc = "Нефть вспыхивает: мощный взрыв с отбрасыванием и онемением.",
        },
        ["electricity+water"] = new()
        {
            Name = "Молния", Color = "#fff7b0",
            Chain = 3, Aoe = 0,
            Dmg = new() { El = "electricity", Mul = 1.0 },
            Statuses = new() { "stun" },
            Desc = "Ток разбегается по луже и цепью бьёт ближайших врагов, оглушая их.",
        },
        ["fire+poison"] = new()
        {
            Name = "Токсичное облако", Color = "#a8e86a",
            Field = "poison", Dot = "poison", Aoe = 1,
            Dmg = new() { El = "poison", Mul = 0.35 },
            Desc = "Яд сгорает и превращается в смертельное облако, которое медленно губит тех, кто внутри.",
        },
        ["earth+water"] = new()
        {
            Name = "Грязь", Color = "#7a5a33",
            Field = "earth", Slow = true, Aoe = 1,
            Dmg = new() { El = "earth", Mul = 0.25 },
            Desc = "Грязное дно замедляет всех, кто по нему ступает.",
        },
        ["earth+fire"] = new()
        {
            Name = "Лава", Color = "#ff5a1f",
            Field = "fire", Dot = "burn", Lava = true, Aoe = 1,
            Dmg = new() { El = "fire", Mul = 0.6 },
            Statuses = new() { "burn" },
            Desc = "Раскалённая земля горит годами: по ней идти — значит гореть.",
        },
        ["ice+water"] = new()
        {
            Name = "Ледяная корка", Color = "#d8f2ff",
            Field = "ice", Freeze = 0.5, Aoe = 1,
            Dmg = new() { El = "ice", Mul = 0.4 },
            Statuses = new() { "freeze" },
            Desc = "Вода замерзает: враги на льду могут оказаться в ледяном плену.",
        },
        ["electricity+oil"] = new()
        {
            Name = "Взрыв", Color = "#ffe45e",
            Field = "fire", Aoe = 2, Explode = true, Push = true,
            Dmg = new() { El = "electricity", Mul = 1.3 },
            Desc = "Электричество по нефтяной луже — чистая физика: шаровая молния и взрыв.",
        },
        ["air+water"] = new()
        {
            Name = "Туман", Color = "#dfeaff",
            Field = "water", Obscure = true, Aoe = 1,
            Dmg = new() { El = "air", Mul = 0.2 },
            Desc = "Воздух с мокрым паром сгущается в туман, скрывающий всё внутри.",
        },
        ["air+earth"] = new()
        {
            Name = "Пыльный вихрь", Color = "#e8d3a8",
            Field = "air", Obscure = true, Push = true, Aoe = 1,
            Dmg = new() { El = "earth", Mul = 0.45 },
            Desc = "Ветер поднимает пыль и бурю, отбрасывая врагов и перекрывая обзор.",
        },
        ["fire+ice"] = new()
        {
            Name = "Паровый лёд", Color = "#b8e8ff",
            Field = "ice", Aoe = 1, Slow = true, FireBoost = true,
            Dmg = new() { El = "fire", Mul = 0.6 },
            Desc = "Лед испаряется с дымом: зона замедлена, а огонь в ней бьёт сильнее.",
        },
    };

    public static string ComboKey(string a, string b)
    {
        var parts = new[] { a, b };
        Array.Sort(parts);
        return parts[0] + "+" + parts[1];
    }

    public static Combo GetCombo(string a, string b)
    {
        if (string.IsNullOrEmpty(a) || string.IsNullOrEmpty(b)) return null;
        if (a == b) return null;
        return COMBOS.TryGetValue(ComboKey(a, b), out var c) ? c : null;
    }

    // ---- Типы ходов ----
    public static readonly Dictionary<string, TileDef> TILES = new()
    {
        ["FLOOR"]   = new() { Id = 0, Name = "Земля",    Color = "#5d6b47", TopM = Scale.TILE_TOPS["FLOOR"],   Solid = false },
        ["STONE"]   = new() { Id = 1, Name = "Камень",   Color = "#6b6f78", TopM = Scale.TILE_TOPS["STONE"],   Solid = true,
            FootShape = "roundRect", FootHalfW = 0.48, FootHalfH = 0.48, FootCornerR = 0.03, PlatformShape = "roundRect", PlatformHalfW = 0.44, PlatformHalfH = 0.44, PlatformCornerR = 0.02 },
        ["WATER"]   = new() { Id = 2, Name = "Вода",     Color = "#1c5fa8", TopM = Scale.TILE_TOPS["WATER"],   Solid = false, Element = "water" },
        ["OIL"]     = new() { Id = 3, Name = "Нефть",    Color = "#33333c", TopM = Scale.TILE_TOPS["OIL"],     Solid = false, Element = "oil", Fuel = true   },
        ["CRATE"]   = new() { Id = 4, Name = "Ящик",     Color = "#a9793f", TopM = Scale.TILE_TOPS["CRATE"],  StandM = Scale.TILE_STAND["CRATE"],  Solid = true, Jumpable = true, Destructible = true, Hp = 30, Flammable = true, Element = null,
            // Формула крыши (вычислена при регистрации, данные несут результат):
            // FLOOR + TopM*0.9 (меш ящика 90% клеточной высоты) + скос геометрии.
            PlatformM = Scale.FLOOR_TOP_M + Scale.TILE_TOPS["CRATE"] * 0.9 + Scale.CRATE_MESH_BEVEL_M,
            Model = "crate", Movable = true, FootShape = "roundRect", FootHalfW = 0.43, FootHalfH = 0.43, FootCornerR = 0.04, PlatformShape = "roundRect", PlatformHalfW = 0.43, PlatformHalfH = 0.43, PlatformCornerR = 0.05, StaticHalfX = 0.43, StaticHalfY = 0.4, StaticHalfZ = 0.43, Body = new() { Shape = "box", Half = 0.4, Mass = 40, FlightImpact = "damp" }, SceneObject = true, CutTopM = 0.4, CutHp = 15 },
        ["BARREL"]  = new() { Id = 5, Name = "Бочка",    Color = "#7a5230", TopM = Scale.TILE_TOPS["BARREL"], StandM = Scale.TILE_STAND["BARREL"], Solid = true, Jumpable = true, Destructible = true, Hp = 20, Flammable = true, Element = "oil", Explodes = true,
            // Формула крыши: FLOOR + полная высота меша бочки.
            PlatformM = Scale.FLOOR_TOP_M + Scale.TILE_TOPS["BARREL"],
            Model = "barrel", Movable = true, FootShape = "circle", FootR = 0.38, PlatformShape = "circle", PlatformR = 0.34, StaticHalfX = 0.36, StaticHalfY = 0.525, StaticHalfZ = 0.36, SceneObject = true, Body = new() { Shape = "sphere", Half = 0.38, Mass = 60, FlightImpact = "bounce" } },
        ["BUSH"]    = new() { Id = 6, Name = "Куст",     Color = "#3c5a2a", TopM = Scale.TILE_TOPS["BUSH"],   Solid = false, Destructible = true, Hp = 12, Flammable = true, Element = null, SceneObject = true, Model = "bush", Fuel = true },
        ["ICE"]     = new() { Id = 7, Name = "Лед",      Color = "#bfe8ff", TopM = Scale.TILE_TOPS["ICE"],     Solid = false, Meltable = true, MeltTo = "WATER", Element = "ice" },
        ["BRIDGE"]  = new() { Id = 8, Name = "Мост",     Color = "#8a6a3a", TopM = Scale.TILE_TOPS["BRIDGE"], StandM = Scale.TILE_STAND["BRIDGE"], Solid = false, Destructible = true, Hp = 40, Element = null },
        ["CRYSTAL"] = new() { Id = 9, Name = "Кристалл", Color = "#7a5cc4", TopM = Scale.TILE_TOPS["CRYSTAL"], StandM = Scale.TILE_STAND["CRYSTAL"], Solid = true, Jumpable = true, Element = "arcane",
            Model = "crystal", FootShape = "roundRect", FootHalfW = 0.34, FootHalfH = 0.34, FootCornerR = 0.08, PlatformShape = "roundRect", PlatformHalfW = 0.32, PlatformHalfH = 0.32, PlatformCornerR = 0.08, SceneObject = true, StaticHalfX = 0.34, StaticHalfY = 0.5, StaticHalfZ = 0.34 },
        ["LOW_WALL"] = new() { Id = 10, Name = "Невысокая стена", Color = "#8b7355", TopM = Scale.TILE_TOPS["LOW_WALL"], StandM = Scale.TILE_STAND["LOW_WALL"], Solid = true, Destructible = true, Hp = 50, Model = "lowWall", CutTopM = 0.65, CutHp = 25 },
        ["LOW_WALL_TALL"] = new() { Id = 11, Name = "Невысокая стена (1,8 м)", Color = "#7a6a52", TopM = Scale.TILE_TOPS["LOW_WALL_TALL"], StandM = Scale.TILE_STAND["LOW_WALL_TALL"], Solid = true, Destructible = true, Hp = 60, Model = "lowWall", CutTopM = 0.9, CutHp = 30 },
    };

    // ---- Состояния (станы) ----
    public static readonly Dictionary<string, StatusDef> STATUSES = new()
    {
        ["burn"]   = new() { Name = "Горение",    Color = "#ff6a2b", Tick = true,  Dmg = 0.25, El = "fire" },
        ["poison"] = new() { Name = "Отравление", Color = "#7ee063", Tick = true,  Dmg = 0.22, El = "poison" },
        ["stun"]   = new() { Name = "Оглушение",  Color = "#ffe45e", Skip = true },
        ["freeze"] = new() { Name = "Ледяной плен", Color = "#a9e4ff", Skip = true },
        ["slow"]   = new() { Name = "Замедление", Color = "#9fe8ff", Mod = "slow" },
    };

    // ---- Заклинания ----
    public static readonly Dictionary<string, Spell> SPELLS = new()
    {
        ["fireball"] = new() { Id = "fireball", Name = "Огненный шар", Element = "fire", Shape = "zone", Delivery = "projectile", Ap = 1, Mp = 8, Range = 6, Radius = 2, Power = 2.2, Desc = "Летящий шар, взрыв пламени на 2 клетки вокруг цели." },
        ["flameWall"] = new() { Id = "flameWall", Name = "Стена огня", Element = "fire", Shape = "line", Ap = 2, Mp = 14, Range = 5, Length = 4, Power = 1.4, LeavesField = "fire", FieldTurns = 3, Desc = "Строит стену огня на 4 клетки. Горит несколько раундов." },
        ["iceSpear"] = new() { Id = "iceSpear", Name = "Ледяные копья", Element = "ice", Shape = "line", Ap = 1, Mp = 8, Range = 6, Length = 4, Power = 2.0, Desc = "Холодный луч по прямой, замедляет попавших.", Statuses = new() { "slow" } },
        ["frostNova"] = new() { Id = "frostNova", Name = "Морозный шторм", Element = "ice", Shape = "zone", Ap = 2, Mp = 16, Range = 5, Radius = 3, Power = 1.8, Desc = "Вымораживает всех в радиусе 3.", Statuses = new() { "freeze" } },
        ["lightning"] = new() { Id = "lightning", Name = "Молния", Element = "electricity", Shape = "line", Ap = 1, Mp = 9, Range = 7, Length = 5, Power = 2.4, Desc = "Цепной разряд по прямой." },
        ["chainLightning"] = new() { Id = "chainLightning", Name = "Цепная молния", Element = "electricity", Shape = "point", Ap = 2, Mp = 18, Range = 6, Radius = 0, Power = 1.9, Chain = 3, Desc = "Бьёт 3 самых близких врага, перескоки через воду увеличат урон.", Statuses = new() { "stun" } },
        ["createWater"] = new() { Id = "createWater", Name = "Создать воду", Element = "water", Shape = "zone", Ap = 1, Mp = 6, Range = 6, Radius = 2, Power = 0, LeavesField = "water", FieldTurns = 4, Desc = "Вызывает лужу воды — основа для комбинаций." },
        ["mud"] = new() { Id = "mud", Name = "Земляной груз", Element = "earth", Shape = "zone", Ap = 1, Mp = 8, Range = 6, Radius = 2, Power = 1.0, LeavesField = "earth", FieldTurns = 3, Slow = true, Desc = "Грязная лужа замедляет врагов.", Statuses = new() { "slow" } },
        ["stoneSpike"] = new() { Id = "stoneSpike", Name = "Каменный столб", Element = "earth", Shape = "zone", Ap = 2, Mp = 14, Range = 5, Radius = 2, Power = 2.3, Desc = "Каменный столб из-под земли ломает хрупкие ящики.", Statuses = new() {} },
        ["poisonCloud"] = new() { Id = "poisonCloud", Name = "Ядовитое облако", Element = "poison", Shape = "zone", Ap = 1, Mp = 10, Range = 5, Radius = 2, Power = 0.5, LeavesField = "poison", FieldTurns = 3, Dot = "poison", Desc = "Облако яда медленно, но верно убивает." },
        ["oilSlick"] = new() { Id = "oilSlick", Name = "Нефтяная лужа", Element = "oil", Shape = "zone", Ap = 1, Mp = 7, Range = 6, Radius = 2, Power = 0, LeavesField = "oil", FieldTurns = 4, Desc = "Готовая подставка под огненный шар." },
        ["whirlwind"] = new() { Id = "whirlwind", Name = "Вихрь", Element = "air", Shape = "zone", Ap = 2, Mp = 12, Range = 4, Radius = 2, Power = 1.2, Desc = "Смещает врагов и вещи в центр зоны.", Push = true },
        ["arcaneBolt"] = new() { Id = "arcaneBolt", Name = "Магический снаряд", Element = "arcane", Shape = "line", Ap = 1, Mp = 8, Range = 7, Length = 5, Power = 2.1, Desc = "Прямой удар чистой магией. Игнорирует укрытия." },
        ["throwingKnife"] = new() { Id = "throwingKnife", Name = "Метательный нож", Element = "physical", Shape = "line", Delivery = "projectile", Ap = 1, Mp = 0, Range = 6, Length = 6, Power = 2.0, Desc = "Летит по прямой и бьёт первую цель или препятствие." },
        ["telekinesis"] = new() { Id = "telekinesis", Name = "Телекинетика", Element = null, Shape = "point", Ap = 1, Mp = 6, Range = 5, Power = 0, Desc = "Сдвигает врага, ящик или бочку на 2 клетки в сторону.", Push = true, PushForce = 2 },
        ["relocate"] = new() { Id = "relocate", Name = "Перестановка", Element = null, Shape = "relocate", Ap = 1, Mp = 6, Range = 9, Power = 0, Desc = "Переставляет ящик или бочку в любую точку сферы 9 м от места взятия: мышь — горизонталь, Q/E — высота. Отпущенный в воздухе предмет честно падает." },
        ["smokeScreen"] = new() { Id = "smokeScreen", Name = "Завеса дыма", Element = "air", Shape = "zone", Ap = 1, Mp = 8, Range = 5, Radius = 2, Power = 0, LeavesField = "water", FieldTurns = 3, Obscure = true, Desc = "Туман скрывает перемещения." },
        ["summonFire"] = new() { Id = "summonFire", Name = "Призыв: Огненный", Element = "fire", Shape = "point", Ap = 1, Mp = 10, Range = 4, Power = 0, Summon = "fire_elemental", Desc = "Призывает огненного элементаля-союзника. При ударе и смерти поджигает клетки." },
        ["summonWater"] = new() { Id = "summonWater", Name = "Призыв: Водяной", Element = "water", Shape = "point", Ap = 1, Mp = 10, Range = 4, Power = 0, Summon = "water_elemental", Desc = "Призывает водяного элементаля-союзника. Оставляет лужи воды при ударе и смерти." },
        ["summonPoison"] = new() { Id = "summonPoison", Name = "Призыв: Ядовитый", Element = "poison", Shape = "point", Ap = 1, Mp = 10, Range = 4, Power = 0, Summon = "poison_elemental", Desc = "Призывает ядовитого элементаля-союзника. Создаёт ядовитое облако при ударе и смерти." },
        ["gravityZone"] = new() { Id = "gravityZone", Name = "Поле гравитации", Element = "arcane", Shape = "zone", Ap = 1, Mp = 12, Range = 7, Radius = 2, Power = 0, LeavesField = "gravity", FieldTurns = 8, GravityScale = 0.35, Desc = "Зона с пониженной g (0.35×): пропы и прыжки ведут себя легче." },
        ["reverseGravity"] = new() { Id = "reverseGravity", Name = "Перевёрнутая g", Element = "arcane", Shape = "zone", Ap = 2, Mp = 14, Range = 6, Radius = 2, Power = 0, LeavesField = "gravity", FieldTurns = 5, GravityScale = -1.0, Desc = "Зона с гравитацией вверх: предметы отрываются от земли." },
    };

    // ---- Классы героев ----
    public static readonly Dictionary<string, ClassDef> CLASSES = new()
    {
        ["warrior"] = new() { Name = "Воин", Hp = 46, Mp = 8, Str = 4, Dex = 2, Int = 1, Proficiency = "physical", Spells = new() { "throwingKnife", "flameWall", "telekinesis", "relocate", "summonWater" }, StartItems = new() { ["potion"] = 2 }, Desc = "Брона, меч и толстая броня. Низкая магия, но выживаемость." },
        ["mage"] = new() { Name = "Маг", Hp = 28, Mp = 22, Str = 1, Dex = 2, Int = 5, Proficiency = "arcane", Spells = new() { "fireball", "createWater", "lightning", "arcaneBolt", "throwingKnife", "relocate", "gravityZone", "reverseGravity", "summonFire" }, StartItems = new() { ["potion"] = 1 }, Desc = "Полный спектр стихий. Слаб физически, но разрушителен." },
        ["trickster"] = new() { Name = "Трикстер", Hp = 34, Mp = 15, Str = 3, Dex = 4, Int = 3, Proficiency = "mixed", Spells = new() { "throwingKnife", "oilSlick", "whirlwind", "poisonCloud", "telekinesis", "relocate", "summonPoison" }, StartItems = new() { ["potion"] = 2 }, Desc = "Контроль поля: нефть, ветер, облака. Задаёт условия для комбо." },
    };

    public static readonly Dictionary<int, Dictionary<string, List<string>>> LEARN_AT_LEVEL = new()
    {
        [2] = new() { ["mage"] = new() { "iceSpear" }, ["trickster"] = new() { "mud" }, ["warrior"] = new() { "flameWall" } },
        [3] = new() { ["mage"] = new() { "frostNova", "summonWater" }, ["trickster"] = new() { "frostNova", "summonFire" }, ["warrior"] = new() { "mud" } },
        [4] = new() { ["mage"] = new() { "chainLightning" }, ["trickster"] = new() { "fireball" }, ["warrior"] = new() { "frostNova" } },
        [5] = new() { ["mage"] = new() { "smokeScreen" }, ["trickster"] = new() { "lightning" }, ["warrior"] = new() { "arcaneBolt" } },
    };

    // ---- Существа ----
    public static readonly Dictionary<string, CreatureTemplate> CREATURES = new()
    {
        ["goblin"] = new() { Name = "Гоблин", Hp = 22, Mp = 4, Str = 3, Dex = 3, Int = 1, Ai = "melee", Xp = 12, Attack = 5, Reach = 1, Color = "#7fae4a", Spells = new(), HeightM = Scale.ACTOR_HEIGHT["GOBLIN"] },
        ["archer"] = new() { Name = "Стрелок", Hp = 18, Mp = 6, Str = 2, Dex = 4, Int = 2, Ai = "ranged", Xp = 14, Attack = 4, Reach = 4, Color = "#b07a3a", Spells = new(), HeightM = Scale.ACTOR_HEIGHT["HUMAN"] },
        ["brute"] = new() { Name = "Дикарь", Hp = 40, Mp = 0, Str = 5, Dex = 2, Int = 1, Ai = "melee", Xp = 26, Attack = 8, Reach = 1, Color = "#8a5a3a", Spells = new(), HeightM = Scale.ACTOR_HEIGHT["BRUTE"] },
        ["mage_foe"] = new() { Name = "Чернокнижник", Hp = 26, Mp = 18, Str = 1, Dex = 2, Int = 4, Ai = "caster", Xp = 28, Attack = 5, Reach = 5, Color = "#6a4a8a", Spells = new() { "fireball", "lightning" }, HeightM = Scale.ACTOR_HEIGHT["HUMAN"] },
        ["slime"] = new() { Name = "Слизень", Hp = 24, Mp = 0, Str = 2, Dex = 1, Int = 0, Ai = "melee", Xp = 10, Attack = 3, Reach = 1, Color = "#6abf8a", Spells = new(), HeightM = Scale.ACTOR_HEIGHT["SLIME"], OnDeath = new() { Field = "water", Radius = 1 }, Statuses = new() { "poison" } },
        ["fire_elemental"] = new() { Name = "Огненный элементаль", Hp = 22, Mp = 0, Str = 3, Dex = 3, Int = 3, Ai = "melee", Xp = 0, Attack = 5, Reach = 1, Color = "#ff6a2b", Spells = new(), HeightM = Scale.ACTOR_HEIGHT["ELEMENTAL"], IsSummon = true, OnHitField = new() { El = "fire", Turns = 2, Radius = 0 }, OnDeath = new() { Field = "fire", Radius = 1 } },
        ["water_elemental"] = new() { Name = "Водяной элементаль", Hp = 26, Mp = 0, Str = 2, Dex = 3, Int = 3, Ai = "melee", Xp = 0, Attack = 4, Reach = 1, Color = "#2f8fff", Spells = new(), HeightM = Scale.ACTOR_HEIGHT["ELEMENTAL"], IsSummon = true, OnHitField = new() { El = "water", Turns = 3, Radius = 1 }, OnDeath = new() { Field = "water", Radius = 1 } },
        ["poison_elemental"] = new() { Name = "Ядовитый элементаль", Hp = 22, Mp = 0, Str = 2, Dex = 4, Int = 3, Ai = "melee", Xp = 0, Attack = 4, Reach = 1, Color = "#7ee063", Spells = new(), HeightM = Scale.ACTOR_HEIGHT["ELEMENTAL"], IsSummon = true, OnHitField = new() { El = "poison", Turns = 3, Radius = 0 }, OnDeath = new() { Field = "poison", Radius = 1 } },
    };

    // ---- Карта первой миссии ----
    // 0 floor, 1 stone, …, L/l low wall 1.3m, H/h low wall 1.8m (лазать без перчаток)
    /// <summary>Определение карты: тайлы + (опционально) слой рельефа '0'-'9' × 0.3 м.</summary>
    public sealed class MapDef
    {
        public string Id; public string Name; public string[] Rows; public string[] Elev;
        public bool Peaceful; public int SpawnX = 10, SpawnY = 12;
    }

    /// <summary>Карты игры. «Поляна» — стартовая (с врагами); «Холмы» — мирный полигон рельефа.</summary>
    public static readonly Dictionary<string, MapDef> MAPS = new()
    {
        ["hills"] = new MapDef
        {
            Id = "hills", Name = "Холмы (мирная)", Peaceful = true, SpawnX = 10, SpawnY = 8,
            Rows = new[]
            {
                "11111111111111111111",
                "1..................1",
                "1.....cc...........1",
                "1..................1",
                "1..................1",
                "1..................1",
                "1..................1",
                "1...............o..1",
                "1..................1",
                "1..................1",
                "1..~.................",
                "1..................1",
                "1..................1",
                "11111111111111111111",
            },
            Elev = new[]
            {
                "....................",
                ".....11111..........",
                ".....12221.....55...",
                ".....12321.....55...",
                ".....12221.....55...",
                ".....11111.....55...",
                "...............55...",
                "...............55...",
                "....................",
                ".222.................",
                ".2.2................",
                ".222.................",
                "....................",
                "....................",
            },
        },
    };

    /// <summary>Карта по id; null/неизвестный — стартовая «Поляна».</summary>
    public static MapDef ResolveMap(string id) { return id != null && MAPS.TryGetValue(id, out var m) ? m : null; }

    public static readonly string[] STARTER_MAP = new[]
    {
        "11111111111111111111",
        "1..................1",
        "1..44..22..33......1",
        "1..44...L22.33.....1",
        "1..................1",
        "1.....5.....4......H",
        "1...L..............1",
        "1..6....5.....6....1",
        "1..................1",
        "1....77..33..22....H",
        "1....88..33..22....1",
        "1..................1",
        "1..................1",
        "11111111111111111111",
    };
}

// ---- Типы данных конфигурации ----

public class SlamConfig
{
    public int DMG_PER_CELL;
    public int TILE_DMG_PER_CELL;
    public int STUN_MIN_REMAINING;
    public double TIP_RAD;
}

public class Element
{
    public string Id;
    public string Name;
    public string Color;
    public string Glow;
}

public class WeatherDef
{
    public string Id;
    public string Name;
    public string Icon;
    public string Desc;
}

public class WindDir
{
    public int Dx;
    public int Dy;
    public string Name;
    public string Arrow;
}

public class ComboDmg
{
    public string El;
    public double Mul;
}

public class Combo
{
    public string Name;
    public string Color;
    public string Field;
    public ComboDmg Dmg;
    public int Aoe;
    public int Chain;
    public List<string> Statuses;
    public bool Obscure;
    public bool FireBoost;
    public bool Slow;
    public double Freeze;
    public string Dot;
    public bool Explode;
    public bool Push;
    public bool Lava;
    public string Desc;
}

public class TileDef
{
    public int Id;
    public string Name;
    public string Color;
    public double TopM;
    public double? StandM;
    public bool Solid;
    public bool Jumpable;
    public bool Destructible;
    public int Hp;
    public bool Flammable;
    public bool Meltable;
    /// <summary>Во что тает огнём/лавой (ключ TILES; null — не тает). Правило
    /// перехода данными карточки (World.PropagateFields), а не именем тайла.
    /// Инвариант: Meltable ⇔ MeltTo != null (MeltToCardTests).</summary>
    public string MeltTo;
    public bool Explodes;
    public string Element;

    // ==== Карточка сущности (принцип 6 саги, docs/entity-cards.md) ====
    // Пер-типное поведение — ДАННЫМИ: носители (ZoneHole, footprint, статик
    // физики, модель, тело) читают карточку и не знают имён сущностей.
    // Новый тип = одна запись в TILES со всеми полями карточки.

    /// <summary>Хинт модели рендера (JS view3d._makeObjectMesh; "" — модель нет).</summary>
    public string Model = "";
    /// <summary>Подвижный проп: живое тело, перестановка, пуш (IsMovableProp).</summary>
    public bool Movable;
    /// <summary>Силуэт дырки зоны хода: "circle" (FootR) | "roundRect" (FootHalf*). null — нет дырки (по умолчанию Circle(HoleR)).</summary>
    public string FootShape;
    public double FootR = 0.5, FootHalfW = 0.5, FootHalfH = 0.5, FootCornerR = 0.05;
    /// <summary>Площадка прыжка на крыше: "circle" | "roundRect". null — default RoundRect(0.41,0.41,0.05).</summary>
    public string PlatformShape;
    public double PlatformR = 0.41, PlatformHalfW = 0.41, PlatformHalfH = 0.41, PlatformCornerR = 0.05;
    /// <summary>Полуразмер статик-бокса обломков (debris.js); null — обломков нет.</summary>
    public double? StaticHalfX, StaticHalfY, StaticHalfZ;

    /// <summary>Машина состояний (этап 2): высота КУЛЬТИ после разреза (добой
    /// уроном); null — тайл не режется (исчезает целиком). Низкое укрытие:
    /// LOS видит поверх, встать — в лазательном домене ходьбы.</summary>
    public double? CutTopM;

    /// <summary>Hp культи после разреза; null — половина Hp.</summary>
    public int? CutHp;

    /// <summary>Данные несут РЕЗУЛЬТАТ (фаза B, PR-B): высота «крыши» для
    /// подсветки прыжка/лазания; null — generic (StandM ?? TopM ?? пол).
    /// Формула живёт комментарием у карточки в Config и вычислена ОДИН РАЗ
    /// при регистрации. Носитель PlatformSurface.SurfaceM имён не знает.</summary>
    public double? PlatformM;

    /// <summary>Горячая засуха (weather drought) поджигает топливо; false — не топливо.</summary>
    public bool Fuel;

    /// <summary>Клетка рисуется РОВНЫМ ОСНОВАНИЕМ, объект — отдельной сеткой
    /// (куст/ящик/бочка/кристалл; фаза B, C2: носитель props.isSceneObject
    /// читает признак карточки, SCENE_OBJECT_IDS удалён).</summary>
    public bool SceneObject;
    /// <summary>Живое тело физики (подвижные пропы): Shape "box"|"sphere", Half (м), Mass (кг), FlightImpact "bounce"|"damp".</summary>
    public PropBodyCard Body;
}

/// <summary>Живое тело пропа — часть карточки (propBodies.syncProps переопределяет bodySpec).</summary>
public class PropBodyCard
{
    public string Shape = "box";
    public double Half = 0.4;
    public double Mass = 40;
    public string FlightImpact = "damp";
}

public class StatusDef
{
    public string Name;
    public string Color;
    public bool Tick;
    public double Dmg;
    public string El;
    public bool Skip;
    public string Mod;
}

public class Spell
{
    public string Id;
    public string Name;
    public string Element;
    public string Shape;
    public string Delivery;
    public int Ap;
    public int Mp;
    public int Range;
    public int Radius;
    public int Length;
    public double Power;
    public string Desc;
    public string LeavesField;
    public int FieldTurns;
    public List<string> Statuses;
    public bool Push;
    public int PushForce;
    public string Summon;
    public int Chain;
    public int Angle;
    public string Dot;
    public bool Slow;
    public bool Obscure;
    public bool PierceObscure;
    /// <summary>Множитель g для LeavesField (зона гравитации).</summary>
    public double GravityScale;
}

public class ClassDef
{
    public string Name;
    public int Hp;
    public int Mp;
    public int Str;
    public int Dex;
    public int Int;
    public string Proficiency;
    public List<string> Spells;
    public Dictionary<string, int> StartItems;
    public string Desc;
}

public class CreatureOnHitField
{
    public string El;
    public int Turns;
    public int Radius;
}

public class CreatureOnDeath
{
    public string Field;
    public int Radius;
}

public class CreatureTemplate
{
    public string Name;
    public int Hp;
    public int Mp;
    public int Str;
    public int Dex;
    public int Int;
    public string Ai;
    public int Xp;
    public int Attack;
    public int Reach;
    public string Color;
    public List<string> Spells;
    public double HeightM;
    public bool IsSummon;
    public CreatureOnHitField OnHitField;
    public CreatureOnDeath OnDeath;
    public List<string> Statuses;
}
}
