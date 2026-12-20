using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Operations;

namespace TsClr.Runtime.Async;

/// <summary>The object a generator function returns (ECMAScript §27.5)</summary>
public sealed class GeneratorObject() : GeneratorBase(SharedPrototype)
{
    private enum State { NotStarted, Suspended, Running, Done }

    private State _state;
    private JSValue _result;
    private Exception? _thrown;

    public override void Yield(JSValue value) => _result = Result(value, done: false);

    public override void Return(JSValue value) => Finish(Result(value, done: true), null);

    protected override void Throw(Exception exception) => Finish(default, exception);

    private void Finish(JSValue result, Exception? thrown) => (_state, _result, _thrown) = (State.Done, result, thrown);

    private JSValue Resume(Resumption kind, JSValue value)
    {
        if (_state == State.Running) throw new JSTypeError("Generator is already running");
        if (_state == State.NotStarted && kind != Resumption.Next) _state = State.Done;
        if (_state == State.Done)
        {
            return kind switch
            {
                Resumption.Throw => throw new JSException(value),
                Resumption.Return => Result(value, done: true),
                _ => Result(JSValue.Undefined, done: true)
            };
        }

        Receive(kind, value);
        _state = State.Running;
        Continue();
        if (_state == State.Running) _state = State.Suspended;
        if (_thrown is { } thrown)
        {
            _thrown = null;
            System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw(thrown);
        }
        return _result;
    }

    // === yield* ===

    public void DelegateStart(JSValue iterable)
    {
        Inner = JSRuntime.GetIterator(iterable);
        InnerNext = Inner.TsClrGet("next");
        Receive(Resumption.Next, JSValue.Undefined);
    }

    /// <summary>Passes on what the generator received; true when the inner iterator is done. Its result object goes out as it is.</summary>
    public bool DelegateStep()
    {
        JSValue result;
        switch (Kind)
        {
            case Resumption.Next: result = InnerNext.Call(Inner, [Received]); break;
            case Resumption.Throw when InnerMethod("throw") is { } method: result = method.Call(Inner, [Received]); break;
            case Resumption.Return when InnerMethod("return") is { } method: result = method.Call(Inner, [Received]); break;
            case Resumption.Return: throw new GeneratorReturnException(Received);
            default:
                InnerMethod("return")?.Call(Inner, []);
                throw new JSTypeError(NoThrowMethod);
        }
        RequireObject(result);
        if (!result.TsClrGet("done").ToBoolean())
        {
            _result = result;
            return false;
        }
        InnerResult = result.TsClrGet("value");
        return Kind != Resumption.Return ? true : throw new GeneratorReturnException(InnerResult);
    }

    // === Its prototype ===

    internal static JSObject SharedPrototype => Realm.Current.GeneratorPrototype ??= CreatePrototype();

    private static JSObject CreatePrototype()
    {
        var proto = new JSObject { Prototype = Realm.Current.IteratorPrototype ?? Realm.Current.ObjectPrototype };
        void Define(string name, Resumption kind) => proto.DefineMethod(name, (self, args) =>
            self.IsObject && self.AsObject() is GeneratorObject generator
                ? generator.Resume(kind, Argument(args))
                : throw new JSTypeError($"{name} method called on incompatible receiver {self.ToStringJS()}"), 1);
        Define("next", Resumption.Next);
        Define("return", Resumption.Return);
        Define("throw", Resumption.Throw);
        proto.DefineMethod("@@sym:" + JSSymbol.Iterator.SymbolId, (self, _) => self, 0);
        DefineTag(proto, "Generator");
        return proto;
    }
}
