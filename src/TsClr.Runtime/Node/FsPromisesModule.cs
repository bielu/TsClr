using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;

namespace TsClr.Runtime.Node;

/// <summary>
///   import { readFile } from 'fs/promises';
///   const data = await readFile("file.txt", "utf-8");
/// </summary>
[JSExport(Module = "fs/promises")]
public static class FsPromisesBindings
{
    public static JSValue ReadFile(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var encoding = FsBindings.ResolveEncoding(args, 1);
        var promise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };

        Task.Run(async () =>
        {
            try
            {
                JSValue result = encoding != null
                    ? JSValue.FromString(await File.ReadAllTextAsync(path, encoding))
                    : BufferBinding.FromBytes(await File.ReadAllBytesAsync(path));
                EventLoop.Current?.EnqueueMicrotask(() => promise.Resolve(result));
            }
            catch (Exception ex)
            {
                EventLoop.Current?.EnqueueMicrotask(() => promise.Reject(FsBindings.CreateNodeError(ex)));
            }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue WriteFile(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var data = args.Length > 1 ? args[1].ToStringJS() : "";
        var encoding = FsBindings.ResolveEncoding(args, 2) ?? System.Text.Encoding.UTF8;
        var promise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };

        Task.Run(async () =>
        {
            try
            {
                await File.WriteAllTextAsync(path, data, encoding);
                EventLoop.Current?.EnqueueMicrotask(() => promise.Resolve(JSValue.Undefined));
            }
            catch (Exception ex)
            {
                EventLoop.Current?.EnqueueMicrotask(() => promise.Reject(FsBindings.CreateNodeError(ex)));
            }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue Readdir(string path)
    {
        var promise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };
        Task.Run(() =>
        {
            try
            {
                var entries = Directory.GetFileSystemEntries(path);
                var result = Realm.Current.CreateArray();
                foreach (var entry in entries)
                    result.Push(JSValue.FromString(Path.GetFileName(entry)));
                EventLoop.Current?.EnqueueMicrotask(() => promise.Resolve(JSValue.FromObject(result)));
            }
            catch (Exception ex)
            {
                EventLoop.Current?.EnqueueMicrotask(() => promise.Reject(FsBindings.CreateNodeError(ex)));
            }
        });
        return JSValue.FromObject(promise);
    }

    public static JSValue Mkdir(JSValue[] args)
    {
        var path = Args.RequireString(args, 0, "path");
        var promise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };
        Task.Run(() =>
        {
            try
            {
                Directory.CreateDirectory(path);
                EventLoop.Current?.EnqueueMicrotask(() => promise.Resolve(JSValue.Undefined));
            }
            catch (Exception ex)
            {
                EventLoop.Current?.EnqueueMicrotask(() => promise.Reject(FsBindings.CreateNodeError(ex)));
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
            recursive = args[1].AsObject().Get("recursive").ToBoolean();
            force = args[1].AsObject().Get("force").ToBoolean();
        }
        var promise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };
        Task.Run(() =>
        {
            try
            {
                if (Directory.Exists(path)) Directory.Delete(path, recursive);
                else if (File.Exists(path)) File.Delete(path);
                EventLoop.Current?.EnqueueMicrotask(() => promise.Resolve(JSValue.Undefined));
            }
            catch when (force)
            {
                EventLoop.Current?.EnqueueMicrotask(() => promise.Resolve(JSValue.Undefined));
            }
            catch (Exception ex)
            {
                EventLoop.Current?.EnqueueMicrotask(() => promise.Reject(FsBindings.CreateNodeError(ex)));
            }
        });
        return JSValue.FromObject(promise);
    }

    public static FsStat Stat(string path) => new(path);
}
