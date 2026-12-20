using System.Reflection;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const err = new Error("something went wrong");
///   err.message  // "something went wrong"
///   err.name     // "Error"
///   err.stack    // stack trace
///
/// C# inheritance maps to JS prototype inheritance:
///   TypeError.prototype → Error.prototype
/// </summary>
[JSExport("Error")]
public class Error : JSObject
{
    // Read by native code; the JS-visible name, message, stack and cause are own properties (SyncOwnProperties), and
    // name and message also sit on the prototype as writable data properties, so these are not exported
    [JSIgnore] public string Name { get; set; }
    [JSIgnore] public string Message { get; }
    [JSIgnore] public string Stack => _stack ??= DescribeStack();
    [JSIgnore] public JSValue Cause { get; } = JSValue.Undefined;

    private readonly bool _hasCause;

    // Most errors are caught without a look at their stack, so it is put into words when something reads it
    private readonly System.Diagnostics.StackTrace _trace = new(fNeedFileInfo: false);
    private string? _stack;

    public Error(JSValue[] args)
    {
        Name = "Error";
        Message = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : "";

        if (args.Length > 1 && args[1].Type == JSType.Object)
        {
            _hasCause = args[1].AsObject().TsClrHas("cause");
            if (_hasCause) Cause = args[1].AsObject().TsClrGet("cause");
        }

        // Store as own properties so CopyProperties works for subclass super() calls
        SyncOwnProperties(args.Length > 0 && !args[0].IsUndefined);
    }

    protected Error(string name, JSValue[] args)
    {
        Name = name;
        Message = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : "";

        if (args.Length > 1 && args[1].Type == JSType.Object)
        {
            _hasCause = args[1].AsObject().TsClrHas("cause");
            if (_hasCause) Cause = args[1].AsObject().TsClrGet("cause");
        }

        SyncOwnProperties(args.Length > 0 && !args[0].IsUndefined);
    }

    /// <summary>
    /// Store name, message, stack as own JS properties so CopyProperties works
    /// when a user-defined class extends Error and calls super().
    /// </summary>
    [JSIgnore]
    private void SyncOwnProperties(bool hasMessage)
    {
        // Not enumerable, as in the language (Object.keys(error) and JSON.stringify(error) do not list them). The message
        // is an own property only when one was given (§20.5.1.1): without it a class that extends Error can supply a
        // message getter on its prototype, as zod 3's ZodError does
        if (_hasCause) DefineOwnProperty("cause", PropertyDescriptor.Data(Cause, writable: true, enumerable: false, configurable: true));
        foreach (var (key, value) in new[] { ("name", Name), ("message", Message) })
        {
            if (key == "message" && !hasMessage) continue;
            DefineOwnProperty(key, PropertyDescriptor.Data(JSValue.FromString(value), writable: true, enumerable: false, configurable: true));
        }
        DefineOwnProperty("stack", PropertyDescriptor.Lazy(this, static error => JSValue.FromString(((Error)error).Stack), writable: true, enumerable: false, configurable: true));
    }

    /// <summary>Error.prototype.toString (§20.5.3.4): reads name and message from this, so it works on a subclass instance too</summary>
    [JSIgnore]
    public static JSValue ToStringOf(JSValue thisArg, JSValue[] args)
    {
        if (!thisArg.IsObject) throw new JSTypeError("Error.prototype.toString called on a non-object");
        var obj = thisArg.AsObject();
        var name = obj.TsClrGet("name");
        var message = obj.TsClrGet("message");
        var n = name.IsUndefined ? "Error" : name.ToStringJS();
        var m = message.IsUndefined ? "" : message.ToStringJS();
        if (n.Length == 0) return JSValue.FromString(m);
        if (m.Length == 0) return JSValue.FromString(n);
        return JSValue.FromString($"{n}: {m}");
    }

    // Error.isError(value) — static on the Error constructor
    public static bool IsError(JSValue[] args)
    {
        if (args.Length == 0) return false;
        var val = args[0];
        if (val.Type != JSType.Object) return false;
        var backing = val.AsObject().GetInternalSlot<object>("[[Backing]]");
        return backing is Error;
    }

    [JSIgnore]
    private string DescribeStack()
    {
        var sb = new System.Text.StringBuilder();
        sb.AppendLine($"{Name}: {Message}");

        foreach (var frame in _trace.GetFrames())
        {
            var method = frame.GetMethod();
            if (method == null) continue;
            var declaringType = method.DeclaringType?.FullName ?? "";
            // Filter to compiled module frames — identified by [CompiledModule] or legacy prefix
            var hasAttr = method.DeclaringType?.GetCustomAttribute<CompiledModuleAttribute>() != null;
            if (!hasAttr && !declaringType.StartsWith("TsClr.Modules.")) continue;

            var funcName = method.Name;
            var displayName = funcName == "$Initialize" ? "<module>" : funcName;
            if (displayName.StartsWith("$")) displayName = displayName.TrimStart('$');

            var sourceLoc = SourceMapRegistry.Lookup(declaringType, funcName);
            if (sourceLoc != null)
                sb.AppendLine($"    at {displayName} ({sourceLoc})");
            else
                sb.AppendLine($"    at {displayName} ({declaringType})");
        }

        return sb.ToString().TrimEnd();
    }
}

/// <summary>new AggregateError(errors, message, options): several errors as one, also what Promise.any rejects with</summary>
[JSExport("AggregateError")]
public class AggregateError : Error
{
    public AggregateError(JSValue[] args) : base("AggregateError", args.Length > 1 ? args[1..] : [])
    {
        var errors = Environment.Realm.Current.CreateArray(Operations.JSRuntime.Iterate(args.Length > 0 ? args[0] : JSValue.Undefined));
        DefineOwnProperty("errors", PropertyDescriptor.Data(JSValue.FromObject(errors), writable: true, enumerable: false, configurable: true));
    }
}

[JSExport("TypeError")]
public class TypeError(JSValue[] args) : Error("TypeError", args);

[JSExport("RangeError")]
public class RangeError(JSValue[] args) : Error("RangeError", args);

[JSExport("ReferenceError")]
public class ReferenceError(JSValue[] args) : Error("ReferenceError", args);

[JSExport("SyntaxError")]
public class SyntaxError(JSValue[] args) : Error("SyntaxError", args);

[JSExport("URIError")]
public class URIError(JSValue[] args) : Error("URIError", args);

[JSExport("EvalError")]
public class EvalError(JSValue[] args) : Error("EvalError", args);
