// ============================================================
// DivOS — мир (partial): пропы, обломки, взрывы, столкновения
// ============================================================
using System;
using System.Linq;
using System.Collections.Generic;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public partial class World
{

    public object PushDestructible(int x, int y, int dx, int dy, int steps = 1, bool impulse = false)
    {
        var src = Get(x, y); if (src == null || src.Tile?.Solid != true || src.Tile?.Destructible != true) return null; if (dx == 0 && dy == 0) return null;
        if (src.Cut) return null; // культя статична — не пушится (этап 2)
        // Куда бы проп уехал (БЕЗ коммита): стены/актёры/другие пропы останавливают.
        int cx = x, cy = y, moved = 0;
        for (int i = 0; i < steps; i++) { int nx = cx + dx, ny = cy + dy; if (!CanWalk(nx, ny) || ActorAt(nx, ny) != null) break; cx = nx; cy = ny; moved += 1; }
        if (moved <= 0) return null;
        int oid = src.Oid != 0 ? src.Oid : Props.EnsurePropId(this, src);
        // Полная отвязка пропов от клеток (решение юзера 2026-11-29): клетка
        // ПУСТА, пока проп летит (герой/враги могут занять старт), поза — у
        // тела физики. Клетка вернётся осадкой (RelocateSettle → якорь).
        _DetachProp(src, oid);
        // ВНИМАНИЕ, конвенции: JS-сцена рисует центр клетки x в поле x (целое),
        // тайл x = [x−½, x+½) (единая сетка, CellOfBoard). Команда пуша — в КОНВЕНЦИИ JS:
        // fx = cx (целое), иначе тело садится на границу клеток и осадка
        // округляет в СОСЕДНЮЮ клетку (систематический +полклетки сдвиг).
        PropCommands.Add(new PropCommand { Kind = "push", Oid = oid, Fx = cx, Fy = cy, Impulse = impulse });
        return new { from = new Point(x, y), to = new Point(cx, cy), steps = moved, oid };
    }

    // ---- Позы живых пропов (этап A «ходьба по пропам без клеток») ----
    // JS-физика — истина позы: осевшие пропы периодически присылают снимок
    // (SetPropPoses), ядро считает непрерывные крыши (PropRoofAt/PropRoofZ):
    // клик/шаг/прыжок на ЛЮБУЮ точку крыши ящика стоят честного Z. Поза —
    // только ОСЕВШИЙ проп (held/полёт — не стоять). Клетка по-прежнему
    // якорится осадкой (RelocateSettle) для полей/логики.

    public sealed class PropPose { public int Oid; public double Fx; public double Fy; public double Roof; public double Half; }
    private readonly Dictionary<int, PropPose> _propPoses = new();

    /// <summary>Снимок поз осевших пропов из JS (полный список, замена целиком —
    /// удалённые пропы исчезают автоматически). Инвалидирует кеш зон.</summary>
    public void SetPropPoses(IEnumerable<PropPose> poses)
    {
        _propPoses.Clear();
        int changed = 0;
        foreach (var p in poses ?? Enumerable.Empty<PropPose>())
        {
            if (p == null || p.Oid <= 0 || p.Half <= 0) continue;
            _propPoses[p.Oid] = p; changed++;
        }
        if (_propPoses.Count > 0 || changed > 0) BumpNavVersion();
    }

    /// <summary>Непрерывная крыша пропа в точке (fx, fy): верхний из AABB,
    /// накрывших точку. null — точка не на пропе.</summary>
    public double? PropRoofAt(double fx, double fy)
    {
        double? best = null;
        foreach (var p in _propPoses.Values)
        {
            if (Math.Abs(fx - p.Fx) > p.Half || Math.Abs(fy - p.Fy) > p.Half) continue;
            if (best == null || p.Roof > best) best = p.Roof;
        }
        return best;
    }

    /// <summary>Крыша пропа над КЛЕТКОЙ (для графа зон): AABB накрывает
    /// ≥25% площади клетки. Верхний из накрывших. null — не накрыта.</summary>
    public double? PropRoofZ(Cell t)
    {
        if (t == null) return null;
        double? best = null;
        foreach (var p in _propPoses.Values)
        {
            double dx = Math.Min(p.Fx + p.Half, t.X + 0.5) - Math.Max(p.Fx - p.Half, t.X - 0.5); // тайл [c−½, c+½)
            if (dx <= 0) continue;
            double dy = Math.Min(p.Fy + p.Half, t.Y + 0.5) - Math.Max(p.Fy - p.Half, t.Y - 0.5);
            if (dy <= 0) continue;
            if (dx * dy < 0.25) continue;
            if (best == null || p.Roof > best) best = p.Roof;
        }
        return best;
    }

    /// <summary>ЕДИНАЯ правда о высоте пола в ТОЧКЕ (fx, fy): крыша пропа
    /// (если точка на пропе) иначе рельеф/объект клетки. Для посадки актёров
    /// (шаг/прыжок) — непрерывное стояние на пропах.</summary>
    public double GroundZ(double fx, double fy)
    {
        var roof = PropRoofAt(fx, fy);
        if (roof != null) return roof.Value;
        var t = Get(World.CellOfBoard(fx), World.CellOfBoard(fy));
        return FootLift(t);
    }

    // ---- Этап B «точечный нав-граф»: поверхность и занятость по ТОЧКЕ ----
    // Граф ходьбы читает мир точками (узлы решётки), а не клетками: тело
    // пропа — истина поверхности (пешком сквозь ящик нельзя — Z-домен шага
    // 0.55 м не пускает с пола на его крышу и обратно), занятость — диск
    // вокруг ТОЧКИ врага на его высоте (враг на полу не блокирует крышу
    // ящика над собой). Эксклюзивность клетки остаётся для «своих»
    // (союзники) и для клеточных механик (ИИ, поля, ближний бой).

    /// <summary>Радиус точечной занятости (враг — диск вокруг точки тела;
    /// тот же радиус рисует дырка контура).</summary>
    public const double PointOccR = 0.35;

    /// <summary>Высотный домен диска занятости = макс. шаг ходьбы (PlatformZone.StepMaxM).</summary>
    public const double PointOccZ = PlatformZone.StepMaxM;

    /// <summary>Тело другого актёра в точке (fx, fy, z): враг — диск PointOccR
    /// на своей высоте (|Δz| ≤ PointOccZ), союзник — клетка целиком
    /// (kernel-инвариант эксклюзивности клетки для «своих»). self — exempt;
    /// null — точка свободна.</summary>
    public Actor PointOccupiedAt(double fx, double fy, double z, Actor self)
    {
        int cx = World.CellOfBoard(fx), cy = World.CellOfBoard(fy);
        foreach (var a in Actors)
        {
            if (a == null || a.IsDead || ReferenceEquals(a, self)) continue;
            if (self == null || a.IsFriendlyTo(self))
            {
                if (a.X == cx && a.Y == cy) return a;
                continue;
            }
            double dx = fx - a.PosFx, dy = fy - a.PosFy;
            if (dx * dx + dy * dy < PointOccR * PointOccR && Math.Abs(a.Z - z) <= PointOccZ + 1e-6) return a;
        }
        return null;
    }

    public bool PointOccupied(double fx, double fy, double z, Actor self) => PointOccupiedAt(fx, fy, z, self) != null;

    /// <summary>Тело пропа — истина поверхности (этап B): осевший проп (поза
    /// из JS-физики) закрывает точки ВНЕ своего силуэта — стоять на воздухе
    /// нельзя. Без позы (headless-тесты, первые 350 мс) — клеточная правда
    /// (fallback: CanStand клетки, как до этапа B).</summary>
    public bool PropBodyBlocksPoint(double fx, double fy)
    {
        var t = Get(World.CellOfBoard(fx), World.CellOfBoard(fy));
        if (t == null || !Props.IsMovableProp(t) || t.Oid <= 0) return false;
        if (!_propPoses.ContainsKey(t.Oid)) return false;
        return PropRoofAt(fx, fy) == null; // тело ушло с точки — поверхности нет
    }

    /// <summary>Поза осевшего пропа по oid (для силуэта дырки контура).</summary>
    public PropPose PropPoseOf(int oid) => oid > 0 && _propPoses.TryGetValue(oid, out var p) ? p : null;

    // ---- Сага этап 1b: диски занятости ОБЛОМКОВ ----
    // Обломки (свободные тела JS-физики, docs/free-world.md ч.2) получают
    // проекцию в правила: осевший крупный обломок — точечный диск на своей
    // высоте (посадка в его точку невозможна, пройти мимо/перелезть можно),
    // полёт отбрасывания останавливается о крупный (>= 0.25 м). Мелочь
    // (half < 0.15 м) — мусор под ногами, правила не грузит. Обломок — НЕ
    // поверхность (GroundZ не меняется): стоять на щепке нельзя.

    /// <summary>Порог «мусора»: обломки с полуразмером меньше не блокируют (диск/полёт).</summary>
    public const double DebrisOccMinHalf = 0.15;

    /// <summary>Порог остановки полёта: только крупный обломок останавливает отброс.</summary>
    public const double DebrisFlightStopHalf = 0.25;

    /// <summary>Поза осевшего обломка: oid щепки, точка (fx, fy), roof = верх
    /// тела (центр+полувысота), Half — горизонтальный полуразмер (охватывающий круг).</summary>
    public sealed class DebrisPose { public int Oid; public double Fx; public double Fy; public double Roof; public double Half; }

    private readonly Dictionary<int, DebrisPose> _debrisPoses = new();

    /// <summary>Снимок поз осевших обломков из JS (полный список; удаляется
    /// всё, что не в списке). BumpNavVersion только при реальном изменении —
    /// JS шлёт полные снимки раз в 250 мс, идентичный снимок кеш зон не
    /// трогает.</summary>
    public void SetDebrisPoses(IEnumerable<DebrisPose> poses)
    {
        var next = new Dictionary<int, DebrisPose>();
        foreach (var p in poses ?? Enumerable.Empty<DebrisPose>())
        {
            if (p == null || p.Oid <= 0 || p.Half <= 0) continue;
            next[p.Oid] = p;
        }
        bool changed = next.Count != _debrisPoses.Count;
        if (!changed)
        {
            foreach (var kv in next)
            {
                if (!_debrisPoses.TryGetValue(kv.Key, out var cur)
                    || cur.Fx != kv.Value.Fx || cur.Fy != kv.Value.Fy
                    || cur.Roof != kv.Value.Roof || cur.Half != kv.Value.Half) { changed = true; break; }
            }
        }
        if (!changed) return;
        _debrisPoses.Clear();
        foreach (var kv in next) _debrisPoses[kv.Key] = kv.Value;
        BumpNavVersion();
    }

    /// <summary>Активные позы обломков (для дырок контура зоны).</summary>
    public IReadOnlyCollection<DebrisPose> DebrisPoses => _debrisPoses.Values;

    /// <summary>Крупный осевший обломок в точке (fx, fy) на высоте z (диск
    /// радиуса Half, центр = Roof − Half в шаговом домене 0.55). Верхний из
    /// пересечённых. null — точки не касаются обломка (или он мелкий).</summary>
    public DebrisPose DebrisBodyAt(double fx, double fy, double z)
    {
        DebrisPose best = null;
        foreach (var p in _debrisPoses.Values)
        {
            if (p.Half < DebrisOccMinHalf) continue;
            double dx = fx - p.Fx, dy = fy - p.Fy;
            if (dx * dx + dy * dy >= p.Half * p.Half) continue;
            if (Math.Abs((p.Roof - p.Half) - z) > PointOccZ + 1e-6) continue;
            if (best == null || p.Roof > best.Roof) best = p;
        }
        return best;
    }

    public bool DebrisBlocks(double fx, double fy, double z) => DebrisBodyAt(fx, fy, z) != null;

    /// <summary>Крупный обломок на пути ПОЛЁТА (порог 0.25): точка в его диске,
    /// тело пересекает вертикальный домен [z, z+1.8] (ноги..голова актёра).</summary>
    public bool DebrisFlightStopAt(double fx, double fy, double z, out DebrisPose body)
    {
        body = null;
        foreach (var p in _debrisPoses.Values)
        {
            if (p.Half < DebrisFlightStopHalf) continue;
            double dx = fx - p.Fx, dy = fy - p.Fy;
            if (dx * dx + dy * dy >= p.Half * p.Half) continue;
            if (p.Roof <= z - 0.1 || p.Roof - p.Half >= z + 1.8) continue;
            if (body == null || p.Roof > body.Roof) body = p;
        }
        return body != null;
    }

    // ---- Перестановка/пуши (живые пропы): ПОЛНАЯ отвязка от клеток ----
    // Клетка — ТОЛЬКО от физики: пуши/заклинание освобождают клетку («проп в
    // воздухе»), истину позы держит тело JS-физики, осадка возвращает клетку
    // (_AnchorAirborne). Команды пуша ядро шлёт в JS напрямую (PropCommands →
    // state.propCmds), дифф-канал моста больше не существует.

    private sealed class AirborneProp { public int Id; public TileDef Tile; public int Hp; public List<Field> Fields; }
    private readonly Dictionary<int, AirborneProp> _airborne = new();

    /// <summary>Команды ядра → JS-физика (дренируются в state.propCmds).</summary>
    public List<PropCommand> PropCommands = new();
    public List<PropCommand> DrainPropCommands() { var list = new List<PropCommand>(PropCommands); PropCommands.Clear(); return list; }

    private void _DetachProp(Cell from, int oid)
    {
        _airborne[oid] = new AirborneProp { Id = from.Id, Tile = from.Tile, Hp = from.Hp, Fields = CloneFields(from) };
        from.Id = TILES["FLOOR"].Id; from.Tile = TILES["FLOOR"]; from.Hp = 0; from.Fields = null; from.Oid = 0;
    }

    private bool _AnchorAirborne(int oid, int tx, int ty)
    {
        if (!_airborne.TryGetValue(oid, out var ap)) return false;
        var to = Get(tx, ty);
        if (to == null || to.Destroyed || to.Tile?.Solid == true) return false;
        if (Props.IsMovableProp(to) && to.Oid != oid) return false; // занято другим пропом
        if (ActorAt(tx, ty) != null) return false;                  // под актёром клетку не занимаем
        to.Id = ap.Id; to.Tile = ap.Tile; to.Hp = ap.Hp; to.Fields = ap.Fields; to.Oid = oid;
        _airborne.Remove(oid);
        return true;
    }

    private Cell _CellByOid(int oid)
    {
        if (oid <= 0) return null;
        for (int y = 0; y < H; y++) for (int x = 0; x < W; x++)
        {
            var t = Tiles[y][x];
            if (t != null && t.Oid == oid && Props.IsMovableProp(t)) return t;
        }
        return null;
    }

    /// <summary>Радиус сферы достижимости «Перестановки», м (= Range спелла
    /// Config.SPELLS["relocate"] — единственный источник для правила и клиента).</summary>
    public static double RelocateReachM() => SPELLS.TryGetValue("relocate", out var sp) ? sp.Range : 9.0;

    /// <summary>Перестановка пропа в точку (fx, fy, fz) из точки взятия
    /// (sx, sy, sz): сфера достижимости Range спелла; клетка цели принимает
    /// предмет (несолидная, либо солидная «на верх» — точка выше крыши).
    /// false — отказ (проп не найден, вне сферы, клетка не принимает).</summary>
    public bool RelocateProp(int oid, double fx, double fy, double fz, double sx, double sy, double sz)
    {
        var from = _CellByOid(oid);
        if (from == null) return false;
        if (from.Cut) return false; // культя — статичное низкое укрытие (этап 2)
        int tx = World.CellOfBoard(fx), ty = World.CellOfBoard(fy);
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
        var to = Get(tx, ty);
        if (to == null) return false;
        double dist = Math.Sqrt((fx - sx) * (fx - sx) + (fy - sy) * (fy - sy) + (fz - sz) * (fz - sz));
        if (dist > RelocateReachM() + 0.05) return false;
        // v1: solid-клетки не принимаем вообще (стек клеток — v2).
        if (to.Tile?.Solid == true) return false;
        if (ActorAt(tx, ty) != null) return false;
        // Полная отвязка: предмет УЖЕ отпущен JS-физикой (release до вердикта),
        // клетка источника освобождается («проп в воздухе»), посадку якорит
        // осадка — фактическую клетку знает только физика.
        _DetachProp(from, from.Oid);
        return true;
    }

    /// <summary>Осадка пропа (тело физики тихо лежит в клетке): ядро следует
    /// за правдой физики — клетка едет бесплатно. Отказ, если клетка занята
    /// другим пропом или вне карты.</summary>
    public bool RelocateSettle(int oid, double fx, double fy)
    {
        int tx = World.CellOfBoard(fx), ty = World.CellOfBoard(fy);
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
        // Проп в воздухе: осадка ЯКОРИТ клетку (единственный источник клетки).
        if (_airborne.ContainsKey(oid)) return _AnchorAirborne(oid, tx, ty);
        // Осевший проп тихо дрейфовал (посадка на краю клетки): клетка следует
        // за телом бесплатно.
        var from = _CellByOid(oid);
        if (from == null) return false;
        if (tx == from.X && ty == from.Y) return true;
        var to = Get(tx, ty);
        if (to == null || (Props.IsMovableProp(to) && to.Oid != oid)) return false;
        return _RelocateDestructible(from.X, from.Y, tx, ty);
    }

    private bool _RelocateDestructible(int fx, int fy, int tx, int ty)
    {
        var from = Get(fx, fy); var to = Get(tx, ty); if (from == null || to == null || from.Tile?.Destructible != true) return false; if (!CanWalk(tx, ty) || ActorAt(tx, ty) != null) return false;
        int snapId = from.Id; var snapTile = from.Tile; int snapHp = from.Hp; var snapFields = CloneFields(from);
        from.Id = TILES["FLOOR"].Id; from.Tile = TILES["FLOOR"]; from.Hp = 0; from.Fields = null;
        to.Id = snapId; to.Tile = snapTile; to.Hp = snapHp; to.Fields = snapFields;
        if (Props.IsMovableProp(to)) Props.TransferPropId(from, to); return true;
    }

    // ---- Машина состояний пропов (этап 2, решение юзера: «добой уроном =
    // разрез») ---- ЦЕЛЫЙ (Hp>0) → РАЗРЕЗАН (культя CutTopM карточки: низкое
    // укрытие — LOS видит поверх, встать в домене ходьбы; тело пропа исчезло —
    // верхняя половина улетает обломками через канал CutFact → JS) →
    // РАЗРУШЕН (культю добили — клетка очищается). Бочки НЕ режутся —
    // взрываются как раньше; куст/мост несолидные — исчезают как раньше.

    public sealed class CutFact { public int X; public int Y; public int Seq; public double TopM; }
    public List<CutFact> Cuts = new();
    private int _cutSeq;

    /// <summary>Одноразовая выдача фактов разрезов (потребитель — UiInterop → JS).</summary>
    public List<CutFact> DrainCuts() { var list = new List<CutFact>(Cuts); Cuts.Clear(); return list; }

    public bool DamageTile(int x, int y, int amount)
    {
        var t = Get(x, y); if (t == null || t.Tile?.Destructible != true || t.Hp <= 0) return false;
        t.Hp -= amount;
        if (t.Hp <= 0)
        {
            if (t.Tile?.Explodes == true) _Explode(x, y);
            // Разрез: у тайла есть CutTopM и он ещё целый — культя остаётся.
            if (!t.Cut && t.Tile?.CutTopM != null)
            {
                t.Cut = true;
                t.Hp = Math.Max(1, t.Tile.CutHp ?? Math.Max(1, t.Tile.Hp / 2));
                Cuts.Add(new CutFact { X = x, Y = y, Seq = ++_cutSeq, TopM = t.Tile.CutTopM.Value });
                BumpNavVersion(x, y);
                return true;
            }
            // Разрушение (или культю добили): клетка очищается.
            t.Cut = false;
            t.Id = 0; t.Tile = TILES["FLOOR"]; t.Hp = 0; t.Fields = null; BumpNavVersion(x, y); return true;
        }
        return true;
    }

    private void _Explode(int x, int y)
    {
        Explosions.Add(new ExplosionFact { X = x, Y = y, Seq = ++_explosionSeq });
        var blast = TilesInRadius(x, y, 1);
        foreach (var t in blast)
        {
            foreach (var a in ActorsAt(t.X, t.Y)) { if (a.IsDead) continue; int dmg = Math.Max(1, (int)Math.Round(8 * (a.Armor != 0 ? 0.5 : 1), MidpointRounding.AwayFromZero)); a.TakeDamage(dmg, new DamageMeta { El = "fire", Source = "barrel", Name = "Взрыв бочки" }); }
        }
        // Этап 1 «живые пропы»: взрыв подбрасывает СОСЕДНИЕ пропы ЦЕЛИКОМ —
        // ядро сдвигает логику (PushDestructible, до 2 клеток от эпицентра,
        // занятые/стены честно останавливают), JS показывает 3D-полёт
        // (мост: oid-переезд + свежий взрыв рядом → импульсный визуал).
        // ТОЛЧОК ДО нефти: освободившаяся клетка пропа тоже получает лужу
        // (регресс SmokeTests.Barrel_Explosion_Spills_Oil: walkable == oil).
        foreach (var t in blast)
        {
            if (t.X == x && t.Y == y) continue;
            if (!Props.IsMovableProp(t)) continue;
            int dx = Math.Sign(t.X - x), dy = Math.Sign(t.Y - y);
            if (dx == 0 && dy == 0) continue;
            PushDestructible(t.X, t.Y, dx, dy, 2, impulse: true);
        }
        foreach (var t in blast)
        {
            if (t.X == x && t.Y == y) continue; if (CanWalk(t.X, t.Y)) SetField(t, Physics.MakeField("oil", 4, 1));
        }
    }

    /// <summary>Свободный взрыв в клетке (админка/демо обломков): факт + правила
    /// (_Explode) без требования бочки. Бочка взрывается честно — через DamageTile.</summary>
    public void ExplodeAt(int x, int y) { if (Get(x, y) == null) return; _Explode(x, y); }

    /// <summary>Одноразовая выдача фактов взрывов (один потребитель — UiInterop).</summary>
    public List<ExplosionFact> DrainExplosions() { var list = new List<ExplosionFact>(Explosions); Explosions.Clear(); return list; }

    // ---- Факты столкновений (этап 1): JS-физика репортит, ядро судит ----
    public List<CollisionFact> Collisions = new();
    private int _collisionSeq;

    /// <summary>Репорт столкновения от JS-физики. Детекция — сторона
    /// представления; вердикт (остановить/урон/удалить) — ядро в точке
    /// применения фактов. Дебаунс на паре (тело, цель) делает JS.</summary>
    public CollisionFact RaiseCollision(CollisionFact fact)
    {
        fact.Seq = ++_collisionSeq;
        Collisions.Add(fact);
        return fact;
    }

    /// <summary>Одноразовая выдача фактов столкновений (порядок по Seq).</summary>
    public List<CollisionFact> DrainCollisions() { var list = new List<CollisionFact>(Collisions); Collisions.Clear(); return list; }

    /// <summary>Вердикт ядра по факту от JS-физики (этап 1 «живые пропы»).
    /// Детекция (порог скорости, дебаунс на паре тело-цель) — сторона JS; ядро
    /// валидирует цель (живой актор), проверяет порог скорости и капает урон
    /// (v1: 0 или 1 — баланс позже). Факт поднимается ЭХОМ (Seq, AppliedDamage)
    /// — журнал/мост видят то, что ядро реально применило. null — цель не
    /// найдена/мертва (факт не поднимается вовсе).</summary>
    public CollisionFact ApplyPropImpact(CollisionFact fact)
    {
        if (fact == null || fact.TargetKind != "actor" || fact.TargetActorId <= 0) return null;
        var a = Actors.FirstOrDefault(x => x.Id == fact.TargetActorId);
        if (a == null || a.IsDead) return null;
        fact.AppliedDamage = fact.Speed >= 1.5 && fact.DamageEstimate > 0 ? 1 : 0;
        if (fact.AppliedDamage > 0) a.TakeDamage(fact.AppliedDamage, new DamageMeta { El = "physical", Source = "prop", Name = "Импульс" });
        return RaiseCollision(fact);
    }
}

}
