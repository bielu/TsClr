using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Globals;

/// <summary>
/// Timer globals: setTimeout, setInterval, clearTimeout, clearInterval, queueMicrotask.
///
/// Instance-based binding — the EventLoop is injected via constructor,
/// not resolved from ambient static state. This makes it testable and
/// explicit about its dependencies.
///
/// Registration:
///   var timers = new TimerBindings(eventLoop);
///   JSBindingRegistry.Install(realm, timers);
/// </summary>
[JSExport]
public class Timer : JSObject
{
    private readonly EventLoop loop;
    public Timer(EventLoop loop) { this.loop = loop; }
    [JSExport("setTimeout")]
    public TimerHandle SetTimeout(JSValue[] args)
    {
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var delay = args.Length > 1 ? args[1].ToNumber() : 0;
        if (!callback.IsCallable)
            throw new JSTypeError("setTimeout callback is not a function");
        var extraArgs = args.Length > 2 ? args[2..] : Array.Empty<JSValue>();
        return new TimerHandle(loop, loop.SetTimeout(() => callback.Call(JSValue.Undefined, extraArgs), (int)delay));
    }

    [JSExport("setInterval")]
    public TimerHandle SetInterval(JSValue[] args)
    {
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var interval = args.Length > 1 ? args[1].ToNumber() : 0;
        if (!callback.IsCallable)
            throw new JSTypeError("setInterval callback is not a function");
        var extraArgs = args.Length > 2 ? args[2..] : Array.Empty<JSValue>();
        return new TimerHandle(loop, loop.SetInterval(() => callback.Call(JSValue.Undefined, extraArgs), (int)interval));
    }

    [JSExport("clearTimeout")]
    public void ClearTimeout(JSValue timer) => TimerHandle.Clear(loop, timer);

    [JSExport("clearInterval")]
    public void ClearInterval(JSValue timer) => TimerHandle.Clear(loop, timer);

    [JSExport("setImmediate")]
    public double SetImmediate(JSValue[] args)
    {
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (!callback.IsCallable)
            throw new JSTypeError("setImmediate callback is not a function");
        var callArgs = args.Length > 1 ? args[1..] : Array.Empty<JSValue>();
        // setImmediate runs on the next event loop iteration — use microtask for immediate dispatch
        loop.EnqueueMicrotask(() => callback.Call(JSValue.Undefined, callArgs));
        return 0; // no cancel ID needed for microtask-based immediate
    }

    [JSExport("clearImmediate")]
    public void ClearImmediate(double id) => loop.ClearTimeout((int)id);

    [JSExport("queueMicrotask")]
    public void QueueMicrotask(JSValue callback)
    {
        if (!callback.IsCallable)
            throw new JSTypeError("queueMicrotask callback is not a function");
        loop.EnqueueMicrotask(() => callback.Call(JSValue.Undefined));
    }
}
