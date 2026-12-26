// ============================================================
// DivOS — физическая/элементальная система
// Прямой перенос js/physics.js без рефакторинга.
// ============================================================
using System;
using System.Collections.Generic;
using System.Linq;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public class SpellCtx
{
    public World World;
    public Combat Combat;
    public Point Origin;
    public int? OriginFacing;
    public int Radius;
    public double DmgMul = 1;
    public double Power = 1;
    public double? SlamMul;
    public Action<string> Log;
}

public static class Physics
{
    public static Field MakeField(string el, int turns = 3, double power = 1, FieldFlags flags = null)
    {
        var f = new Field { El = el, Turns = turns, Power = power };
        if (flags != null)
        {
            f.Obscure = flags.Obscure; f.FireBoost = flags.FireBoost;
            f.Slow = flags.Slow; f.Dot = flags.Dot; f.Lava = flags.Lava; f.Spread = flags.Spread;
        }
        return f;
    }

    public static List<TickResult> TickStatuses(Actor actor, int dt = 1)
    {
        var result = new List<TickResult>();
        if (actor.Statuses == null) return result;
        var keys = actor.Statuses.Keys.ToList();
        foreach (var key in keys)
        {
            if (!STATUSES.TryGetValue(key, out var st)) continue;
            if (st.Tick)
            {
                int dmg = Math.Max(1, (int)Math.Round(actor.MaxHp * st.Dmg * actor.StatusPower(key), MidpointRounding.AwayFromZero));
                actor.TakeDamage(dmg, new DamageMeta { El = st.El, Source = "status", Name = st.Name });
                if (!actor.GodMode) result.Add(new TickResult { Actor = actor, Dmg = dmg, El = st.El, Kind = "tick", Name = st.Name });
            }
            if (actor.IsDead || actor.Hp <= 0) break;
        }
        return result;
    }

    public static void ApplyStatus(Actor actor, string key, double power = 1, int turns = 2)
    {
        if (!STATUSES.ContainsKey(key)) return;
        if (actor.Statuses.TryGetValue(key, out var prev))
            actor.Statuses[key] = new StatusInstance { Turns = Math.Max(prev.Turns, turns), Power = Math.Max(prev.Power, power) };
        else
            actor.Statuses[key] = new StatusInstance { Turns = turns, Power = power };
    }

    public static int ComputeDamage(double baseDmg, string el, Actor target, double mul = 1)
    {
        double dmg = baseDmg * mul;
        double vuln = 0, resist = 0;
        if (el != null && target.Vulnerability != null && target.Vulnerability.TryGetValue(el, out var v)) vuln = v;
        if (el != null && target.Resistance != null && target.Resistance.TryGetValue(el, out var r)) resist = r;
        dmg *= (1 + vuln - resist);
        int armor = target.Armor;
        if (el == "physical" || el == "arcane") dmg = Math.Max(1, dmg - armor * 0.6);
        else dmg = Math.Max(1, dmg - armor * 0.25);
        return Math.Max(1, (int)Math.Round(dmg, MidpointRounding.AwayFromZero));
    }

    /// <summary>
    /// «Непройденный» импульс отбрасывания в клеточных единицах (уровень 2).
    /// Микро-сдвиг внутри клетки перед препятствием не сжигает импульс —
    /// тюнинг слэма/стана прежний. Фоллбек — старая формула (requested − steps).
    /// </summary>
    static int RemainingImpulse(KnockbackResult result)
    {
        if (result.Impact > 0) return result.Impact;
        return Math.Max(0, result.Requested - (int)Math.Floor(result.Steps));
    }

