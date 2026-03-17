using TsClr.Runtime;
using TsClr.Runtime.Async;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Node;

/// <summary>
/// Node.js 'fs/promises' module — Promise-based file system operations.
/// Uses .NET async I/O for true non-blocking performance.
/// </summary>
public static class FsPromisesModule
{
    public static JSObject Create(Realm realm)
    {
        var fsp = realm.CreateObject();

        fsp.DefineMethod("readFile", (_, args) =>
        {
            var filePath = args.Length > 0 ? args[0].ToStringJS() : throw new JSTypeError("path required");
            var encoding = GetEncoding(args, 1);

            var promise = new JSPromise();
            promise.Prototype = realm.ObjectPrototype;

            Task.Run(async () =>
            {
                try
                {
                    JSValue result;
                    if (encoding != null)
                        result = new JSString(await File.ReadAllTextAsync(filePath, encoding));
                    else
                        result = FsModule.BufferFromBytes(await File.ReadAllBytesAsync(filePath));

                    EventLoop.Current?.EnqueueMicrotask(() => promise.Resolve(result));
                }
                catch (Exception ex)
                {
                    EventLoop.Current?.EnqueueMicrotask(() =>
                        promise.Reject(FsModule.CreateNodeError(ex)));
                }
            });

            return promise;
        }, 1);

        fsp.DefineMethod("writeFile", (_, args) =>
        {
            var filePath = args.Length > 0 ? args[0].ToStringJS() : throw new JSTypeError("path required");
            var data = args.Length > 1 ? args[1].ToStringJS() : "";
            var encoding = GetEncoding(args, 2) ?? System.Text.Encoding.UTF8;

            var promise = new JSPromise();
            promise.Prototype = realm.ObjectPrototype;

            Task.Run(async () =>
            {
                try
                {
                    await File.WriteAllTextAsync(filePath, data, encoding);
                    EventLoop.Current?.EnqueueMicrotask(() => promise.Resolve(JSValue.Undefined));
                }
                catch (Exception ex)
                {
                    EventLoop.Current?.EnqueueMicrotask(() =>
                        promise.Reject(FsModule.CreateNodeError(ex)));
                }
            });

            return promise;
        }, 2);

        fsp.DefineMethod("readdir", (_, args) =>
        {
            var dirPath = args.Length > 0 ? args[0].ToStringJS() : throw new JSTypeError("path required");

            var promise = new JSPromise();
            promise.Prototype = realm.ObjectPrototype;

            Task.Run(() =>
            {
                try
                {
                    var entries = Directory.GetFileSystemEntries(dirPath);
                    var result = Realm.Current.CreateArray();
                    foreach (var entry in entries)
                        result.Push(new JSString(Path.GetFileName(entry)));
                    EventLoop.Current?.EnqueueMicrotask(() => promise.Resolve(result));
                }
                catch (Exception ex)
                {
                    EventLoop.Current?.EnqueueMicrotask(() =>
                        promise.Reject(FsModule.CreateNodeError(ex)));
                }
            });

            return promise;
        }, 1);

        fsp.DefineMethod("mkdir", (_, args) =>
        {
            var dirPath = args.Length > 0 ? args[0].ToStringJS() : throw new JSTypeError("path required");
            var recursive = false;
            if (args.Length > 1 && args[1].Type == JSType.Object)
                recursive = args[1].Get(new JSString("recursive")).ToBoolean();

            var promise = new JSPromise();
            promise.Prototype = realm.ObjectPrototype;

            Task.Run(() =>
            {
                try
                {
                    Directory.CreateDirectory(dirPath);
                    EventLoop.Current?.EnqueueMicrotask(() => promise.Resolve(JSValue.Undefined));
                }
                catch (Exception ex)
                {
                    EventLoop.Current?.EnqueueMicrotask(() =>
                        promise.Reject(FsModule.CreateNodeError(ex)));
                }
            });

            return promise;
        }, 1);

        fsp.DefineMethod("rm", (_, args) =>
        {
            var targetPath = args.Length > 0 ? args[0].ToStringJS() : throw new JSTypeError("path required");
            var recursive = false;
            var force = false;
            if (args.Length > 1 && args[1].Type == JSType.Object)
            {
                recursive = args[1].Get(new JSString("recursive")).ToBoolean();
                force = args[1].Get(new JSString("force")).ToBoolean();
            }

            var promise = new JSPromise();
            promise.Prototype = realm.ObjectPrototype;

            Task.Run(() =>
            {
                try
                {
                    if (Directory.Exists(targetPath))
                        Directory.Delete(targetPath, recursive);
                    else if (File.Exists(targetPath))
                        File.Delete(targetPath);
                    EventLoop.Current?.EnqueueMicrotask(() => promise.Resolve(JSValue.Undefined));
                }
                catch (Exception ex) when (force)
                {
                    EventLoop.Current?.EnqueueMicrotask(() => promise.Resolve(JSValue.Undefined));
                }
                catch (Exception ex)
                {
                    EventLoop.Current?.EnqueueMicrotask(() =>
                        promise.Reject(FsModule.CreateNodeError(ex)));
                }
            });

            return promise;
        }, 1);

        fsp.DefineMethod("stat", (_, args) =>
        {
            var filePath = args.Length > 0 ? args[0].ToStringJS() : throw new JSTypeError("path required");
            // stat is fast enough to do synchronously wrapped in a promise
            var promise = JSPromise.Resolved(CreateStatObject(filePath));
            promise.Prototype = realm.ObjectPrototype;
            return promise;
        }, 1);

        return fsp;
    }

    private static System.Text.Encoding? GetEncoding(JSValue[] args, int index)
    {
        if (args.Length <= index) return null;
        var opt = args[index];
        if (opt.Type == JSType.String) return opt.ToStringJS().ToLowerInvariant() switch
        {
            "utf-8" or "utf8" => System.Text.Encoding.UTF8,
            _ => System.Text.Encoding.UTF8,
        };
        if (opt.Type == JSType.Object)
        {
            var enc = opt.Get(new JSString("encoding"));
            if (!enc.IsNullOrUndefined) return System.Text.Encoding.UTF8;
        }
        return null;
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
        }
        stat.DefineMethod("isFile", (_, __) => JSValue.FromBool(isFile));
        stat.DefineMethod("isDirectory", (_, __) => JSValue.FromBool(isDir));
        return stat;
    }
}
