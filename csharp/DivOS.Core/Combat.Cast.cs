// ============================================================
// DivOS — боевая система (partial): каст, снаряды, геометрия, форма эффекта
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
        var (px0, py0) = TargetPoint(tx, ty, fx, fy);
        plan.AimZ = AimZ(tx, ty, px0, py0, fz);
        // Дальность в МЕТРАХ: евклид от точки стояния до точки клика (круг —
        // его рисует зона каста, CastZone). Клетка кастера — для «self».
        if (CastDistM(actor, tx, ty, fx, fy, fz) > spell.Range + 1e-9) { plan.Reason = $"Вне дальности ({spell.Range} м)"; return plan; }
        if (spell.Shape == "self" && Dist(actor, tx, ty) != 0) { plan.Reason = "Только на себя"; return plan; }
        // Каст в точку на земле (не снаряд): точка должна быть видна из глаз.
        // Снаряд летит и взрывается о первую преграду — целиться за стену можно.
        if (spell.Delivery != "projectile" && spell.Shape != "self" && spell.Shape != "relocate")
        {
            var (px, py) = TargetPoint(tx, ty, fx, fy);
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
        var (px, py) = TargetPoint(tx, ty, fx, fy);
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
        var (ax, ay) = actor.StandingBoard();
        double feet = World.SpellZOf(actor);
        double az = feet + Scale.LaunchHeightM(actor);
        var (px, py) = TargetPoint(tx, ty, fx, fy);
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
        double wallT = FirstBlockRay(actor, spell, ax, ay, az, ex, ey, ez, best, out var hitWall);
        if (hitWall != null) { best = wallT; wall = hitWall; body = null; }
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
        => FirstBlockRay(actor, spell, ax, ay, az, ex, ey, ez, 1.0, out wall);

    /// <summary>Первое препятствие на 3D-отрезке: вход в клетку-стену/завесу ниже верха.</summary>
    double FirstBlockRay(Actor actor, Spell spell, double ax, double ay, double az, double ex, double ey, double ez, double maxT, out Cell wall)
    {
        wall = null;
        double best = maxT;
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
    static (double X, double Y) TargetPoint(int tx, int ty, double fx, double fy)
    {
        bool frac = !double.IsNaN(fx) && !double.IsNaN(fy);
        return frac ? (ClampToCell(fx, tx), ClampToCell(fy, ty)) : (tx, ty);
    }

    // fx, fy — дробная точка клика (уровень 2): форма строится от точки
    // внутри клетки, а не от центра. PR3: line и cone — от точки стояния
    // кастующего к точке клика (World.LineTilesFromBoard/ConeTilesFromBoard);
    // point — кликнутая клетка; zone — радиус от точки. Без точки (NaN) —
    // от центра клетки. Длина линии и радиус зоны — метры в 3D по рельефу.
    public List<Cell> ShapeTiles(Actor actor, Spell spell, int tx, int ty, double fx = double.NaN, double fy = double.NaN)
    {
        bool frac = !double.IsNaN(fx) && !double.IsNaN(fy);
        var (pfx, pfy) = TargetPoint(tx, ty, fx, fy);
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
}

}
