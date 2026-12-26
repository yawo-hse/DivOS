// =============================================================
// LandingRules — единая точка правила «можно ли сесть в (fx, fy)» для
// пешей посадки по клику на плоской карте (зона хода MicroZone).
//
// Что здесь:
//   • Check(zone, px, py, world, self) → LandReject — тот же набор условий,
//     что был в MicroZone.CanLand (вариант B nav-refactor-plan.md: поле зоны
//     + поверхность + Z-домен + обломки + тело актёра), но с ПРИЧИНОЙ отказа.
//     Вердикт Ok ⇔ все условия выполнены — поведение не меняется; порядок
//     проверок влияет только на причину (самая конкретная — первой).
//   • BodyFree(world, px, py, self) — единственная формулировка инварианта
//     «точка не в теле другого живого актёра» (враг: диск 0.35 на его высоте,
//     союзник: клетка). Её же используют проверка в ядре (Actor.CommitBoard —
//     страховка для отбрасывания/слэма/телепортов, без зоны), DoMove и узлы
//     навигационной решётки.
//   • Toast(LandReject) — текст для UI.
//   • TryLand / TryLandToast — обёртки для вызывающих (Combat): bool + причина / тост.
//
// Чего здесь НЕТ: карты с рельефом (PlatformZone/ClickMoveTerrain), прыжок
// (DoJump: зона прыжка и площадки), лазание (DoClimb) — у них свои правила.
// Pad/HoleR/бюджет АП/путь A* не трогаются.
// =============================================================

using System;

namespace DivOS.Core
{
    /// <summary>Причина отказа в пешей посадке (Ok — посадка разрешена).</summary>
    public enum LandReject
    {
        Ok,
        /// <summary>Точка вне поля зоны хода (дальше бюджета или в дырке).</summary>
        OutOfZone,
        /// <summary>Точка за краем карты.</summary>
        NoCell,
        /// <summary>Под точкой нет поверхности (тело осевшего пропа ушло с неё).</summary>
        NoSurface,
        /// <summary>На клетку нельзя встать (стена/непроходимый тайл).</summary>
        CannotStand,
        /// <summary>Другой уровень высоты — вне домена ходьбы (прыжок/лазание).</summary>
        OtherLevel,
        /// <summary>Точку занимает крупный обломок.</summary>
        Debris,
        /// <summary>Точка в теле другого актёра.</summary>
        Occupied,
        /// <summary>Нет клеточного маршрута для анимации шага.</summary>
        NoPath,
        /// <summary>Актёр уже стоит в этой точке.</summary>
        SamePoint,
    }

    public static class LandingRules
    {
        /// <summary>
        /// Пешая посадка в точку (px, py) по зоне хода. Без мира — только поле
        /// зоны (как прежний CanLand). Порядок — от самой конкретной причины:
        /// клик в тело врага говорит «занято», а не «далеко» (дырка зоны
        /// вокруг врага шире его диска).
        /// </summary>
        public static LandReject Check(Navigation.MicroZone zone, double px, double py, World world, Actor self)
        {
            bool inZone = zone.PointInZone(px, py);
            if (world == null) return inZone ? LandReject.Ok : LandReject.OutOfZone;
            int cx = World.CellOfBoard(px), cy = World.CellOfBoard(py);
            if (world.Get(cx, cy) == null) return LandReject.NoCell;
            double z = world.GroundZ(px, py);
            if (!BodyFree(world, px, py, self)) return LandReject.Occupied;
            if (world.DebrisBlocks(px, py, z)) return LandReject.Debris; // сага 1b: крупный обломок
            if (world.PropBodyBlocksPoint(px, py)) return LandReject.NoSurface;
            if (!world.CanStand(cx, cy, self)) return LandReject.CannotStand;
            double myZ = world.GroundZ(self.PosFx, self.PosFy);
            if (Math.Abs(z - myZ) > Navigation.ClimbDomainMax(self) + 1e-6) return LandReject.OtherLevel;
            if (!inZone) return LandReject.OutOfZone;
            return LandReject.Ok;
        }

        /// <summary>API из постановки PR1: true ⇔ посадка разрешена; reason — причина.</summary>
        public static bool TryLand(World world, Actor self, double fx, double fy, Navigation.MicroZone zone, out LandReject reason)
        {
            reason = Check(zone, fx, fy, world, self);
            return reason == LandReject.Ok;
        }

        /// <summary>TryLand + тост причины отказа в ui (ui может быть null).</summary>
        public static bool TryLandToast(World world, Actor self, double fx, double fy, Navigation.MicroZone zone, IUi ui)
        {
            if (TryLand(world, self, fx, fy, zone, out var reason)) return true;
            ui?.Toast(Toast(reason));
            return false;
        }

        /// <summary>Точка не в теле другого живого актёра (на высоте поверхности в точке).</summary>
        public static bool BodyFree(World world, double px, double py, Actor self)
        {
            return !world.PointOccupied(px, py, world.GroundZ(px, py), self);
        }

        /// <summary>Текст тоста для причины; для Ok — null.</summary>
        public static string Toast(LandReject r)
        {
            switch (r)
            {
                case LandReject.Ok: return null;
                case LandReject.OutOfZone: return "Слишком далеко";
                case LandReject.NoCell: return "За краем карты";
                case LandReject.NoSurface: return "Здесь не на что встать";
                case LandReject.CannotStand: return "Сюда не встать";
                case LandReject.OtherLevel: return "Другой уровень — нужен прыжок или лазание";
                case LandReject.Debris: return "Мешает обломок";
                case LandReject.Occupied: return "Клетка занята";
                case LandReject.NoPath: return "Нет пути";
                case LandReject.SamePoint: return "Уже на этом месте";
                default: return "Сюда нельзя";
            }
        }
    }
}
