using TsClr.Runtime;
using TsClr.Runtime.Async;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Node;

/// <summary>
/// Node.js 'fs' module — file system operations.
/// Sync methods use .NET System.IO directly.
/// Async methods use .NET async I/O + event loop integration for true non-blocking.
/// </summary>
public static class FsModule
{
    public static JSObject Create(Realm realm)
    {
        var fs = realm.CreateObject();

        // === Synchronous methods ===

        fs.DefineMethod("readFileSync", (_, args) =>
        {
            var filePath = Args.RequireString(args, 0, "path");
            var encoding = GetEncoding(args, 1);

            if (encoding != null)
                return new JSString(File.ReadAllText(filePath, encoding));
            else
                return BufferFromBytes(File.ReadAllBytes(filePath));
        }, 1);

        fs.DefineMethod("writeFileSync", (_, args) =>
        {
            var filePath = Args.RequireString(args, 0, "path");
            var data = args.Length > 1 ? args[1] : JSValue.Undefined;
            var encoding = GetEncoding(args, 2) ?? System.Text.Encoding.UTF8;

            if (data is JSString str)
                File.WriteAllText(filePath, str.Value, encoding);
            else
                File.WriteAllText(filePath, data.ToStringJS(), encoding);

            return JSValue.Undefined;
        }, 2);

        fs.DefineMethod("existsSync", (_, args) =>
        {
            var filePath = Args.OptionalString(args, 0);
            return JSValue.FromBool(File.Exists(filePath) || Directory.Exists(filePath));
        }, 1);

        fs.DefineMethod("mkdirSync", (_, args) =>
        {
            var dirPath = Args.RequireString(args, 0, "path");
            var recursive = false;
            if (args.Length > 1 && args[1].Type == JSType.Object)
                recursive = args[1].Get(new JSString("recursive")).ToBoolean();
            Directory.CreateDirectory(dirPath);
            return JSValue.Undefined;
        }, 1);

        fs.DefineMethod("readdirSync", (_, args) =>
        {
            var dirPath = Args.RequireString(args, 0, "path");
            var entries = Directory.GetFileSystemEntries(dirPath);
            var result = Realm.Current.CreateArray();
            foreach (var entry in entries)
                result.Push(new JSString(Path.GetFileName(entry)));
            return result;
        }, 1);

        fs.DefineMethod("statSync", (_, args) =>
        {
            var filePath = Args.RequireString(args, 0, "path");
            return CreateStatObject(filePath);
        }, 1);

        fs.DefineMethod("unlinkSync", (_, args) =>
        {
            var filePath = Args.RequireString(args, 0, "path");
            File.Delete(filePath);
            return JSValue.Undefined;
        }, 1);

        fs.DefineMethod("rmdirSync", (_, args) =>
        {
            var dirPath = Args.RequireString(args, 0, "path");
            Directory.Delete(dirPath, recursive: false);
            return JSValue.Undefined;
        }, 1);

        fs.DefineMethod("rmSync", (_, args) =>
        {
            var targetPath = Args.RequireString(args, 0, "path");
            var recursive = false;
            var force = false;
            if (args.Length > 1 && args[1].Type == JSType.Object)
            {
                recursive = args[1].Get(new JSString("recursive")).ToBoolean();
                force = args[1].Get(new JSString("force")).ToBoolean();
            }
            try
            {
                if (Directory.Exists(targetPath))
                    Directory.Delete(targetPath, recursive);
                else if (File.Exists(targetPath))
                    File.Delete(targetPath);
            }
            catch when (force) { }
            return JSValue.Undefined;
        }, 1);

        fs.DefineMethod("copyFileSync", (_, args) =>
        {
            var src = Args.RequireString(args, 0, "src");
            var dest = Args.RequireString(args, 1, "dest");
            File.Copy(src, dest, overwrite: true);
            return JSValue.Undefined;
        }, 2);

        fs.DefineMethod("renameSync", (_, args) =>
        {
            var oldPath = Args.RequireString(args, 0, "oldPath");
            var newPath = Args.RequireString(args, 1, "newPath");
            File.Move(oldPath, newPath, overwrite: true);
            return JSValue.Undefined;
        }, 2);

        fs.DefineMethod("appendFileSync", (_, args) =>
        {
            var filePath = Args.RequireString(args, 0, "path");
            var data = args.Length > 1 ? args[1].ToStringJS() : "";
            File.AppendAllText(filePath, data);
            return JSValue.Undefined;
        }, 2);

        // === Async callback-style methods ===

        fs.DefineMethod("readFile", (_, args) =>
        {
            var filePath = Args.RequireString(args, 0, "path");
            JSValue callback;
            System.Text.Encoding? encoding = null;

            if (args.Length >= 3)
            {
                encoding = GetEncoding(args, 1);
                callback = args[2];
            }
            else
            {
                callback = args.Length > 1 ? args[1] : JSValue.Undefined;
            }

            var loop = EventLoop.Current;
            Task.Run(async () =>
            {
                try
                {
                    JSValue result;
                    if (encoding != null)
                        result = new JSString(await File.ReadAllTextAsync(filePath));
                    else
                        result = BufferFromBytes(await File.ReadAllBytesAsync(filePath));

                    loop?.EnqueueMicrotask(() =>
                        callback.Call(JSValue.Undefined, [JSValue.Null, result]));
                }
                catch (Exception ex)
                {
                    var error = CreateNodeError(ex);
                    loop?.EnqueueMicrotask(() =>
                        callback.Call(JSValue.Undefined, [error]));
                }
            });

            return JSValue.Undefined;
        }, 2);

        fs.DefineMethod("writeFile", (_, args) =>
        {
            var filePath = Args.RequireString(args, 0, "path");
            var data = args.Length > 1 ? args[1].ToStringJS() : "";
            var callback = args.Length > 2 ? args[2] : (args.Length > 1 ? args[1] : JSValue.Undefined);

            var loop = EventLoop.Current;
            Task.Run(async () =>
            {
                try
                {
                    await File.WriteAllTextAsync(filePath, data);
                    loop?.EnqueueMicrotask(() =>
                        callback.Call(JSValue.Undefined, [JSValue.Null]));
                }
                catch (Exception ex)
                {
                    loop?.EnqueueMicrotask(() =>
                        callback.Call(JSValue.Undefined, [CreateNodeError(ex)]));
                }
            });

            return JSValue.Undefined;
        }, 3);

        // fs.promises namespace
        fs.Set(new JSString("promises"), FsPromisesModule.Create(Realm.Current));

        return fs;
    }

