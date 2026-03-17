using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Node;

/// <summary>
/// Node.js 'path' module — path manipulation utilities.
/// Backed by .NET System.IO.Path.
/// </summary>
public static class PathModule
{
    public static JSObject Create()
    {
        var path = Realm.Current.CreateObject();

        path.DefineMethod("join", (_, args) =>
        {
            var segments = new string[args.Length];
            for (int i = 0; i < args.Length; i++)
                segments[i] = args[i].ToStringJS();
            return new JSString(Path.Combine(segments).Replace('\\', '/'));
        });

        path.DefineMethod("resolve", (_, args) =>
        {
            if (args.Length == 0) return new JSString(Directory.GetCurrentDirectory());
            var segments = new string[args.Length];
            for (int i = 0; i < args.Length; i++)
                segments[i] = args[i].ToStringJS();
            return new JSString(Path.GetFullPath(Path.Combine(segments)));
        });

        path.DefineMethod("dirname", (_, args) =>
            new JSString(Path.GetDirectoryName(args.Length > 0 ? args[0].ToStringJS() : "") ?? ""), 1);

        path.DefineMethod("basename", (_, args) =>
        {
            var p = args.Length > 0 ? args[0].ToStringJS() : "";
            var ext = args.Length > 1 ? args[1].ToStringJS() : null;
            var name = Path.GetFileName(p);
            if (ext != null && name.EndsWith(ext))
                name = name[..^ext.Length];
            return new JSString(name);
        }, 1);

        path.DefineMethod("extname", (_, args) =>
            new JSString(Path.GetExtension(args.Length > 0 ? args[0].ToStringJS() : "")), 1);

        path.DefineMethod("isAbsolute", (_, args) =>
            JSValue.FromBool(Path.IsPathRooted(args.Length > 0 ? args[0].ToStringJS() : "")), 1);

        path.DefineMethod("relative", (_, args) =>
        {
            var from = args.Length > 0 ? args[0].ToStringJS() : "";
            var to = args.Length > 1 ? args[1].ToStringJS() : "";
            return new JSString(Path.GetRelativePath(from, to).Replace('\\', '/'));
        }, 2);

        path.DefineMethod("normalize", (_, args) =>
        {
            var p = args.Length > 0 ? args[0].ToStringJS() : "";
            return new JSString(Path.GetFullPath(p).Replace('\\', '/'));
        }, 1);

        path.DefineMethod("parse", (_, args) =>
        {
            var realm = Realm.Current;
            var p = args.Length > 0 ? args[0].ToStringJS() : "";
            var obj = realm.CreateObject();
            obj.Set(new JSString("root"), new JSString(Path.GetPathRoot(p) ?? ""));
            obj.Set(new JSString("dir"), new JSString(Path.GetDirectoryName(p) ?? ""));
            obj.Set(new JSString("base"), new JSString(Path.GetFileName(p)));
            obj.Set(new JSString("ext"), new JSString(Path.GetExtension(p)));
            obj.Set(new JSString("name"), new JSString(Path.GetFileNameWithoutExtension(p)));
            return obj;
        }, 1);

        path.DefineMethod("format", (_, args) =>
        {
            if (args.Length == 0 || args[0].Type != JSType.Object) return new JSString("");
            var obj = args[0];
            var dir = obj.Get(new JSString("dir")).ToStringJS();
            var baseName = obj.Get(new JSString("base")).ToStringJS();
            if (string.IsNullOrEmpty(baseName))
            {
                var name = obj.Get(new JSString("name")).ToStringJS();
                var ext = obj.Get(new JSString("ext")).ToStringJS();
                baseName = name + ext;
            }
            return new JSString(Path.Combine(dir, baseName));
        }, 1);

        path.Set(new JSString("sep"), new JSString(Path.DirectorySeparatorChar.ToString()));
        path.Set(new JSString("delimiter"), new JSString(Path.PathSeparator.ToString()));
        path.Set(new JSString("posix"), path); // posix is same object on Unix
        path.Set(new JSString("win32"), path); // simplified

        return path;
    }
}
