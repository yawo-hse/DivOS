// ============================================================
// DivOS — снимок игрового состояния для отката хода (god-режим).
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
    public int RngSeed;
    public List<ActorSnap> Actors = new();
    public List<CellSnap> Cells = new();
    public HashSet<int> AliveActorIds = new();

    public class ActorSnap
    {
        public Actor Actor;
        public int X, Y;
        public double Mx, My; // непрерывная микро-позиция (уровень 2.1)
        public double Z;
        public int Hp, MaxHp, Mp, MaxMp, Ap;
        public int Facing;
        public bool IsDead;
        public bool Crouched;
        public Dictionary<string, StatusInstance> Statuses;
    }

    public class CellSnap
    {
        public int X, Y;
        public int Id;
        public int Hp;
        public List<Field> Fields;
        public int Oid;
        public bool Destroyed;
    }
}
}
