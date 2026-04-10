namespace TsClr.Runtime.CilBinding;

/// <summary>
/// JavaScript Object with prototype chain and property map.
/// No longer extends JSValue (JSValue is now a struct).
/// Wrapped in JSValue via JSValue.FromObject(obj) or implicit conversion.
/// Spec reference: 03-runtime-library.md §2
/// </summary>
public class JSObject
{
    public JSObject? Prototype { get; set; }

    protected readonly OrderedDictionary<string, PropertyDescriptor> Properties;

    public JSObject() { Properties = new(); }
    public JSObject(int propertyCapacity) { Properties = new(propertyCapacity); }

    public bool Extensible { get; set; } = true;

    private Dictionary<string, object>? _internalSlots;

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

    public virtual string ToStringJS()
    {
        var prim = ToPrimitive("string");
        if (prim.Type != JSType.Object) return prim.ToStringJS();
        return "[object Object]";
    }

    public virtual JSValue ToPrimitive(string hint = "default")
    {
        // 0. Check for [[PrimitiveValue]] internal slot (wrapper objects: new Boolean/Number/String)
        if (_internalSlots != null && _internalSlots.TryGetValue("[[PrimitiveValue]]", out var pv))
            return (JSValue)pv;

        // 1. Check @@toPrimitive first (ES §7.1.1)
        var toPrimKey = "@@sym:" + JSSymbol.ToPrimitive.SymbolId;
        var exoticToPrim = GetOwnPropertyDescriptor(toPrimKey)?.Value ?? JSValue.Undefined;
        if (exoticToPrim.IsNullOrUndefined && Prototype != null)
            exoticToPrim = Prototype.TsClrGet(toPrimKey);
        if (!exoticToPrim.IsNullOrUndefined)
        {
            if (!exoticToPrim.IsCallable)
                throw new JSTypeError("@@toPrimitive must be callable");
            var result = exoticToPrim.Call(JSValue.FromObject(this), [JSValue.FromString(hint)]);
            if (result.Type != JSType.Object) return result;
            throw new JSTypeError("Cannot convert object to primitive value");
        }

        // 2. OrdinaryToPrimitive: try valueOf/toString based on hint
        // Per ES spec §7.1.1: "default" and "number" → valueOf first; "string" → toString first
        var methodNames = hint == "string"
            ? new[] { "toString", "valueOf" }
            : new[] { "valueOf", "toString" };

        foreach (var name in methodNames)
        {
            var method = TsClrGet(name);
            if (method.IsCallable)
            {
                var result = method.Call(JSValue.FromObject(this), Array.Empty<JSValue>());
                if (result.Type != JSType.Object) return result;
            }
        }

        throw new JSTypeError("Cannot convert object to primitive value");
    }

    // === Property key conversion ===
    internal static string ToPropertyKey(JSValue propertyKey)
    {
        if (propertyKey.Type == JSType.Symbol)
            return "@@sym:" + propertyKey.AsSymbol().SymbolId;
        return propertyKey.ToStringJS();
    }

    // === Property access ===

    public virtual JSValue TsClrGet(JSValue propertyKey)
    {
        var key = ToPropertyKey(propertyKey);
        return GetByStringKey(key);
    }

    public virtual JSValue TsClrGet(string key)
        => GetByStringKey(key);

    public virtual bool TsClrSet(JSValue propertyKey, JSValue value)
    {
        var key = ToPropertyKey(propertyKey);
        return SetByStringKey(key, value);
    }

    public virtual bool TsClrSet(string key, JSValue value)
        => SetByStringKey(key, value);

    public virtual bool TsClrDelete(JSValue propertyKey)
    {
        var key = ToPropertyKey(propertyKey);
        if (!Properties.TryGetValue(key, out var desc)) return true;
        if (!desc.Configurable) return false;
        Properties.Remove(key);
        return true;
    }

    public virtual bool TsClrHas(JSValue propertyKey)
    {
        var key = ToPropertyKey(propertyKey);
        return HasByStringKey(key);
    }

    public virtual bool TsClrHas(string key)
        => HasByStringKey(key);

    // === Core implementation ===

    private JSValue GetByStringKey(string key)
        => GetByStringKey(key, this);

    /// <summary>
    /// Get property by string key, walking prototype chain.
    /// `receiver` is the original object for getter `this` binding (ES spec §9.1.8).
    /// </summary>
    private JSValue GetByStringKey(string key, JSObject receiver)
    {
        var desc = GetOwnPropertyDescriptor(key);
        if (desc != null)
        {
            if (desc is { IsAccessorDescriptor: true, Getter: not null })
                return desc.Getter.Call(JSValue.FromObject(receiver), Array.Empty<JSValue>());
            return desc.Value ?? JSValue.Undefined;
        }

        if (Prototype != null)
            return Prototype.GetByStringKey(key, receiver);

        return JSValue.Undefined;
    }

