using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Async;

/// <summary>
/// The object a lowered generator function returns. Babel turns the body into a function that runs one step and says in its
/// context where to go on; this class drives it. It is Babel's regenerator helper in C#: as compiled JavaScript, a copy per
/// module, it made an async call cost some 20 microseconds.
/// </summary>
public sealed class Regenerator : JSObject
{
    private const int Next = 0, Throw = 1, Return = 2, Jump = 3, Finish = 4;

    /// <summary>What a step returns when it did not yield: go on at the context's next location</summary>
    private static readonly JSValue Continue = JSValue.FromObject(new JSObject());

    private enum Running { NotStarted, Suspended, Executing }

    private readonly JSFunction _body;
    private readonly JSValue _self;
    private readonly JSValue[][] _tryEntries; // try location, catch, finally, after; then the pending completion and its value
    private readonly Context _context;
    private Running _state;
    private bool _done;
    private int _method;
    private JSValue _argument;
    private JSValue _delegate;

    private Regenerator(JSFunction body, JSValue self, JSValue[][] tryEntries)
    {
        _body = body;
        _self = self;
        _tryEntries = tryEntries;
        _context = new Context(this);
    }

    /// <summary>What a step sees: the location it came from (p), the next one (n) and the value it was resumed with (v)</summary>
    private sealed class Context(Regenerator generator) : JSObject
    {
        public readonly Regenerator Generator = generator;
        public double Previous, NextLocation;
        public JSValue Value;

        public override JSValue TsClrGet(string key) => key switch
        {
            "n" => JSValue.FromDouble(NextLocation),
            "v" => Value,
            "p" => JSValue.FromDouble(Previous),
            _ => base.TsClrGet(key)
        };

        public override bool TsClrSet(string key, JSValue value)
        {
            switch (key)
            {
                case "n": NextLocation = value.ToNumber(); return true;
                case "v": Value = value; return true;
                case "p": Previous = value.ToNumber(); return true;
                default: return base.TsClrSet(key, value);
            }
        }
    }

    // === What the compiled code calls ===

    /// <summary>Makes a function a generator function: what it returns inherits from its prototype property</summary>
    public static JSValue Mark(JSValue function)
    {
        var fn = function.AsFunction()!;
        fn.Prototype = Realm.Current.GeneratorFunctionPrototype;
        fn.DefineOwnProperty("prototype", PropertyDescriptor.Lazy(fn, _ => JSValue.FromObject(new JSObject { Prototype = GeneratorPrototype }),
            writable: true, enumerable: false, configurable: false));
        return function;
    }

    /// <summary>The generator of one call</summary>
    /// <param name="body">Runs one step, given the context</param>
    /// <param name="outer">The generator function, or undefined</param>
    /// <param name="self">this</param>
    /// <param name="tryLocations">The locations of its try statements, or undefined</param>
    public static JSValue Wrap(JSValue body, JSValue outer, JSValue self, JSValue tryLocations)
    {
        var entries = Array.Empty<JSValue[]>();
        if (tryLocations.AsArray() is { } list)
        {
            entries = new JSValue[list.ArrayLength][];
            for (var i = 0; i < entries.Length; i++)
            {
                var locations = list.GetIndex(i).AsArray()!;
                var entry = entries[i] = new JSValue[6];
                for (var k = 0; k < locations.ArrayLength && k < 6; k++) entry[k] = locations.GetIndex(k);
            }
        }
        var generator = new Regenerator(body.AsFunction()!, self, entries);
        // Only its async function sees the generator of an async call, so that one needs no prototype of its own
        if (outer.AsFunction() is { } fn && ReferenceEquals(fn, _startedByAsync)) _startedByAsync = null;
        else generator.Prototype = PrototypeFor(outer);
        return JSValue.FromObject(generator);
    }

    public static JSValue Abrupt(JSValue context, JSValue type, JSValue argument) =>
        ((Context)context.AsObject()).Generator.Complete((int)type.ToNumber(), argument);

    public static JSValue FinishTry(JSValue context, JSValue finallyLocation) =>
        ((Context)context.AsObject()).Generator.Complete(Finish, finallyLocation);

