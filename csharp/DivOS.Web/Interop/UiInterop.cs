// =============================================================
// DivOS.Web — мост IUi → JS. Игровое состояние пушится в bridge.js,
// который рисует через существующие js/ui.js + js/view3d.js.
// Логика рендера на C# не переписывается: C# только передаёт данные.
// =============================================================
using System.Collections.Generic;
using DivOS.Core;
using Microsoft.JSInterop;
using static DivOS.Core.Config;

namespace DivOS.Web
{

public sealed class UiInterop : IUi
{
    readonly IJSObjectReference _bridge;
    readonly Func<GameLoop> _game;
    public List<object> Effects { get; } = new();

    public UiInterop(IJSObjectReference bridge, Func<GameLoop> game) { _bridge = bridge; _game = game; }

    // ---- Одноразовые события: мгновенный пуш ----
    public void Toast(string msg) => Fire("toast", msg);
    public void AddDMMessage(string text, string source) => Fire("dmMessage", text, source);
    public void SetDMStatus(string status) => Fire("dmStatus", status);

    public void FlashActor(Actor actor, string el) { if (actor == null) return; Fire("fx", new FxDto { Kind = "flash", ActorId = actor.Id, El = el ?? "physical", X = actor.X, Y = actor.Y }); }
    public void FlashStatus(Actor actor, string status) { if (actor == null) return; Fire("fx", new FxDto { Kind = "status", ActorId = actor.Id, El = status, X = actor.X, Y = actor.Y }); }
    public void FloatDamage(Actor actor, int dmg, string el) { if (actor == null) return; Fire("float", new FloatDto { X = actor.X, Y = actor.Y, Text = dmg.ToString(), El = el ?? "physical" }); }
    public void FloatDamageAt(int x, int y, int dmg, string el) { Fire("float", new FloatDto { X = x, Y = y, Text = dmg.ToString(), El = el ?? "physical" }); }
    public void FlashCombo(int x, int y, string color) => Fire("combo", x, y, color ?? "#fff");

    public void CastEffect(Actor actor, Spell spell, int tx, int ty, List<Cell> tiles)
    {
        if (actor == null || spell == null) return;
        string color = ElementColor(spell.Element);
        if (spell.Delivery == "projectile") { Fire("shot", new ShotDto { FromX = actor.X, FromY = actor.Y, ToX = tx, ToY = ty, Color = color, El = spell.Element, Radius = spell.Shape == "zone" ? Math.Max(1, spell.Radius) : 0 }); return; }
        var fx = new FxDto { Kind = spell.Shape == "line" ? "beam" : "burst", X = actor.X, Y = actor.Y, Tx = tx, Ty = ty, Color = color, Radius = spell.Shape == "zone" ? Math.Max(1, spell.Radius) : 1, El = spell.Element };
        Fire("fx", fx);
    }

    /// <summary>PR10: снаряд летит от точки стояния кастера (на его высоте) в
    /// точку удара Geo; взрыв/луч — там же, на рельефе (а не в центрах клеток).</summary>
    public void CastEffectPlan(Actor actor, Spell spell, CastPlan plan)
    {
        var g = plan?.Geo;
        if (actor == null || spell == null || g == null) { if (plan != null) CastEffect(actor, spell, plan.ImpactX, plan.ImpactY, plan.Shape); return; }
        string color = ElementColor(spell.Element);
        const double ChestM = 1.1, BurstM = 0.4, BeamM = 0.9;
        double tx = g.Kind == "disk" ? g.X0 : g.X1, ty = g.Kind == "disk" ? g.Y0 : g.Y1, tz = g.Kind == "disk" ? g.Z0 : g.Z1;
        var (sx, sy) = actor.StandingBoard();
        double sz = actor.World?.SpellZOf(actor) ?? 0;
        if (spell.Delivery == "projectile")
        {
            Fire("shot", new ShotDto { FromX = sx, FromY = sy, FromZ = sz + ChestM, ToX = tx, ToY = ty, ToZ = tz + (g.Kind == "disk" ? BurstM : ChestM), Color = color, El = spell.Element, Radius = g.Kind == "disk" ? g.R : 0 });
            return;
        }
        if (g.Kind == "strip")
        { Fire("fx", new FxDto { Kind = "beam", X = sx, Y = sy, Z = sz + BeamM, Tx = tx, Ty = ty, Tz = tz + BeamM, Color = color, Radius = 1, El = spell.Element }); return; }
        Fire("fx", new FxDto { Kind = "burst", X = tx, Y = ty, Z = tz + BurstM, Tx = tx, Ty = ty, Color = color, Radius = g.R, El = spell.Element });
    }

