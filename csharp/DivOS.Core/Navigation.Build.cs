// ============================================================
// DivOS — навигация (partial): построение зоны хода (BuildZone)
// ============================================================
namespace DivOS.Core
{
    using System;
    using System.Collections.Generic;
    using System.Linq;

    public static partial class Navigation
    {
        /// <summary>Зона хода по метрам пути от точки стояния.
        /// disc=null — дискретизация мира (World.NavDisc).</summary>
        public static MicroZone BuildZone(World world, Actor self, double sfx, double sfy, double budget, NavDisc disc = null)
        {
            disc ??= world.NavDisc;
            var z = new MicroZone { Budget = budget, Cx = sfx, Cy = sfy, Disc = disc };
            int w = world.W, h = world.H;
            // Дейкстра с запасом Pad: нужно знать достижимость клеток в кольце
            // (budget, budget+Pad] — диски огибающей достают именно туда, и без
            // slack эти клетки казались бы «недостижимыми» дырками в открытом
            // поле. Cost — только узлы в пределах бюджета.
            var slack = Dijkstra(world, self, sfx, sfy, budget + Pad + 0.3, disc); // +0.3: узел решётки может быть на ~0.24 дальше клетки
            z.Cost = slack.Where(kv => kv.Value <= budget)
                .ToDictionary(kv => kv.Key, kv => kv.Value);
            z.R = budget + 0.72;

            // прыжковые клетки (Chebyshev 1..2, CanEnter('jump')) — как раньше
            for (int y = 0; y < h; y++)
            {
                for (int x = 0; x < w; x++)
                {
                    int d = Math.Max(Math.Abs(x - World.CellOfBoard(sfx)), Math.Abs(y - World.CellOfBoard(sfy)));
                    if (d < 1 || d > World.JUMP_REACH) continue;
                    if (!world.CanEnter(x, y, "jump")) continue;
                    z.JumpCells.Add((x, y));
                }
            }

            // Якорные клетки достижимых узлов + прыжковые — НЕ дырки.
            var anchors = new HashSet<(int X, int Y)>();
            foreach (var kv in slack) anchors.Add((disc.CellOf(kv.Key.Kx), disc.CellOf(kv.Key.Ky)));
            var jumpSet = new HashSet<(int X, int Y)>(z.JumpCells);
            // Квад/площадка лазания — только на клетках, куда клик реально
            // пускает: центр клетки накрыт диском зоны (budget − cost + Pad,
            // то же правило, что PointInZone/LandingRules) или клетка соседняя
            // герою (прямой клик DoClimb, hop == 1). Якоря slack (budget + Pad
            // + 0.3) давали 1–2 лишних квада за границей бюджета: клик по ним
            // отклонялся «Слишком далеко».
            bool gloves = Combat.HasStickyGloves(self);
            bool NearReachable(int x, int y)
            {
                if (Math.Max(Math.Abs(x - self.X), Math.Abs(y - self.Y)) <= 1) return true;
                foreach (var kv in z.Cost)
                {
                    double dx = x - disc.BoardOf(kv.Key.Kx);
                    double dy = y - disc.BoardOf(kv.Key.Ky);
                    double r = budget - kv.Value + Pad;
                    if (dx * dx + dy * dy < r * r) return true;
                }
                return false;
            }

            // Препятствия: стены/пустота/враги (герой — не дырка: он ходит внутри зоны)
            var holes = new List<ZoneHole>();
            int minX = Math.Max(0, (int)Math.Floor(sfx - budget - 1)), maxX = Math.Min(w - 1, (int)Math.Ceiling(sfx + budget + 1));
            int minY = Math.Max(0, (int)Math.Floor(sfy - budget - 1)), maxY = Math.Min(h - 1, (int)Math.Ceiling(sfy + budget + 1));
            bool circle = true;
            for (int by = minY; by <= maxY; by++) // полный скан: дырки нужны ВСЕ, выход по circle=false рано обрывал сбор
            {
                for (int bx = minX; bx <= maxX; bx++)
                {
                    var t = world.Get(bx, by);
                    var occ = world.ActorAt(bx, by);
                    bool blocked = t == null || !world.CanStand(bx, by, self) || (occ != null && !ReferenceEquals(occ, self));
                    // Центр тайла на поле — целое (bx, by): туда же cellPos ставит
                    // меш и центральный микро-узел. (bx+0.5, by+0.5) — угол тайла,
                    // из-за него вырез уезжал от модели на полклетки.
                    bool enemy = occ != null && !ReferenceEquals(occ, self);
                    double eu = PointDist(bx, by, sfx, sfy);
                    if (!blocked)
                    {
                        // Достижимая площадка лазания (этап B): дырка у основания
                        // (силуэт по ПОЗЕ тела — дырка следует за пропом), площадка
                        // наверху — как у прыжка (CanLand).
                        if (t.Tile != null && t.Tile.Solid == true && world.CanClimb(bx, by, gloves) && NearReachable(bx, by))
                        {
                            var pose = world.PropPoseOf(t.Oid);
                            holes.Add(pose != null ? ZoneHole.ForTileAt(t.Tile, pose.Fx, pose.Fy) : ZoneHole.ForCell(t, bx, by, false, false));
                            // Площадка — тоже по позе: дырка и площадка следуют за телом.
                            z.LandingPads.Add(pose != null ? ZoneHole.ForPlatformAt(t.Tile, pose.Fx, pose.Fy) : ZoneHole.ForPlatform(t.Tile, bx, by));
                            z.ClimbCells.Add((bx, by));
                            if (eu <= budget + 1.2) circle = false;
                            continue;
                        }
                        // Недостижимая (за стеной/за врагом) клетка ПОБЛИЗОСТИ —
                        // тоже дырка: иначе диски зоны «протекают» сквозь стены
                        // (клетки за стеной: евклид мал, пути нет). Клетки просто
                        // ЗА БЮДЖЕТОМ в открытом направлении дыркой не станут —
                        // дуга бюджета остаётся гладкой.
                        bool reachable = anchors.Contains((bx, by)) || jumpSet.Contains((bx, by));
                        // Порог = budget+Pad: диски огибающей достают максимум до
                        // budget+Pad (путь ≥ евклида), дальше клетка в любом
                        // случае вне зоны — дырка не нужна (иначе в открытом
                        // поле дальние клетки ложно ломали круг).
                        if (!reachable && eu <= budget + Pad)
                        {
                            holes.Add(ZoneHole.ForCell(t, bx, by, false, true));
                            circle = false;
                        }
                        continue;
                    }
                    // UI-001: враг — дырка-диск в ТОЧКЕ тела (World.PointOccupiedAt
                    // запрещает посадку именно там), а не в центре его клетки.
                    bool hostile = enemy && (self == null || !occ.IsFriendlyTo(self));
                    holes.Add(hostile ? ZoneHole.Circle(occ.PosFx, occ.PosFy, World.PointOccR) : ZoneHole.ForCell(t, bx, by, enemy, false));
                    if (eu <= budget + 1.2) circle = false;
                }
            }

            // Сага этап 1b: дырки крупных осевших обломков (правило = визуал).
            // Обломок НЕ в клетках — дырка в ТОЧКЕ тела: в высотном домене
            // старта (иначе крыша над обломком ложно вырезалась бы дыркой на
            // полу) и в радиусе зоны. Радиус = тело (не меньше 0.3 — мельче
            // шумовая петля, отсечётся фильтром контура). ДО circle-раннего
            // return: круг-зона с обломком обязана стать poly с дыркой.
            double startZ = world.GroundZ(sfx, sfy);
            foreach (var d in world.DebrisPoses)
            {
                if (d.Half < World.DebrisOccMinHalf) continue;
                // Порог = тот же, что в DebrisBlocks (шаговый домен): дырка
                // только если обломок блокирует УРОВЕНЬ СТАРТА — обломок на
                // крыше не вырезает пол под собой (правило = визуал бит-в-бит).
                if (Math.Abs((d.Roof - d.Half) - startZ) > World.PointOccZ + 1e-6) continue;
                double dist = PointDist(d.Fx, d.Fy, sfx, sfy);
                if (dist > budget + Pad + d.Half + 0.5) continue;
                holes.Add(ZoneHole.Circle(d.Fx, d.Fy, Math.Max(d.Half, 0.3)));
                circle = false;
            }

            // Режим circle в клиенте — кольцо с translate в (Cx,Cy), не контур карты.
            // С ящика/стены или при дробной микро-позиции вся подсветка «плывёт».
            var heroTile = world.Get(self.X, self.Y);
            if (heroTile?.Tile?.Solid == true) circle = false;
            else if (!world.CanWalk(self.X, self.Y)) circle = false;
            else if (self.Z > Scale.FLOOR_TOP_M + 0.12) circle = false;
            else if (Math.Abs(sfx - self.X) > 0.05 || Math.Abs(sfy - self.Y) > 0.05) circle = false;
            else if (z.ClimbCells.Count > 0) circle = false;

            if (circle)
            {
                // Открытая площадка: чистая окружность (правило = евклид от точки стояния)
                z.Type = "circle";
                z.Cx = self.X;
                z.Cy = self.Y;
                z.Disks.Add((sfx, sfy, budget + Pad));
                return z;
            }

            z.Type = "poly";
            foreach (var kv in z.Cost)
            {
                double bx = disc.BoardOf(kv.Key.Kx), by = disc.BoardOf(kv.Key.Ky);
                z.Disks.Add((bx, by, budget - kv.Value + Pad));
            }
            // Прыжковые клетки дают только площадки (LandingPads) — НЕ круги
            // поля ходьбы (решение юзера 2026-12-25): круг r=Pad на каждой
            // прыжковой клетке пола при малом бюджете (slow) торчал за круги
            // пути — пешком дальше бюджета. Прыжок — режим J.
            foreach (var j in z.JumpCells)
            {
                var jt = world.Get(j.X, j.Y);
                if (jt?.Tile != null && jt.Tile.Jumpable)
                    z.LandingPads.Add(ZoneHole.ForPlatform(jt.Tile, j.X, j.Y));
            }
            z.Holes = holes;
            return z;
        }
    }
}
