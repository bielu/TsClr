using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Array.prototype methods.
/// Spec reference: 08-standard-library.md §3.2
/// </summary>
public class ArrayPrototype : ICreatePrototype
{
    public static void Register(Realm realm)
    {
        realm.GlobalObject.TsClrSet("Array", CreateConstructor());
    }

    public static JSObject Create()
    {
        var proto = new JSObject();
        JSBindingRegistry.InstallPrototypeMethods(proto, typeof(ArrayPrototype));

        // Symbol.iterator — returns an iterator over array elements
        var symKey = JSSymbol.Iterator.PropertyKey;
        proto.DefineOwnProperty(symKey, PropertyDescriptor.Data(new JSNativeFunction((thisArg, _) => Iterate(thisArg, ElementAt)), writable: true, enumerable: false, configurable: true));

        return proto;
    }

    private static readonly Func<JSArray, int, JSValue> ElementAt = static (array, i) => array.GetIndex(i);

    private static int _iterateAt; // where it was found last; a wrong place is noticed

    /// <summary>
    /// The iterator of an array whose Symbol.iterator is the one every array has, or null. Reading that function and calling it
    /// would give the same.
    /// </summary>
    internal static JSObject? IteratorOfPlain(JSObject candidate) => IteratesAsUsual(candidate)
        ? IteratorHelpers.CreateIterator(Realm.Current, new ArrayIterator((JSArray)candidate, ElementAt))
        : null;

