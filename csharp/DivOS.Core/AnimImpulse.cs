// Импульсы анимации в Actor.Anim (Dictionary<string, object>).
// В коде часто пишут 1 (int); в interop нужен double для JS.
using System.Collections.Generic;

namespace DivOS.Core
{
    public static class AnimImpulse
    {
        public static double ReadDouble(Dictionary<string, object> anim, string key)
        {
            if (anim == null || !anim.TryGetValue(key, out var v) || v == null) return 0;
            if (v is double d) return d;
            if (v is float f) return f;
            if (v is int i) return i;
            if (v is long l) return l;
            if (v is byte b) return b;
            if (v is short s) return s;
            return double.TryParse(v.ToString(), out var x) ? x : 0;
        }
    }
}