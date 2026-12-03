// ============================================================
// DivOS — настройки игры. Передаются в GameLoop.StartGame и
// применяются к миру, герою и врагам. Хранятся в браузере
// (localStorage) через bridge.js, в ядре — только данные.
// ============================================================
using System;
using System.Collections.Generic;

namespace DivOS.Core
{

public class GameOptions
{
    // ---- Игра ----
    /// <summary>easy | normal | hard — множители HP и урона врагов.</summary>
    public string Difficulty = "normal";
    /// <summary>Динамическая погода: меняется каждый раунд.</summary>
    public bool DynamicWeather = true;
    /// <summary>Липкие перчатки: герой лезет по отвесным стенам.</summary>
    public bool StickyGloves = true;

    // ---- Мастер (LLM) ----
    public bool LlmEnabled = false;
    public string LlmProvider = "ollama"; // ollama | openai
    public string LlmBaseUrl = "http://localhost:11434";
    public string LlmModel = "llama3.1:8b";

    // ---- Звук ----
    public double SfxVolume = 0.55;   // 0..1
    public double VoiceVolume = 0.90; // 0..1
    public bool AudioMuted = false;

    // ---- Множители сложности ----
    public static readonly IReadOnlyDictionary<string, double> DifficultyHpMul = new Dictionary<string, double>
    {
        ["easy"] = 0.7, ["normal"] = 1.0, ["hard"] = 1.3,
    };
    public static readonly IReadOnlyDictionary<string, double> DifficultyDmgMul = new Dictionary<string, double>
    {
        ["easy"] = 0.8, ["normal"] = 1.0, ["hard"] = 1.2,
    };

    public double EnemyHpMul => DifficultyHpMul.TryGetValue(Difficulty ?? "normal", out var v) ? v : 1.0;
    public double EnemyDmgMul => DifficultyDmgMul.TryGetValue(Difficulty ?? "normal", out var v) ? v : 1.0;

    /// <summary>Конфиг для DM.SetConfig — собирается из полей LLM.</summary>
    public Dictionary<string, object> DmConfig() => new()
    {
        ["enabled"] = LlmEnabled,
        ["provider"] = LlmProvider ?? "ollama",
        ["baseUrl"] = LlmBaseUrl ?? "",
        ["model"] = LlmModel ?? "",
    };
}
}