    /// <summary>yield* of an iterator</summary>
    public static JSValue Delegate(JSValue context, JSValue iterator, JSValue nextLocation)
    {
        var target = (Context)context.AsObject();
        target.Generator._delegate = iterator;
        target.Generator._method = Next;
        target.Generator._argument = JSValue.Undefined;
        target.NextLocation = nextLocation.ToNumber();
        return Continue;
    }

    /// <summary>An async function from the generator function its body became</summary>
    public static JSValue AsyncToGenerator(JSValue function)
    {
        return JSValue.FromObject(new JSNativeFunction((self, args) =>
        {
            var promise = new JSPromise();
            var outer = _startedByAsync;
            try
            {
                _startedByAsync = function.AsFunction();
                var generator = (Regenerator)function.Call(self, args).AsObject();
                generator.RunAsync(promise, Next, JSValue.Undefined);
            }
            catch (JSException e) { promise.Reject(e.ErrorValue); }
            finally { _startedByAsync = outer; }
            return JSValue.FromObject(promise);
        }));
    }

    /// <summary>The generator function an async function is calling; its generator is not visible to the script</summary>
    [ThreadStatic] private static JSFunction? _startedByAsync;

    private void RunAsync(JSPromise promise, int method, JSValue argument)
    {
        JSPromise awaited;
        try
        {
            var value = Resume(method, argument, out var done, out _);
            if (done) { promise.Resolve(value); return; }
            awaited = value.AsPromise() ?? JSPromise.Resolved(value);
        }
        catch (JSException e) { promise.Reject(e.ErrorValue); return; }
        awaited.OnSettled(() => RunAsync(promise, awaited.State == JSPromise.PromiseState.Rejected ? Throw : Next, awaited.ResultValue ?? JSValue.Undefined));
    }

    // === The prototype of generators ===

    private static JSObject GeneratorPrototype => Realm.Current.GeneratorPrototype ??= CreateGeneratorPrototype();

    private static JSObject CreateGeneratorPrototype()
    {
        var proto = new JSObject { Prototype = Realm.Current.IteratorPrototype ?? Realm.Current.ObjectPrototype };
        void Define(string name, int method) => proto.DefineMethod(name, (self, args) => ResultOf(self, method, args), 1);
        Define("next", Next);
        Define("throw", Throw);
        Define("return", Return);
        proto.DefineMethod("@@sym:" + JSSymbol.Iterator.SymbolId, (self, _) => self, 0);
        proto.DefineMethod("toString", (_, _) => JSValue.FromString("[object Generator]"), 0);
        proto.DefineOwnProperty("@@sym:" + JSSymbol.ToStringTag.SymbolId,
            PropertyDescriptor.Data(JSValue.FromString("Generator"), writable: false, enumerable: false, configurable: true));
        return proto;
    }

    private static JSObject PrototypeFor(JSValue outer)
    {
        var expected = GeneratorPrototype;
        if (outer.AsFunction()?.TsClrGet("prototype") is { IsObject: true } own)
            for (var proto = own.AsObject(); proto != null; proto = proto.Prototype)
                if (ReferenceEquals(proto, expected)) return own.AsObject();
        return expected;
    }

    private static JSValue ResultOf(JSValue self, int method, JSValue[] args)
    {
        if (!self.IsObject || self.AsObject() is not Regenerator generator)
            throw new JSTypeError("next method called on incompatible receiver " + self.ToStringJS());
        var value = generator.Resume(method, args.Length > 0 ? args[0] : JSValue.Undefined, out var done, out var delegated);
        if (delegated is { } theirs) return theirs;
        var result = Realm.Current.CreateObject();
        result.TsClrSet("value", value);
        result.TsClrSet("done", JSValue.FromBool(done));
        return JSValue.FromObject(result);
    }

    // === The state machine, as in Babel's helpers/regenerator ===

