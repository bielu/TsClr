namespace TsClr.Runtime;

/// <summary>
/// JavaScript Object with prototype chain and property map.
/// Spec reference: 03-runtime-library.md §2
/// </summary>
public class JSObject : JSValue
{
    /// <summary>
    /// [[Prototype]] internal slot.
    /// </summary>
    public JSValue? Prototype { get; set; }

    /// <summary>
    /// Own properties. Uses ordered dictionary to maintain insertion order (ES2015+).
    /// </summary>
    protected readonly Collections.OrderedDictionary<string, PropertyDescriptor> Properties = new();

    /// <summary>
    /// [[Extensible]] internal slot.
    /// </summary>
    public bool Extensible { get; set; } = true;

    /// <summary>
    /// Internal slots for storing arbitrary .NET objects (e.g., Map storage, TypedArray backing data).
    /// </summary>
    private Dictionary<string, object>? _internalSlots;

    public override JSType Type => JSType.Object;

    // === Internal slots ===

    public void SetInternalSlot(string name, object value)
    {
        _internalSlots ??= new();
        _internalSlots[name] = value;
    }

    public T? GetInternalSlot<T>(string name) where T : class
    {
        if (_internalSlots != null && _internalSlots.TryGetValue(name, out var val))
            return val as T;
        return null;
    }

    public bool HasInternalSlot(string name)
        => _internalSlots != null && _internalSlots.ContainsKey(name);

    // === Type conversions ===
    public override bool ToBoolean() => true; // all objects are truthy

    public override double ToNumber()
    {
        var prim = ToPrimitive("number");
        return prim.ToNumber();
    }

    public override string ToStringJS()
    {
        var prim = ToPrimitive("string");
        if (prim != this) return prim.ToStringJS();
        return "[object Object]";
    }

    public override JSValue ToPrimitive(string hint = "default")
    {
        var methodNames = hint == "number"
            ? new[] { "valueOf", "toString" }
            : new[] { "toString", "valueOf" };

        foreach (var name in methodNames)
        {
            var method = Get(name); // uses optimized string-keyed Get
            if (method.IsCallable)
            {
                var result = method.Call(this, []);
                if (result.Type != JSType.Object) return result;
            }
        }

        throw new JSTypeError("Cannot convert object to primitive value");
    }

    /// <summary>
    /// Convert a property key to a string, using a unique internal key for symbols.
    /// </summary>
    internal static string ToPropertyKey(JSValue propertyKey)
    {
        if (propertyKey is JSSymbol sym)
            return "@@sym:" + sym.SymbolId;
        return propertyKey.ToStringJS();
    }

    // === JSValue-keyed property access (prototype chain) ===

    public override JSValue Get(JSValue propertyKey)
    {
        var key = ToPropertyKey(propertyKey);
        return GetByStringKey(key);
    }

    public override bool Set(JSValue propertyKey, JSValue value)
    {
        var key = ToPropertyKey(propertyKey);
        return SetByStringKey(key, value);
    }

    public override bool Delete(JSValue propertyKey)
    {
        var key = ToPropertyKey(propertyKey);
        if (!Properties.TryGetValue(key, out var desc)) return true;
        if (!desc.Configurable) return false;
        Properties.Remove(key);
        return true;
    }

    public override bool Has(JSValue propertyKey)
    {
        var key = ToPropertyKey(propertyKey);
        return HasByStringKey(key);
    }

    // === String-keyed property access (zero allocation hot path) ===

    public override JSValue Get(string key)
        => GetByStringKey(key);

    public override bool Set(string propertyKey, JSValue value)
        => SetByStringKey(propertyKey, value);

    public override bool Has(string key)
        => HasByStringKey(key);

    // === Core property access implementation (shared by both JSValue and string overloads) ===

    private JSValue GetByStringKey(string key)
    {
        var desc = GetOwnPropertyDescriptor(key);
        if (desc != null)
        {
            if (desc.IsAccessorDescriptor && desc.Getter != null)
                return desc.Getter.Call(this, []);
            return desc.Value ?? Undefined;
        }

        // Walk prototype chain using string-keyed Get to avoid JSString allocation
        if (Prototype != null && !Prototype.IsNullOrUndefined)
            return Prototype.Get(key);

        return Undefined;
    }

    private bool SetByStringKey(string key, JSValue value)
    {
        var ownDesc = GetOwnPropertyDescriptor(key);

        if (ownDesc != null)
        {
            if (ownDesc.IsAccessorDescriptor && ownDesc.Setter != null)
            {
                ownDesc.Setter.Call(this, [value]);
                return true;
            }
            if (!ownDesc.Writable) return false;
            ownDesc.Value = value;
            return true;
        }

        if (!Extensible) return false;
        Properties[key] = PropertyDescriptor.Data(value);
        return true;
    }

    private bool HasByStringKey(string key)
    {
        if (Properties.ContainsKey(key)) return true;
        if (Prototype != null && !Prototype.IsNullOrUndefined)
            return Prototype.Has(key);
        return false;
    }

    // === Internal access for inline caching ===
    internal Collections.OrderedDictionary<string, PropertyDescriptor> GetProperties() => Properties;

    // === Own property operations ===
    public PropertyDescriptor? GetOwnPropertyDescriptor(string key)
    {
        Properties.TryGetValue(key, out var desc);
        return desc;
    }

    public bool DefineOwnProperty(string key, PropertyDescriptor desc)
    {
        Properties[key] = desc;
        return true;
    }

    public string[] OwnPropertyKeys()
    {
        return Properties.Keys.ToArray();
    }

    public IEnumerable<KeyValuePair<string, PropertyDescriptor>> OwnPropertyEntries()
    {
        return Properties.Entries;
    }

    // === Helper for defining native methods ===
    public void DefineMethod(string name, Func<JSValue, JSValue[], JSValue> implementation, int length = 0)
    {
        var fn = new JSFunction(implementation, name, length);
        Properties[name] = PropertyDescriptor.Data(fn, writable: true, enumerable: false, configurable: true);
    }

    // === Additional string-key convenience overloads ===

    public bool Set(string propertyKey, string value)
        => SetByStringKey(propertyKey, new JSString(value));

    public bool Set(string propertyKey, double value)
        => SetByStringKey(propertyKey, JSNumber.Create(value));

    public bool Set(string propertyKey, bool value)
        => SetByStringKey(propertyKey, FromBool(value));

    public bool Delete(string propertyKey)
    {
        if (!Properties.TryGetValue(propertyKey, out var desc)) return true;
        if (!desc.Configurable) return false;
        Properties.Remove(propertyKey);
        return true;
    }
}
