// ============================================================
// DivOS — типы, на которые ссылается перенос ядра.
// В коммите порта объявлений не было, из-за этого решение не собиралось.
// Поля повторяют присваивания в csharp/ и форму клетки из js/world.js.
// ============================================================

using System;
using System.Collections.Generic;

namespace DivOS.Core
{

public class Point
{
    public int X;
    public int Y;

    public Point(int x, int y)
    {
        X = x;
        Y = y;
    }
}

public class PointZ
{
    public int X;
    public int Y;
    public double Z;

    public PointZ(int x, int y, double z)
    {
        X = x;
        Y = y;
        Z = z;
    }
}

public class Cell
{
    public int X;
    public int Y;
    public int Id;
    public TileDef Tile;
    public Field Field;
    public int Hp;
    public bool Destroyed;
    public double Flash;
    public int Elevation;
    public int Oid;

    public Cell(int x, int y, int id, TileDef tile, int hp, int elevation)
    {
        X = x;
        Y = y;
        Id = id;
        Tile = tile;
        Hp = hp;
        Elevation = elevation;
    }
}

public class Field
{
    public string El;
    public int Turns;
    public double Power;
    public bool Obscure;
    public bool FireBoost;
    public bool Slow;
    public string Dot;
    public bool Lava;
    public int Spread;

    // Снимок поля для propagateFields (в JS это { ...t.field }).
    public Field Clone()
    {
        return new Field
        {
            El = El,
            Turns = Turns,
            Power = Power,
            Obscure = Obscure,
            FireBoost = FireBoost,
            Slow = Slow,
            Dot = Dot,
            Lava = Lava,
            Spread = Spread,
        };
    }
}

public class DamageMeta
{
    public string El;
    public string Source;
    public string Name;
}

public class StatusInstance
{
    public int Turns;
    public double Power;
}

public class TickResult
{
    public Actor Actor;
    public int Dmg;
    public string El;
    public string Kind;
    public string Name;
}

public class ObstacleInfo
{
    public int X;
    public int Y;
    public TileDef Tile;
    public Actor Actor;
}

public class KnockbackResult
{
    public bool Moved;
    public int Steps;
    public int Requested;
    public string BlockedBy;
    public ObstacleInfo Obstacle;
    public Point From;
    public Point To;
    public Point Dir;
}

public class ComboHit
{
    public Actor Actor;
    public int Dmg;
    public string El;
    public bool Slam;
    public string Status;
    public bool Chain;
}

public class ComboResolveResult
{
    public Combo Combo;
    public List<ComboHit> Hits;
    public List<Cell> Zone;
    public bool Slammed;
}

public class CastResult
{
    public int TotalDmg;
    public Combo Combo;
    public bool Slammed;
}

public class SpellApplyResult
{
    public Combo Combo;
    public List<ComboHit> Damage = new();
    public bool Slammed;
    public List<(Actor actor, string status)> Statuses = new();
    public bool BrokenTile;
    public (string el, bool refreshed, bool created) Field;
    public List<Actor> Pushed = new();
    public object PushedTile;
}

// События propagateFields / погоды. Сами методы в C# ещё не перенесены,
// но список World.LastEnvEvents уже объявлен.
public class EnvEvent
{
    public string Kind;
    public string Text;
    public int X;
    public int Y;
    public Actor Actor;
    public int Dmg;
}
}

// Пайлоад слэма для ragdoll-анимации в view3d (js/ragdoll.js).
// Хранится в Actor.Anim["ragdoll"] как one-shot импульс: рендер применяет
// его один раз, js/ragdoll.js после старта сам удаляет ключ.
public class RagdollPayload
{
    public int DirX;
    public int DirY;
    public int Remaining;
    public int FromX;
    public int FromY;
    public int ToX;
    public int ToY;
    public int? ObstacleX;
    public int? ObstacleY;
    public bool Flight;
}