    public static List<ComboHit> ResolveSlam(SpellCtx ctx, Actor actor, KnockbackResult result)
    {
        if (result == null) return new List<ComboHit>();
        if (result.BlockedBy == null)
        {
            if (result.Moved && actor.Anim != null && !actor.IsDead && !actor.GodMode)
            {
                var kdF = result.Dir ?? new Point(0, 0);
                bool hasDirF = kdF.X != 0 || kdF.Y != 0;
                actor.Anim["ragdoll"] = new RagdollPayload
                {
                    DirX = hasDirF ? kdF.X : 0, DirY = hasDirF ? kdF.Y : 1,
                    Remaining = Math.Max(1, RemainingImpulse(result)),
                    FromX = result.From?.X ?? actor.X, FromY = result.From?.Y ?? actor.Y,
                    ToX = result.To?.X ?? actor.X, ToY = result.To?.Y ?? actor.Y,
                    ObstacleX = null, ObstacleY = null, Flight = true,
                };
            }
            return new List<ComboHit>();
        }
        var world = ctx.World;
        int remaining = Math.Max(1, RemainingImpulse(result));
        int baseDmg = remaining * Config.SLAM.DMG_PER_CELL;
        double mul = ctx.SlamMul ?? 1;
        var hits = new List<ComboHit>();

        void slamActor(Actor a)
        {
            if (a == null || a.IsDead || a.GodMode) return;
            int dmg = ComputeDamage(baseDmg, "physical", a, mul);
            a.TakeDamage(dmg, new DamageMeta { El = "physical", Source = "slam", Name = "Удар об препятствие" });
            if (a.Anim != null) a.Anim["slam"] = 1;
            hits.Add(new ComboHit { Actor = a, Dmg = dmg, El = "physical", Slam = true });
            if (remaining >= Config.SLAM.STUN_MIN_REMAINING) ApplyStatus(a, "stun", 1, 1);
        }

        slamActor(actor);

        var kd = result.Dir ?? new Point(0, 0);
        bool hasDir = kd.X != 0 || kd.Y != 0;
        var ragOb = result.Obstacle;
        actor.Anim["ragdoll"] = new RagdollPayload
        {
            DirX = hasDir ? kd.X : 0, DirY = hasDir ? kd.Y : 1,
            Remaining = remaining,
            FromX = result.From?.X ?? actor.X, FromY = result.From?.Y ?? actor.Y,
            ToX = result.To?.X ?? actor.X, ToY = result.To?.Y ?? actor.Y,
            ObstacleX = (ragOb != null && ragOb.Actor == null) ? ragOb.X : (int?)null,
            ObstacleY = (ragOb != null && ragOb.Actor == null) ? ragOb.Y : (int?)null,
        };

        var ob = result.Obstacle;
        if (ob?.Actor != null && ob.Actor != actor) slamActor(ob.Actor);
        else if (ob?.Tile?.Destructible == true) world.DamageTile(ob.X, ob.Y, remaining * Config.SLAM.TILE_DMG_PER_CELL);
        return hits;
    }

