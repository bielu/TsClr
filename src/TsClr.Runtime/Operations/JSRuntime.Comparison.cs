using System.Runtime.CompilerServices;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Operations;

/// <summary>
/// ECMAScript comparison and equality operations.
/// Spec reference: ES §7.2.14 (Abstract Relational Comparison), §7.2.15, §7.2.16
/// </summary>
public static partial class JSRuntime
{
    // === Comparison (ES §7.2.14 — Abstract Relational Comparison) ===
    /// <summary>AbstractRelationalComparison: returns true/false/undefined (for NaN)</summary>
    /// <param name="leftFirst">If false, evaluate y's ToPrimitive before x's (for > and >=)</param>
    private static JSValue AbstractRelational(JSValue x, JSValue y, bool leftFirst = true)
    {
        if (x.Type == JSType.BigInt && y.Type == JSType.BigInt) return JSValue.FromBool(JSBigInt.LessThan(x.AsBigInt(), y.AsBigInt()));

        JSValue px, py;
        if (leftFirst)
        {
            px = x.ToPrimitive("number");
            py = y.ToPrimitive("number");
        }
        else
        {
            py = y.ToPrimitive("number");
            px = x.ToPrimitive("number");
        }

        if (px.Type == JSType.String && py.Type == JSType.String)
            return JSValue.FromBool(string.Compare(px.ToStringJS(), py.ToStringJS(), StringComparison.Ordinal) < 0);

        // Mixed BigInt comparison (ES §7.2.14 step 4)
        // BigInt vs String: convert string to BigInt
        if (px.Type == JSType.BigInt && py.Type == JSType.String)
        {
            var n = StringToBigInt(py.AsString());
            return n == null ? JSValue.Undefined : JSValue.FromBool(JSBigInt.LessThan(px.AsBigInt(), n));
        }
        if (px.Type == JSType.String && py.Type == JSType.BigInt)
        {
            var n = StringToBigInt(px.AsString());
            return n == null ? JSValue.Undefined : JSValue.FromBool(JSBigInt.LessThan(n, py.AsBigInt()));
        }
        // BigInt vs Number
        if (px.Type == JSType.BigInt && py.Type != JSType.BigInt)
        {
            var ny = py.ToNumber();
            if (double.IsNaN(ny)) return JSValue.Undefined;
            return JSValue.FromBool(px.AsBigInt().ToNumber() < ny);
        }
        if (px.Type != JSType.BigInt && py.Type == JSType.BigInt)
        {
            var nx = px.ToNumber();
            if (double.IsNaN(nx)) return JSValue.Undefined;
            return JSValue.FromBool(nx < py.AsBigInt().ToNumber());
        }

        var nx2 = px.ToNumber();
        var ny2 = py.ToNumber();
        if (double.IsNaN(nx2) || double.IsNaN(ny2)) return JSValue.Undefined;
        return JSValue.FromBool(nx2 < ny2);
    }

    // Undefined, for NaN, is false in all four. The right side goes first in AbstractRelational for > and <= (ES §13.10.1).

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static bool LessThan(JSValue x, JSValue y)
        => x.IsNumber && y.IsNumber ? x.AsNumber() < y.AsNumber() : OtherLessThan(x, y);

    private static bool OtherLessThan(JSValue x, JSValue y) => AbstractRelational(x, y).ToBoolean();

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static bool GreaterThan(JSValue x, JSValue y)
        => x.IsNumber && y.IsNumber ? x.AsNumber() > y.AsNumber() : OtherGreaterThan(x, y);

    private static bool OtherGreaterThan(JSValue x, JSValue y) => AbstractRelational(y, x, leftFirst: false).ToBoolean();

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static bool LessThanOrEqual(JSValue x, JSValue y)
        => x.IsNumber && y.IsNumber ? x.AsNumber() <= y.AsNumber() : OtherLessThanOrEqual(x, y);

    private static bool OtherLessThanOrEqual(JSValue x, JSValue y) => AbstractRelational(y, x, leftFirst: false) is { IsUndefined: false } less && !less.ToBoolean();

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static bool GreaterThanOrEqual(JSValue x, JSValue y)
        => x.IsNumber && y.IsNumber ? x.AsNumber() >= y.AsNumber() : OtherGreaterThanOrEqual(x, y);

    private static bool OtherGreaterThanOrEqual(JSValue x, JSValue y) => AbstractRelational(x, y) is { IsUndefined: false } less && !less.ToBoolean();

