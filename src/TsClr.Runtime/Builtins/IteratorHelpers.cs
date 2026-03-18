using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Iterator helpers (ES2025).
/// Provides Iterator.from() and prototype methods on iterator objects.
/// </summary>
public static class IteratorHelpers
{
    public static void Install(Environment.Realm realm)
    {
        var iteratorProto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        // Lazy methods (return new iterators)

        iteratorProto.DefineMethod("map", (thisArg, args) =>
        {
            var mapFn = args.Length > 0 ? args[0] : JSValue.Undefined;
            return CreateLazyIterator(realm, iteratorProto, () =>
            {
                var result = CallNext(thisArg);
                if (IsDone(result)) return result;
                var value = GetValue(result);
                var mapped = mapFn.Call(JSValue.Undefined, [value]);
                return MakeResult(realm, mapped, false);
            });
        }, 1);

        iteratorProto.DefineMethod("filter", (thisArg, args) =>
        {
            var predicate = args.Length > 0 ? args[0] : JSValue.Undefined;
            return CreateLazyIterator(realm, iteratorProto, () =>
            {
                while (true)
                {
                    var result = CallNext(thisArg);
                    if (IsDone(result)) return result;
                    var value = GetValue(result);
                    if (predicate.Call(JSValue.Undefined, [value]).ToBoolean())
                        return MakeResult(realm, value, false);
                }
            });
        }, 1);

        iteratorProto.DefineMethod("take", (thisArg, args) =>
        {
            var limit = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            var remaining = limit;
            return CreateLazyIterator(realm, iteratorProto, () =>
            {
                if (remaining <= 0) return MakeResult(realm, JSValue.Undefined, true);
                remaining--;
                return CallNext(thisArg);
            });
        }, 1);

        iteratorProto.DefineMethod("drop", (thisArg, args) =>
        {
            var count = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            var dropped = 0;
            return CreateLazyIterator(realm, iteratorProto, () =>
            {
                while (dropped < count)
                {
                    dropped++;
                    var r = CallNext(thisArg);
                    if (IsDone(r)) return r;
                }
                return CallNext(thisArg);
            });
        }, 1);

        iteratorProto.DefineMethod("flatMap", (thisArg, args) =>
        {
            var mapFn = args.Length > 0 ? args[0] : JSValue.Undefined;
            JSValue? innerIterator = null;
            return CreateLazyIterator(realm, iteratorProto, () =>
            {
                while (true)
                {
                    if (innerIterator.HasValue)
                    {
                        var innerResult = CallNext(innerIterator.Value);
                        if (!IsDone(innerResult)) return innerResult;
                        innerIterator = null;
                    }
                    var result = CallNext(thisArg);
                    if (IsDone(result)) return result;
                    var value = GetValue(result);
                    var mapped = mapFn.Call(JSValue.Undefined, [value]);
                    // If mapped has a next method, treat as iterator
                    if (mapped.Type == JSType.Object && mapped.AsObject() is JSObject mappedObj && mappedObj.Has("next"))
                    {
                        innerIterator = mapped;
                        continue;
                    }
                    return MakeResult(realm, mapped, false);
                }
            });
        }, 1);

        // Eager methods (consume iterator)

        iteratorProto.DefineMethod("reduce", (thisArg, args) =>
        {
            var reducer = args.Length > 0 ? args[0] : JSValue.Undefined;
            JSValue accumulator;
            if (args.Length > 1)
            {
                accumulator = args[1];
            }
            else
            {
                var first = CallNext(thisArg);
                if (IsDone(first))
                    throw new JSTypeError("Reduce of empty iterator with no initial value");
                accumulator = GetValue(first);
            }
            while (true)
            {
                var result = CallNext(thisArg);
                if (IsDone(result)) break;
                accumulator = reducer.Call(JSValue.Undefined, [accumulator, GetValue(result)]);
            }
            return accumulator;
        }, 1);

        iteratorProto.DefineMethod("forEach", (thisArg, args) =>
        {
            var fn = args.Length > 0 ? args[0] : JSValue.Undefined;
            while (true)
            {
                var result = CallNext(thisArg);
                if (IsDone(result)) break;
                fn.Call(JSValue.Undefined, [GetValue(result)]);
            }
            return JSValue.Undefined;
        }, 1);

        iteratorProto.DefineMethod("some", (thisArg, args) =>
        {
            var predicate = args.Length > 0 ? args[0] : JSValue.Undefined;
            while (true)
            {
                var result = CallNext(thisArg);
                if (IsDone(result)) return JSValue.False;
                if (predicate.Call(JSValue.Undefined, [GetValue(result)]).ToBoolean())
                    return JSValue.True;
            }
        }, 1);

        iteratorProto.DefineMethod("every", (thisArg, args) =>
        {
            var predicate = args.Length > 0 ? args[0] : JSValue.Undefined;
            while (true)
            {
                var result = CallNext(thisArg);
                if (IsDone(result)) return JSValue.True;
                if (!predicate.Call(JSValue.Undefined, [GetValue(result)]).ToBoolean())
                    return JSValue.False;
            }
        }, 1);

        iteratorProto.DefineMethod("find", (thisArg, args) =>
        {
            var predicate = args.Length > 0 ? args[0] : JSValue.Undefined;
            while (true)
            {
                var result = CallNext(thisArg);
                if (IsDone(result)) return JSValue.Undefined;
                var value = GetValue(result);
                if (predicate.Call(JSValue.Undefined, [value]).ToBoolean())
                    return value;
            }
        }, 1);

        iteratorProto.DefineMethod("toArray", (thisArg, _) =>
        {
            var arr = Environment.Realm.Current.CreateArray();
            while (true)
            {
                var result = CallNext(thisArg);
                if (IsDone(result)) break;
                arr.Push(GetValue(result));
            }
            return arr;
        }, 0);

        // Iterator constructor
        var iteratorCtor = new JSFunction(
            (_, args) => JSValue.Undefined,
            (args, _) => JSValue.Undefined,
            "Iterator", 0
        );

        // Iterator.from(value) — wraps an iterable or iterator into an Iterator object
        iteratorCtor.DefineMethod("from", (_, args) =>
        {
            if (args.Length == 0) throw new JSTypeError("Iterator.from requires an argument");
            var value = args[0];

            // If it already has a next method, wrap it with our prototype
            if (value.Type == JSType.Object && value.AsObject() is JSObject obj && obj.Has("next"))
            {
                var wrapper = realm.CreateObject();
                wrapper.Prototype = iteratorProto;
                wrapper.DefineMethod("next", (_, __) => value.Get("next").Call(value, []));
                return wrapper;
            }

            // If it has Symbol.iterator, get the iterator from it
            var symKey = "@@sym:" + JSSymbol.Iterator.SymbolId;
            if (value.Type == JSType.Object && value.AsObject() is JSObject iterableObj)
            {
                var iteratorMethod = iterableObj.Get(symKey);
                if (iteratorMethod.IsNullOrUndefined)
                {
                    var desc = iterableObj.GetOwnPropertyDescriptor(symKey);
                    if (desc != null && desc.Value.HasValue)
                        iteratorMethod = desc.Value.Value;
                }
                if (!iteratorMethod.IsNullOrUndefined)
                {
                    var iter = iteratorMethod.Call(value, []);
                    var wrapper = realm.CreateObject();
                    wrapper.Prototype = iteratorProto;
                    wrapper.DefineMethod("next", (_, __) => iter.Get("next").Call(iter, []));
                    return wrapper;
                }
            }

            throw new JSTypeError("Value is not iterable or an iterator");
        }, 1);

        iteratorCtor.Set("prototype", iteratorProto);
        realm.GlobalObject.Set("Iterator", iteratorCtor);
    }

