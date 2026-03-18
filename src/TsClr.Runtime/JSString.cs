namespace TsClr.Runtime;

/// <summary>
/// JavaScript String value.
/// Both JS and .NET use UTF-16, so the mapping is direct.
/// </summary>
public sealed class JSString(string value) : JSValue
{
    public static readonly JSString Empty = new("");

    public string Value { get; } = value;

    public override JSType Type => JSType.String;

    public override bool ToBoolean() => Value.Length > 0;

    public override double ToNumber()
    {
        var trimmed = Value.Trim();
        if (trimmed.Length == 0) return 0;
        if (double.TryParse(trimmed, System.Globalization.NumberStyles.Float,
            System.Globalization.CultureInfo.InvariantCulture, out var result))
            return result;
        return double.NaN;
    }

    public override string ToStringJS() => Value;

    // Property access for string methods (length, charAt, etc.)
    public override JSValue Get(JSValue propertyKey)
        => GetByKey(propertyKey.ToStringJS(), propertyKey);

    public override JSValue Get(string key)
        => GetByKey(key, null);

    private JSValue GetByKey(string key, JSValue? originalKey)
    {
        if (key == "length") return JSNumber.Create(Value.Length);

        // Numeric index access
        if (int.TryParse(key, out var index) && index >= 0 && index < Value.Length)
            return new JSString(Value[index].ToString());

        // Delegate to String.prototype from the current Realm
        var realm = Environment.Realm.Current;
        var protoMethod = realm.StringPrototype.Get(key);
        if (protoMethod != Undefined && protoMethod.IsCallable)
        {
            var thisStr = this;
            return new JSFunction((_, args) => protoMethod.Call(thisStr, args),
                key, protoMethod is JSFunction fn ? fn.Length : 0);
        }

        return Undefined;
    }

    public override bool Has(JSValue propertyKey)
        => HasByKey(propertyKey.ToStringJS());

    public override bool Has(string key)
        => HasByKey(key);

    private bool HasByKey(string key)
    {
        if (key == "length") return true;
        if (int.TryParse(key, out var index) && index >= 0 && index < Value.Length)
            return true;
        return false;
    }
}
