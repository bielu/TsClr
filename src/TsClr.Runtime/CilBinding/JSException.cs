namespace TsClr.Runtime.CilBinding;

/// <summary>
/// .NET exception wrapping a JavaScript thrown value.
/// Spec reference: 03-runtime-library.md §7
/// </summary>
public class JSException(JSValue value) : Exception(SafeToString(value))
{
    public JSValue ErrorValue { get; } = value;

    private static string SafeToString(JSValue value)
    {
        try { return value.ToStringJS(); }
        catch { return "[object]"; }
    }
}

public class JSTypeError(string message) : JSException(JSErrorHelper.CreateErrorObject("TypeError", message));
public class JSReferenceError(string message) : JSException(JSErrorHelper.CreateErrorObject("ReferenceError", message));
public class JSEvalError(string message) : JSException(JSErrorHelper.CreateErrorObject("EvalError", message));
public class JSRangeError(string message) : JSException(JSErrorHelper.CreateErrorObject("RangeError", message));
public class JSSyntaxError(string message) : JSException(JSErrorHelper.CreateErrorObject("SyntaxError", message));

internal static class JSErrorHelper
{
    /// <summary>Create a proper Error object with name, message, and constructor properties.</summary>
    internal static JSValue CreateErrorObject(string name, string message)
    {
        var realm = Environment.Realm.Current;
        if (realm == null)
        {
            return new JSString($"{name}: {message}"); // Fallback during early init
        }

        var errObj = realm.CreateObject();
        void Define(string key, string value) =>
            errObj.DefineOwnProperty(key, PropertyDescriptor.Data(value, writable: true, enumerable: false, configurable: true));
        Define("stack", $"{name}: {message}");
        Define("message", message);
        try
        {
            var ctor = realm.GlobalObject.TsClrGet(name);
            if (!ctor.IsCallable) Define("name", name);
            // Set prototype to the error constructor's prototype
            var proto = ctor.IsCallable ? ctor.TsClrGet("prototype") : JSValue.Undefined;
            if (proto.IsObject) errObj.Prototype = proto.AsObject();
            else
            {
                // a name with no constructor of its own (AbortError, TimeoutError) is still an Error
                var errorProto = realm.GlobalObject.TsClrGet("Error").TsClrGet("prototype");
                if (errorProto.IsObject) errObj.Prototype = errorProto.AsObject();
            }
        }
        catch { Define("name", name); /* while the realm is being set up */ }
        return errObj;
    }
}
