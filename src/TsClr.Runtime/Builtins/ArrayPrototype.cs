using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Array.prototype methods.
/// Spec reference: 08-standard-library.md §3.2
/// </summary>
public class ArrayPrototype : ICreatePrototype
{
    public static void Register(Environment.Realm realm)
    {
        realm.GlobalObject.Set("Array", CreateConstructor());
    }

    public static JSObject Create()
    {
        var proto = new JSObject();

        proto.DefineMethod("push", Push);
        proto.DefineMethod("pop", Pop);
        proto.DefineMethod("indexOf", IndexOf, 1);
        proto.DefineMethod("includes", Includes, 1);
        proto.DefineMethod("join", Join, 1);
        proto.DefineMethod("forEach", ForEach, 1);
        proto.DefineMethod("map", Map, 1);
        proto.DefineMethod("filter", Filter, 1);
        proto.DefineMethod("reduce", Reduce, 1);
        proto.DefineMethod("slice", Slice, 2);
        proto.DefineMethod("concat", Concat);
        proto.DefineMethod("reverse", Reverse);
        proto.DefineMethod("find", Find, 1);
        proto.DefineMethod("some", Some, 1);
        proto.DefineMethod("every", Every, 1);
        proto.DefineMethod("sort", Sort, 1);
        proto.DefineMethod("flat", Flat, 0);
        proto.DefineMethod("findIndex", FindIndex, 1);
        proto.DefineMethod("fill", Fill, 1);
        proto.DefineMethod("at", At, 1);
        proto.DefineMethod("toSorted", ToSorted, 1);
        proto.DefineMethod("toReversed", ToReversed, 0);
        proto.DefineMethod("toSpliced", ToSpliced, 2);
        proto.DefineMethod("with", With, 2);
        proto.DefineMethod("splice", Splice, 2);
        proto.DefineMethod("reduceRight", ReduceRight, 1);
        proto.DefineMethod("flatMap", FlatMap, 1);
        proto.DefineMethod("keys", Keys, 0);
        proto.DefineMethod("values", Values, 0);
        proto.DefineMethod("entries", Entries, 0);
        proto.DefineMethod("copyWithin", CopyWithin, 2);
        proto.DefineMethod("toString", ToString, 0);

        return proto;
    }

    public static JSValue Push(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        foreach (var a in args) arr.Push(a);
        return JSValue.FromDouble(arr.ArrayLength);
    }

    public static JSValue Pop(JSValue thisArg, JSValue[] args)
    {
        return AsArray(thisArg).Pop();
    }

    public static JSValue IndexOf(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var search = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (int i = 0; i < arr.ArrayLength; i++)
            if (Operations.JSRuntime.StrictEquals(arr.GetIndex(i), search))
                return JSValue.FromDouble(i);
        return JSValue.FromDouble(-1);
    }

    public static JSValue Includes(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var search = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (int i = 0; i < arr.ArrayLength; i++)
            if (Operations.JSRuntime.StrictEquals(arr.GetIndex(i), search))
                return JSValue.True;
        return JSValue.False;
    }

    public static JSValue Join(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var sep = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : ",";
        var parts = new string[arr.ArrayLength];
        for (int i = 0; i < arr.ArrayLength; i++)
        {
            var elem = arr.GetIndex(i);
            parts[i] = elem.IsNullOrUndefined ? "" : elem.ToStringJS();
        }
        return JSValue.FromString(string.Join(sep, parts));
    }

    public static JSValue ForEach(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var callbackThis = args.Length > 1 ? args[1] : JSValue.Undefined;
        for (int i = 0; i < arr.ArrayLength; i++)
            callback.Call(callbackThis, [arr.GetIndex(i), JSValue.FromDouble(i), arr]);
        return JSValue.Undefined;
    }

    public static JSValue Map(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var callbackThis = args.Length > 1 ? args[1] : JSValue.Undefined;
        var result = Environment.Realm.Current.CreateArray();
        for (int i = 0; i < arr.ArrayLength; i++)
        {
            var mapped = callback.Call(callbackThis, [arr.GetIndex(i), JSValue.FromDouble(i), arr]);
            result.Push(mapped);
        }
        return result;
    }

