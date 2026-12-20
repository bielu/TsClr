using TsClr.Runtime.Operations;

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

    private PropertyMap? _properties;

    /// <summary>Made when first asked for: many arrays, functions and other built-in objects never have a property of their own</summary>
    protected PropertyMap Properties => _properties ??= CreateProperties();

    protected virtual PropertyMap CreateProperties() => new();

    /// <summary>The own properties, or null when nothing has asked for them yet (<see cref="CreateProperties"/> may still add some)</summary>
    internal PropertyMap? PropertiesOrNull => _properties;

    public JSObject() { }
    public JSObject(int propertyCapacity) { _properties = new(propertyCapacity); }

    public bool Extensible { get; set; } = true;

    /// <summary>One internal slot; an object rarely has more than one, so they form a list</summary>
    private sealed class InternalSlot(string name, object value, InternalSlot? next)
    {
        public readonly string Name = name;
        public object Value = value;
        public readonly InternalSlot? Next = next;
    }

    private InternalSlot? _internalSlots;

    private InternalSlot? FindInternalSlot(string name)
    {
        var slot = _internalSlots;
        while (slot != null && slot.Name != name) slot = slot.Next;
        return slot;
    }

    // === Internal slots ===

    public void SetInternalSlot(string name, object value)
    {
        if (FindInternalSlot(name) is { } slot) slot.Value = value;
        else _internalSlots = new InternalSlot(name, value, _internalSlots);
    }

    public T? GetInternalSlot<T>(string name) where T : class
        => FindInternalSlot(name)?.Value as T;

    public bool HasInternalSlot(string name)
        => FindInternalSlot(name) != null;

    public virtual string ToStringJS()
    {
        var prim = ToPrimitive("string");
        if (prim.Type != JSType.Object) return prim.ToStringJS();
        return "[object Object]";
    }

    public virtual JSValue ToPrimitive(string hint = "default")
    {
        // 0. Check for [[PrimitiveValue]] internal slot (wrapper objects: new Boolean/Number/String)
        if (FindInternalSlot("[[PrimitiveValue]]") is { } primitive)
            return (JSValue)primitive.Value;

        // 1. Check @@toPrimitive first (ES §7.1.1)
        // Use TsClrGet (which invokes accessor getters) rather than
        // GetOwnPropertyDescriptor?.Value (which skips them).
        var toPrimKey = JSSymbol.ToPrimitive.PropertyKey;
        var exoticToPrim = TsClrGet(toPrimKey);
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
    public static string ToPropertyKey(JSValue propertyKey)
    {
        if (propertyKey.Type == JSType.Symbol)
            return propertyKey.AsSymbol().PropertyKey;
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
        for (var holder = this; holder != null; holder = holder.Prototype)
        {
            if (holder.GetType() == typeof(JSObject))
            {
                if (holder._properties is not { } properties || properties.IndexOf(key) is var at && at < 0) continue;
                var stored = properties.StoredAt(at);
                return stored.IsDescriptor ? stored.AsDescriptor().Read(JSValue.FromObject(receiver)) : stored;
            }
            if (holder.GetOwnPropertyDescriptor(key) is { } desc) return desc.Read(JSValue.FromObject(receiver));
        }
        return JSValue.Undefined;
    }

    /// <summary>Reads the key from this object up its prototype chain, running a getter with the receiver as this (Reflect.get, super.x)</summary>
    public JSValue GetWithReceiver(string key, JSValue receiver)
    {
        for (JSObject? o = this; o != null; o = o.Prototype)
        {
            var desc = o.GetOwnPropertyDescriptor(key);
            if (desc == null) continue;
            if (desc.IsAccessorDescriptor)
                return desc.Getter != null ? desc.Getter.Call(receiver, Array.Empty<JSValue>()) : JSValue.Undefined;
            return desc.ValueOrUndefined;
        }
        return JSValue.Undefined;
    }

    /// <summary>
    /// Writes the key as OrdinarySet does with a receiver: a setter found on this object or up its chain runs with the
    /// receiver as this; otherwise the value becomes a data property of the receiver itself, without calling a setter
    /// the receiver has of its own.
    /// </summary>
    public bool SetWithReceiver(string key, JSValue value, JSValue receiver)
    {
        for (JSObject? o = this; o != null; o = o.Prototype)
        {
            var desc = o.GetOwnPropertyDescriptor(key);
            if (desc == null) continue;
            if (desc.IsAccessorDescriptor)
            {
                if (desc.Setter == null) return false;
                desc.Setter.Call(receiver, [value]);
                return true;
            }
            if (!desc.Writable) return false;
            break;
        }
        if (!receiver.IsObject) return false;
        var target = receiver.AsObject();
        if (target is TypedArrayObject) return target.TsClrSet(key, value);
        var own = target.GetOwnPropertyDescriptor(key);
        if (own != null)
        {
            if (own.IsAccessorDescriptor || !own.Writable) return false;
            own.Value = value;
            return true;
        }
        if (!target.Extensible) return false;
        target.Properties[key] = PropertyDescriptor.Data(value);
        return true;
    }

    private bool SetByStringKey(string key, JSValue value)
    {
        // An ordinary object, and prototypes that are: where nearly every write ends, without a descriptor
        if (GetType() == typeof(JSObject))
        {
            if (_properties is { } properties && properties.IndexOf(key) is >= 0 and var at)
            {
                ref var stored = ref properties.StoredAt(at);
                if (!stored.IsDescriptor)
                {
                    stored = value;
                    return true;
                }
            }
            else
            {
                var holder = Prototype;
                while (holder != null && holder.GetType() == typeof(JSObject) && !(holder._properties?.IndexOf(key) >= 0)) holder = holder.Prototype;
                if (holder == null)
                {
                    if (!Extensible) return false;
                    Properties.Add(key, value);
                    return true;
                }
            }
        }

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
        Properties.Add(key, value);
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
    internal PropertyMap GetProperties() => Properties;

    public virtual PropertyDescriptor? GetOwnPropertyDescriptor(string key) => _properties?.Get(key);

    public virtual bool DefineOwnProperty(string key, PropertyDescriptor desc)
    {
        if (Properties.TryGetValue(key, out var existing))
        {
            // ES §9.1.6.3 ValidateAndApplyPropertyDescriptor
            if (!existing.Configurable)
            {
                // Cannot make non-configurable → configurable
                if (desc.HasConfigurable && desc.Configurable) return false;
                // Cannot change enumerable of non-configurable
                if (desc.HasEnumerable && desc.Enumerable != existing.Enumerable) return false;

                if (desc.IsAccessorDescriptor)
                {
                    // Cannot convert data → accessor for non-configurable
                    if (!existing.IsAccessorDescriptor) return false;
                    // Cannot change getter/setter of non-configurable accessor
                    if (desc.Getter != null && desc.Getter != existing.Getter) return false;
                    if (desc.Setter != null && desc.Setter != existing.Setter) return false;
                }
                else if (existing.IsAccessorDescriptor)
                {
                    // Cannot convert accessor → data for non-configurable
                    if (desc.Value != null || desc.HasWritable) return false;
                }
                else
                {
                    // Both are data descriptors
                    if (!existing.Writable)
                    {
                        // Cannot make non-writable → writable on non-configurable
                        if (desc.HasWritable && desc.Writable) return false;
                        // Cannot change value of non-configurable non-writable
                        if (desc.Value != null)
                        {
                            // Check SameValue
                            var oldVal = existing.Value ?? JSValue.Undefined;
                            var newVal = desc.Value.Value;
                            if (!JSRuntime.SameValue(oldVal, newVal)) return false;
                        }
                    }
                }
            }

            // Apply changes — always merge into existing descriptor
            if (desc.IsAccessorDescriptor && !existing.IsAccessorDescriptor)
            {
                // Converting data to accessor — clear data fields
                existing.Value = null;
                existing.Writable = false;
                existing.HasWritable = false;
                if (desc.Getter != null) existing.Getter = desc.Getter;
                if (desc.Setter != null) existing.Setter = desc.Setter;
                if (desc.HasEnumerable) existing.Enumerable = desc.Enumerable;
                if (desc.HasConfigurable) existing.Configurable = desc.Configurable;
            }
            else if (!desc.IsAccessorDescriptor && existing.IsAccessorDescriptor && (desc.Value != null || desc.HasWritable))
            {
                // Converting accessor to data (§9.1.6.3 step 5.b): the getter and setter go; configurable and enumerable stay
                // unless given; writable is false unless given. (zod's lazy properties replace a getter by its value this way.)
                existing.Getter = null;
                existing.Setter = null;
                existing.Value = desc.Value ?? JSValue.Undefined;
                existing.Writable = desc.HasWritable && desc.Writable;
                existing.HasWritable = true;
                if (desc.HasEnumerable) existing.Enumerable = desc.Enumerable;
                if (desc.HasConfigurable) existing.Configurable = desc.Configurable;
            }
            else
            {
                if (desc.Value != null) existing.Value = desc.Value;
                if (desc.HasWritable) existing.Writable = desc.Writable;
                if (desc.HasEnumerable) existing.Enumerable = desc.Enumerable;
                if (desc.HasConfigurable) existing.Configurable = desc.Configurable;
                if (desc.Getter != null) existing.Getter = desc.Getter;
                if (desc.Setter != null) existing.Setter = desc.Setter;
            }
        }
        else
        {
            if (!Extensible) return false;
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

    public virtual string[] OwnPropertyKeys()
    {
        // ES spec §9.1.11.1: integer indices first (ascending), then strings (insertion order), then symbols
        var keys = new string[Properties.Count];
        var mayHaveIndices = false;
        for (var i = 0; i < keys.Length; i++)
        {
            keys[i] = Properties.GetKeyByIndex(i);
            mayHaveIndices |= keys[i].Length > 0 && char.IsAsciiDigit(keys[i][0]);
        }
        if (!mayHaveIndices) return keys;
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

    /// <summary>
    /// The own properties, when they are all there is and stand in the order the language asks for: an ordinary object without a
    /// property that is named like an index. What goes through them may change the object, so ask the count again each time.
    /// </summary>
    internal PropertyMap? InOrderOrNull
    {
        get
        {
            if (GetType() != typeof(JSObject)) return null;
            var properties = Properties;
            for (var i = 0; i < properties.Count; i++)
                if (properties.GetKeyByIndex(i) is { Length: > 0 } key && char.IsAsciiDigit(key[0])) return null;
            return properties;
        }
    }

    public virtual IEnumerable<KeyValuePair<string, PropertyDescriptor>> OwnPropertyEntries()
    {
        for (var i = 0; i < Properties.Count; i++)
            if (Properties.GetKeyByIndex(i) is { Length: > 0 } key && char.IsAsciiDigit(key[0])) return EntriesInOrder();
        return Properties.Entries;
    }

    private IEnumerable<KeyValuePair<string, PropertyDescriptor>> EntriesInOrder()
    {
        foreach (var key in OwnPropertyKeys())
            if (Properties.Get(key) is { } property) yield return new(key, property);
    }

    /// <summary>
    /// A property of an object literal or a class field (CreateDataProperty): it does not look at the prototype, so a setter
    /// there is not called, and it replaces an earlier property of the same name.
    /// </summary>
    public void CreateDataProperty(string key, JSValue value)
    {
        if (Extensible) Properties.Put(key, value);
    }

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
