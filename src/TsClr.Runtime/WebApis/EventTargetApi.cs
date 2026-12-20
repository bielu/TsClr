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
///   new MessageEvent("message", { data, origin, lastEventId }): what an EventSource or a port gives
/// </summary>
[JSExport("MessageEvent")]
public class MessageEvent : Event
{
    public JSValue Data { get; }
    public string Origin { get; }
    public string LastEventId { get; }
    public JSValue Source { get; }

    public MessageEvent(JSValue[] args) : base(args)
    {
        var options = args.Length > 1 && args[1].Type == JSType.Object ? args[1].AsObject() : null;
        JSValue Option(string name) => options?.TsClrGet(name) ?? JSValue.Undefined;
        Data = Option("data") is { IsUndefined: false } data ? data : JSValue.Null;
        Origin = Option("origin") is { IsUndefined: false } origin ? origin.ToStringJS() : "";
        LastEventId = Option("lastEventId") is { IsUndefined: false } id ? id.ToStringJS() : "";
        Source = Option("source") is { IsUndefined: false } source ? source : JSValue.Null;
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
    private readonly Dictionary<string, List<Listener>> _listeners = new();

    private sealed record Listener(JSValue Callback, bool Capture, bool Once)
    {
        public bool Removed { get; set; }
    }

    public void AddEventListener(JSValue[] args)
    {
        var type = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        var callback = args.Length > 1 ? args[1] : JSValue.Undefined;
        if (!callback.IsObject && !callback.IsCallable) return;
        var options = args.Length > 2 && args[2].IsObject ? args[2].AsObject() : null;
        var capture = options?.TsClrGet("capture").ToBoolean() ?? (args.Length > 2 && args[2].ToBoolean());

        if (options?.TsClrGet("signal") is { IsObject: true } signal && signal.AsObject() is AbortSignal abort)
        {
            if (abort.Aborted) return;
            abort.Token.Register(() => Remove(type, callback, capture));
        }

        if (!_listeners.TryGetValue(type, out var list)) { list = []; _listeners[type] = list; }
        if (Find(list, callback, capture) != null) return;
        list.Add(new Listener(callback, capture, options?.TsClrGet("once").ToBoolean() ?? false));
    }

    public void RemoveEventListener(JSValue[] args)
    {
        if (args.Length < 2) return;
        var capture = args.Length > 2 && (args[2].IsObject ? args[2].AsObject().TsClrGet("capture").ToBoolean() : args[2].ToBoolean());
        Remove(args[0].ToStringJS(), args[1], capture);
    }

    private static Listener? Find(List<Listener> list, JSValue callback, bool capture) =>
        list.Find(l => l.Capture == capture && l.Callback.Equals(callback));

    private void Remove(string type, JSValue callback, bool capture)
    {
        if (!_listeners.TryGetValue(type, out var list) || Find(list, callback, capture) is not { } listener) return;
        listener.Removed = true; // also for an event that is being dispatched
        list.Remove(listener);
    }

    public bool DispatchEvent(JSValue[] args)
    {
        if (args.Length == 0 || !args[0].IsObject)
            throw new JSTypeError("The \"event\" argument must be an instance of Event");
        var value = args[0];
        var target = value.AsObject();
        var self = JSValue.FromObject(this);

        if (target is Event evt)
        {
            evt.Target = self;
            evt.CurrentTarget = self;
            Notify(evt.Type, value, () => evt.ImmediateStopped);
            evt.CurrentTarget = JSValue.Null;
            return !evt.DefaultPrevented;
        }

        // an event of another implementation, such as a class of the program
        target.TsClrSet("target", self);
        target.TsClrSet("currentTarget", self);
        Notify(target.TsClrGet("type").ToStringJS(), value, () => false);
        return !target.TsClrGet("defaultPrevented").ToBoolean();
    }

    private void Notify(string type, JSValue evt, Func<bool> stopped)
    {
        var self = JSValue.FromObject(this);
        if (_listeners.TryGetValue(type, out var list))
        {
            foreach (var listener in list.ToArray())
            {
                if (stopped()) return;
                if (listener.Removed) continue;
                if (listener.Once) Remove(type, listener.Callback, listener.Capture);
                Invoke(listener.Callback, self, evt);
            }
        }
        // The handler property of a signal (onabort); a browser orders it by when it was set, here it comes last.
        // Other classes that have such properties call them themselves.
        if (this is not AbortSignal) return;
        var handler = TsClrGet("on" + type);
        if (handler.IsCallable && !stopped()) Invoke(handler, self, evt);
    }

    /// <summary>An error of one listener does not keep the others from running; it is reported as an uncaught one</summary>
    private static void Invoke(JSValue callback, JSValue self, JSValue evt)
    {
        try
        {
            if (callback.IsCallable) { callback.Call(self, [evt]); return; }
            var handle = callback.AsObject().TsClrGet("handleEvent");
            if (handle.IsCallable) handle.Call(callback, [evt]);
        }
        catch (JSException e)
        {
            if (Async.EventLoop.Current is not { } loop) throw;
            loop.EnqueueMicrotask(() => System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e).Throw());
        }
    }
}
