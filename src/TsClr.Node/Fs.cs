using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import fs from 'fs';
///   fs.readFileSync("file.txt", "utf-8")
///   fs.writeFileSync("file.txt", "data")
///   fs.promises.readFile("file.txt", "utf-8")
/// </summary>
[JSExport(Module = "fs")]
public static class Fs
{
    // fs.promises is linked after module registration in InstallModules

    // === Sync methods ===

    public static JSValue ReadFileSync(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var encoding = ResolveEncoding(args, 1);
        return encoding != null
            ? JSValue.FromString(File.ReadAllText(path, encoding))
            : JSBindingRegistry.Wrap(Realm.Current, new NodeBuffer(File.ReadAllBytes(path)));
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
            result.Push(JSValue.FromString(System.IO.Path.GetFileName(entry)));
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

    public static void AccessSync(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        if (!File.Exists(path) && !Directory.Exists(path))
            throw new JSTypeError($"ENOENT: no such file or directory, access '{path}'");
    }

    public static void ChmodSync(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        // .NET doesn't have full chmod support; this is a no-op on non-Unix
        if (OperatingSystem.IsLinux() || OperatingSystem.IsMacOS())
        {
            var mode = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            File.SetUnixFileMode(path, (UnixFileMode)mode);
        }
    }

    public static string MkdtempSync(string prefix)
    {
        var dir = System.IO.Path.Combine(System.IO.Path.GetTempPath(), prefix + System.IO.Path.GetRandomFileName().Replace(".", ""));
        Directory.CreateDirectory(dir);
        return dir;
    }

    public static FsStat LstatSync(string path) => new(path); // same as stat for now

    public static string RealpathSync(string path) => System.IO.Path.GetFullPath(path);

    public static string ReadlinkSync(string path)
    {
        var target = File.ResolveLinkTarget(path, returnFinalTarget: true);
        return target?.FullName ?? path;
    }

    public static void SymlinkSync(JSValue[] args)
    {
        var target = Args.RequireString(args, 0, "target");
        var path = Args.RequireString(args, 1, "path");
        File.CreateSymbolicLink(path, target);
    }

    public static void LinkSync(string existingPath, string newPath)
    {
        if (OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Hard links not supported on this platform via TsClr");
        var result = link(existingPath, newPath);
        if (result != 0)
            throw new IOException($"Failed to create hard link from '{existingPath}' to '{newPath}'");
    }

    [System.Runtime.InteropServices.DllImport("libc", SetLastError = true)]
    private static extern int link(string oldpath, string newpath);

    public static void TruncateSync(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var len = args.Length > 1 ? (long)args[1].ToNumber() : 0;
        using var fs = new FileStream(path, FileMode.Open);
        fs.SetLength(len);
    }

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
                    : JSBindingRegistry.Wrap(Realm.Current, new NodeBuffer(await File.ReadAllBytesAsync(path)));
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
        return enc != null ? EncodingHelper.ResolveEncoding(enc) : null;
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
