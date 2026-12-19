using TsClr.Runtime.Environment;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// JavaScript Function object.
/// Wraps a CLR delegate with JS calling conventions.
/// </summary>
public class JSFunction : JSObject
{
    private readonly Func<JSValue, JSValue[], JSValue> _callTarget;
    private readonly Func<JSValue[], JSValue?, JSValue>? _constructTarget;

    public string FunctionName { get; }
    public int Length { get; }
    private bool _isArrow;
    public bool IsArrow
    {
        get => _isArrow;
        set
        {
            _isArrow = value;
            if (value)
            {
                // Arrow functions don't have .prototype (ES §14.2.17)
                Properties.Remove("prototype");
            }
        }
    }
    /// <summary>True if this is a generator function (cannot be used as constructor)</summary>
    public bool IsGenerator
    {
        get;
        set
        {
            field = value;
            if (value && Realm.Current.GeneratorFunctionPrototype is { } proto) Prototype = proto;
        }
    }

    /// <summary>Call it on a generator function that is async too</summary>
    public void MarkAsyncGenerator() => Prototype = Realm.Current.AsyncGeneratorFunctionPrototype;

    public ClosureEnv? ClosureEnv { get; set; }
    /// <summary>Lexically bound `this` for arrow functions</summary>
    public JSValue? BoundThisValue { get; set; }

    /// <summary>Thread-local current callee for arguments.callee support</summary>
    [ThreadStatic] public static JSFunction? CurrentCallee;

    /// <summary>Thread-local new.target value: the constructor function when called with new, undefined otherwise</summary>
    [ThreadStatic] public static JSValue CurrentNewTarget;

    [ThreadStatic] private static JSValue[]? _buf1;
    [ThreadStatic] private static JSValue[]? _buf2;
    [ThreadStatic] private static JSValue[]? _buf3;
    [ThreadStatic] private static JSValue[]? _buf4;
    [ThreadStatic] private static JSValue[]? _buf5;
    [ThreadStatic] private static JSValue[]? _buf6;

    public JSFunction(Func<JSValue, JSValue[], JSValue> callTarget, string name = "", int length = 0)
    {
        _callTarget = callTarget;
        FunctionName = name;
        Length = length;
        Properties["length"] = PropertyDescriptor.Data(JSValue.FromDouble(length), writable: false, enumerable: false, configurable: true);
        Properties["name"] = PropertyDescriptor.Data(JSValue.FromString(name), writable: false, enumerable: false, configurable: true);

        // Set Function.prototype for call/apply/bind support
        try {
            Prototype ??= Realm.Current.FunctionPrototype;
        } catch { /* Realm not yet initialized */ }

        // Every non-arrow function gets a .prototype property (ES spec §10.2.5)
        // with a .constructor back-reference
        Properties["prototype"] = PropertyDescriptor.Lazy(this, CreatePrototypeObject, writable: true, enumerable: false, configurable: true);
    }

    private static JSValue CreatePrototypeObject(object function)
    {
        var proto = new JSObject(1);
        try { proto.Prototype = Realm.Current.ObjectPrototype; } catch { /* Realm not yet initialized */ }
        proto.DefineOwnProperty("constructor", PropertyDescriptor.Data(
            JSValue.FromObject((JSFunction)function), writable: true, enumerable: false, configurable: true));
        return JSValue.FromObject(proto);
    }

    public JSFunction(
        Func<JSValue, JSValue[], JSValue> callTarget,
        Func<JSValue[], JSValue?, JSValue> constructTarget,
        string name = "", int length = 0)
        : this(callTarget, name, length)
    {
        _constructTarget = constructTarget;
    }

