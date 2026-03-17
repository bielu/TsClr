using TsClr.Runtime;
using TsClr.Runtime.Async;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// WHATWG Streams API: ReadableStream, WritableStream, TransformStream.
/// Simple queue-based implementation for MVP.
/// </summary>
public static class StreamsApi
{
    private static readonly Dictionary<int, StreamData> _streams = new();
    private static readonly Dictionary<int, WritableStreamData> _writableStreams = new();

    private class StreamData
    {
        public Queue<JSValue> Queue { get; } = new();
        public bool Closed { get; set; }
        public bool Locked { get; set; }
        public bool Cancelled { get; set; }
        public List<Action<JSValue>> PendingReads { get; } = new();
        public JSValue? Controller { get; set; }
    }

    private class WritableStreamData
    {
        public bool Closed { get; set; }
        public bool Locked { get; set; }
        public JSValue? UnderlyingSink { get; set; }
    }

    public static void Install(Realm realm)
    {
        var rsProto = CreateReadableStreamPrototype(realm);
        var wsProto = CreateWritableStreamPrototype(realm);
        var tsProto = CreateTransformStreamPrototype(realm);

        // ReadableStream constructor
        var rsCtor = new JSFunction(
            (_, args) => CreateReadableStream(realm, rsProto, args),
            (args, _) => CreateReadableStream(realm, rsProto, args),
            "ReadableStream", 0
        );
        rsCtor.Set(new JSString("prototype"), rsProto);
        realm.GlobalObject.Set(new JSString("ReadableStream"), rsCtor);

        // WritableStream constructor
        var wsCtor = new JSFunction(
            (_, args) => CreateWritableStream(realm, wsProto, args),
            (args, _) => CreateWritableStream(realm, wsProto, args),
            "WritableStream", 0
        );
        wsCtor.Set(new JSString("prototype"), wsProto);
        realm.GlobalObject.Set(new JSString("WritableStream"), wsCtor);

        // TransformStream constructor
        var tsCtor = new JSFunction(
            (_, args) => CreateTransformStream(realm, tsProto, rsProto, wsProto, args),
            (args, _) => CreateTransformStream(realm, tsProto, rsProto, wsProto, args),
            "TransformStream", 0
        );
        tsCtor.Set(new JSString("prototype"), tsProto);
        realm.GlobalObject.Set(new JSString("TransformStream"), tsCtor);
    }

    private static JSObject CreateReadableStream(Realm realm, JSObject proto, JSValue[] args)
    {
        var stream = realm.CreateObject();
        stream.Prototype = proto;
        var data = new StreamData();
        _streams[stream.GetHashCode()] = data;

        stream.DefineOwnProperty("locked", new PropertyDescriptor
        {
            Getter = new JSNativeFunction((_, __) => JSValue.FromBool(data.Locked)),
            Enumerable = true, Configurable = true,
        });

        // If underlyingSource is provided, invoke start(controller)
        if (args.Length > 0 && args[0] is JSObject source)
        {
            var controller = realm.CreateObject();
            data.Controller = controller;

            controller.DefineMethod("enqueue", (_, cArgs) =>
            {
                var chunk = cArgs.Length > 0 ? cArgs[0] : JSValue.Undefined;
                if (data.PendingReads.Count > 0)
                {
                    var cb = data.PendingReads[0];
                    data.PendingReads.RemoveAt(0);
                    cb(chunk);
                }
                else
                {
                    data.Queue.Enqueue(chunk);
                }
                return JSValue.Undefined;
            }, 1);

            controller.DefineMethod("close", (_, _) =>
            {
                data.Closed = true;
                // Resolve any pending reads with done
                foreach (var cb in data.PendingReads)
                    cb(JSValue.Undefined); // signal done
                data.PendingReads.Clear();
                return JSValue.Undefined;
            });

            controller.DefineMethod("error", (_, cArgs) =>
            {
                data.Closed = true;
                data.Cancelled = true;
                return JSValue.Undefined;
            });

            var startFn = source.Get(new JSString("start"));
            if (startFn.IsCallable)
                startFn.Call(JSValue.Undefined, [controller]);
        }

        return stream;
    }

