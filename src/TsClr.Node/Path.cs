using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
/// Node.js 'path' module bindings — path manipulation utilities.
/// Backed by .NET System.IO.Path.
/// </summary>
[JSExport(Module = "path")]
public static class Path
{
    [JSExport("sep")] public static string Sep => System.IO.Path.DirectorySeparatorChar.ToString();
    [JSExport("delimiter")] public static string Delimiter => System.IO.Path.PathSeparator.ToString();

    [JSExport("join")]
    public static string Join(JSValue[] args)
    {
        var segments = new string[args.Length];
        for (int i = 0; i < args.Length; i++)
            segments[i] = args[i].ToStringJS();
        return System.IO.Path.Combine(segments).Replace('\\', '/');
    }

    [JSExport("resolve")]
    public static string Resolve(JSValue[] args)
    {
        if (args.Length == 0) return Directory.GetCurrentDirectory();
        var segments = new string[args.Length];
        for (int i = 0; i < args.Length; i++)
            segments[i] = args[i].ToStringJS();
        return System.IO.Path.GetFullPath(System.IO.Path.Combine(segments));
    }

    [JSExport("dirname")]
    public static string Dirname(string p) => System.IO.Path.GetDirectoryName(p) ?? "";

    [JSExport("basename")]
    public static string Basename(JSValue[] args)
    {
        var p = args.Length > 0 ? args[0].ToStringJS() : "";
        var ext = args.Length > 1 ? args[1].ToStringJS() : null;
        var name = System.IO.Path.GetFileName(p);
        if (ext != null && name.EndsWith(ext))
            name = name[..^ext.Length];
        return name;
    }

    [JSExport("extname")]
    public static string Extname(string p) => System.IO.Path.GetExtension(p);

    [JSExport("isAbsolute")]
    public static bool IsAbsolute(string p) => System.IO.Path.IsPathRooted(p);

    [JSExport("normalize")]
    public static string Normalize(string p) => System.IO.Path.GetFullPath(p).Replace('\\', '/');

    [JSExport("parse")]
    public static JSValue Parse(string p)
    {
        var obj = Realm.Current.CreateObject();
        obj.Set("root", System.IO.Path.GetPathRoot(p) ?? "");
        obj.Set("dir", System.IO.Path.GetDirectoryName(p) ?? "");
        obj.Set("base", System.IO.Path.GetFileName(p));
        obj.Set("ext", System.IO.Path.GetExtension(p));
        obj.Set("name", System.IO.Path.GetFileNameWithoutExtension(p));
        return obj;
    }

    [JSExport("relative")]
    public static string Relative(string from, string to)
    {
        var fromFull = System.IO.Path.GetFullPath(from);
        var toFull = System.IO.Path.GetFullPath(to);
        return System.IO.Path.GetRelativePath(fromFull, toFull).Replace('\\', '/');
    }

    [JSExport("format")]
    public static string Format(JSValue[] args)
    {
        if (args.Length == 0 || !args[0].IsObject) return "";
        var obj = args[0].AsObject();
        var dir = obj.Get("dir").ToStringJS();
        var root = obj.Get("root").ToStringJS();
        var bas = obj.Get("base").ToStringJS();
        var name = obj.Get("name").ToStringJS();
        var ext = obj.Get("ext").ToStringJS();

        if (dir == "undefined") dir = "";
        if (root == "undefined") root = "";
        if (bas == "undefined") bas = "";
        if (name == "undefined") name = "";
        if (ext == "undefined") ext = "";

        if (bas == "" && name != "")
            bas = name + ext;
        if (dir != "")
            return dir + System.IO.Path.DirectorySeparatorChar + bas;
        return root + bas;
    }

    [JSExport("toNamespacedPath")]
    public static string ToNamespacedPath(string p) => p; // POSIX: return as-is
}
