using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;

namespace TsClr.Runtime.Node;

/// <summary>
///   import fs from 'fs';
///   fs.readFileSync("file.txt", "utf-8")
///   fs.writeFileSync("file.txt", "data")
///   fs.promises.readFile("file.txt", "utf-8")
/// </summary>
[JSExport(Module = "fs")]
public static class FsBindings
{
    // fs.promises is linked after module registration in InstallModules

    // === Sync methods ===

    public static JSValue ReadFileSync(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var encoding = ResolveEncoding(args, 1);
        return encoding != null
            ? JSValue.FromString(File.ReadAllText(path, encoding))
            : BufferBinding.FromBytes(File.ReadAllBytes(path));
    }

    public static void WriteFileSync(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var data = args.Length > 1 ? args[1] : JSValue.Undefined;
        var encoding = ResolveEncoding(args, 2) ?? System.Text.Encoding.UTF8;
        File.WriteAllText(path, data.ToStringJS(), encoding);
    }

    public static bool ExistsSync(string path) =>
        File.Exists(path) || Directory.Exists(path);

    public static void MkdirSync(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        Directory.CreateDirectory(path);
    }

    public static JSValue ReaddirSync(string path)
    {
        var entries = Directory.GetFileSystemEntries(path);
        var result = Realm.Current.CreateArray();
        foreach (var entry in entries)
            result.Push(JSValue.FromString(Path.GetFileName(entry)));
        return JSValue.FromObject(result);
    }

    public static FsStat StatSync(string path) => new(path);

    public static void UnlinkSync(string path) => File.Delete(path);

    public static void RmdirSync(string path) => Directory.Delete(path, recursive: false);

    public static void RmSync(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var recursive = false;
        var force = false;
        if (args.Length > 1 && args[1].Type == JSType.Object)
        {
            recursive = args[1].AsObject().Get("recursive").ToBoolean();
            force = args[1].AsObject().Get("force").ToBoolean();
        }
        try
        {
            if (Directory.Exists(path)) Directory.Delete(path, recursive);
            else if (File.Exists(path)) File.Delete(path);
        }
        catch when (force) { }
    }

    public static void CopyFileSync(string src, string dest) =>
        File.Copy(src, dest, overwrite: true);

    public static void RenameSync(string oldPath, string newPath) =>
        File.Move(oldPath, newPath, overwrite: true);

    public static void AppendFileSync(string path, string data) =>
        File.AppendAllText(path, data);

    // === Async callback-style methods ===

    public static void ReadFile(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        JSValue callback;
        System.Text.Encoding? encoding = null;

        if (args.Length >= 3) { encoding = ResolveEncoding(args, 1); callback = args[2]; }
        else callback = args.Length > 1 ? args[1] : JSValue.Undefined;

        var loop = EventLoop.Current;
        Task.Run(async () =>
        {
            try
            {
                JSValue result = encoding != null
                    ? JSValue.FromString(await File.ReadAllTextAsync(path))
                    : BufferBinding.FromBytes(await File.ReadAllBytesAsync(path));
                loop?.EnqueueMicrotask(() => callback.Call(JSValue.Undefined, [JSValue.Null, result]));
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() => callback.Call(JSValue.Undefined, [CreateNodeError(ex)]));
            }
        });
    }

    public static void WriteFile(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var data = args.Length > 1 ? args[1].ToStringJS() : "";
        var callback = args.Length > 2 ? args[2] : (args.Length > 1 ? args[1] : JSValue.Undefined);

        var loop = EventLoop.Current;
        Task.Run(async () =>
        {
            try
            {
                await File.WriteAllTextAsync(path, data);
                loop?.EnqueueMicrotask(() => callback.Call(JSValue.Undefined, [JSValue.Null]));
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() => callback.Call(JSValue.Undefined, [CreateNodeError(ex)]));
            }
        });
    }

    // === Helpers ===

    [JSIgnore]
    internal static System.Text.Encoding? ResolveEncoding(JSValue[] args, int index)
    {
        if (args.Length <= index) return null;
        var opt = args[index];
        string? enc = null;
        if (opt.Type == JSType.String) enc = opt.ToStringJS();
        else if (opt.Type == JSType.Object)
        {
            var encProp = opt.Get("encoding");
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

    [JSIgnore]
    internal static JSValue CreateNodeError(Exception ex)
    {
        var err = Realm.Current.CreateObject();
        err.Set("message", ex.Message);
        err.Set("code", ex switch
        {
            FileNotFoundException => "ENOENT",
            DirectoryNotFoundException => "ENOENT",
            UnauthorizedAccessException => "EACCES",
            IOException => "EIO",
            _ => "ERR_UNKNOWN"
        });
        return JSValue.FromObject(err);
    }
}

/// <summary>
/// fs.statSync() result.
/// </summary>
[JSExport]
public class FsStat
{
    private readonly bool _isFile;
    private readonly bool _isDir;

    internal FsStat(string path)
    {
        _isFile = File.Exists(path);
        _isDir = Directory.Exists(path);
        if (_isFile)
        {
            var info = new FileInfo(path);
            Size = info.Length;
            MtimeMs = info.LastWriteTimeUtc.Ticks / TimeSpan.TicksPerMillisecond;
            CtimeMs = info.CreationTimeUtc.Ticks / TimeSpan.TicksPerMillisecond;
        }
    }

    public double Size { get; }
    public double MtimeMs { get; }
    public double CtimeMs { get; }
    public bool IsFile() => _isFile;
    public bool IsDirectory() => _isDir;
    public bool IsSymbolicLink() => false;
}
