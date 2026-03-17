using System.Text.Json;

namespace TsClr.Runtime.Modules;

/// <summary>
/// Configuration loaded from tsclr.imports.json.
/// Contains the import map, module registry, and assembly metadata.
/// Spec reference: 14-bootstrapper-and-modules.md §3
/// </summary>
public class TsClrConfig
{
    public Dictionary<string, string> Imports { get; set; } = new();
    public string Assembly { get; set; } = "";
    public string EntryModule { get; set; } = "";
    public List<ModuleInfo> Modules { get; set; } = new();

    /// <summary>
    /// Load config from tsclr.imports.json next to the executing assembly,
    /// or from a specified path.
    /// </summary>
    public static TsClrConfig Load(string? path = null)
    {
        if (path == null)
        {
            var dir = AppContext.BaseDirectory;
            path = Path.Combine(dir, "tsclr.imports.json");
        }

        if (!File.Exists(path))
            return new TsClrConfig();

        var json = File.ReadAllText(path);
        var options = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
        return JsonSerializer.Deserialize<TsClrConfig>(json, options) ?? new TsClrConfig();
    }
}

public class ModuleInfo
{
    public string Name { get; set; } = "";
    public string ClassName { get; set; } = "";
    public string Source { get; set; } = "";
}
