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
            // Arrow functions don't have .prototype (ES §14.2.17)
            if (value) PropertiesOrNull?.Remove("prototype");
        }
    }
    /// <summary>
    /// Whether the function reads <see cref="CurrentCallee"/>: the arguments object outside strict mode has a callee, and a generator
    /// object looks at the prototype of its function. Compiled code says so for the first; a generator function is one of the second.
    /// Other calls do not keep track of the function that runs, which costs two writes with a GC barrier each.
    /// </summary>
    public bool NeedsCallee { get; set; }

    /// <summary>True if this is a generator function (cannot be used as constructor)</summary>
    public bool IsGenerator
    {
        get;
        set
        {
            field = value;
            if (value) NeedsCallee = true;
            if (value && Realm.Current.GeneratorFunctionPrototype is { } proto) Prototype = proto;
        }
    }

    /// <summary>Call it on a generator function that is async too</summary>
    public void MarkAsyncGenerator() => Prototype = Realm.Current.AsyncGeneratorFunctionPrototype;

    public ClosureEnv? ClosureEnv { get; set; }
    /// <summary>Lexically bound `this` for arrow functions</summary>
    public JSValue? BoundThisValue { get; set; }

    /// <summary>Thread-local current callee for arguments.callee support</summary>
    public static JSFunction? CurrentCallee => CallState.Current.Callee;

    /// <summary>Thread-local new.target value: the constructor function when called with new, undefined otherwise</summary>
    public static JSValue CurrentNewTarget => CallState.Current.NewTarget;

    public JSFunction(Func<JSValue, JSValue[], JSValue> callTarget, string name = "", int length = 0)
    {
        _callTarget = callTarget;
        FunctionName = name;
        Length = length;

        // Set Function.prototype for call/apply/bind support
        Prototype = Realm.CurrentOrNull?.FunctionPrototype;
    }

    /// <summary>Functions are made all the time, and most are only called: their properties are made when something asks for one of them</summary>
    protected override PropertyMap CreateProperties()
    {
        var properties = new PropertyMap(3)
        {
            ["length"] = PropertyDescriptor.Data(JSValue.FromDouble(Length), writable: false, enumerable: false, configurable: true),
            ["name"] = PropertyDescriptor.Data(JSValue.FromString(FunctionName), writable: false, enumerable: false, configurable: true)
        };
        // Every non-arrow function gets a .prototype property (ES spec §10.2.5)
        // with a .constructor back-reference
        if (!_isArrow)
            properties["prototype"] = PropertyDescriptor.Lazy(this, CreatePrototypeObject, writable: true, enumerable: false, configurable: true);
        return properties;
    }

    /// <summary>A read of call, apply or bind ends up here too, and is no reason to make the function's own properties</summary>
    public override PropertyDescriptor? GetOwnPropertyDescriptor(string key)
        => (PropertiesOrNull ?? (key is "length" or "name" or "prototype" ? Properties : null))?.Get(key);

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
    [ThreadStatic] private static bool _buildingStackError;

    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.AggressiveInlining)]
    private static CallState EnterCall()
    {
        var state = CallState.Current;
        // The check of the stack goes into the .NET runtime and costs as much as the rest of this method. It leaves room for far more than
        // the eight calls until the next one.
        var depth = ++state.Depth;
        if (depth > MaxCallDepth || ((depth & 7) == 0 && !System.Runtime.CompilerServices.RuntimeHelpers.TryEnsureSufficientExecutionStack()))
            ThrowStackOverflow(state);
        return state;
    }

    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private static void ThrowStackOverflow(CallState state)
    {
        // Making the error calls JS code (its toString), which comes back here: let that run in the room that is left
        if (_buildingStackError) return;
        _buildingStackError = true;
        state.Depth--; // the call that is refused never runs its finally
        try { throw new JSRangeError("Maximum call stack size exceeded"); }
        finally { _buildingStackError = false; }
    }

    public JSValue Call(JSValue thisArg, JSValue[] args)
    {
        var state = EnterCall();
        var effectiveThis = _isArrow && BoundThisValue.HasValue ? BoundThisValue.Value : thisArg;
        // new.target is nearly always undefined, and a function often has the variables of its caller: a write that changes nothing
        // still costs a write barrier
        if (!state.NewTarget.IsUndefined && !_isArrow) return CallWithoutNewTarget(state, effectiveThis, args);
        if (NeedsCallee) return CallWithCallee(state, effectiveThis, args);
        var prevEnv = state.Env;
        var env = ClosureEnv ?? prevEnv;
        if (!ReferenceEquals(env, prevEnv)) state.Env = env;
        try { return _callTarget(effectiveThis, args); }
        finally
        {
            state.Depth--;
            if (!ReferenceEquals(env, prevEnv)) state.Env = prevEnv;
        }
    }

    /// <summary>The rest of <see cref="Call(JSValue, JSValue[])"/> for a function that reads <see cref="CurrentCallee"/></summary>
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private JSValue CallWithCallee(CallState state, JSValue thisArg, JSValue[] args)
    {
        var prevCallee = state.Callee;
        var prevEnv = state.Env;
        var env = ClosureEnv ?? prevEnv;
        state.Callee = this;
        if (!ReferenceEquals(env, prevEnv)) state.Env = env;
        try { return _callTarget(thisArg, args); }
        finally
        {
            state.Depth--;
            state.Callee = prevCallee;
            if (!ReferenceEquals(env, prevEnv)) state.Env = prevEnv;
        }
    }

    /// <summary>The rest of <see cref="Call(JSValue, JSValue[])"/> inside a constructor: what it calls was not called with new</summary>
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private JSValue CallWithoutNewTarget(CallState state, JSValue thisArg, JSValue[] args)
    {
        var prevCallee = state.Callee;
        var prevNewTarget = state.NewTarget;
        var prevEnv = state.Env;
        state.Callee = this;
        state.NewTarget = JSValue.Undefined;
        if (ClosureEnv != null) state.Env = ClosureEnv;
        try { return _callTarget(thisArg, args); }
        finally { state.Depth--; state.Env = prevEnv; state.Callee = prevCallee; state.NewTarget = prevNewTarget; }
    }

    // Each call has an array of its own. One array per number of arguments, used again by every call, was no faster, and a
    // call inside a default value overwrote the arguments that came after it: f(a, b = g(1, 2, 3), c) lost c.
    public JSValue Call(JSValue thisArg) => Call(thisArg, Array.Empty<JSValue>());
    public JSValue Call(JSValue thisArg, JSValue arg0) => Call(thisArg, [arg0]);
    public JSValue Call(JSValue thisArg, JSValue arg0, JSValue arg1) => Call(thisArg, [arg0, arg1]);
    public JSValue Call(JSValue thisArg, JSValue arg0, JSValue arg1, JSValue arg2) => Call(thisArg, [arg0, arg1, arg2]);
    public JSValue Call(JSValue thisArg, JSValue arg0, JSValue arg1, JSValue arg2, JSValue arg3) => Call(thisArg, [arg0, arg1, arg2, arg3]);
    public JSValue Call(JSValue thisArg, JSValue arg0, JSValue arg1, JSValue arg2, JSValue arg3, JSValue arg4) => Call(thisArg, [arg0, arg1, arg2, arg3, arg4]);
    public JSValue Call(JSValue thisArg, JSValue arg0, JSValue arg1, JSValue arg2, JSValue arg3, JSValue arg4, JSValue arg5) => Call(thisArg, [arg0, arg1, arg2, arg3, arg4, arg5]);

    /// <summary>Set on Function.prototype.call, so that compiled f.call(...) can call f without it</summary>
    internal bool IsFunctionPrototypeCall { get; set; }

    /// <summary>Set on constructors compiled from a class declaration.</summary>
    public bool IsCompiledClass { get; set; }

    /// <summary>Whether its constructor makes the object itself, as that of a built-in does, instead of initialising one it gets</summary>
    internal bool AllocatesItself => _constructTarget != null;

    /// <summary>Run a constructor on an existing instance, as super() does.</summary>
    public JSValue InitialiseInstance(JSValue instance, JSValue[] args)
    {
        var state = EnterCall();
        var prevCallee = state.Callee;
        var prevEnv = state.Env;
        state.Callee = this; // NewTarget stays that of the outer construction
        if (ClosureEnv != null) state.Env = ClosureEnv;
        try { return _callTarget(instance, args); }
        finally { state.Depth--; state.Env = prevEnv; state.Callee = prevCallee; }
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

        // Call the function body directly (not via Call()) so we can control NewTarget
        var state = EnterCall();
        var prevCallee = state.Callee;
        var prevNewTarget = state.NewTarget;
        var prevEnv = state.Env;
        state.Callee = this;
        state.NewTarget = effectiveNewTarget;
        if (ClosureEnv != null) state.Env = ClosureEnv;
        JSValue result;
        try { result = _callTarget(JSValue.FromObject(obj), args); }
        finally { state.Depth--; state.Env = prevEnv; state.Callee = prevCallee; state.NewTarget = prevNewTarget; }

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
