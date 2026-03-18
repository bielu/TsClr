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
public class Timer(EventLoop loop)
{
    [JSExport("setTimeout")]
    public double SetTimeout(JSValue callback, double delay = 0)
    {
        if (!callback.IsCallable)
            throw new JSTypeError("setTimeout callback is not a function");
        return loop.SetTimeout(() => callback.Call(JSValue.Undefined), (int)delay);
    }

    [JSExport("setInterval")]
    public double SetInterval(JSValue callback, double interval = 0)
    {
        if (!callback.IsCallable)
            throw new JSTypeError("setInterval callback is not a function");
        return loop.SetInterval(() => callback.Call(JSValue.Undefined), (int)interval);
    }

    [JSExport("clearTimeout")]
    public void ClearTimeout(double id) => loop.ClearTimeout((int)id);

    [JSExport("clearInterval")]
    public void ClearInterval(double id) => loop.ClearInterval((int)id);

    [JSExport("queueMicrotask")]
    public void QueueMicrotask(JSValue callback)
    {
        if (!callback.IsCallable)
            throw new JSTypeError("queueMicrotask callback is not a function");
        loop.EnqueueMicrotask(() => callback.Call(JSValue.Undefined));
    }
}
