// =============================================================
// Фаза B «Единый рантайм-источник» (docs/entity-cards.md, PR-A):
// обобщённый маппинг карточек ядра (Config.TILES/SPELLS/ELEMENTS) в MetaDto.
//
// Формула: рантайм-источник ОДИН на сторону — C# читает только карточки,
// JS только мету снапшота. Второе представление существует лишь как
// golden-фикстура + тесты (MetaGoldenTests ↔ test/meta_parity.test.mjs).
//
// Белый список имён ПОЛЕЙ ядра: чтение — GetField (карточки — публичные
// поля), запись — GetProperty (DTO). Поле в белом списке, но без
// одноимённого свойства DTO = ломающаяся ошибка: дрейф «новое поле ядра
// не доехало до JS» не может пройти тихо. Поля вне обоих списков ловит
// MetaGoldenTests.Every_Core_Field_Is_Classified.
//
// Reflection одноразовый при старте; trimmer в Web не настроен (csproj без
// PublishTrimmed) — при включении обрезки добавить [DynamicDependency] на
// TileDef/PropBodyCard/Spell/Element.
// =============================================================

using System;
using System.Collections.Generic;
using DivOS.Core;

namespace DivOS.Web
{

public static class MetaBuilder
{
    /// <summary>TileDef → TileMetaDto: все поля карточки едут в JS.</summary>
    public static readonly string[] TileFields =
    {
        "Id", "Name", "Color", "Solid", "TopM", "StandM", "Jumpable", "Destructible", "Hp",
        "Flammable", "Explodes", "Meltable", "Element",
        "Model", "Movable",
        "FootShape", "FootR", "FootHalfW", "FootHalfH", "FootCornerR",
        "PlatformShape", "PlatformR", "PlatformHalfW", "PlatformHalfH", "PlatformCornerR",
        "StaticHalfX", "StaticHalfY", "StaticHalfZ",
        "CutTopM", "CutHp", "Hp", "PlatformM", "Fuel", "SceneObject",
    };

    /// <summary>PropBodyCard → PropBodyDto (вложенное тело пропа).</summary>
    public static readonly string[] TileBodyFields = { "Shape", "Half", "Mass", "FlightImpact" };

    /// <summary>Spell → SpellDto: только рендер-поля. Правила ядра (Power,
    /// Push, Statuses, …) — в SpellDeny: JS их не решает, а исполняет ядро.</summary>
    public static readonly string[] SpellFields =
    {
        "Id", "Name", "Desc", "Element", "Shape", "Delivery", "Ap", "Mp", "Range", "Radius", "Length", "Angle",
    };

    /// <summary>Element → ElementDto: цвета и заголовок стихии (рендер-текст
    /// float-логов ui.js). Правил у стихий нет.</summary>
    public static readonly string[] ElementFields = { "Color", "Glow", "Name" };

    /// <summary>Combo → ComboDto: ВСЕ параметры комбо — правило целиком
    /// (JS-ядро headless исполняет те же числа из parity-фикстуры).</summary>
    public static readonly string[] ComboFields =
    {
        "Name", "Color", "Field", "Aoe", "Chain", "Statuses", "Obscure", "FireBoost", "Slow",
        "Freeze", "Dot", "Explode", "Push", "Lava", "Desc",
    };
    public static readonly string[] ComboDmgFields = { "El", "Mul" };
    public static readonly string[] ComboDeny = { "Dmg" }; // вложенный урон мапится отдельно — ComboDmgFields → ComboDmgDto

    /// <summary>StatusDef → StatusDto: имя/цвет (рендер) + tick/dmg/el/skip/mod
    /// (правила JS-ядра — parity-фикстура).</summary>
    public static readonly string[] StatusFields = { "Name", "Color", "Tick", "Dmg", "El", "Skip", "Mod" };
    public static readonly string[] StatusDeny = System.Array.Empty<string>();

    /// <summary>Поля ядра, ОСТАЮЩИЕСЯ в ядре (denylist с комментарием):
    /// их нет в JS-рантайме, и parity их не проверяет.</summary>
    public static readonly string[] TileDeny =
    {
        "Body",   // вложенное тело мапится отдельно — TileBodyFields → PropBodyDto
        "MeltTo", // правило перехода ядра (World.PropagateFields); JS видит итог через Meltable/тип клетки
    };
    public static readonly string[] TileBodyDeny = System.Array.Empty<string>();
    public static readonly string[] SpellDeny =
    {
        "Power", "LeavesField", "FieldTurns", "Statuses", "Push", "PushForce",
        "Summon", "Chain", "Dot", "Slow", "Obscure", "PierceObscure", "GravityScale", // правила ядра — не рендер
    };
    public static readonly string[] ElementDeny = { "Id" }; // ключ словаря Elements — не данные

    static object ReadMember(object src, string name)
    {
        var f = src.GetType().GetField(name);
        if (f != null) return f.GetValue(src);
        var p = src.GetType().GetProperty(name);
        if (p != null) return p.GetValue(src);
        throw new InvalidOperationException($"MetaBuilder: у {src.GetType().Name} нет члена «{name}» — опечатка в белом списке");
    }

    static void Copy(object src, object dst, IEnumerable<string> names)
    {
        var dt = dst.GetType();
        foreach (var n in names)
        {
            var p = dt.GetProperty(n)
                ?? throw new InvalidOperationException($"MetaBuilder: у {dt.Name} нет свойства «{n}» — новое поле ядра не доедет до JS (дрейф)");
            p.SetValue(dst, ReadMember(src, n));
        }
    }

    public static MetaDto Build(string heroClass)
    {
        var meta = new MetaDto { ClassName = Config.CLASSES.GetValueOrDefault(heroClass)?.Name ?? heroClass };
        foreach (var kv in Config.SPELLS)
        {
            var dto = new SpellDto();
            Copy(kv.Value, dto, SpellFields);
            meta.Spells[kv.Key] = dto;
        }
        foreach (var kv in Config.ELEMENTS)
        {
            var dto = new ElementDto();
            Copy(kv.Value, dto, ElementFields);
            meta.Elements[kv.Key] = dto;
        }
        foreach (var kv in Config.COMBOS)
        {
            var dto = new ComboDto();
            Copy(kv.Value, dto, ComboFields);
            if (kv.Value.Dmg != null)
            {
                var dd = new ComboDmgDto();
                Copy(kv.Value.Dmg, dd, ComboDmgFields);
                dto.Dmg = dd;
            }
            meta.Combos[kv.Key] = dto;
        }
        foreach (var kv in Config.STATUSES)
        {
            var dto = new StatusDto();
            Copy(kv.Value, dto, StatusFields);
            meta.Statuses[kv.Key] = dto;
        }
        foreach (var kv in Config.TILES)
        {
            var t = kv.Value;
            var dto = new TileMetaDto();
            Copy(t, dto, TileFields);
            if (t.Body != null)
            {
                var bd = new PropBodyDto();
                Copy(t.Body, bd, TileBodyFields);
                dto.Body = bd;
            }
            meta.Tiles[t.Id] = dto;
        }
        return meta;
    }
}

}
