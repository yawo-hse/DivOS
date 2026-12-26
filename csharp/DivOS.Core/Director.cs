// ============================================================
// DivOS — режиссёр раунда (контентный контур).
// Контракт: режиссёр по DirectorContext предлагает ParsedResponse
// (реплика + событие + действия) — тот же формат, что парсит DM.Parse из
// ответа LLM. Применяет предложение только ядро (DM.RunDirectorRound →
// ApplyEvent/ApplyActions): несуществующие существа/заклинания отбрасываются,
// подкрепления режутся бюджетом встречи. Поэтому LLM подменяет скрипт без
// доверия к нему: FallbackDirector(LlmDirector, ScriptedDirector).
// Пока GameLoop ведёт раунды старым DM.RunRound; переключение — в саге «Кампания».
// ============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace DivOS.Core
{

/// <summary>Сжатое состояние боя для режиссёра (скрипт или LLM).</summary>
public sealed class DirectorContext
{
    public int Turn;
    public int HeroHp; public int HeroMaxHp; public int HeroLevel = 1;
    public int EnemiesAlive;
    public string Weather;
    public string PlayerText;
    public EncounterDef Encounter;
    /// <summary>Сколько бюджета подкреплений уже потрачено в этом бою.</summary>
    public int ReinforceSpent;
    public bool MercyUsed;

    public int ReinforceLeft => Math.Max(0, (Encounter?.ReinforceBudget ?? 0) - ReinforceSpent);
}

public interface IDirector
{
    /// <summary>"script" | "llm" — для RoundResult.Source и статуса мастера.</summary>
    string Source { get; }
    /// <summary>Предложение на раунд; null — «нечего сказать» (FallbackDirector уйдёт на запасной).</summary>
    Task<ParsedResponse> PlanRoundAsync(DirectorContext ctx);
}

/// <summary>
/// Скриптовый режиссёр: детерминирован от сида. Приоритеты:
/// 1) пощада (один раз за бой, HP ≤ 25 %, если встреча разрешает);
/// 2) подкрепление каждые ReinforceEvery раундов, если хватает бюджета угрозы;
/// 3) иначе — только реплика.
/// </summary>
public sealed class ScriptedDirector : IDirector
{
    private readonly DetRng _rng;
    public string Source => "script";
    public ScriptedDirector(int seed = 1) { _rng = new DetRng(seed); }

    static readonly string[] Calm =
    {
        "Раунд {0}. Поле затихло, но враги ({1}) не отступают.",
        "Ветер несёт запах гари. Противников на поле: {1}.",
        "Стихии ждут искры. Используй рельеф, пока враги перегруппировываются.",
    };

    public Task<ParsedResponse> PlanRoundAsync(DirectorContext ctx)
    {
        var enc = ctx.Encounter;
        var r = new ParsedResponse { Event = new DMEvent { Type = "none" } };

        if (enc?.Mercy == true && !ctx.MercyUsed && ctx.HeroMaxHp > 0 && ctx.HeroHp * 4 <= ctx.HeroMaxHp)
        {
            int amount = Math.Max(1, (int)Math.Round(ctx.HeroMaxHp * 0.3, MidpointRounding.AwayFromZero));
            r.Event = new DMEvent { Type = "heal", Amount = amount };
            r.Narration = "Мастер даёт передышку: раны затягиваются.";
            return Task.FromResult(r);
        }

        if (enc != null && enc.ReinforceEvery > 0 && ctx.Turn > 0 && ctx.Turn % enc.ReinforceEvery == 0)
        {
            int left = ctx.ReinforceLeft;
            var pool = enc.Reinforcements.Where(c => Config.CREATURES.ContainsKey(c) && Content.ThreatOf(c) > 0 && Content.ThreatOf(c) <= left).ToList();
            if (pool.Count > 0)
            {
                string c = pool[_rng.Next(pool.Count)];
                r.Event = new DMEvent { Type = "spawn", Creature = c, Count = 1 };
                r.Narration = $"Из-за деревьев выходит подкрепление: {Config.CREATURES[c].Name}.";
                return Task.FromResult(r);
            }
        }

        r.Narration = string.Format(Calm[_rng.Next(Calm.Length)], ctx.Turn, ctx.EnemiesAlive);
        return Task.FromResult(r);
    }
}

/// <summary>
/// Адаптер LLM поверх существующего DM (BuildMessages → CallLLM → Parse).
/// Пока транспорт не реализован (DM.CallLLM), офлайн возвращает null.
/// </summary>
public sealed class LlmDirector : IDirector
{
    private readonly DM _dm; private readonly Actor _hero;
    public string Source => "llm";
    public LlmDirector(DM dm, Actor hero) { _dm = dm; _hero = hero; }

    public async Task<ParsedResponse> PlanRoundAsync(DirectorContext ctx)
    {
        if (!_dm.Config_.Enabled) return null;
        if (!await _dm.Ping()) return null;
        var raw = await _dm.CallLLM(_dm.BuildMessages(_hero, ctx.PlayerText));
        return _dm.Parse(raw);
    }
}

/// <summary>Основной режиссёр (LLM) с откатом на запасной (скрипт) при ошибке или молчании.</summary>
public sealed class FallbackDirector : IDirector
{
    private readonly IDirector _primary, _fallback;
    public string LastSource { get; private set; }
    public string LastError { get; private set; }
    public string Source => LastSource ?? _primary.Source;
    public FallbackDirector(IDirector primary, IDirector fallback) { _primary = primary; _fallback = fallback; }

    public async Task<ParsedResponse> PlanRoundAsync(DirectorContext ctx)
    {
        LastError = null;
        try
        {
            var r = await _primary.PlanRoundAsync(ctx);
            if (r != null) { LastSource = _primary.Source; return r; }
        }
        catch (Exception e) { LastError = e.Message; }
        LastSource = _fallback.Source;
        return await _fallback.PlanRoundAsync(ctx);
    }
}
}
