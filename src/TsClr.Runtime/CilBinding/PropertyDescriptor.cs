namespace TsClr.Runtime.CilBinding;

/// <summary>
/// ES property descriptor (ES §6.2.6).
/// </summary>
public class PropertyDescriptor
{
    private JSValue? _value;
    private Func<object, JSValue>? _create;
    private object? _createFor;

    public JSValue? Value
    {
        get
        {
            if (_create is not { } create) return _value;
            _create = null;
            return _value = create(_createFor!);
        }
        set
        {
            _create = null;
            _value = value;
        }
    }

    /// <summary>A data property whose value is made when it is first read; most functions are never asked for their prototype</summary>
    public static PropertyDescriptor Lazy(object state, Func<object, JSValue> create, bool writable, bool enumerable, bool configurable)
        => new() { _createFor = state, _create = create, Writable = writable, Enumerable = enumerable, Configurable = configurable };

    public bool Writable { get; set; } = true;
    public bool Enumerable { get; set; } = true;
    public bool Configurable { get; set; } = true;

    // Accessor descriptor
    public JSFunction? Getter { get; set; }
    public JSFunction? Setter { get; set; }

    // Track which fields were explicitly set (for merge behavior in DefineOwnProperty)
    public bool HasWritable { get; set; } = true;
    public bool HasEnumerable { get; set; } = true;
    public bool HasConfigurable { get; set; } = true;
    public bool IsPartial => !HasWritable || !HasEnumerable || !HasConfigurable;

    public bool IsDataDescriptor => Value != null || Getter == null && Setter == null;
    public bool IsAccessorDescriptor => Getter != null || Setter != null;

    public static PropertyDescriptor Data(JSValue value, bool writable = true,
        bool enumerable = true, bool configurable = true)
        => new() { Value = value, Writable = writable, Enumerable = enumerable, Configurable = configurable };

    public static PropertyDescriptor ReadOnly(JSValue value, bool enumerable = true)
        => new() { Value = value, Writable = false, Enumerable = enumerable, Configurable = false };
}
