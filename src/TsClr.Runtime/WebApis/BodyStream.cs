using TsClr.Runtime.Async;
using TsClr.Runtime.Builtins;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// The body of a response while it arrives. Each read gives what is there, so that server-sent events are seen when they are sent.
/// </summary>
internal sealed class BodyStream(Stream stream, CancellationToken cancellation, Func<JSValue> abortReason)
{
    private const int ChunkSize = 64 * 1024;

    /// <summary>A promise of the next bytes as a Uint8Array; undefined at the end</summary>
    private JSPromise ReadChunk() => Read(async () =>
    {
        var buffer = new byte[ChunkSize];
        var count = await stream.ReadAsync(buffer, cancellation);
        return count == 0 ? null : buffer.AsSpan(0, count).ToArray();
    }, bytes => bytes == null ? JSValue.Undefined : Uint8Array(bytes));

    /// <summary>A promise of what <paramref name="convert"/> makes of all bytes that are left</summary>
    public JSPromise ReadAll(Func<byte[], JSValue> convert) => Read(async () =>
    {
        using var all = new MemoryStream();
        await stream.CopyToAsync(all, cancellation);
        return all.ToArray();
    }, convert);

    /// <summary>Reads on a thread of the pool, and settles the promise on the thread of the script</summary>
    private JSPromise Read<T>(Func<Task<T>> read, Func<T, JSValue> convert)
    {
        var promise = new JSPromise();
        var loop = EventLoop.Current;
        loop?.Ref();
        void OnLoop(Action action)
        {
            if (loop == null) action();
            else loop.EnqueueMicrotask(() => { loop.Unref(); action(); });
        }
        Task.Run(async () =>
        {
            T result;
            try { result = await read(); }
            catch (Exception e)
            {
                OnLoop(() => promise.Reject(cancellation.IsCancellationRequested ? abortReason() : Terminated(e)));
                return;
            }
            OnLoop(() =>
            {
                try { promise.Resolve(convert(result)); }
                catch (JSException e) { promise.Reject(e.ErrorValue); }
            });
        });
        return promise;
    }

    private static JSValue Terminated(Exception e)
    {
        var error = JSErrorHelper.CreateErrorObject("TypeError", "terminated");
        error.AsObject().TsClrSet("cause", JSErrorHelper.CreateErrorObject("Error", e.Message));
        return error;
    }

    internal static JSValue Uint8Array(byte[] bytes) =>
        Realm.Current.GlobalObject.TsClrGet("Uint8Array").Construct([JSValue.FromObject(ArrayBuffer.WrapBuffer(Realm.Current, bytes))]);

    /// <summary>The body for scripts: a ReadableStream, or only its reader and iterator where the global ReadableStream is the runtime's, which cannot wait for data</summary>
    public JSValue ToReadableStream()
    {
        var global = Realm.Current.GlobalObject.TsClrGet("ReadableStream");
        return global.IsCallable && global.TsClrGet("prototype").TsClrGet("pipeThrough").IsCallable ? Standard(global) : Simple();
    }

    private JSValue Standard(JSValue constructor)
    {
        var source = Realm.Current.CreateObject();
        source.DefineMethod("pull", (_, args) =>
        {
            var controller = args[0];
            return JSValue.FromObject(ReadChunk().Then(JSValue.FromObject(new JSNativeFunction((_, read) =>
            {
                if (read[0].IsUndefined) controller.TsClrGet("close").Call(controller, []);
                else controller.TsClrGet("enqueue").Call(controller, [read[0]]);
                return JSValue.Undefined;
            }))));
        }, 1);
        source.DefineMethod("cancel", (_, _) => Cancel(), 1);
        // Read only when asked: a body that nobody reads does not keep the program alive
        var strategy = Realm.Current.CreateObject();
        strategy.TsClrSet("highWaterMark", JSValue.FromDouble(0));
        return constructor.Construct([JSValue.FromObject(source), JSValue.FromObject(strategy)]);
    }

    private JSValue Simple()
    {
        var body = Realm.Current.CreateObject();
        var locked = false;
        JSObject Reader()
        {
            if (locked) throw new JSTypeError("Invalid state: ReadableStream is locked");
            locked = true;
            var reader = Realm.Current.CreateObject();
            reader.DefineMethod("read", (_, _) => JSValue.FromObject(ReadChunk().Then(JSValue.FromObject(new JSNativeFunction((_, read) =>
                JSValue.FromObject(Result(read[0], done: read[0].IsUndefined)))))));
            reader.DefineMethod("releaseLock", (_, _) => { locked = false; return JSValue.Undefined; });
            reader.DefineMethod("cancel", (_, _) => Cancel());
            return reader;
        }
        body.DefineMethod("getReader", (_, _) => JSValue.FromObject(Reader()));
        body.DefineMethod("cancel", (_, _) => Cancel());
        body.DefineMethod(JSSymbol.AsyncIterator.PropertyKey, (_, _) =>
        {
            var iterator = Reader();
            iterator.TsClrSet("next", iterator.TsClrGet("read"));
            iterator.DefineMethod("return", (_, args) => JSValue.FromObject(JSPromise.Resolved(Cancel()).Then(JSValue.FromObject(new JSNativeFunction((_, _) =>
                JSValue.FromObject(Result(args.Length > 0 ? args[0] : JSValue.Undefined, done: true)))))), 1);
            return JSValue.FromObject(iterator);
        });
        return JSValue.FromObject(body);
    }

    private static JSObject Result(JSValue value, bool done)
    {
        var result = Realm.Current.CreateObject();
        result.TsClrSet("value", value);
        result.TsClrSet("done", done ? JSValue.True : JSValue.False);
        return result;
    }

    private JSValue Cancel()
    {
        stream.Dispose();
        return JSValue.FromObject(JSPromise.Resolved(JSValue.Undefined));
    }
}
