namespace TsClr.Runtime;

/// <summary>
/// JavaScript Number value (IEEE 754 double).
/// Spec reference: 02-type-system.md §3.1
/// </summary>
public sealed class JSNumber(double value) : JSValue
{
    public static readonly JSNumber Zero = new(0);
    public static readonly JSNumber One = new(1);
    public static readonly JSNumber NaN = new(double.NaN);
    public static readonly JSNumber PositiveInfinity = new(double.PositiveInfinity);
    public static readonly JSNumber NegativeInfinity = new(double.NegativeInfinity);

    public double Value { get; } = value;

    public override JSType Type => JSType.Number;

    public override bool ToBoolean()
        => Value != 0 && !double.IsNaN(Value);

    public override double ToNumber() => Value;

    public override string ToStringJS()
    {
        if (double.IsNaN(Value)) return "NaN";
        if (double.IsPositiveInfinity(Value)) return "Infinity";
        if (double.IsNegativeInfinity(Value)) return "-Infinity";
        if (Value == 0) return "0"; // handles -0 → "0" per spec
        // Use G format to match JS number formatting for most cases
        return Value.ToString("G");
    }

    public override JSValue Get(JSValue propertyKey)
        => GetByKey(propertyKey.ToStringJS());

    public override JSValue Get(string key)
        => GetByKey(key);

    private JSValue GetByKey(string key)
    {
        var realm = Environment.Realm.Current;
        var protoMethod = realm.NumberPrototype.Get(key);
        if (protoMethod != Undefined && protoMethod.IsCallable)
        {
            var thisNum = this;
            return new JSFunction((_, args) => protoMethod.Call(thisNum, args),
                key, protoMethod is JSFunction fn ? fn.Length : 0);
        }
        return Undefined;
    }

    public static JSNumber From(double value) => new(value);
    public static JSNumber From(int value) => new(value);
}