    // === Helpers ===

    private static System.Text.Encoding? GetEncoding(JSValue[] args, int index)
    {
        if (args.Length <= index) return null;
        var opt = args[index];
        string? enc = null;

        if (opt.Type == JSType.String)
            enc = opt.ToStringJS();
        else if (opt.Type == JSType.Object)
        {
            var encProp = opt.Get(new JSString("encoding"));
            if (!encProp.IsNullOrUndefined) enc = encProp.ToStringJS();
        }

        return enc?.ToLowerInvariant() switch
        {
            "utf-8" or "utf8" => System.Text.Encoding.UTF8,
            "ascii" => System.Text.Encoding.ASCII,
            "latin1" or "binary" => System.Text.Encoding.Latin1,
            "utf-16le" or "ucs2" or "ucs-2" => System.Text.Encoding.Unicode,
            _ => enc != null ? System.Text.Encoding.UTF8 : null,
        };
    }

    internal static JSValue BufferFromBytes(byte[] bytes)
    {
        var realm = Realm.Current;
        var arr = realm.CreateArray();
        foreach (var b in bytes)
            arr.Push(new JSNumber(b));
        arr.Set(new JSString("length"), new JSNumber(bytes.Length));
        return arr;
    }

    private static JSValue CreateStatObject(string path)
    {
        var realm = Realm.Current;
        var stat = realm.CreateObject();
        var isFile = File.Exists(path);
        var isDir = Directory.Exists(path);

        if (isFile)
        {
            var info = new FileInfo(path);
            stat.Set(new JSString("size"), new JSNumber(info.Length));
            stat.Set(new JSString("mtimeMs"), new JSNumber(info.LastWriteTimeUtc.Ticks / TimeSpan.TicksPerMillisecond));
            stat.Set(new JSString("ctimeMs"), new JSNumber(info.CreationTimeUtc.Ticks / TimeSpan.TicksPerMillisecond));
        }

        stat.DefineMethod("isFile", (_, __) => JSValue.FromBool(isFile));
        stat.DefineMethod("isDirectory", (_, __) => JSValue.FromBool(isDir));
        stat.DefineMethod("isSymbolicLink", (_, __) => JSValue.False);

        return stat;
    }

    internal static JSValue CreateNodeError(Exception ex)
    {
        var realm = Realm.Current;
        var err = realm.CreateObject();
        err.Set(new JSString("message"), new JSString(ex.Message));
        err.Set(new JSString("code"), new JSString(ex switch
        {
            FileNotFoundException => "ENOENT",
            DirectoryNotFoundException => "ENOENT",
            UnauthorizedAccessException => "EACCES",
            IOException => "EIO",
            _ => "ERR_UNKNOWN"
        }));
        return err;
    }
}
