namespace TsClr.Runtime.CilBinding;

/// <summary>
/// What next() of a built-in iterator returns: { value, done }. Every step of every loop makes one, and nearly always the loop
/// reads the two and drops it, so they are fields, and become properties only when something treats it as another object.
/// </summary>
public sealed class IteratorResult : JSObject
{
    private readonly JSValue _value;
    private readonly bool _done;

    public IteratorResult(JSValue value, bool done)
    {
        _value = value;
        _done = done;
        Prototype = Environment.Realm.Current.ObjectPrototype;
    }

    protected override PropertyMap CreateProperties() => new(2)
    {
        ["value"] = PropertyDescriptor.Data(_value),
        ["done"] = PropertyDescriptor.Data(JSValue.FromBool(_done))
    };

    public override JSValue TsClrGet(string key)
    {
        if (PropertiesOrNull is null)
        {
            if (key == "done") return JSValue.FromBool(_done);
            if (key == "value") return _value;
        }
        return base.TsClrGet(key);
    }

    /// <summary>A read of another name (a promise looks for then) is no reason to make the properties</summary>
    public override PropertyDescriptor? GetOwnPropertyDescriptor(string key)
        => (PropertiesOrNull ?? (key is "value" or "done" ? Properties : null))?.Get(key);
}
