// ============================================================
// DivOS — актёры: герои и враги
// Прямой перенос js/actors.js без рефакторинга.
// Свойства, станы, урон, отбрасывание, опыт и уровень.
// ============================================================
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public class Actor
{
    private static int _id = 0;

    public int Id;
    public string Name;

    // Единственная правда позиции — дробные метры поля (центр клетки c = c.0).
    // Клетка-якорь и микро-координата производные; писать их напрямую нельзя.
    // Якорь — ВИЗУАЛЬНЫЙ тайл: World.CellOfBoard (тайл c = [c−½, c+½), меш в
    // cellPos(c)); до «единой сетки» (2026-12-25) был Floor — полклетки сдвига.
    double _fx;
    double _fy;

    /// <summary>Точка стояния в метрах поля.</summary>
    public double PosFx => _fx;
    public double PosFy => _fy;

    /// <summary>ЕДИНСТВЕННАЯ запись позиции: смена клетки двигает эпоху
    /// занятости (ленивый индекс World.ActorAt, Occupancy.cs).</summary>
    void SetPosRaw(double fx, double fy)
    {
        int ox = World.CellOfBoard(_fx), oy = World.CellOfBoard(_fy);
        _fx = fx; _fy = fy;
        if (World.CellOfBoard(_fx) != ox || World.CellOfBoard(_fy) != oy) OccupancyEpoch.Touch();
    }

    public int X
    {
        get => World.CellOfBoard(_fx);
        set
        {
            if (value == X) return;
            SetPosRaw(value, _fy);
            World?.BumpNavVersion();
        }
    }

    public int Y
    {
        get => World.CellOfBoard(_fy);
        set
        {
            if (value == Y) return;
            SetPosRaw(_fx, value);
            World?.BumpNavVersion();
        }
    }

    public double Mx => MicroGrid.MicroFromBoard(_fx);
    public double My => MicroGrid.MicroFromBoard(_fy);

    public (double Fx, double Fy) StandingBoard() => (_fx, _fy);
    public double BoardFx => _fx;
    public double BoardFy => _fy;

    /// <summary>Якорь всегда CellOfBoard(PosF*). Метод оставлен: knockback и откат
    /// вызывали его, когда клетка и микро писались раздельно.</summary>
    public void EnsureMicroAnchor() { }

    /// <summary>Восстановление снимка. Микро — правда, если она в сохранённой
    /// клетке; иначе центр клетки (старый EnsureMicroAnchor).</summary>
    public void RestoreBoard(int cellX, int cellY, double mx, double my)
    {
        double fx = MicroGrid.BoardFromMicro(mx), fy = MicroGrid.BoardFromMicro(my);
        if (World.CellOfBoard(fx) != cellX || World.CellOfBoard(fy) != cellY) { fx = cellX; fy = cellY; }
        SetPosRaw(fx, fy);
    }
    public bool IsPlayer;
    public string Team;
    public bool IsAlly;
    public bool IsSummon;
    public int? OwnerId;
    public CreatureOnHitField OnHitField;
    public string Template;
    public World World;

    public int MaxHp; public int Hp; public int MaxMp; public int Mp;
    public int Str; public int Dex; public int Int; public int Armor;
    public int Attack; public int Reach; public int MoveSpeed;
    public double Size; public string Color; public string Ai;
    public int Xp; public int Level;
    public Dictionary<string, int> Items;
    public List<string> Spells;
    public Dictionary<string, StatusInstance> Statuses;
    /// <summary>Мёртв (смена двигает эпоху занятости — ActorAt видит только живых).</summary>
    public bool IsDead { get => _isDead; set { if (_isDead == value) return; _isDead = value; OccupancyEpoch.Touch(); } }
    bool _isDead;
    public int Facing; public double Z; public double? HeightM;
    /// <summary>Присед: рост/глаза ниже, бюджет ходьбы ×0.5. Переключение — 0 АП.</summary>
    public bool Crouched;
    public Dictionary<string, double> Vulnerability = new();
    public Dictionary<string, double> Resistance = new();
    public CreatureTemplate TemplateData;
    public Action OnDeathCallback;
    public bool GodMode;

    public Dictionary<string, object> Anim = new();
    public string LastAction = "";
    public bool SkipTurn; public bool JustDied; public bool DmActed;

    private List<PointF> _movePath;
    private long _moveStart;
    private int _moveMs;

    public IReadOnlyList<PointF> MovePath => _movePath;
    public int MoveMs => _moveMs;
    public int MoveStamp;

    public int Ap;

    public Actor(ActorOpts opts)
    {
        Id = ++_id;
        Name = opts.Name;
        // Спавн на микро-УЗЛЕ клетки (инвариант микро-графа: knockback/slam
        // шагают узлами — дробный якорь ломает границы, MicroGridTests).
        // Свободная посадка — через SetPos/клики; на объектах — GodSpawnEnemy
        // центрирует (микро-ходьбы по верхам нет).
        _fx = opts.X;
        _fy = opts.Y;
        OccupancyEpoch.Touch(); // новый актёр (в список мира попадёт отдельно — тоже Touch)
        IsPlayer = opts.IsPlayer;
        Team = opts.Team ?? (IsPlayer ? "player" : "enemy");
        IsAlly = opts.IsAlly || (Team == "player" && !IsPlayer);
        IsSummon = opts.IsSummon;
        OwnerId = opts.OwnerId;
        OnHitField = opts.OnHitField;
        Template = opts.Template;
        MaxHp = opts.MaxHp ?? 20; Hp = MaxHp;
        MaxMp = opts.MaxMp ?? 0; Mp = MaxMp;
        Str = opts.Str ?? 2; Dex = opts.Dex ?? 2; Int = opts.Int ?? 2;
        Armor = opts.Armor ?? 0; Attack = opts.Attack ?? 4;
        Reach = opts.Reach ?? 1; MoveSpeed = opts.MoveSpeed ?? 3;
        Size = opts.Size ?? 0.9; Color = opts.Color ?? "#8a8a8a";
        Ai = opts.Ai ?? "melee";
        Xp = 0; Level = 1;
        Items = new Dictionary<string, int>(opts.Items ?? new());
        Spells = new List<string>(opts.Spells ?? new());
        Statuses = new Dictionary<string, StatusInstance>();
        IsDead = false; Facing = opts.Facing ?? 0; Z = 0;
        HeightM = opts.HeightM; GodMode = false;
        Anim["bob"] = Random.Shared.NextDouble() * Math.PI * 2;
        Anim["hurt"] = 0; Anim["act"] = 0; Anim["slam"] = 0;
    }

    public bool IsFriendlyTo(Actor other) { return other != null && Team == other.Team; }

    public int MovePerAp
    {
        get
        {
            double slow = Statuses.ContainsKey("slow") ? 0.6 : 1;
            bool freeze = Statuses.ContainsKey("freeze") || Statuses.ContainsKey("stun");
            if (freeze) return 0;
            return Math.Max(1, (int)Math.Round(MoveSpeed * slow, MidpointRounding.AwayFromZero));
        }
    }

    /// <summary>Бюджет ходьбы за 1 АП в метрах: в приседе половина MovePerAp.</summary>
    public double MoveBudgetM => Crouched ? MovePerAp * 0.5 : MovePerAp;

    public double StatusPower(string key) { return Statuses.TryGetValue(key, out var s) ? s.Power : 1; }

    public void TakeDamage(int amount, DamageMeta meta = null)
    {
        if (IsDead) return;
        if (GodMode) { Hp = MaxHp; return; }
        Hp -= amount;
        Anim["hurt"] = 1;
        if (Hp <= 0) { Hp = 0; Die(meta); }
    }

    public void Heal(int amount) { Hp = Math.Min(MaxHp, Hp + amount); }
    public void RestoreMp(int amount) { Mp = Math.Min(MaxMp, Mp + amount); }

    public void Die(DamageMeta meta = null)
    {
        if (IsDead) return;
        IsDead = true; JustDied = true; Hp = 0;
        OnDeathCallback?.Invoke();
    }

    public bool GainXp(int n)
    {
        Xp += n;
        int need = XpToNext();
        bool leveled = false;
        while (Xp >= need) { Xp -= need; Level += 1; leveled = true; OnLevelUp(); need = XpToNext(); }
        return leveled;
    }

    public int XpToNext() { return 20 + Level * 18; }

    public bool OnLevelUp()
    {
        int before = Spells.Count;
        MaxHp += 6; Hp = MaxHp; MaxMp += 4; Mp = MaxMp;
        Str += 1; Dex += 1; Int += 1;
        if (LEARN_AT_LEVEL.TryGetValue(Level, out var learn) && Template != null)
        {
            if (learn.TryGetValue(Template, out var spells))
                foreach (var sid in spells) if (!Spells.Contains(sid)) Spells.Add(sid);
        }
        return Spells.Count > before;
    }

    public bool KnowsSpell(string id) { return Spells.Contains(id); }

    public List<TickResult> TickStatuses(int dt = 1) { return Physics.TickStatuses(this, dt); }

    public void EndTurn()
    {
        foreach (var kv in Statuses) kv.Value.Turns -= 1;
        var toRemove = Statuses.Where(kv => kv.Value.Turns <= 0).Select(kv => kv.Key).ToList();
        foreach (var k in toRemove) Statuses.Remove(k);
    }

    // ---- Движение и отбрасывание --------------------------
    // MoveTo садит актёра в ЦЕНТРАЛЬНЫЙ узел клетки (ИИ, прыжок, лазание).
    // Точечная посадка (клик в место внутри клетки) — через SetBoardPos / MoveToMicro.
    public void MoveTo(int x, int y, World world, List<Point> path)
    {
        SetPos(x, y, world, path);
    }

    /// <summary>Единая посадка в точку поля (метры). Ход, телепорт, knockback.</summary>
    public void SetPos(double fx, double fy, World world, List<Point> path = null)
    {
        CommitBoard(fx, fy, world, path);
    }

    /// <summary>Посадка в точку клика: точка зажимается в якорную клетку.</summary>
    public void SetBoardPos(double fx, double fy, World world, List<Point> path = null)
    {
        var (cx, cy) = MicroGrid.AnchorCellFromBoard(fx, fy);
        var (mx, my) = MicroGrid.ClampMicroInCell(cx, cy, fx, fy);
        SetPos(MicroGrid.BoardFromMicro(mx), MicroGrid.BoardFromMicro(my), world, path);
    }

    // Перемещение на микро-координату: в метры и в общий коммит.
    public void MoveToMicro(double mtx, double mty, World world, List<Point> path)
    {
        SetPos(MicroGrid.BoardFromMicro(mtx), MicroGrid.BoardFromMicro(mty), world, path);
    }

    void CommitBoard(double nfx, double nfy, World world, List<Point> path)
    {
        int fromCellX = X;
        int fromCellY = Y;
        int x = World.CellOfBoard(nfx);
        int y = World.CellOfBoard(nfy);
        // Непрерывная крыша пропов (этап A): Z ноги из ТОЧКИ посадки — если
        // точка на живом пропе, стоим на его крыше; иначе клетка (рельеф/объект).
        double toZ = world != null ? world.GroundZ(nfx, nfy) : (Z);
        // Инвариант ядра (шаг 0 плана docs/nav-refactor-plan.md; этап B —
        // точечная версия): посадка не пересекает ТЕЛО другого живого актёра —
        // враг: диск 0.35 вокруг его точки на его высоте (угол его клетки вне
        // диска честно доступен), союзник: клетка целиком (эксклюзивность
        // «своих» для полей/АоЕ). Охрана на самом низком уровне — шаг,
        // knockback, слэм и посадка из Combat проходят здесь; валидные вызовы
        // не меняются, нарушение — тихий no-op.
        // toZ = GroundZ(nfx, nfy) — та же формулировка, что LandingRules.BodyFree.
        if (world != null && !LandingRules.BodyFree(world, nfx, nfy, this)) return;
        if (nfx != _fx || nfy != _fy)
        {
            var route = (path != null && path.Count >= 2)
                ? path
                : new List<Point> { new Point(X, Y), new Point(x, y) };
            var points = new List<PointF>();
            for (int i = 0; i < route.Count; i++)
            {
                var p = route[i];
                bool last = i == route.Count - 1;
                // Старт маршрута — ТЕКУЩАЯ точка актёра, а не центр клетки: в
                // единой сетке центр клетки (X, Y) может лежать вне тела пропа,
                // на котором стоит актёр (Z первой точки «проваливался» на пол).
                bool first = i == 0;
                double fx = last ? nfx : first ? _fx : p.X;
                double fy = last ? nfy : first ? _fy : p.Y;
                // Этап B (Z-путь): высота КАЖДОЙ точки маршрута — из ТОЧКИ
                // (GroundZ), а не FootLift клетки: на крыше пропа путь идёт
                // по крыше (0.85), а не по клеточной крыше (0.83) — герой не
                // тонет при ходьбе по пропу и честно ступает на пол.
                double z = world != null ? world.GroundZ(fx, fy) : toZ;
                points.Add(new PointF(fx, fy, z));
            }
            PlayMove(points);
            Facing = FacingTo(x, y);
        }
        SetPosRaw(nfx, nfy); Z = toZ;
        MoveStamp++;
        Anim["act"] = 1;
        // Позиция изменилась → зона хода (и кеш зон мира) больше не действительна:
        // старт Дейкстры и диски достижимого кольца сместились (шаг 2 плана
        // docs/nav-refactor-plan.md). Покрывает шаг, knockback, слэм-посадку,
        // призыв и телепорты — все они коммитят позицию через MoveToMicro.
        world?.BumpNavVersionMove(fromCellX, fromCellY, x, y);
    }

    public void PlayMove(List<PointF> path, int? durationMs = null)
    {
        _movePath = path.Select(p => new PointF(p.X, p.Y, p.Z)).ToList();
        _moveStart = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        _moveMs = durationMs ?? Math.Max(Scale.MOVE_MS_PER_CELL, (path.Count - 1) * Scale.MOVE_MS_PER_CELL);
    }

    /// <summary>Прыжок: дуга в пути, длительность по горизонту, без пошаговой интерполяции по клеткам.</summary>
    public void CommitJump(int cellX, int cellY, double landFx, double landFy, double landZ, World world, List<PointF> arc, int durationMs)
    {
        int fromCellX = X, fromCellY = Y;
        if (world != null)
        {
            var occ = world.ActorAt(cellX, cellY);
            if (occ != null && !ReferenceEquals(occ, this)) return;
        }
        PlayMove(arc, durationMs);
        Anim["jump"] = 1;
        Facing = FacingTo(cellX, cellY);
        // Посадка в точку (клик, зажатый в клетку) — как шаг на земле; без
        // точки — центр клетки (см. DoJump), раньше был угол (cellX).
        SetPosRaw(landFx, landFy);
        Z = landZ;
        MoveStamp++;
        Anim["act"] = 1;
        world?.BumpNavVersionMove(fromCellX, fromCellY, cellX, cellY);
    }

    public PointF RenderPos()
    {
        var rest = new PointF(_fx, _fy, Z);
        if (_movePath == null || _movePath.Count < 2) return rest;
        double u = Math.Min(1, (double)(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - _moveStart) / _moveMs);
        if (u >= 1) { _movePath = null; return rest; }
        int n = _movePath.Count - 1;
        double t = u * n;
        int i = Math.Min(n - 1, (int)Math.Floor(t));
        double f = t - i;
        f = f * f * (3 - 2 * f);
        var a = _movePath[i];
        var b = _movePath[i + 1];
        return new PointF(a.X + (b.X - a.X) * f, a.Y + (b.Y - a.Y) * f, a.Z + (b.Z - a.Z) * f);
    }

    public int FacingTo(int x, int y)
    {
        int dx = x - X, dy = y - Y;
        if (dx == 0 && dy == 0) return Facing;
        int oct = (int)Math.Round(Math.Atan2(dx, -dy) / (Math.PI / 4), MidpointRounding.AwayFromZero);
        return ((oct % 8) + 8) % 8;
    }

    // Отбрасывание (уровень 2 «невидимой сетки»): полёт НЕПРЕРЫВЕН —
    // микрошагами по ⅓ м, стена/актёр останавливают на границе клетки.
    // steps — в клетках (API прежний); From/To — дробные координаты поля (м).
    // Impact — «непройденный» импульс в клеточных единицах (тюнинг слэма
    // прежний: сдвиг внутри последней клетки перед стеной не сжигает импульс).
    public KnockbackResult KnockbackResult(int dx, int dy, int steps = 1)
    {
        var world = World;
        EnsureMicroAnchor();
        double fmx = Mx, fmy = My;
        if (dx == 0 && dy == 0)
            return KbResult(false, 0, 0, steps, 0, null, null, fmx, fmy, fmx, fmy, dx, dy);
        double mx = fmx, my = fmy;
        int traveledMicro = 0;
        string blockedBy = null;
        ObstacleInfo obstacle = null;
        World.DebrisPose hitDebris = null;
        int microSteps = Math.Max(0, steps * MicroGrid.MICRO);
        // Непрерывная посадка (2.1): свободный полёт — ровно на дистанцию.
        double targetMx = fmx + dx * steps * MicroGrid.MICRO;
        double targetMy = fmy + dy * steps * MicroGrid.MICRO;
        for (int i = 0; i < microSteps; i++)
        {
            double nx = mx + dx, ny = my + dy;
            int cx = MicroGrid.CellOfMicro(nx), cy = MicroGrid.CellOfMicro(ny);
            bool crossing = cx != MicroGrid.CellOfMicro(mx) || cy != MicroGrid.CellOfMicro(my);
            if (crossing)
            {
                if (!world.CanWalk(cx, cy))
                {
                    var t = world.Get(cx, cy);
                    blockedBy = (t?.Tile?.Destructible == true) ? "fragile" : "wall";
                    obstacle = new ObstacleInfo { X = cx, Y = cy, Tile = t?.Tile };
                    break;
                }
                // Этап B: тело другого актёра — диск по ТОЧКЕ (не клетка):
                // полёт может пройти мимо в углу клетки и НАД врагом (|Δz| > 0.55).
                var other = world.PointOccupiedAt(MicroGrid.MicroToBoard(nx), MicroGrid.MicroToBoard(ny), Z, this);
                if (other != null)
                {
                    blockedBy = "actor";
                    obstacle = new ObstacleInfo { X = cx, Y = cy, Actor = other };
                    break;
                }
                // Сага этап 1b: полёт останавливается о КРУПНЫЙ осевший
                // обломок (>= 0.25 м, тело в вертикальном домене ног..головы).
                if (world.DebrisFlightStopAt(MicroGrid.MicroToBoard(nx), MicroGrid.MicroToBoard(ny), Z, out var db))
                {
                    blockedBy = "debris";
                    obstacle = new ObstacleInfo { X = cx, Y = cy };
                    hitDebris = db;
                    break;
                }
            }
            mx = nx; my = ny; traveledMicro += 1;
        }
        if (traveledMicro == microSteps && microSteps > 0) { mx = targetMx; my = targetMy; }
        bool moved = traveledMicro > 0;
        if (moved) MoveToMicro(mx, my, world, null);
        int crossedCells = traveledMicro / MicroGrid.MICRO;
        int impact = Math.Max(0, steps - crossedCells);
        // Урон удара о крупный обломок — через канал CollisionFact (вердикт
        // ядра: ApplyPropImpact, кап v1 = 1 HP, порог скорости как у пропов).
        if (blockedBy == "debris" && hitDebris != null && impact >= 1)
        {
            World.ApplyPropImpact(new CollisionFact
            {
                BodyId = $"debris-{hitDebris.Oid}", BodyKind = "debris",
                TargetKind = "actor", TargetActorId = Id,
                Px = MicroGrid.MicroToBoard(mx), Py = MicroGrid.MicroToBoard(my),
                Speed = impact * 2.0, DamageEstimate = 1,
            });
        }
        return KbResult(moved, traveledMicro / (double)MicroGrid.MICRO, traveledMicro, steps, impact, blockedBy, obstacle, fmx, fmy, mx, my, dx, dy);
    }

    private KnockbackResult KbResult(bool moved, double steps, int stepsMicro, int requested, int impact, string blockedBy, ObstacleInfo obstacle, double fmx, double fmy, double tmx, double tmy, int dx, int dy)
    {
        int dirX = Math.Sign(tmx - fmx); if (dirX == 0) dirX = Math.Sign(dx);
        int dirY = Math.Sign(tmy - fmy); if (dirY == 0) dirY = Math.Sign(dy);
        return new KnockbackResult
        {
            Moved = moved, Steps = steps, StepsMicro = stepsMicro, Requested = requested, Impact = impact,
            BlockedBy = blockedBy, Obstacle = obstacle,
            From = new PointF(MicroGrid.MicroToBoard(fmx), MicroGrid.MicroToBoard(fmy), 0),
            To = new PointF(MicroGrid.MicroToBoard(tmx), MicroGrid.MicroToBoard(tmy), 0),
            Dir = new Point(dirX, dirY),
        };
    }

    public Dictionary<string, object> Serialize()
    {
        return new Dictionary<string, object>
        {
            ["name"] = Name, ["id"] = Id, ["x"] = X, ["y"] = Y,
            ["mx"] = Mx, ["my"] = My,
            ["hp"] = Hp, ["maxHp"] = MaxHp, ["mp"] = Mp, ["maxMp"] = MaxMp,
            ["level"] = Level, ["xp"] = Xp, ["isPlayer"] = IsPlayer,
            ["team"] = Team, ["isAlly"] = IsAlly, ["isSummon"] = IsSummon,
            ["spells"] = Spells, ["armor"] = Armor, ["statuses"] = Statuses.Keys.ToList(),
        };
    }
}

