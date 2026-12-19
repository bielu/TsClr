using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import { readFile } from 'fs/promises';
///   const data = await readFile("file.txt", "utf-8");
/// </summary>
[JSExport(Module = "fs/promises")]
public static class FsPromises
{
    private static readonly System.Text.Encoding Utf8NoBom = new System.Text.UTF8Encoding(false);

    public static JSValue ReadFile(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var encoding = Fs.ResolveEncoding(args, 1);
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();

        Task.Run(async () =>
        {
            try
            {
                var result = encoding != null
                    ? JSValue.FromString(await File.ReadAllTextAsync(path, encoding))
                    : JSValue.FromObject(new NodeBuffer(await File.ReadAllBytesAsync(path)));
                loop?.EnqueueMicrotask(() => { promise.Resolve(result); loop?.Unref(); });
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() => { promise.Reject(Fs.CreateNodeError(ex)); loop?.Unref(); });
            }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue WriteFile(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var data = args.Length > 1 ? args[1].ToStringJS() : "";
        var encoding = Fs.ResolveEncoding(args, 2) ?? Utf8NoBom;
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();

        Task.Run(async () =>
        {
            try
            {
                await File.WriteAllTextAsync(path, data, encoding);
                loop?.EnqueueMicrotask(() => { promise.Resolve(JSValue.Undefined); loop?.Unref(); });
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() => { promise.Reject(Fs.CreateNodeError(ex)); loop?.Unref(); });
            }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue Readdir(string path)
    {
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();
        Task.Run(() =>
        {
            try
            {
                var entries = Directory.GetFileSystemEntries(path);
                var result = Realm.Current.CreateArray();
                foreach (var entry in entries)
                    result.Push(JSValue.FromString(System.IO.Path.GetFileName(entry)));
                loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Resolve(JSValue.FromObject(result)); });
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Reject(Fs.CreateNodeError(ex)); });
            }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue Mkdir(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();
        Task.Run(() =>
        {
            try
            {
                Directory.CreateDirectory(path);
                loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Resolve(JSValue.Undefined); });
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Reject(Fs.CreateNodeError(ex)); });
            }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue Rm(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var recursive = false;
        var force = false;
        if (args.Length > 1 && args[1].Type == JSType.Object)
        {
            recursive = args[1].AsObject().TsClrGet("recursive").ToBoolean();
            force = args[1].AsObject().TsClrGet("force").ToBoolean();
        }
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();
        Task.Run(() =>
        {
            try
            {
                if (Directory.Exists(path)) Directory.Delete(path, recursive);
                else if (File.Exists(path)) File.Delete(path);
                loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Resolve(JSValue.Undefined); });
            }
            catch when (force)
            {
                loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Resolve(JSValue.Undefined); });
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Reject(Fs.CreateNodeError(ex)); });
            }
        });
        return JSValue.FromObject(promise);
    }

    public static FsStat Stat(string path) => new(path);

    public static JSValue Unlink(string path)
    {
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();
        Task.Run(() =>
        {
            try { File.Delete(path); loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Resolve(JSValue.Undefined); }); }
            catch (Exception ex) { loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Reject(Fs.CreateNodeError(ex)); }); }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue Access(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();
        Task.Run(() =>
        {
            try
            {
                if (!File.Exists(path) && !Directory.Exists(path))
                    throw new FileNotFoundException("ENOENT", path);
                loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Resolve(JSValue.Undefined); });
            }
            catch (Exception ex) { loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Reject(Fs.CreateNodeError(ex)); }); }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue AppendFile(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var data = args.Length > 1 ? args[1].ToStringJS() : "";
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();
        Task.Run(async () =>
        {
            try { await File.AppendAllTextAsync(path, data); loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Resolve(JSValue.Undefined); }); }
            catch (Exception ex) { loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Reject(Fs.CreateNodeError(ex)); }); }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue CopyFile(JSValue[] args)
    {
        var src = Args.RequireString(args, 0, "src");
        var dest = Args.RequireString(args, 1, "dest");
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();
        Task.Run(() =>
        {
            try { File.Copy(src, dest, overwrite: true); loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Resolve(JSValue.Undefined); }); }
            catch (Exception ex) { loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Reject(Fs.CreateNodeError(ex)); }); }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue Rename(string oldPath, string newPath)
    {
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();
        Task.Run(() =>
        {
            try { File.Move(oldPath, newPath, overwrite: true); loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Resolve(JSValue.Undefined); }); }
            catch (Exception ex) { loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Reject(Fs.CreateNodeError(ex)); }); }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue Mkdtemp(string prefix)
    {
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();
        Task.Run(() =>
        {
            try
            {
                var dir = System.IO.Path.Combine(System.IO.Path.GetTempPath(), prefix + System.IO.Path.GetRandomFileName().Replace(".", ""));
                Directory.CreateDirectory(dir);
                loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Resolve(JSValue.FromString(dir)); });
            }
            catch (Exception ex) { loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Reject(Fs.CreateNodeError(ex)); }); }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue Realpath(string path)
    {
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();
        Task.Run(() =>
        {
            try
            {
                var full = System.IO.Path.GetFullPath(path);
                loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Resolve(JSValue.FromString(full)); });
            }
            catch (Exception ex) { loop?.EnqueueMicrotask(() => { loop.Unref(); promise.Reject(Fs.CreateNodeError(ex)); }); }
        });
        return JSValue.FromObject(promise);
    }
}
