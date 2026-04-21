using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Operations;

/// <summary>
/// ECMAScript comparison and equality operations.
/// Spec reference: ES §7.2.14 (Abstract Relational Comparison), §7.2.15, §7.2.16
/// </summary>
public static partial class JSRuntime
{
    // === Comparison (ES §7.2.14 — Abstract Relational Comparison) ===
    public static JSValue LessThan(JSValue x, JSValue y)
    {
        if (x.Type == JSType.BigInt && y.Type == JSType.BigInt) return JSValue.FromBool(JSBigInt.LessThan(x.AsBigInt(), y.AsBigInt()));

        var px = x.ToPrimitive("number");
        var py = y.ToPrimitive("number");

        if (px.Type == JSType.String && py.Type == JSType.String)
            return JSValue.FromBool(string.Compare(px.ToStringJS(), py.ToStringJS(), StringComparison.Ordinal) < 0);

        // Mixed BigInt comparison (ES §7.2.14 step 4.a)
        // Handle BigInt vs any non-BigInt by converting the other side to Number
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

    public static JSValue GreaterThan(JSValue x, JSValue y)
        => LessThan(y, x);

    public static JSValue LessThanOrEqual(JSValue x, JSValue y)
    {
        var result = GreaterThan(x, y);
        if (result.Type == JSType.Undefined) return JSValue.False;
        return JSValue.FromBool(!result.ToBoolean());
    }

    public static JSValue GreaterThanOrEqual(JSValue x, JSValue y)
    {
        var result = LessThan(x, y);
        if (result.Type == JSType.Undefined) return JSValue.False;
        return JSValue.FromBool(!result.ToBoolean());
    }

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

        if (x.Type is JSType.String or JSType.Number && y.Type == JSType.Object)
            return AbstractEquals(x, y.ToPrimitive());
        if (x.Type == JSType.Object && y.Type is JSType.String or JSType.Number)
            return AbstractEquals(x.ToPrimitive(), y);

        // BigInt == Number (and vice versa) — compare numerically
        if (x.Type == JSType.BigInt && y.Type == JSType.Number)
            return x.AsBigInt().ToNumber() == y.AsNumber();
        if (x.Type == JSType.Number && y.Type == JSType.BigInt)
            return x.AsNumber() == y.AsBigInt().ToNumber();
        // BigInt == String — convert string to BigInt and compare
        if (x.Type == JSType.BigInt && y.Type == JSType.String)
        {
            try { return x.AsBigInt().ToNumber() == double.Parse(y.AsString()); }
            catch { return false; }
        }
        if (x.Type == JSType.String && y.Type == JSType.BigInt)
        {
            try { return double.Parse(x.AsString()) == y.AsBigInt().ToNumber(); }
            catch { return false; }
        }
        // BigInt == Object — coerce object to primitive
        if (x.Type == JSType.BigInt && y.Type == JSType.Object)
            return AbstractEquals(x, y.ToPrimitive());
        if (x.Type == JSType.Object && y.Type == JSType.BigInt)
            return AbstractEquals(x.ToPrimitive(), y);

        return false;
    }

    // === Strict Equality (ES §7.2.16) ===
    public static bool StrictEquals(JSValue x, JSValue y)
    {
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
