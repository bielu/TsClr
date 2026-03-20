using TsClr.Runtime.CilBinding;

namespace TsClr.Extensions.PackageShims.OnFinished;

/// <summary>
/// Built-in compatible implementation of 'on-finished' npm package.
/// </summary>
[JSExport(Module = "on-finished")]
public static class OnFinishedModule
{
    [JSExport("default")]
    public static JSValue OnFinished(JSValue[] args)
    {
        // on-finished(msg, listener) — calls listener when the response finishes
        var msg = args.Length > 0 ? args[0] : JSValue.Undefined;
        var listener = args.Length > 1 ? args[1] : JSValue.Undefined;
        // For now, just register the listener on the 'finish' event
        if (msg.IsObject && listener.IsCallable)
        {
            var onFn = msg.TsClrGet("on");
            if (onFn.IsCallable)
                onFn.Call(msg, [JSValue.FromString("finish"), listener]);
        }
        return msg;
    }

    [JSExport("isFinished")]
    public static bool IsFinished(JSValue[] args)
    {
        if (args.Length == 0 || !args[0].IsObject) return true;
        var finished = args[0].AsObject().TsClrGet("finished");
        return !finished.IsNullOrUndefined && finished.ToBoolean();
    }
}
