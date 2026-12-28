// ============================================================
// DivOS — мир (partial): навигация, кеш зон, Дейкстра, A*
// ============================================================
using System;
using System.Linq;
using System.Collections.Generic;
using static DivOS.Core.Config;

namespace DivOS.Core
{

public partial class World
{

    // Зона хода в метрах пути (2.2): Дейкстра, вес ребра = евклид между
    // центрами клеток; враги/стены обходятся (WalkableNeighbors не пускает).
    public Dictionary<(int X, int Y), double> ReachableMeters(int sx, int sy, double maxMeters, Actor self = null)
    {
        var dist = new Dictionary<(int X, int Y), double>();
        if (Get(sx, sy) == null || maxMeters <= 0) return dist;
        dist[(sx, sy)] = 0;
        var pq = new StableMinHeap<(int X, int Y)>(); // порядок как у линейной очереди (StableMinHeap.cs)
        pq.Push(0, (sx, sy));
        while (pq.Count > 0)
        {
            var (cX, cY) = pq.Pop(out double cD);
            var cur = (X: cX, Y: cY, D: cD);
            if (cur.D > dist[(cur.X, cur.Y)] + 1e-9) continue;
            foreach (var n in WalkableNeighbors(cur.X, cur.Y, self))
            {
                double nd = cur.D + Math.Sqrt(Math.Pow(n.X - cur.X, 2) + Math.Pow(n.Y - cur.Y, 2));
                if (nd > maxMeters + 1e-9) continue;
                if (!dist.TryGetValue((n.X, n.Y), out var old) || nd < old - 1e-9) { dist[(n.X, n.Y)] = nd; pq.Push(nd, (n.X, n.Y)); }
            }
        }
        return dist;
    }

    // Зона хода уровня 3.0: микро-граф 3×3, метры пути от ТОЧКИ СТОЯНИЯ.
    // Единый источник правила и визуала (Navigation.BuildZone): диски +
    // контур-полигон. Клеточная MoveZone ниже — заморожена (совместимость).
    //
    // КЕШ (шаг 2 плана docs/nav-refactor-plan.md — фикс зависания): построение
    // контура — растр ~40k ячеек × ~750 дисков (десятки миллионов exp) — раньше
    // пересчитывался на КАЖДЫЙ Refresh (UiInterop.BuildState) и на каждый клик,
    // блокируя основной поток браузера (Blazor WASM живёт на нём же): кадровый
    // цикл голодал — анимации схлопывались («телепорт»), страница «зависала».
    // Теперь зона живёт в кеш-словаре до первой мутации мира (движение любого
    // актёра, спавн/смерть, разрушение тайла) и строится один раз на позицию.
    // Контур — ЛЕНИВЫЙ: клики (CanLand) обходятся дисками, растр собирается
    // только когда снапшот реально рисует зону, и то один раз на позицию.

    /// <summary>Счётчик мутаций, влияющих на навигацию. Растёт при смене
    /// позиций/состава актёров и проходимости тайлов.</summary>
    public int NavVersion { get; private set; } = 1;

    public void BumpNavVersion() { NavVersion++; _zoneCache.Clear(); JumpReach.Clear(this); }

    /// <summary>Мутация навигации у клетки: зона + локальный сброс кеша прыжков.</summary>
    public void BumpNavVersion(int nearCellX, int nearCellY)
    {
        NavVersion++;
        _zoneCache.Clear();
        JumpReach.InvalidateNear(this, nearCellX, nearCellY);
    }

    public void BumpNavVersionMove(int fromCellX, int fromCellY, int toCellX, int toCellY)
    {
        NavVersion++;
        _zoneCache.Clear();
        JumpReach.InvalidateNear(this, fromCellX, fromCellY);
        if (fromCellX != toCellX || fromCellY != toCellY)
            JumpReach.InvalidateNear(this, toCellX, toCellY);
    }

    /// <summary>Дискретизация навигации (шаг 3, уровень 2 ТЗ
    /// docs/task-meters-primary.md): решётка узлов зоны/пути. По умолчанию
    /// микро-сетка 3×3; переключение — SetNavDisc (инвалидация кеша зон).</summary>
    public Navigation.NavDisc NavDisc { get; private set; } = Navigation.NavDisc.Micro333;

    /// <summary>Смена дискретизации навигации: зона хода и кеш перестраиваются
    /// (BumpNavVersion), правила и клеточная семантика не меняются.</summary>
    public void SetNavDisc(Navigation.NavDisc disc)
    {
        if (disc == null || ReferenceEquals(disc, NavDisc)) return;
        NavDisc = disc;
        BumpNavVersion();
    }

    readonly Dictionary<(int actorId, double sfx, double sfy, double budget, string discId, int stand, int zCm), Navigation.MicroZone> _zoneCache
        = new Dictionary<(int, double, double, double, string, int, int), Navigation.MicroZone>();

    public Navigation.MicroZone MoveZoneMicro(double sfx, double sfy, double budget, Actor self)
    {
        int stand = (self != null && CanWalk(self.X, self.Y)) ? 0 : 1;
        var key = (self?.Id ?? 0, sfx, sfy, budget, NavDisc.Id, stand, (int)Math.Round(self?.Z * 100 ?? 0));
        if (_zoneCache.TryGetValue(key, out var cached)) return cached;
        var z = Navigation.BuildZone(this, self, sfx, sfy, budget, disc: NavDisc);
        // Дефенс-кеп: ключи включают дробную позицию актора — между мутациями
        // навигации их может накопиться много (WASM-память конечна, ~2 ГБ).
        if (_zoneCache.Count > 96) _zoneCache.Clear();
        _zoneCache[key] = z;
        return z;
    }