    public void OnActorDeath(Actor actor) { if (actor == null) return; Fire("fx", new FxDto { Kind = "death", X = actor.X, Y = actor.Y, Color = actor.Color ?? "#fff" }); }

    // Сетка высот: последняя сигнатура/версия (грид едет только при смене рельефа).
    private string _terrainSig;
    private int _terrainVer;
    private List<double> _terrainGrid;

    public void SetTargeting(Spell spell) { }
    public void EndPlayerTurn() => Fire("endPlayerTurn");
    public object View => null;

    // ---- Пакетная синхронизация: всё состояние игры ----
    public void RenderHero() { }
    public void RenderSpells() { }
    public void RenderLog() { }
    public void HighlightMove() { }

    public void Refresh()
    {
        var game = _game();
        if (game?.World == null) return;
        Fire("state", BuildState(game));
        ClearAnimImpulses(game);
    }

    /// <summary>Прыжковые цели (ходьба/бой, в т.ч. мирная карта): клетки + площадки
    /// крыш, чтобы клиент не сканировал тень мира для силуэтов (SSOT — ядро).</summary>
    static void AddJumpTargets(World world, Actor pactor, GameStateDto state, HashSet<Point> seen)
    {
        foreach (var j in world.JumpTargets(pactor))
        {
            state.MoveJumpCells.Add(new TileRefDto { X = j.X, Y = j.Y });
            if (seen.Add(new Point(j.X, j.Y))) state.MoveTiles.Add(new TileRefDto { X = j.X, Y = j.Y });
            var jt = world.Get(j.X, j.Y);
            if (jt?.Tile != null && jt.Tile.Jumpable)
            {
                var pad = ZoneHole.ForPlatform(jt.Tile, j.X, j.Y);
                state.MoveZoneLandingPads.Add(new ZoneHoleDto
                {
                    X = pad.X, Y = pad.Y, Kind = pad.Kind, R = pad.R,
                    HalfW = pad.HalfW, HalfH = pad.HalfH, CornerR = pad.CornerR,
                });
            }
        }
    }