    public static ComboResolveResult ResolveCombo(SpellCtx ctx, Cell tile, string existing, string spellEl, double spellPower, double extraMul = 1)
    {
        var combo = GetCombo(spellEl, existing);
        if (combo == null) return null;
        var world = ctx.World;
        int cx = tile.X, cy = tile.Y;
        int radius = combo.Aoe;
        bool isOrigin(Actor a) => ctx.Origin != null && a.X == ctx.Origin.X && a.Y == ctx.Origin.Y;
        var zone = world.TilesInRadius(cx, cy, radius);
        double dmgBase = combo.Dmg != null ? combo.Dmg.Mul * spellPower * 2 : 0;
        var hits = new List<ComboHit>();
        if (dmgBase > 0)
        {
            foreach (var t in zone)
                foreach (var a in world.ActorsAt(t.X, t.Y))
                {
                    if (a.IsDead || isOrigin(a)) continue;
                    double m = (combo.FireBoost && combo.Dmg?.El == "fire") ? 2 : 1;
                    int dmg = ComputeDamage(dmgBase, combo.Dmg.El, a, m * extraMul);
                    a.TakeDamage(dmg, new DamageMeta { El = combo.Dmg.El, Source = "combo", Name = combo.Name });
                    hits.Add(new ComboHit { Actor = a, Dmg = dmg, El = combo.Dmg.El });
                }
        }
        if (combo.Explode)
            foreach (var t in zone) if (t.Tile?.Destructible == true) world.DamageTile(t.X, t.Y, (int)Math.Round(2.5 * spellPower, MidpointRounding.AwayFromZero));
        if (combo.Chain > 0 && spellEl == "electricity" && existing == "water") hits.AddRange(ChainLightning(ctx, cx, cy, combo.Chain, spellPower));
        var zoneActors = new List<Actor>();
        foreach (var t in zone) foreach (var a in world.ActorsAt(t.X, t.Y)) if (!a.IsDead && !isOrigin(a) && !zoneActors.Contains(a)) zoneActors.Add(a);
        if (combo.Explode) foreach (var a in zoneActors) { var kr = a.KnockbackResult(DxSign(a.X - cx), DySign(a.Y - cy), 1); var sh = ResolveSlam(ctx, a, kr); if (sh.Count > 0) hits.AddRange(sh); }
        if (combo.Push && !combo.Explode) foreach (var a in zoneActors) { var kr = a.KnockbackResult(DxSign(a.X - cx), DySign(a.Y - cy), 1); var sh = ResolveSlam(ctx, a, kr); if (sh.Count > 0) hits.AddRange(sh); }
        if (combo.Statuses != null) foreach (var t in zone) foreach (var a in world.ActorsAt(t.X, t.Y)) { if (a.IsDead || isOrigin(a)) continue; foreach (var s in combo.Statuses) { if (s == "freeze" && Random.Shared.NextDouble() > (combo.Freeze != 0 ? combo.Freeze : 0.4)) continue; ApplyStatus(a, s, 1, 2); } }
        if (combo.Field != null) { var flags = ComboFlags(combo); foreach (var t in zone) world.SetField(t, MakeField(combo.Field, 4, 1, flags)); }
        if (combo.Slow) foreach (var a in zoneActors) if (!a.IsDead) { ApplyStatus(a, "slow", 1, 3); hits.Add(new ComboHit { Actor = a, Dmg = 0, El = null, Status = "slow" }); }
        if (combo.Dot != null && !(combo.Statuses ?? new List<string>()).Contains(combo.Dot)) foreach (var a in zoneActors) if (!a.IsDead) { ApplyStatus(a, combo.Dot, 1, 3); hits.Add(new ComboHit { Actor = a, Dmg = 0, El = null, Status = combo.Dot }); }
        return new ComboResolveResult { Combo = combo, Hits = hits, Zone = zone };
    }

    private static List<ComboHit> ChainLightning(SpellCtx ctx, int x, int y, int count, double power)
    {
        var world = ctx.World;
        var hits = new List<ComboHit>();
        Actor caster = ctx.Origin != null ? world.ActorAt(ctx.Origin.X, ctx.Origin.Y) : null;
        bool hostileToCaster(Actor a) => caster == null || !a.IsFriendlyTo(caster);
        var from = new Point(x, y);
        int remaining = count;
        var used = new HashSet<int>();
        while (remaining-- > 0)
        {
            var target = world.NearestActor(from.X, from.Y, a => !a.IsDead && !used.Contains(a.Id) && hostileToCaster(a), 8);
            if (target == null) break;
            used.Add(target.Id);
            int dmg = ComputeDamage(power * 1.8, "electricity", target, 1);
            target.TakeDamage(dmg, new DamageMeta { El = "electricity", Source = "chain", Name = "Цепная молния" });
            hits.Add(new ComboHit { Actor = target, Dmg = dmg, El = "electricity", Chain = true });
            from = new Point(target.X, target.Y);
        }
        return hits;
    }

