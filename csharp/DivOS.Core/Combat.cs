// ============================================================
// DivOS — боевая система: очки действий, очередь, цель, ИИ
// Прямой перенос js/combat.js без рефакторинга.
// Разрезан на partial-файлы: Combat.cs (ядро), Combat.Cast.cs, Combat.Ai.cs.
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
        var zone = World.MoveZoneMicro(sbx, sby, actor.MoveBudgetM, actor);
        // Причина отказа — из того же правила (LandingRules): клик в тело врага
        // в соседней клетке — «занято», а не «далеко»; другой уровень — подсказка.
        if (LandingRules.TryLandToast(World, actor, pfx, pfy, zone, Ui)) DoMove(actor, x, y, fx, fy);
    }

    /// <summary>Мирный полигон: любая достижимая клетка (без лимита АП и зоны).</summary>
    void ClickMoveExplore(Actor actor, int x, int y, double fx, double fy)
    {
        if (World.HasTerrain) { ApplyTerrainPlan(actor, x, y, fx, fy, 99); return; }
        var path = World.FindPath(actor.X, actor.Y, x, y, actor);
        if (path == null) { Ui?.Toast("Сюда не добраться"); return; }
        DoMove(actor, x, y, fx, fy);
    }

    /// <summary>Клик на карте с рельефом: PlatformZone решает действие —
    /// walk (шаг по холму/ям, ≤0.55 м перепада) / climb (уступ ≤1.85 м,
    /// с перчатками ≤2.85) / jump (дальше или через разрыв — нужен режим J).</summary>
    void ClickMoveTerrain(Actor actor, int x, int y, double fx, double fy)
    {
        if (x == actor.X && y == actor.Y) { DoMove(actor, x, y, fx, fy); return; } // микро-сдвиг
        // Бюджет = одно действие (паритет визуалу UiInterop: Costs(maxAp 1)).
        ApplyTerrainPlan(actor, x, y, fx, fy, 1);
    }

    /// <summary>Исполняет план PlatformZone для клетки клика (walk/climb/jump).</summary>
    void ApplyTerrainPlan(Actor actor, int x, int y, double fx, double fy, int maxAp)
    {
        var cell = PlatformZone.Costs(World, actor, maxAp).Find(c => c.X == x && c.Y == y);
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
            var (moved, hits, slammed) = Physics.ApplyKnockback(World, this, victim, dx, dy, 1);
            // ApplyKnockback уже применил урон/стан через ResolveSlam.
            // Здесь только фиксируем урон в лог/float для отображения.
            if (moved || hits.Count > 0)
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

    public virtual Task Wait(int ms) { return Task.Delay(ms); }
}


public class LogEntry { public string Text; public string Kind; public int Turn; }
}