    // ---- Сборка снимка состояния ----
    internal GameStateDto BuildState(GameLoop game)
    {
        var world = game.World;
        var state = new GameStateDto
        {
            W = world.W, H = world.H, Turn = game.Combat.Turn, CanMove = game.CanPlayerAct,
            Peaceful = game.Peaceful,
            Over = game.Combat.Over, Outcome = game.Finished ? game.Outcome : null,
            Weather = world.Weather, NextWeather = world.NextWeather,
            Wind = world.Wind != null ? new[] { world.Wind.Dx, world.Wind.Dy } : new[] { 1, 0 },
            HeroClass = game.HeroClass, HeroId = game.Hero?.Id ?? 0,
            ControlledId = game.ControlledActor?.Id ?? 0,
            SelectedSpell = game.Combat.SelectedSpell, JumpMode = game.Combat.JumpMode, PushMode = game.Combat.PushMode, DmStatus = game.Dm?.Status ?? "scripted",
            CoreBuild = WebBuild.Label,
        };

        // Delta cells (план «большие карты»): полный массив — первый пуш, новый
        // мир/размер, запрос клиента; иначе только клетки, отличные от последнего
        // ОТПРАВЛЕННОГО значения (сравнение здесь, а не грязные флаги в ядре —
        // ни одна точка мутации, включая откат, не может быть пропущена).
        int cellCount = world.W * world.H;
        bool fullCells = _forceFullCells || !ReferenceEquals(_cellsWorld, world) || _sentCells == null || _sentCells.Length != cellCount;
        if (fullCells) { _sentCells = new CellDto[cellCount]; _cellsWorld = world; _forceFullCells = false; }
        state.CellsFull = fullCells;
        double elevSum = 0, elevAbs = 0;
        for (int y = 0; y < world.H; y++) for (int x = 0; x < world.W; x++)
        {
            var cell = world.Get(x, y); if (cell == null) continue;
            var e = cell.ElevM;
            elevSum += e; elevAbs += Math.Abs(e);
            int ci = y * world.W + x;
            if (!fullCells && SameCell(_sentCells[ci], cell)) continue;
            var dto = ToCellDto(cell);
            _sentCells[ci] = dto;
            state.Cells.Add(dto);
        }

        foreach (var ex in world.DrainExplosions()) state.Explosions.Add(new ExplosionDto { X = ex.X, Y = ex.Y, Seq = ex.Seq });
        foreach (var c in world.DrainCuts()) state.Cuts.Add(new CutDto { X = c.X, Y = c.Y, Seq = c.Seq, TopM = c.TopM });
        foreach (var cf in world.DrainCollisions()) state.Collisions.Add(new CollisionDto { Seq = cf.Seq, BodyId = cf.BodyId, BodyKind = cf.BodyKind, TargetKind = cf.TargetKind, TargetActorId = cf.TargetActorId, Px = cf.Px, Py = cf.Py, Speed = cf.Speed, Mass = cf.Mass, DamageEstimate = cf.DamageEstimate, AppliedDamage = cf.AppliedDamage });
        foreach (var pc in world.DrainPropCommands()) state.PropCmds.Add(new PropCmdDto { Kind = pc.Kind, Oid = pc.Oid, Fx = pc.Fx, Fy = pc.Fy, Impulse = pc.Impulse });

        // Сетка высот (инфраструктура саги): едет ТОЛЬКО при смене рельефа —
        // сигнатура elevM по уже пройденным клеткам (самолечится: rewind/
        // редактор/любая правка ElevM меняет сумму). Углы = Surface.CornerHeight
        // (golden-контракт с js/terrainSmooth): JS строит heightfield физики
        // из данных ядра — двойное зеркало алгоритма исчезает.
        var terrainSig = $"{elevSum:R}|{elevAbs:R}|{world.W}|{world.H}";
        // Версия едет В КАЖДОМ пушe (клиент держит кэш по ней); сам грид —
        // только при смене рельефа (null = без изменений).
        state.TerrainVer = _terrainVer;
        if (terrainSig != _terrainSig || _terrainGrid == null)
        {
            _terrainSig = terrainSig;
            state.TerrainVer = ++_terrainVer;
            int gw = world.W + 1;
            int gh = world.H + 1;
            var grid = new List<double>(gw * gh);
            for (int cy = 0; cy < gh; cy++) for (int cx = 0; cx < gw; cx++) grid.Add(Surface.CornerHeight(world, cx, cy));
            _terrainGrid = grid;
            state.HeightGrid = grid;
            state.HeightGridW = gw;
            state.HeightGridH = gh;
        }
        foreach (var a in world.AllActors()) state.Actors.Add(BuildActor(a));
        foreach (var l in game.Combat.Log.TakeLast(40)) state.Log.Add(new LogDto { Text = l.Text, Kind = l.Kind ?? "" });

        // Подсветка хода (3.0): зона из Core (микро-граф, метры пути,
        // контур-полигон) — рендер только рисует её. MoveTiles = якорные
        // клетки узлов зоны (совместимость) + прыжковые клетки.
        if (game.CanPlayerAct && game.Hero != null && game.Peaceful && game.Combat.JumpMode)
        {
            // Мирная карта: зона ходьбы скрыта, площадки прыжка остаются.
            var pactor = game.ControlledActor ?? game.Hero;
            pactor.EnsureMicroAnchor();
            state.Terrain = world.HasTerrain;
            foreach (var pc in PlatformZone.Costs(world, pactor, 1))
                state.PlatformCells.Add(new PlatformCellDto { X = pc.X, Y = pc.Y, Ap = pc.Ap, Mode = pc.Mode });
            var seenJump = new HashSet<Point>();
            AddJumpTargets(world, pactor, state, seenJump);
        }
        else if (game.CanPlayerAct && game.Hero != null && !game.Peaceful)
        {
            // Под управлением врага (GodControlEnemy) зона хода строится для
            // него — весь UI (зона, панель, заклинания) следует override'у.
            var pactor = game.ControlledActor ?? game.Hero;
            pactor.EnsureMicroAnchor();
            // Origin зоны: актёр на объекте (Z над полом) → зона от ПОВЕРХНОСТИ:
            // земляные диски подавлены, ходьба по верхам + спрыгивание/лазание
            // считаются от его Z (PlatformZone). На полу — как раньше.
            var originCell = world.Get(pactor.X, pactor.Y);
            // Рельефная карта: всегда платформенная зона (микро-граф плоский, врёт бы).
            bool onObject = pactor.Z > World.FootLift(originCell) + 0.05 || world.HasTerrain;
            state.ZoneOnObject = onObject;
            state.Terrain = world.HasTerrain;
            // Зона = ОДНО действие (паритет классики: MoveZoneMicro(budget =
            // MovePerAp) — кольцо одного АП). Бюджет в 3+ АП рисовал клетки,
            // куда клик не пускает (валидация клика — то же одно действие).
            foreach (var pc in PlatformZone.Costs(world, pactor, 1))
                state.PlatformCells.Add(new PlatformCellDto { X = pc.X, Y = pc.Y, Ap = pc.Ap, Mode = pc.Mode });
            // withLoops: false — растр контура в Core больше не считается:
            // клиент строит контур из тех же дисков+дырок (js/zoneOutline.js).
            var (hbx, hby) = pactor.StandingBoard();
            var zone = world.MoveZoneMicro(hbx, hby, pactor.MoveBudgetM, pactor, withLoops: false);
            state.MoveZoneVersion = world.NavVersion;
            state.MoveZoneHoleR = Navigation.HoleR;
            var seen = new HashSet<Point>();
            if (game.Combat.JumpMode)
                AddJumpTargets(world, pactor, state, seen); // высотозависимы (спрыгивание с верхов включено)
            if (onObject)
            {
                // Актёр стоит НА объекте: origin — поверхность под ногами.
                // Земляная зона (диски по полу) подавлена — она бы врала, будто
                // можно шагнуть на пол. Остаются: ходьба по верхам того же
                // уровня, лазание вверх и прыжки (в т.ч. спрыгивание) — всё
                // с ценами PlatformCells (вариант A).
                state.MoveZoneDebug.Add($"origin=object top z={pactor.Z:F2} (floor zone suppressed)");
                foreach (var pc in state.PlatformCells.Where(p => (p.Mode == "walk" && world.HasTerrain) || p.Mode == "climb"))
                {
                    if (pc.Mode == "climb") state.MoveClimbCells.Add(new TileRefDto { X = pc.X, Y = pc.Y });
                    if (seen.Add(new Point(pc.X, pc.Y))) state.MoveTiles.Add(new TileRefDto { X = pc.X, Y = pc.Y });
                }
            }
            else
            {
                state.MoveZoneType = zone.Type;
                state.MoveZoneCx = zone.Cx;
                state.MoveZoneCy = zone.Cy;
                state.MoveZoneR = zone.R;
                state.MoveZoneBudget = zone.Budget;
                foreach (var d in zone.PrunedDisks()) state.MoveZoneDisks.Add(new ZoneDiskDto { X = d.X, Y = d.Y, R = d.R });
                foreach (var h in zone.Holes)
                {
                    state.MoveZoneHoles.Add(new ZoneHoleDto
                    {
                        X = h.X, Y = h.Y, Kind = h.Kind, R = h.R,
                        HalfW = h.HalfW, HalfH = h.HalfH, CornerR = h.CornerR,
                    });
                }
                // В режиме прыжка клиент рисует только прыжковые площадки
                // (AddJumpTargets): площадки лазания/ходьбы сюда не мешаем.
                if (!game.Combat.JumpMode)
                {
                    foreach (var pad in zone.LandingPads)
                    {
                        state.MoveZoneLandingPads.Add(new ZoneHoleDto
                        {
                            X = pad.X, Y = pad.Y, Kind = pad.Kind, R = pad.R,
                            HalfW = pad.HalfW, HalfH = pad.HalfH, CornerR = pad.CornerR,
                        });
                    }
                }
                foreach (var kv in zone.Cost)
                {
                    int cx = zone.Disc.CellOf(kv.Key.Kx), cy = zone.Disc.CellOf(kv.Key.Ky);
                    if (seen.Add(new Point(cx, cy))) state.MoveTiles.Add(new TileRefDto { X = cx, Y = cy });
                }
                foreach (var c in zone.ClimbCells)
                {
                    state.MoveClimbCells.Add(new TileRefDto { X = c.X, Y = c.Y });
                    if (seen.Add(new Point(c.X, c.Y))) state.MoveTiles.Add(new TileRefDto { X = c.X, Y = c.Y });
                }

                var pactorCell = world.Get(pactor.X, pactor.Y);
                state.MoveZoneDebug.Add($"type={zone.Type} cx={zone.Cx:F2} cy={zone.Cy:F2} r={zone.R:F2} budget={zone.Budget:F2}");
                state.MoveZoneDebug.Add($"hero cell=({pactor.X},{pactor.Y}) board=({hbx:F2},{hby:F2}) z={pactor.Z:F3}");
                state.MoveZoneDebug.Add($"canWalk={world.CanWalk(pactor.X, pactor.Y)} canStand={world.CanStand(pactor.X, pactor.Y, pactor)} solid={pactorCell?.Tile?.Solid}");
                state.MoveZoneDebug.Add($"disks={state.MoveZoneDisks.Count} holes={state.MoveZoneHoles.Count} climb={state.MoveClimbCells.Count} navV={world.NavVersion}");
                // Масштаб (PR-Measure): клеток в снимке (растёт как W×H), узлов Дейкстры зоны, актёров.
                state.MoveZoneDebug.Add($"scale map={world.W}x{world.H} cells={state.Cells.Count} nodes={zone.Cost.Count} actors={world.Actors.Count}");
                if (state.MoveZoneHoles.Count > 0)
                {
                    var h0 = state.MoveZoneHoles[0];
                    state.MoveZoneDebug.Add($"hole[0]=({h0.X:F2},{h0.Y:F2}) kind={h0.Kind}");
                }
                if (state.MoveZoneDisks.Count > 0)
                {
                    var d0 = state.MoveZoneDisks[0];
                    state.MoveZoneDebug.Add($"disk[0]=({d0.X:F2},{d0.Y:F2}) r={d0.R:F2}");
                }
            }
        }

        // Прицеливание: зона каста — круг дальности в метрах (Combat.CastZone,
        // то же правило, что в PlanCast); клиент рисует контур (js/castZone.js).
        // Форма/цели под курсором — живым запросом PreviewCast (превью = каст).
        var spell = game.Combat.SelectedSpell != null && SPELLS.TryGetValue(game.Combat.SelectedSpell, out var s) ? s : null;
        // Радиус/дальность заклинания центрируются на управляемом (override) или герое.
        var spactor = game.ControlledActor ?? game.Hero;
        if (spell != null && spactor != null)
        {
            var cz = game.Combat.CastZone(spactor, spell);
            if (cz != null) state.CastZone = new CastZoneDto { Cx = cz.Value.Cx, Cy = cz.Value.Cy, R = cz.Value.R, Z = cz.Value.Z };
        }

        return state;
    }

