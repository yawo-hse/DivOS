using System.Reflection;

namespace DivOS.Web;

/// <summary>
/// Идентификатор публикации (короткий SHA в InformationalVersion после «+»).
/// Для cache-bust bridge.js и сверки с build.json на Pages.
/// </summary>
public static class WebBuild
{
    public static string Id { get; } = ReadId();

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