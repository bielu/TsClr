using TsClr.Runtime;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// EventTarget, Event, and CustomEvent Web APIs.
/// </summary>
public static class EventTargetApi
{
    private const string ListenersSlot = "[[EventListeners]]";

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
        eventCtor.Set("prototype", eventProto);
        realm.GlobalObject.Set("Event", eventCtor);

        // CustomEvent constructor
        var customEventCtor = new JSFunction(
            (_, args) => CreateCustomEvent(realm, customEventProto, args),
            (args, _) => CreateCustomEvent(realm, customEventProto, args),
            "CustomEvent", 1
        );
        customEventCtor.Set("prototype", customEventProto);
        realm.GlobalObject.Set("CustomEvent", customEventCtor);

        // EventTarget constructor
        var eventTargetCtor = new JSFunction(
            (_, _) => CreateEventTarget(realm, eventTargetProto),
            (_, _) => CreateEventTarget(realm, eventTargetProto),
            "EventTarget", 0
        );
        eventTargetCtor.Set("prototype", eventTargetProto);
        realm.GlobalObject.Set("EventTarget", eventTargetCtor);
    }

    private static JSObject CreateEventPrototype(Realm realm)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        proto.DefineMethod("preventDefault", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
            {
                var cancelable = obj.Get("cancelable");
                if (cancelable.ToBoolean())
                    obj.Set("defaultPrevented", JSValue.True);
            }
            return JSValue.Undefined;
        });

        proto.DefineMethod("stopPropagation", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
                obj.Set("_propagationStopped", JSValue.True);
            return JSValue.Undefined;
        });

        proto.DefineMethod("stopImmediatePropagation", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
            {
                obj.Set("_propagationStopped", JSValue.True);
                obj.Set("_immediateStopped", JSValue.True);
            }
            return JSValue.Undefined;
        });

        return proto;
    }

    private static JSObject CreateCustomEventPrototype(Realm realm, JSObject eventProto)
    {
        var proto = new JSObject
        {
            Prototype = eventProto
        };
        return proto;
    }

    internal static JSObject CreateEvent(Realm realm, JSObject proto, JSValue[] args)
    {
        var type = args.Length > 0 ? args[0].ToStringJS() : "";
        var options = args.Length > 1 && args[1].Type == JSType.Object && args[1].AsObject() is JSObject opts ? opts : null;

        var evt = realm.CreateObject();
        evt.Prototype = proto;
        evt.Set("type", type);
        evt.Set("target", JSValue.Null);
        evt.Set("currentTarget", JSValue.Null);
        evt.Set("bubbles", JSValue.FromBool(options?.Get("bubbles").ToBoolean() ?? false));
        evt.Set("cancelable", JSValue.FromBool(options?.Get("cancelable").ToBoolean() ?? false));
        evt.Set("defaultPrevented", JSValue.False);
        evt.Set("timeStamp", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        return evt;
    }

    private static JSObject CreateCustomEvent(Realm realm, JSObject proto, JSValue[] args)
    {
        var type = args.Length > 0 ? args[0].ToStringJS() : "";
        var options = args.Length > 1 && args[1].Type == JSType.Object && args[1].AsObject() is JSObject opts ? opts : null;

        var evt = realm.CreateObject();
        evt.Prototype = proto;
        evt.Set("type", type);
        evt.Set("target", JSValue.Null);
        evt.Set("currentTarget", JSValue.Null);
        evt.Set("bubbles", JSValue.FromBool(options?.Get("bubbles").ToBoolean() ?? false));
        evt.Set("cancelable", JSValue.FromBool(options?.Get("cancelable").ToBoolean() ?? false));
        evt.Set("defaultPrevented", JSValue.False);
        evt.Set("detail", options?.Get("detail") ?? JSValue.Null);
        evt.Set("timeStamp", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        return evt;
    }

    internal static JSObject CreateEventTarget(Realm realm, JSObject proto)
    {
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        obj.SetInternalSlot(ListenersSlot, new Dictionary<string, List<JSValue>>());
        return obj;
    }

    private static JSObject CreateEventTargetPrototype(Realm realm)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        proto.DefineMethod("addEventListener", (thisArg, args) =>
        {
            if (thisArg.Type != JSType.Object) return JSValue.Undefined;
            var obj = thisArg.AsObject();
            var type = args.Length > 0 ? args[0].ToStringJS() : "";
            var listener = args.Length > 1 ? args[1] : JSValue.Undefined;
            if (!listener.IsCallable) return JSValue.Undefined;

            var map = obj.GetInternalSlot<Dictionary<string, List<JSValue>>>(ListenersSlot);
            if (map == null)
            {
                map = new Dictionary<string, List<JSValue>>();
                obj.SetInternalSlot(ListenersSlot, map);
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
            if (thisArg.Type != JSType.Object) return JSValue.Undefined;
            var obj = thisArg.AsObject();
            var type = args.Length > 0 ? args[0].ToStringJS() : "";
            var listener = args.Length > 1 ? args[1] : JSValue.Undefined;

            var map = obj.GetInternalSlot<Dictionary<string, List<JSValue>>>(ListenersSlot);
            if (map != null && map.TryGetValue(type, out var list))
            {
                list.Remove(listener);
            }
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("dispatchEvent", (thisArg, args) =>
        {
            if (thisArg.Type != JSType.Object) return JSValue.False;
            var obj = thisArg.AsObject();
            var evt = args.Length > 0 ? (args[0].Type == JSType.Object ? args[0].AsObject() : null) : null;
            if (evt == null) return JSValue.False;

            evt.Set("target", JSValue.FromObject(obj));
            evt.Set("currentTarget", JSValue.FromObject(obj));

            var type = evt.Get("type").ToStringJS();
            var map = obj.GetInternalSlot<Dictionary<string, List<JSValue>>>(ListenersSlot);
            if (map != null && map.TryGetValue(type, out var list))
            {
                foreach (var listener in list.ToArray())
                {
                    if (evt.Get("_immediateStopped").ToBoolean()) break;
                    listener.Call(JSValue.FromObject(obj), [JSValue.FromObject(evt)]);
                }
            }

            return JSValue.FromBool(!evt.Get("defaultPrevented").ToBoolean());
        }, 1);

        return proto;
    }
}