    /// <summary>PR3: превью клика заклинанием — GameLoop.PreviewSpellClick
    /// (ветка HandleClick + Combat.PlanCast) в DTO для bridge.js.</summary>
    internal static CastPreviewDto BuildCastPreview(GameLoop game, int x, int y, double fx, double fy, double fz = double.NaN)
    {
        var dto = new CastPreviewDto();
        if (game?.Combat == null) { dto.Reason = "Нет игры"; return dto; }
        var plan = game.PreviewSpellClick(x, y, fx, fy, fz);
        dto.Ok = plan.Ok;
        dto.Reason = plan.Reason;
        dto.Impact = new TileRefDto { X = plan.ImpactX, Y = plan.ImpactY };
        foreach (var c in plan.Area) if (c != null) dto.Tiles.Add(new TileRefDto { X = c.X, Y = c.Y });
        foreach (var c in plan.Shape) if (c != null) dto.Path.Add(new TileRefDto { X = c.X, Y = c.Y });
        foreach (var a in plan.Hits) dto.HitNames.Add(a.Name ?? a.Template ?? "?");
        var g = plan.Geo;
        if (g != null) dto.Geo = new SpellGeoDto { Kind = g.Kind, X0 = g.X0, Y0 = g.Y0, Z0 = g.Z0, X1 = g.X1, Y1 = g.Y1, Z1 = g.Z1, R = g.R };
        dto.HitChance = plan.HitChance;
        dto.AimHint = plan.AimHint;
        dto.AimZ = plan.AimZ;
        foreach (var c in plan.Shade) if (c != null) dto.Shade.Add(new TileRefDto { X = c.X, Y = c.Y });
        return dto;
    }

