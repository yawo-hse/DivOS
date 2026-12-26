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
    public int X; public int Y; public int Id; public TileDef Tile;
    /// <summary>ВСЕ поля клетки (вода + гравитация + огонь…). Список — источник
    /// истины; Field — первичное поле (совместимость одиночных читателей).</summary>
    public List<Field> Fields;
    public int Hp; public bool Destroyed; public double Flash; public int Elevation; public int Oid;
    /// <summary>Рельеф земли (м, ступени 0.3): отдельный слой высоты, поверх которого стоят объекты.</summary>
    public double ElevM;
    /// <summary>Машина состояний пропа (этап 2): разрезан (добой уроном) —
    /// культя высотой CutTopM карточки; тело пропа исчезло (верх улетел).</summary>
    public bool Cut;

    public Cell(int x, int y, int id, TileDef tile, int hp, int elevation) { X = x; Y = y; Id = id; Tile = tile; Hp = hp; Elevation = elevation; }

    /// <summary>Первичное поле клетки (первый элемент Fields) — для одиночных
    /// читателей (урон актёру, гейт дыма). null — полей нет. Запись = замена
    /// первичного слота (тикает/тушится как раньше).</summary>
    public Field Field
    {
        get { return (Fields != null && Fields.Count > 0) ? Fields[0] : null; }
        set
        {
            if (value == null) { if (Fields != null) Fields.RemoveAt(0); return; }
            if (Fields == null) { Fields = new List<Field> { value }; return; }
            if (Fields.Count == 0) Fields.Add(value); else Fields[0] = value;
        }
    }

    /// <summary>Поле клетки по стихии (первое совпадение) или null.</summary>
    public Field FieldOf(string el)
    {
        if (Fields == null) return null;
        for (int i = 0; i < Fields.Count; i++) if (Fields[i].El == el) return Fields[i];
        return null;
    }

    /// <summary>Есть ли у клетки поле с флагом Obscure (дым/пар/туман).</summary>
    public bool Obscured()
    {
        if (Fields == null) return false;
        for (int i = 0; i < Fields.Count; i++) if (Fields[i].Obscure) return true;
        return false;
    }
}

