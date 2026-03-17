namespace TsClr.Runtime;

/// <summary>
/// JavaScript Function object.
/// Wraps a CLR delegate with JS calling conventions.
/// Spec reference: 03-runtime-library.md §2.3
/// </summary>
public class JSFunction : JSObject
{
    private readonly Func<JSValue, JSValue[], JSValue> _callTarget;
    private readonly Func<JSValue[], JSValue?, JSValue>? _constructTarget;

    public string FunctionName { get; }
    public int Length { get; } // formal parameter count

    /// <summary>
    /// Closure environment shared between the outer scope and this function.
    /// Each captured variable has a fixed index in the env.
    /// </summary>
    public ClosureEnv? ClosureEnv { get; set; }

    public JSFunction(Func<JSValue, JSValue[], JSValue> callTarget, string name = "", int length = 0)
    {
        _callTarget = callTarget;
        FunctionName = name;
        Length = length;

        // Set up function properties
        Properties["name"] = PropertyDescriptor.Data(new JSString(name), writable: false, enumerable: false, configurable: true);
        Properties["length"] = PropertyDescriptor.Data(new JSNumber(length), writable: false, enumerable: false, configurable: true);
    }

    public JSFunction(
        Func<JSValue, JSValue[], JSValue> callTarget,
        Func<JSValue[], JSValue?, JSValue> constructTarget,
        string name = "", int length = 0)
        : this(callTarget, name, length)
    {
        _constructTarget = constructTarget;
    }

    public override JSValue Call(JSValue thisArg, JSValue[] args)
    {
        if (ClosureEnv != null) TsClr.Runtime.ClosureEnv.Push(ClosureEnv);
        try
        {
            return _callTarget(thisArg, args);
        }
        finally
        {
            if (ClosureEnv != null) TsClr.Runtime.ClosureEnv.Pop();
        }
    }

    public override JSValue Construct(JSValue[] args, JSValue? newTarget = null)
    {
        if (_constructTarget != null)
            return _constructTarget(args, newTarget ?? this);

        // Default construct: create new object with prototype, call as constructor
        var obj = new JSObject();
        var proto = Get(new JSString("prototype"));
        if (proto.Type == JSType.Object)
            obj.Prototype = proto;

        var result = Call(obj, args);

        // If constructor returns an object, use that; otherwise use the new object
        if (result.Type == JSType.Object) return result;
        return obj;
    }

    public override string ToStringJS() => $"function {FunctionName}() {{ [native code] }}";
}

/// <summary>
/// A JSFunction specifically for native (C#) implementations.
/// </summary>
public class JSNativeFunction : JSFunction
{
    public JSNativeFunction(Func<JSValue, JSValue[], JSValue> implementation, string name = "", int length = 0)
        : base(implementation, name, length) { }
}
