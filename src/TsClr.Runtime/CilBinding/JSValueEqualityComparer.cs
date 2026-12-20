using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// SameValueZero equality for Map/Set key comparison.
/// Like strict equality (===) but NaN === NaN is true.
/// </summary>
public sealed class JSValueEqualityComparer : IEqualityComparer<JSValue>
{
    public static readonly JSValueEqualityComparer Instance = new();

    public bool Equals(JSValue x, JSValue y)
    {
        if (x.Type != y.Type) return false;
        return x.Type switch
        {
            JSType.Number => SameValueZero(x.AsNumber(), y.AsNumber()),
            JSType.String => x.AsString() == y.AsString(),
            JSType.Boolean => x.ToBoolean() == y.ToBoolean(),
            JSType.Undefined or JSType.Null => true,
            JSType.Object => ReferenceEquals(x.AsObject(), y.AsObject()),
            JSType.Symbol => x.AsSymbol() == y.AsSymbol(),
            JSType.BigInt => JSBigInt.Equal(x.AsBigInt(), y.AsBigInt()),
            _ => false
        };
    }

    public int GetHashCode(JSValue val)
    {
        return val.Type switch
        {
            JSType.Number => val.AsNumber().GetHashCode(),
            JSType.String => val.AsString().GetHashCode(),
            JSType.Boolean => val.ToBoolean().GetHashCode(),
            JSType.Undefined or JSType.Null => 0,
            JSType.Object => RuntimeHelpers.GetHashCode(val.AsObject()),
            JSType.Symbol => val.AsSymbol().GetHashCode(),
            JSType.BigInt => val.AsBigInt().ToStringJS().GetHashCode(),
            _ => 0
        };
    }

    private static bool SameValueZero(double x, double y)
    {
        if (double.IsNaN(x) && double.IsNaN(y)) return true;
        return x == y; // +0 == -0 is true in SameValueZero
    }
}