    /// <summary>
    /// Shared iterator factory for use by Map, Set, and other collection types.
    /// </summary>
    public static JSObject CreateIterator<T>(Environment.Realm realm, List<T> items, Func<T, JSValue> transform)
    {
        var index = 0;
        var iter = realm.CreateObject();
        iter.DefineMethod("next", (_, __) =>
        {
            var result = realm.CreateObject();
            if (index < items.Count)
            {
                result.Set("value", transform(items[index]));
                result.Set("done", JSValue.False);
                index++;
            }
            else
            {
                result.Set("value", JSValue.Undefined);
                result.Set("done", JSValue.True);
            }
            return result;
        });
        return iter;
    }

    private static JSObject CreateLazyIterator(Environment.Realm realm, JSObject proto, Func<JSValue> nextFn)
    {
        var iter = realm.CreateObject();
        iter.Prototype = proto;
        iter.DefineMethod("next", (_, __) => nextFn());
        // Make it iterable
        var symKey = "@@sym:" + JSSymbol.Iterator.SymbolId;
        iter.DefineOwnProperty(symKey, PropertyDescriptor.Data(
            new JSNativeFunction((thisArg, _) => thisArg), writable: true, enumerable: false, configurable: true));
        return iter;
    }

    private static JSValue CallNext(JSValue iterator)
    {
        var nextFn = iterator.Get("next");
        return nextFn.Call(iterator, []);
    }

    private static bool IsDone(JSValue result)
    {
        return result.Get("done").ToBoolean();
    }

    private static JSValue GetValue(JSValue result)
    {
        return result.Get("value");
    }

    private static JSObject MakeResult(Environment.Realm realm, JSValue value, bool done)
    {
        var result = realm.CreateObject();
        result.Set("value", value);
        result.Set("done", JSValue.FromBool(done));
        return result;
    }
}