    public static JSValue Filter(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var callbackThis = args.Length > 1 ? args[1] : JSValue.Undefined;
        var result = Environment.Realm.Current.CreateArray();
        for (int i = 0; i < arr.ArrayLength; i++)
        {
            var elem = arr.GetIndex(i);
            var keep = callback.Call(callbackThis, [elem, JSValue.FromDouble(i), arr]);
            if (keep.ToBoolean()) result.Push(elem);
        }
        return result;
    }

    public static JSValue Reduce(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        int startIdx = 0;
        JSValue accumulator;

        if (args.Length > 1)
        {
            accumulator = args[1];
        }
        else
        {
            if (arr.ArrayLength == 0)
                throw new JSTypeError("Reduce of empty array with no initial value");
            accumulator = arr.GetIndex(0);
            startIdx = 1;
        }

        for (int i = startIdx; i < arr.ArrayLength; i++)
            accumulator = callback.Call(JSValue.Undefined,
                [accumulator, arr.GetIndex(i), JSValue.FromDouble(i), arr]);

        return accumulator;
    }

    public static JSValue Slice(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var len = arr.ArrayLength;
        var start = args.Length > 0 ? NormalizeIndex((int)args[0].ToNumber(), len) : 0;
        var end = args.Length > 1 ? NormalizeIndex((int)args[1].ToNumber(), len) : len;
        var result = Environment.Realm.Current.CreateArray();
        for (int i = start; i < end && i < len; i++)
            result.Push(arr.GetIndex(i));
        return result;
    }

    public static JSValue Concat(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var result = Environment.Realm.Current.CreateArray(arr.Elements);
        foreach (var arg in args)
        {
            if (arg.Type == JSType.Object && arg.AsObject() is JSArray otherArr)
                foreach (var elem in otherArr.Elements)
                    result.Push(elem);
            else
                result.Push(arg);
        }
        return result;
    }

    public static JSValue Reverse(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        for (int i = 0, j = arr.ArrayLength - 1; i < j; i++, j--)
        {
            var tmp = arr.GetIndex(i);
            arr.SetIndex(i, arr.GetIndex(j));
            arr.SetIndex(j, tmp);
        }
        return arr;
    }

    public static JSValue Find(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (int i = 0; i < arr.ArrayLength; i++)
        {
            var elem = arr.GetIndex(i);
            if (callback.Call(JSValue.Undefined, [elem, JSValue.FromDouble(i), arr]).ToBoolean())
                return elem;
        }
        return JSValue.Undefined;
    }

    public static JSValue Some(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (int i = 0; i < arr.ArrayLength; i++)
            if (callback.Call(JSValue.Undefined, [arr.GetIndex(i), JSValue.FromDouble(i), arr]).ToBoolean())
                return JSValue.True;
        return JSValue.False;
    }

    public static JSValue Every(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (int i = 0; i < arr.ArrayLength; i++)
            if (!callback.Call(JSValue.Undefined, [arr.GetIndex(i), JSValue.FromDouble(i), arr]).ToBoolean())
                return JSValue.False;
        return JSValue.True;
    }

    public static JSValue Sort(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        JSValue? compareFn = args.Length > 0 && args[0].IsCallable ? (JSValue?)args[0] : null;
        var elements = new List<JSValue>();
        for (int i = 0; i < arr.ArrayLength; i++)
            elements.Add(arr.GetIndex(i));

        elements.Sort((a, b) =>
        {
            if (a.IsNullOrUndefined && b.IsNullOrUndefined) return 0;
            if (a.IsNullOrUndefined) return 1;
            if (b.IsNullOrUndefined) return -1;

            if (compareFn != null)
            {
                var result = compareFn.Value.Call(JSValue.Undefined, [a, b]).ToNumber();
                if (double.IsNaN(result)) return 0;
                return result < 0 ? -1 : result > 0 ? 1 : 0;
            }

            // Default: compare as strings
            return string.Compare(a.ToStringJS(), b.ToStringJS(), StringComparison.Ordinal);
        });

        for (int i = 0; i < elements.Count; i++)
            arr.SetIndex(i, elements[i]);
        return arr;
    }

    public static JSValue Flat(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var depth = args.Length > 0 && !args[0].IsNullOrUndefined ? (int)args[0].ToNumber() : 1;
        var result = Environment.Realm.Current.CreateArray();
        FlattenArray(arr, result, depth);
        return result;
    }

