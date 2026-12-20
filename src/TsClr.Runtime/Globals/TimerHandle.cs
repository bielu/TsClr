using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Globals;

/// <summary>
/// What setTimeout and setInterval return, as in Node: an object that clearTimeout takes, and that is the number of the timer where a number is wanted.
/// After unref() the timer does not keep the program running.
/// </summary>
[JSExport]
public class TimerHandle : JSObject
{
    private readonly EventLoop _loop;

    internal TimerHandle(EventLoop loop, int id)
    {
        _loop = loop;
        Id = id;
    }

    [JSIgnore] internal int Id { get; }

    public TimerHandle Ref() => KeepAlive(true);
    public TimerHandle Unref() => KeepAlive(false);
    public bool HasRef() => _loop.KeepsAlive(Id);
    [JSExport("close")] public void Cancel() => _loop.Clear(Id);

    // Where a number is wanted
    public double ValueOf() => Id;

    private TimerHandle KeepAlive(bool keepAlive)
    {
        _loop.SetKeepsAlive(Id, keepAlive);
        return this;
    }

    /// <summary>Cancels what clearTimeout or clearInterval was given: a handle, or the number of one. Anything else is ignored.</summary>
    internal static void Clear(EventLoop loop, JSValue timer)
    {
        if (timer.IsObject && timer.AsObject() is TimerHandle handle) loop.Clear(handle.Id);
        else if (timer.Type is JSType.Number or JSType.String && timer.ToNumber() is >= 0 and < int.MaxValue and var id) loop.Clear((int)id);
    }
}
