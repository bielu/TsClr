using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Operations;

/// <summary>
/// ECMAScript helper operations — spread, rest, iterators, destructuring, instanceof, etc.
/// </summary>
public static partial class JSRuntime
{
    /// <summary>What import * gives for a CommonJS module: its module.exports as default, and the members of that by name</summary>
    public static JSValue CommonJsNamespace(JSValue exports)
    {
        var names = new JSObject();
        if (exports.IsObject && exports.AsObject() is { } members)
        {
            foreach (var key in members.OwnPropertyKeys())
                names.TsClrSet(key, exports.TsClrGet(key));
        }
        names.TsClrSet("default", exports);
        return JSValue.FromObject(names);
    }

    // === Spread helpers ===
    public static void SpreadIntoArray(JSArray target, JSValue source)
    {
        // null/undefined are not iterable — throw TypeError (ES §7.4.3)
        if (source.IsNullOrUndefined)
            throw new CilBinding.JSTypeError($"{source.ToStringJS()} is not iterable");

        // Fast path: JSArray
        if (source.AsArray() is { } srcArr && Builtins.ArrayPrototype.IteratesAsUsual(srcArr))
        {
            for (var i = 0; i < srcArr.ArrayLength; i++)
                target.Push(srcArr.GetIndex(i));
            return;
        }

        // String spread: each code point, as its iterator gives them
        if (source.Type == JSType.String)
        {
            foreach (var character in Iterate(source)) target.Push(character);
            return;
        }

        // Iterator protocol — try Symbol.iterator first
        var iterKey = CilBinding.JSSymbol.Iterator.PropertyKey;
        var iteratorFn = source.IsObject ? source.TsClrGet(iterKey) : JSValue.Undefined;
        // If Symbol.iterator is not undefined but not callable, throw TypeError
        if (iteratorFn.Type != JSType.Undefined && !iteratorFn.IsCallable)
            throw new CilBinding.JSTypeError($"{source.ToStringJS()} is not iterable");
        if (iteratorFn.IsCallable)
        {
            // Has Symbol.iterator — call it and iterate (let errors propagate)
            var iter = iteratorFn.Call(source);
            var nextFn = iter.TsClrGet("next");
            if (!nextFn.IsCallable) return;
            while (IteratorStep(iter, nextFn, out var value)) target.Push(value);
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
            // A getter or setter on its own keeps the other half it already has
            var existing = getter.IsUndefined || setter.IsUndefined ? jsObj.GetOwnPropertyDescriptor(name) : null;
            var desc = new PropertyDescriptor
            {
                Getter = existing?.Getter,
                Setter = existing?.Setter,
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
        => DefineAccessor(obj, JSObject.ToPropertyKey(key), getter, setter);

    public static JSValue AssignedToConstant() => throw new JSTypeError("Assignment to constant variable.");

    /// <summary>A property of an object literal with a computed name: it replaces an earlier one, also an accessor</summary>
    public static void CreateDataProperty(JSValue obj, JSValue key, JSValue value) =>
        obj.AsObject().CreateDataProperty(JSObject.ToPropertyKey(key), value);

    /// <summary>Throw TypeError if value is not an object (for 'in' operator RHS)</summary>
    public static void RequireObject(JSValue value)
    {
        if (value.Type != JSType.Object)
            throw new JSTypeError("Right-hand side of 'in' must be an object");
    }

    /// <summary>ES §7.1.14 ToPropertyKey: convert JSValue to a string or symbol key JSValue</summary>
    public static JSValue ToPropertyKey(JSValue key)
    {
        if (key.Type == JSType.Symbol) return key;
        return JSValue.FromString(key.ToStringJS());
    }

    // === Arguments object ===
    public static JSValue CreateArgumentsObject(JSValue[] args)
    {
        var callee = JSFunction.CurrentCallee != null
            ? JSValue.FromObject(JSFunction.CurrentCallee)
            : JSValue.Undefined;
        return CreateArgumentsObjectWithCallee(args, callee);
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
        var iterKey = JSSymbol.Iterator.PropertyKey;
        var arrayIterator = realm.ArrayPrototype.GetOwnPropertyDescriptor(iterKey);
        if (arrayIterator?.Value != null)
            obj.DefineOwnProperty(iterKey, PropertyDescriptor.Data(arrayIterator.Value.Value, writable: true, enumerable: false, configurable: true));
        return JSValue.FromObject(obj);
    }

    /// <summary>
    /// Create a mapped arguments object (ES §10.4.4) with bidirectional parameter aliasing.
    /// The paramStore array is shared between the arguments object and the function's parameter locals.
    /// </summary>
    public static JSValue CreateMappedArgumentsObject(JSValue[] args, JSValue[] paramStore)
    {
        var realm = Environment.Realm.Current;
        var mappedCount = paramStore.Length;
        var obj = new MappedArgumentsObject(paramStore, mappedCount);
        obj.Prototype = realm.ObjectPrototype;

        // Initialize properties from args (which may be longer than paramStore for extra args)
        for (var i = 0; i < args.Length; i++)
        {
            obj.DefineOwnProperty(i.ToString(), PropertyDescriptor.Data(args[i], writable: true, enumerable: true, configurable: true));
        }
        // Also ensure paramStore is initialized from args for mapped indices
        for (var i = 0; i < mappedCount && i < args.Length; i++)
        {
            paramStore[i] = args[i];
        }

        var callee = JSFunction.CurrentCallee != null
            ? JSValue.FromObject(JSFunction.CurrentCallee)
            : JSValue.Undefined;
        obj.DefineOwnProperty("length", PropertyDescriptor.Data(JSNumber.Create(args.Length), writable: true, enumerable: false, configurable: true));
        obj.DefineOwnProperty("callee", PropertyDescriptor.Data(callee, writable: true, enumerable: false, configurable: true));
        // Symbol.iterator
        var iterKey = JSSymbol.Iterator.PropertyKey;
        var arrayIterator = realm.ArrayPrototype.GetOwnPropertyDescriptor(iterKey);
        if (arrayIterator?.Value != null)
            obj.DefineOwnProperty(iterKey, PropertyDescriptor.Data(arrayIterator.Value.Value, writable: true, enumerable: false, configurable: true));
        return JSValue.FromObject(obj);
    }

    /// <summary>Strict mode arguments object — callee/caller throw TypeError on access</summary>
    public static JSValue CreateStrictArgumentsObject(JSValue[] args)
    {
        var realm = Environment.Realm.Current;
        var obj = realm.CreateObject(args.Length + 3);
        for (var i = 0; i < args.Length; i++)
            obj.DefineOwnProperty(i.ToString(), PropertyDescriptor.Data(args[i], writable: true, enumerable: true, configurable: true));
        obj.DefineOwnProperty("length", PropertyDescriptor.Data(JSNumber.Create(args.Length), writable: true, enumerable: false, configurable: true));
        // Strict mode: callee/caller are throwing accessors
        var thrower = realm.ThrowTypeError;
        obj.DefineOwnProperty("callee", new CilBinding.PropertyDescriptor { Getter = thrower, Setter = thrower, Enumerable = false, Configurable = false });
        // Symbol.iterator — use Array.prototype[Symbol.iterator] per spec
        var iterKey = CilBinding.JSSymbol.Iterator.PropertyKey;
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
                // For arrays, include numeric indices first (they're stored in _elements, not Properties)
                if (current is JSArray currentArr)
                {
                    for (var i = 0; i < currentArr.ArrayLength; i++)
                    {
                        var indexKey = i.ToString();
                        if (seen.Add(indexKey))
                            arr.Push(JSValue.FromString(indexKey));
                    }
                }
                foreach (var key in current.OwnPropertyKeys())
                {
                    if (CilBinding.JSSymbol.IsSymbolKey(key)) continue; // Skip symbol keys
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

        var exclude = new HashSet<string>();
        if (excludeKeys.AsArray() is { } exArr)
        {
            for (var i = 0; i < exArr.ArrayLength; i++)
            {
                var key = exArr.GetIndex(i);
                exclude.Add(JSObject.ToPropertyKey(key));
            }
        }

        if (source.Type == JSType.Object && source.AsObject() is JSObject sourceObj)
        {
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
        else if (source.Type == JSType.String)
        {
            // String primitives have indexed character properties (enumerable own)
            var str = source.ToStringJS();
            for (var i = 0; i < str.Length; i++)
            {
                var key = i.ToString();
                if (exclude.Contains(key)) continue;
                result.TsClrSet(key, JSValue.FromString(str[i].ToString()));
            }
        }
        // Number, Boolean, Symbol primitives have no own enumerable properties → result stays empty

        return result;
    }

    /// <summary>The values of an iterable, for runtime code that reads one (new Set(iterable), AbortSignal.any)</summary>
    public static IEnumerable<JSValue> Iterate(JSValue iterable)
    {
        var iterator = GetIterator(iterable);
        var next = iterator.TsClrGet("next");
        while (IteratorStep(iterator, next, out var value)) yield return value;
    }

    /// <summary>Gives a function that was a generator before the async lowering the prototype of its kind</summary>
    /// <param name="function">The function</param>
    /// <param name="isAsync">Whether it was an async generator</param>
    /// <param name="name">The name it has from where it stands, or null when it has a name of its own</param>
    public static JSValue GeneratorFunction(JSValue function, JSValue isAsync, JSValue name)
    {
        if (function.AsFunction() is not { } fn) return function;
        fn.IsGenerator = true;
        if (isAsync.ToBoolean()) fn.MarkAsyncGenerator();
        var ofObjects = isAsync.ToBoolean() ? Async.AsyncGeneratorObject.SharedPrototype : Async.GeneratorObject.SharedPrototype;
        fn.DefineOwnProperty("prototype", PropertyDescriptor.Lazy(fn, _ => JSValue.FromObject(new JSObject { Prototype = ofObjects }),
            writable: true, enumerable: false, configurable: false));
        if (name.Type == JSType.String)
            fn.DefineOwnProperty("name", PropertyDescriptor.Data(name, writable: false, enumerable: false, configurable: true));
        return function;
    }

    // === Iterator protocol for for-of ===

    /// <summary>One step of a loop: false at the end, otherwise the value. <paramref name="next"/> was read once, before the loop</summary>
    public static bool IteratorStep(JSValue iterator, JSValue next, out JSValue value)
    {
        if (Builtins.IteratorHelpers.Direct(iterator, next) is { } native) return native.TryNext(out value);
        var result = JSValue.CallFunc0(next, iterator);
        var done = JSValue.ToBool(JSValue.GetProp(result, "done"));
        value = done ? JSValue.Undefined : JSValue.GetProp(result, "value");
        return !done;
    }

    public static JSValue GetIterator(JSValue iterable)
    {
        if (iterable.IsObject && Builtins.ArrayPrototype.IteratorOfPlain(iterable.AsObject()) is { } elements) return JSValue.FromObject(elements);
        // Check for Symbol.iterator method first
        var symbolIteratorMethod = iterable.TsClrGet(JSValue.FromSymbol(JSSymbol.Iterator));
        if (symbolIteratorMethod.Type != JSType.Undefined && !symbolIteratorMethod.IsCallable)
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

    /// <summary>
    /// IteratorClose that suppresses its own errors. Used in finally blocks where
    /// a body error may already be in flight. Per ES spec, when the body threw,
    /// IteratorClose errors are suppressed and the original body error propagates.
    /// </summary>
    public static JSValue IteratorCloseSafe(JSValue iterator)
    {
        try
        {
            return IteratorClose(iterator);
        }
        catch
        {
            // Suppress — if we're in a finally block with an active exception,
            // the runtime will propagate the original exception, not this one.
            return JSValue.Undefined;
        }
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

    /// <summary>{ __proto__: value } in an object literal: an object or null becomes the prototype, anything else is ignored</summary>
    public static void SetLiteralPrototype(JSObject target, JSValue value)
    {
        if (value.Type == JSType.Null) target.Prototype = null;
        else if (value.Type == JSType.Object) target.Prototype = value.AsObject();
    }

    // === Object property copying (for class inheritance super() calls) ===
    public static void CopyProperties(JSObject target, JSValue source)
    {
        if (source.Type == JSType.Object && source.AsObject() is JSObject sourceObj)
        {
            if (sourceObj.GetType() == typeof(JSObject) && target.GetType() == typeof(JSObject) && CopyPlain(target, sourceObj)) return;
            // Use OwnPropertyKeys() to get ES spec [[OwnPropertyKeys]] order:
            // integer indices (ascending), then string keys (insertion order), then symbols
            foreach (var key in sourceObj.OwnPropertyKeys())
            {
                var desc = sourceObj.GetOwnPropertyDescriptor(key);
                // Object spread only copies enumerable own properties (ES §14.18.1 CopyDataProperties); an error's
                // name, message and stack are not enumerable but a class that extends Error needs them
                if (desc is not { Enumerable: true } && sourceObj is not Builtins.Error) continue;
                if (desc == null) continue;
                // Use TsClrGet to invoke getters
                var value = sourceObj.TsClrGet(key);
                target.DefineOwnProperty(key, PropertyDescriptor.Data(value, writable: true, enumerable: desc.Enumerable, configurable: true));
            }
        }
    }

    /// <summary>Copies from an object with nothing but names and values, where no code can run and no order can differ; false, with nothing done, for another</summary>
    private static bool CopyPlain(JSObject target, JSObject source)
    {
        var from = source.GetProperties();
        var to = target.GetProperties();
        if (!target.Extensible || ReferenceEquals(from, to)) return false;
        var count = from.Count;
        for (var i = 0; i < count; i++)
        {
            var key = from.GetKeyByIndex(i);
            var stored = from.StoredAt(i);
            if ((stored.IsDescriptor && stored.AsDescriptor().IsAccessorDescriptor) || (key.Length > 0 && char.IsAsciiDigit(key[0]))) return false;
        }
        for (var i = 0; i < to.Count; i++)
            if (to.StoredAt(i) is { IsDescriptor: true } stored && stored.AsDescriptor() is { Configurable: false } or { IsAccessorDescriptor: true }) return false;
        var empty = to.Count == 0;
        if (empty) to.EnsureCapacity(count);
        for (var i = 0; i < count; i++)
        {
            if (!from.IsEnumerable(i)) continue;
            var value = from.StoredAt(i);
            if (value.IsDescriptor) value = value.AsDescriptor().ValueOrUndefined;
            if (empty) to.Add(from.GetKeyByIndex(i), value); // nothing there it could replace
            else to.Put(from.GetKeyByIndex(i), value);
        }
        return true;
    }

    /// <summary>Copy ALL own properties (including non-enumerable) for class inheritance</summary>
    /// <summary>Lets super() run this constructor on the subclass instance.</summary>
    public static void MarkCompiledClass(JSValue constructor)
    {
        if (constructor.Type == JSType.Object && constructor.AsObject() is JSFunction function)
            function.IsCompiledClass = true;
    }

    /// <summary>
    /// The object a class constructor initialises: <paramref name="thisArg"/> when it already
    /// inherits from the class prototype (new, or super() from a subclass), otherwise a new one.
    /// </summary>
    public static JSObject InstanceFor(JSValue thisArg, JSValue constructor)
    {
        var prototype = constructor.TsClrGet("prototype");
        var protoObj = prototype.Type == JSType.Object ? prototype.AsObject() as JSObject : null;
        if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject instance && protoObj != null)
        {
            for (var p = instance.Prototype; p != null; p = p.Prototype)
                if (ReferenceEquals(p, protoObj)) return instance;
        }
        var created = Environment.Realm.Current.CreateObject();
        if (protoObj != null) created.Prototype = protoObj;
        return created;
    }

    /// <summary>
    /// super() for a parent that is imported, global or a value. A class or function of the program initialises
    /// the instance itself; a built-in allocates its own object, see <see cref="BindSuper(JSObject, JSValue)"/>.
    /// </summary>
    public static JSValue SuperConstruct(JSValue instance, JSValue parent, JSValue[] args)
    {
        if (parent.Type == JSType.Object && parent.AsObject() is JSFunction { AllocatesItself: false } compiled)
        {
            var result = compiled.InitialiseInstance(instance, args);
            return result.Type == JSType.Object ? result : instance;
        }
        var made = JSValue.ConstructFunc(parent, args, JSValue.Undefined);
        if (IsBuiltInInstance(made)) made.AsObject().Prototype = instance.AsObject().Prototype;
        return made;
    }

    /// <summary>
    /// What <c>this</c> is after super(). The state of a Map, a Promise or an EventTarget is in the object its constructor made,
    /// so that object becomes the instance. The properties of any other one are copied to the instance.
    /// </summary>
    public static JSObject BindSuper(JSObject instance, JSValue result)
    {
        if (IsBuiltInInstance(result)) return result.AsObject();
        CopyAllProperties(instance, result);
        return instance;
    }

    public static JSValue BindSuper(JSValue instance, JSValue result) => JSValue.FromObject(BindSuper(instance.AsObject(), result));

    /// <summary>Whether an object has state besides its properties. What an error has is all in its properties</summary>
    private static bool IsBuiltInInstance(JSValue value) =>
        value.Type == JSType.Object && value.AsObject() is { } obj && obj.GetType() != typeof(JSObject) && obj is not Builtins.Error;

    public static void CopyAllProperties(JSObject target, JSValue source)
    {
        if (source.Type == JSType.Object && source.AsObject() is JSObject sourceObj
            && !ReferenceEquals(sourceObj, target))
        {
            foreach (var entry in sourceObj.OwnPropertyEntries())
                target.DefineOwnProperty(entry.Key, entry.Value.Copy());
        }
    }

    /// <summary>
    /// CopyProperties where both target and source are JSValues.
    /// Used by emitLocalClassDecl's super() call handling.
    /// </summary>
    public static void CopyPropertiesFromJSValue(JSValue target, JSValue source)
    {
        if (target.Type == JSType.Object && target.AsObject() is JSObject targetObj)
            CopyAllProperties(targetObj, source);
    }

    // === Class heritage validation (ES §15.7.11 ClassDefinitionEvaluation step 5) ===
    /// <summary>
    /// Validates a class extends clause value. The superclass must be:
    /// - null (creates a class with no prototype chain), OR
    /// - a constructor (callable function that is not an arrow function).
    /// Throws TypeError if the value is not a valid constructor.
    /// </summary>
    public static void ValidateClassHeritage(JSValue superClass)
    {
        // null is allowed — means no super prototype
        if (superClass.Type == JSType.Null) return;

        // Must be callable (a function)
        if (!superClass.IsCallable)
            throw new CilBinding.JSTypeError(
                $"Class extends value {JSValue.ToStr(superClass)} is not a constructor or null");

        // Arrow functions are not constructors
        if (superClass.Type == JSType.Object && superClass.AsObject() is CilBinding.JSFunction fn && fn.IsArrow)
            throw new CilBinding.JSTypeError(
                $"Class extends value {JSValue.ToStr(superClass)} is not a constructor or null");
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
            var hasInstanceKey = CilBinding.JSSymbol.HasInstance.PropertyKey;
            var hasInstanceFn = constructor.TsClrGet(JSValue.FromSymbol(CilBinding.JSSymbol.HasInstance));
            if (!hasInstanceFn.IsNullOrUndefined && !(hasInstanceFn.IsObject && ReferenceEquals(hasInstanceFn.AsObject(), Environment.Realm.Current.OrdinaryHasInstance)))
            {
                if (!hasInstanceFn.IsCallable)
                    throw new CilBinding.JSTypeError("Right-hand side of 'instanceof' is not callable");
                return JSValue.ToBool(hasInstanceFn.Call(constructor, [obj]));
            }
        }

        // Right-hand side must be callable (ES §12.10.4)
        if (!constructor.IsCallable)
            throw new CilBinding.JSTypeError("Right-hand side of 'instanceof' is not callable");

        return OrdinaryHasInstance(obj, constructor);
    }

    /// <summary>Whether the prototype of a function is in the prototype chain of an object (ES §7.3.23)</summary>
    internal static bool OrdinaryHasInstance(JSValue obj, JSValue constructor)
    {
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
