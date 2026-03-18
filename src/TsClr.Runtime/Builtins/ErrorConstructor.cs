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
public class ErrorBinding
{
    public string Name { get; set; }
    public string Message { get; }
    public string Stack { get; }
    public JSValue Cause { get; } = JSValue.Undefined;

    public ErrorBinding(JSValue[] args)
    {
        Name = "Error";
        Message = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : "";
        Stack = BuildStack(Name, Message);

        if (args.Length > 1 && args[1].Type == JSType.Object)
        {
            var cause = args[1].AsObject().Get("cause");
            if (!cause.IsNullOrUndefined) Cause = cause;
        }
    }

    protected ErrorBinding(string name, JSValue[] args)
    {
        Name = name;
        Message = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : "";
        Stack = BuildStack(Name, Message);

        if (args.Length > 1 && args[1].Type == JSType.Object)
        {
            var cause = args[1].AsObject().Get("cause");
            if (!cause.IsNullOrUndefined) Cause = cause;
        }
    }

    [JSExport("toString")]
    public string ErrorToString()
    {
        if (Message.Length == 0) return Name;
        return $"{Name}: {Message}";
    }

    // Error.isError(value) — static on the Error constructor
    public static bool IsError(JSValue[] args)
    {
        if (args.Length == 0) return false;
        var val = args[0];
        if (val.Type != JSType.Object) return false;
        var backing = val.AsObject().GetInternalSlot<object>("[[Backing]]");
        return backing is ErrorBinding;
    }

    [JSIgnore]
    private static string BuildStack(string errorName, string message)
    {
        var sb = new System.Text.StringBuilder();
        sb.AppendLine($"{errorName}: {message}");

        var trace = new System.Diagnostics.StackTrace(true);
        foreach (var frame in trace.GetFrames())
        {
            var method = frame.GetMethod();
            if (method == null) continue;
            var declaringType = method.DeclaringType?.FullName ?? "";
            if (!declaringType.StartsWith("TsClr.Modules.")) continue;

            var funcName = method.Name;
            var displayName = funcName == "$Initialize" ? "<module>" : funcName;
            if (displayName.StartsWith("$")) displayName = displayName.TrimStart('$');

            var sourceLoc = SourceMapRegistry.Lookup(declaringType, funcName);
            if (sourceLoc != null)
                sb.AppendLine($"    at {displayName} ({sourceLoc})");
            else
                sb.AppendLine($"    at {displayName} ({declaringType.Replace("TsClr.Modules.", "")})");
        }

        return sb.ToString().TrimEnd();
    }
}

[JSExport("TypeError")]
public class TypeErrorBinding : ErrorBinding
{
    public TypeErrorBinding(JSValue[] args) : base("TypeError", args) { }
}

[JSExport("RangeError")]
public class RangeErrorBinding : ErrorBinding
{
    public RangeErrorBinding(JSValue[] args) : base("RangeError", args) { }
}

[JSExport("ReferenceError")]
public class ReferenceErrorBinding : ErrorBinding
{
    public ReferenceErrorBinding(JSValue[] args) : base("ReferenceError", args) { }
}

[JSExport("SyntaxError")]
public class SyntaxErrorBinding : ErrorBinding
{
    public SyntaxErrorBinding(JSValue[] args) : base("SyntaxError", args) { }
}
