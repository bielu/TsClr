using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Operations;

/// <summary>
/// Generator support: provides a JSObject that implements the iterator protocol
/// using a list of yielded values collected from a generator body.
///
/// For MVP: generators eagerly collect all yield values by running the body
/// with a special $yield callback. Full lazy generators need C# state machines.
/// </summary>
public static class GeneratorHelpers
{
    /// <summary>
    /// Create an iterator object from a list of yielded values.
    /// </summary>
    public static JSValue CreateIterator(JSValue yieldedValues)
    {
        var realm = Environment.Realm.Current;
        var arr = yieldedValues.AsArray();
        int index = 0;

        var iterator = realm.CreateObject();
        iterator.DefineMethod("next", (_, __) =>
        {
            var result = realm.CreateObject();
            if (arr != null && index < arr.ArrayLength)
            {
                result.Set("value", arr.GetIndex(index++));
                result.Set("done", JSValue.False);
            }
            else
            {
                result.Set("value", JSValue.Undefined);
                result.Set("done", JSValue.True);
            }
            return result;
        });

        // Also make it iterable (for for-of support) via Symbol.iterator
        var selfFn = new JSNativeFunction((thisArg, __) => thisArg, "[Symbol.iterator]");
        iterator.Set(JSValue.FromSymbol(JSSymbol.Iterator), JSValue.FromObject(selfFn));

        return iterator;
    }

    /// <summary>
    /// Delegate yield: iterate over an iterable and yield each value.
    /// Implements yield* semantics for eager generators.
    /// </summary>
    public static JSValue YieldDelegate(JSValue yieldFn, JSValue iterable)
    {
        if (yieldFn.AsFunction() is { } fn)
        {
            // Try to get Symbol.iterator or use .next() directly
            var iteratorFn = iterable.Get("Symbol.iterator");
            JSValue iterator;
            if (iteratorFn.IsCallable)
            {
                iterator = iteratorFn.Call(iterable);
            }
            else if (iterable.Get("next").IsCallable)
            {
                iterator = iterable;
            }
            else
            {
                // Try array-like iteration
                var len = iterable.Get("length");
                if (len.Type == JSType.Number)
                {
                    var length = (int)len.ToNumber();
                    for (int i = 0; i < length; i++)
                    {
                        fn.Call(JSValue.Undefined, iterable.Get(JSValue.FromDouble(i)));
                    }
                    return JSValue.Undefined;
                }
                return JSValue.Undefined;
            }

            // Iterate the iterator
            var nextFn = iterator.Get("next");
            if (!nextFn.IsCallable) return JSValue.Undefined;

            while (true)
            {
                var result = nextFn.Call(iterator);
                var done = result.Get("done");
                if (done.ToBoolean()) break;
                var value = result.Get("value");
                fn.Call(JSValue.Undefined, value);
            }
        }
        return JSValue.Undefined;
    }

    /// <summary>
    /// Create a yield function that pushes values into a collector array.
    /// </summary>
    public static JSValue CreateYieldFunction(JSValue collector)
    {
        if (collector.AsArray() is { } arr)
        {
            return new JSNativeFunction((_, args) =>
            {
                var value = args.Length > 0 ? args[0] : JSValue.Undefined;
                arr.Push(value);
                return JSValue.Undefined;
            }, "$yield");
        }
        return JSValue.Undefined;
    }
}
