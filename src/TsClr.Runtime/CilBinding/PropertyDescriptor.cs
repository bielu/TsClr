using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// ES property descriptor (ES §6.2.6).
/// There is one for every property of every object, so it is kept small: the attributes share one field, and the getter
/// and setter share theirs with what a lazy value is made from.
/// </summary>
public sealed class PropertyDescriptor
{
    [Flags]
    private enum Bits : byte
    {
        Writable = 1, Enumerable = 2, Configurable = 4,
        // Which fields were explicitly set (for merge behavior in DefineOwnProperty)
        HasWritable = 8, HasEnumerable = 16, HasConfigurable = 32,
        HasValue = 64,
        /// <summary>The value is not made yet: _first is the function that makes it, _second its argument</summary>
        Lazy = 128,
        Default = Writable | Enumerable | Configurable | HasWritable | HasEnumerable | HasConfigurable,
    }

    private JSValue _value;
    private object? _first;
    private object? _second;
    private Bits _bits = Bits.Default;

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private bool Has(Bits bit) => (_bits & bit) != 0;

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private void Set(Bits bit, bool on) => _bits = on ? _bits | bit : _bits & ~bit;

    /// <summary>Makes the value of a lazy property</summary>
    [MethodImpl(MethodImplOptions.NoInlining)]
    private JSValue Make()
    {
        var create = (Func<object, JSValue>)_first!;
        var state = _second!;
        _first = _second = null;
        _bits = (_bits & ~Bits.Lazy) | Bits.HasValue;
        return _value = create(state);
    }

    private void Settle()
    {
        if (Has(Bits.Lazy)) Make();
    }

    public JSValue? Value
    {
        get
        {
            Settle();
            return Has(Bits.HasValue) ? _value : default(JSValue?);
        }
        set
        {
            if (Has(Bits.Lazy))
            {
                _first = _second = null;
                Set(Bits.Lazy, false);
            }
            _value = value ?? JSValue.Undefined;
            Set(Bits.HasValue, value.HasValue);
        }
    }

    /// <summary>The value as a read gives it</summary>
    public JSValue ValueOrUndefined
    {
        [MethodImpl(MethodImplOptions.AggressiveInlining)]
        get => Has(Bits.Lazy) ? Make() : _value;
    }

    /// <summary>What reading the property of this object gives; a getter is called</summary>
    internal JSValue Read(JSValue receiver) => Getter is { } getter ? getter.Call(receiver, []) : ValueOrUndefined;

    /// <summary>A data property whose value is made when it is first read; most functions are never asked for their prototype</summary>
    public static PropertyDescriptor Lazy(object state, Func<object, JSValue> create, bool writable, bool enumerable, bool configurable)
    {
        var desc = new PropertyDescriptor { _first = create, _second = state, Writable = writable, Enumerable = enumerable, Configurable = configurable };
        desc.Set(Bits.Lazy, true);
        return desc;
    }

    public bool Writable { get => Has(Bits.Writable); set => Set(Bits.Writable, value); }
    public bool Enumerable { get => Has(Bits.Enumerable); set => Set(Bits.Enumerable, value); }
    public bool Configurable { get => Has(Bits.Configurable); set => Set(Bits.Configurable, value); }

    // Accessor descriptor
    public JSFunction? Getter
    {
        get => _first as JSFunction;
        set { Settle(); _first = value; }
    }

    public JSFunction? Setter
    {
        get => Has(Bits.Lazy) ? null : _second as JSFunction;
        set { Settle(); _second = value; }
    }

    public bool HasWritable { get => Has(Bits.HasWritable); set => Set(Bits.HasWritable, value); }
    public bool HasEnumerable { get => Has(Bits.HasEnumerable); set => Set(Bits.HasEnumerable, value); }
    public bool HasConfigurable { get => Has(Bits.HasConfigurable); set => Set(Bits.HasConfigurable, value); }
    public bool IsPartial => (_bits & (Bits.HasWritable | Bits.HasEnumerable | Bits.HasConfigurable)) != (Bits.HasWritable | Bits.HasEnumerable | Bits.HasConfigurable);

    /// <summary>Whether it says no more than its value does: writable, enumerable and configurable, with a value that is there</summary>
    internal bool IsPlain => _bits == (Bits.Default | Bits.HasValue) && _first is null && _second is null;

    public bool IsDataDescriptor => (_bits & (Bits.HasValue | Bits.Lazy)) != 0 || !IsAccessorDescriptor;
    public bool IsAccessorDescriptor => (_first ?? _second) != null && !Has(Bits.Lazy);

    public static PropertyDescriptor Data(JSValue value) => new() { _value = value, _bits = Bits.Default | Bits.HasValue };

    public static PropertyDescriptor Data(JSValue value, bool writable = true,
        bool enumerable = true, bool configurable = true)
        => new() { Value = value, Writable = writable, Enumerable = enumerable, Configurable = configurable };

    /// <summary>The same property for another object; a value that is not made yet is still not made</summary>
    public PropertyDescriptor Copy()
    {
        var lazy = Has(Bits.Lazy);
        return new()
        {
            _value = _value,
            _first = lazy ? (Func<object, JSValue>)(static source => ((PropertyDescriptor)source).ValueOrUndefined) : _first,
            _second = lazy ? this : _second,
            _bits = _bits | Bits.HasWritable | Bits.HasEnumerable | Bits.HasConfigurable
        };
    }

    public static PropertyDescriptor ReadOnly(JSValue value, bool enumerable = true)
        => new() { Value = value, Writable = false, Enumerable = enumerable, Configurable = false };
}