    internal ActorDto BuildActor(Actor a)
    {
        var dto = new ActorDto
        {
            Id = a.Id, Name = a.Name, X = a.X, Y = a.Y,
            // Уровень 2 «невидимой сетки»: микро-позиция — точное место
            // внутри клетки (Mx = 3*X + ix, ix ∈ {0,1,2}).
            Mx = a.Mx, My = a.My,
            Z = a.Z, Facing = a.Facing, IsPlayer = a.IsPlayer, IsAlly = a.IsAlly, IsSummon = a.IsSummon,
            Team = a.Team, Template = a.Template ?? "", Color = a.Color,
            Hp = a.Hp, MaxHp = a.MaxHp, Mp = a.Mp, MaxMp = a.MaxMp, Level = a.Level, Xp = a.Xp,
            Str = a.Str, Dex = a.Dex, Int = a.Int, Armor = a.Armor, Ap = a.Ap, MovePerAp = a.MovePerAp,
            GodMode = a.GodMode, HeightM = Scale.ActorHeightM(a), Crouched = a.Crouched,
            MoveBudgetM = a.MoveBudgetM,
            Spells = a.Spells?.ToList() ?? new List<string>(),
            Statuses = a.Statuses?.Keys.ToList() ?? new List<string>(),
            MoveMs = a.MoveMs, MoveStamp = a.MoveStamp,
            Anim = new AnimDto { Act = AnimImpulse.ReadDouble(a.Anim, "act"), Hurt = AnimImpulse.ReadDouble(a.Anim, "hurt"), Slam = AnimImpulse.ReadDouble(a.Anim, "slam") },
        };
        if (a.MovePath != null && a.MovePath.Count >= 2)
            foreach (var p in a.MovePath) dto.MovePath.Add(new[] { (double)p.X, (double)p.Y, p.Z });
        if (a.Anim.TryGetValue("ragdoll", out var rag) && rag is RagdollPayload rp)
        {
            dto.Anim.Ragdoll = new RagdollDto { DirX = rp.DirX, DirY = rp.DirY, Remaining = rp.Remaining, FromX = rp.FromX, FromY = rp.FromY, ToX = rp.ToX, ToY = rp.ToY, ObstacleX = rp.ObstacleX, ObstacleY = rp.ObstacleY, Flight = rp.Flight };
        }
        return dto;
    }

