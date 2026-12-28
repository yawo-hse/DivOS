using DivOS.Core;

namespace DivOS.Web
{
    /// <summary>
    /// Настройки игры для JS-interop (localStorage через bridge.js).
    /// Поля совпадают с ключами объекта в bridge.js loadSettings/saveSettings.
    /// </summary>
    public class SettingsDto
    {
        // Игра
        public string Difficulty { get; set; } = "normal";
        public bool DynamicWeather { get; set; } = true;
        public bool StickyGloves { get; set; } = true;
        /// <summary>Страж позы на клиенте (js/poseGuard.js): выровнять актёра, если сломана поза.</summary>
        public bool PoseGuard { get; set; } = true;
        /// <summary>Подпись типа тайла над центром клетки (иначе над кольцом hover).</summary>
        public bool HoverLabelAtTileCenter { get; set; } = false;
        /// <summary>Тени от солнца на 3D-доске (направленный свет с картой теней).</summary>
        public bool SunShadows { get; set; } = true;

        // Мастер (LLM)
        public bool LlmEnabled { get; set; } = false;
        public string LlmProvider { get; set; } = "ollama";
        public string LlmBaseUrl { get; set; } = "http://localhost:11434";
        public string LlmModel { get; set; } = "llama3.1:8b";

        // Звук (проценты 0..100 для range-инпутов)
        public int SfxVolumePct { get; set; } = 55;
        public int VoiceVolumePct { get; set; } = 90;
        public bool AudioMuted { get; set; } = false;

        /// <summary>
        /// Горячие клавиши: действие → e.code (Settings UI). Отсутствующее
        /// действие значит «дефолт моста» (HOTKEY_DEFAULTS в js/bridgeHotkeys.js).
        /// </summary>
        public Dictionary<string, string> Hotkeys { get; set; } = new();

        /// <summary>Конвертация в GameOptions ядра.</summary>
        public GameOptions ToOptions() => new()
        {
            Difficulty = Difficulty,
            DynamicWeather = DynamicWeather,
            StickyGloves = StickyGloves,
            LlmEnabled = LlmEnabled,
            LlmProvider = LlmProvider,
            LlmBaseUrl = LlmBaseUrl,
            LlmModel = LlmModel,
            SfxVolume = SfxVolumePct / 100.0,
            VoiceVolume = VoiceVolumePct / 100.0,
            AudioMuted = AudioMuted,
        };
    }
}
