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
    public int X;
    public int Y;
    public bool IsPlayer;
    public string Team;
    public bool IsAlly;
    public bool IsSummon;
    public int? OwnerId;
    public CreatureOnHitField OnHitField;
    public string Template;
    public World World;

    public int MaxHp;
    public int Hp;
    public int MaxMp;
    public int Mp;
    public int Str;
    public int Dex;
    public int Int;
    public int Armor;
    public int Attack;
    public int Reach;
    public int MoveSpeed;
    public double Size;
    public string Color;
    public string Ai;
    public int Xp;
    public int Level;
    public Dictionary<string, int> Items;
    public List<string> Spells;
    public Dictionary<string, StatusInstance> Statuses;
    public bool IsDead;
    public int Facing;
    public double Z;
    public double? HeightM;
    public Dictionary<string, double> Vulnerability = new();
    public Dictionary<string, double> Resistance = new();
    public CreatureTemplate TemplateData;
    public Action OnDeathCallback;  // в JS: пустая стрелка если у шаблона есть onDeath, иначе undefined
    public bool GodMode;

    public Dictionary<string, object> Anim = new();
    public string LastAction = "";
    public bool SkipTurn;
    public bool JustDied;
    public bool DmActed;

    private List<PointZ> _movePath;
    private long _moveStart;
    private int _moveMs;

    // Доступ для рендера (Blazor-мост пушит путь анимации в JS-тень актёра).
    public IReadOnlyList<PointZ> MovePath => _movePath;
    public int MoveMs => _moveMs;
    // Номер перемещения: мост запускает JS-анимацию шага только когда штамп сменился.
    public int MoveStamp;

    public int Ap;

    public Actor(ActorOpts opts)
    {
        Id = ++_id;
        Name = opts.Name;
        X = opts.X;
        Y = opts.Y;
        IsPlayer = opts.IsPlayer;
        Team = opts.Team ?? (IsPlayer ? "player" : "enemy");
        IsAlly = opts.IsAlly || (Team == "player" && !IsPlayer);
        IsSummon = opts.IsSummon;
        OwnerId = opts.OwnerId;
        OnHitField = opts.OnHitField;
        Template = opts.Template;

        MaxHp = opts.MaxHp ?? 20;
        Hp = MaxHp;
        MaxMp = opts.MaxMp ?? 0;
        Mp = MaxMp;
        Str = opts.Str ?? 2;
        Dex = opts.Dex ?? 2;
        Int = opts.Int ?? 2;
        Armor = opts.Armor ?? 0;
        Attack = opts.Attack ?? 4;
        Reach = opts.Reach ?? 1;
        MoveSpeed = opts.MoveSpeed ?? 3;
        Size = opts.Size ?? 0.9;
        Color = opts.Color ?? "#8a8a8a";
        Ai = opts.Ai ?? "melee";
        Xp = 0;
        Level = 1;
        Items = new Dictionary<string, int>(opts.Items ?? new());
        Spells = new List<string>(opts.Spells ?? new());
        Statuses = new Dictionary<string, StatusInstance>();
        IsDead = false;
        Facing = opts.Facing ?? 0;
        Z = 0;
        HeightM = opts.HeightM;
        GodMode = false;

        Anim["bob"] = Random.Shared.NextDouble() * Math.PI * 2;
        Anim["hurt"] = 0;
        Anim["act"] = 0;
        Anim["slam"] = 0;
    }

    public bool IsFriendlyTo(Actor other)
    {
        return other != null && Team == other.Team;
    }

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

    public double StatusPower(string key)
    {
        return Statuses.TryGetValue(key, out var s) ? s.Power : 1;
    }

    public void TakeDamage(int amount, DamageMeta meta = null)
    {
        if (IsDead) return;
        if (GodMode) { Hp = MaxHp; return; }
        Hp -= amount;
        Anim["hurt"] = 1;
        if (Hp <= 0)
        {
            Hp = 0;
            Die(meta);
        }
    }

    public void Heal(int amount)
    {
        Hp = Math.Min(MaxHp, Hp + amount);
    }

    public void RestoreMp(int amount)
    {
        Mp = Math.Min(MaxMp, Mp + amount);
    }

    public void Die(DamageMeta meta = null)
    {
        if (IsDead) return;
        IsDead = true;
        JustDied = true;
        Hp = 0;
        OnDeathCallback?.Invoke();
    }

    public bool GainXp(int n)
    {
        Xp += n;
        int need = XpToNext();
        bool leveled = false;
        while (Xp >= need)
        {
            Xp -= need;
            Level += 1;
            leveled = true;
            OnLevelUp();
            need = XpToNext();
        }
        return leveled;
    }

    public int XpToNext() { return 20 + Level * 18; }

    public bool OnLevelUp()
    {
        int before = Spells.Count;
        MaxHp += 6;
        Hp = MaxHp;
        MaxMp += 4;
        Mp = MaxMp;
        Str += 1;
        Dex += 1;
        Int += 1;
        if (LEARN_AT_LEVEL.TryGetValue(Level, out var learn) && Template != null)
        {
            if (learn.TryGetValue(Template, out var spells))
            {
                foreach (var sid in spells)
                {
                    if (!Spells.Contains(sid)) Spells.Add(sid);
                }
            }
        }
        return Spells.Count > before;
    }

    public bool KnowsSpell(string id) { return Spells.Contains(id); }

    public List<TickResult> TickStatuses(int dt = 1)
    {
        return Physics.TickStatuses(this, dt);
    }

    public void EndTurn()
    {
        foreach (var kv in Statuses)
        {
            var s = kv.Value;
            s.Turns -= 1;
        }
        var toRemove = Statuses.Where(kv => kv.Value.Turns <= 0).Select(kv => kv.Key).ToList();
        foreach (var k in toRemove) Statuses.Remove(k);
    }

    public void MoveTo(int x, int y, World world, List<Point> path)
    {
        double toZ = world != null ? World.FootLift(world.Get(x, y)) : (Z);
        if (x != X || y != Y)
        {
            var route = (path != null && path.Count >= 2)
                ? path
                : new List<Point> { new Point(X, Y), new Point(x, y) };
            var pathZ = route.Select(p => new PointZ(p.X, p.Y, world != null ? World.FootLift(world.Get(p.X, p.Y)) : toZ)).ToList();
            PlayMove(pathZ);
            Facing = FacingTo(x, y);
        }
        X = x;
        Y = y;
        Z = toZ;
        MoveStamp++;
        Anim["act"] = 1;
    }

    public void PlayMove(List<PointZ> path)
    {
        _movePath = path.Select(p => new PointZ(p.X, p.Y, p.Z)).ToList();
        _moveStart = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        _moveMs = Math.Max(Scale.MOVE_MS_PER_CELL, (path.Count - 1) * Scale.MOVE_MS_PER_CELL);
    }

    public PointZ RenderPos()
    {
        if (_movePath == null || _movePath.Count < 2) return new PointZ(X, Y, Z);
        double u = Math.Min(1, (double)(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - _moveStart) / _moveMs);
        if (u >= 1)
        {
            _movePath = null;
            return new PointZ(X, Y, Z);
        }
        int n = _movePath.Count - 1;
        double t = u * n;
        int i = Math.Min(n - 1, (int)Math.Floor(t));
        double f = t - i;
        f = f * f * (3 - 2 * f);
        var a = _movePath[i];
        var b = _movePath[i + 1];
        return new PointZ(
            (int)(a.X + (b.X - a.X) * f),
            (int)(a.Y + (b.Y - a.Y) * f),
            a.Z + (b.Z - a.Z) * f
        );
    }

    public int FacingTo(int x, int y)
    {
        int dx = x - X, dy = y - Y;
        if (dx == 0 && dy == 0) return Facing;
        int oct = (int)Math.Round(Math.Atan2(dx, -dy) / (Math.PI / 4), MidpointRounding.AwayFromZero);
        return ((oct % 8) + 8) % 8;
    }

    public KnockbackResult KnockbackResult(int dx, int dy, int steps = 1)
    {
        int fx = X, fy = Y;
        if (dx == 0 && dy == 0)
        {
            return KbResult(false, 0, steps, null, null, fx, fy, fx, fy, dx, dy);
        }
        var world = World;
        int x = fx, y = fy;
        bool moved = false;
        string blockedBy = null;
        ObstacleInfo obstacle = null;
        for (int i = 0; i < steps; i++)
        {
            int nx = x + dx, ny = y + dy;
            if (!world.CanWalk(nx, ny))
            {
                var t = world.Get(nx, ny);
                blockedBy = (t?.Tile?.Destructible == true) ? "fragile" : "wall";
                obstacle = new ObstacleInfo { X = nx, Y = ny, Tile = t?.Tile };
                break;
            }
            var other = world.ActorAt(nx, ny);
            if (other != null)
            {
                blockedBy = "actor";
                obstacle = new ObstacleInfo { X = nx, Y = ny, Actor = other };
                break;
            }
            x = nx; y = ny; moved = true;
        }
        if (moved) MoveTo(x, y, world, null);
        int traveled = moved ? Math.Abs(x - fx) + Math.Abs(y - fy) : 0;
        return KbResult(moved, traveled, steps, blockedBy, obstacle, fx, fy, x, y, dx, dy);
    }

    private KnockbackResult KbResult(bool moved, int steps, int requested, string blockedBy, ObstacleInfo obstacle, int fx, int fy, int tx, int ty, int dx, int dy)
    {
        int dirX = Math.Sign(tx - fx);
        if (dirX == 0) dirX = Math.Sign(dx);
        int dirY = Math.Sign(ty - fy);
        if (dirY == 0) dirY = Math.Sign(dy);
        return new KnockbackResult
        {
            Moved = moved,
            Steps = steps,
            Requested = requested,
            BlockedBy = blockedBy,
            Obstacle = obstacle,
            From = new Point(fx, fy),
            To = new Point(tx, ty),
            Dir = new Point(dirX, dirY),
        };
    }

    public Dictionary<string, object> Serialize()
    {
        return new Dictionary<string, object>
        {
            ["name"] = Name,
            ["id"] = Id,
            ["x"] = X,
            ["y"] = Y,
            ["hp"] = Hp,
            ["maxHp"] = MaxHp,
            ["mp"] = Mp,
            ["maxMp"] = MaxMp,
            ["level"] = Level,
            ["xp"] = Xp,
            ["isPlayer"] = IsPlayer,
            ["team"] = Team,
            ["isAlly"] = IsAlly,
            ["isSummon"] = IsSummon,
            ["spells"] = Spells,
            ["armor"] = Armor,
            ["statuses"] = Statuses.Keys.ToList(),
        };
    }
}