    private static JSObject CreateReadableStreamPrototype(Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("getReader", (thisArg, _) =>
        {
            if (thisArg is not JSObject obj) throw new JSTypeError("Not a ReadableStream");
            if (!_streams.TryGetValue(obj.GetHashCode(), out var data))
                throw new JSTypeError("Not a ReadableStream");
            if (data.Locked) throw new JSTypeError("ReadableStream is already locked");
            data.Locked = true;

            var reader = realm.CreateObject();

            reader.DefineMethod("read", (_, _) =>
            {
                var promise = new JSPromise();
                promise.Prototype = realm.ObjectPrototype;

                if (data.Queue.Count > 0)
                {
                    var chunk = data.Queue.Dequeue();
                    var result = realm.CreateObject();
                    result.Set(new JSString("done"), JSValue.False);
                    result.Set(new JSString("value"), chunk);
                    promise.Resolve(result);
                }
                else if (data.Closed)
                {
                    var result = realm.CreateObject();
                    result.Set(new JSString("done"), JSValue.True);
                    result.Set(new JSString("value"), JSValue.Undefined);
                    promise.Resolve(result);
                }
                else
                {
                    // Wait for data
                    data.PendingReads.Add(chunk =>
                    {
                        var result = realm.CreateObject();
                        if (data.Closed && chunk == JSValue.Undefined)
                        {
                            result.Set(new JSString("done"), JSValue.True);
                            result.Set(new JSString("value"), JSValue.Undefined);
                        }
                        else
                        {
                            result.Set(new JSString("done"), JSValue.False);
                            result.Set(new JSString("value"), chunk);
                        }
                        promise.Resolve(result);
                    });
                }

                return promise;
            });

            reader.DefineMethod("cancel", (_, _) =>
            {
                data.Cancelled = true;
                data.Closed = true;
                return JSPromise.Resolved(JSValue.Undefined);
            });

            reader.DefineMethod("releaseLock", (_, _) =>
            {
                data.Locked = false;
                return JSValue.Undefined;
            });

            return reader;
        });

        proto.DefineMethod("cancel", (thisArg, _) =>
        {
            if (thisArg is JSObject obj && _streams.TryGetValue(obj.GetHashCode(), out var data))
            {
                data.Cancelled = true;
                data.Closed = true;
            }
            return JSPromise.Resolved(JSValue.Undefined);
        });

        return proto;
    }

    private static JSObject CreateWritableStream(Realm realm, JSObject proto, JSValue[] args)
    {
        var stream = realm.CreateObject();
        stream.Prototype = proto;
        var data = new WritableStreamData();
        _writableStreams[stream.GetHashCode()] = data;

        if (args.Length > 0 && args[0] is JSObject sink)
            data.UnderlyingSink = sink;

        stream.DefineOwnProperty("locked", new PropertyDescriptor
        {
            Getter = new JSNativeFunction((_, __) => JSValue.FromBool(data.Locked)),
            Enumerable = true, Configurable = true,
        });

        return stream;
    }

