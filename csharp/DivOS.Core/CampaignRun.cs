// ============================================================
// DivOS — забег по кампании (машина состояний, без UI).
//   Start → [встреча i: GameLoop.StartEncounter(Current, Progress)]
//         → CompleteEncounter(outcome, HeroProgress.Capture(hero, Progress.Perks))
//         → победа: награда, PerkOffer (1 из N) → ChoosePerk → следующая встреча
//         → поражение: забег окончен.
// Всё состояние сериализуемо (ToJson/FromJson) — основа сохранения
// (позже: localStorage на стороне Blazor). Случайность — только DetRng от Seed.
// ============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace DivOS.Core
{

public enum CampaignStatus { InProgress = 0, Victory = 1, Defeat = 2 }

/// <summary>
/// Детерминированный ГПСЧ (mulberry32): одинаковая последовательность на любом
/// рантайме — для воспроизводимых тестов и сохранений (не Random.Shared).
/// </summary>
public sealed class DetRng
{
    private uint _s;
    public DetRng(int seed) { _s = unchecked((uint)seed); }
    public uint NextUInt()
    {
        unchecked
        {
            _s += 0x6D2B79F5u;
            uint t = _s;
            t = (t ^ (t >> 15)) * (t | 1u);
            t ^= t + (t ^ (t >> 7)) * (t | 61u);
            return t ^ (t >> 14);
        }
    }
    /// <summary>[0, n)</summary>
    public int Next(int n) { return n <= 0 ? 0 : (int)(NextUInt() % (uint)n); }
}

public sealed class CampaignRun
{
    public const int SaveVersion = 1;

    public int Version { get; set; } = SaveVersion;
    public string CampaignId { get; set; }
    public int Index { get; set; }
    public CampaignStatus Status { get; set; }
    public int Seed { get; set; }
    public HeroProgress Progress { get; set; }
    /// <summary>Перки, предложенные после победы (ждут ChoosePerk).</summary>
    public List<string> PerkOffer { get; set; } = new();

    [JsonIgnore]
    public CampaignDef Campaign => Content.CAMPAIGNS[CampaignId];

    /// <summary>Текущая встреча; null — забег окончен.</summary>
    [JsonIgnore]
    public EncounterDef Current =>
        Status == CampaignStatus.InProgress && Index < Campaign.Encounters.Count
            ? Content.ENCOUNTERS[Campaign.Encounters[Index]] : null;

    public static CampaignRun Start(string campaignId, string heroClass, int seed = 1)
    {
        if (!Content.CAMPAIGNS.ContainsKey(campaignId)) throw new ArgumentException($"нет кампании {campaignId}");
        return new CampaignRun
        {
            CampaignId = campaignId, Index = 0, Status = CampaignStatus.InProgress, Seed = seed,
            Progress = HeroProgress.New(heroClass),
        };
    }

    /// <summary>
    /// Итог встречи. after — снимок героя после боя (HeroProgress.Capture);
    /// не мутируется. Победа: награда и переход; иное — поражение.
    /// </summary>
    public void CompleteEncounter(string outcome, HeroProgress after)
    {
        var enc = Current ?? throw new InvalidOperationException("забег окончен");
        if (outcome != "victory") { Status = CampaignStatus.Defeat; PerkOffer.Clear(); return; }

        var p = (after ?? Progress).Clone();
        var r = enc.Reward;
        foreach (var kv in r.Items) p.Items[kv.Key] = (p.Items.TryGetValue(kv.Key, out var n) ? n : 0) + kv.Value;
        foreach (var s in r.Spells) if (!p.Spells.Contains(s)) p.Spells.Add(s);
        Progress = p;
        p.GainXp(r.Xp);

        Index += 1;
        PerkOffer = r.PerkChoices > 0 ? MakePerkOffer(r.PerkChoices) : new List<string>();
        if (Index >= Campaign.Encounters.Count) Status = CampaignStatus.Victory;
    }

    /// <summary>
    /// Детерминированный выбор n разных перков, которых у героя нет
    /// (зависит только от Seed, Index и уже взятых перков).
    /// </summary>
    public List<string> MakePerkOffer(int n)
    {
        var pool = Content.PERKS.Keys.Where(k => !Progress.Perks.Contains(k)).ToList();
        var rng = new DetRng(unchecked(Seed * 7919 + Index * 104729 + Progress.Perks.Count * 31));
        var offer = new List<string>();
        while (offer.Count < n && pool.Count > 0)
        {
            int i = rng.Next(pool.Count);
            offer.Add(pool[i]); pool.RemoveAt(i);
        }
        return offer;
    }

    /// <summary>Взять перк: существует, ещё не взят и (если есть предложение) входит в него.</summary>
    public bool ChoosePerk(string id)
    {
        if (id == null || !Content.PERKS.ContainsKey(id) || Progress.Perks.Contains(id)) return false;
        if (PerkOffer.Count > 0 && !PerkOffer.Contains(id)) return false;
        Progress.Perks.Add(id);
        PerkOffer.Clear();
        return true;
    }

    public string ToJson() => JsonSerializer.Serialize(this);

    public static CampaignRun FromJson(string json)
    {
        var run = JsonSerializer.Deserialize<CampaignRun>(json);
        if (run == null || run.Version != SaveVersion) throw new InvalidOperationException($"несовместимое сохранение (версия {run?.Version})");
        if (!Content.CAMPAIGNS.ContainsKey(run.CampaignId ?? "")) throw new InvalidOperationException($"нет кампании {run.CampaignId}");
        return run;
    }
}
}