    public static JSValue FindIndex(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (int i = 0; i < arr.ArrayLength; i++)
        {
            var elem = arr.GetIndex(i);
            if (callback.Call(JSValue.Undefined, [elem, JSValue.FromDouble(i), arr]).ToBoolean())
                return JSValue.FromDouble(i);
        }
        return JSValue.FromDouble(-1);
    }

    public static JSValue Fill(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var value = args.Length > 0 ? args[0] : JSValue.Undefined;
        var len = arr.ArrayLength;
        var start = args.Length > 1 ? NormalizeIndex((int)args[1].ToNumber(), len) : 0;
        var end = args.Length > 2 ? NormalizeIndex((int)args[2].ToNumber(), len) : len;
        for (int i = start; i < end; i++)
            arr.SetIndex(i, value);
        return arr;
    }

    public static JSValue At(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var len = arr.ArrayLength;
        var index = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        if (index < 0) index = len + index;
        if (index < 0 || index >= len) return JSValue.Undefined;
        return arr.GetIndex(index);
    }

    // ES2023: toSorted(compareFn?)
    public static JSValue ToSorted(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        JSValue? compareFn = args.Length > 0 && args[0].IsCallable ? (JSValue?)args[0] : null;
        var elements = new List<JSValue>();
        for (int i = 0; i < arr.ArrayLength; i++)
            elements.Add(arr.GetIndex(i));

        elements.Sort((a, b) =>
        {
            if (a.IsNullOrUndefined && b.IsNullOrUndefined) return 0;
            if (a.IsNullOrUndefined) return 1;
            if (b.IsNullOrUndefined) return -1;

            if (compareFn != null)
            {
                var result = compareFn.Value.Call(JSValue.Undefined, [a, b]).ToNumber();
                if (double.IsNaN(result)) return 0;
                return result < 0 ? -1 : result > 0 ? 1 : 0;
            }

            return string.Compare(a.ToStringJS(), b.ToStringJS(), StringComparison.Ordinal);
        });

        var resultArr = Environment.Realm.Current.CreateArray();
        foreach (var e in elements) resultArr.Push(e);
        return resultArr;
    }

    // ES2023: toReversed()
    public static JSValue ToReversed(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var resultArr = Environment.Realm.Current.CreateArray();
        for (int i = arr.ArrayLength - 1; i >= 0; i--)
            resultArr.Push(arr.GetIndex(i));
        return resultArr;
    }

    // ES2023: toSpliced(start, deleteCount, ...items)
    public static JSValue ToSpliced(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var len = arr.ArrayLength;
        var start = args.Length > 0 ? NormalizeIndex((int)args[0].ToNumber(), len) : 0;
        var deleteCount = args.Length > 1 ? Math.Max(0, Math.Min((int)args[1].ToNumber(), len - start)) : len - start;
        var items = args.Length > 2 ? args[2..] : [];

        var resultArr = Environment.Realm.Current.CreateArray();
        for (int i = 0; i < start; i++)
            resultArr.Push(arr.GetIndex(i));
        foreach (var item in items)
            resultArr.Push(item);
        for (int i = start + deleteCount; i < len; i++)
            resultArr.Push(arr.GetIndex(i));
        return resultArr;
    }

    // ES2023: with(index, value)
    public static JSValue With(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var len = arr.ArrayLength;
        var index = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var value = args.Length > 1 ? args[1] : JSValue.Undefined;
        if (index < 0) index = len + index;
        if (index < 0 || index >= len)
            throw new JSRangeError("Invalid index");

        var resultArr = Environment.Realm.Current.CreateArray();
        for (int i = 0; i < len; i++)
            resultArr.Push(i == index ? value : arr.GetIndex(i));
        return resultArr;
    }

    // splice(start, deleteCount, ...items) — mutating
    public static JSValue Splice(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var len = arr.ArrayLength;
        var start = args.Length > 0 ? NormalizeIndex((int)args[0].ToNumber(), len) : 0;
        var deleteCount = args.Length > 1 ? Math.Max(0, Math.Min((int)args[1].ToNumber(), len - start)) : len - start;
        var items = args.Length > 2 ? args[2..] : [];

        // Collect deleted elements
        var deleted = Environment.Realm.Current.CreateArray();
        for (int i = 0; i < deleteCount; i++)
            deleted.Push(arr.GetIndex(start + i));

        // Build new elements list
        var newElements = new List<JSValue>();
        for (int i = 0; i < start; i++)
            newElements.Add(arr.GetIndex(i));
        foreach (var item in items)
            newElements.Add(item);
        for (int i = start + deleteCount; i < len; i++)
            newElements.Add(arr.GetIndex(i));

        // Replace all elements in-place
        arr.Set("length", 0);
        for (int i = 0; i < newElements.Count; i++)
            arr.SetIndex(i, newElements[i]);

        return deleted;
    }

