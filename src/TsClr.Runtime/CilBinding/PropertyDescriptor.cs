namespace TsClr.Runtime.CilBinding;

/// <summary>
/// ES property descriptor (ES §6.2.6).
/// </summary>
public class PropertyDescriptor
{
    public JSValue? Value { get; set; }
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
