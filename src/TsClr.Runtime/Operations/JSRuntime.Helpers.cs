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
        if (source.Type == JSType.Object && source.AsObject() is JSArray srcArr)
        {
            for (int i = 0; i < srcArr.ArrayLength; i++)
                target.Push(srcArr.GetIndex(i));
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
            if (getter.Type == JSType.Object && getter.AsObject() is JSFunction getterFn) desc.Getter = getterFn;
            if (setter.Type == JSType.Object && setter.AsObject() is JSFunction setterFn) desc.Setter = setterFn;
            jsObj.DefineOwnProperty(name, desc);
        }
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
            if (excludeKeys.Type == JSType.Object && excludeKeys.AsObject() is JSArray exArr)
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
                    result.Set(key, desc.Value ?? JSValue.Undefined);
            }
        }
        return result;
    }

    // === Iterator protocol for for-of ===
    public static JSValue GetIterator(JSValue iterable)
    {
        // Check for Symbol.iterator method first
        var symbolIteratorMethod = iterable.Get(JSValue.FromSymbol(JSSymbol.Iterator));
        if (symbolIteratorMethod.IsCallable)
        {
            return symbolIteratorMethod.Call(iterable, []);
        }

        var nextMethod = iterable.Get("next");
        if (nextMethod.IsCallable) return iterable;

        if (iterable.Type == JSType.Object && iterable.AsObject() is JSArray arr)
        {
            var realm = Environment.Realm.Current;
            int index = 0;
            var iter = realm.CreateObject();
            iter.DefineMethod("next", (_, __) =>
            {
                var result = realm.CreateObject();
                if (index < arr.ArrayLength)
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

    // === instanceof (ES §7.3.22) ===
    public static bool InstanceOf(JSValue obj, JSValue constructor)
    {
        if (!constructor.IsCallable)
            throw new JSTypeError("Right-hand side of instanceof is not callable");

        // Walk prototype chain
        if (obj.Type != JSType.Object) return false;

        var proto = constructor.Get("prototype");
        if (proto.Type != JSType.Object)
            throw new JSTypeError("Function has non-object prototype in instanceof check");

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
