// ============================================================
// DivOS — props: идентификаторы перемещаемых предметов
// Прямой перенос js/props.js без рефакторинга. Нужен World.cs.
// ============================================================

using System;
using System.Collections.Generic;

namespace DivOS.Core
{

public static class Props
{
    public static int EnsurePropId(World world, Cell cell)
    {
        if (cell.Oid <= 0) cell.Oid = world.NextPropId++;
        return cell.Oid;
    }

    public static bool IsMovableProp(Cell cell)
    {
        if (cell?.Tile == null) return false;
        return cell.Tile.Id == 4 || cell.Tile.Id == 5; // CRATE или BARREL
    }

    public static void TransferPropId(Cell from, Cell to)
    {
        if (from == null || to == null) return;
        to.Oid = from.Oid;
        from.Oid = 0;
    }
}
}
