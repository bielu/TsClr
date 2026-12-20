using System.Reflection;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// Looks up TypeScript source locations from compiled module source maps.
/// Each compiled module class has a static $SourceMap field containing
/// "funcName=file:line;funcName2=file:line" entries.
/// </summary>
public static class SourceMapRegistry
{
    private static readonly Dictionary<string, Dictionary<string, string>?> _cache = new();

    /// <summary>
    /// Look up a source location for a method in a compiled module.
    /// Returns "file:line" or null if not found.
    /// </summary>
    public static string? Lookup(string moduleClassName, string methodName)
    {
        var map = GetOrLoadMap(moduleClassName);
        if (map != null && map.TryGetValue(methodName, out var loc))
            return loc;
        return null;
    }

    private static Dictionary<string, string>? GetOrLoadMap(string moduleClassName)
    {
        if (_cache.TryGetValue(moduleClassName, out var cached))
            return cached;

        _cache[moduleClassName] = null; // looking for a module that has no map is not cheaper the next time

        // Try to find the $SourceMap field via reflection
        try
        {
            var type = Type.GetType(moduleClassName) ??
                       Assembly.GetEntryAssembly()?.GetType(moduleClassName);
            if (type == null) return null;

            var field = type.GetField("$SourceMap", BindingFlags.Public | BindingFlags.Static);
            if (field == null) return null;

            var rawMap = field.GetValue(null) as string;
            if (rawMap == null) return null;

            var map = new Dictionary<string, string>();
            foreach (var entry in rawMap.Split(';', StringSplitOptions.RemoveEmptyEntries))
            {
                var eqIdx = entry.IndexOf('=');
                if (eqIdx > 0)
                {
                    var key = entry[..eqIdx];
                    var value = entry[(eqIdx + 1)..];
                    map[key] = value;
                }
            }

            _cache[moduleClassName] = map;
            return map;
        }
        catch
        {
            return null;
        }
    }
}
