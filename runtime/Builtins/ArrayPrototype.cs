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

        return proto;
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
