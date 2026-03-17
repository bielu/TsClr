using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Node.Modules;

/// <summary>
/// Node.js 'events' module — EventEmitter class.
/// </summary>
public static class EventsModule
{
    public static JSObject Create(Realm realm)
    {
        var events = realm.CreateObject();

        // EventEmitter constructor
        var ctor = new JSFunction(
            (_, __) => CreateEventEmitter(realm),
            (args, _) => CreateEventEmitter(realm),
            "EventEmitter", 0
        );

        events.Set(new JSString("EventEmitter"), ctor);
        events.Set(new JSString("default"), ctor);

        return events;
    }

    private static JSObject CreateEventEmitter(Realm realm)
    {
        var ee = realm.CreateObject();
        var listeners = new Dictionary<string, List<JSValue>>();

        ee.DefineMethod("on", (thisArg, args) =>
        {
            var eventName = args.Length > 0 ? args[0].ToStringJS() : "";
            var fn = args.Length > 1 ? args[1] : JSValue.Undefined;
            if (!listeners.ContainsKey(eventName)) listeners[eventName] = new List<JSValue>();
            listeners[eventName].Add(fn);
            return thisArg;
        }, 2);

        ee.DefineMethod("addListener", (thisArg, args) =>
            thisArg.Get(new JSString("on")).Call(thisArg, args), 2);

        ee.DefineMethod("once", (thisArg, args) =>
        {
            var eventName = args.Length > 0 ? args[0].ToStringJS() : "";
            var fn = args.Length > 1 ? args[1] : JSValue.Undefined;
            var wrapper = new JSNativeFunction((_, callArgs) =>
            {
                thisArg.Get(new JSString("removeListener")).Call(thisArg,
                    [new JSString(eventName), fn]);
                return fn.Call(JSValue.Undefined, callArgs);
            });
            return thisArg.Get(new JSString("on")).Call(thisArg,
                [new JSString(eventName), wrapper]);
        }, 2);

        ee.DefineMethod("off", (thisArg, args) =>
        {
            var eventName = args.Length > 0 ? args[0].ToStringJS() : "";
            var fn = args.Length > 1 ? args[1] : null;
            if (listeners.TryGetValue(eventName, out var list) && fn != null)
                list.Remove(fn);
            return thisArg;
        }, 2);

        ee.DefineMethod("removeListener", (thisArg, args) =>
            thisArg.Get(new JSString("off")).Call(thisArg, args), 2);

        ee.DefineMethod("removeAllListeners", (thisArg, args) =>
        {
            if (args.Length > 0)
                listeners.Remove(args[0].ToStringJS());
            else
                listeners.Clear();
            return thisArg;
        });

        ee.DefineMethod("emit", (thisArg, args) =>
        {
            var eventName = args.Length > 0 ? args[0].ToStringJS() : "";
            var callArgs = args.Length > 1 ? args[1..] : [];
            if (!listeners.TryGetValue(eventName, out var list)) return JSValue.False;
            foreach (var fn in list.ToArray()) // ToArray to allow removal during iteration
                fn.Call(JSValue.Undefined, callArgs);
            return JSValue.True;
        }, 1);

        ee.DefineMethod("listenerCount", (_, args) =>
        {
            var eventName = args.Length > 0 ? args[0].ToStringJS() : "";
            return new JSNumber(listeners.TryGetValue(eventName, out var list) ? list.Count : 0);
        }, 1);

        ee.DefineMethod("eventNames", (_, __) =>
        {
            var result = Realm.Current.CreateArray();
            foreach (var key in listeners.Keys)
                result.Push(new JSString(key));
            return result;
        });

        return ee;
    }
}