    /// <param name="delegated">The result object of the iterator of a yield*, which is passed on as it is</param>
    private JSValue Resume(int method, JSValue argument, out bool done, out JSValue? delegated)
    {
        delegated = null;
        if (_state == Running.Executing) throw new JSTypeError("Generator is already running");
        if (_done && method == Throw) throw new JSException(argument);

        _method = method;
        _argument = argument;
        var value = JSValue.Undefined;
        while (true)
        {
            value = _method < Return ? JSValue.Undefined : _argument;
            if (_done && !value.ToBoolean()) break;

            if (!_delegate.IsObject)
            {
                if (_method == Next) _context.Value = _argument;
                else
                {
                    if (_method > Throw) _context.NextLocation = _method < Jump ? -1 : _argument.ToNumber();
                    Complete(_method, _argument);
                }
            }

            try
            {
                _state = Running.Executing;
                if (_delegate.IsObject)
                {
                    if (StepDelegate() is { } theirs)
                    {
                        delegated = theirs;
                        done = false;
                        return theirs.TsClrGet("value");
                    }
                    _delegate = default;
                }
                else
                {
                    _done = _context.NextLocation < 0;
                    value = _done ? _argument : _body.Call(_self, JSValue.FromObject(_context));
                    if (!IsContinue(value)) break;
                }
            }
            catch (JSException e)
            {
                _delegate = default;
                _method = Throw;
                _argument = e.ErrorValue;
            }
            finally { _state = Running.Suspended; }
        }

        done = _done;
        return value;
    }

    /// <summary>One step of the iterator of a yield*: its result while it goes on, null when it is finished</summary>
    private JSValue? StepDelegate()
    {
        var name = _method switch { Next => "next", Throw => "throw", _ => "return" };
        var method = _delegate.TsClrGet(name);
        if (method.ToBoolean())
        {
            var result = method.Call(_delegate, [_argument]);
            if (!result.ToBoolean()) throw new JSTypeError("iterator result is not an object");
            if (!result.TsClrGet("done").ToBoolean()) return result;
            _argument = result.TsClrGet("value");
            if (_method < Return) _method = Next;
            return null;
        }

        if (_method == Throw && _delegate.TsClrGet("return") is var close && close.ToBoolean()) close.Call(_delegate, []);
        if (_method < Return)
        {
            _argument = new JSTypeError($"The iterator does not provide a '{name}' method").ErrorValue;
            _method = Throw;
        }
        return null;
    }

    private static bool IsContinue(JSValue value) => value.IsObject && ReferenceEquals(value.AsObject(), Continue.AsObject());

    /// <summary>Finds the catch or finally a throw, return or jump goes to next, or the end of a finally</summary>
    private JSValue Complete(int type, JSValue argument)
    {
        _method = type;
        _argument = argument;
        var handled = false;
        if (!_done && _state != Running.NotStarted)
        {
            foreach (var entry in _tryEntries)
            {
                var previous = _context.Previous;
                var isFinally = entry[2].Type == JSType.Number;
                var finallyLocation = isFinally ? entry[2].ToNumber() : double.NaN;
                if (type > Jump)
                {
                    handled = finallyLocation == argument.ToNumber();
                    if (handled)
                    {
                        if (entry[4].ToBoolean()) { _method = (int)entry[4].ToNumber(); _argument = entry[5]; }
                        else { _method = Jump; _argument = entry[3]; }
                        entry[4] = entry[5] = JSValue.Undefined;
                    }
                }
                else if (entry[0].ToNumber() <= previous)
                {
                    if (type < Return && entry[1].Type == JSType.Number && previous < entry[1].ToNumber())
                    {
                        handled = true;
                        _method = Next;
                        _context.Value = argument;
                        _context.NextLocation = entry[1].ToNumber();
                    }
                    else if (previous < finallyLocation
                             && (type < Jump || entry[0].ToNumber() > argument.ToNumber() || argument.ToNumber() > finallyLocation))
                    {
                        handled = true;
                        entry[4] = JSValue.FromDouble(type);
                        entry[5] = argument;
                        _context.NextLocation = finallyLocation;
                        _method = Next;
                    }
                }
                if (handled) break;
            }
        }
        if (handled || type > Throw) return Continue;
        _done = true;
        throw new JSException(argument);
    }
}
