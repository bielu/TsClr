using System.Runtime.CompilerServices;

namespace TsClr.Runtime;

/// <summary>
/// JavaScript Number value (IEEE 754 double).
/// Spec reference: 02-type-system.md §3.1
///
/// Uses a small-integer cache (-128..255) to avoid heap allocation for common values.
/// Loop counters, array indices, and comparison results all benefit from this.
/// </summary>
public sealed class JSNumber : JSValue
{
    public static readonly JSNumber Zero = new(0);
    public static readonly JSNumber One = new(1);
    public static readonly JSNumber MinusOne = new(-1);
    public static readonly JSNumber NaN = new(double.NaN);
    public static readonly JSNumber PositiveInfinity = new(double.PositiveInfinity);
    public static readonly JSNumber NegativeInfinity = new(double.NegativeInfinity);

    // Small integer cache: -128 to 255 (covers loop counters, array indices, common constants)
    private const int CacheMin = -128;
    private const int CacheMax = 255;
    private static readonly JSNumber[] _cache;

    static JSNumber()
    {
        _cache = new JSNumber[CacheMax - CacheMin + 1];
        for (int i = CacheMin; i <= CacheMax; i++)
            _cache[i - CacheMin] = new JSNumber(i);
    }

    public double Value { get; }

    public JSNumber(double value) => Value = value;

    public override JSType Type => JSType.Number;

    public override bool ToBoolean()
        => Value != 0 && !double.IsNaN(Value);

    public override double ToNumber() => Value;

    public override string ToStringJS()
    {
        if (double.IsNaN(Value)) return "NaN";
        if (double.IsPositiveInfinity(Value)) return "Infinity";
        if (double.IsNegativeInfinity(Value)) return "-Infinity";
        if (Value == 0) return "0";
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

    /// <summary>
    /// Create a JSNumber, using the cache for small integers.
    /// This is the preferred factory for all number creation in the runtime.
    /// </summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static JSNumber Create(double value)
    {
        // Check if it's a small integer that fits in the cache
        if (value >= CacheMin && value <= CacheMax)
        {
            int intVal = (int)value;
            if (intVal == value) // exact integer (no fractional part)
                return _cache[intVal - CacheMin];
        }
        return new JSNumber(value);
    }
}
