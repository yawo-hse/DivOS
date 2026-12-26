// =============================================================
// Куча в Дейкстре (план «большие карты», шаг 4; StableMinHeap.cs).
// Эталон — ДОСЛОВНЫЕ копии прежних реализаций с линейной очередью
// (Navigation.Dijkstra, World.ReachableMeters до шага 4). Новая версия
// обязана совпадать бит-в-бит: те же ключи, те же double (==, не Near).
// Сценарии: starter 20×14 (рельеф, пропы, враги — для каждого актёра),
// синтетика 48×32 open/wall со врагами, обе решётки, бюджеты от хода
// до «вся карта» (широкий фронт, много равных D).
// =============================================================
using System.Diagnostics;
using DivOS.Core;
using Xunit;
using static DivOS.Core.Navigation;

namespace DivOS.Core.Tests;

public class DijkstraHeapParityTests
{
    // ---- эталон: Navigation.Dijkstra до шага 4 (линейный поиск минимума) ----
    static Dictionary<(int Kx, int Ky), double> RefLinearDijkstra(World world, Actor self, double sfx, double sfy, double budget, NavDisc disc)
    {
        var cost = new Dictionary<(int Kx, int Ky), double>();
        var zOf = new Dictionary<(int Kx, int Ky), double>();
        int w = world.W, h = world.H;
        var (skx, sky) = disc.NearestNode(sfx, sfy, w, h);
        cost[(skx, sky)] = 0;
        zOf[(skx, sky)] = world.GroundZ(disc.BoardOf(skx), disc.BoardOf(sky));
        var queue = new List<(double D, int Kx, int Ky)> { (0, skx, sky) };
        while (queue.Count > 0)
        {
            int bi = 0;
            for (int i = 1; i < queue.Count; i++) if (queue[i].D < queue[bi].D) bi = i;
            var cur = queue[bi];
            queue.RemoveAt(bi);
            if (cur.D > cost[(cur.Kx, cur.Ky)] + 1e-9) continue;
            for (int dky = -1; dky <= 1; dky++)
            {
                for (int dkx = -1; dkx <= 1; dkx++)
                {
                    if (dkx == 0 && dky == 0) continue;
                    int nkx = cur.Kx + dkx, nky = cur.Ky + dky;
                    // Единая сетка (2026-12-25): узлы тайлов 0..size−1 = доски [−½, size−½)
                    // — эталон следует за ядром осознанно (был [0, size·N−1] под floor-сетку).
                    if (nkx < disc.KMin || nky < disc.KMin || nkx > disc.KMax(w) || nky > disc.KMax(h)) continue;
                    if (!disc.NodeOpen(world, nkx, nky, self)) continue;
                    if (dkx != 0 && dky != 0)
                    {
                        if (!disc.NodeOpen(world, cur.Kx + dkx, cur.Ky, self) || !disc.NodeOpen(world, cur.Kx, cur.Ky + dky, self)) continue;
                    }
                    double nz = world.GroundZ(disc.BoardOf(nkx), disc.BoardOf(nky));
                    if (Math.Abs(nz - zOf[(cur.Kx, cur.Ky)]) > ClimbDomainMax(self) + 1e-6) continue;
                    double nd = cur.D + disc.EdgeMeters(dkx != 0 && dky != 0);
                    if (nd > budget + 1e-9) continue;
                    if (!cost.TryGetValue((nkx, nky), out var old) || nd < old - 1e-9)
                    {
                        cost[(nkx, nky)] = nd;
                        zOf[(nkx, nky)] = nz;
                        queue.Add((nd, nkx, nky));
                    }
                }
            }
        }
        return cost;
    }

    // ---- эталон: World.ReachableMeters до шага 4 ----
    static Dictionary<(int X, int Y), double> RefLinearReachable(World world, int sx, int sy, double maxMeters, Actor self)
    {
        var dist = new Dictionary<(int X, int Y), double>();
        if (world.Get(sx, sy) == null || maxMeters <= 0) return dist;
        dist[(sx, sy)] = 0;
        var pq = new List<(int X, int Y, double D)> { (sx, sy, 0) };
        while (pq.Count > 0)
        {
            int bi = 0;
            for (int i = 1; i < pq.Count; i++) if (pq[i].D < pq[bi].D) bi = i;
            var cur = pq[bi]; pq.RemoveAt(bi);
            if (cur.D > dist[(cur.X, cur.Y)] + 1e-9) continue;
            foreach (var n in world.WalkableNeighbors(cur.X, cur.Y, self))
            {
                double nd = cur.D + Math.Sqrt(Math.Pow(n.X - cur.X, 2) + Math.Pow(n.Y - cur.Y, 2));
                if (nd > maxMeters + 1e-9) continue;
                if (!dist.TryGetValue((n.X, n.Y), out var old) || nd < old - 1e-9) { dist[(n.X, n.Y)] = nd; pq.Add((n.X, n.Y, nd)); }
            }
        }
        return dist;
    }

    static void AssertSame<TK>(Dictionary<TK, double> exp, Dictionary<TK, double> got, string what)
    {
        Assert.True(exp.Count == got.Count, $"{what}: узлов {got.Count} ≠ эталон {exp.Count}");
        foreach (var kv in exp)
        {
            Assert.True(got.TryGetValue(kv.Key, out var v), $"{what}: нет узла {kv.Key}");
            Assert.True(v == kv.Value, $"{what}: {kv.Key} {v:R} ≠ эталон {kv.Value:R}"); // бит-в-бит
        }
    }

    static GameLoop Starter()
    {
        var g = new GameLoop(new NoopUi(), new NoopAudio(), delay: _ => Task.CompletedTask);
        g.StartGame("warrior", new GameOptions());
        return g;
    }