public class ActorOpts
{
    public string Name;
    public int X;
    public int Y;
    public bool IsPlayer;
    public string Team;
    public bool IsAlly;
    public bool IsSummon;
    public int? OwnerId;
    public CreatureOnHitField OnHitField;
    public string Template;
    public int? MaxHp;
    public int? MaxMp;
    public int? Str;
    public int? Dex;
    public int? Int;
    public int? Armor;
    public int? Attack;
    public int? Reach;
    public int? MoveSpeed;
    public double? Size;
    public string Color;
    public string Ai;
    public Dictionary<string, int> Items;
    public List<string> Spells;
    public int? Facing;
    public double? HeightM;
}

public static class ActorFactory
{
    public static Actor CreateHero(string clsId, int x, int y)
    {
        var cls = Config.CLASSES[clsId];
        var hero = new Actor(new ActorOpts
        {
            Name = $"Герой ({cls.Name})",
            X = x, Y = y, IsPlayer = true, Team = "player", Template = clsId,
            MaxHp = cls.Hp, MaxMp = cls.Mp, Str = cls.Str, Dex = cls.Dex, Int = cls.Int,
            Attack = 4 + cls.Str, Reach = 1, MoveSpeed = 4,
            Armor = cls.Proficiency == "physical" ? 6 : 2,
            Color = "#d8d8e8", Spells = cls.Spells, Items = cls.StartItems,
            HeightM = Scale.ACTOR_HEIGHT["HERO"],
        });
        return hero;
    }

    public static Actor CreateCreature(string templateId, int x, int y, CreatureOpts opts = null)
    {
        opts = opts ?? new CreatureOpts();
        var t = Config.CREATURES[templateId];
        string team = opts.Team ?? (t.IsSummon ? "player" : "enemy");
        var a = new Actor(new ActorOpts
        {
            Name = t.Name, X = x, Y = y, Template = templateId,
            Team = team,
            IsAlly = opts.IsAlly ?? (team == "player"),
            IsSummon = t.IsSummon,
            OwnerId = opts.OwnerId,
            OnHitField = t.OnHitField,
            MaxHp = t.Hp, MaxMp = t.Mp, Str = t.Str, Dex = t.Dex, Int = t.Int,
            Attack = t.Attack, Reach = t.Reach, MoveSpeed = 3,
            Color = t.Color, Ai = t.Ai, Spells = t.Spells, HeightM = t.HeightM,
        });
        a.TemplateData = t;
        a.Vulnerability = new();
        a.Resistance = new();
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

public class CreatureOpts
{
    public string Team;
    public bool? IsAlly;
    public int? OwnerId;
}
}
