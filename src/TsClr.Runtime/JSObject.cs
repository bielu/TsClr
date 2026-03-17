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
    protected readonly OrderedDictionary<string, PropertyDescriptor> Properties = new();

    /// <summary>
    /// [[Extensible]] internal slot.
    /// </summary>
    public bool Extensible { get; set; } = true;

    public override JSType Type => JSType.Object;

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
        // ES §7.1.1 OrdinaryToPrimitive
        var methodNames = hint == "number"
            ? new[] { "valueOf", "toString" }
            : new[] { "toString", "valueOf" };

        foreach (var name in methodNames)
        {
            var method = Get(new JSString(name));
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

    // === Property access with prototype chain ===
    public override JSValue Get(JSValue propertyKey)
    {
        var key = ToPropertyKey(propertyKey);
        var desc = GetOwnPropertyDescriptor(key);
        if (desc != null)
        {
            if (desc.IsAccessorDescriptor && desc.Getter != null)
                return desc.Getter.Call(this, []);
            return desc.Value ?? Undefined;
        }

        // Walk prototype chain
        if (Prototype != null && !Prototype.IsNullOrUndefined)
            return Prototype.Get(propertyKey);

        return Undefined;
    }

    public override bool Set(JSValue propertyKey, JSValue value)
    {
        var key = ToPropertyKey(propertyKey);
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
        if (Properties.ContainsKey(key)) return true;
        if (Prototype != null && !Prototype.IsNullOrUndefined)
            return Prototype.Has(propertyKey);
        return false;
    }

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
}

/// <summary>
/// Simple ordered dictionary preserving insertion order (for ES property enumeration).
/// </summary>
public class OrderedDictionary<TKey, TValue> where TKey : notnull
{
    private readonly List<KeyValuePair<TKey, TValue>> _list = new();
    private readonly Dictionary<TKey, int> _index = new();

    public int Count => _list.Count;

    public TValue this[TKey key]
    {
        get => _list[_index[key]].Value;
        set
        {
            if (_index.TryGetValue(key, out var idx))
            {
                _list[idx] = new(key, value);
            }
            else
            {
                _index[key] = _list.Count;
                _list.Add(new(key, value));
            }
        }
    }

    public bool ContainsKey(TKey key) => _index.ContainsKey(key);

    public bool TryGetValue(TKey key, out TValue value)
    {
        if (_index.TryGetValue(key, out var idx))
        {
            value = _list[idx].Value;
            return true;
        }
        value = default!;
        return false;
    }

    public bool Remove(TKey key)
    {
        if (!_index.TryGetValue(key, out var idx)) return false;
        _list.RemoveAt(idx);
        _index.Remove(key);
        // Reindex
        for (int i = idx; i < _list.Count; i++)
            _index[_list[i].Key] = i;
        return true;
    }

    public IEnumerable<TKey> Keys => _list.Select(kv => kv.Key);
    public IEnumerable<TValue> Values => _list.Select(kv => kv.Value);
    public IEnumerable<KeyValuePair<TKey, TValue>> Entries => _list;
}
