using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// Internal shared state for a readable stream.
/// </summary>
public class ReadableStreamData
{
    public Queue<JSValue> Queue { get; } = new();
    public bool Closed { get; set; }
    public bool Locked { get; set; }
    public bool Cancelled { get; set; }
    public List<Action<JSValue>> PendingReads { get; } = new();
    public ReadableStreamController? Controller { get; set; }
}

/// <summary>
/// Internal shared state for a writable stream.
/// </summary>
public class WritableStreamData
{
    public bool Closed { get; set; }
    public bool Locked { get; set; }
    public JSValue? UnderlyingSink { get; set; }
}

/// <summary>
/// Controller passed to ReadableStream's underlyingSource.start(controller).
/// </summary>
[JSExport]
public class ReadableStreamController : JSObject
{
    private readonly ReadableStreamData _data;

    internal ReadableStreamController(ReadableStreamData data) => _data = data;

    public void Enqueue(JSValue[] args)
    {
        var chunk = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (_data.PendingReads.Count > 0)
        {
            var cb = _data.PendingReads[0];
            _data.PendingReads.RemoveAt(0);
            cb(chunk);
        }
        else
        {
            _data.Queue.Enqueue(chunk);
        }
    }

    public void Close()
    {
        _data.Closed = true;
        foreach (var cb in _data.PendingReads)
            cb(JSValue.Undefined);
        _data.PendingReads.Clear();
    }

    public void Error()
    {
        _data.Closed = true;
        _data.Cancelled = true;
    }
}

/// <summary>
/// Reader returned by ReadableStream.getReader().
/// </summary>
[JSExport]
public class ReadableStreamReader : JSObject
{
    private readonly ReadableStreamData _data;

    internal ReadableStreamReader(ReadableStreamData data) => _data = data;

    public JSValue Read()
    {
        var realm = Realm.Current;
        var promise = new JSPromise { Prototype = realm.ObjectPrototype };

        if (_data.Queue.Count > 0)
        {
            var chunk = _data.Queue.Dequeue();
            var result = realm.CreateObject();
            result.TsClrSet("done", JSValue.False);
            result.TsClrSet("value", chunk);
            promise.Resolve(result);
        }
        else if (_data.Closed)
        {
            var result = realm.CreateObject();
            result.TsClrSet("done", JSValue.True);
            result.TsClrSet("value", JSValue.Undefined);
            promise.Resolve(result);
        }
        else
        {
            _data.PendingReads.Add(chunk =>
            {
                var result = realm.CreateObject();
                if (_data.Closed && chunk.Equals(JSValue.Undefined))
                {
                    result.TsClrSet("done", JSValue.True);
                    result.TsClrSet("value", JSValue.Undefined);
                }
                else
                {
                    result.TsClrSet("done", JSValue.False);
                    result.TsClrSet("value", chunk);
                }
                promise.Resolve(result);
            });
        }

        return promise;
    }

    public JSValue Cancel()
    {
        _data.Cancelled = true;
        _data.Closed = true;
        return JSPromise.Resolved(JSValue.Undefined);
    }

    public void ReleaseLock() => _data.Locked = false;
}

/// <summary>
/// Writer returned by WritableStream.getWriter().
/// </summary>
[JSExport]
public class WritableStreamWriter : JSObject
{
    private readonly WritableStreamData _data;

    internal WritableStreamWriter(WritableStreamData data) => _data = data;

    public JSValue Write(JSValue[] args)
    {
        var chunk = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (_data.UnderlyingSink.HasValue
            && _data.UnderlyingSink.Value.Type == JSType.Object
            && _data.UnderlyingSink.Value.AsObject() is JSObject sink)
        {
            var writeFn = sink.TsClrGet("write");
            if (writeFn.IsCallable)
                writeFn.Call(JSValue.Undefined, [chunk]);
        }
        return JSPromise.Resolved(JSValue.Undefined);
    }

    public JSValue Close()
    {
        _data.Closed = true;
        if (_data.UnderlyingSink.HasValue
            && _data.UnderlyingSink.Value.Type == JSType.Object
            && _data.UnderlyingSink.Value.AsObject() is JSObject sink)
        {
            var closeFn = sink.TsClrGet("close");
            if (closeFn.IsCallable)
                closeFn.Call(JSValue.Undefined, []);
        }
        return JSPromise.Resolved(JSValue.Undefined);
    }