    // === Equality (ES §7.2.15 — Abstract Equality) ===
    public static bool AbstractEquals(JSValue x, JSValue y)
    {
        if (x.Type == y.Type) return StrictEquals(x, y);

        // null == undefined (and vice versa)
        if (x.IsNullOrUndefined && y.IsNullOrUndefined) return true;

        // Number comparisons with type coercion
        if (x.Type == JSType.Number && y.Type == JSType.String)
            return StrictEquals(x, JSNumber.Create(y.ToNumber()));
        if (x.Type == JSType.String && y.Type == JSType.Number)
            return StrictEquals(JSNumber.Create(x.ToNumber()), y);

        if (x.Type == JSType.Boolean)
            return AbstractEquals(JSNumber.Create(x.ToNumber()), y);
        if (y.Type == JSType.Boolean)
            return AbstractEquals(x, JSNumber.Create(y.ToNumber()));

        if (x.Type is JSType.String or JSType.Number or JSType.BigInt or JSType.Symbol && y.Type == JSType.Object)
            return AbstractEquals(x, y.ToPrimitive());
        if (x.Type == JSType.Object && y.Type is JSType.String or JSType.Number or JSType.BigInt or JSType.Symbol)
            return AbstractEquals(x.ToPrimitive(), y);

        // BigInt == Number (and vice versa) — compare numerically
        if (x.Type == JSType.BigInt && y.Type == JSType.Number)
            return x.AsBigInt().ToNumber() == y.AsNumber();
        if (x.Type == JSType.Number && y.Type == JSType.BigInt)
            return x.AsNumber() == y.AsBigInt().ToNumber();
        // BigInt == String — convert string to BigInt and compare (ES §7.2.15 step 12/13)
        if (x.Type == JSType.BigInt && y.Type == JSType.String)
        {
            var n = StringToBigInt(y.AsString());
            return n != null && JSBigInt.Equal(x.AsBigInt(), n);
        }
        if (x.Type == JSType.String && y.Type == JSType.BigInt)
        {
            var n = StringToBigInt(x.AsString());
            return n != null && JSBigInt.Equal(n, y.AsBigInt());
        }
        // BigInt == Object — coerce object to primitive
        if (x.Type == JSType.BigInt && y.Type == JSType.Object)
            return AbstractEquals(x, y.ToPrimitive());
        if (x.Type == JSType.Object && y.Type == JSType.BigInt)
            return AbstractEquals(x.ToPrimitive(), y);

        return false;
    }

    /// <summary>ES StringToBigInt: convert string to BigInt, or null if invalid</summary>
    private static JSBigInt? StringToBigInt(string s)
    {
        s = s.Trim();
        if (s.Length == 0) return new JSBigInt(System.Numerics.BigInteger.Zero);
        // Handle hex
        if (s.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
        {
            if (System.Numerics.BigInteger.TryParse(s.AsSpan(2), System.Globalization.NumberStyles.HexNumber, null, out var hex))
                return new JSBigInt(hex);
            return null;
        }
        // Handle binary
        if (s.StartsWith("0b", StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                System.Numerics.BigInteger val = 0;
                for (int i = 2; i < s.Length; i++)
                {
                    if (s[i] != '0' && s[i] != '1') return null;
                    val = val * 2 + (s[i] - '0');
                }
                return new JSBigInt(val);
            }
            catch { return null; }
        }
        // Handle octal
        if (s.StartsWith("0o", StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                System.Numerics.BigInteger val = 0;
                for (int i = 2; i < s.Length; i++)
                {
                    if (s[i] < '0' || s[i] > '7') return null;
                    val = val * 8 + (s[i] - '0');
                }
                return new JSBigInt(val);
            }
            catch { return null; }
        }
        // Decimal (may include sign)
        if (System.Numerics.BigInteger.TryParse(s, out var dec))
            return new JSBigInt(dec);
        return null;
    }

    // === Strict Equality (ES §7.2.16) ===
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static bool StrictEquals(JSValue x, JSValue y)
        => x.IsNumber && y.IsNumber ? x.AsNumber() == y.AsNumber() : !x.IsNumber && x.IsSame(y) || OtherStrictEquals(x, y);

    private static bool OtherStrictEquals(JSValue x, JSValue y)
    {
        // Two strings, the commonest case here: key === "name"
        if (x.IsString && y.IsString) return string.Equals(x.AsString(), y.AsString());
        if (x.Type != y.Type) return false;

        return x.Type switch
        {
            JSType.Undefined => true,
            JSType.Null => true,
            JSType.Boolean => x.ToBoolean() == y.ToBoolean(),
            JSType.Number => StrictNumberEquals(x.AsNumber(), y.AsNumber()),
            JSType.String => x.AsString() == y.AsString(),
            JSType.BigInt => JSBigInt.Equal(x.AsBigInt(), y.AsBigInt()),
            JSType.Object => ReferenceEquals(x.AsObject(), y.AsObject()),
            _ => x.Equals(y)
        };
    }

    private static bool StrictNumberEquals(double x, double y)
    {
        if (double.IsNaN(x) || double.IsNaN(y)) return false;
        return x == y; // handles +0 == -0
    }

    /// <summary>ES §7.2.10 SameValue — used by Object.defineProperty validation</summary>
    public static bool SameValue(JSValue x, JSValue y)
    {
        if (x.Type != y.Type) return false;
        if (x.Type == JSType.Number)
        {
            var nx = x.AsNumber();
            var ny = y.AsNumber();
            if (double.IsNaN(nx) && double.IsNaN(ny)) return true;
            if (nx == 0 && ny == 0) return double.IsNegative(nx) == double.IsNegative(ny);
            return nx == ny;
        }
        if (x.Type == JSType.String) return x.AsString() == y.AsString();
        if (x.Type == JSType.Boolean) return x.ToBoolean() == y.ToBoolean();
        if (x.Type == JSType.Undefined || x.Type == JSType.Null) return true;
        // Object/Symbol: reference equality
        return ReferenceEquals(x.AsObject(), y.AsObject());
    }
}
