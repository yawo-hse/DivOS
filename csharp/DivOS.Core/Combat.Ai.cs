// ============================================================
// DivOS — боевая система (partial): ходы ИИ, стойка, микро-шаг
// ============================================================
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public partial class Combat
{

    public async Task AllyTurn(Actor actor)
    {
        if (actor.IsDead || actor.SkipTurn) { actor.SkipTurn = false; actor.Ap = 2; return; }
        actor.Ap = 2;
        var target = World.NearestActor(actor.X, actor.Y, a => a.Team == "enemy" && !a.IsDead, 99);
        if (target == null) { actor.Ap = 0; return; }
        AiConsiderStance(actor, target);
        int d = Dist(actor, target);
        if (InReach(actor, target)) { SuppressTurnEnd = true; DoAttack(actor, target); SuppressTurnEnd = false; await Wait(Scale.MOVE_MS_PER_CELL); }
        else
        {
            if (AiMoveToward(actor, target, out int moveMs))
            {
                AddLog($"{actor.Name} движется к врагу", "move");
                await Wait(moveMs); actor.Ap -= 1;
                if (InReach(actor, target) && actor.Ap > 0) { SuppressTurnEnd = true; DoAttack(actor, target); SuppressTurnEnd = false; await Wait(Scale.MOVE_MS_PER_CELL); }
            }
        }
        actor.Ap = 0;
    }

    public Task EnemyTurn(Actor actor)
    {
        if (actor.IsDead || actor.SkipTurn) { actor.SkipTurn = false; actor.Ap = 3; return Task.CompletedTask; }
        actor.Ap = 3;
        var player = World.Actors.Find(a => a.IsPlayer);
        if (player == null || player.IsDead) { Over = true; return Task.CompletedTask; }
        var target = World.NearestActor(actor.X, actor.Y, a => a.Team == "player" && !a.IsDead, 99) ?? player;
        return AiAct(actor, target).ContinueWith(_ => { actor.Ap = 3; });
    }

    /// <summary>ИИ выбирает присед: сесть, если укрытие заметно режет входящий V
    /// и из приседа ещё можно драться; иначе встать, чтобы видеть и идти быстрее.</summary>
    public void AiConsiderStance(Actor actor, Actor target)
    {
        if (actor == null || actor.IsDead || World == null) return;
        bool was = actor.Crouched;
        actor.Crouched = false;
        double standThreat = IncomingThreat(actor);
        bool standSees = target != null && !target.IsDead && (actor.Reach <= 1 ? InReach(actor, target) : AimVisibility(actor, target).Any);
        actor.Crouched = true;
        double crouchThreat = IncomingThreat(actor);
        bool crouchSees = target != null && !target.IsDead && (actor.Reach <= 1 ? InReach(actor, target) : AimVisibility(actor, target).Any);
        bool hide = crouchThreat + 0.15 < standThreat;
        bool crouch = hide && (crouchSees || !standSees);
        actor.Crouched = crouch;
        if (actor.Crouched != was)
            AddLog(actor.Crouched ? $"{actor.Name} приседает" : $"{actor.Name} встаёт", "move");
    }

    double IncomingThreat(Actor actor)
    {
        double worst = 0;
        foreach (var foe in World.Actors)
        {
            if (foe == null || foe.IsDead || foe.IsFriendlyTo(actor)) continue;
            double v = Visibility.Body(World, foe, actor).V;
            if (v > worst) worst = v;
        }
        return worst;
    }

    public async Task AiAct(Actor actor, Actor target)
    {
        AiConsiderStance(actor, target);
        int d = Dist(actor, target);
        foreach (var sid in actor.Spells ?? new List<string>())
        {
            var spell = SPELLS.GetValueOrDefault(sid);
            if (spell == null || actor.Mp < spell.Mp) continue;
            // Дальность — в метрах, как у героя (PlanCast): до центра клетки цели.
            if (spell.Shape != "self" && CastDistM(actor, target.X, target.Y) <= spell.Range + 1e-9)
            {
                var aim = PickSpellTarget(actor, target, spell);
                if (aim != null)
                {
                    // PR9: тот же план, что у героя (PlanCast): цели — по геометрии.
                    var plan = PlanCast(actor, spell, aim.X, aim.Y);
                    if (!plan.Ok) continue;
                    if (!Visibility.Body(World, actor, target).Any) continue;
                    bool hitsOwn = plan.Hits.Any(a => a != actor && a.IsFriendlyTo(actor));
                    if (hitsOwn) continue;
                    int x = aim.X, y = aim.Y;
                    actor.Mp -= spell.Mp; actor.Facing = actor.FacingTo(x, y);
                    SuppressTurnEnd = true;
                    ApplyShape(actor, spell, plan.Area, "enemy", plan.HitsByGeo ? plan.Hits : null);
                    TryCastEffect(actor, spell, plan);
                    AddLog($"{actor.Name} колдует {spell.Name}", "spell");
                    SuppressTurnEnd = false; actor.Ap -= spell.Ap;
                    await Wait(340); ResolveDeaths(actor); break;
                }
            }
        }
        if (InReach(actor, target) && actor.Ap > 0 && !target.IsDead)
        {
            if (actor.Reach > 1 && !AimVisibility(actor, target).Any)
            {
                // Нет видимости — не стреляем, идём искать позицию.
            }
            else
            {
                SuppressTurnEnd = true;
                DoAttack(actor, target);
                SuppressTurnEnd = false;
                await Wait(260); ResolveDeaths(actor);
                if (target.IsPlayer && target.IsDead) { Over = true; return; }
            }
        }
        // PR4: ход — микро-шаг по зоне (бюджет MovePerAp, как у героя). Уже в
        // Reach — не ходим (раньше StepTowards упирался в занятую клетку цели).
        if (actor.Ap > 0 && !target.IsDead && !InReach(actor, target))
        {
            if (AiMoveToward(actor, target, out int moveMs))
            {
                AddLog($"{actor.Name} приближается", "move");
                await Wait(moveMs); actor.Ap -= 1;
            }
        }
    }

    public Point PickSpellTarget(Actor actor, Actor player, Spell spell) { return new Point(player.X, player.Y); }

    /// <summary>
    /// PR4: один ход ИИ к цели — Navigation.PickMoveToward (зона героя,
    /// бюджет MovePerAp метров, посадка CanLand), дальнобойные — до Reach.
    /// Клеточный путь — только маршрут анимации (как у героя в DoMove).
    /// Эффект поля клетки не применяется — паритет с прежним шагом ИИ.
    /// </summary>
    bool AiMoveToward(Actor actor, Actor target, out int animMs)
    {
        animMs = 0;
        var pick = Navigation.PickMoveToward(World, actor, target.PosFx, target.PosFy,
            stopM: actor.Reach > 1 ? actor.Reach : 0);
        if (pick == null) return false;
        var (px, py) = pick.Value;
        int cx = World.CellOfBoard(px), cy = World.CellOfBoard(py);
        var (mx, my) = MicroGrid.ClampMicroInCell(cx, cy, px, py);
        var path = (cx != actor.X || cy != actor.Y) ? World.FindPath(actor.X, actor.Y, cx, cy, actor) : null;
        double fx0 = actor.PosFx, fy0 = actor.PosFy;
        actor.MoveToMicro(mx, my, World, path);
        if (actor.PosFx == fx0 && actor.PosFy == fy0) return false; // охрана ядра отказала
        animMs = Math.Max(Scale.MOVE_MS_PER_CELL, ((path?.Count ?? 2) - 1) * Scale.MOVE_MS_PER_CELL);
        return true;
    }

    /// <summary>Прежний клеточный шаг ИИ (1 клетка). С PR4 ИИ его не зовёт —
    /// оставлен для совместимости API/тестов.</summary>
    public Point StepTowards(Actor actor, Actor target)
    {
        var path = World.FindPath(actor.X, actor.Y, target.X, target.Y, actor);
        if (path != null && path.Count >= 2) { var next = path[1]; if (World.ActorAt(next.X, next.Y) != null) return null; return next; }
        int[][] dirs = { new[] { 0, -1 }, new[] { 1, -1 }, new[] { 1, 0 }, new[] { 1, 1 }, new[] { 0, 1 }, new[] { -1, 1 }, new[] { -1, 0 }, new[] { -1, -1 } };
        Point best = default; bool hasBest = false;
        double bestD = Math.Sqrt((actor.X - target.X) * (actor.X - target.X) + (actor.Y - target.Y) * (actor.Y - target.Y));
        foreach (var d in dirs)
        {
            int dx = d[0], dy = d[1]; int nx = actor.X + dx, ny = actor.Y + dy;
            if (dx != 0 && dy != 0) { if (!World.CanWalk(actor.X + dx, actor.Y) || World.ActorAt(actor.X + dx, actor.Y) != null) continue; if (!World.CanWalk(actor.X, actor.Y + dy) || World.ActorAt(actor.X, actor.Y + dy) != null) continue; }
            if (!World.CanWalk(nx, ny) || World.ActorAt(nx, ny) != null) continue;
            double dist = Math.Sqrt((nx - target.X) * (nx - target.X) + (ny - target.Y) * (ny - target.Y));
            if (dist < bestD) { bestD = dist; best = new Point(nx, ny); hasBest = true; }
        }
        return hasBest ? best : null;
    }
}

}