    public static JSValue ReduceRight(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        int startIdx = arr.ArrayLength - 1;
        JSValue accumulator;

        if (args.Length > 1)
        {
            accumulator = args[1];
        }
        else
        {
            if (arr.ArrayLength == 0)
                throw new JSTypeError("Reduce of empty array with no initial value");
            accumulator = arr.GetIndex(arr.ArrayLength - 1);
            startIdx = arr.ArrayLength - 2;
        }

        for (int i = startIdx; i >= 0; i--)
            accumulator = callback.Call(JSValue.Undefined,
                [accumulator, arr.GetIndex(i), JSValue.FromDouble(i), arr]);

        return accumulator;
    }

    public static JSValue FlatMap(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var result = Environment.Realm.Current.CreateArray();
        for (int i = 0; i < arr.ArrayLength; i++)
        {
            var mapped = callback.Call(JSValue.Undefined, [arr.GetIndex(i), JSValue.FromDouble(i), arr]);
            if (mapped.Type == JSType.Object && mapped.AsObject() is JSArray mappedArr)
                for (int j = 0; j < mappedArr.ArrayLength; j++)
                    result.Push(mappedArr.GetIndex(j));
            else
                result.Push(mapped);
        }
        return result;
    }

    public static JSValue Keys(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var result = Environment.Realm.Current.CreateArray();
        for (int i = 0; i < arr.ArrayLength; i++)
            result.Push(JSValue.FromDouble(i));
        return result;
    }

    public static JSValue Values(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var result = Environment.Realm.Current.CreateArray();
        for (int i = 0; i < arr.ArrayLength; i++)
            result.Push(arr.GetIndex(i));
        return result;
    }

    public static JSValue Entries(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var realm = Environment.Realm.Current;
        var result = realm.CreateArray();
        for (int i = 0; i < arr.ArrayLength; i++)
        {
            var pair = realm.CreateArray();
            pair.Push(JSValue.FromDouble(i));
            pair.Push(arr.GetIndex(i));
            result.Push(pair);
        }
        return result;
    }

    public static JSValue CopyWithin(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var len = arr.ArrayLength;
        var target = args.Length > 0 ? NormalizeIndex((int)args[0].ToNumber(), len) : 0;
        var start = args.Length > 1 ? NormalizeIndex((int)args[1].ToNumber(), len) : 0;
        var end = args.Length > 2 ? NormalizeIndex((int)args[2].ToNumber(), len) : len;
        var count = Math.Min(end - start, len - target);
        // Copy to temp to handle overlapping
        var temp = new JSValue[count];
        for (int i = 0; i < count; i++)
            temp[i] = arr.GetIndex(start + i);
        for (int i = 0; i < count; i++)
            arr.SetIndex(target + i, temp[i]);
        return arr;
    }

    public static JSValue ToString(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var parts = new string[arr.ArrayLength];
        for (int i = 0; i < arr.ArrayLength; i++)
        {
            var elem = arr.GetIndex(i);
            parts[i] = elem.IsNullOrUndefined ? "" : elem.ToStringJS();
        }
        return JSValue.FromString(string.Join(",", parts));
    }

    public static JSObject CreateConstructor()
    {
        var arrayCtor = new JSFunction(
            callTarget: ArrayCall,
            constructTarget: ArrayConstruct,
            name: "Array",
            length: 0
        );

        arrayCtor.DefineMethod("isArray", IsArray, 1);
        arrayCtor.DefineMethod("of", Of, 0);
        arrayCtor.DefineMethod("from", From, 1);
        arrayCtor.DefineMethod("fromAsync", FromAsync, 1);

        return arrayCtor;
    }

    public static JSValue ArrayCall(JSValue thisArg, JSValue[] args)
    {
        var realm = Environment.Realm.Current;
        if (args.Length == 1 && args[0].Type == JSType.Number)
        {
            var arr = realm.CreateArray();
            var len = (int)args[0].AsNumber();
            for (int i = 0; i < len; i++)
                arr.Push(JSValue.Undefined);
            return arr;
        }
        return realm.CreateArray(args);
    }

