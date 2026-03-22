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
            : JSValue.FromObject(new NodeBuffer(File.ReadAllBytes(path)));
    }

    private static readonly System.Text.Encoding Utf8NoBom = new System.Text.UTF8Encoding(false);

    public static void WriteFileSync(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var data = args.Length > 1 ? args[1] : JSValue.Undefined;
        var encoding = ResolveEncoding(args, 2) ?? Utf8NoBom;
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
            recursive = args[1].AsObject().TsClrGet("recursive").ToBoolean();
            force = args[1].AsObject().TsClrGet("force").ToBoolean();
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
                    : JSValue.FromObject(new NodeBuffer(await File.ReadAllBytesAsync(path)));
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

    // === Streaming APIs ===

    public static JSValue CreateReadStream(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var encoding = ResolveEncoding(args, 1);
        var readable = new NodeReadable();
        var loop = EventLoop.Current;
        loop?.Ref(); // keep event loop alive while reading

        Task.Run(async () =>
        {
            try
            {
                using var fs = new FileStream(path, FileMode.Open, FileAccess.Read);
                var buffer = new byte[16384];
                int read;
                while ((read = await fs.ReadAsync(buffer)) > 0)
                {
                    var chunk = new byte[read];
                    Array.Copy(buffer, chunk, read);
                    var jsChunk = encoding != null
                        ? JSValue.FromString(encoding.GetString(chunk))
                        : JSValue.FromObject(new NodeBuffer(chunk));
                    loop?.EnqueueMicrotask(() => readable.Push(jsChunk));
                }
                loop?.EnqueueMicrotask(() =>
                {
                    readable.Push(JSValue.Null); // signal end
                    loop?.Unref();
                });
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() =>
                {
                    readable.Emit([JSValue.FromString("error"), CreateNodeError(ex)]);
                    loop?.Unref();
                });
            }
        });

        return JSValue.FromObject(readable);
    }

    public static JSValue CreateWriteStream(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var writable = new FsWriteStream(path);
        return JSValue.FromObject(writable);
    }

    // === Watch API ===

    public static JSValue Watch(JSValue[] args)
    {
        var filename = Args.RequireString(args, 0, "filename");
        var watcher = new FsWatcher(filename);
        return JSValue.FromObject(watcher);
    }

    // === Async callback-style methods ===

    [JSExport("stat")]
    public static void StatCb(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var callback = args.Length > 1 ? args[^1] : JSValue.Undefined;
        try
        {
            var stat = new FsStat(path);
            if (callback.IsCallable)
                callback.Call(JSValue.Undefined, [JSValue.Null, JSValue.FromObject(stat)]);
        }
        catch (Exception ex)
        {
            if (callback.IsCallable) callback.Call(JSValue.Undefined, [CreateNodeError(ex)]);
        }
    }

    [JSExport("mkdir")]
    public static void MkdirCb(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var callback = args.Length > 1 && args[^1].IsCallable ? args[^1] : JSValue.Undefined;
        try
        {
            Directory.CreateDirectory(path);
            if (callback.IsCallable) callback.Call(JSValue.Undefined, [JSValue.Null]);
        }
        catch (Exception ex)
        {
            if (callback.IsCallable) callback.Call(JSValue.Undefined, [CreateNodeError(ex)]);
        }
    }

    [JSExport("readdir")]
    public static void ReaddirCb(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var callback = args.Length > 1 && args[^1].IsCallable ? args[^1] : JSValue.Undefined;
        try
        {
            var entries = Directory.GetFileSystemEntries(path);
            var result = Realm.Current.CreateArray();
            foreach (var entry in entries)
                result.Push(JSValue.FromString(System.IO.Path.GetFileName(entry)));
            if (callback.IsCallable) callback.Call(JSValue.Undefined, [JSValue.Null, JSValue.FromObject(result)]);
        }
        catch (Exception ex)
        {
            if (callback.IsCallable) callback.Call(JSValue.Undefined, [CreateNodeError(ex)]);
        }
    }

    [JSExport("unlink")]
    public static void UnlinkCb(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var callback = args.Length > 1 && args[^1].IsCallable ? args[^1] : JSValue.Undefined;
        try { File.Delete(path); if (callback.IsCallable) callback.Call(JSValue.Undefined, [JSValue.Null]); }
        catch (Exception ex) { if (callback.IsCallable) callback.Call(JSValue.Undefined, [CreateNodeError(ex)]); }
    }

    // === Constants ===

    [JSExport("constants")]
    public static JSValue Constants
    {
        get
        {
            var obj = Realm.Current.CreateObject();
            obj.TsClrSet("F_OK", 0.0);
            obj.TsClrSet("R_OK", 4.0);
            obj.TsClrSet("W_OK", 2.0);
            obj.TsClrSet("X_OK", 1.0);
            obj.TsClrSet("COPYFILE_EXCL", 1.0);
            obj.TsClrSet("COPYFILE_FICLONE", 2.0);
            obj.TsClrSet("COPYFILE_FICLONE_FORCE", 4.0);
            return obj;
        }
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
            var encProp = opt.TsClrGet("encoding");
            if (!encProp.IsNullOrUndefined) enc = encProp.ToStringJS();
        }
        return enc != null ? EncodingHelper.ResolveEncoding(enc) : null;
    }

    [JSIgnore]
    internal static JSValue CreateNodeError(Exception ex)
    {
        var err = Realm.Current.CreateObject();
        err.TsClrSet("message", ex.Message);
        err.TsClrSet("code", ex switch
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
public class FsStat : JSObject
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

[JSExport]
public class FsWriteStream : NodeWritable
{
    private readonly FileStream _fs;

    internal FsWriteStream(string path)
    {
        _fs = new FileStream(path, FileMode.Create, FileAccess.Write);
    }

    [JSIgnore]
    protected override int DoWrite(JSValue chunk)
    {
        byte[] bytes;
        if (chunk.IsString)
            bytes = System.Text.Encoding.UTF8.GetBytes(chunk.AsString());
        else
        {
            var backing = NodeBuffer.Extract(chunk);
            if (backing != null)
            {
                bytes = new byte[backing.Length];
                Array.Copy(backing.Data, backing.Offset, bytes, 0, backing.Length);
            }
            else bytes = System.Text.Encoding.UTF8.GetBytes(chunk.ToStringJS());
        }
        _fs.Write(bytes);
        _fs.Flush();
        return bytes.Length;
    }
}

[JSExport]
public class FsWatcher : EventEmitter
{
    private readonly FileSystemWatcher _watcher;

    internal FsWatcher(string path)
    {
        var dir = System.IO.Path.GetDirectoryName(path) ?? ".";
        var file = System.IO.Path.GetFileName(path);
        _watcher = new FileSystemWatcher(dir, file.Length > 0 ? file : "*");
        _watcher.NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.DirectoryName;
        _watcher.Changed += (_, e) => OnChange("change", e.Name ?? "");
        _watcher.Created += (_, e) => OnChange("rename", e.Name ?? "");
        _watcher.Deleted += (_, e) => OnChange("rename", e.Name ?? "");
        _watcher.Renamed += (_, e) => OnChange("rename", e.Name ?? "");
        _watcher.EnableRaisingEvents = true;
    }

    private void OnChange(string eventType, string filename)
    {
        var loop = TsClr.Runtime.Async.EventLoop.Current;
        loop?.EnqueueMicrotask(() =>
            Emit([JSValue.FromString("change"), JSValue.FromString(eventType), JSValue.FromString(filename)]));
    }

    public void Close()
    {
        _watcher.EnableRaisingEvents = false;
        _watcher.Dispose();
        Emit([JSValue.FromString("close")]);
    }
}
