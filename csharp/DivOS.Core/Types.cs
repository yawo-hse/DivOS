// ============================================================
// DivOS — типы, на которые ссылается перенос ядра.
// ============================================================
using System;
using System.Collections.Generic;

namespace DivOS.Core
{

public class Point { public int X; public int Y; public Point(int x, int y) { X = x; Y = y; } }

public class PointF { public double X; public double Y; public double Z; public PointF(double x, double y, double z) { X = x; Y = y; Z = z; } }

public class Cell
{
    public int X; public int Y; public int Id; public TileDef Tile; public Field Field;
    public int Hp; public bool Destroyed; public double Flash; public int Elevation; public int Oid;
    /// <summary>Рельеф земли (м, ступени 0.3): отдельный слой высоты, поверх которого стоят объекты.</summary>
    public double ElevM;
    public Cell(int x, int y, int id, TileDef tile, int hp, int elevation) { X = x; Y = y; Id = id; Tile = tile; Hp = hp; Elevation = elevation; }
}

public class Field
{
    public string El; public int Turns; public double Power; public bool Obscure; public bool FireBoost;
    public bool Slow; public string Dot; public bool Lava; public int Spread;
    public Field Clone() { return new Field { El = El, Turns = Turns, Power = Power, Obscure = Obscure, FireBoost = FireBoost, Slow = Slow, Dot = Dot, Lava = Lava, Spread = Spread }; }
}

public class DamageMeta { public string El; public string Source; public string Name; }
public class StatusInstance { public int Turns; public double Power; }
public class TickResult { public Actor Actor; public int Dmg; public string El; public string Kind; public string Name; }
public class ObstacleInfo { public int X; public int Y; public TileDef Tile; public Actor Actor; }

public class KnockbackResult
{
    public bool Moved;
    public double Steps;     // пройдено в клетках (дробное — микрошаги ⅓ м, уровень 2)
    public int StepsMicro;   // пройдено в микрошагах
    public int Requested;
    public int Impact;      // «непройденный» импульс в клеточных единицах (тюнинг слэма)
    public string BlockedBy;
    public ObstacleInfo Obstacle;
    public PointF From;      // дробные координаты поля (м)
    public PointF To;
    public Point Dir;
}

public class ComboHit { public Actor Actor; public int Dmg; public string El; public bool Slam; public string Status; public bool Chain; }
public class ComboResolveResult { public Combo Combo; public List<ComboHit> Hits; public List<Cell> Zone; public bool Slammed; }
public class CastResult { public int TotalDmg; public Combo Combo; public bool Slammed; }
public class SpellApplyResult { public Combo Combo; public List<ComboHit> Damage = new(); public bool Slammed; public List<(Actor actor, string status)> Statuses = new(); public bool BrokenTile; public (string el, bool refreshed, bool created) Field; public List<Actor> Pushed = new(); public object PushedTile; }
/// <summary>Факт взрыва для свободных сущностей (обломки): координата + монотонный seq.</summary>
public sealed class ExplosionFact
{
    public int X { get; set; }
    public int Y { get; set; }
    public int Seq { get; set; }
}

public class EnvEvent { public string Kind; public string Text; public int X; public int Y; public Actor Actor; public int Dmg; }
}

// Пайлоад слэма для ragdoll-анимации в view3d (js/ragdoll.js).
public class RagdollPayload
{
    public int DirX; public int DirY; public int Remaining;
    public double FromX;  // дробные координаты поля (м) — непрерывный полёт
    public double FromY; public double ToX; public double ToY;
    public int? ObstacleX; public int? ObstacleY; public bool Flight;
}
