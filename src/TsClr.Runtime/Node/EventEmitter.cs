using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;

namespace TsClr.Runtime.Node;

/// <summary>
///   const ee = new EventEmitter();
///   ee.on("data", (x) => console.log(x));
///   ee.emit("data", 42);
/// </summary>
[JSExport("EventEmitter", Module = "events")]
public class EventEmitter
{
    private readonly Dictionary<string, List<JSValue>> _listeners = new();

    public EventEmitter On(string eventName, JSValue fn)
    {
        if (!_listeners.TryGetValue(eventName, out var list)) { list = []; _listeners[eventName] = list; }
        list.Add(fn);
        return this;
    }

    public EventEmitter AddListener(string eventName, JSValue fn) => On(eventName, fn);

    public EventEmitter Once(string eventName, JSValue fn)
    {
        JSValue wrapper = JSValue.Undefined;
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
        if (!_listeners.TryGetValue(eventName, out var list)) return false;
        foreach (var fn in list.ToArray())
            fn.Call(JSValue.Undefined, callArgs);
        return true;
    }

    public double ListenerCount(string eventName) =>
        _listeners.TryGetValue(eventName, out var list) ? list.Count : 0;

    public JSValue EventNames()
    {
        var result = Realm.Current.CreateArray();
        foreach (var key in _listeners.Keys)
            result.Push(JSValue.FromString(key));
        return JSValue.FromObject(result);
    }
}
