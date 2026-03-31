using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   const ee = new EventEmitter();
///   ee.on("data", (x) => console.log(x));
///   ee.emit("data", 42);
/// </summary>
[JSExport("EventEmitter", Module = "events")]
public class EventEmitter : JSObject
{
    private readonly Dictionary<string, List<JSValue>> _listeners = new();
    private int _maxListeners = 10;

    public virtual EventEmitter On(string eventName, JSValue fn)
    {
        if (!_listeners.TryGetValue(eventName, out var list)) { list = []; _listeners[eventName] = list; }
        list.Add(fn);
        return this;
    }

    public EventEmitter AddListener(string eventName, JSValue fn) => On(eventName, fn);

    public EventEmitter Once(string eventName, JSValue fn)
    {
        var wrapper = JSValue.Undefined;
        var self = this;
        wrapper = JSValue.FromObject(new JSNativeFunction((_, callArgs) =>
        {
            self.Off(eventName, wrapper);
            return fn.Call(JSValue.Undefined, callArgs);
        }));
        return On(eventName, wrapper);
    }

    public EventEmitter Off(string eventName, JSValue fn)
    {
        if (_listeners.TryGetValue(eventName, out var list))
            list.Remove(fn);
        return this;
    }

    public EventEmitter RemoveListener(string eventName, JSValue fn) => Off(eventName, fn);

    public EventEmitter RemoveAllListeners(JSValue[] args)
    {
        if (args.Length > 0)
            _listeners.Remove(args[0].ToStringJS());
        else
            _listeners.Clear();
        return this;
    }

    public bool Emit(JSValue[] args)
    {
        var eventName = args.Length > 0 ? args[0].ToStringJS() : "";
        var callArgs = args.Length > 1 ? args[1..] : [];
        if (!_listeners.TryGetValue(eventName, out var list))
        {
            return false;
        }
        foreach (var fn in list.ToArray())
        {
            fn.Call(JSValue.Undefined, callArgs);
        }
        return true;
    }

    public double ListenerCount(string eventName) =>
        _listeners.TryGetValue(eventName, out var list) ? list.Count : 0;

    public EventEmitter PrependListener(string eventName, JSValue fn)
    {
        if (!_listeners.TryGetValue(eventName, out var list)) { list = []; _listeners[eventName] = list; }
        list.Insert(0, fn);
        return this;
    }

    public EventEmitter PrependOnceListener(string eventName, JSValue fn)
    {
        var wrapper = JSValue.Undefined;
        var self = this;
        wrapper = JSValue.FromObject(new JSNativeFunction((_, callArgs) =>
        {
            self.Off(eventName, wrapper);
            return fn.Call(JSValue.Undefined, callArgs);
        }));
        return PrependListener(eventName, wrapper);
    }

    public JSValue Listeners(string eventName)
    {
        var result = Realm.Current.CreateArray();
        if (_listeners.TryGetValue(eventName, out var list))
            foreach (var fn in list) result.Push(fn);
        return JSValue.FromObject(result);
    }

    public JSValue RawListeners(string eventName) => Listeners(eventName);

    public EventEmitter SetMaxListeners(double n)
    {
        _maxListeners = (int)n;
        return this;
    }

    public double GetMaxListeners() => _maxListeners;

    public JSValue EventNames()
    {
        var result = Realm.Current.CreateArray();
        foreach (var key in _listeners.Keys)
        {
            result.Push(JSValue.FromString(key));
        }
        return JSValue.FromObject(result);
    }
}

/// <summary>Static methods for the events module (e.g. events.once(emitter, eventName)).</summary>
[JSExport(Module = "events")]
public static class EventsModule
{
    /// <summary>events.once(emitter, eventName) — returns a Promise that resolves when the event fires.</summary>
    [JSExport("once")]
    public static JSValue Once(JSValue[] args)
    {
        var emitter = args.Length > 0 ? args[0] : JSValue.Undefined;
        var eventName = args.Length > 1 ? args[1].ToStringJS() : "";

        var promise = new JSPromise();
        var handler = JSValue.FromObject(new JSNativeFunction((_, callArgs) =>
        {
            // Resolve with the array of arguments
            var result = Realm.Current.CreateArray();
            foreach (var a in callArgs)
                result.Push(a);
            promise.Resolve(JSValue.FromObject(result));
            return JSValue.Undefined;
        }));

        // Use once semantics — call emitter.once(eventName, handler)
        var onceFn = emitter.TsClrGet("once");
        if (onceFn.IsCallable)
            onceFn.Call(emitter, [JSValue.FromString(eventName), handler]);
        else
        {
            // Fallback: use on + manual removal
            var onFn = emitter.TsClrGet("on");
            if (onFn.IsCallable)
                onFn.Call(emitter, [JSValue.FromString(eventName), handler]);
        }

        return JSValue.FromObject(promise);
    }
}
