using System.Runtime.CompilerServices;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Operations;

namespace TsClr.Runtime.Async;

/// <summary>
/// What a generator function returns. Its body is a method that .NET suspends (runtime async). It waits for this object at
/// each yield, and next(), throw() and return() run what .NET gave to go on with. The compiler writes the calls
/// (emit/generator-writer.ts).
/// </summary>
public abstract class GeneratorBase : JSObject, ICriticalNotifyCompletion
{
    internal const string NoThrowMethod = "The iterator does not provide a 'throw' method";

    protected enum Resumption { Next, Throw, Return }

    private Action? _continuation;
    private Exception? _startFailure;
    private bool _started;

    protected Resumption Kind { get; private set; }
    protected JSValue Received { get; private set; }

    // The iterator of a running yield*
    protected JSValue Inner { get; set; }
    protected JSValue InnerNext { get; set; }
    protected JSValue InnerResult { get; set; }

    /// <param name="prototype">What it inherits from when its function has no suitable prototype property</param>
    protected GeneratorBase(JSObject prototype)
    {
        Prototype = prototype;
        if (JSFunction.CurrentCallee?.TsClrGet("prototype") is not { IsObject: true } own) return;
        for (var proto = own.AsObject(); proto != null; proto = proto.Prototype)
            if (ReferenceEquals(proto, prototype)) { Prototype = own.AsObject(); return; }
    }

    // === For .NET: what it does with the rest of the body at a yield ===

    public void OnCompleted(Action continuation) => _continuation = continuation;
    public void UnsafeOnCompleted(Action continuation) => _continuation = continuation;

    // === For the compiled code ===

    /// <summary>The generator from the variable a loop body, which is a function of its own, gets it in</summary>
    public static GeneratorBase From(JSValue value) => (GeneratorBase)value.AsObject();

    /// <summary>The parameters are evaluated by the call itself, so what they throw goes to the caller</summary>
    public static JSValue Started(GeneratorBase generator)
    {
        if (generator._startFailure is { } failure) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw(failure);
        return JSValue.FromObject(generator);
    }

    /// <summary>The body waits before its first statement</summary>
    public void BeforeStart() => _started = true;

    /// <summary>What yield gives when the generator goes on: a value, or an exception for throw() and return()</summary>
    public JSValue Resumed() => Kind switch
    {
        Resumption.Next => Received,
        Resumption.Throw => throw new JSException(Received),
        _ => throw new GeneratorReturnException(Received)
    };

    public abstract void Yield(JSValue value);

    /// <summary>The body ended with a value</summary>
    public abstract void Return(JSValue value);

    protected abstract void Throw(Exception exception);

    /// <summary>The body ended with an exception, which is also how return() gets through its finally blocks</summary>
    public void Fail(Exception exception)
    {
        if (!_started) _startFailure = exception;
        else if (exception is GeneratorReturnException returned) Return(returned.ReturnValue);
        else Throw(exception);
    }

    public JSValue DelegateResult() => InnerResult;

    // === For the subclasses ===

    protected void Receive(Resumption kind, JSValue value) => (Kind, Received) = (kind, value);

    protected void Continue()
    {
        var continuation = _continuation!;
        _continuation = null;
        continuation();
    }

    /// <summary>The method of the inner iterator for throw() or return(), or null when it has none</summary>
    protected JSValue? InnerMethod(string name)
    {
        var method = Inner.TsClrGet(name);
        return method.Type is JSType.Undefined or JSType.Null ? (JSValue?)null : method;
    }

    protected static void RequireObject(JSValue result)
    {
        if (!result.IsObject) throw new JSTypeError($"Iterator result {result.ToStringJS()} is not an object");
    }

    internal static JSValue Result(JSValue value, bool done)
    {
        var result = Realm.Current.CreateObject();
        result.TsClrSet("value", value);
        result.TsClrSet("done", JSValue.FromBool(done));
        return JSValue.FromObject(result);
    }

    protected static JSValue Argument(JSValue[] args) => args.Length > 0 ? args[0] : JSValue.Undefined;

    protected static void DefineTag(JSObject prototype, string name) => prototype.DefineOwnProperty("@@sym:" + JSSymbol.ToStringTag.SymbolId,
        PropertyDescriptor.Data(JSValue.FromString(name), writable: false, enumerable: false, configurable: true));
}
