// ============================================================
// DivOS — контентный контур: карточки предметов, перков, встреч и кампаний.
// Каркас саги «Кампания» (решение 2026-12): структура данных и связи есть,
// наполнение — в следующей саге. Пока единственная игровая точка входа —
// GameLoop.StartGame, которая берёт спавны из карточки starter_skirmish
// (бывший захардкоженный массив, расстановка байт-в-байт та же).
// Ссылочная целостность (существа/предметы/заклинания/карты) — ContentCardsTests.
// ============================================================

using System.Collections.Generic;
using static DivOS.Core.Config;

namespace DivOS.Core
{

/// <summary>Предмет инвентаря героя (ключ Actor.Items).</summary>
public sealed class ItemDef
{
    public string Id; public string Name; public string Desc;
    /// <summary>Расходуется при использовании (зелье) или пассивен (перчатки).</summary>
    public bool Consumable;
}

/// <summary>
/// Перк — постоянный бонус героя на всю кампанию. Применяется поверх
/// класса и уровня в HeroProgress.ApplyTo (в прогрессе хранятся только id,
/// поэтому бонус не задваивается при повторных снимках).
/// </summary>
public sealed class PerkDef
{
    public string Id; public string Name; public string Desc;
    public int MaxHpBonus; public int MaxMpBonus;
    public int StrBonus; public int DexBonus; public int IntBonus; public int ArmorBonus;
}

/// <summary>Точка спавна существа во встрече.</summary>
public sealed class SpawnDef
{
    public string Template; public int X; public int Y;
    /// <summary>Множитель HP поверх GameOptions.EnemyHpMul (босс — &gt; 1).</summary>
    public double HpMul = 1.0;
    public double DmgMul = 1.0;
    public bool Boss;
}

/// <summary>Награда за победу во встрече.</summary>
public sealed class RewardDef
{
    /// <summary>Бонусный опыт сверх опыта за убийства (правила уровня — Actor.GainXp).</summary>
    public int Xp;
    public Dictionary<string, int> Items = new();
    public List<string> Spells = new();
    /// <summary>Сколько перков предложить на выбор (1 из N); 0 — без перка.</summary>
    public int PerkChoices;
}

/// <summary>
/// Встреча (один бой кампании): карта, стартовые враги, правила режиссёра
/// (бюджет подкреплений, пощада) и награда.
/// </summary>
public sealed class EncounterDef
{
    public string Id; public string Name;
    /// <summary>Id карты Config.MAPS; null — стартовая «Поляна».</summary>
    public string MapId;
    /// <summary>Вступление мастера; null — стандартное.</summary>
    public string Intro;
    public List<SpawnDef> Spawns = new();
    /// <summary>Пул подкреплений режиссёра (ключи CREATURES).</summary>
    public List<string> Reinforcements = new();
    /// <summary>Бюджет угрозы на подкрепления за бой (в единицах Content.ThreatOf).</summary>
    public int ReinforceBudget;
    /// <summary>Каждые N раундов режиссёр может подкрепить врагов; 0 — никогда.</summary>
    public int ReinforceEvery;
    /// <summary>Разрешена одна «пощада» (лечение героя при HP ≤ 25 %).</summary>
    public bool Mercy;
    public bool IsBoss;
    public RewardDef Reward = new();
}

/// <summary>Кампания — упорядоченная цепочка встреч; последняя — финал (босс).</summary>
public sealed class CampaignDef
{
    public string Id; public string Name; public string Desc;
    public List<string> Encounters = new();
}

public static class Content
{
    public const string DefaultEncounterId = "starter_skirmish";

    /// <summary>Цена существа для бюджета режиссёра: его опыт (CreatureTemplate.Xp).</summary>
    public static int ThreatOf(string creature)
    {
        return creature != null && CREATURES.TryGetValue(creature, out var t) ? t.Xp : 0;
    }

    public static readonly Dictionary<string, ItemDef> ITEMS = new()
    {
        ["potion"] = new() { Id = "potion", Name = "Зелье лечения", Desc = "Восстанавливает 35 % макс. HP (GameLoop.UsePotion).", Consumable = true },
        ["stickyGloves"] = new() { Id = "stickyGloves", Name = "Липкие перчатки", Desc = "Позволяют лазать на высокие стены.", Consumable = false },
    };

