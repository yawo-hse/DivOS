using System.Reflection;

namespace DivOS.Web;

/// <summary>
/// Публичный номер сборки: <c>m{N}</c> — номер PR, смерженного в main (ставит CI).
/// Локально — <c>dev</c>. Идёт в cache-bust bridge.js и сверку с build.json на Pages.
/// </summary>
public static class WebBuild
{
    public static string Id { get; } = ReadId();

    /// <summary>Тот же идентификатор для UI («сборка m111»).</summary>
    public static string Label => Id;

    static string ReadId()
    {
        var v = typeof(WebBuild).Assembly
            .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        if (string.IsNullOrEmpty(v)) return "dev";
        var plus = v.IndexOf('+');
        if (plus >= 0 && plus < v.Length - 1)
        {
            var tail = v[(plus + 1)..].Trim();
            return tail.Length > 12 ? tail[..12] : tail;
        }
        return "dev";
    }
}