    public void ReleaseLock() => _data.Locked = false;
}

/// <summary>
/// WHATWG ReadableStream.
/// </summary>
[JSExport("ReadableStream")]
public class ReadableStreamBinding : JSObject
{
    private readonly ReadableStreamData _data = new();

    public ReadableStreamBinding(JSValue[] args)
    {
        if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject source)
        {
            var controller = new ReadableStreamController(_data);
            _data.Controller = controller;

            var startFn = source.TsClrGet("start");
            if (startFn.IsCallable)
                startFn.Call(JSValue.Undefined, [JSBindingRegistry.Wrap(Realm.Current, controller)]);
        }
    }

    /// <summary>Internal constructor for TransformStream to create a readable side without an underlyingSource.</summary>
    internal ReadableStreamBinding() { }

    public bool Locked => _data.Locked;

    public ReadableStreamReader GetReader()
    {
        if (_data.Locked) throw new JSTypeError("ReadableStream is already locked");
        _data.Locked = true;
        return new ReadableStreamReader(_data);
    }

    public JSValue Cancel()
    {
        _data.Cancelled = true;
        _data.Closed = true;
        return JSPromise.Resolved(JSValue.Undefined);
    }

    [JSIgnore] public ReadableStreamData Data => _data;
}

/// <summary>
/// WHATWG WritableStream.
/// </summary>
[JSExport("WritableStream")]
public class WritableStreamBinding : JSObject
{
    private readonly WritableStreamData _data = new();

    public WritableStreamBinding(JSValue[] args)
    {
        if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject sink)
            _data.UnderlyingSink = JSValue.FromObject(sink);
    }

    /// <summary>Internal constructor for TransformStream to create a writable side with a pre-built sink.</summary>
    internal WritableStreamBinding(JSObject sink)
    {
        _data.UnderlyingSink = JSValue.FromObject(sink);
    }

    public bool Locked => _data.Locked;

    public WritableStreamWriter GetWriter()
    {
        if (_data.Locked) throw new JSTypeError("WritableStream is already locked");
        _data.Locked = true;
        return new WritableStreamWriter(_data);
    }

    public JSValue Close()
    {
        _data.Closed = true;
        return JSPromise.Resolved(JSValue.Undefined);
    }

    [JSIgnore] public WritableStreamData Data => _data;
}

/// <summary>
/// WHATWG TransformStream.
/// </summary>
[JSExport("TransformStream")]
public class TransformStreamBinding : JSObject
{
    public ReadableStreamBinding Readable { get; }
    public WritableStreamBinding Writable { get; }

    public TransformStreamBinding(JSValue[] args)
    {
        var transformer = args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject t ? t : null;

        // Build the readable side
        var readable = new ReadableStreamBinding();
        var rsData = readable.Data;
        var controller = new ReadableStreamController(rsData);
        rsData.Controller = controller;

        // Build a sink that pipes through the transformer into the readable controller
        var realm = Realm.Current;
        var sinkObj = realm.CreateObject();

        sinkObj.DefineMethod("write", (_, writeArgs) =>
        {
            var chunk = writeArgs.Length > 0 ? writeArgs[0] : JSValue.Undefined;
            if (transformer != null)
            {
                var transformFn = transformer.TsClrGet("transform");
                if (transformFn.IsCallable)
                {
                    transformFn.Call(JSValue.Undefined, [chunk, JSBindingRegistry.Wrap(Realm.Current, controller)]);
                    return JSValue.Undefined;
                }
            }
            // Pass-through if no transformer
            controller.Enqueue([chunk]);
            return JSValue.Undefined;
        }, 1);

        sinkObj.DefineMethod("close", (_, _) =>
        {
            if (transformer != null)
            {
                var flushFn = transformer.TsClrGet("flush");
                if (flushFn.IsCallable)
                    flushFn.Call(JSValue.Undefined, [JSBindingRegistry.Wrap(Realm.Current, controller)]);
            }
            controller.Close();
            return JSValue.Undefined;
        });

        var writable = new WritableStreamBinding(sinkObj);

        Readable = readable;
        Writable = writable;
    }
}