    private static JSObject CreateWritableStreamPrototype(Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("getWriter", (thisArg, _) =>
        {
            if (thisArg is not JSObject obj) throw new JSTypeError("Not a WritableStream");
            if (!_writableStreams.TryGetValue(obj.GetHashCode(), out var data))
                throw new JSTypeError("Not a WritableStream");
            if (data.Locked) throw new JSTypeError("WritableStream is already locked");
            data.Locked = true;

            var writer = realm.CreateObject();

            writer.DefineMethod("write", (_, args) =>
            {
                var chunk = args.Length > 0 ? args[0] : JSValue.Undefined;
                if (data.UnderlyingSink is JSObject sink)
                {
                    var writeFn = sink.Get(new JSString("write"));
                    if (writeFn.IsCallable)
                        writeFn.Call(JSValue.Undefined, [chunk]);
                }
                return JSPromise.Resolved(JSValue.Undefined);
            }, 1);

            writer.DefineMethod("close", (_, _) =>
            {
                data.Closed = true;
                if (data.UnderlyingSink is JSObject sink)
                {
                    var closeFn = sink.Get(new JSString("close"));
                    if (closeFn.IsCallable)
                        closeFn.Call(JSValue.Undefined, []);
                }
                return JSPromise.Resolved(JSValue.Undefined);
            });

            writer.DefineMethod("releaseLock", (_, _) =>
            {
                data.Locked = false;
                return JSValue.Undefined;
            });

            return writer;
        });

        proto.DefineMethod("close", (thisArg, _) =>
        {
            if (thisArg is JSObject obj && _writableStreams.TryGetValue(obj.GetHashCode(), out var data))
                data.Closed = true;
            return JSPromise.Resolved(JSValue.Undefined);
        });

        return proto;
    }

    private static JSObject CreateTransformStream(Realm realm, JSObject tsProto, JSObject rsProto, JSObject wsProto, JSValue[] args)
    {
        var ts = realm.CreateObject();
        ts.Prototype = tsProto;

        var transformer = args.Length > 0 && args[0] is JSObject t ? t : null;

        // Create the readable side
        JSObject? readableController = null;
        var readable = CreateReadableStream(realm, rsProto, []);
        if (_streams.TryGetValue(readable.GetHashCode(), out var rsData))
        {
            readableController = realm.CreateObject();
            rsData.Controller = readableController;
            readableController.DefineMethod("enqueue", (_, cArgs) =>
            {
                var chunk = cArgs.Length > 0 ? cArgs[0] : JSValue.Undefined;
                if (rsData.PendingReads.Count > 0)
                {
                    var cb = rsData.PendingReads[0];
                    rsData.PendingReads.RemoveAt(0);
                    cb(chunk);
                }
                else
                {
                    rsData.Queue.Enqueue(chunk);
                }
                return JSValue.Undefined;
            }, 1);
            readableController.DefineMethod("close", (_, _) =>
            {
                rsData.Closed = true;
                foreach (var cb in rsData.PendingReads)
                    cb(JSValue.Undefined);
                rsData.PendingReads.Clear();
                return JSValue.Undefined;
            });
        }

        // Create writable side with sink that transforms
        var sinkObj = realm.CreateObject();
        var ctrl = readableController;
        sinkObj.DefineMethod("write", (_, writeArgs) =>
        {
            var chunk = writeArgs.Length > 0 ? writeArgs[0] : JSValue.Undefined;
            if (transformer != null)
            {
                var transformFn = transformer.Get(new JSString("transform"));
                if (transformFn.IsCallable && ctrl != null)
                {
                    transformFn.Call(JSValue.Undefined, [chunk, ctrl]);
                    return JSValue.Undefined;
                }
            }
            // Pass-through if no transformer
            if (ctrl != null)
                ctrl.Get(new JSString("enqueue")).Call(JSValue.Undefined, [chunk]);
            return JSValue.Undefined;
        }, 1);
        sinkObj.DefineMethod("close", (_, _) =>
        {
            if (transformer != null)
            {
                var flushFn = transformer.Get(new JSString("flush"));
                if (flushFn.IsCallable && ctrl != null)
                    flushFn.Call(JSValue.Undefined, [ctrl]);
            }
            if (ctrl != null)
                ctrl.Get(new JSString("close")).Call(JSValue.Undefined, []);
            return JSValue.Undefined;
        });

        var writable = CreateWritableStream(realm, wsProto, [sinkObj]);

        ts.Set(new JSString("readable"), readable);
        ts.Set(new JSString("writable"), writable);

        return ts;
    }

    private static JSObject CreateTransformStreamPrototype(Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;
        return proto;
    }
}
