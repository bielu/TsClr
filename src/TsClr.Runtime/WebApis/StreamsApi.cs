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
    private const string ReadableStreamSlot = "[[ReadableStreamData]]";
    private const string WritableStreamSlot = "[[WritableStreamData]]";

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
        rsCtor.Set("prototype", rsProto);
        realm.GlobalObject.Set("ReadableStream", rsCtor);

        // WritableStream constructor
        var wsCtor = new JSFunction(
            (_, args) => CreateWritableStream(realm, wsProto, args),
            (args, _) => CreateWritableStream(realm, wsProto, args),
            "WritableStream", 0
        );
        wsCtor.Set("prototype", wsProto);
        realm.GlobalObject.Set("WritableStream", wsCtor);

        // TransformStream constructor
        var tsCtor = new JSFunction(
            (_, args) => CreateTransformStream(realm, tsProto, rsProto, wsProto, args),
            (args, _) => CreateTransformStream(realm, tsProto, rsProto, wsProto, args),
            "TransformStream", 0
        );
        tsCtor.Set("prototype", tsProto);
        realm.GlobalObject.Set("TransformStream", tsCtor);
    }

    private static JSObject CreateReadableStream(Realm realm, JSObject proto, JSValue[] args)
    {
        var stream = realm.CreateObject();
        stream.Prototype = proto;
        var data = new StreamData();
        stream.SetInternalSlot(ReadableStreamSlot, data);

        stream.DefineOwnProperty("locked", new PropertyDescriptor
        {
            Getter = new JSNativeFunction((_, __) => JSValue.FromBool(data.Locked)),
            Enumerable = true, Configurable = true,
        });

        // If underlyingSource is provided, invoke start(controller)
        if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject source)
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

            var startFn = source.Get("start");
            if (startFn.IsCallable)
                startFn.Call(JSValue.Undefined, [controller]);
        }

        return stream;
    }

    private static JSObject CreateReadableStreamPrototype(Realm realm)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        proto.DefineMethod("getReader", (thisArg, _) =>
        {
            if (thisArg.Type != JSType.Object) throw new JSTypeError("Not a ReadableStream");
            var obj = thisArg.AsObject();
            var data = obj.GetInternalSlot<StreamData>(ReadableStreamSlot);
            if (data == null)
                throw new JSTypeError("Not a ReadableStream");
            if (data.Locked) throw new JSTypeError("ReadableStream is already locked");
            data.Locked = true;

            var reader = realm.CreateObject();

            reader.DefineMethod("read", (_, _) =>
            {
                var promise = new JSPromise
                {
                    Prototype = realm.ObjectPrototype
                };

                if (data.Queue.Count > 0)
                {
                    var chunk = data.Queue.Dequeue();
                    var result = realm.CreateObject();
                    result.Set("done", JSValue.False);
                    result.Set("value", chunk);
                    promise.Resolve(result);
                }
                else if (data.Closed)
                {
                    var result = realm.CreateObject();
                    result.Set("done", JSValue.True);
                    result.Set("value", JSValue.Undefined);
                    promise.Resolve(result);
                }
                else
                {
                    // Wait for data
                    data.PendingReads.Add(chunk =>
                    {
                        var result = realm.CreateObject();
                        if (data.Closed && chunk.Equals(JSValue.Undefined))
                        {
                            result.Set("done", JSValue.True);
                            result.Set("value", JSValue.Undefined);
                        }
                        else
                        {
                            result.Set("done", JSValue.False);
                            result.Set("value", chunk);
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
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
            {
                var data = obj.GetInternalSlot<StreamData>(ReadableStreamSlot);
                if (data != null)
                {
                    data.Cancelled = true;
                    data.Closed = true;
                }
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
        stream.SetInternalSlot(WritableStreamSlot, data);

        if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject sink)
            data.UnderlyingSink = JSValue.FromObject(sink);

        stream.DefineOwnProperty("locked", new PropertyDescriptor
        {
            Getter = new JSNativeFunction((_, __) => JSValue.FromBool(data.Locked)),
            Enumerable = true, Configurable = true,
        });

        return stream;
    }

    private static JSObject CreateWritableStreamPrototype(Realm realm)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        proto.DefineMethod("getWriter", (thisArg, _) =>
        {
            if (thisArg.Type != JSType.Object) throw new JSTypeError("Not a WritableStream");
            var obj = thisArg.AsObject();
            var data = obj.GetInternalSlot<WritableStreamData>(WritableStreamSlot);
            if (data == null)
                throw new JSTypeError("Not a WritableStream");
            if (data.Locked) throw new JSTypeError("WritableStream is already locked");
            data.Locked = true;

            var writer = realm.CreateObject();

            writer.DefineMethod("write", (_, args) =>
            {
                var chunk = args.Length > 0 ? args[0] : JSValue.Undefined;
                if (data.UnderlyingSink.HasValue && data.UnderlyingSink.Value.Type == JSType.Object && data.UnderlyingSink.Value.AsObject() is JSObject sink)
                {
                    var writeFn = sink.Get("write");
                    if (writeFn.IsCallable)
                        writeFn.Call(JSValue.Undefined, [chunk]);
                }
                return JSPromise.Resolved(JSValue.Undefined);
            }, 1);

            writer.DefineMethod("close", (_, _) =>
            {
                data.Closed = true;
                if (data.UnderlyingSink.HasValue && data.UnderlyingSink.Value.Type == JSType.Object && data.UnderlyingSink.Value.AsObject() is JSObject sink)
                {
                    var closeFn = sink.Get("close");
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
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
            {
                var data = obj.GetInternalSlot<WritableStreamData>(WritableStreamSlot);
                if (data != null)
                    data.Closed = true;
            }
            return JSPromise.Resolved(JSValue.Undefined);
        });

        return proto;
    }

    private static JSObject CreateTransformStream(Realm realm, JSObject tsProto, JSObject rsProto, JSObject wsProto, JSValue[] args)
    {
        var ts = realm.CreateObject();
        ts.Prototype = tsProto;

        var transformer = args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject t ? t : null;

        // Create the readable side
        JSObject? readableController = null;
        var readable = CreateReadableStream(realm, rsProto, []);
        var rsData = readable.GetInternalSlot<StreamData>(ReadableStreamSlot);
        if (rsData != null)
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
                var transformFn = transformer.Get("transform");
                if (transformFn.IsCallable && ctrl != null)
                {
                    transformFn.Call(JSValue.Undefined, [chunk, ctrl]);
                    return JSValue.Undefined;
                }
            }
            // Pass-through if no transformer
            if (ctrl != null)
                ctrl.Get("enqueue").Call(JSValue.Undefined, [chunk]);
            return JSValue.Undefined;
        }, 1);
        sinkObj.DefineMethod("close", (_, _) =>
        {
            if (transformer != null)
            {
                var flushFn = transformer.Get("flush");
                if (flushFn.IsCallable && ctrl != null)
                    flushFn.Call(JSValue.Undefined, [ctrl]);
            }
            if (ctrl != null)
                ctrl.Get("close").Call(JSValue.Undefined, []);
            return JSValue.Undefined;
        });

        var writable = CreateWritableStream(realm, wsProto, [sinkObj]);

        ts.Set("readable", readable);
        ts.Set("writable", writable);

        return ts;
    }

    private static JSObject CreateTransformStreamPrototype(Realm realm)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };
        return proto;
    }
}