    static readonly double[] Budgets = { 1.5, 4, 6.5, 12, 40 };

    static int CheckWorld(GameLoop g, string name, int maxActors = int.MaxValue)
    {
        var w = g.World;
        int checks = 0;
        foreach (var self in w.AllActors().Where(a => !a.IsDead).Take(maxActors).ToList())
        {
            var (sx, sy) = self.StandingBoard();
            foreach (var disc in NavDisc.All)
                foreach (var b in Budgets.Append(self.MovePerAp + Pad + 0.3))
                {
                    AssertSame(RefLinearDijkstra(w, self, sx, sy, b, disc), Navigation.Dijkstra(w, self, sx, sy, b, disc),
                        $"{name} {self.Team}@({sx:F2},{sy:F2}) {disc.Id} budget={b}");
                    checks++;
                }
            foreach (var b in Budgets)
            {
                AssertSame(RefLinearReachable(w, self.X, self.Y, b, self), w.ReachableMeters(self.X, self.Y, b, self),
                    $"{name} ReachableMeters {self.Team}@({self.X},{self.Y}) budget={b}");
                checks++;
            }
        }
        return checks;
    }

    [Fact]
    public void Heap_Equals_Linear_On_Starter_20x14_Bit_For_Bit()
    {
        var g = Starter();
        Assert.Equal(20, g.World.W); Assert.Equal(14, g.World.H);
        Assert.True(CheckWorld(g, "starter") > 50);
    }

    [Fact]
    public void Heap_Equals_Linear_On_Synthetic_48x32_Bit_For_Bit()
    {
        CheckWorld(ScaleBaselineTests.Synthetic(48, 32, wall: false, enemies: 4), "open48", maxActors: 3);
        CheckWorld(ScaleBaselineTests.Synthetic(48, 32, wall: true, enemies: 12), "wall48", maxActors: 4);
    }

    [Fact]
    public void Zone_Equals_Linear_Cost_For_Hero()
    {
        // BuildZone (то, что видит игрок) — Cost из кучи ≡ эталону в пределах бюджета.
        var g = Starter(); var w = g.World; var hero = g.Hero;
        var (sx, sy) = hero.StandingBoard();
        var zone = Navigation.BuildZone(w, hero, sx, sy, hero.MovePerAp, withLoops: false);
        var exp = RefLinearDijkstra(w, hero, sx, sy, hero.MovePerAp + Pad + 0.3, w.NavDisc)
            .Where(kv => kv.Value <= hero.MovePerAp).ToDictionary(kv => kv.Key, kv => kv.Value);
        AssertSame(exp, zone.Cost, "BuildZone.Cost");
    }

    [Fact]
    public void Info_Large_Budget_Timing_48x32()
    {
        // Информационно (не гейт): широкий фронт — бюджет «вся карта».
        foreach (var wall in new[] { false, true })
        {
            var g = ScaleBaselineTests.Synthetic(48, 32, wall, enemies: 0);
            var w = g.World; var hero = g.Hero; var (sx, sy) = hero.StandingBoard();
            var disc = w.NavDisc;
            RefLinearDijkstra(w, hero, sx, sy, 40, disc); Navigation.Dijkstra(w, hero, sx, sy, 40, disc); // прогрев
            var sw = Stopwatch.StartNew();
            var a = RefLinearDijkstra(w, hero, sx, sy, 40, disc);
            double linMs = sw.Elapsed.TotalMilliseconds;
            sw.Restart();
            var b = Navigation.Dijkstra(w, hero, sx, sy, 40, disc);
            double heapMs = sw.Elapsed.TotalMilliseconds;
            AssertSame(a, b, "timing");
            sw.Restart();
            Navigation.Dijkstra(w, hero, sx, sy, hero.MovePerAp + Pad + 0.3, disc);
            double zoneMs = sw.Elapsed.TotalMilliseconds;
            Console.WriteLine($"::notice::dijkstra 48x32 {(wall ? "wall" : "open")} budget=40м nodes={b.Count}: linear≈{linMs:F1}ms heap≈{heapMs:F1}ms; бюджет хода≈{zoneMs:F2}ms");
        }
    }
}

public class StableMinHeapTests
{
    [Fact]
    public void Pop_Order_Equals_Linear_First_Minimum_With_Ties()
    {
        var rnd = new Random(12345);
        var heap = new StableMinHeap<int>();
        var list = new List<(double D, int Id)>();
        int id = 0;
        for (int step = 0; step < 5000; step++)
        {
            if (list.Count == 0 || rnd.NextDouble() < 0.55)
            {
                double d = rnd.Next(0, 20) * 0.25; // много равных D
                heap.Push(d, id); list.Add((d, id)); id++;
            }
            else
            {
                int bi = 0;
                for (int i = 1; i < list.Count; i++) if (list[i].D < list[bi].D) bi = i;
                var exp = list[bi]; list.RemoveAt(bi);
                int got = heap.Pop(out double gd);
                Assert.Equal(exp.Id, got);
                Assert.Equal(exp.D, gd);
            }
            Assert.Equal(list.Count, heap.Count);
        }
    }

    [Fact]
    public void Navigation_Uses_Heap_Not_Linear_Scan()
    {
        // Гвард: линейный поиск минимума не возвращается в Core.
        string root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../DivOS.Core"));
        foreach (var f in new[] { "Navigation.cs", "World.cs" })
        {
            var src = File.ReadAllText(Path.Combine(root, f));
            Assert.DoesNotContain(".D < queue[bi].D", src);
            Assert.DoesNotContain(".D < pq[bi].D", src);
        }
    }
}