    // Deep recursion is a RangeError a script can catch, as in Node; without this the process dies on the stack overflow.
    // The depth is capped well before the stack runs out because a catch block runs on top of the frames it caught
    // (it needs room of its own); the stack check is the backstop for threads with a small stack.
    /// <summary>How deep calls may nest before a RangeError; a host that runs scripts on a thread with a large stack can raise it</summary>
    public static int MaxCallDepth { get; set; } = 3000;
    [ThreadStatic] private static int _callDepth;
    [ThreadStatic] private static bool _buildingStackError;

    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.AggressiveInlining)]
    private static void EnterCall()
    {
        if (++_callDepth > MaxCallDepth || !System.Runtime.CompilerServices.RuntimeHelpers.TryEnsureSufficientExecutionStack())
            ThrowStackOverflow();
    }

    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private static void ThrowStackOverflow()
    {
        // Making the error calls JS code (its toString), which comes back here: let that run in the room that is left
        if (_buildingStackError) return;
        _buildingStackError = true;
        _callDepth--; // the call that is refused never runs its finally
        try { throw new JSRangeError("Maximum call stack size exceeded"); }
        finally { _buildingStackError = false; }
    }

    public JSValue Call(JSValue thisArg, JSValue[] args)
    {
        EnterCall();
        var effectiveThis = _isArrow && BoundThisValue.HasValue ? BoundThisValue.Value : thisArg;
        var prevCallee = CurrentCallee;
        var prevNewTarget = CurrentNewTarget;
        CurrentCallee = this;
        if (!_isArrow) CurrentNewTarget = JSValue.Undefined;
        if (ClosureEnv != null) ClosureEnv.Push(ClosureEnv);
        try { return _callTarget(effectiveThis, args); }
        finally { _callDepth--; if (ClosureEnv != null) ClosureEnv.Pop(); CurrentCallee = prevCallee; CurrentNewTarget = prevNewTarget; }
    }

    public JSValue Call(JSValue thisArg)
    {
        EnterCall();
        var effectiveThis = _isArrow && BoundThisValue.HasValue ? BoundThisValue.Value : thisArg;
        var prevCallee = CurrentCallee;
        var prevNewTarget = CurrentNewTarget;
        CurrentCallee = this;
        if (!_isArrow) CurrentNewTarget = JSValue.Undefined;
        if (ClosureEnv != null) ClosureEnv.Push(ClosureEnv);
        try { return _callTarget(effectiveThis, Array.Empty<JSValue>()); }
        finally { _callDepth--; if (ClosureEnv != null) ClosureEnv.Pop(); CurrentCallee = prevCallee; CurrentNewTarget = prevNewTarget; }
    }

    public JSValue Call(JSValue thisArg, JSValue arg0)
    {
        EnterCall();
        var buf = _buf1 ??= new JSValue[1];
        buf[0] = arg0;
        var effectiveThis = _isArrow && BoundThisValue.HasValue ? BoundThisValue.Value : thisArg;
        var prevCallee = CurrentCallee;
        var prevNewTarget = CurrentNewTarget;
        CurrentCallee = this;
        if (!_isArrow) CurrentNewTarget = JSValue.Undefined;
        if (ClosureEnv != null) ClosureEnv.Push(ClosureEnv);
        try { return _callTarget(effectiveThis, buf); }
        finally { _callDepth--; if (ClosureEnv != null) ClosureEnv.Pop(); buf[0] = default; CurrentCallee = prevCallee; CurrentNewTarget = prevNewTarget; }
    }

    public JSValue Call(JSValue thisArg, JSValue arg0, JSValue arg1)
    {
        EnterCall();
        var buf = _buf2 ??= new JSValue[2];
        buf[0] = arg0; buf[1] = arg1;
        var effectiveThis = _isArrow && BoundThisValue.HasValue ? BoundThisValue.Value : thisArg;
        var prevCallee = CurrentCallee;
        var prevNewTarget = CurrentNewTarget;
        CurrentCallee = this;
        if (!_isArrow) CurrentNewTarget = JSValue.Undefined;
        if (ClosureEnv != null) ClosureEnv.Push(ClosureEnv);
        try { return _callTarget(effectiveThis, buf); }
        finally { _callDepth--; if (ClosureEnv != null) ClosureEnv.Pop(); buf[0] = default; buf[1] = default; CurrentCallee = prevCallee; CurrentNewTarget = prevNewTarget; }
    }

    public JSValue Call(JSValue thisArg, JSValue arg0, JSValue arg1, JSValue arg2)
    {
        EnterCall();
        var buf = _buf3 ??= new JSValue[3];
        buf[0] = arg0; buf[1] = arg1; buf[2] = arg2;
        var effectiveThis = _isArrow && BoundThisValue.HasValue ? BoundThisValue.Value : thisArg;
        var prevCallee = CurrentCallee;
        var prevNewTarget = CurrentNewTarget;
        CurrentCallee = this;
        if (!_isArrow) CurrentNewTarget = JSValue.Undefined;
        if (ClosureEnv != null) ClosureEnv.Push(ClosureEnv);
        try { return _callTarget(effectiveThis, buf); }
        finally { _callDepth--; if (ClosureEnv != null) ClosureEnv.Pop(); buf[0] = default; buf[1] = default; buf[2] = default; CurrentCallee = prevCallee; CurrentNewTarget = prevNewTarget; }
    }

    public JSValue Call(JSValue thisArg, JSValue arg0, JSValue arg1, JSValue arg2, JSValue arg3)
    {
        EnterCall();
        var buf = _buf4 ??= new JSValue[4];
        buf[0] = arg0; buf[1] = arg1; buf[2] = arg2; buf[3] = arg3;
        var effectiveThis = _isArrow && BoundThisValue.HasValue ? BoundThisValue.Value : thisArg;
        var prevCallee = CurrentCallee;
        var prevNewTarget = CurrentNewTarget;
        CurrentCallee = this;
        if (!_isArrow) CurrentNewTarget = JSValue.Undefined;
        if (ClosureEnv != null) ClosureEnv.Push(ClosureEnv);
        try { return _callTarget(effectiveThis, buf); }
        finally { _callDepth--; if (ClosureEnv != null) ClosureEnv.Pop(); buf[0] = default; buf[1] = default; buf[2] = default; buf[3] = default; CurrentCallee = prevCallee; CurrentNewTarget = prevNewTarget; }
    }

    public JSValue Call(JSValue thisArg, JSValue arg0, JSValue arg1, JSValue arg2, JSValue arg3, JSValue arg4)
    {
        EnterCall();
        var buf = _buf5 ??= new JSValue[5];
        buf[0] = arg0; buf[1] = arg1; buf[2] = arg2; buf[3] = arg3; buf[4] = arg4;
        var effectiveThis = _isArrow && BoundThisValue.HasValue ? BoundThisValue.Value : thisArg;
        var prevCallee = CurrentCallee;
        var prevNewTarget = CurrentNewTarget;
        CurrentCallee = this;
        if (!_isArrow) CurrentNewTarget = JSValue.Undefined;
        if (ClosureEnv != null) ClosureEnv.Push(ClosureEnv);
        try { return _callTarget(effectiveThis, buf); }
        finally { _callDepth--; if (ClosureEnv != null) ClosureEnv.Pop(); buf[0] = default; buf[1] = default; buf[2] = default; buf[3] = default; buf[4] = default; CurrentCallee = prevCallee; CurrentNewTarget = prevNewTarget; }
    }

    public JSValue Call(JSValue thisArg, JSValue arg0, JSValue arg1, JSValue arg2, JSValue arg3, JSValue arg4, JSValue arg5)
    {
        EnterCall();
        var buf = _buf6 ??= new JSValue[6];
        buf[0] = arg0; buf[1] = arg1; buf[2] = arg2; buf[3] = arg3; buf[4] = arg4; buf[5] = arg5;
        var effectiveThis = _isArrow && BoundThisValue.HasValue ? BoundThisValue.Value : thisArg;
        var prevCallee = CurrentCallee;
        var prevNewTarget = CurrentNewTarget;
        CurrentCallee = this;
        if (!_isArrow) CurrentNewTarget = JSValue.Undefined;
        if (ClosureEnv != null) ClosureEnv.Push(ClosureEnv);
        try { return _callTarget(effectiveThis, buf); }
        finally { _callDepth--; if (ClosureEnv != null) ClosureEnv.Pop(); buf[0] = default; buf[1] = default; buf[2] = default; buf[3] = default; buf[4] = default; buf[5] = default; CurrentCallee = prevCallee; CurrentNewTarget = prevNewTarget; }
    }

    /// <summary>Set on constructors compiled from a class declaration.</summary>
    public bool IsCompiledClass { get; set; }

    /// <summary>Run a constructor on an existing instance, as super() does.</summary>
    public JSValue InitialiseInstance(JSValue instance, JSValue[] args)
    {
        EnterCall();
        var prevCallee = CurrentCallee;
        CurrentCallee = this; // CurrentNewTarget stays that of the outer construction
        if (ClosureEnv != null) ClosureEnv.Push(ClosureEnv);
        try { return _callTarget(instance, args); }
        finally { _callDepth--; if (ClosureEnv != null) ClosureEnv.Pop(); CurrentCallee = prevCallee; }
    }

    public JSValue Construct(JSValue[] args, JSValue? newTarget = null)
    {
        if (IsArrow || IsGenerator)
            throw new JSTypeError($"{(string.IsNullOrEmpty(FunctionName) ? "(intermediate value)" : FunctionName)} is not a constructor");

        var effectiveNewTarget = newTarget ?? JSValue.FromObject(this);

        if (_constructTarget != null)
            return _constructTarget(args, effectiveNewTarget);

        var obj = new JSObject();
        var proto = TsClrGet("prototype");
        if (proto.Type == JSType.Object)
            obj.Prototype = proto.AsObject();

        // Call the function body directly (not via Call()) so we can control CurrentNewTarget
        EnterCall();
        var prevCallee = CurrentCallee;
        var prevNewTarget = CurrentNewTarget;
        CurrentCallee = this;
        CurrentNewTarget = effectiveNewTarget;
        if (ClosureEnv != null) ClosureEnv.Push(ClosureEnv);
        JSValue result;
        try { result = _callTarget(JSValue.FromObject(obj), args); }
        finally { _callDepth--; if (ClosureEnv != null) ClosureEnv.Pop(); CurrentCallee = prevCallee; CurrentNewTarget = prevNewTarget; }

        if (result.Type == JSType.Object) return result;
        return JSValue.FromObject(obj);
    }

    public override string ToStringJS() => $"function {FunctionName}() {{ [native code] }}";
}

public class JSNativeFunction : JSFunction
{
    public JSNativeFunction(Func<JSValue, JSValue[], JSValue> implementation, string name = "", int length = 0)
        : base(implementation, name, length) { }
}
