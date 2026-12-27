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
            F("visual.overlay.instMove", 0.05, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Высота инстанс-подсветки клеток движения"),
            F("visual.overlay.instSpell", 0.07, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Высота инстанс-подсветки клеток заклинания"),
            F("visual.overlay.instAoe", 0.09, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Высота инстанс-подсветки клеток зоны поражения"),
            F("visual.overlay.instShade", 0.11, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Высота тени прицеливания"),
            F("visual.overlay.gravityCylinder", 0.05, 0, 1, 0.005, "OVERLAY_LIFT", "visual", "Центр столба гравитации над полом"),
            F("visual.overlay.gravityRing", 0.03, 0, 1, 0.005, "OVERLAY_LIFT", "visual", "Верхнее кольцо столба гравитации"),
            F("visual.overlay.lavaSphere", 0.08, 0, 0.5, 0.005, "OVERLAY_LIFT", "visual", "Сфера лавы над декалью"),

            // ---- Оверлеи: polygonOffset (boardGeom.js) ----
            I("visual.overlay.polygonOffsetFactor", -2, -10, 0, 1, "Оверлеи", "visual", "polygonOffset factor (z-борьба оверлеев)"),
            I("visual.overlay.polygonOffsetUnits", -4, -20, 0, 1, "Оверлеи", "visual", "polygonOffset units (z-борьба оверлеев)"),

            // ---- Ховер-маркер (view3dHover.js) ----
            F("visual.hover.inner", 0.35, 0.05, 0.8, 0.005, "Ховер-маркер", "visual", "Внутренний радиус полосы кольца наведения"),
            F("visual.hover.outer", 0.43, 0.05, 1.0, 0.005, "Ховер-маркер", "visual", "Внешний радиус полосы кольца наведения"),
            F("visual.hover.aa", 0.012, 0.001, 0.1, 0.001, "Ховер-маркер", "visual", "Сглаживание кромки полосы наведения"),
            F("visual.hover.fillFade0", 0.26, 0, 0.8, 0.01, "Ховер-маркер", "visual", "Начало затухания заливки диска наведения"),
            F("visual.hover.fillFade1", 0.38, 0, 1.0, 0.01, "Ховер-маркер", "visual", "Конец затухания заливки диска наведения"),
            F("visual.hover.ringOpacity", 0.55, 0, 1, 0.01, "Ховер-маркер", "visual", "Прозрачность кольца наведения (legacy-марш)"),
            F("visual.hover.discOpacity", 0.2, 0, 1, 0.01, "Ховер-маркер", "visual", "Прозрачность заливки диска наведения"),
            F("visual.hover.foldHeight", 0.12, 0, 0.5, 0.005, "Ховер-маркер", "visual", "Порог перегиба станции на фасад, м"),
            F("visual.hover.foldCos", 0.91, 0.4, 1, 0.005, "Ховер-маркер", "visual", "Порог косинуса перегиба на вертикаль"),
            F("visual.hover.maxDistFactor", 1.6, 1, 3, 0.05, "Ховер-маркер", "visual", "Ограничитель вытягивания станции (× rMid)"),

            // ---- Ховер shell (hoverShell.js) ----
            F("visual.hoverShell.opacity", 0.85, 0, 1, 0.01, "Ховер shell", "visual", "Прозрачность mesh-маркера shell-ховера"),
            F("visual.hoverShell.graze", 0.45, 0, 1, 0.01, "Ховер shell", "visual", "Порог |n·view| перехода в поверхностный проход"),
            F("visual.hoverShell.surfLift", 2.5, 0.5, 6, 0.1, "Ховер shell", "visual", "Старт поверхностного луча над гранью, м"),
            F("visual.hoverShell.radialMinUp", 0.55, 0, 1, 0.01, "Ховер shell", "visual", "Порог |n.y| для радиального прохода"),
            F("visual.hoverShell.rebuildShift", 0.05, 0.01, 0.5, 0.005, "Ховер shell", "visual", "Сдвиг центра → ребилд маркера, м"),

            // ---- Камера (view3dCamera.js) ----
            F("visual.camera.fovTactical", 42, 20, 80, 0.5, "Камера", "visual", "Угол обзора тактической камеры, °"),
            F("visual.camera.fovThird", 52, 25, 90, 0.5, "Камера", "visual", "Угол обзора камеры 3-го лица, °"),
            F("visual.camera.fovFirst", 68, 46, 85, 0.5, "Камера", "visual", "Угол обзора камеры 1-го лица, °"),
            F("visual.camera.baseDistance", 22, 10, 50, 0.5, "Камера", "visual", "Дистанция тактической камеры при zoom=1, м"),
            F("visual.camera.followDist", 4.2, 1.8, 8, 0.1, "Камера", "visual", "Дистанция камеры 3-го лица, м"),
            F("visual.camera.pitchTactical", 0.92, 0.35, 1.25, 0.01, "Камера", "visual", "Наклон тактической камеры, рад"),

            // ---- Свет и тени (view3d.js) ----
            F("visual.light.hemi", 0.62, 0, 3, 0.02, "Свет и тени", "visual", "Яркость полусферического света (ambient)"),
            F("visual.light.sun", 1.6, 0, 5, 0.05, "Свет и тени", "visual", "Яркость направленного солнца"),
            F("visual.light.fill", 0.16, 0, 2, 0.01, "Свет и тени", "visual", "Яркость заполняющего света"),
            F("visual.light.sunX", 8, -30, 30, 0.5, "Свет и тени", "visual", "Позиция солнца X, м"),
            F("visual.light.sunY", 14, 4, 40, 0.5, "Свет и тени", "visual", "Позиция солнца Y, м"),
            F("visual.light.sunZ", 6, -30, 30, 0.5, "Свет и тени", "visual", "Позиция солнца Z, м"),
            F("visual.shadow.bias", -0.0004, -0.01, 0.01, 0.0001, "Свет и тени", "visual", "Shadow map bias"),
            F("visual.shadow.normalBias", 0.02, 0, 0.2, 0.001, "Свет и тени", "visual", "Shadow map normalBias"),

            // ---- Эффекты (view3dFx.js) ----
            I("visual.fx.cutDebrisCount", 10, 0, 40, 1, "Эффекты", "visual", "Число щепок при разрезе пропа"),
            F("visual.fx.cutDebrisPower", 0.8, 0.1, 3, 0.05, "Эффекты", "visual", "Сила разлёта щепок при разрезе"),
            I("visual.fx.explosionDebrisCount", 16, 0, 50, 1, "Эффекты", "visual", "Число обломков взрыва"),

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
            F("physics.restV2", 0.09, 0.001, 1, 0.005, "PropBodies", "physics", "Порог квадрата линейной скорости покоя"),
            F("physics.restW2", 0.06, 0.001, 1, 0.005, "PropBodies", "physics", "Порог квадрата угловой скорости покоя"),
            F("physics.kePerDamage", 120, 10, 500, 5, "PropBodies", "physics", "Джоулей на 1 ед. оценки урона от удара"),
            F("physics.friction", 0.5, 0, 1.5, 0.01, "PropBodies", "physics", "Трение пропов по миру"),
            F("physics.restitution", 0.15, 0, 1, 0.01, "PropBodies", "physics", "Упругость пропов по миру"),
            F("physics.propStaticFriction", 0.4, 0, 1.5, 0.01, "PropBodies", "physics", "Трение пропа по статике (стены)"),
            F("physics.propStaticRestitution", 0.3, 0, 1, 0.01, "PropBodies", "physics", "Упругость пропа по статике (стены)"),
            I("physics.solverIterations", 10, 2, 40, 1, "PropBodies", "physics", "Итераций солвера пропов"),

            // ---- Ragdoll (ragdoll.js) ----
            F("physics.ragdollBaseS", 0.55, 0.1, 2, 0.01, "Ragdoll", "physics", "Базовая длительность физической фазы слэма, с"),
            F("physics.ragdollPerRemainingS", 0.12, 0, 1, 0.01, "Ragdoll", "physics", "Добавка длительности за остаток силы слэма, с"),
            F("physics.ragdollBlendS", 0.45, 0, 2, 0.01, "Ragdoll", "physics", "Возврат позы к idle после слэма, с"),
            F("physics.ragdollDriftMargin", 0.25, 0, 2, 0.01, "Ragdoll", "physics", "Запас перелёта от старта/цели, м"),
            F("physics.ragdollLiftCap", 0.12, 0.01, 1, 0.01, "Ragdoll", "physics", "Максимальный подъём группы над полом за кадр, м"),

            // ---- Обломки (debris.js) ----
            I("physics.debrisMaxStepsPerTick", 4, 1, 10, 1, "Обломки", "physics", "Макс. подшагов физики обломков за кадр"),
        };
    }
}
