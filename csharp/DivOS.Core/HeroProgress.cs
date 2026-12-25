// ============================================================
// DivOS — прогресс героя между боями кампании.
// Хранится только «сырьё»: класс, уровень, опыт, заклинания, предметы,
// перки и текущее HP. Производные статы (MaxHp/MaxMp/Str/…) не хранятся:
// ApplyTo пересобирает их правилами ядра (Actor.OnLevelUp + перки), поэтому
// снимок нельзя «раздуть» повторным применением бонусов, а правка правил
// уровня автоматически касается и сохранений.
// ============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public sealed class HeroProgress
{
    public string HeroClass { get; set; }
    public int Level { get; set; } = 1;
    public int Xp { get; set; }
    public List<string> Spells { get; set; } = new();
    public Dictionary<string, int> Items { get; set; } = new();
    public List<string> Perks { get; set; } = new();
    /// <summary>HP на начало следующего боя; null — полное.</summary>
    public int? Hp { get; set; }

    /// <summary>Прогресс свежего героя класса (как ActorFactory.CreateHero).</summary>
    public static HeroProgress New(string heroClass)
    {
        var cls = CLASSES[heroClass];
        return new HeroProgress
        {
            HeroClass = heroClass,
            Spells = new List<string>(cls.Spells),
            Items = new Dictionary<string, int>(cls.StartItems),
        };
    }

    /// <summary>Снимок героя после боя. Перки — из прошлого прогресса (у Actor их нет).</summary>
    public static HeroProgress Capture(Actor hero, IEnumerable<string> perks = null)
    {
        return new HeroProgress
        {
            HeroClass = hero.Template,
            Level = hero.Level,
            Xp = hero.Xp,
            Spells = new List<string>(hero.Spells),
            Items = new Dictionary<string, int>(hero.Items),
            Perks = perks != null ? new List<string>(perks) : new List<string>(),
            Hp = hero.Hp,
        };
    }

    public HeroProgress Clone() => FromJson(ToJson());

    /// <summary>
    /// Применяет прогресс к только что созданному герою (ActorFactory.CreateHero
    /// того же класса): уровни проигрываются через Actor.OnLevelUp, затем перки,
    /// затем заклинания/предметы/HP прогресса.
    /// </summary>
    public void ApplyTo(Actor hero)
    {
        if (hero == null) throw new ArgumentNullException(nameof(hero));
        while (hero.Level < Level) { hero.Level += 1; hero.OnLevelUp(); }
        hero.Xp = Xp;
        foreach (var id in Perks)
        {
            if (!Content.PERKS.TryGetValue(id, out var p)) continue;
            hero.MaxHp += p.MaxHpBonus; hero.MaxMp += p.MaxMpBonus;
            hero.Str += p.StrBonus; hero.Dex += p.DexBonus; hero.Int += p.IntBonus;
            hero.Armor += p.ArmorBonus;
        }
        hero.Spells = new List<string>(Spells);
        hero.Items = new Dictionary<string, int>(Items);
        hero.Mp = hero.MaxMp;
        hero.Hp = Hp.HasValue ? Math.Max(1, Math.Min(hero.MaxHp, Hp.Value)) : hero.MaxHp;
    }

    /// <summary>Начисляет опыт по правилам ядра (Actor.GainXp), не дублируя их.</summary>
    public void GainXp(int n)
    {
        if (n <= 0) return;
        var hero = ActorFactory.CreateHero(HeroClass, 0, 0);
        ApplyTo(hero);
        bool leveled = hero.GainXp(n);
        Level = hero.Level; Xp = hero.Xp;
        foreach (var s in hero.Spells) if (!Spells.Contains(s)) Spells.Add(s);
        // OnLevelUp лечит до полного — повышение уровня между боями тоже.
        if (leveled) Hp = null;
    }

    /// <summary>Ссылочная целостность сохранения: пустой список — валидно.</summary>
    public List<string> Validate()
    {
        var errors = new List<string>();
        if (HeroClass == null || !CLASSES.ContainsKey(HeroClass)) errors.Add($"класс: {HeroClass}");
        if (Level < 1) errors.Add($"уровень: {Level}");
        foreach (var s in Spells) if (!SPELLS.ContainsKey(s)) errors.Add($"заклинание: {s}");
        foreach (var i in Items.Keys) if (!Content.ITEMS.ContainsKey(i)) errors.Add($"предмет: {i}");
        foreach (var p in Perks) if (!Content.PERKS.ContainsKey(p)) errors.Add($"перк: {p}");
        return errors;
    }

    public string ToJson() => JsonSerializer.Serialize(this);
    public static HeroProgress FromJson(string json) => JsonSerializer.Deserialize<HeroProgress>(json);
}
}
