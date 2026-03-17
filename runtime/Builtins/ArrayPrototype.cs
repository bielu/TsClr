namespace TsClr.Runtime.Builtins;

/// <summary>
/// Array.prototype methods.
/// Spec reference: 08-standard-library.md §3.2
/// </summary>
public static class ArrayPrototype
{
    public static JSObject Create()
    {
        var proto = new JSObject();

        proto.DefineMethod("push", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            foreach (var a in args) arr.Push(a);
            return new JSNumber(arr.ArrayLength);
        });

        proto.DefineMethod("pop", (thisArg, _) => AsArray(thisArg).Pop());

        proto.DefineMethod("indexOf", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var search = args.Length > 0 ? args[0] : JSValue.Undefined;
            for (int i = 0; i < arr.ArrayLength; i++)
                if (Operations.JSRuntime.StrictEquals(arr.GetIndex(i), search))
                    return new JSNumber(i);
            return new JSNumber(-1);
        }, 1);

        proto.DefineMethod("includes", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var search = args.Length > 0 ? args[0] : JSValue.Undefined;
            for (int i = 0; i < arr.ArrayLength; i++)
                if (Operations.JSRuntime.StrictEquals(arr.GetIndex(i), search))
                    return JSValue.True;
            return JSValue.False;
        }, 1);

        proto.DefineMethod("join", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var sep = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : ",";
            var parts = new string[arr.ArrayLength];
            for (int i = 0; i < arr.ArrayLength; i++)
            {
                var elem = arr.GetIndex(i);
                parts[i] = elem.IsNullOrUndefined ? "" : elem.ToStringJS();
            }
            return new JSString(string.Join(sep, parts));
        }, 1);

        proto.DefineMethod("forEach", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            var callbackThis = args.Length > 1 ? args[1] : JSValue.Undefined;
            for (int i = 0; i < arr.ArrayLength; i++)
                callback.Call(callbackThis, [arr.GetIndex(i), new JSNumber(i), arr]);
            return JSValue.Undefined;
        }, 1);

        proto.DefineMethod("map", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            var callbackThis = args.Length > 1 ? args[1] : JSValue.Undefined;
            var result = Environment.Realm.Current.CreateArray();
            for (int i = 0; i < arr.ArrayLength; i++)
            {
                var mapped = callback.Call(callbackThis, [arr.GetIndex(i), new JSNumber(i), arr]);
                result.Push(mapped);
            }
            return result;
        }, 1);

        proto.DefineMethod("filter", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            var callbackThis = args.Length > 1 ? args[1] : JSValue.Undefined;
            var result = Environment.Realm.Current.CreateArray();
            for (int i = 0; i < arr.ArrayLength; i++)
            {
                var elem = arr.GetIndex(i);
                var keep = callback.Call(callbackThis, [elem, new JSNumber(i), arr]);
                if (keep.ToBoolean()) result.Push(elem);
            }
            return result;
        }, 1);

        proto.DefineMethod("reduce", (thisArg, args) =>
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
                    [accumulator, arr.GetIndex(i), new JSNumber(i), arr]);

            return accumulator;
        }, 1);

        proto.DefineMethod("slice", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var len = arr.ArrayLength;
            var start = args.Length > 0 ? NormalizeIndex((int)args[0].ToNumber(), len) : 0;
            var end = args.Length > 1 ? NormalizeIndex((int)args[1].ToNumber(), len) : len;
            var result = Environment.Realm.Current.CreateArray();
            for (int i = start; i < end && i < len; i++)
                result.Push(arr.GetIndex(i));
            return result;
        }, 2);

        proto.DefineMethod("concat", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var result = Environment.Realm.Current.CreateArray(arr.Elements);
            foreach (var arg in args)
            {
                if (arg is JSArray otherArr)
                    foreach (var elem in otherArr.Elements)
                        result.Push(elem);
                else
                    result.Push(arg);
            }
            return result;
        });

        proto.DefineMethod("reverse", (thisArg, _) =>
        {
            var arr = AsArray(thisArg);
            for (int i = 0, j = arr.ArrayLength - 1; i < j; i++, j--)
            {
                var tmp = arr.GetIndex(i);
                arr.SetIndex(i, arr.GetIndex(j));
                arr.SetIndex(j, tmp);
            }
            return arr;
        });

        proto.DefineMethod("find", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            for (int i = 0; i < arr.ArrayLength; i++)
            {
                var elem = arr.GetIndex(i);
                if (callback.Call(JSValue.Undefined, [elem, new JSNumber(i), arr]).ToBoolean())
                    return elem;
            }
            return JSValue.Undefined;
        }, 1);

        proto.DefineMethod("some", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            for (int i = 0; i < arr.ArrayLength; i++)
                if (callback.Call(JSValue.Undefined, [arr.GetIndex(i), new JSNumber(i), arr]).ToBoolean())
                    return JSValue.True;
            return JSValue.False;
        }, 1);

        proto.DefineMethod("every", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            for (int i = 0; i < arr.ArrayLength; i++)
                if (!callback.Call(JSValue.Undefined, [arr.GetIndex(i), new JSNumber(i), arr]).ToBoolean())
                    return JSValue.False;
            return JSValue.True;
        }, 1);

        proto.DefineMethod("sort", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var compareFn = args.Length > 0 && args[0].IsCallable ? args[0] : null;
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
                    var result = compareFn.Call(JSValue.Undefined, [a, b]).ToNumber();
                    if (double.IsNaN(result)) return 0;
                    return result < 0 ? -1 : result > 0 ? 1 : 0;
                }

                // Default: compare as strings
                return string.Compare(a.ToStringJS(), b.ToStringJS(), StringComparison.Ordinal);
            });

            for (int i = 0; i < elements.Count; i++)
                arr.SetIndex(i, elements[i]);
            return arr;
        }, 1);

        proto.DefineMethod("flat", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var depth = args.Length > 0 && !args[0].IsNullOrUndefined ? (int)args[0].ToNumber() : 1;
            var result = Environment.Realm.Current.CreateArray();
            FlattenArray(arr, result, depth);
            return result;
        }, 0);

        proto.DefineMethod("findIndex", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            for (int i = 0; i < arr.ArrayLength; i++)
            {
                var elem = arr.GetIndex(i);
                if (callback.Call(JSValue.Undefined, [elem, new JSNumber(i), arr]).ToBoolean())
                    return new JSNumber(i);
            }
            return new JSNumber(-1);
        }, 1);

        proto.DefineMethod("fill", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var value = args.Length > 0 ? args[0] : JSValue.Undefined;
            var len = arr.ArrayLength;
            var start = args.Length > 1 ? NormalizeIndex((int)args[1].ToNumber(), len) : 0;
            var end = args.Length > 2 ? NormalizeIndex((int)args[2].ToNumber(), len) : len;
            for (int i = start; i < end; i++)
                arr.SetIndex(i, value);
            return arr;
        }, 1);

        proto.DefineMethod("at", (thisArg, args) =>
        {
            var arr = AsArray(thisArg);
            var len = arr.ArrayLength;
            var index = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            if (index < 0) index = len + index;
            if (index < 0 || index >= len) return JSValue.Undefined;
            return arr.GetIndex(index);
        }, 1);

        return proto;
    }

    public static JSObject CreateConstructor()
    {
        var arrayCtor = new JSFunction(
            callTarget: (_, args) =>
            {
                var realm = Environment.Realm.Current;
                if (args.Length == 1 && args[0] is JSNumber num)
                {
                    var arr = realm.CreateArray();
                    var len = (int)num.Value;
                    for (int i = 0; i < len; i++)
                        arr.Push(JSValue.Undefined);
                    return arr;
                }
                return realm.CreateArray(args);
            },
            constructTarget: (args, _) =>
            {
                var realm = Environment.Realm.Current;
                if (args.Length == 1 && args[0] is JSNumber num)
                {
                    var arr = realm.CreateArray();
                    var len = (int)num.Value;
                    for (int i = 0; i < len; i++)
                        arr.Push(JSValue.Undefined);
                    return arr;
                }
                return realm.CreateArray(args);
            },
            name: "Array",
            length: 0
        );

        // Array.isArray(value)
        arrayCtor.DefineMethod("isArray", (_, args) =>
        {
            if (args.Length == 0) return JSValue.False;
            return JSValue.FromBool(args[0] is JSArray);
        }, 1);

        // Array.from(iterable, mapFn?)
        arrayCtor.DefineMethod("from", (_, args) =>
        {
            var realm = Environment.Realm.Current;
            var result = realm.CreateArray();
            if (args.Length == 0) return result;
            var source = args[0];
            var mapFn = args.Length > 1 && args[1].IsCallable ? args[1] : null;

            if (source is JSArray srcArr)
            {
                for (int i = 0; i < srcArr.ArrayLength; i++)
                {
                    var elem = srcArr.GetIndex(i);
                    if (mapFn != null)
                        elem = mapFn.Call(JSValue.Undefined, [elem, new JSNumber(i)]);
                    result.Push(elem);
                }
            }
            else if (source is JSString srcStr)
            {
                var s = srcStr.ToStringJS();
                for (int i = 0; i < s.Length; i++)
                {
                    JSValue elem = new JSString(s[i].ToString());
                    if (mapFn != null)
                        elem = mapFn.Call(JSValue.Undefined, [elem, new JSNumber(i)]);
                    result.Push(elem);
                }
            }
            return result;
        }, 1);

        return arrayCtor;
    }

    private static void FlattenArray(JSArray source, JSArray target, int depth)
    {
        for (int i = 0; i < source.ArrayLength; i++)
        {
            var elem = source.GetIndex(i);
            if (depth > 0 && elem is JSArray innerArr)
                FlattenArray(innerArr, target, depth - 1);
            else
                target.Push(elem);
        }
    }

    private static JSArray AsArray(JSValue val)
    {
        if (val is JSArray arr) return arr;
        throw new JSTypeError("Array.prototype method called on non-array");
    }

    private static int NormalizeIndex(int index, int length)
    {
        if (index < 0) index = Math.Max(length + index, 0);
        return Math.Min(index, length);
    }
}