    private static int DxSign(int v) => v > 0 ? 1 : v < 0 ? -1 : 0;
    private static int DySign(int v) => v > 0 ? 1 : v < 0 ? -1 : 0;
    private static readonly int[][] FACING_DIRS = { new[] { 0, -1 }, new[] { 1, -1 }, new[] { 1, 0 }, new[] { 1, 1 }, new[] { 0, 1 }, new[] { -1, 1 }, new[] { -1, 0 }, new[] { -1, -1 } };

    private static (int dx, int dy) PushDirection(SpellCtx ctx, Cell tile)
    {
        int ox = ctx.Origin?.X ?? tile.X;
        int oy = ctx.Origin?.Y ?? tile.Y;
        int dx = DxSign(tile.X - ox), dy = DySign(tile.Y - oy);
        if (dx == 0 && dy == 0 && ctx.OriginFacing != null) { int f = ((ctx.OriginFacing.Value % 8) + 8) % 8; var dir = FACING_DIRS[f]; dx = dir[0]; dy = dir[1]; if (dx == 0 && dy == 0) dy = 1; }
        if (dx == 0 && dy == 0) dy = 1;
        return (dx, dy);
    }

    private static FieldFlags ComboFlags(Combo combo)
    {
        var f = new FieldFlags();
        if (combo.Obscure) f.Obscure = true;
        if (combo.FireBoost) f.FireBoost = true;
        if (combo.Slow) f.Slow = true;
        if (combo.Dot != null) f.Dot = combo.Dot;
        if (combo.Lava) f.Lava = true;
        return f;
    }

    public static SpellApplyResult ApplySpellToTile(SpellCtx ctx, Spell spell, Cell tile, Field field, double power, SpellApplyOpts opts = null)
    {
        opts = opts ?? new SpellApplyOpts();
        var world = ctx.World;
        string el = spell.Element;
        var result = new SpellApplyResult();
        bool allowCombo = opts.AllowCombo && !opts.ActorsOnly;
        IEnumerable<Actor> victims = opts.Actors ?? (IEnumerable<Actor>)world.ActorsAt(tile.X, tile.Y);
        // Набор полей клетки: комбо/буст решают по ВСЕМ полям (вода + огонь =
        // пар; огонь по гравитации — просто урон). Поле-аргумент — legacy-путь
        // для одиночных вызовов (паритет JS), набор имеет приоритет.
        var fields = tile?.Fields;
        bool boost = (fields != null && fields.Any(f => f.FireBoost && el == "fire")) || (field?.FireBoost == true && el == "fire");
        Field comboField = null;
        if (fields != null)
        {
            foreach (var f in fields)
            {
                if (string.IsNullOrEmpty(f.El) || f.El == el) continue;
                comboField = f;
                break;
            }
        }
        else comboField = (field != null && !string.IsNullOrEmpty(field.El) && field.El != el) ? field : null;
        if (allowCombo && !boost && comboField != null)
        {
            var comboRes = ResolveCombo(ctx, tile, comboField.El, el, power, 1);
            if (comboRes != null) { result.Combo = comboRes.Combo; result.Damage = comboRes.Hits; result.Slammed = result.Slammed || comboRes.Slammed; return result; }
        }
        double mul = boost ? 2 : 1;
        if (spell.Power > 0)
        {
            double baseDmg = spell.Power * power * mul;
            bool isOrigin(Actor a) => ctx.Origin != null && a.X == ctx.Origin.X && a.Y == ctx.Origin.Y;
            foreach (var a in victims.ToList())
            {
                if (a.IsDead || isOrigin(a)) continue;
                int dmg = ComputeDamage(baseDmg, el, a, 1);
                a.TakeDamage(dmg, new DamageMeta { El = el, Source = spell.Id, Name = spell.Name });
                result.Damage.Add(new ComboHit { Actor = a, Dmg = dmg, El = el });
                if (spell.Statuses != null) foreach (var s in spell.Statuses) { if (s == "freeze" && Random.Shared.NextDouble() > 0.45) continue; ApplyStatus(a, s, 1, 2); result.Statuses.Add((a, s)); }
            }
        }
        if (opts.ActorsOnly) { if (spell.Push) PushVictims(ctx, spell, tile, victims, result); return result; }
        if (spell.Power > 0 && tile.Tile?.Destructible == true) { bool broken = world.DamageTile(tile.X, tile.Y, (int)Math.Round(spell.Power * power * mul * 0.8, MidpointRounding.AwayFromZero)); if (broken) result.BrokenTile = true; }
        if (spell.LeavesField != null)
        {
            int turns = spell.FieldTurns != 0 ? spell.FieldTurns : 3;
            var same = tile?.FieldOf(spell.LeavesField);
            if (same != null)
            {
                same.Turns = Math.Max(same.Turns, turns); same.Power += 1;
                if (spell.GravityScale != 0) same.GravityScale = spell.GravityScale;
                result.Field = (same.El, true, false);
            }
            else
            {
                // Флаги карточки (Obscure у «Завесы дыма») обязаны попасть в поле:
                // раньше MakeField звался без флагов — дым не был завесой.
                var flags = spell.Obscure ? new FieldFlags { Obscure = true } : null;
                var nf = MakeField(spell.LeavesField, turns, 1, flags);
                if (spell.GravityScale != 0) nf.GravityScale = spell.GravityScale;
                world.SetField(tile, nf);
                result.Field = (spell.LeavesField, false, true);
            }
        }
        if (spell.Push)
        {
            var (dx, dy) = PushVictims(ctx, spell, tile, victims, result);
            int steps = spell.PushForce != 0 ? spell.PushForce : 1;
            if (tile.Tile?.Solid == true && tile.Tile?.Destructible == true) { var moved = world.PushDestructible(tile.X, tile.Y, dx, dy, steps); if (moved != null) result.PushedTile = moved; }
        }
        return result;
    }

