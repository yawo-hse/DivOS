// ============================================================
// DivOS — масштаб мира: 1 клетка = 1 м, вертикаль = метры
// Прямой перенос js/scale.js без рефакторинга.
// ============================================================

using System;
using System.Collections.Generic;

namespace DivOS.Core
{

public static class Scale
{
    public const double CELL_M = 1;
    public const double FLOOR_TOP_M = 0.05;
    /// <summary>Скос ExtrudeGeometry у ящика — к видимой крышке (js CRATE_MESH_BEVEL_M).</summary>
    public const double CRATE_MESH_BEVEL_M = 0.06;

    // Высоты верха меша по типам объектов (м).
    public static readonly Dictionary<string, double> TILE_TOPS = new()
    {
        ["FLOOR"] = FLOOR_TOP_M,
        ["STONE"] = 2.8,
        ["WATER"] = FLOOR_TOP_M,
        ["OIL"] = FLOOR_TOP_M,
        ["CRATE"] = 0.8,
        ["BARREL"] = 1.05,
        ["BUSH"] = 1.0,
        ["ICE"] = FLOOR_TOP_M,
        ["LOW_WALL"] = 1.3,
        ["LOW_WALL_TALL"] = 1.8,
        ["BRIDGE"] = 0.22,
        ["CRYSTAL"] = 1.75,
    };

    // Где стоят ноги при опоре на объект (м). 0 — уровень земли.
    public static readonly Dictionary<string, double> TILE_STAND = new()
    {
        ["CRATE"] = TILE_TOPS["CRATE"],
        ["BARREL"] = TILE_TOPS["BARREL"],
        ["LOW_WALL"] = TILE_TOPS["LOW_WALL"],
        ["LOW_WALL_TALL"] = TILE_TOPS["LOW_WALL_TALL"],
        ["CRYSTAL"] = TILE_TOPS["CRYSTAL"],
        ["BRIDGE"] = 0.15,
    };

    // Рост людей и существ (м).
    public static readonly Dictionary<string, double> ACTOR_HEIGHT = new()
    {
        ["HERO"] = 1.75,
        ["GOBLIN"] = 1.35,
        ["HUMAN"] = 1.72,
        ["BRUTE"] = 1.95,
        ["SLIME"] = 0.55,
        ["ELEMENTAL"] = 1.85,
    };

    public const int MOVE_MS_PER_CELL = 300;
    public const double ACTOR_RIG_REF_M = 1.75;
    public const double EYE_HEIGHT_M = 1.62;

    public static double EyeHeightM(Actor actor)
    {
        double h = ActorHeightM(actor);
        return (EYE_HEIGHT_M / ACTOR_RIG_REF_M) * h;
    }

    /// <summary>Рост в приседе относительно эталона героя 1.75 → 1.1 м.</summary>
    public const double CROUCH_HEIGHT_M = 1.1;
    public const double CROUCH_HEIGHT_FACTOR = CROUCH_HEIGHT_M / ACTOR_RIG_REF_M;

    public static double ActorHeightM(Actor actor)
    {
        double h = actor?.HeightM ?? ACTOR_HEIGHT["HERO"] * (actor?.Size ?? 1);
        if (actor != null && actor.Crouched) h *= CROUCH_HEIGHT_FACTOR;
        return h;
    }

    /// <summary>Высота пуска снаряда/луча: грудь, пропорционально текущему росту.</summary>
    public static double LaunchHeightM(Actor actor) => ActorHeightM(actor) * (1.1 / ACTOR_RIG_REF_M);

    // Deprecated alias для TILE_TOPS["STONE"]
    public const double STONE_TOP_M = 2.8;
}
}