    public static JSValue ArrayConstruct(JSValue[] args, JSValue? newTarget)
    {
        var realm = Environment.Realm.Current;
        if (args.Length == 1 && args[0].Type == JSType.Number)
        {
            var arr = realm.CreateArray();
            var len = (int)args[0].AsNumber();
            for (int i = 0; i < len; i++)
                arr.Push(JSValue.Undefined);
            return arr;
        }
        return realm.CreateArray(args);
    }

    // Array.isArray(value)
    public static JSValue IsArray(JSValue thisArg, JSValue[] args)
    {
        if (args.Length == 0) return JSValue.False;
        return JSValue.FromBool((args[0].Type == JSType.Object && args[0].AsObject() is JSArray));
    }

    // Array.of(...items)
    public static JSValue Of(JSValue thisArg, JSValue[] args)
    {
        var realm = Environment.Realm.Current;
        var result = realm.CreateArray();
        foreach (var arg in args)
            result.Push(arg);
        return result;
    }

    // Array.from(iterable, mapFn?)
    public static JSValue From(JSValue thisArg, JSValue[] args)
    {
        var realm = Environment.Realm.Current;
        var result = realm.CreateArray();
        if (args.Length == 0) return result;
        var source = args[0];
        JSValue? mapFn = args.Length > 1 && args[1].IsCallable ? (JSValue?)args[1] : null;

        if (source.Type == JSType.Object && source.AsObject() is JSArray srcArr)
        {
            for (int i = 0; i < srcArr.ArrayLength; i++)
            {
                var elem = srcArr.GetIndex(i);
                if (mapFn != null)
                    elem = mapFn.Value.Call(JSValue.Undefined, [elem, JSValue.FromDouble(i)]);
                result.Push(elem);
            }
        }
        else if (source.Type == JSType.String)
        {
            var s = source.AsString();
            for (int i = 0; i < s.Length; i++)
            {
                JSValue elem = JSValue.FromString(s[i].ToString());
                if (mapFn != null)
                    elem = mapFn.Value.Call(JSValue.Undefined, [elem, JSValue.FromDouble(i)]);
                result.Push(elem);
            }
        }
        return result;
    }

    // Array.fromAsync(asyncIterable, mapFn?)
    public static JSValue FromAsync(JSValue thisArg, JSValue[] args)
    {
        var realm = Environment.Realm.Current;
        var source = args.Length > 0 ? args[0] : JSValue.Undefined;
        JSValue? mapFn = args.Length > 1 && args[1].IsCallable ? (JSValue?)args[1] : null;

        // Return a Promise that resolves to an array
        return PromiseConstructor.CreateResolvedPromise(realm, () =>
        {
            var result = realm.CreateArray();
            if (source.Type == JSType.Object && source.AsObject() is JSArray srcArr)
            {
                for (int i = 0; i < srcArr.ArrayLength; i++)
                {
                    var elem = srcArr.GetIndex(i);
                    // If element is a promise/thenable, resolve it synchronously for MVP
                    elem = TryResolveValue(elem);
                    if (mapFn != null)
                        elem = mapFn.Value.Call(JSValue.Undefined, [elem, JSValue.FromDouble(i)]);
                    result.Push(elem);
                }
            }
            return result;
        });
    }

    private static JSValue TryResolveValue(JSValue value)
    {
        // For MVP: if the value has a then method (is thenable), we can't truly await.
        // Return as-is; the Promise wrapper handles the async semantics.
        return value;
    }

    private static void FlattenArray(JSArray source, JSArray target, int depth)
    {
        for (int i = 0; i < source.ArrayLength; i++)
        {
            var elem = source.GetIndex(i);
            if (depth > 0 && elem.Type == JSType.Object && elem.AsObject() is JSArray innerArr)
                FlattenArray(innerArr, target, depth - 1);
            else
                target.Push(elem);
        }
    }

    private static JSArray AsArray(JSValue val)
    {
        if (val.Type == JSType.Object && val.AsObject() is JSArray arr) return arr;
        throw new JSTypeError("Array.prototype method called on non-array");
    }

    private static int NormalizeIndex(int index, int length)
    {
        if (index < 0) index = Math.Max(length + index, 0);
        return Math.Min(index, length);
    }
}