public class ActorOpts
{
    public string Name; public int X; public int Y; public bool IsPlayer;
    public string Team; public bool IsAlly; public bool IsSummon;
    public int? OwnerId; public CreatureOnHitField OnHitField; public string Template;
    public int? MaxHp; public int? MaxMp; public int? Str; public int? Dex; public int? Int;
    public int? Armor; public int? Attack; public int? Reach; public int? MoveSpeed;
    public double? Size; public string Color; public string Ai;
    public Dictionary<string, int> Items; public List<string> Spells;
    public int? Facing; public double? HeightM;
}

public static class ActorFactory
{
    public static Actor CreateHero(string clsId, int x, int y)
    {
        var cls = Config.CLASSES[clsId];
        return new Actor(new ActorOpts
        {
            Name = $"Герой ({cls.Name})", X = x, Y = y, IsPlayer = true, Team = "player", Template = clsId,
            MaxHp = cls.Hp, MaxMp = cls.Mp, Str = cls.Str, Dex = cls.Dex, Int = cls.Int,
            Attack = 4 + cls.Str, Reach = 1, MoveSpeed = 4,
            Armor = cls.Proficiency == "physical" ? 6 : 2,
            Color = "#d8d8e8", Spells = cls.Spells, Items = cls.StartItems,
            HeightM = Scale.ACTOR_HEIGHT["HERO"],
        });
    }

