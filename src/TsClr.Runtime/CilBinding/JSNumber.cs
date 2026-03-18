using System.Runtime.CompilerServices;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// Backward compatibility shim — JSNumber is no longer a JSValue subclass.
/// Numbers are now stored inline in the JSValue struct.
/// This class provides the Create() factory for compatibility with existing code.
/// </summary>
public static class JSNumber
{
    public static readonly JSValue Zero = JSValue.FromDouble(0);
    public static readonly JSValue One = JSValue.FromDouble(1);
    public static readonly JSValue MinusOne = JSValue.FromDouble(-1);
    public static readonly JSValue NaN = JSValue.FromDouble(double.NaN);
    public static readonly JSValue PositiveInfinity = JSValue.FromDouble(double.PositiveInfinity);
    public static readonly JSValue NegativeInfinity = JSValue.FromDouble(double.NegativeInfinity);

    /// <summary>
    /// Create a JSValue holding a number. Backward compatible factory.
    /// </summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static JSValue Create(double value) => JSValue.FromDouble(value);
}
