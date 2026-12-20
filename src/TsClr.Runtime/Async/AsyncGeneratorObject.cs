using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Operations;

namespace TsClr.Runtime.Async;

/// <summary>
/// The object an async generator function returns (ECMAScript §27.6). Calls of next() and the others queue up; the body
/// answers them one at a time. The steps are those of the specification, so that the order of microtasks is too.
/// </summary>
public sealed class AsyncGeneratorObject() : GeneratorBase(SharedPrototype)
{
    private enum State { NotStarted, Suspended, Running, AwaitingReturn, Done }

    private readonly record struct Request(Resumption Kind, JSValue Value, JSPromise Promise);

    private readonly Queue<Request> _requests = new();
    private State _state;
    private bool _closingInner;

    private JSValue Enqueue(Resumption kind, JSValue value)
    {
        var promise = new JSPromise();
        if (kind == Resumption.Throw && _state == State.NotStarted) _state = State.Done;
        if (_state == State.Done && kind != Resumption.Return)
        {
            if (kind == Resumption.Throw) promise.Reject(value);
            else promise.Resolve(Result(JSValue.Undefined, done: true));
            return JSValue.FromObject(promise);
        }

        _requests.Enqueue(new Request(kind, value, promise));
        if (kind == Resumption.Return && _state is State.NotStarted or State.Done) AwaitReturn();
        else if (_state is State.NotStarted or State.Suspended)
        {
            _state = State.Running;
            Receive(kind, value);
            Continue();
        }
        return JSValue.FromObject(promise);
    }

    // === For the compiled code ===

    /// <summary>Whether the body has to wait at this yield; not when a further request is waiting already</summary>
    public bool MustSuspend => _state == State.Suspended;

    /// <summary>Whether return() was called: its value is awaited before the body goes on</summary>
    public bool IsReturning => Kind == Resumption.Return;

    public JSPromise ReturnToAwait() => AsyncFunction.ToAwait(Received);

    public void SetReturnValue(JSValue value) => Receive(Resumption.Return, value);

    public override void Yield(JSValue value)
    {
        _requests.Dequeue().Promise.Resolve(Result(value, done: false));
        if (_requests.TryPeek(out var next)) Receive(next.Kind, next.Value);
        else _state = State.Suspended;
    }

    public override void Return(JSValue value)
    {
        _requests.Dequeue().Promise.Resolve(Result(value, done: true));
        Drain();
    }

    protected override void Throw(Exception exception)
    {
        AsyncFunction.Fail(_requests.Dequeue().Promise, exception);
        Drain();
    }

    /// <summary>Answers the requests that are left when the body has ended</summary>
    private void Drain()
    {
        while (_requests.TryPeek(out var request))
        {
            if (request.Kind == Resumption.Return) { AwaitReturn(); return; }
            _requests.Dequeue();
            if (request.Kind == Resumption.Throw) request.Promise.Reject(request.Value);
            else request.Promise.Resolve(Result(JSValue.Undefined, done: true));
        }
        _state = State.Done;
    }

    /// <summary>return() without a body to run: its promise waits for the value</summary>
    private void AwaitReturn()
    {
        _state = State.AwaitingReturn;
        var value = AsyncFunction.ToAwait(_requests.Peek().Value);
        value.OnSettled(() =>
        {
            var promise = _requests.Dequeue().Promise;
            if (value.State == JSPromise.PromiseState.Rejected) promise.Reject(value.ResultValue ?? JSValue.Undefined);
            else promise.Resolve(Result(value.ResultValue ?? JSValue.Undefined, done: true));
            Drain();
        });
    }

    // === yield* ===

    public void DelegateStart(JSValue iterable)
    {
        Inner = AsyncIteration.GetAsyncIterator(iterable);
        InnerNext = Inner.TsClrGet("next");
        Receive(Resumption.Next, JSValue.Undefined);
    }

    /// <summary>Passes on what the generator received; the body awaits the answer</summary>
    public JSPromise DelegateCall()
    {
        _closingInner = false;
        switch (Kind)
        {
            case Resumption.Next: return AsyncFunction.ToAwait(InnerNext.Call(Inner, [Received]));
            case Resumption.Throw when InnerMethod("throw") is { } method: return AsyncFunction.ToAwait(method.Call(Inner, [Received]));
            case Resumption.Return when InnerMethod("return") is { } method: return AsyncFunction.ToAwait(method.Call(Inner, [Received]));
            case Resumption.Return: _closingInner = true; return AsyncFunction.ToAwait(Received);
            case Resumption.Throw when InnerMethod("return") is { } method: _closingInner = true; return AsyncFunction.ToAwait(method.Call(Inner, []));
            default: throw new JSTypeError(NoThrowMethod);
        }
    }

    /// <summary>Takes the awaited answer; true when the inner iterator is done</summary>
    public bool DelegateAccept(JSValue result)
    {
        if (_closingInner)
            throw Kind == Resumption.Return ? new GeneratorReturnException(result) : new JSTypeError(NoThrowMethod);
        RequireObject(result);
        if (!result.TsClrGet("done").ToBoolean())
        {
            Yield(result.TsClrGet("value"));
            return false;
        }
        InnerResult = result.TsClrGet("value");
        return Kind != Resumption.Return ? true : throw new GeneratorReturnException(InnerResult);
    }

    // === Its prototype ===

    internal static JSObject SharedPrototype => Realm.Current.AsyncGeneratorPrototype ??= CreatePrototype();

    private static JSObject CreatePrototype()
    {
        var iterator = new JSObject { Prototype = Realm.Current.ObjectPrototype };
        iterator.DefineMethod("@@sym:" + JSSymbol.AsyncIterator.SymbolId, (self, _) => self, 0);
        var proto = new JSObject { Prototype = iterator };
        void Define(string name, Resumption kind) => proto.DefineMethod(name, (self, args) =>
            self.IsObject && self.AsObject() is AsyncGeneratorObject generator
                ? generator.Enqueue(kind, Argument(args))
                : JSValue.FromObject(JSPromise.Rejected(new JSTypeError($"{name} method called on incompatible receiver {self.ToStringJS()}").ErrorValue)), 1);
        Define("next", Resumption.Next);
        Define("return", Resumption.Return);
        Define("throw", Resumption.Throw);
        DefineTag(proto, "AsyncGenerator");
        return proto;
    }
}
