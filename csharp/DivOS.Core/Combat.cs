// ============================================================
// DivOS — боевая система: очки действий, очередь, цель, ИИ
// Прямой перенос js/combat.js без рефакторинга.
// В headless-режиме setTimeout-колбэки выполняются немедленно —
// анимации нет, busy всегда false, afterAction идёт сразу.
// ============================================================

using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public class Combat
{
    public World World;
    public IUi Ui;
    public IAudio Audio;
    public int Turn = 0;
    public string SelectedSpell = null;
    public bool Busy = false;
    public List<LogEntry> Log = new();
    public bool Over = false;
    public string Outcome = null;
    public bool SuppressTurnEnd = false;
    private bool _mpReset = false;
    public Actor PlayerActorOverride; // god-режим: управляемый враг (null = герой)

    public Action<string> OnOutcome;

    public Combat(World world, IUi ui)
    {
        World = world;
        Ui = ui;
    }

    public void AddLog(string text, string kind = "")
    {
        Log.Add(new LogEntry { Text = text, Kind = kind, Turn = Turn });
        if (Log.Count > 120) Log.RemoveAt(0);
        Ui?.RenderLog();
    }

    public void StartTurn(Actor actor)
    {
        if (actor.IsPlayer) Audio?.Sfx("turn");
        if (actor.IsPlayer) _mpReset = false;
        if (!_mpReset)
        {
            actor.Mp = actor.MaxMp;
            _mpReset = true;
        }
        var dmg = actor.TickStatuses(1);
        foreach (var d in dmg)
        {
            AddLog($"{actor.Name} горит/отравлен ({d.Dmg})", "tick");
            Ui?.FlashActor(actor, d.El);
        }
        actor.EndTurn();
        foreach (var kv in actor.Statuses)
        {
            if (STATUSES.TryGetValue(kv.Key, out var st) && st.Skip)
            {
                AddLog($"{actor.Name} в состоянии «{st.Name}» — пропускает ход", "status");
                actor.SkipTurn = true;
            }
        }
        ResolveDeaths(null);
    }

    public void SelectSpell(string id)
    {
        if (Busy || Over) return;
        var actor = PlayerActorOverride ?? World.Actors.Find(a => a.IsPlayer);
        if (actor == null) return;
        if (!actor.KnowsSpell(id)) return;
        var spell = SPELLS[id];
        if (actor.Mp < spell.Mp) { Ui?.Toast("Недостаточно маны"); return; }
        SelectedSpell = id;
        Ui?.SetTargeting(spell);
    }

    public void CancelSpell()
    {
        SelectedSpell = null;
        Ui?.SetTargeting(null);
    }

    public void HandleClick(int x, int y)
    {
        if (World == null || Busy || Over) return;
        var actor = PlayerActorOverride ?? World.Actors.Find(a => a.IsPlayer);
        if (actor == null) return;
        var tile = World.Get(x, y);
        if (tile == null) return;

        if (SelectedSpell == null)
        {
            ClickMoveOrAttack(actor, x, y);
            return;
        }

        var spell = SPELLS[SelectedSpell];
        if (actor.Mp < spell.Mp) { CancelSpell(); return; }
        CastSpell(actor, spell, x, y);
    }

    public int Dist(Actor a, int bx, int by) { return Math.Max(Math.Abs(a.X - bx), Math.Abs(a.Y - by)); }
    public int Dist(Actor a, Actor b) { return Math.Max(Math.Abs(a.X - b.X), Math.Abs(a.Y - b.Y)); }

    public void ClickMoveOrAttack(Actor actor, int x, int y)
    {
        var target = World.ActorAt(x, y);
        if (target != null && !actor.IsFriendlyTo(target) && Dist(actor, target) <= actor.Reach)
        {
            DoAttack(actor, target);
            return;
        }
        // Лазание по стене (липкие перчатки): только для героя или управляемого актёра.
        int hop = Dist(actor, x, y);
        if (hop == 1 && World.CanClimb(x, y) && HasStickyGloves(actor))
        {
            DoClimb(actor, x, y);
            return;
        }
        if (hop >= 1 && hop <= World.JUMP_REACH && World.CanEnter(x, y, "jump"))
        {
            DoJump(actor, x, y);
            return;
        }
        bool inRange = World.Reachable(actor.X, actor.Y, actor.MovePerAp).Any(t => t.X == x && t.Y == y);
        if (inRange) DoMove(actor, x, y);
    }

    /// <summary>Проверяет, есть ли у актёра липкие перчатки.</summary>
    public static bool HasStickyGloves(Actor actor)
    {
        return actor != null && actor.Items.TryGetValue("stickyGloves", out int n) && n > 0;
    }

    public void DoAttack(Actor actor, Actor target)
    {
        actor.Facing = actor.FacingTo(target.X, target.Y);
        // Высотное преимущество: атакующий выше цели → +50% урона.
        double heightMul = 1.0;
        if (actor.Z - target.Z > 0.5)
        {
            heightMul = 1.5;
        }
        int baseDmg = Physics.ComputeDamage(actor.Attack + actor.Str, "physical", target, 1);
        int dmg = (int)Math.Round(baseDmg * heightMul, MidpointRounding.AwayFromZero);
        target.TakeDamage(dmg, new DamageMeta { El = "physical", Source = "attack", Name = actor.Name });
        Audio?.Sfx("hit");
        actor.Anim["act"] = 1;
        Ui?.FlashActor(target, "physical");
        Ui?.FloatDamage(target, dmg, "physical");
        if (heightMul > 1.0)
            AddLog($"{actor.Name} бьёт {target.Name} сверху — {dmg}", target.IsDead ? "kill" : "hit");
        else
            AddLog($"{actor.Name} бьёт {target.Name} — {dmg}", target.IsDead ? "kill" : "hit");
        _ApplyOnHitField(actor, target);
        SpendAp(actor, 1);
        ResolveDeaths(actor);
        AfterAction(actor);
    }

    public void _ApplyOnHitField(Actor actor, Actor target)
    {
        var hitField = actor.OnHitField ?? actor.TemplateData?.OnHitField;
        if (hitField == null) return;
        string el = hitField.El;
        int turns = hitField.Turns != 0 ? hitField.Turns : 2;
        int radius = hitField.Radius;
        var tiles = radius > 0
            ? World.TilesInRadius(target.X, target.Y, radius)
            : new List<Cell> { World.Get(target.X, target.Y) };
        var hitSpell = new Spell
        {
            Id = "elemental_hit",
            Name = actor.Name,
            Element = el,
            Power = 0.6,
            LeavesField = el,
            FieldTurns = turns,
        };
        ApplyShape(actor, hitSpell, tiles, actor.IsAlly ? "player" : "enemy");
    }

    public void DoMove(Actor actor, int x, int y)
    {
        var path = World.FindPath(actor.X, actor.Y, x, y);
        int steps = path != null ? path.Count - 1 : 0;
        if (path == null || steps < 1 || steps > actor.MovePerAp)
        {
            Ui?.Toast("Нет пути");
            return;
        }
        actor.MoveTo(x, y, World, path);
        SpendAp(actor, 1);
        AddLog($"{actor.Name} перемещается", "move");
        _ApplyFieldEffect(actor, World.Get(x, y));
        ResolveDeaths(null);
        if (actor.IsDead || Over) return;
        AfterAction(actor);
    }

    public void DoJump(Actor actor, int x, int y)
    {
        double land = World.FootLift(World.Get(x, y));
        actor.MoveTo(x, y, World, new List<Point> { new Point(actor.X, actor.Y), new Point(x, y) });
        SpendAp(actor, 1);
        AddLog($"{actor.Name} запрыгивает", "move");
        _ApplyFieldEffect(actor, World.Get(x, y));
        ResolveDeaths(null);
        if (actor.IsDead || Over) return;
        AfterAction(actor);
    }

    // ---- Лазание по стене (липкие перчатки) ----
    // Герой залезает на неразрушимую стену: стоит на её верху,
    // Z поднимается до MeshTop (камень — 2.8м). Стоит 1 AP.
    public void DoClimb(Actor actor, int x, int y)
    {
        actor.MoveTo(x, y, World, new List<Point> { new Point(actor.X, actor.Y), new Point(x, y) });
        SpendAp(actor, 1);
        AddLog($"{actor.Name} лезет по стене", "move");
        ResolveDeaths(null);
        if (actor.IsDead || Over) return;
        AfterAction(actor);
    }

    public void _ApplyFieldEffect(Actor actor, Cell tile)
    {
        var f = tile?.Field;
        if (f == null || actor.IsDead) return;
        if (f.El == "fire" || f.El == "lava")
        {
            int dmg = Math.Max(1, (int)Math.Round(4 * (actor.Armor != 0 ? 0.5 : 1), MidpointRounding.AwayFromZero));
            actor.TakeDamage(dmg, new DamageMeta { El = "fire", Source = "field", Name = "Горящее поле" });
            Ui?.FloatDamage(actor, dmg, "fire");
            if (!actor.IsDead) Physics.ApplyStatus(actor, "burn", 1, 2);
        }
        else if (f.El == "poison")
        {
            Physics.ApplyStatus(actor, "poison", 1, 2);
        }
        else if (f.El == "earth")
        {
            Physics.ApplyStatus(actor, "slow", 1, 2);
        }
    }

    public void CastSpell(Actor actor, Spell spell, int tx, int ty)
    {
        int d = Dist(actor, tx, ty);
        if (d > spell.Range)
        {
            Ui?.Toast($"Вне дальности ({spell.Range})");
            return;
        }
        if (spell.Summon != null)
        {
            if (!World.CanWalk(tx, ty) || World.ActorAt(tx, ty) != null)
            {
                Ui?.Toast("Клетка занята или недоступна");
                return;
            }
            int activeSummons = World.AllActors().Count(a => a.IsSummon && a.OwnerId == actor.Id);
            if (activeSummons >= 2)
            {
                Ui?.Toast("Максимум 2 призванных элементаля");
                return;
            }
        }
        actor.Mp -= spell.Mp;
        actor.Facing = actor.FacingTo(tx, ty);
        actor.Anim["act"] = 1;
        Audio?.SpellSfx(spell);
        SelectedSpell = null;
        Ui?.SetTargeting(null);
        Busy = true;
        // Эффект каста (телекинез без стихии, слэм) не должен оставлять Busy
        // и несписанные действия: иначе следующий клик только показывает
        // уже сдвинутый объект, а ход так и остаётся чужим.
        bool spent = false;
        try
        {
            if (spell.Summon != null)
            {
                var summon = ActorFactory.CreateCreature(spell.Summon, tx, ty, new CreatureOpts
                {
                    Team = actor.Team,
                    IsAlly = actor.IsPlayer || actor.IsAlly,
                    OwnerId = actor.Id,
                });
                summon.World = World;
                World.AddActor(summon);
                TryCastEffect(actor, spell, tx, ty, new List<Cell> { World.Get(tx, ty) });
                AddLog($"{actor.Name} призывает: {summon.Name}", "spell");
                SpendAp(actor, spell.Ap);
                spent = true;
                return;
            }

            if (spell.Element == "air")
            {
                var wind = World.SetWindFromCast(actor.X, actor.Y, tx, ty);
                AddLog($"Ветер сменился: {wind.Name} {wind.Arrow}", "effect");
            }

            var tiles = ShapeTiles(actor, spell, tx, ty);
            var applied = DeliverSpell(actor, spell, tiles, "player");
            int totalDmg = applied.TotalDmg;

            TryCastEffect(actor, spell, tx, ty, tiles);
            ResolveDeaths(actor);

            AddLog(
                spell.Power > 0
                    ? $"{actor.Name} применяет {spell.Name}{(totalDmg > 0 ? $" ({totalDmg})" : "")}"
                    : $"{actor.Name} применяет {spell.Name}",
                "spell"
            );

            SpendAp(actor, spell.Ap);
            spent = true;
        }
        catch (Exception e)
        {
            // Толчок уже в мире. Ход разблокируется в finally. Исключение
            // не должно уходить молча: это прятало регрессии вроде телекинеза.
            Console.Error.WriteLine($"DivOS Combat.CastSpell({spell?.Id}): {e}");
        }
        finally
        {
            if (!spent) SpendAp(actor, spell.Ap);
            Busy = false;
            AfterAction(actor);
        }
    }

    // Сбой отрисовки вспышки не откатывает каст и не держит Busy.
    void TryCastEffect(Actor actor, Spell spell, int tx, int ty, List<Cell> tiles)
    {
        try { Ui?.CastEffect(actor, spell, tx, ty, tiles); }
        catch (Exception e) { Console.Error.WriteLine($"DivOS Combat.CastEffect({spell?.Id}): {e}"); }
    }

    public CastResult DeliverSpell(Actor actor, Spell spell, List<Cell> tiles, string who)
    {
        if (spell.Delivery == "projectile") return DeliverProjectile(actor, spell, tiles, who);
        return ApplyShape(actor, spell, tiles, who);
    }

    public CastResult DeliverProjectile(Actor actor, Spell spell, List<Cell> tiles, string who)
    {
        var path = tiles.Where(t => t != null && (t.X != actor.X || t.Y != actor.Y)).ToList();
        int hitIndex = -1;
        for (int i = 0; i < path.Count; i++)
        {
            var t = path[i];
            bool obscured = t.Field?.Obscure == true && !spell.PierceObscure;
            bool someone = World.ActorsAt(t.X, t.Y).Any(a => a != actor && !a.IsDead);
            bool blocked = !t.Destroyed && t.Tile?.Solid == true;
            if (obscured || someone || blocked) { hitIndex = i; break; }
        }
        Cell hit = hitIndex >= 0 ? path[hitIndex] : null;
        var applied = hit != null
            ? ApplyShape(actor, spell, new List<Cell> { hit }, who)
            : new CastResult { TotalDmg = 0 };
        return applied;
    }

    public List<Cell> ShapeTiles(Actor actor, Spell spell, int tx, int ty)
    {
        switch (spell.Shape)
        {
            case "self": return new List<Cell> { World.Get(actor.X, actor.Y) };
            case "point": return new List<Cell> { World.Get(tx, ty) };
            case "zone": return World.TilesInRadius(tx, ty, spell.Radius != 0 ? spell.Radius : 1);
            case "line": return World.LineTiles(actor.X, actor.Y, tx, ty).Take(spell.Length != 0 ? spell.Length : 99).ToList();
            case "cone": return World.ConeTiles(actor.X, actor.Y, actor.FacingTo(tx, ty), spell.Angle != 0 ? spell.Angle : 90, spell.Range != 0 ? spell.Range : 4);
            default: return new List<Cell> { World.Get(tx, ty) };
        }
    }

    public void SpendAp(Actor actor, int amount)
    {
        actor.Ap = Math.Max(0, actor.Ap - amount);
        actor.LastAction = "action";
    }

    public void AfterAction(Actor actor)
    {
        if (SuppressTurnEnd) return;
        if (Busy) return;
        if (actor.Ap <= 0 || actor.SkipTurn)
        {
            actor.SkipTurn = false;
            Ui?.EndPlayerTurn();
            return;
        }
        Ui?.Refresh();
    }

    public void ResolveDeaths(Actor killer)
    {
        if (World == null) return;
        bool enemyDied = false;
        var player = World.Actors.Find(x => x.IsPlayer && !x.IsDead);
        foreach (var a in World.Actors.FindAll(x => x.JustDied))
        {
            a.JustDied = false;
            if (a.Team == "enemy") enemyDied = true;
            if (!a.IsPlayer)
            {
                Actor xpHolder = (killer != null && killer.IsPlayer) ? killer : (killer?.IsAlly == true ? player : null);
                if (a.Team == "enemy" && xpHolder != null && !xpHolder.IsDead)
                {
                    int xp = a.TemplateData?.Xp ?? 10;
                    if (xp > 0)
                    {
                        bool leveled = xpHolder.GainXp(xp);
                        if (leveled) Audio?.Sfx("levelup");
                        AddLog($"{xpHolder.Name} получает {xp} опыта за {a.Name}", "xp");
                    }
                }
                Audio?.Sfx("death");
                OnEnemyDeath(a);
                Ui?.OnActorDeath(a);
            }
            World.RemoveActor(a);
        }
        _SyncOutcome(enemyDied);
    }

    private void _SyncOutcome(bool enemyDied)
    {
        if (Over || World == null) return;
        var player = World.Actors.Find(a => a.IsPlayer && !a.IsDead);
        if (player == null)
        {
            Over = true;
            Outcome = "defeat";
        }
        else if (enemyDied && !World.Actors.Any(a => a.Team == "enemy" && !a.IsDead))
        {
            Over = true;
            Outcome = "victory";
        }
        if (Over) OnOutcome?.Invoke(Outcome);
    }

    public void OnEnemyDeath(Actor a)
    {
        if (a.TemplateData?.OnDeath?.Field != null)
        {
            string field = a.TemplateData.OnDeath.Field;
            int radius = a.TemplateData.OnDeath.Radius != 0 ? a.TemplateData.OnDeath.Radius : 1;
            foreach (var t in World.TilesInRadius(a.X, a.Y, radius))
            {
                if (!World.IsSolid(t.X, t.Y)) World.SetField(t, Physics.MakeField(field, 3, 1));
            }
            string how = a.IsSummon ? "рассыпается и оставляет стихию" : "разрывается, оставляя стихию";
            AddLog($"{a.Name} {how}", "effect");
        }
    }

    public async Task AllyTurn(Actor actor)
    {
        if (actor.IsDead || actor.SkipTurn) { actor.SkipTurn = false; actor.Ap = 2; return; }
        actor.Ap = 2;
        var target = World.NearestActor(actor.X, actor.Y, a => a.Team == "enemy" && !a.IsDead, 99);
        if (target == null) { actor.Ap = 0; return; }
        int d = Dist(actor, target);
        if (d <= actor.Reach)
        {
            SuppressTurnEnd = true;
            DoAttack(actor, target);
            SuppressTurnEnd = false;
            await Wait(Scale.MOVE_MS_PER_CELL);
        }
        else
        {
            var step = StepTowards(actor, target);
            if (step != null)
            {
                var path = World.FindPath(actor.X, actor.Y, step.X, step.Y);
                actor.MoveTo(step.X, step.Y, World, path);
                AddLog($"{actor.Name} движется к врагу", "move");
                await Wait(Scale.MOVE_MS_PER_CELL);
                actor.Ap -= 1;
                if (Dist(actor, target) <= actor.Reach && actor.Ap > 0)
                {
                    SuppressTurnEnd = true;
                    DoAttack(actor, target);
                    SuppressTurnEnd = false;
                    await Wait(Scale.MOVE_MS_PER_CELL);
                }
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
        return AiAct(actor, target).ContinueWith(_ => { actor.Ap = 0; });
    }

    public async Task AiAct(Actor actor, Actor target)
    {
        int d = Dist(actor, target);

        foreach (var sid in actor.Spells ?? new List<string>())
        {
            var spell = SPELLS.GetValueOrDefault(sid);
            if (spell == null || actor.Mp < spell.Mp) continue;
            if (d <= spell.Range && spell.Shape != "self")
            {
                var aim = PickSpellTarget(actor, target, spell);
                if (aim != null)
                {
                    var shape = ShapeTiles(actor, spell, aim.X, aim.Y).Where(t => t != null).ToList();
                    bool hitsOwn = shape.Any(t => World.ActorsAt(t.X, t.Y).Any(a => a != actor && a.IsFriendlyTo(actor)));
                    if (hitsOwn) continue;
                    int x = aim.X, y = aim.Y;
                    actor.Mp -= spell.Mp;
                    actor.Facing = actor.FacingTo(x, y);
                    SuppressTurnEnd = true;
                    var tiles = ShapeTiles(actor, spell, x, y);
                    DeliverSpell(actor, spell, tiles, "enemy");
                    Ui?.CastEffect(actor, spell, x, y, tiles);
                    AddLog($"{actor.Name} колдует {spell.Name}", "spell");
                    SuppressTurnEnd = false;
                    actor.Ap -= spell.Ap;
                    await Wait(340);
                    ResolveDeaths(actor);
                    break;
                }
            }
        }

        if (d <= actor.Reach && actor.Ap > 0 && !target.IsDead)
        {
            int dmg = Physics.ComputeDamage(actor.Attack + actor.Str, "physical", target, 1);
            target.TakeDamage(dmg, new DamageMeta { El = "physical", Source = "attack", Name = actor.Name });
            actor.Facing = actor.FacingTo(target.X, target.Y);
            Ui?.FlashActor(target, "physical");
            Ui?.FloatDamage(target, dmg, "physical");
            AddLog($"{actor.Name} бьёт {target.Name} — {dmg}", target.IsDead ? "kill" : "hit");
            actor.Ap -= 1;
            await Wait(260);
            ResolveDeaths(actor);
            if (target.IsPlayer && target.IsDead) { Over = true; return; }
        }

        if (actor.Ap > 0)
        {
            var step = StepTowards(actor, target);
            if (step != null)
            {
                var path = World.FindPath(actor.X, actor.Y, step.X, step.Y);
                actor.MoveTo(step.X, step.Y, World, path);
                AddLog($"{actor.Name} приближается", "move");
                await Wait(Scale.MOVE_MS_PER_CELL);
                actor.Ap -= 1;
            }
        }
    }

    public Point PickSpellTarget(Actor actor, Actor player, Spell spell)
    {
        return new Point(player.X, player.Y);
    }

    public CastResult ApplyShape(Actor actor, Spell spell, List<Cell> tiles, string who = "player")
    {
        int totalDmg = 0;
        Combo combo = null;
        bool comboUsed = false;
        bool slammed = false;
        foreach (var t in tiles)
        {
            if (t == null) continue;
            if (spell.Shape == "line" && t.Field?.Obscure == true && !spell.PierceObscure) break;
            var res = Physics.ApplySpellToTile(
                new SpellCtx
                {
                    World = World,
                    Combat = this,
                    Origin = new Point(actor.X, actor.Y),
                    OriginFacing = actor.Facing,
                },
                spell, t, t.Field, spell.Power,
                new SpellApplyOpts { AllowCombo = !comboUsed }
            );
            if (res.Combo != null && !comboUsed)
            {
                comboUsed = true;
                combo = res.Combo;
                string text = who == "enemy"
                    ? $"{actor.Name} вызывает комбинацию: {res.Combo.Name}"
                    : $"Комбинация: {res.Combo.Name}";
                AddLog(text, "combo");
                Ui?.FlashCombo(t.X, t.Y, res.Combo.Color);
                Audio?.Sfx(res.Combo.Explode ? "explosion" : "combo");
                Audio?.Voice(res.Combo.Explode ? "explosion" : "combo");
            }
            totalDmg += res.Damage.Sum(h => h.Dmg);
            foreach (var hit in res.Damage) Ui?.FloatDamage(hit.Actor, hit.Dmg, hit.El);
            foreach (var s in res.Statuses) Ui?.FlashStatus(s.actor, s.status);
            if (res.Slammed) slammed = true;
            t.Flash = 1;
        }
        return new CastResult { TotalDmg = totalDmg, Combo = combo, Slammed = slammed };
    }

    // ---- Прицеливание: клетки в дальности заклинания ----------------
    // Порт логики ui.setTargeting из js/ui.js: какую зону подсвечивать
    // при выбранном заклинании. Правила формы — те же, что у ShapeTiles.
    public List<Cell> SpellRangeTiles(Actor actor, Spell spell)
    {
        var result = new List<Cell>();
        if (actor == null || spell == null || World == null) return result;
        int range = spell.Range != 0 ? spell.Range : 4;
        int maxLen = spell.Length != 0 ? spell.Length : 99;
        for (int y = 0; y < World.H; y++)
        {
            for (int x = 0; x < World.W; x++)
            {
                var t = World.Get(x, y);
                if (t == null) continue;
                int d = Math.Max(Math.Abs(x - actor.X), Math.Abs(y - actor.Y));
                if (d == 0 && spell.Shape != "self") continue;
                if (d > range) continue;
                if (spell.Shape == "self")
                {
                    if (d == 0) result.Add(t);
                    continue;
                }
                if (spell.Shape == "point" || spell.Shape == "zone")
                {
                    result.Add(t);
                    continue;
                }
                if (spell.Shape == "line")
                {
                    if (InLine(actor, t, maxLen)) result.Add(t);
                }
                else if (spell.Shape == "cone")
                {
                    if (Math.Abs(AngleBetween(actor, t)) <= (spell.Angle != 0 ? spell.Angle : 90) / 2) result.Add(t);
                }
            }
        }
        return result;
    }

    bool InLine(Actor a, Cell t, int maxLen)
    {
        var tiles = World.LineTiles(a.X, a.Y, t.X, t.Y);
        return tiles.Count <= maxLen + 1 && tiles.Any(x => x.X == t.X && x.Y == t.Y);
    }

    double AngleBetween(Actor a, Cell t)
    {
        int dx = t.X - a.X, dy = t.Y - a.Y;
        double deg = (Math.Atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
        if (deg > 180) deg -= 360;
        return deg;
    }

    public Point StepTowards(Actor actor, Actor target)
    {
        var path = World.FindPath(actor.X, actor.Y, target.X, target.Y);
        if (path != null && path.Count >= 2)
        {
            var next = path[1];
            if (World.ActorAt(next.X, next.Y) != null) return null;
            return next;
        }
        int[][] dirs = { new[] { 0, -1 }, new[] { 1, -1 }, new[] { 1, 0 }, new[] { 1, 1 }, new[] { 0, 1 }, new[] { -1, 1 }, new[] { -1, 0 }, new[] { -1, -1 } };
        Point best = default;
        bool hasBest = false;
        double bestD = Math.Sqrt((actor.X - target.X) * (actor.X - target.X) + (actor.Y - target.Y) * (actor.Y - target.Y));
        foreach (var d in dirs)
        {
            int dx = d[0], dy = d[1];
            int nx = actor.X + dx, ny = actor.Y + dy;
            if (dx != 0 && dy != 0)
            {
                if (!World.CanWalk(actor.X + dx, actor.Y) || World.ActorAt(actor.X + dx, actor.Y) != null) continue;
                if (!World.CanWalk(actor.X, actor.Y + dy) || World.ActorAt(actor.X, actor.Y + dy) != null) continue;
            }
            if (!World.CanWalk(nx, ny) || World.ActorAt(nx, ny) != null) continue;
            double dist = Math.Sqrt((nx - target.X) * (nx - target.X) + (ny - target.Y) * (ny - target.Y));
            if (dist < bestD)
            {
                bestD = dist;
                best = new Point(nx, ny);
                hasBest = true;
            }
        }
        return hasBest ? best : null;
    }

    public virtual Task Wait(int ms) { return Task.Delay(ms); }
}

public class LogEntry
{
    public string Text;
    public string Kind;
    public int Turn;
}
}