    /// <summary>Единый канал отбрасывания актёра: knockback → посадка → слэм.
    /// Используется и базовым действием «Толкнуть», и заклинаниями/взрывами.</summary>
    public static (bool Moved, List<ComboHit> Hits, bool Slammed) ApplyKnockback(World world, Combat combat, Actor victim, int dx, int dy, int steps)
    {
        var kr = victim.KnockbackResult(dx, dy, steps);
        if (kr.Moved)
        {
            victim.SetPos(kr.To.X, kr.To.Y, world, null);
            world.BumpNavVersionMove(victim.X, victim.Y, victim.X, victim.Y);
        }
        var ctx = new SpellCtx { World = world, Combat = combat, Origin = new Point(0, 0) };
        var hits = ResolveSlam(ctx, victim, kr);
        return (kr.Moved, hits, hits.Count > 0);
    }

    private static (int dx, int dy) PushVictims(SpellCtx ctx, Spell spell, Cell tile, IEnumerable<Actor> victims, SpellApplyResult result)
    {
        bool isOrigin(Actor a) => ctx.Origin != null && a.X == ctx.Origin.X && a.Y == ctx.Origin.Y;
        var (dx, dy) = PushDirection(ctx, tile);
        int steps = spell.PushForce != 0 ? spell.PushForce : 1;
        foreach (var a in victims.ToList())
        {
            if (a.IsDead || isOrigin(a)) continue;
            var (moved, hits, slammed) = ApplyKnockback(ctx.World, ctx.Combat, a, dx, dy, steps);
            if (moved) result.Pushed.Add(a);
            if (hits.Count > 0) { result.Slammed = true; foreach (var h in hits) if (h.Actor != null) result.Damage.Add(h); }
        }
        return (dx, dy);
    }
}

public class SpellApplyOpts
{
    public bool AllowCombo = true;
    /// <summary>PR9: кого бьёт клетка (геометрия заклинания); null — всех на клетке.</summary>
    public List<Actor> Actors;
    /// <summary>PR9: только актёры (без комбинации, поля, урона и толчка предмета клетки).</summary>
    public bool ActorsOnly;
}
}