public class Field
{
    public string El; public int Turns; public double Power; public bool Obscure; public bool FireBoost;
    public bool Slow; public string Dot; public bool Lava; public int Spread;
    /// <summary>Плотность дыма (м⁻¹) для Obscure-полей; 0 — по умолчанию
    /// (Visibility.DefaultSmokeDensity). Редеет с Turns — Visibility.SmokeDensity.</summary>
    public double Density;
    /// <summary>Множитель g в зоне (1 = норма, 0.35 = луна, −1 = вверх). 0 — не зона гравитации.</summary>
    public double GravityScale;
    public Field Clone() { return new Field { El = El, Turns = Turns, Power = Power, Obscure = Obscure, FireBoost = FireBoost, Slow = Slow, Dot = Dot, Lava = Lava, Spread = Spread, Density = Density, GravityScale = GravityScale }; }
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

/// <summary>
/// PR3: план каста — ЕДИНЫЙ расчёт для каста и превью (правило = визуал).
/// Ok/Reason — допустимость (тост каста = подпись превью); Shape — форма
/// (ShapeTiles: путь линии/снаряда, зона, конус); Area — клетки, которые
/// реально получат эффект (взрыв у препятствия, первая цель ножа);
/// Impact — клетка попадания (куда летит снаряд/луч); Hits — живые
/// актёры в Area (кроме кастующего).
/// </summary>
public class CastPlan
{
    public bool Ok; public string Reason;
    public List<Cell> Shape = new List<Cell>();
    public List<Cell> Area = new List<Cell>();
    public int ImpactX, ImpactY;
    public List<Actor> Hits = new List<Actor>();
    /// <summary>PR9: честная геометрия эффекта вне клеток (null — клеточная форма).</summary>
    public SpellGeo Geo;
    /// <summary>PR9: Hits решены геометрией (шар/полоса), не клетками.</summary>
    public bool HitsByGeo;
    /// <summary>PR C: высота точки прицела (м).</summary>
    public double AimZ;
    /// <summary>PR C: шанс попадания [0,1]; −1 — к этой цели шанс не считается.</summary>
    public double HitChance = -1;
    /// <summary>PR C: короткая причина для hover («нет линии», «дым»).</summary>
    public string AimHint;
    /// <summary>PR C: клетки зоны, которые не видны из глаз кастера.</summary>
    public List<Cell> Shade = new List<Cell>();
}
/// <summary>
/// PR9: геометрия заклинания в координатах поля (м, CELL_M = 1). По ней
/// решается, кого задело (Combat.GeoHits), и её же рисует превью.
/// disk — шар радиуса R м (3D) вокруг точки удара (X0, Y0, Z0);
/// strip — полоса полуширины R м от кастера (X0, Y0) до конца луча (X1, Y1);
/// ray — траектория снаряда-линии от кастера до точки попадания (R = 0,
/// цель — тело, остановившее полёт: Struck).
/// </summary>
public class SpellGeo
{
    public string Kind;
    public double X0, Y0, Z0, X1, Y1, Z1, R;
    /// <summary>PR10: ray — тело, остановившее снаряд (null — преграда/долетел).</summary>
    public Actor Struck;
}
public class SpellApplyResult { public Combo Combo; public List<ComboHit> Damage = new(); public bool Slammed; public List<(Actor actor, string status)> Statuses = new(); public bool BrokenTile; public (string el, bool refreshed, bool created) Field; public List<Actor> Pushed = new(); public object PushedTile; }
/// <summary>Факт взрыва для свободных сущностей (обломки): координата + монотонный seq.</summary>
public sealed class ExplosionFact
{
    public int X { get; set; }
    public int Y { get; set; }
    public int Seq { get; set; }
}

/// <summary>Факт столкновения летящего свободного тела (этап 1 саги «Свободный
/// мир»). JS-физика детектирует контакт и ТОЛЬКО репортит (принцип 3 «физика
/// репортит — ядро судит»): в детерминированной точке применения фактов ядро
/// решает остановку/урон/удаление. Speed/Mass/DamageEstimate — честный расчёт
/// стороны физики; AppliedDamage — то, что реально применено (v1 = кап 1,
/// баланс позже). Контракт формы: SurfaceTests-стиль — xUnit + JS.</summary>
/// <summary>Команда ядра → JS-физика: запустить тело пропа в полёт. Клетка
/// ядра к этому моменту УЖЕ пуста («проп в воздухе», полная отвязка), посадку
/// якорит осадка (RelocateSettle).</summary>
public sealed class PropCommand { public string Kind; public int Oid; public double Fx; public double Fy; public bool Impulse; }

public sealed class CollisionFact
{
    public int Seq { get; set; }
    /// <summary>Id летящего тела (JS prop id).</summary>
    public string BodyId { get; set; }
    /// <summary>«prop» (живой проп) | «debris» (обломок).</summary>
    public string BodyKind { get; set; }
    /// <summary>«actor» | «prop» | «static» | «ground».</summary>
    public string TargetKind { get; set; }
    /// <summary>Id актора-цели (TargetKind = actor), иначе 0.</summary>
    public int TargetActorId { get; set; }
    /// <summary>Точка контакта, дробные метры поля.</summary>
    public double Px { get; set; }
    public double Py { get; set; }
    /// <summary>Скорость тела в момент контакта, м/с.</summary>
    public double Speed { get; set; }
    /// <summary>Масса тела, кг (усл.).</summary>
    public double Mass { get; set; }
    /// <summary>Честная оценка урона ядром не обязана приниматься.</summary>
    public int DamageEstimate { get; set; }
    /// <summary>Применённый урон (v1: 0 или 1 — кап до баланса).</summary>
    public int AppliedDamage { get; set; }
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
