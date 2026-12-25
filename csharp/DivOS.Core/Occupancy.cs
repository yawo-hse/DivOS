// ============================================================
// DivOS — ленивый индекс занятости клеток (план «большие карты», шаг 3).
// ActorAt/ActorsAt раньше — линейный перебор World.Actors на КАЖДЫЙ вызов
// (~1.2–1.3 тыс. вызовов на одно построение зоны хода, ScaleBaselineTests).
// Теперь: индекс клетка → актёры (в порядке World.Actors — семантика
// «первый живой в списке» сохранена) перестраивается за O(A) при первом
// запросе после изменения занятости.
//
// Изменение занятости = смена эпохи OccupancyEpoch. Её двигают ВСЕ пути:
//  • смена клетки актёра (Actor: единственная запись позиции _fx/_fy);
//  • смена Actor.IsDead;
//  • любая мутация World.Actors (ActorList ниже).
// Эпоха глобальная (не на мир): актёр может быть в списке мира без
// Actor.World; лишняя перестройка чужого индекса дешевле пропуска.
// Страховка: World.VerifyOccupancyIndex (включён во всём xUnit-прогоне,
// OccupancyVerifyInit) сверяет КАЖДЫЙ ответ индекса с перебором.
// ============================================================

using System;
using System.Collections.Generic;
using System.Threading;

namespace DivOS.Core
{

/// <summary>Глобальная эпоха занятости: растёт при любом изменении «кто в какой клетке».</summary>
public static class OccupancyEpoch
{
    static long _value;
    public static long Value => Interlocked.Read(ref _value);
    public static void Touch() { Interlocked.Increment(ref _value); }
}

/// <summary>
/// Список актёров мира: тот же List&lt;Actor&gt; (все вызовы через World.Actors
/// компилируются как раньше), но каждая мутация двигает OccupancyEpoch.
/// Перекрыты (new) все мутаторы List; мутация через ссылку базового типа
/// List&lt;Actor&gt; обошла бы перекрытие — поэтому индекс дополнительно
/// сверяет Count (страховка) и в тестах сверяется с перебором.
/// </summary>
public sealed class ActorList : List<Actor>
{
    public new void Add(Actor a) { base.Add(a); OccupancyEpoch.Touch(); }
    public new void AddRange(IEnumerable<Actor> items) { base.AddRange(items); OccupancyEpoch.Touch(); }
    public new void Insert(int index, Actor a) { base.Insert(index, a); OccupancyEpoch.Touch(); }
    public new void InsertRange(int index, IEnumerable<Actor> items) { base.InsertRange(index, items); OccupancyEpoch.Touch(); }
    public new bool Remove(Actor a) { bool r = base.Remove(a); if (r) OccupancyEpoch.Touch(); return r; }
    public new void RemoveAt(int index) { base.RemoveAt(index); OccupancyEpoch.Touch(); }
    public new int RemoveAll(Predicate<Actor> match) { int n = base.RemoveAll(match); if (n > 0) OccupancyEpoch.Touch(); return n; }
    public new void RemoveRange(int index, int count) { base.RemoveRange(index, count); OccupancyEpoch.Touch(); }
    public new void Clear() { base.Clear(); OccupancyEpoch.Touch(); }
    public new void Reverse() { base.Reverse(); OccupancyEpoch.Touch(); }
    public new void Sort() { base.Sort(); OccupancyEpoch.Touch(); }
    public new void Sort(Comparison<Actor> c) { base.Sort(c); OccupancyEpoch.Touch(); }
    public new void Sort(IComparer<Actor> c) { base.Sort(c); OccupancyEpoch.Touch(); }
    public new Actor this[int index]
    {
        get => base[index];
        set { base[index] = value; OccupancyEpoch.Touch(); }
    }
}
}
