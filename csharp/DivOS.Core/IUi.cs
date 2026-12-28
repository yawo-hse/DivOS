// ============================================================
// DivOS — интерфейсы UI и звука для головной (headless) сборки
// В браузерной версии JS они реализованы в js/ui.js и js/sound.js;
// здесь — только то, что нужно логике боя для обратных вызовов.
// ============================================================

using System;
using System.Collections.Generic;

namespace DivOS.Core
{

public interface IUi
{
    void Toast(string msg);
    void AddDMMessage(string text, string source);
    void SetDMStatus(string status);
    void FlashActor(Actor actor, string el);
    void FloatDamage(Actor actor, int dmg, string el);
    /// <summary>Всплывающий урон в КЛЕТКЕ (пропы — не актёры: удар по ящику).</summary>
    void FloatDamageAt(int x, int y, int dmg, string el);
    void FlashCombo(int x, int y, string color);
    void FlashStatus(Actor actor, string status);
    void CastEffect(Actor actor, Spell spell, int tx, int ty, List<Cell> tiles);
    /// <summary>PR10: визуал каста по плану — точка удара/конец луча из
    /// геометрии (CastPlan.Geo), не центр клетки. По умолчанию — CastEffect.</summary>
    void CastEffectPlan(Actor actor, Spell spell, CastPlan plan) => CastEffect(actor, spell, plan.ImpactX, plan.ImpactY, plan.Shape);
    void OnActorDeath(Actor actor);
    void SetTargeting(Spell spell);
    void Refresh();
    void RenderLog();
    void RenderHero();
    void RenderSpells();
    void HighlightMove();
    void EndPlayerTurn();
    // Эффекты (визуальные) — нужны Combat.deliverProjectile
    List<object> Effects { get; }
    // View (3D) — может быть null в headless
    object View { get; }
}

public interface IAudio
{
    void Sfx(string name);
    void SpellSfx(Spell spell);
    void Voice(string name);
    // Реплика мастера по явной подсказке (RoundResult.Voice) или цикличный talk-клип.
    void PlayMaster(string voiceKey);
}

// Зомби-UI: принимает все вызовы и ничего не делает (как в test/smoke.mjs)
public class NoopUi : IUi
{
    public List<object> Effects { get; } = new();
    public object View => null;
    // Сколько раз ядро попросило перерисовать кадр (ход телекинеза не должен
    // пропускать эту отрисовку, даже если CastEffect бросает исключение).
    public int RefreshCount;
    public bool ThrowOnCastEffect;

    public virtual void Toast(string msg) { }
    public virtual void AddDMMessage(string text, string source) { }
    public virtual void SetDMStatus(string status) { }
    public virtual void FlashActor(Actor actor, string el) { }
    public virtual void FloatDamage(Actor actor, int dmg, string el) { }
    public virtual void FloatDamageAt(int x, int y, int dmg, string el) { }
    public virtual void FlashCombo(int x, int y, string color) { }
    public virtual void FlashStatus(Actor actor, string status) { }
    public virtual void CastEffect(Actor actor, Spell spell, int tx, int ty, List<Cell> tiles)
    {
        if (ThrowOnCastEffect) throw new InvalidOperationException("эффект каста");
    }
    public virtual void OnActorDeath(Actor actor) { }
    public virtual void SetTargeting(Spell spell) { }
    public virtual void Refresh() { RefreshCount++; }
    public virtual void RenderLog() { }
    public virtual void RenderHero() { }
    public virtual void RenderSpells() { }
    public virtual void HighlightMove() { }
    public virtual void EndPlayerTurn() { }
}

public class NoopAudio : IAudio
{
    public void Sfx(string name) { }
    public void SpellSfx(Spell spell) { }
    public void Voice(string name) { }
    public void PlayMaster(string voiceKey) { }
}
}
