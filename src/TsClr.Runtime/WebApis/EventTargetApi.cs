using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// EventTarget, Event, and CustomEvent Web APIs.
/// </summary>
public static class EventTargetApi
{
    private static readonly Dictionary<int, Dictionary<string, List<JSValue>>> _listeners = new();

    public static void Install(Realm realm)
    {
        var eventProto = CreateEventPrototype(realm);
        var customEventProto = CreateCustomEventPrototype(realm, eventProto);
        var eventTargetProto = CreateEventTargetPrototype(realm);

        // Event constructor
        var eventCtor = new JSFunction(
            (_, args) => CreateEvent(realm, eventProto, args),
            (args, _) => CreateEvent(realm, eventProto, args),
            "Event", 1
        );
        eventCtor.Set(new JSString("prototype"), eventProto);
        realm.GlobalObject.Set(new JSString("Event"), eventCtor);

        // CustomEvent constructor
        var customEventCtor = new JSFunction(
            (_, args) => CreateCustomEvent(realm, customEventProto, args),
            (args, _) => CreateCustomEvent(realm, customEventProto, args),
            "CustomEvent", 1
        );
        customEventCtor.Set(new JSString("prototype"), customEventProto);
        realm.GlobalObject.Set(new JSString("CustomEvent"), customEventCtor);

        // EventTarget constructor
        var eventTargetCtor = new JSFunction(
            (_, _) => CreateEventTarget(realm, eventTargetProto),
            (_, _) => CreateEventTarget(realm, eventTargetProto),
            "EventTarget", 0
        );
        eventTargetCtor.Set(new JSString("prototype"), eventTargetProto);
        realm.GlobalObject.Set(new JSString("EventTarget"), eventTargetCtor);
    }

    private static JSObject CreateEventPrototype(Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("preventDefault", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                var cancelable = obj.Get(new JSString("cancelable"));
                if (cancelable.ToBoolean())
                    obj.Set(new JSString("defaultPrevented"), JSValue.True);
            }
            return JSValue.Undefined;
        });

        proto.DefineMethod("stopPropagation", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
                obj.Set(new JSString("_propagationStopped"), JSValue.True);
            return JSValue.Undefined;
        });

        proto.DefineMethod("stopImmediatePropagation", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                obj.Set(new JSString("_propagationStopped"), JSValue.True);
                obj.Set(new JSString("_immediateStopped"), JSValue.True);
            }
            return JSValue.Undefined;
        });

        return proto;
    }

    private static JSObject CreateCustomEventPrototype(Realm realm, JSObject eventProto)
    {
        var proto = new JSObject();
        proto.Prototype = eventProto;
        return proto;
    }

    internal static JSObject CreateEvent(Realm realm, JSObject proto, JSValue[] args)
    {
        var type = args.Length > 0 ? args[0].ToStringJS() : "";
        var options = args.Length > 1 && args[1] is JSObject opts ? opts : null;

        var evt = realm.CreateObject();
        evt.Prototype = proto;
        evt.Set(new JSString("type"), new JSString(type));
        evt.Set(new JSString("target"), JSValue.Null);
        evt.Set(new JSString("currentTarget"), JSValue.Null);
        evt.Set(new JSString("bubbles"), JSValue.FromBool(options?.Get(new JSString("bubbles")).ToBoolean() ?? false));
        evt.Set(new JSString("cancelable"), JSValue.FromBool(options?.Get(new JSString("cancelable")).ToBoolean() ?? false));
        evt.Set(new JSString("defaultPrevented"), JSValue.False);
        evt.Set(new JSString("timeStamp"), new JSNumber(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
        return evt;
    }

    private static JSObject CreateCustomEvent(Realm realm, JSObject proto, JSValue[] args)
    {
        var type = args.Length > 0 ? args[0].ToStringJS() : "";
        var options = args.Length > 1 && args[1] is JSObject opts ? opts : null;

        var evt = realm.CreateObject();
        evt.Prototype = proto;
        evt.Set(new JSString("type"), new JSString(type));
        evt.Set(new JSString("target"), JSValue.Null);
        evt.Set(new JSString("currentTarget"), JSValue.Null);
        evt.Set(new JSString("bubbles"), JSValue.FromBool(options?.Get(new JSString("bubbles")).ToBoolean() ?? false));
        evt.Set(new JSString("cancelable"), JSValue.FromBool(options?.Get(new JSString("cancelable")).ToBoolean() ?? false));
        evt.Set(new JSString("defaultPrevented"), JSValue.False);
        evt.Set(new JSString("detail"), options?.Get(new JSString("detail")) ?? JSValue.Null);
        evt.Set(new JSString("timeStamp"), new JSNumber(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
        return evt;
    }

    internal static JSObject CreateEventTarget(Realm realm, JSObject proto)
    {
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        _listeners[obj.GetHashCode()] = new Dictionary<string, List<JSValue>>();
        return obj;
    }

    private static JSObject CreateEventTargetPrototype(Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("addEventListener", (thisArg, args) =>
        {
            if (thisArg is not JSObject obj) return JSValue.Undefined;
            var type = args.Length > 0 ? args[0].ToStringJS() : "";
            var listener = args.Length > 1 ? args[1] : JSValue.Undefined;
            if (!listener.IsCallable) return JSValue.Undefined;

            if (!_listeners.TryGetValue(obj.GetHashCode(), out var map))
            {
                map = new Dictionary<string, List<JSValue>>();
                _listeners[obj.GetHashCode()] = map;
            }
            if (!map.TryGetValue(type, out var list))
            {
                list = new List<JSValue>();
                map[type] = list;
            }
            if (!list.Contains(listener))
                list.Add(listener);
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("removeEventListener", (thisArg, args) =>
        {
            if (thisArg is not JSObject obj) return JSValue.Undefined;
            var type = args.Length > 0 ? args[0].ToStringJS() : "";
            var listener = args.Length > 1 ? args[1] : JSValue.Undefined;

            if (_listeners.TryGetValue(obj.GetHashCode(), out var map) &&
                map.TryGetValue(type, out var list))
            {
                list.Remove(listener);
            }
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("dispatchEvent", (thisArg, args) =>
        {
            if (thisArg is not JSObject obj) return JSValue.False;
            var evt = args.Length > 0 ? args[0] as JSObject : null;
            if (evt == null) return JSValue.False;

            evt.Set(new JSString("target"), obj);
            evt.Set(new JSString("currentTarget"), obj);

            var type = evt.Get(new JSString("type")).ToStringJS();
            if (_listeners.TryGetValue(obj.GetHashCode(), out var map) &&
                map.TryGetValue(type, out var list))
            {
                foreach (var listener in list.ToArray())
                {
                    if (evt.Get(new JSString("_immediateStopped")).ToBoolean()) break;
                    listener.Call(obj, [evt]);
                }
            }

            return JSValue.FromBool(!evt.Get(new JSString("defaultPrevented")).ToBoolean());
        }, 1);

        return proto;
    }
}
