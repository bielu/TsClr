using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Operations;

/// <summary>
/// ECMAScript helper operations — spread, rest, iterators, destructuring, instanceof, etc.
/// </summary>
public static partial class JSRuntime
{
    // === Spread helpers ===
    public static void SpreadIntoArray(JSArray target, JSValue source)
    {
        // Fast path: JSArray
        if (source.AsArray() is { } srcArr)
        {
            for (int i = 0; i < srcArr.ArrayLength; i++)
                target.Push(srcArr.GetIndex(i));
            return;
        }

        // String spread: each character
        if (source.Type == CilBinding.JSType.String)
        {
            var str = source.AsString();
            for (int i = 0; i < str.Length; i++)
                target.Push(CilBinding.JSValue.FromString(str[i].ToString()));
            return;
        }

        // Iterator protocol
        try
        {
            var iter = GetIterator(source);
            var nextFn = iter.TsClrGet("next");
            if (!nextFn.IsCallable) return;
            while (true)
            {
                var result = nextFn.Call(iter, []);
                if (CilBinding.JSValue.ToBool(result.TsClrGet("done"))) break;
                target.Push(result.TsClrGet("value"));
            }
        }
        catch
        {
            // Fallback: array-like with length
            if (source.IsObject)
            {
                var lenVal = source.TsClrGet("length");
                if (!lenVal.IsNullOrUndefined)
                {
                    var len = (int)lenVal.ToNumber();
                    for (int i = 0; i < len; i++)
                        target.Push(source.TsClrGet(i.ToString()));
                }
            }
        }
    }

    public static JSValue[] ArrayToArgs(JSArray arr)
    {
        var result = new JSValue[arr.ArrayLength];
        for (int i = 0; i < arr.ArrayLength; i++)
            result[i] = arr.GetIndex(i);
        return result;
    }

    // === Accessor properties (getters/setters) ===
    public static void DefineAccessor(JSValue obj, string name, JSValue getter, JSValue setter)
    {
        if (obj.Type == JSType.Object && obj.AsObject() is JSObject jsObj)
        {
            var desc = new PropertyDescriptor
            {
                Enumerable = true,
                Configurable = true,
            };
            if (getter.AsFunction() is { } getterFn) desc.Getter = getterFn;
            if (setter.AsFunction() is { } setterFn) desc.Setter = setterFn;
            jsObj.DefineOwnProperty(name, desc);
        }
    }

    /// <summary>DefineAccessor with a JSValue key (for computed property names)</summary>
    public static void DefineAccessorJSV(JSValue obj, JSValue key, JSValue getter, JSValue setter)
        => DefineAccessor(obj, key.ToStringJS(), getter, setter);

    // === Arguments object ===
    public static JSValue CreateArgumentsObject(JSValue[] args)
    {
        // Create an object (not an array) with own indexed properties + length + callee
        var realm = Environment.Realm.Current;
        var obj = realm.CreateObject();
        for (int i = 0; i < args.Length; i++)
        {
            obj.DefineOwnProperty(i.ToString(), PropertyDescriptor.Data(args[i], writable: true, enumerable: true, configurable: true));
        }
        obj.DefineOwnProperty("length", PropertyDescriptor.Data(JSNumber.Create(args.Length), writable: true, enumerable: false, configurable: true));
        // callee — points to the executing function (set to undefined; caller sets it)
        obj.DefineOwnProperty("callee", PropertyDescriptor.Data(JSValue.Undefined, writable: true, enumerable: false, configurable: true));
        // Symbol.iterator — returns an array iterator over the indexed values
        var iterKey = "@@sym:" + CilBinding.JSSymbol.Iterator.SymbolId;
        obj.DefineMethod(iterKey, (thisArg, _) =>
        {
            var self = thisArg.AsObject();
            var len = (int)self.TsClrGet("length").ToNumber();
            var items = new List<CilBinding.JSValue>();
            for (int j = 0; j < len; j++)
                items.Add(self.TsClrGet(j.ToString()));
            return CilBinding.JSValue.FromObject(
                Builtins.IteratorHelpers.CreateIterator(realm, items, v => v));
        });
        return JSValue.FromObject(obj);
    }

    // === Rest parameters ===
    public static JSValue CreateRestArray(JSValue[] args, int startIndex)
    {
        var realm = Environment.Realm.Current;
        var arr = realm.CreateArray();
        for (int i = startIndex; i < args.Length; i++)
            arr.Push(args[i]);
        return arr;
    }

    // === For-in: get enumerable own keys ===
    public static JSValue GetOwnKeys(JSValue obj)
    {
        var realm = Environment.Realm.Current;
        var arr = realm.CreateArray();
        if (obj.Type == JSType.Object && obj.AsObject() is JSObject jsObj)
        {
            foreach (var key in jsObj.OwnPropertyKeys())
            {
                var desc = jsObj.GetOwnPropertyDescriptor(key);
                if (desc != null && desc.Enumerable)
                    arr.Push(JSValue.FromString(key));
            }
        }
        return arr;
    }

