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
        var arr = (yieldedValues.Type == JSType.Object && yieldedValues.AsObject() is JSArray _a ? _a : null);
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

        // Also make it iterable (for for-of support)
        iterator.DefineMethod("Symbol.iterator", (thisArg, __) => thisArg);

        return iterator;
    }

    /// <summary>
    /// Create a yield function that pushes values into a collector array.
    /// </summary>
    public static JSValue CreateYieldFunction(JSValue collector)
    {
        if (collector.Type == JSType.Object && collector.AsObject() is JSArray arr)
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
