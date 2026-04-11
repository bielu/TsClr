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
            for (var i = 0; i < srcArr.ArrayLength; i++)
                target.Push(srcArr.GetIndex(i));
            return;
        }

        // String spread: each character
        if (source.Type == JSType.String)
        {
            var str = source.AsString();
            for (var i = 0; i < str.Length; i++)
                target.Push(JSValue.FromString(str[i].ToString()));
            return;
        }

        // Iterator protocol — try Symbol.iterator first
        var iterKey = "@@sym:" + CilBinding.JSSymbol.Iterator.SymbolId;
        var iteratorFn = source.IsObject ? source.TsClrGet(iterKey) : JSValue.Undefined;
        if (!iteratorFn.IsNullOrUndefined && !iteratorFn.IsCallable)
            throw new CilBinding.JSTypeError("object is not iterable (Symbol.iterator is not callable)");
        if (iteratorFn.IsCallable)
        {
            // Has Symbol.iterator — call it and iterate (let errors propagate)
            var iter = iteratorFn.Call(source);
            var nextFn = iter.TsClrGet("next");
            if (!nextFn.IsCallable) return;
            while (true)
            {
                var result = nextFn.Call(iter, []);
                if (JSValue.ToBool(result.TsClrGet("done"))) break;
                target.Push(result.TsClrGet("value"));
            }
            return;
        }

        // No Symbol.iterator — try .next() directly (already an iterator)
        var directNext = source.TsClrGet("next");
        if (directNext.IsCallable)
        {
            while (true)
            {
                var result = directNext.Call(source, []);
                if (JSValue.ToBool(result.TsClrGet("done"))) break;
                target.Push(result.TsClrGet("value"));
            }
            return;
        }

        // Fallback: array-like with length
        if (source.IsObject)
        {
            var lenVal = source.TsClrGet("length");
            if (!lenVal.IsNullOrUndefined)
            {
                var len = (int)lenVal.ToNumber();
                for (var i = 0; i < len; i++)
                    target.Push(source.TsClrGet(i.ToString()));
            }
        }
    }

    public static JSValue[] ArrayToArgs(JSArray arr)
    {
        var result = new JSValue[arr.ArrayLength];
        for (var i = 0; i < arr.ArrayLength; i++)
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
        => CreateArgumentsObjectWithCallee(args, JSValue.Undefined);

    /// <summary>Create a mapped arguments object with shared parameter backing store.</summary>
    public static JSValue CreateMappedArgumentsObject(JSValue[] paramStore, int mappedCount, JSValue callee)
    {
        var realm = Environment.Realm.Current;
        var obj = new CilBinding.MappedArgumentsObject(paramStore, mappedCount);
        obj.Prototype = realm.ObjectPrototype;
        for (var i = 0; i < paramStore.Length; i++)
            obj.DefineOwnProperty(i.ToString(), CilBinding.PropertyDescriptor.Data(paramStore[i], writable: true, enumerable: true, configurable: true));
        obj.DefineOwnProperty("length", CilBinding.PropertyDescriptor.Data(JSNumber.Create(paramStore.Length), writable: true, enumerable: false, configurable: true));
        obj.DefineOwnProperty("callee", CilBinding.PropertyDescriptor.Data(callee, writable: true, enumerable: false, configurable: true));
        var iterKey = "@@sym:" + CilBinding.JSSymbol.Iterator.SymbolId;
        var arrayIterator = realm.ArrayPrototype.GetOwnPropertyDescriptor(iterKey);
        if (arrayIterator?.Value != null)
            obj.DefineOwnProperty(iterKey, CilBinding.PropertyDescriptor.Data(arrayIterator.Value.Value, writable: true, enumerable: false, configurable: true));
        return JSValue.FromObject(obj);
    }

    public static JSValue CreateArgumentsObjectWithCallee(JSValue[] args, JSValue callee)
    {
        var realm = Environment.Realm.Current;
        var obj = realm.CreateObject();
        for (var i = 0; i < args.Length; i++)
        {
            obj.DefineOwnProperty(i.ToString(), PropertyDescriptor.Data(args[i], writable: true, enumerable: true, configurable: true));
        }
        obj.DefineOwnProperty("length", PropertyDescriptor.Data(JSNumber.Create(args.Length), writable: true, enumerable: false, configurable: true));
        obj.DefineOwnProperty("callee", PropertyDescriptor.Data(callee, writable: true, enumerable: false, configurable: true));
        // Symbol.iterator — use Array.prototype[Symbol.iterator] per spec
        var iterKey = "@@sym:" + JSSymbol.Iterator.SymbolId;
        var arrayIterator = realm.ArrayPrototype.GetOwnPropertyDescriptor(iterKey);
        if (arrayIterator?.Value != null)
            obj.DefineOwnProperty(iterKey, PropertyDescriptor.Data(arrayIterator.Value.Value, writable: true, enumerable: false, configurable: true));
        return JSValue.FromObject(obj);
    }

    /// <summary>Strict mode arguments object — callee/caller throw TypeError on access</summary>
    public static JSValue CreateStrictArgumentsObject(JSValue[] args)
    {
        var realm = Environment.Realm.Current;
        var obj = realm.CreateObject();
        for (var i = 0; i < args.Length; i++)
            obj.DefineOwnProperty(i.ToString(), PropertyDescriptor.Data(args[i], writable: true, enumerable: true, configurable: true));
        obj.DefineOwnProperty("length", PropertyDescriptor.Data(JSNumber.Create(args.Length), writable: true, enumerable: false, configurable: true));
        // Strict mode: callee/caller are throwing accessors
        var thrower = new CilBinding.JSNativeFunction((_, __) => throw new CilBinding.JSTypeError("'caller', 'callee', and 'arguments' properties may not be accessed on strict mode functions or the arguments objects for calls to them"), "%ThrowTypeError%");
        var throwerVal = JSValue.FromObject(thrower);
        obj.DefineOwnProperty("callee", new CilBinding.PropertyDescriptor { Getter = thrower, Setter = thrower, Enumerable = false, Configurable = false });
        // Symbol.iterator — use Array.prototype[Symbol.iterator] per spec
        var iterKey = "@@sym:" + CilBinding.JSSymbol.Iterator.SymbolId;
        var arrayIterator = realm.ArrayPrototype.GetOwnPropertyDescriptor(iterKey);
        if (arrayIterator?.Value != null)
            obj.DefineOwnProperty(iterKey, PropertyDescriptor.Data(arrayIterator.Value.Value, writable: true, enumerable: false, configurable: true));
        return JSValue.FromObject(obj);
    }

    // === Rest parameters ===
    public static JSValue CreateRestArray(JSValue[] args, int startIndex)
    {
        var realm = Environment.Realm.Current;
        var arr = realm.CreateArray();
        for (var i = startIndex; i < args.Length; i++)
            arr.Push(args[i]);
        return arr;
    }

    // === For-in: get all enumerable keys (own + prototype chain) ===
    public static JSValue GetOwnKeys(JSValue obj)
    {
        var realm = Environment.Realm.Current;
        var arr = realm.CreateArray();
        if (obj.Type == JSType.Object && obj.AsObject() is JSObject jsObj)
        {
            var seen = new HashSet<string>();
            var current = jsObj;
            while (current != null)
            {
                foreach (var key in current.OwnPropertyKeys())
                {
                    if (key.StartsWith("@@sym:")) continue; // Skip symbol keys
                    if (!seen.Add(key)) continue; // Skip already-seen keys (shadowed)
                    var desc = current.GetOwnPropertyDescriptor(key);
                    if (desc is { Enumerable: true })
                        arr.Push(JSValue.FromString(key));
                }
                current = current.Prototype;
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
            var exclude = new HashSet<string>();
            if (excludeKeys.AsArray() is { } exArr)
            {
                for (var i = 0; i < exArr.ArrayLength; i++)
                {
                    var key = exArr.GetIndex(i);
                    exclude.Add(key.ToStringJS());
                }
            }

            foreach (var key in sourceObj.OwnPropertyKeys())
            {
                if (exclude.Contains(key)) continue;
                var desc = sourceObj.GetOwnPropertyDescriptor(key);
                if (desc is { Enumerable: true })
                {
                    // Use TsClrGet to invoke getters (not desc.Value which skips accessors)
                    result.TsClrSet(key, sourceObj.TsClrGet(key));
                }
            }
        }
        return result;
    }

    // === Iterator protocol for for-of ===
    public static JSValue GetIterator(JSValue iterable)
    {
        // Check for Symbol.iterator method first
        var symbolIteratorMethod = iterable.TsClrGet(JSValue.FromSymbol(JSSymbol.Iterator));
        if (!symbolIteratorMethod.IsNullOrUndefined && !symbolIteratorMethod.IsCallable)
            throw new CilBinding.JSTypeError($"{iterable.ToStringJS()} is not iterable");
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
            var charIndex = 0;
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

        throw new JSTypeError($"{iterable.ToStringJS()} is not iterable");
    }

    /// <summary>RequireObjectCoercible: throw TypeError for null/undefined (ES §7.2.1)</summary>
    public static JSValue RequireObjectCoercible(JSValue value)
    {
        if (value.IsNullOrUndefined)
            throw new CilBinding.JSTypeError(
                value.Type == CilBinding.JSType.Null
                    ? "Cannot destructure 'null' as it is null."
                    : "Cannot destructure 'undefined' as it is undefined.");
        return value;
    }

    /// <summary>Close an iterator by calling its return() method if present (ES §7.4.6).</summary>
    public static JSValue IteratorClose(JSValue iterator)
    {
        var returnFn = iterator.TsClrGet("return");
        if (returnFn.IsCallable)
        {
            var innerResult = returnFn.Call(iterator, []);
            // Step 9: If Type(innerResult.[[value]]) is not Object, throw TypeError
            if (!innerResult.IsObject)
                throw new CilBinding.JSTypeError("Iterator result is not an object");
        }
        return JSValue.Undefined;
    }

    /// <summary>Collect remaining iterator values into an array (for rest destructuring).</summary>
    public static JSValue IteratorRest(JSValue iterator)
    {
        var realm = Environment.Realm.Current;
        var arr = realm.CreateArray();
        var nextFn = iterator.TsClrGet("next");
        if (!nextFn.IsCallable) return arr;
        while (true)
        {
            var result = nextFn.Call(iterator, []);
            if (JSValue.ToBool(result.TsClrGet("done"))) break;
            arr.Push(result.TsClrGet("value"));
        }
        return arr;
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
        // Check @@hasInstance first (ES §7.3.22 step 2-4)
        if (constructor.IsObject)
        {
            var hasInstanceKey = "@@sym:" + CilBinding.JSSymbol.HasInstance.SymbolId;
            var hasInstanceFn = constructor.TsClrGet(JSValue.FromSymbol(CilBinding.JSSymbol.HasInstance));
            if (!hasInstanceFn.IsNullOrUndefined)
            {
                if (!hasInstanceFn.IsCallable)
                    throw new CilBinding.JSTypeError("Right-hand side of 'instanceof' is not callable");
                return JSValue.ToBool(hasInstanceFn.Call(constructor, [obj]));
            }
        }

        // Right-hand side must be callable (ES §12.10.4)
        if (!constructor.IsCallable)
            throw new CilBinding.JSTypeError("Right-hand side of 'instanceof' is not callable");

        // OrdinaryHasInstance: Walk prototype chain
        if (!obj.IsObject) return false;

        var proto = constructor.TsClrGet("prototype");
        if (!proto.IsObject)
            throw new CilBinding.JSTypeError("Right-hand side of 'instanceof' is not an object");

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
