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
    /// </summary>
    public ClosureEnv? ClosureEnv { get; set; }

    // Thread-static reusable arg buffers to avoid JSValue[] allocation for small arities.
    // Safe because JS execution is single-threaded per event loop.
    [ThreadStatic] private static JSValue[]? _buf1;
    [ThreadStatic] private static JSValue[]? _buf2;
    [ThreadStatic] private static JSValue[]? _buf3;

    public JSFunction(Func<JSValue, JSValue[], JSValue> callTarget, string name = "", int length = 0)
    {
        _callTarget = callTarget;
        FunctionName = name;
        Length = length;

        Properties["name"] = PropertyDescriptor.Data(new JSString(name), writable: false, enumerable: false, configurable: true);
        Properties["length"] = PropertyDescriptor.Data(JSNumber.Create(length), writable: false, enumerable: false, configurable: true);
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

    public override JSValue Call(JSValue thisArg)
    {
        if (ClosureEnv != null) TsClr.Runtime.ClosureEnv.Push(ClosureEnv);
        try
        {
            return _callTarget(thisArg, []);
        }
        finally
        {
            if (ClosureEnv != null) TsClr.Runtime.ClosureEnv.Pop();
        }
    }

    public override JSValue Call(JSValue thisArg, JSValue arg0)
    {
        var buf = _buf1 ??= new JSValue[1];
        buf[0] = arg0;
        if (ClosureEnv != null) TsClr.Runtime.ClosureEnv.Push(ClosureEnv);
        try
        {
            return _callTarget(thisArg, buf);
        }
        finally
        {
            if (ClosureEnv != null) TsClr.Runtime.ClosureEnv.Pop();
            buf[0] = null!;
        }
    }

    public override JSValue Call(JSValue thisArg, JSValue arg0, JSValue arg1)
    {
        var buf = _buf2 ??= new JSValue[2];
        buf[0] = arg0;
        buf[1] = arg1;
        if (ClosureEnv != null) TsClr.Runtime.ClosureEnv.Push(ClosureEnv);
        try
        {
            return _callTarget(thisArg, buf);
        }
        finally
        {
            if (ClosureEnv != null) TsClr.Runtime.ClosureEnv.Pop();
            buf[0] = null!;
            buf[1] = null!;
        }
    }

    public override JSValue Call(JSValue thisArg, JSValue arg0, JSValue arg1, JSValue arg2)
    {
        var buf = _buf3 ??= new JSValue[3];
        buf[0] = arg0;
        buf[1] = arg1;
        buf[2] = arg2;
        if (ClosureEnv != null) TsClr.Runtime.ClosureEnv.Push(ClosureEnv);
        try
        {
            return _callTarget(thisArg, buf);
        }
        finally
        {
            if (ClosureEnv != null) TsClr.Runtime.ClosureEnv.Pop();
            buf[0] = null!;
            buf[1] = null!;
            buf[2] = null!;
        }
    }

    public override JSValue Construct(JSValue[] args, JSValue? newTarget = null)
    {
        if (_constructTarget != null)
            return _constructTarget(args, newTarget ?? this);

        var obj = new JSObject();
        var proto = Get("prototype");
        if (proto.Type == JSType.Object)
            obj.Prototype = proto;

        var result = Call(obj, args);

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