    private bool SetByStringKey(string key, JSValue value)
    {
        var ownDesc = GetOwnPropertyDescriptor(key);

        if (ownDesc != null)
        {
            if (ownDesc.IsAccessorDescriptor)
            {
                if (ownDesc.Setter != null)
                {
                    ownDesc.Setter.Call(JSValue.FromObject(this), [value]);
                    return true;
                }
                return false; // Accessor without setter — fails silently (or throws in strict)
            }
            if (!ownDesc.Writable) return false;
            ownDesc.Value = value;
            return true;
        }

        // Check prototype chain for setters (ES §9.1.9)
        var proto = Prototype;
        while (proto != null)
        {
            var protoDesc = proto.GetOwnPropertyDescriptor(key);
            if (protoDesc != null)
            {
                if (protoDesc.IsAccessorDescriptor)
                {
                    if (protoDesc.Setter != null)
                    {
                        protoDesc.Setter.Call(JSValue.FromObject(this), [value]);
                        return true;
                    }
                    return false; // Accessor without setter on prototype
                }
                // If prototype has a non-writable data property, fail silently in non-strict
                if (!protoDesc.Writable) return false;
                break;
            }
            proto = proto.Prototype;
        }

        if (!Extensible) return false;
        Properties[key] = PropertyDescriptor.Data(value);
        return true;
    }

    private bool HasByStringKey(string key)
    {
        if (Properties.ContainsKey(key)) return true;
        if (Prototype != null)
            return JSValue.FromObject(Prototype).TsClrHas(key);
        return false;
    }

    /// <summary>
    /// Set prototype from a JSValue (for CIL emitter compatibility).
    /// Extracts the JSObject if the value is an object, otherwise sets null.
    /// </summary>
    public void SetPrototype(JSValue proto)
    {
        Prototype = proto.Type == JSType.Object ? proto.AsObject() : null;
    }

    // === Own property operations ===
    internal OrderedDictionary<string, PropertyDescriptor> GetProperties() => Properties;

    public PropertyDescriptor? GetOwnPropertyDescriptor(string key)
    {
        Properties.TryGetValue(key, out var desc);
        return desc;
    }

    public bool DefineOwnProperty(string key, PropertyDescriptor desc)
    {
        // If property already exists, merge: only overwrite fields explicitly set in desc
        if (Properties.TryGetValue(key, out var existing) && desc.IsPartial)
        {
            if (desc.Value != null) existing.Value = desc.Value;
            if (desc.HasWritable) existing.Writable = desc.Writable;
            if (desc.HasEnumerable) existing.Enumerable = desc.Enumerable;
            if (desc.HasConfigurable) existing.Configurable = desc.Configurable;
            if (desc.Getter != null) existing.Getter = desc.Getter;
            if (desc.Setter != null) existing.Setter = desc.Setter;
        }
        else
        {
            // For new properties via Object.defineProperty, unspecified attributes
            // default to false per ES spec §6.2.6
            if (desc.IsPartial)
            {
                if (!desc.HasWritable) desc.Writable = false;
                if (!desc.HasEnumerable) desc.Enumerable = false;
                if (!desc.HasConfigurable) desc.Configurable = false;
            }
            Properties[key] = desc;
        }
        return true;
    }

    public string[] OwnPropertyKeys()
    {
        // ES spec §9.1.11.1: integer indices first (ascending), then strings (insertion order), then symbols
        var keys = Properties.Keys.ToArray();
        var intKeys = new List<string>();
        var strKeys = new List<string>();
        foreach (var key in keys)
        {
            if (key.Length > 0 && key[0] != '@' && uint.TryParse(key, out _))
                intKeys.Add(key);
            else
                strKeys.Add(key);
        }
        intKeys.Sort((a, b) => uint.Parse(a).CompareTo(uint.Parse(b)));
        var result = new string[intKeys.Count + strKeys.Count];
        intKeys.CopyTo(result, 0);
        strKeys.CopyTo(result, intKeys.Count);
        return result;
    }

    public IEnumerable<KeyValuePair<string, PropertyDescriptor>> OwnPropertyEntries()
        => Properties.Entries;

    // === Helper for defining native methods ===
    public void DefineMethod(string name, Func<JSValue, JSValue[], JSValue> implementation, int length = 0)
    {
        var fn = new JSFunction(implementation, name, length);
        Properties[name] = PropertyDescriptor.Data(JSValue.FromObject(fn), writable: true, enumerable: false, configurable: true);
    }

    // === String-key convenience overloads ===
    public bool TsClrSet(string key, string value) => SetByStringKey(key, JSValue.FromString(value));
    public bool TsClrSet(string key, double value) => SetByStringKey(key, JSValue.FromDouble(value));
    public bool TsClrSet(string key, bool value) => SetByStringKey(key, JSValue.FromBool(value));

    public bool TsClrDelete(string key)
    {
        if (!Properties.TryGetValue(key, out var desc)) return true;
        if (!desc.Configurable) return false;
        Properties.Remove(key);
        return true;
    }

}
