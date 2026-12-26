// ============================================================
// DivOS — боевая система: очки действий, очередь, цель, ИИ
// Прямой перенос js/combat.js без рефакторинга.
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
    public World World; public IUi Ui; public IAudio Audio;
    public int Turn = 0; public string SelectedSpell = null;
    /// <summary>Режим прыжка: клик по карте — только DoJump (не ходьба).</summary>
    public bool JumpMode = false;
    /// <summary>Режим толчка: клик по клетке с пропом/актёром — толкает его
    /// от актёра к цели (1 АП, как прыжок).</summary>
    public bool PushMode = false;
    public bool Busy = false; public List<LogEntry> Log = new();
    public bool Over = false; public string Outcome = null;
    public bool SuppressTurnEnd = false;
    private bool _mpReset = false;
    public Actor PlayerActorOverride;
    public Action<string> OnOutcome;
    /// <summary>ГПСЧ боя: сид хранится в снапшоте, откат повторяет исход броска.</summary>
    public int RngSeed { get; private set; } = 1;
    public Combat Rng => this;

    public Combat(World world, IUi ui) { World = world; Ui = ui; SetSeed(Environment.TickCount); }

    public void SetSeed(int seed) { RngSeed = seed == 0 ? 1 : seed; }

    /// <summary>Следующий бросок [0, 1). ЛКГ, состояние = RngSeed.</summary>
    public double RollChance()
    {
        unchecked { RngSeed = RngSeed * 1664525 + 1013904223; }
        return ((RngSeed >> 8) & 0xFFFFFF) / (double)0x1000000;
    }

    public void AddLog(string text, string kind = "") { Log.Add(new LogEntry { Text = text, Kind = kind, Turn = Turn }); if (Log.Count > 120) Log.RemoveAt(0); Ui?.RenderLog(); }

    public void StartTurn(Actor actor)
    {
        if (actor.IsPlayer) Audio?.Sfx("turn");
        if (actor.IsPlayer) _mpReset = false;
        if (!_mpReset) { actor.Mp = actor.MaxMp; _mpReset = true; }
        var dmg = actor.TickStatuses(1);
        foreach (var d in dmg) { AddLog($"{actor.Name} горит/отравлен ({d.Dmg})", "tick"); Ui?.FlashActor(actor, d.El); }
        actor.EndTurn();
        foreach (var kv in actor.Statuses) if (STATUSES.TryGetValue(kv.Key, out var st) && st.Skip) { AddLog($"{actor.Name} в состоянии «{st.Name}» — пропускает ход", "status"); actor.SkipTurn = true; }
        ResolveDeaths(null);
    }

    public void SelectSpell(string id) { if (Busy || Over) return; CancelJump(); CancelPush(); var actor = PlayerActorOverride ?? World.Actors.Find(a => a.IsPlayer); if (actor == null) return; if (!actor.KnowsSpell(id)) return; var spell = SPELLS[id]; if (actor.Mp < spell.Mp) { Ui?.Toast("Недостаточно маны"); return; } SelectedSpell = id; Ui?.SetTargeting(spell); }
    public void CancelSpell() { SelectedSpell = null; Ui?.SetTargeting(null); }
    public void SelectJump() { if (Busy || Over) return; CancelSpell(); JumpMode = true; }
    public void CancelJump() { JumpMode = false; }

    /// <summary>Режим толчка: клик по пропу/актёру — толкает его от актёра к цели.</summary>
    public void SelectPush() { if (Busy || Over) return; CancelSpell(); CancelJump(); PushMode = true; }
    public void CancelPush() { PushMode = false; }

    public void TogglePush() { if (Busy || Over) return; if (PushMode) CancelPush(); else SelectPush(); }

    /// <summary>Присед / встать: 0 АП. Меняет рост, глаза и бюджет ходьбы.</summary>
    public void ToggleCrouch(Actor actor)
    {
        if (Busy || Over || actor == null || actor.IsDead) return;
        actor.Crouched = !actor.Crouched;
        AddLog(actor.Crouched ? $"{actor.Name} приседает" : $"{actor.Name} встаёт", "move");
    }

    public void HandleClick(int x, int y, double fx = double.NaN, double fy = double.NaN, bool shift = false, double fz = double.NaN)
    {
        if (World == null || Busy || Over) return;
        var actor = PlayerActorOverride ?? World.Actors.Find(a => a.IsPlayer);
        if (actor == null) return;
        var tile = World.Get(x, y); if (tile == null) return;
        if (JumpMode) { ClickJump(actor, x, y, fx, fy); return; }
        if (PushMode) { ClickPush(actor, x, y, fx, fy); return; }
        if (SelectedSpell == null) { ClickMoveOrAttack(actor, x, y, fx, fy, shift); return; }
        var spell = SPELLS[SelectedSpell];
        if (actor.Mp < spell.Mp) { CancelSpell(); return; }
        CastSpell(actor, spell, x, y, fx, fy, fz);
    }

    /// <summary>
    /// PR3: превью клика при выбранном заклинании — ровно ветка HandleClick
    /// (Busy/Over, актёр, клетка, режим прыжка, мана) + PlanCast. JS
    /// показывает допустимость/форму/цели только отсюда (PreviewCast).
    /// </summary>
    public CastPlan PreviewSpellClick(int x, int y, double fx = double.NaN, double fy = double.NaN, double fz = double.NaN)
    {
        var none = new CastPlan { ImpactX = x, ImpactY = y };
        if (World == null || Over) { none.Reason = "Бой окончен"; return none; }
        if (Busy) { none.Reason = "Ждите"; return none; }
        var actor = PlayerActorOverride ?? World.Actors.Find(a => a.IsPlayer);
        if (actor == null) { none.Reason = "Нет героя"; return none; }
        if (World.Get(x, y) == null) { none.Reason = "Вне поля"; return none; }
        if (JumpMode || SelectedSpell == null || !SPELLS.TryGetValue(SelectedSpell, out var spell)) { none.Reason = "Заклинание не выбрано"; return none; }
        if (actor.Mp < spell.Mp) { none.Reason = "Недостаточно маны"; return none; }
        var plan = PlanCast(actor, spell, x, y, fx, fy, fz);
        FillAimPreview(actor, spell, plan, x, y);
        return plan;
    }

    // Поле дисков зоны: максимум (r − евклид) > 0 — точка внутри белой линии.
    public static bool ZoneFieldAllows(List<(double X, double Y, double R)> disks, double px, double py)
    {
        double m = double.NegativeInfinity;
        foreach (var d in disks) { double v = d.R - Math.Sqrt(Math.Pow(px - d.X, 2) + Math.Pow(py - d.Y, 2)); if (v > m) m = v; }
        return m > 0;
    }

    public int Dist(Actor a, int bx, int by) { return Math.Max(Math.Abs(a.X - bx), Math.Abs(a.Y - by)); }
    public int Dist(Actor a, Actor b) { return Math.Max(Math.Abs(a.X - b.X), Math.Abs(a.Y - b.Y)); }

    /// <summary>
    /// PR10: досягаемость атаки. Ближний бой (Reach ≤ 1) — соседняя клетка
    /// (Chebyshev, как раньше); дальнобойный (Reach > 1) — МЕТРЫ: евклид между
    /// точками стояния ≤ Reach (тот же метр, что у дальности заклинаний).
    /// </summary>
    public bool InReach(Actor a, Actor b)
    {
        if (a == null || b == null) return false;
        if (a.Reach <= 1) return Dist(a, b) <= a.Reach;
        var (ax, ay) = a.StandingBoard(); var (bx, by) = b.StandingBoard();
        return Math.Sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by)) * Scale.CELL_M <= a.Reach + 1e-9;
    }

    bool ExplorePeaceful => World?.ExplorePeaceful == true;

    public void ClickMoveOrAttack(Actor actor, int x, int y, double fx = double.NaN, double fy = double.NaN, bool shift = false)
    {
        var target = World.ActorAt(x, y);
        if (target != null && !actor.IsFriendlyTo(target) && InReach(actor, target)) { DoAttack(actor, target); return; }
        // Удар по пропу (решение юзера 2026-11-29): Shift+клик в упор —
        // мили-урон тайлу (добой уроном = разрез/разрушение, машина
        // состояний). Обычный клик сохраняет «подойти и забраться».
        if (shift)
        {
            var prop = World.Get(x, y);
            if (prop?.Tile?.Destructible == true && prop.Hp > 0)
            {
                if (Dist(actor, x, y) <= actor.Reach) DoAttackProp(actor, prop);
                else Ui?.Toast("Слишком далеко для удара");
                return;
            }
        }
        int hop = Dist(actor, x, y);
        if (hop == 1 && World.CanClimb(x, y, HasStickyGloves(actor))) { DoClimb(actor, x, y, fx, fy); return; }
        // Реставрация (2026-12-24): сход в домене лазания — часть ходьбы (зона);
        // ГЛУБЖЕ домена (каменная стена без перчаток, 2.8 > 1.85) в упор —
        // climb 1 АП (контракт m153: спуск не дешевле подъёма).
        if (hop == 1 && World.CanWalk(x, y))
        {
            double dfx = double.IsNaN(fx) ? x : fx, dfy = double.IsNaN(fy) ? y : fy;
            if (World.GroundZ(dfx, dfy) < actor.Z - Navigation.ClimbDomainMax(actor) - 1e-6) { DoClimb(actor, x, y, fx, fy); return; }
        }
        if (x == actor.X && y == actor.Y) { DoMove(actor, x, y, fx, fy); return; }
        if (ExplorePeaceful) { ClickMoveExplore(actor, x, y, fx, fy); return; }
        // Карта с рельефом: ходьба/лазание/прыжок маршрутизирует PlatformZone
        // (честные цены в АП по поверхностям; шаг на холм 0.3 м — это walk).
        if (World.HasTerrain) { ClickMoveTerrain(actor, x, y, fx, fy); return; }
        // Зона хода (3.0): правило = то, что нарисовано. Единственный валидатор
        // посадки — CanLand (шаг 1 плана nav-refactor-plan.md): поле зоны
        // (диски минус дырки / круг) + занятость клетки. Проверки длины
        // клеточного пути в DoMove больше нет: клеточный путь и микро-граф
        // используют одно угловое правило, расхождение — только старт/посадка
        // (учтено в Pad, тем же, который обещает нарисованная линия).
        double pfx = double.IsNaN(fx) ? x : fx, pfy = double.IsNaN(fy) ? y : fy;
        actor.EnsureMicroAnchor();
        var (sbx, sby) = actor.StandingBoard();
        var zone = World.MoveZoneMicro(sbx, sby, actor.MoveBudgetM, actor, withLoops: false);
        // Причина отказа — из того же правила (LandingRules): клик в тело врага
        // в соседней клетке — «занято», а не «далеко»; другой уровень — подсказка.
        if (LandingRules.TryLandToast(World, actor, pfx, pfy, zone, Ui)) DoMove(actor, x, y, fx, fy);
    }

    /// <summary>Мирный полигон: любая достижимая клетка (без лимита АП и зоны).</summary>
    void ClickMoveExplore(Actor actor, int x, int y, double fx, double fy)
    {
        if (World.HasTerrain)
        {
            var costs = PlatformZone.Costs(World, actor, 99);
            var cell = costs.Find(c => c.X == x && c.Y == y);
            if (cell == null) { Ui?.Toast(World.ActorAt(x, y) != null ? "Клетка занята" : "Сюда не добраться"); return; }
            if (cell.Mode == "climb") { DoClimb(actor, x, y, fx, fy); return; }
            if (cell.Mode == "jump") { ClickJump(actor, x, y, fx, fy); return; }
        }
        else
        {
            var path = World.FindPath(actor.X, actor.Y, x, y, actor);
            if (path == null) { Ui?.Toast("Сюда не добраться"); return; }
        }
        DoMove(actor, x, y, fx, fy);
    }

    /// <summary>Клик на карте с рельефом: PlatformZone решает действие —
    /// walk (шаг по холму/ям, ≤0.55 м перепада) / climb (уступ ≤1.85 м,
    /// с перчатками ≤2.85) / jump (дальше или через разрыв — нужен режим J).</summary>
    void ClickMoveTerrain(Actor actor, int x, int y, double fx, double fy)
    {
        if (x == actor.X && y == actor.Y) { DoMove(actor, x, y, fx, fy); return; } // микро-сдвиг
        // Бюджет = одно действие (паритет визуалу UiInterop: Costs(maxAp 1)).
        var costs = PlatformZone.Costs(World, actor, 1);
        var cell = costs.Find(c => c.X == x && c.Y == y);
        if (cell == null) { Ui?.Toast(World.ActorAt(x, y) != null ? "Клетка занята" : "Сюда не добраться"); return; }
        if (cell.Mode == "climb") { DoClimb(actor, x, y, fx, fy); return; }
        if (cell.Mode == "jump") { ClickJump(actor, x, y, fx, fy); return; } // валидация внутри (SegmentClear + CanJumpTo)
        DoMove(actor, x, y, fx, fy);
    }

    public void ClickJump(Actor actor, int x, int y, double fx = double.NaN, double fy = double.NaN)
    {
        if (!ExplorePeaceful && actor.Ap <= 0 && actor != PlayerActorOverride) { Ui?.Toast("Нет действий"); return; } // управляемый — песочница
        if (!JumpReach.SegmentClear(World, actor, x, y)) { Ui?.Toast("На пути препятствие"); return; }
        if (!World.CanJumpTo(actor, x, y)) { Ui?.Toast("Сюда нельзя прыгнуть"); return; }
        DoJump(actor, x, y, fx, fy);
    }

    /// <summary>Клик в режиме толчка: толкает проп или актёра из соседней
    /// клетки в направлении от актёра к цели (1 АП).</summary>
    public void ClickPush(Actor actor, int x, int y, double fx = double.NaN, double fy = double.NaN)
    {
        if (!ExplorePeaceful && actor.Ap <= 0 && actor != PlayerActorOverride) { Ui?.Toast("Нет действий"); return; }
        var dx = Math.Sign(x - actor.X);
        var dy = Math.Sign(y - actor.Y);
        if (dx == 0 && dy == 0) { Ui?.Toast("Себя не толкнуть"); return; } // 자신의 клетка — не цель
        var tile = World.Get(x, y);
        if (tile == null) { Ui?.Toast("Вне поля"); return; }

        // Актёр на цели: отбрасывание + слэм об препятствие.
        var victim = World.ActorAt(x, y);
        if (victim != null && !victim.IsDead && victim != actor)
        {
            var kr = victim.KnockbackResult(dx, dy, 1);
            if (kr.Moved)
            {
                victim.SetPos(kr.To.X, kr.To.Y, World, null);
                World.BumpNavVersionMove(victim.X, victim.Y, victim.X, victim.Y);
            }
            var ctx = new SpellCtx { World = World, Combat = this, Origin = new Point(actor.X, actor.Y) };
            var hits = Physics.ResolveSlam(ctx, victim, kr);
            // ResolveSlam уже применил урон/стан самому актеру и 피해 по пути.
            // Здесь только фиксируем урон в лог/float для отображения.
            if (kr.Moved || hits.Count > 0)
            {
                foreach (var h in hits)
                {
                    if (h.Actor != null) Ui?.FloatDamageAt(h.Actor.X, h.Actor.Y, h.Dmg, "physical");
                }
                AddLog($"{actor.Name} отбросил {victim.Name}", "hit");
            }
            else
            {
                AddLog($"{actor.Name} толкнул {victim.Name}", "hit");
            }
            SpendAp(actor, 1);
            CancelPush();
            ResolveDeaths(actor);
            AfterAction(actor);
            return;
        }

        // Проп: толчок через ядро (PushDestructible шлёт PropCommand в JS).
        var prop = tile;
        if (prop.Tile?.Solid == true && prop.Tile?.Destructible == true && prop.Hp > 0)
        {
            var moved = World.PushDestructible(prop.X, prop.Y, dx, dy, 1);
            if (moved != null)
            {
                AddLog($"{actor.Name} толкнул {prop.Tile.Name}", "move");
                SpendAp(actor, 1);
            }
            else Ui?.Toast("Проп не сдвинется");
        }
        else
        {
            Ui?.Toast("Ничего толкать тут нельзя");
        }
        CancelPush();
    }

    public static bool HasStickyGloves(Actor actor) { return actor != null && actor.Items.TryGetValue("stickyGloves", out int n) && n > 0; }

    /// <summary>Видимость тела цели из глаз стрелка. Melee (Reach ≤ 1) не гейтится.</summary>
    public VisResult AimVisibility(Actor actor, Actor target) => Visibility.Body(World, actor, target);

    public void DoAttack(Actor actor, Actor target)
    {
        Actor victim = target;
        if (actor.Reach > 1)
        {
            var vis = AimVisibility(actor, target);
            if (!vis.Any) { Ui?.Toast("Нет линии видимости"); return; }
            if (RollChance() >= vis.V)
            {
                // Промах: если цель частично заслонена актёром — снаряд летит в заслонившего.
                var blocker = vis.Rays.Where(r => r.Block == RayBlock.Actor && r.Blocker != null && !r.Blocker.IsDead)
                    .GroupBy(r => r.Blocker).OrderByDescending(g => g.Count()).Select(g => g.Key).FirstOrDefault();
                if (blocker == null)
                {
                    actor.Facing = actor.FacingTo(target.X, target.Y); actor.Anim["act"] = 1;
                    AddLog($"{actor.Name} промахивается по {target.Name}", "miss");
                    SpendAp(actor, 1); AfterAction(actor); return;
                }
                victim = blocker;
                AddLog($"{actor.Name} промахивается и попадает в {blocker.Name}", "miss");
            }
        }
        actor.Facing = actor.FacingTo(victim.X, victim.Y);
        double heightMul = actor.Z - victim.Z > 0.5 ? 1.5 : 1.0;
        int baseDmg = Physics.ComputeDamage(actor.Attack + actor.Str, "physical", victim, 1);
        int dmg = (int)Math.Round(baseDmg * heightMul, MidpointRounding.AwayFromZero);
        victim.TakeDamage(dmg, new DamageMeta { El = "physical", Source = "attack", Name = actor.Name });
        Audio?.Sfx("hit"); actor.Anim["act"] = 1;
        Ui?.FlashActor(victim, "physical"); Ui?.FloatDamage(victim, dmg, "physical");
        AddLog(heightMul > 1.0 ? $"{actor.Name} бьёт {victim.Name} сверху — {dmg}" : $"{actor.Name} бьёт {victim.Name} — {dmg}", victim.IsDead ? "kill" : "hit");
        _ApplyOnHitField(actor, victim);
        SpendAp(actor, 1); ResolveDeaths(actor); AfterAction(actor);
    }

    /// <summary>Удар по пропу в упор (Shift+клик): урон = атака+сила (у тайла
    /// нет брони). Добой уроном запускает машину состояний — разрез (культя
    /// CutTopM) или разрушение; бочка при добое взрывается по полным правилам
    /// (DamageTile → _Explode). АП тратится как за обычную атаку.</summary>
    public void DoAttackProp(Actor actor, Cell tile)
    {
        if (World == null || tile == null) return;
        string name = tile.Tile?.Name ?? "препятствие";
        actor.Facing = actor.FacingTo(tile.X, tile.Y);
        int dmg = Math.Max(1, actor.Attack + actor.Str);
        World.DamageTile(tile.X, tile.Y, dmg);
        Audio?.Sfx("hit"); actor.Anim["act"] = 1;
        Ui?.FloatDamageAt(tile.X, tile.Y, dmg, "physical");
        AddLog($"{actor.Name} бьёт {name} — {dmg}", "hit");
        SpendAp(actor, 1); ResolveDeaths(actor); AfterAction(actor);
    }

    public void _ApplyOnHitField(Actor actor, Actor target)
    {
        var hitField = actor.OnHitField ?? actor.TemplateData?.OnHitField;
        if (hitField == null) return;
        string el = hitField.El;
        int turns = hitField.Turns != 0 ? hitField.Turns : 2;
        int radius = hitField.Radius;
        var tiles = radius > 0 ? World.TilesInRadius(target.X, target.Y, radius) : new List<Cell> { World.Get(target.X, target.Y) };
        var hitSpell = new Spell { Id = "elemental_hit", Name = actor.Name, Element = el, Power = 0.6, LeavesField = el, FieldTurns = turns };
        ApplyShape(actor, hitSpell, tiles, actor.IsAlly ? "player" : "enemy");
    }

    // fx, fy — дробная точка клика: сажает актёра на микро-узел внутри
    // клетки цели (уровень 2 «невидимой сетки»). ИИ без точки — в центр.
    public void DoMove(Actor actor, int x, int y, double fx = double.NaN, double fy = double.NaN)
    {
        double pfx = double.IsNaN(fx) ? x : fx;
        double pfy = double.IsNaN(fy) ? y : fy;
        var (mx, my) = MicroGrid.ClampMicroInCell(x, y, pfx, pfy); // непрерывная посадка (2.1)
        if (x == actor.X && y == actor.Y)
        {
            // Микро-сдвиг внутри своей клетки: без пути, стоимость — те же 1 AP.
            // Эффект поля не применяется: актёр не входил в новую клетку.
            if (mx == actor.Mx && my == actor.My) { Ui?.Toast(LandingRules.Toast(LandReject.SamePoint)); return; }
            actor.MoveToMicro(mx, my, World, null);
            SpendAp(actor, 1);
            AddLog($"{actor.Name} меняет позицию", "move");
            AfterAction(actor);
            return;
        }
        // Охрана посадки (шаг 0 плана; этап B — точечная): тело другого актёра
        // — отказ (враг: диск 0.35 на его высоте, союзник: клетка). DoMove —
        // публичный вход и без зоны (ИИ, тесты, сдвиг в своей клетке), поэтому
        // проверка тела остаётся здесь (клик уже прошёл её в LandingRules.Check;
        // повтор идемпотентен). Kernel-guard в MoveToMicro — страховка для
        // всех остальных вызовов; формулировка одна — LandingRules.BodyFree.
        double lfx = MicroGrid.BoardFromMicro(mx), lfy = MicroGrid.BoardFromMicro(my);
        if (!LandingRules.BodyFree(World, lfx, lfy, actor)) { Ui?.Toast(LandingRules.Toast(LandReject.Occupied)); return; }
        // Клеточный путь — только маршрут анимации: единственное правило
        // посадки = CanLand в ClickMoveOrAttack (шаг 1 плана).
        var path = World.FindPath(actor.X, actor.Y, x, y, actor);
        if (path == null || path.Count < 2) { Ui?.Toast(LandingRules.Toast(LandReject.NoPath)); return; }
        actor.MoveToMicro(mx, my, World, path);
        SpendAp(actor, 1);
        AddLog($"{actor.Name} перемещается", "move");
        _ApplyFieldEffect(actor, World.Get(x, y));
        ResolveDeaths(null);
        if (actor.IsDead || Over) return;
        AfterAction(actor);
    }

    public void DoJump(Actor actor, int x, int y, double fx = double.NaN, double fy = double.NaN)
    {
        double fromZ = actor.Z;
        // Посадка: точка клика, зажатая в клетку (как шаг на земле);
        // без точки — центр клетки. Стоимость по-прежнему до центра клетки
        // (контракт зоны прыжка), визуальная дуга заканчивается в точке.
        double dfx = double.IsNaN(fx) ? x : fx, dfy = double.IsNaN(fy) ? y : fy; // без точки — центр тайла
        var (lmx, lmy) = MicroGrid.ClampMicroInCell(x, y, dfx, dfy);
        double landFx = MicroGrid.BoardFromMicro(lmx), landFy = MicroGrid.BoardFromMicro(lmy);
        // Непрерывная крыша пропов: прыжок садится НА КРЫШУ — Z считаем от
        // ФИНАЛЬНОЙ (зажатой) точки посадки. Раньше Z считался от сырого
        // клика: клик в фасад стены — точка ровно на границе клеток,
        // floor() отдавал клетку ПЕРЕД стеной → landZ = пол → «прыжок на
        // землю под стеной» (решение юзера 2026-11-29).
        double landZ = World.GroundZ(landFx, landFy);
        double horiz = JumpReach.HorizMeters(actor.PosFx, actor.PosFy, x, y);
        var arc = JumpReach.BuildArcPath(actor.PosFx, actor.PosFy, fromZ, landFx, landFy, landZ);
        actor.CommitJump(x, y, landFx, landFy, landZ, World, arc, JumpReach.JumpDurationMs(horiz));
        SpendAp(actor, 1);
        bool down = landZ < fromZ - 0.05;
        AddLog(down ? $"{actor.Name} спрыгивает" : $"{actor.Name} запрыгивает", "move");
        CancelJump();
        _ApplyFieldEffect(actor, World.Get(x, y)); ResolveDeaths(null);
        if (actor.IsDead || Over) return; AfterAction(actor);
    }

    public void DoClimb(Actor actor, int x, int y, double fx = double.NaN, double fy = double.NaN)
    {
        var tile = World.Get(x, y);

        // Лазание: посадка в точку клика (зажатую в клетку), Z — единый
        // FootLift (визуальная крыша, как у прыжка). Раньше: угол клетки и
        // Z = TopM + FLOOR (на FLOOR_TOP выше прыжка на тот же объект).
        double dfx = double.IsNaN(fx) ? x : fx, dfy = double.IsNaN(fy) ? y : fy; // без точки — центр тайла
        var (lmx, lmy) = MicroGrid.ClampMicroInCell(x, y, dfx, dfy);
        double fromZ = actor.Z;
        actor.SetPos(MicroGrid.BoardFromMicro(lmx), MicroGrid.BoardFromMicro(lmy), World,
            new List<Point> { new Point(actor.X, actor.Y), new Point(x, y) });

        bool down = actor.Z < fromZ - 0.05;
        SpendAp(actor, 1); AddLog(down ? $"{actor.Name} спустился" : $"{actor.Name} забрался на {tile?.Tile?.Name ?? "объект"}", "move"); 
        ResolveDeaths(null);
        if (actor.IsDead || Over) return; AfterAction(actor);
    }

    public void _ApplyFieldEffect(Actor actor, Cell tile)
    {
        if (tile?.Fields == null || actor.IsDead) return;
        foreach (var f in tile.Fields)
        {
            if (actor.IsDead) break;
            if (f.El == "fire" || f.El == "lava")
            {
                int dmg = Math.Max(1, (int)Math.Round(4 * (actor.Armor != 0 ? 0.5 : 1), MidpointRounding.AwayFromZero));
                actor.TakeDamage(dmg, new DamageMeta { El = "fire", Source = "field", Name = "Горящее поле" });
                Ui?.FloatDamage(actor, dmg, "fire");
                if (!actor.IsDead) Physics.ApplyStatus(actor, "burn", 1, 2);
            }
            else if (f.El == "poison") Physics.ApplyStatus(actor, "poison", 1, 2);
            else if (f.El == "earth") Physics.ApplyStatus(actor, "slow", 1, 2);
        }
    }

    /// <summary>
    /// PR3: допустимость и последствия каста БЕЗ побочных эффектов. Тот же
    /// расчёт ведёт CastSpell (валидация, форма, клетки эффекта, точка
    /// попадания) и превью Blazor (PreviewCast, SpellTargets, SpellTiles) —
    /// расхождение превью и каста невозможно по построению.
    /// Ману не проверяет (её проверяет HandleClick / превью отдельно).
    /// withShape=false — только допустимость (подсветка дальности).
    /// </summary>
    public CastPlan PlanCast(Actor actor, Spell spell, int tx, int ty, double fx = double.NaN, double fy = double.NaN, double fz = double.NaN, bool withShape = true)
    {
        var plan = new CastPlan { ImpactX = tx, ImpactY = ty };
        if (actor == null || spell == null || World == null) { plan.Reason = "Нет цели"; return plan; }
        if (World.Get(tx, ty) == null) { plan.Reason = "Вне поля"; return plan; }
        bool frac0 = !double.IsNaN(fx) && !double.IsNaN(fy);
        double px0 = frac0 ? ClampToCell(fx, tx) : tx, py0 = frac0 ? ClampToCell(fy, ty) : ty;
        plan.AimZ = AimZ(tx, ty, px0, py0, fz);
        // Дальность в МЕТРАХ: евклид от точки стояния до точки клика (круг —
        // его рисует зона каста, CastZone). Клетка кастера — для «self».
        if (CastDistM(actor, tx, ty, fx, fy, fz) > spell.Range + 1e-9) { plan.Reason = $"Вне дальности ({spell.Range} м)"; return plan; }
        if (spell.Shape == "self" && Dist(actor, tx, ty) != 0) { plan.Reason = "Только на себя"; return plan; }
        // Каст в точку на земле (не снаряд): точка должна быть видна из глаз.
        // Снаряд летит и взрывается о первую преграду — целиться за стену можно.
        if (spell.Delivery != "projectile" && spell.Shape != "self" && spell.Shape != "relocate")
        {
            bool frac = !double.IsNaN(fx) && !double.IsNaN(fy);
            double px = frac ? ClampToCell(fx, tx) : tx, py = frac ? ClampToCell(fy, ty) : ty;
            // Цель — верх поверхности клетки (крыша ящика, а не пол под ним):
            // иначе луч к низкой точке сам упирается в клетку цели.
            var tc = World.Get(tx, ty);
            double pz = double.IsNaN(fz) ? Math.Max(World.SpellZ(px, py), World.FootLift(tc)) + 0.05 : fz;
            var ray = Visibility.Point(World, actor, px, py, pz);
            // Актёры на пути не запрещают каст в точку; запрещает стена/рельеф.
            // Сэмпл внутри самой клетки цели не считается преградой.
            if (ray.Block == RayBlock.Terrain)
            {
                double bx = ray.Ax + (ray.Bx - ray.Ax) * ray.BlockU;
                double by = ray.Ay + (ray.By - ray.Ay) * ray.BlockU;
                if (World.CellOfBoard(bx) != tx || World.CellOfBoard(by) != ty)
                { plan.Reason = "Нет линии видимости"; return plan; }
            }
        }
        if (spell.Summon != null)
        {
            if (!World.CanWalk(tx, ty) || World.ActorAt(tx, ty) != null) { plan.Reason = "Клетка занята или недоступна"; return plan; }
            int activeSummons = World.AllActors().Count(a => a.IsSummon && a.OwnerId == actor.Id);
            if (activeSummons >= 2) { plan.Reason = "Максимум 2 призванных элементаля"; return plan; }
        }
        plan.Ok = true;
        if (!withShape) return plan;
        if (spell.Summon != null)
        {
            var c = World.Get(tx, ty);
            plan.Shape.Add(c); plan.Area.Add(c);
            return plan;
        }
        plan.Shape = ShapeTiles(actor, spell, tx, ty, fx, fy).Where(t => t != null).ToList();
        plan.Area = ResolveArea(actor, spell, plan.Shape, tx, ty, fx, fy, out int ix, out int iy, out var geo, fz);
        plan.ImpactX = ix; plan.ImpactY = iy; plan.Geo = geo;
        // PR9: шар и луч задевают по геометрии (точка стояния в шаре/полосе),
        // остальное — по клеткам эффекта.
        var geoHits = GeoHits(actor, geo);
        if (geoHits != null) { plan.Hits = geoHits; plan.HitsByGeo = true; return plan; }
        var seen = new HashSet<int>();
        foreach (var t in plan.Area)
            foreach (var a in World.ActorsAt(t.X, t.Y))
                if (a != actor && !a.IsDead && seen.Add(a.Id)) plan.Hits.Add(a);
        return plan;
    }

    /// <summary>
    /// Дистанция каста, м (3D, CELL_M = 1): от точки стояния кастера на его
    /// высоте (World.SpellZOf) до дробной точки клика, клампнутой в кликнутую
    /// клетку, на отрисованном рельефе (World.SpellZ); без точки (NaN, ИИ) —
    /// до центра клетки.
    /// </summary>
    public double CastDistM(Actor actor, int tx, int ty, double fx = double.NaN, double fy = double.NaN, double fz = double.NaN)
    {
        bool frac = !double.IsNaN(fx) && !double.IsNaN(fy);
        double px = frac ? ClampToCell(fx, tx) : tx, py = frac ? ClampToCell(fy, ty) : ty;
        var (ax, ay) = actor.StandingBoard();
        double az = World.SpellZOf(actor);
        if (double.IsNaN(fz)) return World.SpellDist(ax, ay, az, px, py);
        double pz = fz;
        double dx = px - ax, dy = py - ay, dz = pz - az;
        return Math.Sqrt(dx * dx + dy * dy + dz * dz) * Scale.CELL_M;
    }

    /// <summary>Высота пуска снаряда/луча: грудь кастера (как визуал PR10).</summary>
    public const double LaunchM = 1.1;

    /// <summary>Высота точки прицела: явный fz или верх поверхности клетки.</summary>
    public double AimZ(int tx, int ty, double px, double py, double fz)
    {
        if (!double.IsNaN(fz)) return fz;
        var tc = World.Get(tx, ty);
        return Math.Max(World.SpellZ(px, py), World.FootLift(tc));
    }

    /// <summary>
    /// Зона каста (правило дальности = визуал): точки рельефа не дальше
    /// Range м (3D) от кастера на высоте Z — на ровном поле круг; клиент
    /// строит контур по той же поверхности (js/castZone.js). null — у заклинания своя схема дальности
    /// («Перестановка» — сфера 9 м от предмета; «self» — только своя клетка).
    /// </summary>
    public (double Cx, double Cy, double R, double Z)? CastZone(Actor actor, Spell spell)
    {
        if (actor == null || spell == null) return null;
        if (spell.Shape == "relocate" || spell.Shape == "self") return null;
        var (ax, ay) = actor.StandingBoard();
        return (ax, ay, spell.Range, World.SpellZOf(actor));
    }

    public void CastSpell(Actor actor, Spell spell, int tx, int ty, double fx = double.NaN, double fy = double.NaN, double fz = double.NaN)
    {
        var plan = PlanCast(actor, spell, tx, ty, fx, fy, fz);
        if (!plan.Ok) { Ui?.Toast(plan.Reason); return; }
        actor.Mp -= spell.Mp; actor.Facing = actor.FacingTo(tx, ty); actor.Anim["act"] = 1;
        Audio?.SpellSfx(spell); SelectedSpell = null; Ui?.SetTargeting(null); Busy = true;
        bool spent = false;
        try
        {
            if (spell.Summon != null)
            {
                var summon = ActorFactory.CreateCreature(spell.Summon, tx, ty, new CreatureOpts { Team = actor.Team, IsAlly = actor.IsPlayer || actor.IsAlly, OwnerId = actor.Id });
                summon.World = World; World.AddActor(summon);
                TryCastEffect(actor, spell, tx, ty, new List<Cell> { World.Get(tx, ty) });
                AddLog($"{actor.Name} призывает: {summon.Name}", "spell");
                SpendAp(actor, spell.Ap); spent = true; return;
            }
            if (spell.Element == "air") { var wind = World.SetWindFromCast(actor.X, actor.Y, tx, ty); AddLog($"Ветер сменился: {wind.Name} {wind.Arrow}", "effect"); }
            // Эффект — ровно клетки плана (их же показало превью).
            var applied = ApplyShape(actor, spell, plan.Area, "player", plan.HitsByGeo ? plan.Hits : null);
            // Снаряд летит в клетку попадания плана (стена/цель на пути), а не в клик.
            TryCastEffect(actor, spell, plan); ResolveDeaths(actor);
            AddLog(spell.Power > 0 ? $"{actor.Name} применяет {spell.Name}{(applied.TotalDmg > 0 ? $" ({applied.TotalDmg})" : "")}" : $"{actor.Name} применяет {spell.Name}", "spell");
            SpendAp(actor, spell.Ap); spent = true;
        }
        catch (Exception e) { Console.Error.WriteLine($"DivOS Combat.CastSpell({spell?.Id}): {e}"); }
        finally { if (!spent) SpendAp(actor, spell.Ap); Busy = false; AfterAction(actor); }
    }

    void TryCastEffect(Actor actor, Spell spell, int tx, int ty, List<Cell> tiles) { try { Ui?.CastEffect(actor, spell, tx, ty, tiles); } catch (Exception e) { Console.Error.WriteLine($"DivOS Combat.CastEffect({spell?.Id}): {e}"); } }
    // PR10: визуал каста — по плану (точка удара/конец луча — геометрия Geo).
    void TryCastEffect(Actor actor, Spell spell, CastPlan plan) { try { Ui?.CastEffectPlan(actor, spell, plan); } catch (Exception e) { Console.Error.WriteLine($"DivOS Combat.CastEffect({spell?.Id}): {e}"); } }

    public CastResult DeliverSpell(Actor actor, Spell spell, List<Cell> tiles, string who, int tx = -1, int ty = -1, double fx = double.NaN, double fy = double.NaN)
    {
        if (spell.Delivery == "projectile") return DeliverProjectile(actor, spell, tiles, who, tx, ty, fx, fy);
        return ApplyShape(actor, spell, tiles, who);
    }

    public CastResult DeliverProjectile(Actor actor, Spell spell, List<Cell> tiles, string who, int tx = -1, int ty = -1, double fx = double.NaN, double fy = double.NaN)
    {
        var area = ResolveArea(actor, spell, tiles, tx, ty, fx, fy, out _, out _, out var geo, double.NaN);
        var hits = GeoHits(actor, geo);
        return area.Count > 0 || (hits?.Count ?? 0) > 0 ? ApplyShape(actor, spell, area, who, hits) : new CastResult { TotalDmg = 0 };
    }

    /// <summary>
    /// Клетки, которые реально получат эффект (PR3: общий расчёт каста и
    /// превью). Не снаряд — вся форма. Зонный снаряд (огненный шар) летит
    /// по прямой от точки кастующего к точке каста; препятствие/актёр/завеса
    /// на пути взрывают раньше — полная зона вокруг клетки удара, иначе зона
    /// от точки каста (как форма). Линейный снаряд (нож) — первая цель на
    /// тайлах формы. impactX/Y — клетка попадания (куда летит визуал).
    /// </summary>
    public List<Cell> ResolveArea(Actor actor, Spell spell, List<Cell> tiles, int tx, int ty, double fx, double fy, out int impactX, out int impactY)
        => ResolveArea(actor, spell, tiles, tx, ty, fx, fy, out impactX, out impactY, out _, double.NaN);

    /// <summary>
    /// PR9: то же + честная геометрия эффекта (geo): шар зоны — вокруг ТОЧКИ
    /// удара (клик или вход траектории в клетку-преграду), луч — полоса от
    /// кастера до конца (Length м в 3D или вход в завесу), снаряд-линия —
    /// траектория до входа в клетку попадания. Клетки (результат) — поля и
    /// предметы; кого задело — Combat.GeoHits по geo.
    /// </summary>
    public List<Cell> ResolveArea(Actor actor, Spell spell, List<Cell> tiles, int tx, int ty, double fx, double fy, out int impactX, out int impactY, out SpellGeo geo, double fz = double.NaN)
    {
        geo = null;
        if (tx < 0) { tx = actor.X; ty = actor.Y; }
        impactX = tx; impactY = ty;
        tiles = (tiles ?? new List<Cell>()).Where(t => t != null).ToList();
        bool frac = !double.IsNaN(fx) && !double.IsNaN(fy);
        var (ax, ay) = actor.StandingBoard();
        double feet = World.SpellZOf(actor);
        double az = feet + Scale.LaunchHeightM(actor);
        double px = frac ? ClampToCell(fx, tx) : tx, py = frac ? ClampToCell(fy, ty) : ty;
        double pz = AimZ(tx, ty, px, py, fz);
        double radius = spell.Radius != 0 ? spell.Radius : 1;
        double length = spell.Length != 0 ? spell.Length : 99;
        if (spell.Delivery != "projectile")
        {
            if (spell.Shape == "zone") geo = DiskGeo(px, py, radius, pz);
            if (spell.Shape != "line") return tiles;
            // Луч — 3D-отрезок от груди кастера до точки прицела; обрыв о
            // первое препятствие выше луча или завесу.
            var (ex, ey) = World.SpellRayEnd(ax, ay, feet, px, py, length);
            double ez = pz;
            double tb = BeamBreak(actor, spell, ax, ay, az, ex, ey, ez, out var beamWall);
            if (tb < 1.0) { ex = ax + (ex - ax) * tb; ey = ay + (ey - ay) * tb; ez = az + (ez - az) * tb; }
            var beam = new List<Cell>();
            foreach (var t in tiles)
            {
                if (t == null) continue;
                if (beamWall != null && t.X == beamWall.X && t.Y == beamWall.Y) { impactX = t.X; impactY = t.Y; break; }
                if (t.Obscured() && !spell.PierceObscure)
                {
                    impactX = t.X; impactY = t.Y;
                    geo = StripGeo(ax, ay, az, ex, ey, ez);
                    return beam;
                }
                beam.Add(t);
            }
            if (beam.Count > 0) { impactX = beam[beam.Count - 1].X; impactY = beam[beam.Count - 1].Y; }
            geo = StripGeo(ax, ay, az, ex, ey, ez);
            return beam;
        }
        if (spell.Shape == "zone")
        {
            if (World.Get(tx, ty) == null) return new List<Cell>();
            double te = ProjectileFlight(actor, spell, ax, ay, az, px, py, pz, out var body, out var wall);
            if (te < 1.0)
            {
                double ix = ax + (px - ax) * te, iy = ay + (py - ay) * te, iz = az + (pz - az) * te;
                impactX = body?.X ?? wall.X; impactY = body?.Y ?? wall.Y;
                geo = DiskGeo(ix, iy, radius, iz);
                return World.TilesInSpellRadius(ix, iy, radius);
            }
            geo = DiskGeo(px, py, radius, pz);
            return World.TilesInSpellRadius(px, py, radius);
        }
        var (lx, ly) = World.SpellRayEnd(ax, ay, feet, px, py, length);
        double lz = pz;
        double tk = ProjectileFlight(actor, spell, ax, ay, az, lx, ly, lz, out var struck, out var block);
        if (tk < 1.0)
        {
            double hx = ax + (lx - ax) * tk, hy = ay + (ly - ay) * tk, hz = az + (lz - az) * tk;
            geo = RayGeo(ax, ay, az, hx, hy, hz);
            geo.Struck = struck;
            var cell = struck != null ? World.Get(struck.X, struck.Y) : block;
            impactX = cell?.X ?? CellOfBoardInt(hx); impactY = cell?.Y ?? CellOfBoardInt(hy);
            return cell != null ? new List<Cell> { cell } : new List<Cell>();
        }
        impactX = CellOfBoardInt(lx); impactY = CellOfBoardInt(ly);
        geo = RayGeo(ax, ay, az, lx, ly, lz);
        return new List<Cell>();
    }

    static int CellOfBoardInt(double v) => (int)Math.Floor(v + 0.5);

    /// <summary>
    /// PR10: полёт снаряда по отрезку (ax, ay) → (ex, ey): параметр t ∈ [0, 1)
    /// первого препятствия или 1 — долетел. Препятствия: тело живого актёра
    /// (кроме кастера) — диск World.PointOccR вокруг точки стояния (тот же,
    /// что занятость в навигации); клетка-стена (solid, не разрушена) или
    /// завеса (без PierceObscure) — честный вход отрезка в её квадрат. Своя
    /// клетка кастера не преграда.
    /// </summary>
    public double ProjectileFlight(Actor actor, Spell spell, double ax, double ay, double ex, double ey, out Actor body, out Cell wall)
        => ProjectileFlight(actor, spell, ax, ay, World.SpellZOf(actor) + Scale.LaunchHeightM(actor), ex, ey, World.SpellZ(ex, ey), out body, out wall);

    /// <summary>PR C: полёт по 3D-отрезку. Тело — цилиндр; стена/ящик/завеса —
    /// вход в клетку, если высота луча ниже верха преграды.</summary>
    public double ProjectileFlight(Actor actor, Spell spell, double ax, double ay, double az, double ex, double ey, double ez, out Actor body, out Cell wall)
    {
        body = null; wall = null;
        double best = 1.0;
        double dx = ex - ax, dy = ey - ay, dz = ez - az;
        if (dx * dx + dy * dy < 1e-12) return best;
        double r = World.PointOccR;
        foreach (var a in World.AllActors())
        {
            if (a == actor || a.IsDead) continue;
            var (bx, by) = a.StandingBoard();
            double u = Visibility.CylinderEntry(ax, ay, az, dx, dy, dz, bx, by, r, a.Z, a.Z + Scale.ActorHeightM(a));
            if (double.IsPositiveInfinity(u) || u >= best) continue;
            best = u; body = a; wall = null;
        }
        int x0 = (int)Math.Floor(Math.Min(ax, ex)) - 1, x1 = (int)Math.Ceiling(Math.Max(ax, ex)) + 1;
        int y0 = (int)Math.Floor(Math.Min(ay, ey)) - 1, y1 = (int)Math.Ceiling(Math.Max(ay, ey)) + 1;
        for (int y = y0; y <= y1; y++)
            for (int x = x0; x <= x1; x++)
            {
                if (x == actor.X && y == actor.Y) continue;
                var c = World.Get(x, y); if (c == null) continue;
                bool obscured = c.Obscured() && !spell.PierceObscure;
                bool solid = !c.Destroyed && c.Tile?.Solid == true;
                if (!obscured && !solid) continue;
                var te = World.SegmentCellEntry(ax, ay, ex, ey, x, y, 1e-9);
                if (te == null || te.Value >= best) continue;
                double hitT = FirstBlockInCell(ax, ay, az, dx, dy, dz, c, te.Value, obscured && !solid);
                if (double.IsNaN(hitT) || hitT >= best) continue;
                best = hitT; wall = c; body = null;
            }
        return best;
    }

    /// <summary>Первый параметр t ≥ входа в клетку, где луч ниже верха преграды.</summary>
    double FirstBlockInCell(double ax, double ay, double az, double dx, double dy, double dz, Cell c, double tEnter, bool smokeOnly)
    {
        double top = smokeOnly ? c.ElevM + Visibility.SmokeTopM : World.FootLift(c);
        for (int i = 0; i <= 8; i++)
        {
            double t = Math.Min(1.0, tEnter + i * 0.04);
            double px = ax + dx * t, py = ay + dy * t, pz = az + dz * t;
            if (World.CellOfBoard(px) != c.X || World.CellOfBoard(py) != c.Y) { if (i > 0) break; continue; }
            if (pz < top - 1e-9) return t;
        }
        return double.NaN;
    }

    /// <summary>Обрыв луча-полосы: первое препятствие выше 3D-отрезка.</summary>
    double BeamBreak(Actor actor, Spell spell, double ax, double ay, double az, double ex, double ey, double ez, out Cell wall)
    {
        wall = null;
        double best = 1.0;
        double dx = ex - ax, dy = ey - ay, dz = ez - az;
        int x0 = (int)Math.Floor(Math.Min(ax, ex)) - 1, x1 = (int)Math.Ceiling(Math.Max(ax, ex)) + 1;
        int y0 = (int)Math.Floor(Math.Min(ay, ey)) - 1, y1 = (int)Math.Ceiling(Math.Max(ay, ey)) + 1;
        for (int y = y0; y <= y1; y++)
            for (int x = x0; x <= x1; x++)
            {
                if (x == actor.X && y == actor.Y) continue;
                var c = World.Get(x, y); if (c == null) continue;
                bool obscured = c.Obscured() && !spell.PierceObscure;
                bool solid = !c.Destroyed && c.Tile?.Solid == true;
                if (!obscured && !solid) continue;
                var te = World.SegmentCellEntry(ax, ay, ex, ey, x, y, 1e-9);
                if (te == null || te.Value >= best) continue;
                double hitT = FirstBlockInCell(ax, ay, az, dx, dy, dz, c, te.Value, obscured && !solid);
                if (double.IsNaN(hitT) || hitT >= best) continue;
                best = hitT; wall = c;
            }
        return best;
    }

    /// <summary>Hover: шанс %, причина, затенение невидимых клеток зоны.</summary>
    public void FillAimPreview(Actor actor, Spell spell, CastPlan plan, int tx, int ty)
    {
        if (plan == null || actor == null || World == null) return;
        var foe = World.ActorAt(tx, ty);
        if (foe != null && foe != actor && !foe.IsDead)
        {
            var vis = Visibility.Body(World, actor, foe);
            plan.HitChance = vis.V;
            plan.AimHint = !vis.Any ? "нет линии видимости" : (vis.V < 0.999 ? "частично закрыт" : null);
        }
        else
        {
            var ray = Visibility.Point(World, actor, tx, ty, plan.AimZ > 0 ? plan.AimZ : World.SpellZ(tx, ty) + 0.05);
            plan.HitChance = ray.Block == RayBlock.None ? ray.Transmit : 0;
            plan.AimHint = ray.Block == RayBlock.Terrain ? "нет линии видимости" : (ray.Transmit < 0.999 ? "дым" : null);
        }
        foreach (var t in plan.Area)
        {
            if (t == null) continue;
            var ray = Visibility.Point(World, actor, t.X, t.Y, World.SpellZ(t.X, t.Y) + 0.05);
            if (ray.Block == RayBlock.Terrain) plan.Shade.Add(t);
        }
    }

    /// <summary>PR9: полуширина луча-полосы, м (ширина 1 м = клетка).</summary>
    public const double LineHalfWidthM = 0.5;

    SpellGeo DiskGeo(double x, double y, double r, double z = double.NaN) => new SpellGeo { Kind = "disk", X0 = x, Y0 = y, Z0 = double.IsNaN(z) ? World.SpellZ(x, y) : z, R = r };
    SpellGeo StripGeo(double ax, double ay, double az, double ex, double ey, double ez = double.NaN) => new SpellGeo { Kind = "strip", X0 = ax, Y0 = ay, Z0 = az, X1 = ex, Y1 = ey, Z1 = double.IsNaN(ez) ? World.SpellZ(ex, ey) : ez, R = LineHalfWidthM };
    SpellGeo RayGeo(double ax, double ay, double az, double ex, double ey, double ez = double.NaN) => new SpellGeo { Kind = "ray", X0 = ax, Y0 = ay, Z0 = az, X1 = ex, Y1 = ey, Z1 = double.IsNaN(ez) ? World.SpellZ(ex, ey) : ez };

    /// <summary>
    /// PR9: кого задевает геометрия (по точке стояния актёра, не по клетке):
    /// disk — дистанция 3D от точки удара до актёра (высота — World.SpellZOf)
    /// ≤ R; strip — проекция на луч в (0, длина], поперёк ≤ R (м). null —
    /// геометрия не решает (ray и клеточные формы: цели — по клеткам).
    /// </summary>
    public List<Actor> GeoHits(Actor caster, SpellGeo geo)
    {
        // PR10: снаряд-линия бьёт ровно то тело, которое остановило полёт.
        if (geo?.Kind == "ray") return geo.Struck != null ? new List<Actor> { geo.Struck } : new List<Actor>();
        if (geo == null || (geo.Kind != "disk" && geo.Kind != "strip")) return null;
        var res = new List<Actor>();
        foreach (var a in World.AllActors())
        {
            if (a == caster || a.IsDead) continue;
            if (!GeoContains(geo, a)) continue;
            // Взрыв/зона: урон только тому, кого видно из центра (без броска).
            if (geo.Kind == "disk")
            {
                var vis = Visibility.BodyFrom(World, geo.X0, geo.Y0, geo.Z0 + 0.4, a, caster);
                if (!vis.Any) continue;
            }
            res.Add(a);
        }
        return res;
    }

    public bool GeoContains(SpellGeo geo, Actor a)
    {
        var (x, y) = a.StandingBoard();
        if (geo.Kind == "disk")
        {
            double dz = World.SpellZOf(a) - geo.Z0;
            return Math.Sqrt((x - geo.X0) * (x - geo.X0) + (y - geo.Y0) * (y - geo.Y0) + dz * dz) * Scale.CELL_M <= geo.R + 1e-9;
        }
        if (geo.Kind == "strip")
        {
            double vx = geo.X1 - geo.X0, vy = geo.Y1 - geo.Y0, len = Math.Sqrt(vx * vx + vy * vy);
            if (len < 1e-9) return false;
            double ux = vx / len, uy = vy / len, rx = x - geo.X0, ry = y - geo.Y0;
            double along = rx * ux + ry * uy, across = Math.Abs(rx * uy - ry * ux);
            return along > 1e-9 && along <= len + 1e-9 && across <= geo.R + 1e-9;
        }
        return false;
    }

    // Дробная точка клика всегда внутри кликнутой клетки (клетка — главная:
    // она прошла проверку дальности); промах точки hover-а за край клампится.
    static double ClampToCell(double f, int c) { return Math.Max(c - 0.5, Math.Min(c + 0.5 - 1e-9, f)); }

    // fx, fy — дробная точка клика (уровень 2): форма строится от точки
    // внутри клетки, а не от центра. PR3: line и cone — от точки стояния
    // кастующего к точке клика (World.LineTilesFromBoard/ConeTilesFromBoard);
    // point — кликнутая клетка; zone — радиус от точки. Без точки (NaN) —
    // от центра клетки. Длина линии и радиус зоны — метры в 3D по рельефу.
    public List<Cell> ShapeTiles(Actor actor, Spell spell, int tx, int ty, double fx = double.NaN, double fy = double.NaN)
    {
        bool frac = !double.IsNaN(fx) && !double.IsNaN(fy);
        double pfx = frac ? ClampToCell(fx, tx) : tx;
        double pfy = frac ? ClampToCell(fy, ty) : ty;
        var (ax, ay) = actor.StandingBoard();
        switch (spell.Shape)
        {
            case "self": return new List<Cell> { World.Get(actor.X, actor.Y) };
            case "point": return new List<Cell> { World.Get(tx, ty) };
            // Радиус — метры (3D по рельефу): центр клетки ≤ Radius м от точки удара.
            case "zone": return World.TilesInSpellRadius(pfx, pfy, spell.Radius != 0 ? spell.Radius : 1);
            case "line":
            {
                // Длина — метры (3D): клетки по порядку, пока центр ≤ Length м от кастера.
                var line = frac ? World.LineTilesFromBoard(ax, ay, pfx, pfy) : World.LineTiles(actor.X, actor.Y, tx, ty);
                double len = spell.Length != 0 ? spell.Length : 99, az = World.SpellZOf(actor);
                return line.TakeWhile(c => c == null || World.SpellDist(ax, ay, az, c.X, c.Y) <= len + 1e-9).ToList();
            }
            case "cone":
            {
                int ang = spell.Angle != 0 ? spell.Angle : 90, rng = spell.Range != 0 ? spell.Range : 4;
                return frac ? World.ConeTilesFromBoard(ax, ay, pfx, pfy, ang, rng, actor.FacingTo(tx, ty), World.SpellZOf(actor))
                            : World.ConeTiles(actor.X, actor.Y, actor.FacingTo(tx, ty), ang, rng);
            }
            default: return new List<Cell> { World.Get(tx, ty) };
        }
    }

    public void SpendAp(Actor actor, int amount)
    {
        if (ExplorePeaceful && actor.IsPlayer) { actor.LastAction = "action"; return; }
        if (actor == PlayerActorOverride) { actor.LastAction = "action"; return; } // под управлением игрока действия бесплатны (god-инструмент)
        actor.Ap = Math.Max(0, actor.Ap - amount); actor.LastAction = "action";
    }
    public void AfterAction(Actor actor)
    {
        if (SuppressTurnEnd) return;
        if (Busy) return;
        if (ExplorePeaceful && actor.IsPlayer) { Ui?.Refresh(); return; }
        if (actor == PlayerActorOverride) { Ui?.Refresh(); return; } // управляемый не завершает ход — только «Завершить ход» в админке
        if (actor.Ap <= 0 || actor.SkipTurn) { actor.SkipTurn = false; Ui?.EndPlayerTurn(); return; }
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
                    if (xp > 0) { bool leveled = xpHolder.GainXp(xp); if (leveled) Audio?.Sfx("levelup"); AddLog($"{xpHolder.Name} получает {xp} опыта за {a.Name}", "xp"); }
                }
                Audio?.Sfx("death"); OnEnemyDeath(a); Ui?.OnActorDeath(a);
            }
            World.RemoveActor(a);
        }
        _SyncOutcome(enemyDied);
    }

    private void _SyncOutcome(bool enemyDied)
    {
        if (Over || World == null) return;
        var player = World.Actors.Find(a => a.IsPlayer && !a.IsDead);
        if (player == null) { Over = true; Outcome = "defeat"; }
        else if (enemyDied && !World.Actors.Any(a => a.Team == "enemy" && !a.IsDead)) { Over = true; Outcome = "victory"; }
        if (Over) OnOutcome?.Invoke(Outcome);
    }

    public void OnEnemyDeath(Actor a)
    {
        if (a.TemplateData?.OnDeath?.Field != null)
        {
            string field = a.TemplateData.OnDeath.Field;
            int radius = a.TemplateData.OnDeath.Radius != 0 ? a.TemplateData.OnDeath.Radius : 1;
            foreach (var t in World.TilesInRadius(a.X, a.Y, radius)) if (!World.IsSolid(t.X, t.Y)) World.SetField(t, Physics.MakeField(field, 3, 1));
            AddLog($"{a.Name} {(a.IsSummon ? "рассыпается и оставляет стихию" : "разрывается, оставляя стихию")}", "effect");
        }
    }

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

    /// <param name="hits">PR9: кого задело по геометрии (Combat.GeoHits).
    /// null — прежнее правило: все на клетках эффекта. Иначе урон/статусы/
    /// толчок получают только они: на своей клетке эффекта — вместе с ней,
    /// вне клеток эффекта — отдельно (без поля и комбинаций).</param>
    public CastResult ApplyShape(Actor actor, Spell spell, List<Cell> tiles, string who = "player", List<Actor> hits = null)
    {
        int totalDmg = 0; Combo combo = null; bool comboUsed = false; bool slammed = false;
        tiles = (tiles ?? new List<Cell>()).ToList();
        Dictionary<Cell, List<Actor>> byTile = null; var loose = new List<Actor>();
        if (hits != null)
        {
            byTile = new Dictionary<Cell, List<Actor>>();
            var set = new HashSet<Cell>(tiles.Where(t => t != null));
            foreach (var a in hits)
            {
                var c = World.Get(a.X, a.Y);
                if (c != null && set.Contains(c)) { if (!byTile.TryGetValue(c, out var l)) byTile[c] = l = new List<Actor>(); l.Add(a); }
                else loose.Add(a);
            }
        }
        var ctx = new SpellCtx { World = World, Combat = this, Origin = new Point(actor.X, actor.Y), OriginFacing = actor.Facing };
        void Collect(SpellApplyResult res)
        {
            totalDmg += res.Damage.Sum(h => h.Dmg);
            foreach (var hit in res.Damage) Ui?.FloatDamage(hit.Actor, hit.Dmg, hit.El);
            foreach (var s in res.Statuses) Ui?.FlashStatus(s.actor, s.status);
            if (res.Slammed) slammed = true;
        }
        foreach (var t in tiles)
        {
            if (t == null) continue;
            if (spell.Shape == "line" && t.Obscured() && !spell.PierceObscure) break;
            List<Actor> only = byTile == null ? null : (byTile.TryGetValue(t, out var l) ? l : new List<Actor>());
            var res = Physics.ApplySpellToTile(ctx, spell, t, t.Field, spell.Power, new SpellApplyOpts { AllowCombo = !comboUsed, Actors = only });
            if (res.Combo != null && !comboUsed) { comboUsed = true; combo = res.Combo; AddLog(who == "enemy" ? $"{actor.Name} вызывает комбинацию: {res.Combo.Name}" : $"Комбинация: {res.Combo.Name}", "combo"); Ui?.FlashCombo(t.X, t.Y, res.Combo.Color); Audio?.Sfx(res.Combo.Explode ? "explosion" : "combo"); Audio?.Voice(res.Combo.Explode ? "explosion" : "combo"); }
            Collect(res);
            t.Flash = 1;
        }
        // Задетые геометрией, но стоящие вне клеток эффекта: только урон/статусы/толчок.
        foreach (var a in loose)
        {
            if (a.IsDead) continue;
            var c = World.Get(a.X, a.Y); if (c == null) continue;
            Collect(Physics.ApplySpellToTile(ctx, spell, c, c.Field, spell.Power, new SpellApplyOpts { AllowCombo = false, Actors = new List<Actor> { a }, ActorsOnly = true }));
        }
        return new CastResult { TotalDmg = totalDmg, Combo = combo, Slammed = slammed };
    }

    // Подсветка дальности = клетки, куда каст ДОПУСТИМ (PlanCast, PR3):
    // ровно то, что примет CastSpell. Линия длиннее Length не запрещена —
    // каст режет её по Length (превью показывает обрезанную линию).
    public List<Cell> SpellRangeTiles(Actor actor, Spell spell)
    {
        var result = new List<Cell>();
        if (actor == null || spell == null || World == null) return result;
        for (int y = 0; y < World.H; y++) for (int x = 0; x < World.W; x++)
        {
            var t = World.Get(x, y); if (t == null) continue;
            if (PlanCast(actor, spell, x, y, withShape: false).Ok) result.Add(t);
        }
        return result;
    }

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

    public virtual Task Wait(int ms) { return Task.Delay(ms); }
}

public class LogEntry { public string Text; public string Kind; public int Turn; }
}
