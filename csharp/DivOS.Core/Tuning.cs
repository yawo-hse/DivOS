// =============================================================
// DivOS — реестр настроек (визуал + физика). ЕДИНСТВЕННЫЙ источник:
// ключ group.name, тип, дефолт, min/max/шаг, группа, подсказка, область
// (правило/визуал), флаг «задевает golden».
//
// JS-зеркало (js/tuning.js) генерируется из test/fixtures/golden-tuning.json
// скриптом tools/gen-tuning.mjs (как js/config.js из golden-meta.json).
// Геймплейные константы (АП, урон и т.п.) сюда намеренно НЕ входят.
// =============================================================
using System.Collections.Generic;

namespace DivOS.Core
{
    public sealed class TuningParam
    {
        public string Key { get; set; } = "";
        /// <summary>float | int | bool | enum</summary>
        public string Type { get; set; } = "float";
        public double Default { get; set; }
        public double Min { get; set; }
        public double Max { get; set; }
        public double Step { get; set; } = 0.01;
        public string Group { get; set; } = "";
        /// <summary>visual | physics</summary>
        public string Area { get; set; } = "visual";
        public string Hint { get; set; } = "";
        public bool TouchesGolden { get; set; }
        public List<string>? EnumValues { get; set; }
        public string? EnumDefault { get; set; }
    }

    public static class Tuning
    {
        static TuningParam F(string key, double def, double min, double max, double step,
            string group, string area, string hint, bool golden = false) =>
            new() { Key = key, Type = "float", Default = def, Min = min, Max = max, Step = step, Group = group, Area = area, Hint = hint, TouchesGolden = golden };

        static TuningParam I(string key, int def, int min, int max, int step,
            string group, string area, string hint) =>
            new() { Key = key, Type = "int", Default = def, Min = min, Max = max, Step = step, Group = group, Area = area, Hint = hint };

        public static readonly List<TuningParam> All = new()
        {
            // ---- OVERLAY_LIFT (boardGeom.js) ----
            F("visual.overlay.fill", 0.03, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Заливка зоны над рельефом/крышей пропа"),
            F("visual.overlay.ribbonAboveFill", 0.02, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Лента над заливкой квада"),
            F("visual.overlay.outlineRibbon", 0.12, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Контур зоны хода над землёй"),
            F("visual.overlay.flatWalkFill", 0.11, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Плоская заливка зоны хода над полом"),
            F("visual.overlay.terrainOutlineDelta", 0.108, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Дельта ленты рельефа поверх fillLift"),
            F("visual.overlay.castZoneRibbon", 0.08, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Контур зоны каста и сферы перестановки"),
            F("visual.overlay.aimGeoRibbon", 0.10, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Линия и лента прицела заклинаний"),
            F("visual.overlay.hoverNormal", 0.03, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Отступ ховер-кольца вдоль нормали"),
            F("visual.overlay.hoverRingPlatform", 0.05, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Кольцо ховера над платформой"),
            F("visual.overlay.hoverRingGround", 0.10, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Кольцо ховера над грунтом"),
            F("visual.overlay.labelAboveRing", 0.35, 0, 1.5, 0.01, "OVERLAY_LIFT", "visual", "Подпись над кольцом курсора"),
            F("visual.overlay.labelAboveProp", 0.42, 0, 1.5, 0.01, "OVERLAY_LIFT", "visual", "Подпись над пропом"),
            F("visual.overlay.labelAboveActor", 0.38, 0, 1.5, 0.01, "OVERLAY_LIFT", "visual", "Подпись над актёром"),
            F("visual.overlay.labelAboveWall", 0.55, 0, 1.5, 0.01, "OVERLAY_LIFT", "visual", "Подпись над стеной"),
            F("visual.overlay.fieldMarker", 0.06, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Базовая высота маркера поля над грунтом"),

            // ---- Квады пропов (view3dZones.js) ----
            new()
            {
                Key = "visual.propQuadTiltMode", Type = "enum", Default = 0, Group = "Квады пропов", Area = "visual",
                Hint = "Наклон квада на грани пропа: face — по углам грани, flat — плоский по roof",
                EnumValues = new() { "face", "flat" }, EnumDefault = "face",
            },

            // ---- PropBodies (propBodies.js) ----
            I("physics.restMs", 300, 50, 2000, 10, "PropBodies", "physics", "Покой → кандидат на репорт клетки, мс"),
            I("physics.settleReportMs", 350, 50, 3000, 10, "PropBodies", "physics", "Мс покоя до репорта клетки"),
            F("physics.impactV", 1.5, 0.2, 10, 0.1, "PropBodies", "physics", "Порог факта удара, м/с"),
            I("physics.debounceMs", 500, 50, 3000, 10, "PropBodies", "physics", "Дебаунс на пару тело-цель, мс"),
            F("physics.proxyR", 0.55, 0.1, 1.5, 0.01, "PropBodies", "physics", "Радиус сферы-прокси актёра"),
            F("physics.proxyH", 0.85, 0, 2, 0.01, "PropBodies", "physics", "Центр прокси над стопами"),
            F("physics.gravity", 9.82, 0, 30, 0.1, "PropBodies", "physics", "Ускорение свободного падения, м/с²"),
        };
    }
}
