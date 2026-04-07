using System.Numerics;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// JavaScript BigInt primitive type.
/// No longer extends JSValue — wrapped via JSValue.FromBigInt().
/// </summary>
public class JSBigInt(BigInteger value)
{
    private BigInteger Value { get; } = value;

    public bool ToBoolean() => Value != 0;
    public double ToNumber() => (double)Value;
    public string ToStringJS() => Value.ToString();

    public static JSBigInt From(string text)
    {
        var clean = text.EndsWith("n") ? text[..^1] : text;
        return new JSBigInt(BigInteger.Parse(clean));
    }

    // Arithmetic
    public static JSBigInt Add(JSBigInt a, JSBigInt b) => new(a.Value + b.Value);
    public static JSBigInt Subtract(JSBigInt a, JSBigInt b) => new(a.Value - b.Value);
    public static JSBigInt Multiply(JSBigInt a, JSBigInt b) => new(a.Value * b.Value);
    public static JSBigInt Divide(JSBigInt a, JSBigInt b) => new(a.Value / b.Value);
    public static JSBigInt Remainder(JSBigInt a, JSBigInt b) => new(a.Value % b.Value);
    public static JSValue Exponentiate(JSBigInt a, JSBigInt b) => JSValue.FromBigInt(new JSBigInt(BigInteger.Pow(a.Value, (int)b.Value)));

    // Comparison
    public static bool LessThan(JSBigInt a, JSBigInt b) => a.Value < b.Value;
    public static bool GreaterThan(JSBigInt a, JSBigInt b) => a.Value > b.Value;
    public static bool LessOrEqual(JSBigInt a, JSBigInt b) => a.Value <= b.Value;
    public static bool GreaterOrEqual(JSBigInt a, JSBigInt b) => a.Value >= b.Value;
    public static bool Equal(JSBigInt a, JSBigInt b) => a.Value == b.Value;

    // Bitwise
    public static JSBigInt BitwiseAnd(JSBigInt a, JSBigInt b) => new(a.Value & b.Value);
    public static JSBigInt BitwiseOr(JSBigInt a, JSBigInt b) => new(a.Value | b.Value);
    public static JSBigInt BitwiseXor(JSBigInt a, JSBigInt b) => new(a.Value ^ b.Value);
    public static JSBigInt LeftShift(JSBigInt a, JSBigInt b) => new(a.Value << (int)b.Value);
    public static JSBigInt RightShift(JSBigInt a, JSBigInt b) => new(a.Value >> (int)b.Value);
    public static JSBigInt BitwiseNot(JSBigInt a) => new(~a.Value);

    // Unary
    public static JSBigInt Negate(JSBigInt a) => new(-a.Value);
}
