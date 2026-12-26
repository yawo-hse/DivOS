// ============================================================
// DivOS — устойчивая двоичная куча для Дейкстры (план «большие карты», шаг 4).
// netstandard2.1 / C# 9: PriorityQueue недоступен.
//
// Прежние очереди (Navigation.Dijkstra, World.ReachableMeters) — список с
// линейным поиском минимума: извлекается ПЕРВЫЙ по порядку вставки элемент
// с минимальным D (строгое «<»), RemoveAt сохраняет порядок. Это O(фронт²).
//
// Ключ кучи — (D, Seq), Seq — счётчик вставок. Минимум по такому ключу —
// ровно тот элемент, который выбрал бы линейный поиск: порядок извлечения
// совпадает бит-в-бит, включая равные D (а от него зависят zOf и выбор при
// допусках 1e-9). Поэтому результат Дейкстры не меняется вообще — не только
// «детерминирован», но и идентичен прежнему (паритет — StableMinHeapTests,
// DijkstraHeapParityTests). Tie-break по (Kx, Ky) дал бы иной, хоть и
// детерминированный, порядок и мог бы сдвинуть zOf на равных путях.
// ============================================================
using System.Collections.Generic;

namespace DivOS.Core
{
    public sealed class StableMinHeap<T>
    {
        struct Entry { public double D; public long Seq; public T Item; }

        readonly List<Entry> _a = new List<Entry>();
        long _seq;

        public int Count => _a.Count;

        static bool Less(in Entry x, in Entry y) => x.D < y.D || (x.D == y.D && x.Seq < y.Seq);

        public void Push(double d, T item)
        {
            _a.Add(new Entry { D = d, Seq = _seq++, Item = item });
            int i = _a.Count - 1;
            while (i > 0)
            {
                int p = (i - 1) >> 1;
                if (!Less(_a[i], _a[p])) break;
                var t = _a[i]; _a[i] = _a[p]; _a[p] = t;
                i = p;
            }
        }

        public T Pop(out double d)
        {
            var top = _a[0];
            int last = _a.Count - 1;
            _a[0] = _a[last];
            _a.RemoveAt(last);
            int n = _a.Count, i = 0;
            while (true)
            {
                int l = 2 * i + 1, r = l + 1, m = i;
                if (l < n && Less(_a[l], _a[m])) m = l;
                if (r < n && Less(_a[r], _a[m])) m = r;
                if (m == i) break;
                var t = _a[i]; _a[i] = _a[m]; _a[m] = t;
                i = m;
            }
            d = top.D;
            return top.Item;
        }
    }
}
