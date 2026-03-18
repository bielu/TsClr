namespace TsClr.Runtime.CilBinding;

/// <summary>
/// JSString is no longer a JSValue subclass — strings are stored directly
/// as raw .NET strings in the JSValue struct's _ref field.
/// This class provides backward compatibility for code that creates JSString instances.
/// </summary>
public sealed class JSString
{
    public static readonly JSValue Empty = JSValue.FromString("");

    public static implicit operator JSValue(JSString s) => JSValue.FromString(s.Value);

    public string Value { get; }

    public JSString(string value) => Value = value;

    public JSValue ToJSValue() => JSValue.FromString(Value);
}
