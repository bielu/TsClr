using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
///   const evt = new Event("click", { bubbles: true });
///   evt.type            // "click"
///   evt.preventDefault()
/// </summary>
[JSExport("Event")]
public class Event : JSObject
{
    public string Type { get; }
    public bool Bubbles { get; }
    public bool Cancelable { get; }
    public bool DefaultPrevented { get; private set; }
    public JSValue Target { get; internal set; } = JSValue.Null;
    public JSValue CurrentTarget { get; internal set; } = JSValue.Null;
    public double TimeStamp { get; } = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    [JSIgnore] internal bool PropagationStopped { get; private set; }
    [JSIgnore] internal bool ImmediateStopped { get; private set; }

    public Event(JSValue[] args)
    {
        Type = args.Length > 0 ? args[0].ToStringJS() : "";
        var options = args.Length > 1 && args[1].Type == JSType.Object ? args[1].AsObject() : null;
        Bubbles = options?.TsClrGet("bubbles").ToBoolean() ?? false;
        Cancelable = options?.TsClrGet("cancelable").ToBoolean() ?? false;
    }

    internal Event(string type, bool bubbles = false, bool cancelable = false)
    {
        Type = type;
        Bubbles = bubbles;
        Cancelable = cancelable;
    }

    public void PreventDefault()
    {
        if (Cancelable) DefaultPrevented = true;
    }

    public void StopPropagation() => PropagationStopped = true;
    public void StopImmediatePropagation() { PropagationStopped = true; ImmediateStopped = true; }
}

/// <summary>
///   const evt = new CustomEvent("myevent", { detail: { foo: 1 } });
///   evt.detail  // { foo: 1 }
/// </summary>
[JSExport("CustomEvent")]
public class CustomEvent : Event
{
    public JSValue Detail { get; }

    public CustomEvent(JSValue[] args) : base(args)
    {
        var options = args.Length > 1 && args[1].Type == JSType.Object ? args[1].AsObject() : null;
        Detail = options?.TsClrGet("detail") ?? JSValue.Null;
    }
}

/// <summary>
///   const target = new EventTarget();
///   target.addEventListener("click", fn);
///   target.dispatchEvent(new Event("click"));
/// </summary>
[JSExport("EventTarget")]
public class EventTargetBinding : JSObject
{
    private readonly Dictionary<string, List<JSValue>> _listeners = new();

    public void AddEventListener(string type, JSValue callback)
    {
        if (!callback.IsCallable) return;
        if (!_listeners.TryGetValue(type, out var list)) { list = []; _listeners[type] = list; }
        if (!list.Contains(callback)) list.Add(callback);
    }

    public void RemoveEventListener(string type, JSValue callback)
    {
        if (_listeners.TryGetValue(type, out var list)) list.Remove(callback);
    }

    public bool DispatchEvent(JSValue[] args)
    {
        if (args.Length == 0) return false;
        var evtValue = args[0];
        if (evtValue.Type != JSType.Object) return false;
        var evtObj = evtValue.AsObject();

        // Try to get the backing Event instance
        var backing = evtObj.GetInternalSlot<object>("[[Backing]]");
        var selfValue = JSBindingRegistry.Wrap(Realm.Current, this);

        if (backing is Event evt)
        {
            evt.Target = selfValue;
            evt.CurrentTarget = selfValue;

            if (_listeners.TryGetValue(evt.Type, out var list))
            {
                foreach (var listener in list.ToArray())
                {
                    if (evt.ImmediateStopped) break;
                    listener.Call(selfValue, [evtValue]);
                }
            }
            return !evt.DefaultPrevented;
        }

        // Fallback: plain JSObject event
        evtObj.TsClrSet("target", selfValue);
        evtObj.TsClrSet("currentTarget", selfValue);

        var type = evtObj.TsClrGet("type").ToStringJS();
        if (_listeners.TryGetValue(type, out var listeners))
        {
            foreach (var listener in listeners.ToArray())
                listener.Call(selfValue, [evtValue]);
        }
        return !evtObj.TsClrGet("defaultPrevented").ToBoolean();
    }
}