    // Круг (препятствий нет; правило = евклид от точки стояния) или клетки
    // (правило = поле дисков). ДИСКИ — общий источник правила и визуала
    // (bridge.js рисует их контур): правило = визуал бит-в-бит.
    public (string Type, double Cx, double Cy, double R, Dictionary<(int X, int Y), double> Dist, List<(double X, double Y, double R)> Disks) MoveZone(int sx, int sy, double budget, double sfx, double sfy)
    {
        var dist = ReachableMeters(sx, sy, budget);
        bool circle = true;
        int rad = (int)Math.Ceiling(budget + 1);
        for (int dy = -rad; dy <= rad && circle; dy++)
            for (int dx = -rad; dx <= rad; dx++)
            {
                if (Math.Sqrt(dx * (double)dx + dy * (double)dy) > budget + 1e-9) continue;
                if (dx == 0 && dy == 0) continue;
                int x = sx + dx, y = sy + dy;
                var t = Get(x, y);
                if (t == null || !CanStand(x, y) || ActorsAt(x, y).Count > 0 || !dist.ContainsKey((x, y))) { circle = false; break; }
            }
        const double PAD = 0.85;
        var disks = new List<(double X, double Y, double R)>();
        // БАЗИС ПРАВИЛА: клетка точки = CellOfBoard(bx) — тайл [x−½, x+½) → центры (x).
        foreach (var kv in dist) disks.Add((kv.Key.X, kv.Key.Y, budget - kv.Value + PAD));
        for (int y = 0; y < H; y++)
            for (int x = 0; x < W; x++)
            {
                int d = Math.Max(Math.Abs(x - sx), Math.Abs(y - sy));
                if (d < 1 || d > JUMP_REACH) continue;
                if (!CanEnter(x, y, "jump")) continue;
                disks.Add((x, y, PAD));
            }
        return (circle ? "circle" : "cells", sfx, sfy, circle ? budget + 0.72 : 0, dist, disks);
    }

    public List<Point> Reachable(int x, int y, int maxSteps)
    {
        var result = new List<Point>(); if (maxSteps <= 0) return result;
        var seen = new HashSet<string> { $"{x},{y}" }; var queue = new Queue<(int x, int y, int d)>(); queue.Enqueue((x, y, 0));
        while (queue.Count > 0) { var cur = queue.Dequeue(); if (cur.d > 0) result.Add(new Point(cur.x, cur.y)); if (cur.d >= maxSteps) continue; foreach (var n in WalkableNeighbors(cur.x, cur.y)) { string k = $"{n.X},{n.Y}"; if (seen.Contains(k)) continue; seen.Add(k); queue.Enqueue((n.X, n.Y, cur.d + 1)); } }
        return result;
    }

    public List<Point> FindPath(int sx, int sy, int tx, int ty, Actor mover = null)
    {
        if (!CanStand(tx, ty, mover)) return null;
        int key(int x, int y) => x * 100 + y;
        var open = new Dictionary<int, (int x, int y)>(); var came = new Dictionary<int, (int x, int y)>(); var g = new Dictionary<int, int>();
        open[key(sx, sy)] = (sx, sy); g[key(sx, sy)] = 0; var heap = new List<(int x, int y, int f)> { (sx, sy, 0) };
        while (heap.Count > 0)
        {
            heap.Sort((a, b) => a.f.CompareTo(b.f)); var cur = heap[0]; heap.RemoveAt(0);
            if (cur.x == tx && cur.y == ty) { var path = new List<Point> { new Point(tx, ty) }; int k = key(cur.x, cur.y); while (came.ContainsKey(k)) { var prev = came[k]; path.Insert(0, new Point(prev.x, prev.y)); k = key(prev.x, prev.y); } return path; }
            var neighbors = WalkableNeighbors(cur.x, cur.y, mover); int adx = Math.Abs(cur.x - tx); int ady = Math.Abs(cur.y - ty); bool beside = Math.Max(adx, ady) == 1;
            bool cornerOpen = adx != 1 || ady != 1 || (CanStand(cur.x + (tx - cur.x), cur.y, mover) && ActorAt(cur.x + (tx - cur.x), cur.y) == null && CanStand(cur.x, cur.y + (ty - cur.y), mover) && ActorAt(cur.x, cur.y + (ty - cur.y)) == null);
            if (CanStand(tx, ty, mover) && beside && cornerOpen) neighbors.Add(new Point(tx, ty));
            foreach (var n in neighbors) { int nk = key(n.X, n.Y); int tent = (g.GetValueOrDefault(key(cur.x, cur.y), 999)) + 1; if (tent < g.GetValueOrDefault(nk, 99999)) { g[nk] = tent; came[nk] = (cur.x, cur.y); int h = Math.Max(Math.Abs(n.X - tx), Math.Abs(n.Y - ty)); heap.Add((n.X, n.Y, tent + h)); } }
            if (heap.Count > 4000) break;
        }
        return null;
    }
}

}
