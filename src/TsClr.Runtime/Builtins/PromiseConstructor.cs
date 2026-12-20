using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

using Async;

/// <summary>
/// Promise constructor backed by real JSPromise with event loop integration.
/// </summary>
public class PromiseConstructor : ICreatePrototype
{
    public static void Register(Environment.Realm realm)
    {
        var proto = new JSObject { Prototype = realm.ObjectPrototype };
        JSPromise.InstallPrototypeMethods(proto);
        JSPromise.CachedPrototype = proto;

        var ctor = new JSFunction(
            (_, args) => Construct(args, proto),
            (args, _) => Construct(args, proto),
            "Promise", 1
        );

        // On a subclass they make one of the subclass, with its constructor (§27.2.4.5, §27.2.4.7)
        bool IsSubclass(JSValue receiver) => receiver.IsCallable && !ReferenceEquals(receiver.AsObject(), ctor);
        ctor.DefineMethod("resolve", (self, args) => !IsSubclass(self) ? Resolve(args, proto)
            : Arg0(args).AsPromise() is { } p && p.TsClrGet("constructor").Equals(self) ? Arg0(args) : Settled(self, args, 0), 1);
        ctor.DefineMethod("reject", (self, args) => IsSubclass(self) ? Settled(self, args, 1) : Reject(args, proto), 1);
        ctor.DefineMethod("all", (_, args) => All(args, proto, realm), 1);
        ctor.DefineMethod("race", (_, args) => Race(args, proto), 1);
        ctor.DefineMethod("allSettled", (_, args) => AllSettled(args, proto, realm), 1);
        ctor.DefineMethod("any", (_, args) => Any(args, proto, realm), 1);
        ctor.DefineMethod("withResolvers", (_, __) => WithResolvers(proto, realm), 0);

        ctor.TsClrSet("prototype", proto);
        realm.GlobalObject.TsClrSet("Promise", ctor);
    }

    // === Helpers ===

    private static JSPromise MakePromise(JSObject proto) => new() { Prototype = proto };
    private static JSValue Arg0(JSValue[] args) => args.Length > 0 ? args[0] : JSValue.Undefined;

    private static JSObject Construct(JSValue[] args, JSObject proto)
    {
        var executor = Arg0(args);
        var p = executor.IsCallable ? JSPromise.FromExecutor(executor) : new JSPromise();
        p.Prototype = proto;
        return p;
    }

    // === Static methods ===

    private static JSValue Resolve(JSValue[] args, JSObject proto)
    {
        var value = Arg0(args);
        if (value.AsPromise() is { IsPlain: true }) return value;
        var p = MakePromise(proto);
        p.Resolve(value);
        return p;
    }

    private static JSValue Reject(JSValue[] args, JSObject proto)
    {
        var p = MakePromise(proto);
        p.Reject(Arg0(args));
        return p;
    }

    /// <summary>new constructor((resolve, reject) => …) that calls the function at the index with the first argument</summary>
    private static JSValue Settled(JSValue constructor, JSValue[] args, int function) =>
        constructor.Construct([new JSNativeFunction((_, functions) => functions[function].Call(JSValue.Undefined, [Arg0(args)]), "", 2)]);

    private static JSValue WithResolvers(JSObject proto, Environment.Realm realm)
    {
        var p = MakePromise(proto);
        var result = realm.CreateObject();
        result.TsClrSet("promise", p);
        result.TsClrSet("resolve", new JSNativeFunction((_, a) => { p.Resolve(Arg0(a)); return JSValue.Undefined; }));
        result.TsClrSet("reject", new JSNativeFunction((_, a) => { p.Reject(Arg0(a)); return JSValue.Undefined; }));
        return result;
    }

    // === Combinators ===
    /// <summary>
    /// The elements of what Promise.all, race, allSettled and any are given: an array as it is, any other iterable
    /// (a Map's values(), a Set, a generator) by its iterator. Null for a value that is not iterable.
    /// </summary>
    private static JSArray? Elements(JSValue iterable, Environment.Realm realm)
    {
        if (iterable.AsArray() is { } arr) return arr;
        if (iterable.IsNullOrUndefined) return null;
        var method = iterable.TsClrGet(JSValue.FromSymbol(JSSymbol.Iterator));
        if (!method.IsCallable) return null;
        var iter = method.Call(iterable, []);
        var result = realm.CreateArray();
        while (true)
        {
            var next = iter.TsClrGet("next");
            if (!next.IsCallable) break;
            var step = next.Call(iter, []);
            if (JSValue.ToBool(step.TsClrGet("done"))) break;
            result.Push(step.TsClrGet("value"));
        }
        return result;
    }


