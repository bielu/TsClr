using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import { setTimeout } from 'timers/promises';
///   const result = await setTimeout(1000, 'done');
/// </summary>
[JSExport(Module = "timers/promises")]
public static class TimersPromises
{
    [JSExport("setTimeout")]
    public static JSValue SetTimeout(JSValue[] args)
    {
        var delay = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var value = args.Length > 1 ? args[1] : JSValue.Undefined;
        var promise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };
        var loop = EventLoop.Current;
        if (loop != null)
        {
            loop.SetTimeout(() => promise.Resolve(value), delay);
        }
        else
        {
            promise.Resolve(value);
        }
        return promise;
    }

    [JSExport("setImmediate")]
    public static JSValue SetImmediate(JSValue[] args)
    {
        var value = args.Length > 0 ? args[0] : JSValue.Undefined;
        var promise = new JSPromise { Prototype = Realm.Current.ObjectPrototype };
        var loop = EventLoop.Current;
        if (loop != null)
        {
            loop.EnqueueMicrotask(() => promise.Resolve(value));
        }
        else
        {
            promise.Resolve(value);
        }
        return promise;
    }
}