    // ---- Delta cells ----
    World _cellsWorld;
    CellDto[] _sentCells;
    bool _forceFullCells = true;

    /// <summary>Следующий снимок — полный массив клеток (клиент потерял синхронизацию).</summary>
    public void RequestFullCells() { _forceFullCells = true; }

    internal static FieldDto ToFieldDto(Field f) => new FieldDto
    {
        El = f.El, Turns = f.Turns, Power = f.Power, Obscure = f.Obscure, FireBoost = f.FireBoost,
        Slow = f.Slow, Dot = f.Dot, Lava = f.Lava, GravityScale = f.GravityScale,
    };

    internal static CellDto ToCellDto(Cell cell) => new CellDto
    {
        X = cell.X, Y = cell.Y, Id = cell.Id, Hp = cell.Hp, Destroyed = cell.Destroyed, Oid = cell.Oid, ElevM = cell.ElevM, Cut = cell.Cut,
        Field = cell.Field == null ? null : ToFieldDto(cell.Field),
        Fields = cell.Fields == null ? null : cell.Fields.Select(ToFieldDto).ToList(),
    };

    /// <summary>Отправленный DTO совпадает с клеткой по ВСЕМ полям CellDto
    /// (новое поле CellDto = новая строка здесь; CellDeltaTests ловит пропуск
    /// через паритет «полный + дельты ≡ свежий полный»).</summary>
    internal static bool SameCell(CellDto d, Cell c)
    {
        if (d == null) return false;
        if (d.Id != c.Id || d.Hp != c.Hp || d.Destroyed != c.Destroyed || d.Oid != c.Oid || d.ElevM != c.ElevM || d.Cut != c.Cut) return false;
        // Набор полей: дельта едет при любом отличии списка (порядок важен).
        var fs = c.Fields;
        int n = fs?.Count ?? 0;
        var dfs = d.Fields;
        if ((dfs == null) != (fs == null)) return false;
        if (fs != null)
        {
            if (dfs.Count != n) return false;
            for (int i = 0; i < n; i++)
            {
                var f = fs[i]; var df = dfs[i];
                if (df.El != f.El || df.Turns != f.Turns || Math.Abs(df.Power - f.Power) > 1e-9 || df.Obscure != f.Obscure || df.FireBoost != f.FireBoost
                    || df.Slow != f.Slow || df.Dot != f.Dot || df.Lava != f.Lava || Math.Abs(df.GravityScale - f.GravityScale) > 1e-9) return false;
            }
        }
        // Field (первичный слот) — паритет для старых клиентов: равен Fields[0].
        var pf = c.Field; var pdf = d.Field;
        if (pf == null || pdf == null) return pf == null && pdf == null;
        return pdf.El == pf.El && pdf.Turns == pf.Turns && Math.Abs(pdf.Power - pf.Power) < 1e-9 && pdf.Obscure == pf.Obscure && pdf.FireBoost == pf.FireBoost
            && pdf.Slow == pf.Slow && pdf.Dot == pf.Dot && pdf.Lava == pf.Lava && Math.Abs(pdf.GravityScale - pf.GravityScale) < 1e-9;
    }

    static void ClearAnimImpulses(GameLoop game)
    {
        foreach (var a in game.World.AllActors()) { a.Anim["act"] = 0.0; a.Anim["hurt"] = 0.0; a.Anim["slam"] = 0.0; a.Anim.Remove("ragdoll"); }
    }

    internal static string ElementColor(string el) { if (string.IsNullOrEmpty(el)) return "#ffffff"; return ELEMENTS.GetValueOrDefault(el)?.Color ?? "#ffffff"; }

    async void Fire(string method, params object[] args)
    {
        try { await _bridge.InvokeVoidAsync(method, args); }
        catch (Exception ex) { Console.Error.WriteLine($"DivOS UI bridge: {method}: {ex.Message}"); }
    }
}
}
