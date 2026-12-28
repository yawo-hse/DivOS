// ============================================================
// DivOS — мирный полигон: свободное перемещение по карте
// без лимита АП и очереди ходов. Вынесено из Combat.cs
// (техдолг саги «Сокращения», пункт 6).
// ============================================================

namespace DivOS.Core
{
    /// <summary>Мирный режим карты: любой клик по достижимой клетке — ход/лазание/прыжок
    /// без расхода АП, без раундов врагов и без завершения хода.</summary>
    public sealed class PeacefulMode
    {
    public World World => Combat.World;
    public IUi Ui { get; }
    public Combat Combat { get; }

    public PeacefulMode(IUi ui, Combat combat)
    {
        Ui = ui;
        Combat = combat;
    }

    public bool Enabled => World?.ExplorePeaceful == true;

        /// <summary>Мирная ходьба: любая достижимая клетка без лимита АП и зоны.</summary>
        public void ClickMoveExplore(Actor actor, int x, int y, double fx, double fy)
        {
            if (!Enabled) return;
            if (World.HasTerrain) { Combat.ApplyTerrainPlan(actor, x, y, fx, fy, 99); return; }
            var path = World.FindPath(actor.X, actor.Y, x, y, actor);
            if (path == null) { Ui?.Toast("Сюда не добраться"); return; }
            Combat.DoMove(actor, x, y, fx, fy);
        }

        /// <summary>Может ли актёр действовать без расхода АП в мирном режиме.</summary>
        public bool CanActWithoutAp(Actor actor) =>
            Enabled && (actor.IsPlayer || actor == Combat.PlayerActorOverride);

        /// <summary>Бесплатное действие в мирном режиме (без расхода АП).</summary>
        public void SpendApFree(Actor actor)
        {
            if (Enabled && actor.IsPlayer) { actor.LastAction = "action"; return; }
        }

        /// <summary>Завершение действия в мирном режиме (только refresh UI, без EndPlayerTurn).</summary>
        public void AfterActionRefresh(Actor actor)
        {
            if (Enabled && actor.IsPlayer) { Ui?.Refresh(); return; }
        }
    }
}
