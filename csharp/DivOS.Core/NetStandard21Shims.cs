// Механические заглушки API, которых нет в netstandard2.1.
// Вызовы в игровой логике не меняются: Random.Shared и Enumerable.TakeLast
// появились только в .NET 6.

using System;
using System.Collections.Generic;

namespace DivOS.Core
{
    internal static class Random
    {
        internal static readonly System.Random Shared = new System.Random();
    }

    internal static class NetStandardLinq
    {
        internal static IEnumerable<T> TakeLast<T>(this IEnumerable<T> source, int count)
        {
            if (source == null) throw new ArgumentNullException(nameof(source));
            if (count <= 0) return Array.Empty<T>();

            var list = source as IList<T>;
            if (list != null)
            {
                int start = list.Count - count;
                if (start < 0) start = 0;
                var slice = new List<T>(list.Count - start);
                for (int i = start; i < list.Count; i++) slice.Add(list[i]);
                return slice;
            }

            var queue = new Queue<T>();
            foreach (var item in source)
            {
                if (queue.Count == count) queue.Dequeue();
                queue.Enqueue(item);
            }
            return queue;
        }
    }
}