    // === Object rest destructuring: copy all properties except excluded keys ===
    public static JSValue ObjectRest(JSValue source, JSValue excludeKeys)
    {
        var realm = Environment.Realm.Current;
        var result = realm.CreateObject();
        if (source.Type == JSType.Object && source.AsObject() is JSObject sourceObj)
        {
            var exclude = new System.Collections.Generic.HashSet<string>();
            if (excludeKeys.AsArray() is { } exArr)
            {
                for (int i = 0; i < exArr.ArrayLength; i++)
                {
                    var key = exArr.GetIndex(i);
                    exclude.Add(key.ToStringJS());
                }
            }

            foreach (var key in sourceObj.OwnPropertyKeys())
            {
                if (exclude.Contains(key)) continue;
                var desc = sourceObj.GetOwnPropertyDescriptor(key);
                if (desc != null && desc.Enumerable)
                    result.TsClrSet(key, desc.Value ?? JSValue.Undefined);
            }
        }
        return result;
    }

    // === Iterator protocol for for-of ===
    public static JSValue GetIterator(JSValue iterable)
    {
        // Check for Symbol.iterator method first
        var symbolIteratorMethod = iterable.TsClrGet(JSValue.FromSymbol(JSSymbol.Iterator));
        if (symbolIteratorMethod.IsCallable)
        {
            return symbolIteratorMethod.Call(iterable, []);
        }

        var nextMethod = iterable.TsClrGet("next");
        if (nextMethod.IsCallable) return iterable;

        // String iteration: iterate over code points
        if (iterable.Type == JSType.String)
        {
            var str = iterable.AsString();
            var realm = Environment.Realm.Current;
            int charIndex = 0;
            var iter = realm.CreateObject();
            iter.DefineMethod("next", (_, __) =>
            {
                var result = realm.CreateObject();
                if (charIndex < str.Length)
                {
                    // Handle surrogate pairs for full Unicode code points
                    string ch;
                    if (char.IsHighSurrogate(str[charIndex]) && charIndex + 1 < str.Length && char.IsLowSurrogate(str[charIndex + 1]))
                    {
                        ch = str.Substring(charIndex, 2);
                        charIndex += 2;
                    }
                    else
                    {
                        ch = str[charIndex].ToString();
                        charIndex++;
                    }
                    result.TsClrSet("value", JSValue.FromString(ch));
                    result.TsClrSet("done", JSValue.False);
                }
                else
                {
                    result.TsClrSet("value", JSValue.Undefined);
                    result.TsClrSet("done", JSValue.True);
                }
                return result;
            });
            return iter;
        }

        // Map iteration: returns [key, value] pairs
        if (iterable.Type == JSType.Object && iterable.AsObject() is Builtins.Map map)
        {
            return map.Entries([]); // Entries() returns an iterator
        }

        // Set iteration: returns values
        if (iterable.Type == JSType.Object && iterable.AsObject() is Builtins.Set set)
        {
            return set.Values([]); // Values() returns an iterator
        }

        // Array fallback (for arrays without Symbol.iterator)
        if (iterable.AsArray() is { } arr)
        {
            var realm = Environment.Realm.Current;
            int index = 0;
            var iter = realm.CreateObject();
            iter.DefineMethod("next", (_, __) =>
            {
                var result = realm.CreateObject();
                if (index < arr.ArrayLength)
                {
                    result.TsClrSet("value", arr.GetIndex(index++));
                    result.TsClrSet("done", JSValue.False);
                }
                else
                {
                    result.TsClrSet("value", JSValue.Undefined);
                    result.TsClrSet("done", JSValue.True);
                }
                return result;
            });
            return iter;
        }

        throw new JSTypeError($"{iterable.ToStringJS()} is not iterable");
    }

    // === Object property copying (for class inheritance super() calls) ===
    public static void CopyProperties(JSObject target, JSValue source)
    {
        if (source.Type == JSType.Object && source.AsObject() is JSObject sourceObj)
        {
            foreach (var entry in sourceObj.OwnPropertyEntries())
            {
                target.DefineOwnProperty(entry.Key, new PropertyDescriptor
                {
                    Value = entry.Value.Value,
                    Writable = entry.Value.Writable,
                    Enumerable = entry.Value.Enumerable,
                    Configurable = entry.Value.Configurable,
                    Getter = entry.Value.Getter,
                    Setter = entry.Value.Setter,
                });
            }
        }
    }

    /// <summary>
    /// CopyProperties where both target and source are JSValues.
    /// Used by emitLocalClassDecl's super() call handling.
    /// </summary>
    public static void CopyPropertiesFromJSValue(JSValue target, JSValue source)
    {
        if (target.Type == JSType.Object && target.AsObject() is JSObject targetObj)
            CopyProperties(targetObj, source);
    }

    // === Object.setPrototypeOf (static helper for emitter) ===
    public static void SetPrototypeOf(JSValue target, JSValue proto)
    {
        if (target.IsObject && target.AsObject() is { } obj)
        {
            obj.SetPrototype(proto);
        }
    }

    // === instanceof (ES §7.3.22) ===
    public static bool InstanceOf(JSValue obj, JSValue constructor)
    {
        // If the constructor is undefined/null/not callable, return false rather than throwing.
        // This handles cases where global constructors (Blob, etc.) may not be available.
        if (constructor.IsNullOrUndefined || !constructor.IsCallable)
            return false;

        // Walk prototype chain
        if (!obj.IsObject) return false;

        var proto = constructor.TsClrGet("prototype");
        if (!proto.IsObject)
            return false;

        var current = obj.Type == JSType.Object ? obj.AsObject().Prototype : null;
        var protoObj = proto.Type == JSType.Object ? proto.AsObject() : null;
        while (current != null)
        {
            if (ReferenceEquals(current, protoObj)) return true;
            current = current.Prototype;
        }

        return false;
    }
}
