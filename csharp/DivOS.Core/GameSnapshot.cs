// ============================================================
// DivOS — снимок игрового состояния для отката хода (god-режим).
// Сохраняет позиции, HP, MP, AP, статусы всех актёров и клетки мира.
// Восстановление возвращает игру к состоянию на момент снимка.
// ============================================================
using System.Collections.Generic;

namespace DivOS.Core
{

public class GameSnapshot
{
    public int Turn;
    public string Weather;
    public string NextWeather;
    public int WindDx, WindDy;
    public List<ActorSnap> Actors = new();
    public List<CellSnap> Cells = new();
    public HashSet<int> AliveActorIds = new();

    public class ActorSnap
    {
        public Actor Actor;
        public int X, Y;
        public double Z;
        public int Hp, MaxHp, Mp, MaxMp, Ap;
        public int Facing;
        public bool IsDead;
        public Dictionary<string, StatusInstance> Statuses;
    }

    public class CellSnap
    {
        public int X, Y;
        public int Id;
        public int Hp;
        public Field Field;
        public int Oid;
        public bool Destroyed;
    }
}
}