    public static readonly Dictionary<string, PerkDef> PERKS = new()
    {
        ["tough"] = new() { Id = "tough", Name = "Закалка", Desc = "+8 к макс. HP.", MaxHpBonus = 8 },
        ["deepWell"] = new() { Id = "deepWell", Name = "Глубокий колодец", Desc = "+6 к макс. MP.", MaxMpBonus = 6 },
        ["brawler"] = new() { Id = "brawler", Name = "Драчун", Desc = "+1 к Силе.", StrBonus = 1 },
        ["nimble"] = new() { Id = "nimble", Name = "Ловкач", Desc = "+1 к Ловкости.", DexBonus = 1 },
        ["scholar"] = new() { Id = "scholar", Name = "Книжник", Desc = "+1 к Интеллекту.", IntBonus = 1 },
        ["ironskin"] = new() { Id = "ironskin", Name = "Железная кожа", Desc = "+2 к броне.", ArmorBonus = 2 },
    };

    public static readonly Dictionary<string, EncounterDef> ENCOUNTERS = new()
    {
        // Бывший хардкод GameLoop.StartGame — не менять без осознанного решения
        // (StarterEncounter_IsExactlyTheLegacySkirmish).
        [DefaultEncounterId] = new()
        {
            Id = DefaultEncounterId, Name = "Стычка на поляне",
            Spawns = new()
            {
                new SpawnDef { Template = "goblin", X = 2, Y = 3 }, new SpawnDef { Template = "goblin", X = 5, Y = 3 },
                new SpawnDef { Template = "archer", X = 16, Y = 3 }, new SpawnDef { Template = "slime", X = 7, Y = 9 },
                new SpawnDef { Template = "brute", X = 16, Y = 10 }, new SpawnDef { Template = "mage_foe", X = 14, Y = 6 },
            },
            Reinforcements = new() { "goblin", "slime" }, ReinforceBudget = 24, ReinforceEvery = 3, Mercy = true,
            Reward = new() { Xp = 20, Items = new() { ["potion"] = 1 }, PerkChoices = 2 },
        },
        ["ruins_patrol"] = new()
        {
            Id = "ruins_patrol", Name = "Патруль у руин",
            Intro = "Патруль чернокнижника прочёсывает руины. Стрелки держат дальние подходы.",
            Spawns = new()
            {
                new SpawnDef { Template = "archer", X = 16, Y = 3 }, new SpawnDef { Template = "goblin", X = 2, Y = 3 },
                new SpawnDef { Template = "slime", X = 7, Y = 9 }, new SpawnDef { Template = "brute", X = 16, Y = 10 },
            },
            Reinforcements = new() { "goblin", "archer", "slime" }, ReinforceBudget = 28, ReinforceEvery = 3, Mercy = true,
            Reward = new() { Xp = 30, Items = new() { ["potion"] = 1 }, Spells = new() { "mud" }, PerkChoices = 3 },
        },
        ["warlock_boss"] = new()
        {
            Id = "warlock_boss", Name = "Чернокнижник", IsBoss = true,
            Intro = "Чернокнижник ждёт в центре поля. Его свита уже здесь.",
            Spawns = new()
            {
                new SpawnDef { Template = "mage_foe", X = 14, Y = 6, HpMul = 3.0, DmgMul = 1.25, Boss = true },
                new SpawnDef { Template = "goblin", X = 2, Y = 3 }, new SpawnDef { Template = "goblin", X = 5, Y = 3 },
            },
            Reinforcements = new() { "goblin", "brute" }, ReinforceBudget = 40, ReinforceEvery = 2, Mercy = false,
            Reward = new() { Xp = 0 },
        },
    };

    public static readonly Dictionary<string, CampaignDef> CAMPAIGNS = new()
    {
        ["prologue"] = new()
        {
            Id = "prologue", Name = "Пролог", Desc = "Вертикальный срез: две стычки и босс (заготовка).",
            Encounters = new() { DefaultEncounterId, "ruins_patrol", "warlock_boss" },
        },
    };
}
}