    private static JSValue All(JSValue[] args, JSObject proto, Environment.Realm realm)
    {
        var iterable = Arg0(args);
        if (Elements(iterable, realm) is not { } arr)
            return JSPromise.Resolved(realm.CreateArray());

        if (arr.ArrayLength == 0)
            return JSPromise.Resolved(realm.CreateArray());

        var results = new JSValue[arr.ArrayLength];
        var remaining = arr.ArrayLength;
        var resultPromise = MakePromise(proto);

        for (var i = 0; i < arr.ArrayLength; i++)
        {
            var idx = i;
            var item = JSPromise.Adopt(arr.GetIndex(i));
            if (item.AsPromise() is { } itemPromise)
            {
                itemPromise.Then(
                    new JSNativeFunction((_, a) =>
                    {
                        results[idx] = Arg0(a);
                        if (Interlocked.Decrement(ref remaining) == 0)
                            resultPromise.Resolve(realm.CreateArray(results));
                        return JSValue.Undefined;
                    }),
                    new JSNativeFunction((_, a) =>
                    {
                        resultPromise.Reject(Arg0(a));
                        return JSValue.Undefined;
                    }));
            }
            else
            {
                results[idx] = item;
                if (Interlocked.Decrement(ref remaining) == 0)
                    resultPromise.Resolve(realm.CreateArray(results));
            }
        }
        return resultPromise;
    }

    private static JSValue Race(JSValue[] args, JSObject proto)
    {
        var resultPromise = MakePromise(proto);
        if (Elements(Arg0(args), Environment.Realm.Current) is { } arr)
        {
            for (var i = 0; i < arr.ArrayLength; i++)
            {
                var item = JSPromise.Adopt(arr.GetIndex(i));
                if (item.AsPromise() is { } itemPromise)
                {
                    itemPromise.Then(
                        new JSNativeFunction((_, a) => { resultPromise.Resolve(Arg0(a)); return JSValue.Undefined; }),
                        new JSNativeFunction((_, a) => { resultPromise.Reject(Arg0(a)); return JSValue.Undefined; }));
                }
                else
                {
                    resultPromise.Resolve(item);
                    break;
                }
            }
        }
        return resultPromise;
    }

    private static JSValue AllSettled(JSValue[] args, JSObject proto, Environment.Realm realm)
    {
        var iterable = Arg0(args);
        if (Elements(iterable, realm) is not { } arr)
        {
            var empty = MakePromise(proto);
            empty.Resolve(realm.CreateArray());
            return empty;
        }

        if (arr.ArrayLength == 0)
        {
            var empty = MakePromise(proto);
            empty.Resolve(realm.CreateArray());
            return empty;
        }

        var results = new JSValue[arr.ArrayLength];
        var remaining = arr.ArrayLength;
        var resultPromise = MakePromise(proto);

        JSObject MakeSettled(string status, string valueKey, JSValue val)
        {
            var obj = realm.CreateObject();
            obj.TsClrSet("status", status);
            obj.TsClrSet(valueKey, val);
            return obj;
        }

        void CheckDone()
        {
            if (Interlocked.Decrement(ref remaining) == 0)
                resultPromise.Resolve(realm.CreateArray(results));
        }

        for (var i = 0; i < arr.ArrayLength; i++)
        {
            var idx = i;
            var item = JSPromise.Adopt(arr.GetIndex(i));
            if (item.AsPromise() is { } itemPromise)
            {
                itemPromise.Then(
                    new JSNativeFunction((_, a) => { results[idx] = MakeSettled("fulfilled", "value", Arg0(a)); CheckDone(); return JSValue.Undefined; }),
                    new JSNativeFunction((_, a) => { results[idx] = MakeSettled("rejected", "reason", Arg0(a)); CheckDone(); return JSValue.Undefined; }));
            }
            else
            {
                results[idx] = MakeSettled("fulfilled", "value", item);
                CheckDone();
            }
        }
        return resultPromise;
    }

    private static JSValue Any(JSValue[] args, JSObject proto, Environment.Realm realm)
    {
        var resultPromise = MakePromise(proto);
        var iterable = Arg0(args);

        if (Elements(iterable, realm) is not { } arr || arr.ArrayLength == 0)
        {
            RejectWithAggregateError(resultPromise, realm, []);
            return resultPromise;
        }

        var errors = new JSValue[arr.ArrayLength];
        var remaining = arr.ArrayLength;

        for (var i = 0; i < arr.ArrayLength; i++)
        {
            var idx = i;
            var item = JSPromise.Adopt(arr.GetIndex(i));
            if (item.AsPromise() is { } itemPromise)
            {
                itemPromise.Then(
                    new JSNativeFunction((_, a) => { resultPromise.Resolve(Arg0(a)); return JSValue.Undefined; }),
                    new JSNativeFunction((_, a) =>
                    {
                        errors[idx] = Arg0(a);
                        if (Interlocked.Decrement(ref remaining) == 0)
                            RejectWithAggregateError(resultPromise, realm, errors);
                        return JSValue.Undefined;
                    }));
            }
            else
            {
                resultPromise.Resolve(item);
            }
        }
        return resultPromise;
    }

    private static void RejectWithAggregateError(JSPromise p, Environment.Realm realm, JSValue[] errors)
    {
        p.Reject(realm.GlobalObject.TsClrGet("AggregateError").Construct([realm.CreateArray(errors), JSValue.FromString("All promises were rejected")]));
    }

    /// <summary>
    /// Create a Promise that resolves to the result of the given function.
    /// Used by Array.fromAsync and similar APIs.
    /// </summary>
    public static JSPromise CreateResolvedPromise(Environment.Realm realm, Func<JSValue> fn)
    {
        try { return JSPromise.Resolved(fn()); }
        catch (Exception ex) { return JSPromise.Rejected(JSValue.FromString(ex.Message)); }
    }
}