    /// <summary>Whether a loop over this is one over the elements of an array: nothing has replaced its Symbol.iterator</summary>
    internal static bool IteratesAsUsual(JSObject candidate)
    {
        var realm = Realm.Current;
        if (candidate.GetType() != typeof(JSArray) || candidate.PropertiesOrNull is not null
            || !ReferenceEquals(candidate.Prototype, realm.ArrayPrototype)) return false;
        var properties = realm.ArrayPrototype.GetProperties();
        var key = JSSymbol.Iterator.PropertyKey;
        if (!properties.TryGetAt(_iterateAt, key, out var stored) && !properties.TryGet(key, out _iterateAt, out stored)) return false;
        if (stored.IsDescriptor) stored = stored.AsDescriptor().ValueOrUndefined;
        return stored.IsObject && ReferenceEquals(stored.AsObject(), realm.ArrayIterate);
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

    public static JSValue Shift(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        if (arr.ArrayLength == 0) return JSValue.Undefined;
        var first = arr.GetIndex(0);
        if (arr.TryRemoveFirst()) return first;
        // An index without an element stays without one, a place further to the front
        var rest = new List<JSValue?>();
        for (var i = 1; i < arr.ArrayLength; i++) rest.Add(arr.HasElement(i) ? arr.GetIndex(i) : (JSValue?)null);
        arr.ClearElements();
        foreach (var element in rest)
        {
            if (element is { } value) arr.Push(value);
            else arr.PushHole();
        }
        return first;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue Unshift(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var elements = new List<JSValue>(args);
        for (var i = 0; i < arr.ArrayLength; i++) elements.Add(arr.GetIndex(i));
        arr.ClearElements();
        foreach (var element in elements) arr.Push(element);
        return JSValue.FromDouble(arr.ArrayLength);
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue FindLast(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var index = LastMatch(arr, args);
        return index < 0 ? JSValue.Undefined : arr.GetIndex(index);
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue FindLastIndex(JSValue thisArg, JSValue[] args)
        => JSValue.FromDouble(LastMatch(AsArray(thisArg), args));

    private static int LastMatch(JSArray arr, JSValue[] args)
    {
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var callbackThis = args.Length > 1 ? args[1] : JSValue.Undefined;
        for (var i = arr.ArrayLength - 1; i >= 0; i--)
            if (callback.Call(callbackThis, arr.GetIndex(i), JSValue.FromDouble(i), arr).ToBoolean())
                return i;
        return -1;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue IndexOf(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var search = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (var i = 0; i < arr.ArrayLength; i++)
            if (Operations.JSRuntime.StrictEquals(arr.GetIndex(i), search))
                return JSValue.FromDouble(i);
        return JSValue.FromDouble(-1);
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue LastIndexOf(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var search = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (var i = arr.ArrayLength - 1; i >= 0; i--)
            if (Operations.JSRuntime.StrictEquals(arr.GetIndex(i), search))
                return JSValue.FromDouble(i);
        return JSValue.FromDouble(-1);
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue Includes(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var search = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (var i = 0; i < arr.ArrayLength; i++)
            if (JSValueEqualityComparer.Instance.Equals(arr.GetIndex(i), search))
                return JSValue.True;
        return JSValue.False;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue Join(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var sep = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : ",";
        return JSValue.FromString(arr.Join(sep));
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue ForEach(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var callbackThis = args.Length > 1 ? args[1] : JSValue.Undefined;
        for (int i = 0, count = arr.ArrayLength; i < count; i++)
        {
            if (!arr.HasElement(i)) continue;
            callback.Call(callbackThis, arr.GetIndex(i), JSValue.FromDouble(i), arr);
        }
        return JSValue.Undefined;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue Map(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var callbackThis = args.Length > 1 ? args[1] : JSValue.Undefined;
        var result = Realm.Current.CreateArray();
        for (int i = 0, count = arr.ArrayLength; i < count; i++)
        {
            if (!arr.HasElement(i)) { result.PushHole(); continue; }
            var mapped = callback.Call(callbackThis, arr.GetIndex(i), JSValue.FromDouble(i), arr);
            result.Push(mapped);
        }
        return result;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue Filter(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var callbackThis = args.Length > 1 ? args[1] : JSValue.Undefined;
        var result = Realm.Current.CreateArray();
        for (int i = 0, count = arr.ArrayLength; i < count; i++)
        {
            if (!arr.HasElement(i)) continue;
            var elem = arr.GetIndex(i);
            var keep = callback.Call(callbackThis, elem, JSValue.FromDouble(i), arr);
            if (keep.ToBoolean()) result.Push(elem);
        }
        return result;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue Reduce(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var startIdx = 0;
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

        for (int i = startIdx, count = arr.ArrayLength; i < count; i++)
        {
            if (!arr.HasElement(i)) continue;
            accumulator = callback.Call(JSValue.Undefined,
                accumulator, arr.GetIndex(i), JSValue.FromDouble(i), arr);
        }

        return accumulator;
    }

    [JSExport(ExpectedArgsLength =2)]
    public static JSValue Slice(JSValue thisArg, JSValue[] args)
    {
        var realm = Realm.Current;
        var result = realm.CreateArray();

        // Support array-like objects (arguments, NodeList, etc.)
        if (thisArg.AsArray() is { } arr)
        {
            var len = arr.ArrayLength;
            var start = args.Length > 0 ? NormalizeIndex((int)args[0].ToNumber(), len) : 0;
            var end = args.Length > 1 ? NormalizeIndex((int)args[1].ToNumber(), len) : len;
            for (var i = start; i < end && i < len; i++)
                result.Push(arr.GetIndex(i));
        }
        else if (thisArg.IsObject)
        {
            var lengthVal = thisArg.TsClrGet("length");
            var len = lengthVal.IsNumber ? (int)lengthVal.ToNumber() : 0;
            var start = args.Length > 0 ? NormalizeIndex((int)args[0].ToNumber(), len) : 0;
            var end = args.Length > 1 ? NormalizeIndex((int)args[1].ToNumber(), len) : len;
            for (var i = start; i < end && i < len; i++)
                result.Push(thisArg.TsClrGet(JSValue.FromDouble(i)));
        }
        return result;
    }

    public static JSValue Concat(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var result = Realm.Current.CreateArray(arr.Elements);
        foreach (var arg in args)
        {
            if (arg.AsArray() is { } otherArr)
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

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue Find(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (int i = 0, count = arr.ArrayLength; i < count; i++)
        {
            var elem = arr.GetIndex(i);
            if (callback.Call(JSValue.Undefined, elem, JSValue.FromDouble(i), arr).ToBoolean())
                return elem;
        }
        return JSValue.Undefined;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue Some(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (int i = 0, count = arr.ArrayLength; i < count; i++)
            if (arr.HasElement(i) && callback.Call(JSValue.Undefined, arr.GetIndex(i), JSValue.FromDouble(i), arr).ToBoolean())
                return JSValue.True;
        return JSValue.False;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue Every(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (int i = 0, count = arr.ArrayLength; i < count; i++)
            if (arr.HasElement(i) && !callback.Call(JSValue.Undefined, arr.GetIndex(i), JSValue.FromDouble(i), arr).ToBoolean())
                return JSValue.False;
        return JSValue.True;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue Sort(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var compareFn = args.Length > 0 && args[0].IsCallable ? (JSValue?)args[0] : null;
        var elements = new List<JSValue>();
        for (var i = 0; i < arr.ArrayLength; i++)
            elements.Add(arr.GetIndex(i));

        SortElements(elements, compareFn);

        for (var i = 0; i < elements.Count; i++)
            arr.SetIndex(i, elements[i]);
        return arr;
    }

    public static JSValue Flat(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var depth = args.Length > 0 && !args[0].IsNullOrUndefined ? (int)args[0].ToNumber() : 1;
        var result = Realm.Current.CreateArray();
        FlattenArray(arr, result, depth);
        return result;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue FindIndex(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        for (int i = 0, count = arr.ArrayLength; i < count; i++)
        {
            var elem = arr.GetIndex(i);
            if (callback.Call(JSValue.Undefined, elem, JSValue.FromDouble(i), arr).ToBoolean())
                return JSValue.FromDouble(i);
        }
        return JSValue.FromDouble(-1);
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue Fill(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var value = args.Length > 0 ? args[0] : JSValue.Undefined;
        var len = arr.ArrayLength;
        var start = args.Length > 1 ? NormalizeIndex((int)args[1].ToNumber(), len) : 0;
        var end = args.Length > 2 ? NormalizeIndex((int)args[2].ToNumber(), len) : len;
        for (var i = start; i < end; i++)
            arr.SetIndex(i, value);
        return arr;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue At(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var len = arr.ArrayLength;
        var index = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        if (index < 0) index = len + index;
        if (index < 0 || index >= len) return JSValue.Undefined;
        return arr.GetIndex(index);
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue ToSorted(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var compareFn = args.Length > 0 && args[0].IsCallable ? (JSValue?)args[0] : null;
        var elements = new List<JSValue>();
        for (var i = 0; i < arr.ArrayLength; i++)
            elements.Add(arr.GetIndex(i));

        SortElements(elements, compareFn);

        var resultArr = Realm.Current.CreateArray();
        foreach (var e in elements) resultArr.Push(e);
        return resultArr;
    }

    private static void SortElements(List<JSValue> elements, JSValue? compareFn)
    {
        elements.Sort((a, b) =>
        {
            if (a.IsNullOrUndefined && b.IsNullOrUndefined) return 0;
            if (a.IsNullOrUndefined) return 1;
            if (b.IsNullOrUndefined) return -1;

            if (compareFn != null)
            {
                var result = compareFn.Value.Call(JSValue.Undefined, a, b).ToNumber();
                if (double.IsNaN(result)) return 0;
                return result < 0 ? -1 : result > 0 ? 1 : 0;
            }

            return string.Compare(a.ToStringJS(), b.ToStringJS(), StringComparison.Ordinal);
        });
    }

    // ES2023: toReversed()
    public static JSValue ToReversed(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var resultArr = Realm.Current.CreateArray();
        for (var i = arr.ArrayLength - 1; i >= 0; i--)
            resultArr.Push(arr.GetIndex(i));
        return resultArr;
    }

    [JSExport(ExpectedArgsLength =2)]
    public static JSValue ToSpliced(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var len = arr.ArrayLength;
        var start = args.Length > 0 ? NormalizeIndex((int)args[0].ToNumber(), len) : 0;
        var deleteCount = args.Length > 1 ? Math.Max(0, Math.Min((int)args[1].ToNumber(), len - start)) : len - start;
        var items = args.Length > 2 ? args[2..] : [];

        var resultArr = Realm.Current.CreateArray();
        for (var i = 0; i < start; i++)
            resultArr.Push(arr.GetIndex(i));
        foreach (var item in items)
            resultArr.Push(item);
        for (var i = start + deleteCount; i < len; i++)
            resultArr.Push(arr.GetIndex(i));
        return resultArr;
    }

    [JSExport(ExpectedArgsLength =2)]
    public static JSValue With(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var len = arr.ArrayLength;
        var index = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var value = args.Length > 1 ? args[1] : JSValue.Undefined;
        if (index < 0) index = len + index;
        if (index < 0 || index >= len)
            throw new JSRangeError("Invalid index");

        var resultArr = Realm.Current.CreateArray();
        for (var i = 0; i < len; i++)
            resultArr.Push(i == index ? value : arr.GetIndex(i));
        return resultArr;
    }

    [JSExport(ExpectedArgsLength =2)]
    public static JSValue Splice(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var len = arr.ArrayLength;
        var start = args.Length > 0 ? NormalizeIndex((int)args[0].ToNumber(), len) : 0;
        var deleteCount = args.Length > 1 ? Math.Max(0, Math.Min((int)args[1].ToNumber(), len - start)) : len - start;
        var items = args.Length > 2 ? args[2..] : [];

        // Collect deleted elements
        var deleted = Realm.Current.CreateArray();
        for (var i = 0; i < deleteCount; i++)
            deleted.Push(arr.GetIndex(start + i));

        // Build new elements list
        var newElements = new List<JSValue>();
        for (var i = 0; i < start; i++)
            newElements.Add(arr.GetIndex(i));
        foreach (var item in items)
            newElements.Add(item);
        for (var i = start + deleteCount; i < len; i++)
            newElements.Add(arr.GetIndex(i));

        // Replace all elements in-place
        arr.ClearElements();
        for (var i = 0; i < newElements.Count; i++)
            arr.Push(newElements[i]);

        return deleted;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue ReduceRight(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var startIdx = arr.ArrayLength - 1;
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

        for (var i = startIdx; i >= 0; i--)
            accumulator = callback.Call(JSValue.Undefined,
                accumulator, arr.GetIndex(i), JSValue.FromDouble(i), arr);

        return accumulator;
    }

    [JSExport(ExpectedArgsLength =1)]
    public static JSValue FlatMap(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var result = Realm.Current.CreateArray();
        for (int i = 0, count = arr.ArrayLength; i < count; i++)
        {
            var mapped = callback.Call(JSValue.Undefined, arr.GetIndex(i), JSValue.FromDouble(i), arr);
            if (mapped.AsArray() is { } mappedArr)
                for (var j = 0; j < mappedArr.ArrayLength; j++)
                    result.Push(mappedArr.GetIndex(j));
            else
                result.Push(mapped);
        }
        return result;
    }

    public static JSValue Keys(JSValue thisArg, JSValue[] args) => Iterate(thisArg, (_, i) => JSValue.FromDouble(i));

    public static JSValue Values(JSValue thisArg, JSValue[] args) => Iterate(thisArg, (arr, i) => arr.GetIndex(i));

    public static JSValue Entries(JSValue thisArg, JSValue[] args) => Iterate(thisArg, (arr, i) =>
        JSValue.FromObject(Realm.Current.CreateArray([JSValue.FromDouble(i), arr.GetIndex(i)])));

    /// <summary>An iterator that reads the array as it goes: it sees elements added while it runs. Array-likes (the arguments object) are read first</summary>
    private static JSValue Iterate(JSValue thisArg, Func<JSArray, int, JSValue> item)
    {
        if (thisArg.AsArray() is not { } arr)
        {
            if (!thisArg.IsObject) throw new JSTypeError("Array.prototype method called on non-array");
            arr = Realm.Current.CreateArray();
            var length = thisArg.TsClrGet("length").ToNumber();
            for (var i = 0; i < length; i++) arr.Push(thisArg.TsClrGet(i.ToString()));
        }
        return IteratorHelpers.CreateIterator(Realm.Current, new ArrayIterator(arr, item));
    }

    private sealed class ArrayIterator(JSArray array, Func<JSArray, int, JSValue> item) : IteratorHelpers.NativeIterator
    {
        private int _index;

        public override bool TryNext(out JSValue value)
        {
            if (_index >= 0 && _index < array.ArrayLength)
            {
                value = item(array, _index++);
                return true;
            }
            _index = -1; // once at the end, it stays there
            value = JSValue.Undefined;
            return false;
        }
    }

    [JSExport(ExpectedArgsLength =2)]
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
        for (var i = 0; i < count; i++)
            temp[i] = arr.GetIndex(start + i);
        for (var i = 0; i < count; i++)
            arr.SetIndex(target + i, temp[i]);
        return arr;
    }

    public static JSValue ToString(JSValue thisArg, JSValue[] args)
    {
        var arr = AsArray(thisArg);
        var parts = new string[arr.ArrayLength];
        for (var i = 0; i < arr.ArrayLength; i++)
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

        // Set Array.prototype to the realm's ArrayPrototype (with slice, map, etc.)
        var realm = Realm.Current;
        arrayCtor.DefineOwnProperty("prototype", PropertyDescriptor.Data(
            JSValue.FromObject(realm.ArrayPrototype), writable: false, enumerable: false, configurable: false));

        // Array.prototype.constructor = Array
        realm.ArrayPrototype.DefineOwnProperty("constructor",
            PropertyDescriptor.Data(JSValue.FromObject(arrayCtor), writable: true, enumerable: false, configurable: true));

        return arrayCtor;
    }

    [JSIgnore]
    public static JSValue ArrayCall(JSValue thisArg, JSValue[] args)
    {
        var realm = Realm.Current;
        if (args is [{ IsNumber: true } _])
        {
            var arr = realm.CreateArray();
            var len = (int)args[0].AsNumber();
            for (var i = 0; i < len; i++)
                arr.Push(JSValue.Undefined);
            return arr;
        }
        return realm.CreateArray(args);
    }

    [JSIgnore]
    public static JSValue ArrayConstruct(JSValue[] args, JSValue? newTarget)
    {
        var realm = Realm.Current;
        if (args is [{ IsNumber: true } _])
        {
            var arr = realm.CreateArray();
            var len = (int)args[0].AsNumber();
            for (var i = 0; i < len; i++)
                arr.Push(JSValue.Undefined);
            return arr;
        }
        return realm.CreateArray(args);
    }

    [JSIgnore]
    public static JSValue IsArray(JSValue thisArg, JSValue[] args)
    {
        if (args.Length == 0) return JSValue.False;
        return JSValue.FromBool(args[0].IsArray);
    }

    [JSIgnore]
    public static JSValue Of(JSValue thisArg, JSValue[] args)
    {
        var realm = Realm.Current;
        var result = realm.CreateArray();
        foreach (var arg in args)
            result.Push(arg);
        return result;
    }

    [JSIgnore]
    public static JSValue From(JSValue thisArg, JSValue[] args)
    {
        var realm = Realm.Current;
        var result = realm.CreateArray();
        if (args.Length == 0) return result;
        var source = args[0];
        var mapFn = args.Length > 1 && args[1].IsCallable ? (JSValue?)args[1] : null;

        // 1. Try iterable protocol (Symbol.iterator)
        var iterMethod = source.TsClrGet(JSValue.FromSymbol(JSSymbol.Iterator));
        if (iterMethod.IsCallable)
        {
            var iter = iterMethod.Call(source, []);
            var i = 0;
            while (true)
            {
                var next = iter.TsClrGet("next");
                if (!next.IsCallable) break;
                var stepResult = next.Call(iter, []);
                if (JSValue.ToBool(stepResult.TsClrGet("done"))) break;
                var elem = stepResult.TsClrGet("value");
                if (mapFn != null)
                    elem = mapFn.Value.Call(JSValue.Undefined, [elem, JSValue.FromDouble(i)]);
                result.Push(elem);
                i++;
            }
            return result;
        }

        // 2. Array fast path
        if (source.AsArray() is { } srcArr)
        {
            for (var i = 0; i < srcArr.ArrayLength; i++)
            {
                var elem = srcArr.GetIndex(i);
                if (mapFn != null)
                    elem = mapFn.Value.Call(JSValue.Undefined, [elem, JSValue.FromDouble(i)]);
                result.Push(elem);
            }
            return result;
        }

        // 3. String
        if (source.IsString)
        {
            var s = source.AsString();
            for (var i = 0; i < s.Length; i++)
            {
                var elem = JSValue.FromString(s[i].ToString());
                if (mapFn != null)
                    elem = mapFn.Value.Call(JSValue.Undefined, [elem, JSValue.FromDouble(i)]);
                result.Push(elem);
            }
            return result;
        }

        // 4. Array-like objects (objects with length property)
        if (source.IsObject)
        {
            var lenVal = source.TsClrGet("length");
            if (!lenVal.IsNullOrUndefined)
            {
                var len = (int)lenVal.ToNumber();
                for (var i = 0; i < len; i++)
                {
                    var elem = source.TsClrGet(i.ToString());
                    if (mapFn != null)
                        elem = mapFn.Value.Call(JSValue.Undefined, [elem, JSValue.FromDouble(i)]);
                    result.Push(elem);
                }
            }
        }
        return result;
    }

    [JSIgnore]
    public static JSValue FromAsync(JSValue thisArg, JSValue[] args)
    {
        var realm = Realm.Current;
        var source = args.Length > 0 ? args[0] : JSValue.Undefined;
        var mapFn = args.Length > 1 && args[1].IsCallable ? (JSValue?)args[1] : null;

        // Return a Promise that resolves to an array
        return PromiseConstructor.CreateResolvedPromise(realm, () =>
        {
            var result = realm.CreateArray();
            if (source.AsArray() is { } srcArr)
            {
                for (var i = 0; i < srcArr.ArrayLength; i++)
                {
                    var elem = srcArr.GetIndex(i);
                    // If element is a promise/thenable, resolve it synchronously for MVP
                    elem = TryResolveValue(elem);
                    if (mapFn != null)
                        elem = mapFn.Value.Call(JSValue.Undefined, elem, JSValue.FromDouble(i));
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
        for (var i = 0; i < source.ArrayLength; i++)
        {
            var elem = source.GetIndex(i);
            if (depth > 0 && elem.AsArray() is { } innerArr)
                FlattenArray(innerArr, target, depth - 1);
            else
                target.Push(elem);
        }
    }

    private static JSArray AsArray(JSValue val)
        => val.AsArray() ?? throw new JSTypeError("Array.prototype method called on non-array");

    private static int NormalizeIndex(int index, int length)
    {
        if (index < 0) index = Math.Max(length + index, 0);
        return Math.Min(index, length);
    }
}