    public static Actor CreateCreature(string templateId, int x, int y, CreatureOpts opts = null)
    {
        opts = opts ?? new CreatureOpts();
        var t = Config.CREATURES[templateId];
        string team = opts.Team ?? (t.IsSummon ? "player" : "enemy");
        var a = new Actor(new ActorOpts
        {
            Name = t.Name, X = x, Y = y, Template = templateId, Team = team,
            IsAlly = opts.IsAlly ?? (team == "player"), IsSummon = t.IsSummon,
            OwnerId = opts.OwnerId, OnHitField = t.OnHitField,
            MaxHp = t.Hp, MaxMp = t.Mp, Str = t.Str, Dex = t.Dex, Int = t.Int,
            Attack = t.Attack, Reach = t.Reach, MoveSpeed = 3,
            Color = t.Color, Ai = t.Ai, Spells = t.Spells, HeightM = t.HeightM,
        });
        a.TemplateData = t;
        a.Vulnerability = new(); a.Resistance = new();
        a.OnDeathCallback = t.OnDeath != null ? () => { } : null;
        if (templateId == "slime") { a.Vulnerability["fire"] = 0.5; a.Vulnerability["electricity"] = 0.3; a.Resistance["poison"] = 0.5; }
        if (templateId == "mage_foe") { a.Resistance["arcane"] = -0.3; a.Resistance["physical"] = 0.1; }
        if (templateId == "brute") { a.Resistance["physical"] = 0.2; a.Resistance["fire"] = 0.1; }
        if (templateId == "fire_elemental") { a.Resistance["fire"] = 0.8; a.Vulnerability["water"] = 0.5; a.Vulnerability["ice"] = 0.5; }
        if (templateId == "water_elemental") { a.Resistance["water"] = 0.8; a.Resistance["ice"] = 0.5; a.Vulnerability["electricity"] = 0.5; }
        if (templateId == "poison_elemental") { a.Resistance["poison"] = 0.8; a.Vulnerability["fire"] = 0.4; }
        return a;
    }
}

public class CreatureOpts { public string Team; public bool? IsAlly; public int? OwnerId; }
}
