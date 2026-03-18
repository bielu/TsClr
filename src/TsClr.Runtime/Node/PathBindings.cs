using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Globals;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Node;

/// <summary>
/// Node.js 'path' module bindings — path manipulation utilities.
/// Backed by .NET System.IO.Path.
/// </summary>
[JSExport(Module = "path")]
public static class PathBindings
{
    [JSExport("sep")] public static string Sep => Path.DirectorySeparatorChar.ToString();
    [JSExport("delimiter")] public static string Delimiter => Path.PathSeparator.ToString();

    [JSExport("join")]
    public static string Join(JSValue[] args)
    {
        var segments = new string[args.Length];
        for (int i = 0; i < args.Length; i++)
            segments[i] = args[i].ToStringJS();
        return Path.Combine(segments).Replace('\\', '/');
    }

    [JSExport("resolve")]
    public static string Resolve(JSValue[] args)
    {
        if (args.Length == 0) return Directory.GetCurrentDirectory();
        var segments = new string[args.Length];
        for (int i = 0; i < args.Length; i++)
            segments[i] = args[i].ToStringJS();
        return Path.GetFullPath(Path.Combine(segments));
    }

    [JSExport("dirname")]
    public static string Dirname(string p) => Path.GetDirectoryName(p) ?? "";

    [JSExport("basename")]
    public static string Basename(JSValue[] args)
    {
        var p = args.Length > 0 ? args[0].ToStringJS() : "";
        var ext = args.Length > 1 ? args[1].ToStringJS() : null;
        var name = Path.GetFileName(p);
        if (ext != null && name.EndsWith(ext))
            name = name[..^ext.Length];
        return name;
    }

    [JSExport("extname")]
    public static string Extname(string p) => Path.GetExtension(p);

    [JSExport("isAbsolute")]
    public static bool IsAbsolute(string p) => Path.IsPathRooted(p);

    [JSExport("normalize")]
    public static string Normalize(string p) => Path.GetFullPath(p).Replace('\\', '/');

    [JSExport("parse")]
    public static JSValue Parse(string p)
    {
        var obj = Realm.Current.CreateObject();
        obj.Set("root", Path.GetPathRoot(p) ?? "");
        obj.Set("dir", Path.GetDirectoryName(p) ?? "");
        obj.Set("base", Path.GetFileName(p));
        obj.Set("ext", Path.GetExtension(p));
        obj.Set("name", Path.GetFileNameWithoutExtension(p));
        return obj;
    }
}
